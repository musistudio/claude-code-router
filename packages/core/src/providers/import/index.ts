import { isLocalAgentLogin } from "@miwu/core/providers/plugin-templates";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { GatewayProviderConfig, GatewayProviderProtocol } from "@miwu/core/contracts/app";
import type { ProviderImportSource } from "@miwu/core/contracts/management";
import { readString } from "@miwu/core/agents/local-providers/shared";
import { applyRegistryDefaultsToProvider } from "../capability-registry";
import { normalizeProviderProtocol } from "../runtime-topology";
import { normalizeProviderBaseUrl } from "../url";
import { ccSwitchBackup, ccSwitchConnection, ccSwitchDatabase, ccSwitchJson } from "./cc-switch";
import { magpieConnection, record, type ImportedConnection } from "./sources";

type Endpoint = { type: GatewayProviderProtocol; baseUrl: string };
type Credential = { api_key: string; name?: string };
export type ProviderImportPreview = {
  candidates: { id: string; name: string; endpoints: Endpoint[]; models: string[]; credentialCount: number }[];
  duplicates: number;
  skipped: number;
};

export function defaultImportFile(source: ProviderImportSource) {
  if (source === "cc-switch") {
    const dir = path.join(os.homedir(), ".cc-switch");
    const db = path.join(dir, "cc-switch.db");
    return existsSync(db) ? db : path.join(dir, "config.json");
  }
  const xdg = process.env.XDG_CONFIG_HOME;
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".config"), "magpie", "providers.json");
}

export async function detectProviderImportSources(fileFor = defaultImportFile): Promise<ProviderImportSource[]> {
  const sources: ProviderImportSource[] = ["cc-switch", "magpie"];
  const files = await Promise.all(sources.map(source => stat(fileFor(source)).catch(() => undefined)));
  return sources.filter((_, index) => {
    const file = files[index];
    return file?.isFile() && file.size > 0;
  });
}

async function readRows(source: ProviderImportSource, file: string) {
  if (source !== "magpie" && source !== "cc-switch") throw new Error("Unknown provider import source.");
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) throw new Error("Provider file not found. Choose a local file.");
  const extension = path.extname(file).toLowerCase();
  const database = source === "cc-switch" && extension !== ".json" && extension !== ".sql";
  if (!database && info.size > 32 * 1024 * 1024) throw new Error("File exceeds 32 MiB. Use the local provider database instead.");
  let data: Record<string, unknown>;
  try {
    if (database) return ccSwitchDatabase(file);
    const content = (await readFile(file, "utf8")).replace(/^\uFEFF/, "");
    if (source === "cc-switch" && extension === ".sql") return ccSwitchBackup(content);
    data = record(JSON.parse(content));
    if (source === "cc-switch") return ccSwitchJson(data);
  } catch {
    // Parser diagnostics can quote a secret from the input.
    throw new Error("Cannot read this provider file. Check the source and file format.");
  }
  if (data.format === "magpie-backup") throw new Error("Encrypted Magpie backup. Choose providers.json instead.");
  if (Array.isArray(data.providers)) return data.providers.map(record);
  throw new Error("Cannot read this provider file. Check the source and file format.");
}

function endpointUrl(value: unknown, type: GatewayProviderProtocol) {
  const raw = readString(value);
  if (!raw || !/^https?:\/\//i.test(raw) || /[\s\\?#$\x00-\x1f{}]/.test(raw) || !URL.canParse(raw)) return;
  const url = new URL(raw);
  if (url.username || url.password || url.hostname === "api.githubcopilot.com" ||
    (url.hostname === "chatgpt.com" && url.pathname.startsWith("/backend-api/codex"))) return;
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && ["3456", "15721"].includes(url.port)) return;
  return normalizeProviderBaseUrl(raw, type);
}

