import { randomUUID } from "node:crypto";
import { fixedProfileSurface, parseProfileAgent, type GatewayProviderConfig, type GatewayProviderProtocol, type ProfileConfig } from "@miwu/core/contracts/app";
import { loadSettings, saveSettings } from "./management-client";
import { redact } from "./inputs";
import { applyRegistryDefaultsToProvider } from "@miwu/core/providers/capability-registry";
import { providerProtocolBase, resolveProviderEndpoints } from "@miwu/core/providers/endpoints";
import {
  discoveredCandidateToProviderConfig,
  discoverProviders
} from "@miwu/core/providers/local-discovery";
import { findProviderPreset, providerPresets } from "@miwu/core/providers/presets/index";
import { primaryProviderPresetEndpoint } from "@miwu/core/providers/presets/utils";
import { parseUniversalProviderInput } from "@miwu/core/providers/quick-import";
import { normalizeProviderBaseUrl } from "@miwu/core/providers/url";
import { planProviderImport } from "@miwu/core/providers/import";

function uniqueName(existing: GatewayProviderConfig[], base: string): string {
  const clean = base.trim() || "provider";
  const taken = new Set(existing.map((p) => p.name.trim().toLowerCase()));
  if (!taken.has(clean.toLowerCase())) return clean;
  let n = 2;
  while (taken.has(`${clean} ${n}`.toLowerCase())) n += 1;
  return `${clean} ${n}`;
}

