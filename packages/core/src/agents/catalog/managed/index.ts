import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { UnsafePrivatePathError } from "./files";
import { installPrivateClient } from "./private";
import { hasGlobalCatalogHome, supportsPrivateEditorData, isCatalogAgent, agentCatalog, isManagedAgent, type ManagedAgent } from "../../../contracts/agent-catalog";
import { clientImportUrl, type ClientConnection } from "../../../contracts/agent-setup";
import type { AppConfig, ProfileConfig, ProfileClientApplyStatus } from "../../../contracts/app";
import { catalogProfileDir, catalogConnection } from "../profile-config";
import { configureService, localRequest, type ClientRequest } from "./api";
import { configureDatabase, databasePath } from "./databases";
import { localAddress, needsLocalAddress } from "./endpoint";
import { checkPrivatePath, ClientFiles, atomicWrite, readJson, record } from "./files";
import { clientPaths, type Paths } from "./paths";
import { configureFiles } from "./settings";
import { writeCursorSettings, configureCursor, nativeTools, type NativeTools } from "./system";

type Runtime = { paths: Paths; native: NativeTools; send: ClientRequest };
type Installation = { changed: boolean; source?: string; awaitingApproval?: boolean; path?: string };

export async function installClient(configDir: string, agent: ManagedAgent, connection: ClientConnection,
  runtime: Runtime = { paths: clientPaths(), native: nativeTools, send: localRequest }, retryApproval = false): Promise<Installation> {
  const dir = join(configDir, "managed-clients", agent);
  const files = new ClientFiles(join(dir, "originals.json"));
  const receipt = join(dir, "receipt.json");
  const prior = record(readJson(receipt));
  const { paths, native, send } = runtime;
  const { root, apiKey } = connection;
  const c = needsLocalAddress(agent) ? { ...connection, root: localAddress(root, agent, apiKey) } : connection;
  const fingerprint = createHash("sha256").update(JSON.stringify(c)).digest("hex");
  const fresh = prior.fingerprint !== fingerprint;
  const source = typeof prior.source === "string" ? prior.source : undefined;
  const link = clientImportUrl(agent, root, apiKey);
  const database = databasePath(agent, paths);
  let result: Installation;
  if (link) {
    if (fresh || retryApproval) native.open(paths, link);
    result = { changed: fresh, awaitingApproval: true };
  } else if (database) {
    result = { changed: configureDatabase(agent, database, c, files, fresh), path: database,
      awaitingApproval: agent === "infinitary" };
  } else if (agent === "cursor-local") {
    result = { changed: configureCursor(c, paths, files, native) };
  } else {
    const service = await configureService(agent, c, paths, files, send, { source }, fresh);
    if (service) result = service;
    else {
      const awaitingApproval = configureFiles(agent, c, files, paths);
      if (!files.paths.length) throw new Error("No native client settings found.");
      if (agent === "zed" && fresh) native.credential(paths, root + "/v1", apiKey);
      result = { changed: files.commit() || (agent === "zed" && fresh), awaitingApproval: Boolean(awaitingApproval) };
    }
  }
  if (fresh || source !== result.source) atomicWrite(receipt, JSON.stringify({ fingerprint, source: result.source }));
  result.path ??= files.paths[0];
  return result;
}

export async function applyManagedClient(configDir: string, config: AppConfig, profile: ProfileConfig,
  agent: ManagedAgent, token: string, retryApproval = false): Promise<ProfileClientApplyStatus> {
  const status = { client: agent, enabled: true, path: "" };
  try {
    const connection = catalogConnection(config, profile, token);
    if (profile.scope !== "global") {
      const home = catalogProfileDir(configDir, profile);
      checkPrivatePath(configDir, home);
      if (!supportsPrivateEditorData(agent)) {
        const result = await installPrivateClient(agent, home, connection);
        return { ...status, ...result, ok: true, message: "Isolated configuration ready." };
      }
      const files = new ClientFiles(join(home, "originals.json"), home);
      if (agent === "cursor-local") writeCursorSettings(connection, join(home, "private-inference.toml"), files);
      else configureFiles(agent, connection, files, { ...clientPaths(), app: (_app, ...parts) => join(home, ...parts) });
      return { ...status, ok: true, changed: files.commit(), path: files.paths[0], message: "Isolated configuration ready." };
    }
    const result = await installClient(configDir, agent, connection, undefined, retryApproval);
    return { ...status, changed: result.changed, path: result.path ?? "", awaitingApproval: result.awaitingApproval, ok: true, message: result.awaitingApproval
      ? "Waiting for approval in the client." : "Client configured. Waiting for a gateway request." };
  } catch (error) {
    if (error instanceof UnsafePrivatePathError) return { ...status, ok: false, launchBlocked: true, message: error.message };
    if (profile.scope !== "global") return { ...status, ok: false, message: "Could not prepare isolated client settings. No shared settings were used." };
    // Parser failures, native tools and HTTP errors may contain credentials.
    const name = agentCatalog[agent].name;
    return { ...status, ok: false, message: "Could not configure " + name + ". Start the client and retry." };
  }
}

export function restoreInactiveClients(configDir: string, profiles: ProfileConfig[]): ProfileClientApplyStatus[] {
  const root = join(configDir, "managed-clients");
  if (!existsSync(root)) return [];
  const failures: ProfileClientApplyStatus[] = [];
  for (const dir of readdirSync(root, { withFileTypes: true })) {
    const agent = dir.name;
    if (!dir.isDirectory() || (!isCatalogAgent(agent) && !hasGlobalCatalogHome(agent)) || profiles.some(p => p.agent === agent && p.enabled && p.scope === "global")) continue;
    try {
      new ClientFiles(join(root, agent, "originals.json")).disconnect();
      rmSync(join(root, agent, "receipt.json"), { force: true });
    } catch {
      failures.push({ client: agent, enabled: false, ok: false, message: "Could not restore client settings.", path: "" });
    }
  }
  return failures;
}

export function managedClientFiles(configDir: string, agent: string) {
  if (!isManagedAgent(agent)) return [];
  const dir = join(configDir, "managed-clients", agent);
  const files = new ClientFiles(join(dir, "originals.json")).installedPaths();
  const database = databasePath(agent, clientPaths());
  return database ? [database, ...files] : files;
}