function literalKey(value: unknown) {
  const key = readString(value);
  if (!key || /[\s\x00-\x1f*•]|^[$\{<!]|^(?:sk-ant-oat|1password:|op:\/\/|env:|file:)/i.test(key)) return;
  if (isLocalAgentLogin(key.toLowerCase()) || /^(?:PROXY_MANAGED|\[REDACTED\]|YOUR_.*KEY)$/i.test(key)) return;
  return key;
}

function identity(endpoint: { baseUrl: string; type?: string }, key: string) {
  return JSON.stringify([endpoint.baseUrl, endpoint.type || "", key]);
}

function existingConnections(providers: GatewayProviderConfig[]) {
  const seen = new Set<string>();
  for (const provider of providers) {
    const url = provider.api_base_url || provider.baseUrl || provider.baseurl || "";
    const endpoints = provider.capabilities?.length ? provider.capabilities : [{ baseUrl: url, type: provider.type }];
    for (const endpoint of endpoints) {
      const type = normalizeProviderProtocol(endpoint.type);
      if (endpoint.type && !type) continue;
      const baseUrl = normalizeProviderBaseUrl(endpoint.baseUrl || url, type);
      for (const credential of [provider, ...(provider.credentials ?? [])]) {
        const key = credential.api_key || credential.apiKey || credential.apikey;
        if (key) seen.add(identity({ baseUrl, type }, key));
      }
    }
  }
  return seen;
}

export async function planProviderImport(
  source: ProviderImportSource, existing: GatewayProviderConfig[], file = defaultImportFile(source)
) {
  const rows = await readRows(source, file);
  const seen = existingConnections(existing);
  const preview: ProviderImportPreview = { candidates: [], duplicates: 0, skipped: 0 };
  const names = new Set(existing.map(provider => provider.name.trim().toLowerCase()));
  const pending: { name: string; models: Set<string>; endpoints: Endpoint[]; credentials: Credential[] }[] = [];
  const singleModels = new Map<string, Set<string>>();

  for (const row of rows) {
    let connection: ImportedConnection | undefined;
    try {
      connection = source === "cc-switch" ? ccSwitchConnection(row) : magpieConnection(row);
    } catch {
      // A damaged settings_config or config.toml should not hide valid siblings.
    }
    if (!connection) { preview.skipped++; continue; }
    const keys = connection.keys.map(item => literalKey(item.key)).filter((key): key is string => !!key);
    const safeText = (value: unknown) => {
      const text = readString(value);
      if (!text || /[\x00-\x1f\x7f]/.test(text) || keys.some(key => text.includes(key))) return;
      return text;
    };
    const models = connection.models.map(safeText).filter((m): m is string =>
      !!m && !["__proto__", "prototype", "constructor"].includes(m) && !/^[$<{]/.test(m));
    const endpoints = connection.endpoints.flatMap(({ type, url, scope }) => {
      const baseUrl = endpointUrl(url, type);
      return baseUrl && safeText(baseUrl) ? [{ type, baseUrl, scope }] : [];
    });
    // miwu credentials share all endpoints of a provider. Split by the exact
    // remaining set so a restricted key can never reach another protocol.
    const groups = new Map<string, { endpoints: Endpoint[]; credentials: Credential[] }>();
    let duplicate = false;
    for (const item of connection.keys) {
      const key = literalKey(item.key);
      if (!key) continue;
      const available: Endpoint[] = [];
      for (const { type, baseUrl, scope } of endpoints) {
        if (item.scope && item.scope !== scope) continue;
        const endpoint = { type, baseUrl };
        const signature = identity(endpoint, key);
        if (seen.has(signature) || seen.has(identity({ baseUrl }, key))) {
          // Several CC Switch cards can select different models on the same
          // connection. Only combine new single-key, single-endpoint cards.
          const previous = singleModels.get(signature);
          if (previous && endpoints.length === 1 && keys.length === 1) {
            for (const model of models) previous.add(model);
          }
          duplicate = true;
          continue;
        }
        seen.add(signature);
        available.push(endpoint);
      }
      if (!available.length) continue;
      const groupId = JSON.stringify(available);
      const group = groups.get(groupId) ?? { endpoints: available, credentials: [] as Credential[] };
      group.credentials.push({ api_key: key, name: safeText(item.name) });
      groups.set(groupId, group);
    }
    if (!groups.size) {
      if (duplicate) preview.duplicates++;
      else preview.skipped++;
    }
    for (const { endpoints, credentials } of groups.values()) {
      const label = safeText(connection.name)?.replaceAll("/", "-") || new URL(endpoints[0].baseUrl).hostname;
      let name = label;
      for (let n = 2; names.has(name.toLowerCase()); n++) name = label + " " + n;
      names.add(name.toLowerCase());
      const picks = new Set(models);
      if (endpoints.length === 1 && credentials.length === 1) {
        singleModels.set(identity(endpoints[0], credentials[0].api_key), picks);
      }
      pending.push({ name, models: picks, endpoints, credentials });
    }
  }

  const providers = new Map<string, GatewayProviderConfig>();
  for (const { name, models: picks, endpoints, credentials } of pending) {
    const { type, baseUrl } = endpoints[0];
    const models = [...picks];
    const provider: GatewayProviderConfig = {
      name, models, type, api_base_url: baseUrl, protocolDetectionMode: "manual",
      capabilities: endpoints.map(endpoint => ({ ...endpoint, source: "preset" })),
      ...(credentials.length === 1 ? { api_key: credentials[0].api_key } : { credentials })
    };
    // Reject stale selections, including a rotated key between reads.
    const id = createHash("sha256").update(JSON.stringify([source, provider])).digest("hex").slice(0, 32);
    providers.set(id, provider);
    preview.candidates.push({ id, name, endpoints, models, credentialCount: credentials.length });
  }

  return {
    preview,
    resolve(ids: string[]) {
      if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => !providers.has(id))) {
        throw new Error("Provider selection changed. Preview again.");
      }
      return ids.map(id => applyRegistryDefaultsToProvider(providers.get(id)!));
    }
  };
}