async function readStdinText(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function bindProviderToAgentProfile(
  profiles: ProfileConfig[],
  agentRef: string,
  selector: string
): { action: "created" | "updated"; profileName: string } {
  const normalized = agentRef.trim().toLowerCase();
  const agentKind = parseProfileAgent(normalized);
  const byId = profiles.find(profile => profile.id === agentRef);
  const named = profiles.filter(profile => profile.name.trim().toLowerCase() === normalized);
  const matches = named.length ? named : profiles.filter(profile => profile.agent === agentKind);
  if (!byId && matches.length > 1) throw new Error("Ambiguous profile. Pass a profile ID to --for.");
  const existing = byId ?? matches[0];
  if ((existing?.agent ?? agentKind) === "claude-design") throw new Error("Claude Design does not accept a default model.");
  if (existing) {
    existing.model = selector;
    return { action: "updated", profileName: existing.name || existing.agent };
  }
  if (!agentKind) throw new Error("Unknown agent or profile.");
  const created: ProfileConfig = {
    agent: agentKind,
    enabled: true,
    id: randomUUID(),
    model: selector,
    name: agentRef.trim(),
    scope: "miwu",
    surface: fixedProfileSurface(agentKind) ?? "cli"
  };
  profiles.push(created);
  return { action: "created", profileName: created.name };
}

export const protocols: GatewayProviderProtocol[] = [
  "openai_chat_completions", "openai_responses", "anthropic_messages", "gemini_generate_content", "gemini_interactions"
];

export const addProviderUsage = "add [preset|url|input] [api-key] [--url <url>] [--key <key>|--stdin] [--name <name>] [--model <ids>] [--protocol <protocol>] [--for <agent>]";

export async function runAddProviderCommand(args: string[], curl = false): Promise<void> {
  if (args.includes("-h") || args.includes("--help") || (!curl && !args.length)) {
    process.stdout.write("Usage: miwu " + (curl ? "import-curl [curl-command] [--for <agent>]" : addProviderUsage) +
      "\nUse --stdin to read a key or configuration without putting it in shell history.\n" +
      "Protocols: " + protocols.join(", ") + "\n");
    return;
  }

  const { config, provider, binding } = await prepareProvider(args, curl);
  await saveSettings(config);
  process.stdout.write("Added provider " + provider.name + " (" + provider.models.length + " models)" + (binding ? " for " + binding.profileName : "") + ".\n");
}

export async function prepareProvider(args: string[], curl = false) {
  const values = new Map<string, string>();
  const positional: string[] = [];
  let stdin = false;
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--stdin") {
      if (stdin) throw new Error("Specify --stdin only once.");
      stdin = true;
      continue;
    }
    if (!token.startsWith("-") || (curl && positional.length > 0 && token !== "--for")) {
      positional.push(token);
      continue;
    }
    const flag = token === "--models" ? "--model" : token;
    if (!["--name", "--model", "--protocol", "--for", "--key", "--url"].includes(flag)) throw new Error("Unknown provider option. See miwu add --help.");
    const value = args[++i]?.trim();
    if (values.has(flag) || !value || value.startsWith("-")) throw new Error("Expected a single value for " + flag);
    values.set(flag, value);
  }

  const piped = stdin || (curl && !positional.length) ? (await readStdinText()).trim() : "";
  if (stdin && !piped) throw new Error("Expected non-empty input on stdin.");
  if (!curl && positional.length > 2) throw new Error("Unexpected extra arguments. See miwu add --help.");
  if (curl && stdin && positional.length) throw new Error("Supply the curl command once.");
  const stdinKey = !curl && stdin && (positional.length || values.has("--url")) ? piped : "";
  if (/[\r\n]/.test(stdinKey)) throw new Error("Expected one key on stdin.");
  const target = (curl ? positional.join(" ") : positional[0])?.trim() || (stdinKey ? "" : piped);
  const presetById = findProviderPreset(target);
  const parsed = presetById ? undefined : parseUniversalProviderInput(target, providerPresets);
  if (curl && !parsed?.baseUrl) throw new Error("Provide a curl command with an endpoint.");
  if (!parsed && !presetById && target) throw new Error("Unknown provider. Supply a preset or an HTTP(S) URL.");
  const suppliedKey = !curl && positional[1] || undefined;
  const keys = [values.get("--key"), suppliedKey, parsed?.apiKey, stdinKey].filter(Boolean);
  if (keys.length > 1) throw new Error("Specify the provider key only once.");
  const preset = presetById ?? parsed?.matchedPreset;
  const endpoint = preset && primaryProviderPresetEndpoint(preset);
  const rawUrl = values.get("--url") ?? parsed?.baseUrl ?? endpoint?.baseUrl;
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl) || !URL.canParse(rawUrl)) throw new Error("Expected an HTTP(S) provider URL.");
  const url = new URL(rawUrl);
  if (url.username || url.password || url.search || url.hash) throw new Error("Remove credentials, query and fragment from the provider URL.");
  const baseUrl = normalizeProviderBaseUrl(rawUrl) || rawUrl;
  const input = { baseUrl: rawUrl, presetId: presetById?.id };
  const plan = resolveProviderEndpoints(providerPresets, input);
  const protocol = values.get("--protocol") ?? (values.has("--url") ? undefined : parsed?.protocol) ??
    plan.inputProtocol ?? endpoint?.protocols[0] ?? "openai_chat_completions";
  const type = protocols.find(p => p === protocol);
  if (!type) throw new Error("Unsupported protocol. See miwu add --help.");
  const models = [...new Set((values.get("--model")?.split(",") ?? parsed?.models ?? preset?.defaultModels ?? ["default"])
    .map(model => model.trim()).filter(Boolean))];
  if (!models.length) throw new Error("Specify at least one model.");
  const config = await loadSettings();
  const name = uniqueName(config.Providers, values.get("--name") || parsed?.name || preset?.name || url.hostname.replace(/^api\./i, ""));
  const provider = applyRegistryDefaultsToProvider({
    api_base_url: baseUrl, api_key: keys[0] ?? "", models, name, type, protocolDetectionMode: "manual",
    capabilities: !values.has("--url") && !values.has("--protocol") && parsed?.capabilities?.length
      ? parsed.capabilities
      : presetById && !values.has("--protocol") && !values.has("--url")
        ? presetById.endpoints.flatMap(ep => ep.protocols.map(type => ({
            baseUrl: normalizeProviderBaseUrl(ep.baseUrl, type), source: "preset" as const, type
          })))
        : [{ baseUrl: providerProtocolBase(providerPresets, input, type), source: "preset", type }],
    extraBody: parsed?.extraBody, extraHeaders: parsed?.extraHeaders, modelMetadata: parsed?.modelMetadata,
    supportsDeferredTools: parsed?.supportsDeferredTools, forwardThinkingParameters: parsed?.forwardThinkingParameters
  });
  config.Providers.push(provider);
  config.preferredProvider ||= name;
  const agent = values.get("--for");
  const binding = agent && bindProviderToAgentProfile(config.profile.profiles, agent, name + "/" + models[0]);
  if (binding && binding.action === "created") config.profile.enabled = true;
  return { config, provider, binding };
}

export function runImportCurlCommand(args: string[]) {
  return runAddProviderCommand(args, true);
}

