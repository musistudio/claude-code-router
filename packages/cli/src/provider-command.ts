import { randomUUID } from "node:crypto";
import { PROFILE_AGENT_LABELS, type GatewayProviderConfig, type GatewayProviderProtocol, type ProfileConfig } from "@ccr/core/contracts/app";
import { loadAppConfig, saveAppConfig } from "@ccr/core/config/config";
import { applyRegistryDefaultsToProvider } from "@ccr/core/providers/capability-registry";
import {
  discoveredCandidateToProviderConfig,
  discoverProviders
} from "@ccr/core/providers/local-discovery";
import { findProviderPreset, providerPresets } from "@ccr/core/providers/presets/index";
import { primaryProviderPresetEndpoint } from "@ccr/core/providers/presets/utils";
import { parseUniversalProviderInput } from "@ccr/core/providers/quick-import";
import { normalizeProviderBaseUrl } from "@ccr/core/providers/url";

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
  const existing = profiles.find(
    (p) => p.agent.toLowerCase() === normalized || p.name.trim().toLowerCase() === normalized
  );
  if (existing) {
    existing.model = selector;
    return { action: "updated", profileName: existing.name || existing.agent };
  }
  if (!Object.hasOwn(PROFILE_AGENT_LABELS, normalized)) throw new Error("Unknown agent or profile.");
  const agentKind = normalized as ProfileConfig["agent"];
  const created: ProfileConfig = {
    agent: agentKind,
    enabled: true,
    id: randomUUID(),
    model: selector,
    name: agentRef.trim(),
    scope: "ccr",
    surface: ["zcode", "workbuddy", "claude-design"].includes(agentKind) ? "app" : "cli"
  };
  profiles.push(created);
  return { action: "created", profileName: created.name };
}

const protocols: GatewayProviderProtocol[] = [
  "openai_chat_completions", "openai_responses", "anthropic_messages", "gemini_generate_content", "gemini_interactions"
];

export const addProviderUsage = "add [preset|url|input] [api-key] [--url <url>] [--key <key>|--stdin] [--name <name>] [--model <ids>] [--protocol <protocol>] [--for <agent>]";

export async function runAddProviderCommand(args: string[], curl = false): Promise<void> {
  if (args.includes("-h") || args.includes("--help") || (!curl && !args.length)) {
    process.stdout.write("Usage: ccr " + (curl ? "import-curl [curl-command] [--for <agent>]" : addProviderUsage) +
      "\nUse --stdin to read a key or configuration without putting it in shell history.\n" +
      "Protocols: " + protocols.join(", ") + "\n");
    return;
  }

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
    if (!["--name", "--model", "--protocol", "--for", "--key", "--url"].includes(flag)) throw new Error("Unknown provider option. See ccr add --help.");
    const value = args[++i]?.trim();
    if (values.has(flag) || !value || value.startsWith("-")) throw new Error("Expected a single value for " + flag);
    values.set(flag, value);
  }

  const piped = stdin || (curl && !positional.length) ? (await readStdinText()).trim() : "";
  if (stdin && !piped) throw new Error("Expected non-empty input on stdin.");
  if (!curl && positional.length > 2) throw new Error("Unexpected extra arguments. See ccr add --help.");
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
  const protocol = values.get("--protocol") ?? parsed?.protocol ?? endpoint?.protocols[0] ?? "openai_chat_completions";
  const type = protocols.find(p => p === protocol);
  if (!type) throw new Error("Unsupported protocol. See ccr add --help.");
  const models = [...new Set((values.get("--model")?.split(",") ?? parsed?.models ?? preset?.defaultModels ?? ["default"])
    .map(model => model.trim()).filter(Boolean))];
  if (!models.length) throw new Error("Specify at least one model.");
  const config = await loadAppConfig();
  const name = uniqueName(config.Providers, values.get("--name") || parsed?.name || preset?.name || url.hostname.replace(/^api\./i, ""));
  const provider = applyRegistryDefaultsToProvider({
    api_base_url: baseUrl, api_key: keys[0] ?? "", models, name, type, protocolDetectionMode: "manual",
    capabilities: !values.has("--url") && !values.has("--protocol") && parsed?.capabilities?.length
      ? parsed.capabilities : [{ baseUrl, source: "preset", type }],
    extraBody: parsed?.extraBody, extraHeaders: parsed?.extraHeaders, modelMetadata: parsed?.modelMetadata,
    supportsDeferredTools: parsed?.supportsDeferredTools, forwardThinkingParameters: parsed?.forwardThinkingParameters
  });
  config.Providers.push(provider);
  config.preferredProvider ||= name;
  const agent = values.get("--for");
  const binding = agent && bindProviderToAgentProfile(config.profile.profiles, agent, name + "/" + models[0]);
  await saveAppConfig(config);
  process.stdout.write("Added provider " + name + " (" + models.length + " models)" + (binding ? " for " + binding.profileName : "") + ".\n");
}

export function runImportCurlCommand(args: string[]) {
  return runAddProviderCommand(args, true);
}

export async function runScanProvidersCommand(args: string[]): Promise<void> {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write(
      [
        "Usage: ccr scan [--credentials] [--import]",
        "",
        "Scans local model services. Use --credentials to scan shell and external tool settings instead.",
        "Pass --import to add all newly discovered providers into CCR config.",
        ""
      ].join("\n")
    );
    return;
  }

  if (args.some(arg => !["--import", "--credentials"].includes(arg))) throw new Error("Unknown scan option.");
  const source = args.includes("--credentials") ? "credentials" : "services";
  const shouldImport = args.includes("--import");
  const config = await loadAppConfig();
  const discovered = await discoverProviders(source, config.Providers);

  if (discovered.length === 0) {
    process.stdout.write("No new local inference servers or external tool providers found.\n");
    return;
  }

  for (const item of discovered) {
    process.stdout.write(
      `- [${item.sourceLabel}] ${item.name} | ${item.baseUrl} | ${item.models.length} model(s)${item.keyPreview ? ` | key=${item.keyPreview}` : ""}\n`
    );
  }

  if (!shouldImport) {
    process.stdout.write(`\nFound ${discovered.length} candidate(s). Run "ccr scan${source === "credentials" ? " --credentials" : ""} --import" to add them.\n`);
    return;
  }

  let added = 0;
  for (const item of discovered) {
    const name = uniqueName(config.Providers, item.name);
    const provider = discoveredCandidateToProviderConfig(item, name);
    config.Providers.push(provider);
    if (!config.preferredProvider) config.preferredProvider = provider.name;
    added += 1;
  }
  await saveAppConfig(config);
  process.stdout.write(`\nImported ${added} provider(s) into CCR config.\n`);
}