export async function runScanProvidersCommand(args: string[]): Promise<void> {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(
      [
        "Usage: miwu scan [--credentials | --from <cc-switch|magpie> [--file <path>]] [--id <candidate-id>] [--import] [--json] [--dry-run]",
        "",
        "Scans local model services. Use --credentials to scan shell and external tool settings instead.",
        "Pass --import to add all newly discovered providers into miwu config.",
        ""
      ].join("\n")
    );
    return;
  }

  function option(flag: string) {
    const index = args.indexOf(flag);
    if (index < 0) return;
    const value = args[index + 1];
    if (!value?.trim() || value.startsWith("-")) throw new Error("Supply a value for " + flag + ".");
    args = [...args.slice(0, index), ...args.slice(index + 2)];
    return value;
  }
  const id = option("--id");
  const from = option("--from");
  const manager = from === "ccswitch" ? "cc-switch" : from;
  const file = option("--file");
  if (args.some(arg => !["--import", "--credentials", "--json", "--dry-run"].includes(arg))) throw new Error("Unknown scan option.");
  if (from && args.includes("--credentials")) throw new Error("Use either --credentials or --from.");
  if (file && !manager) throw new Error("Use --file with --from cc-switch or --from magpie.");
  const source = args.includes("--credentials") ? "credentials" : "services";
  const shouldImport = args.includes("--import");
  const dryRun = args.includes("--dry-run");
  const json = args.includes("--json") || dryRun;
  const config = await loadSettings();
  if (manager) {
    if (manager !== "cc-switch" && manager !== "magpie") throw new Error("Use --from cc-switch or --from magpie.");
    const plan = await planProviderImport(manager, config.Providers, file);
    const { duplicates, skipped } = plan.preview;
    const candidates = plan.preview.candidates.filter(candidate => !id || id === candidate.id);
    if (id && !candidates.length) throw new Error("Provider selection changed. Preview again.");
    const imported: string[] = [];
    if (shouldImport && !dryRun && candidates.length) {
      const additions = plan.resolve(candidates.map(candidate => candidate.id));
      config.Providers.push(...additions);
      config.preferredProvider ||= additions[0].name;
      await saveSettings(config);
      imported.push(...additions.map(provider => provider.name));
    }
    if (json) {
      process.stdout.write(JSON.stringify(redact({ source: manager, candidates, dryRun, duplicates, skipped, imported })) + "\n");
    } else {
      for (const item of candidates) {
        const targets = item.endpoints.map(ep => ep.type + " " + ep.baseUrl).join(", ");
        process.stdout.write(`- ${item.name} | ${targets} | ${item.models.length} model(s) | ${item.credentialCount} key(s) | ${item.id}\n`);
      }
      process.stdout.write(`${candidates.length} new, ${duplicates} duplicate, ${skipped} unsupported or invalid, ${imported.length} imported.\n`);
      if (candidates.some(item => !item.models.length)) process.stdout.write("Providers without models need a manual model refresh after import.\n");
      if (candidates.length && !shouldImport) process.stdout.write("Add --import to save these providers. Use --id to select one.\n");
    }
    return;
  }
  const scanned = await discoverProviders(source, config.Providers);
  const discovered = id ? scanned.filter(item => item.id === id) : scanned;
  if (id && discovered.length !== 1) throw new Error("Candidate missing or ambiguous. Scan again before importing.");
  const candidates = discovered.map(({ id, sourceLabel, name, baseUrl, protocol, models }) =>
    ({ id, sourceLabel, name, baseUrl, protocol, models }));
  const print = (imported: string[]) => process.stdout.write(JSON.stringify(redact({ candidates, dryRun, imported })) + "\n");
  if (json && (dryRun || !shouldImport || discovered.length === 0)) {
    print([]);
    return;
  }

  if (discovered.length === 0) {
    process.stdout.write("No new local inference servers or external tool providers found.\n");
    return;
  }

  if (!json) for (const item of discovered) {
    process.stdout.write(
      `- [${item.sourceLabel}] ${item.name} | ${item.baseUrl} | ${item.models.length} model(s)${item.keyPreview ? ` | key=${item.keyPreview}` : ""}\n`
    );
  }

  if (!shouldImport) {
    process.stdout.write(`\nFound ${discovered.length} candidate(s). Run "miwu scan${source === "credentials" ? " --credentials" : ""} --import" to add them.\n`);
    return;
  }

  const added: string[] = [];
  for (const item of discovered) {
    const name = uniqueName(config.Providers, item.name);
    const provider = discoveredCandidateToProviderConfig(item, name);
    config.Providers.push(provider);
    if (!config.preferredProvider) config.preferredProvider = provider.name;
    added.push(name);
  }
  await saveSettings(config);
  if (json) print(added);
  else process.stdout.write(`\nImported ${added.length} provider(s) into miwu config.\n`);
}
