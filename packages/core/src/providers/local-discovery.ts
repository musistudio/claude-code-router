import { isLocalAgentLogin } from "@miwu/core/providers/plugin-templates";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  GatewayProviderConfig,
  GatewayProviderProtocol,
  ProviderModelMetadata
} from "@miwu/core/contracts/app";
import { providerPresets } from "@miwu/core/providers/presets/index";
import { primaryProviderPresetEndpoint } from "@miwu/core/providers/presets/utils";
import { normalizeProviderBaseUrl } from "@miwu/core/providers/url";
import { applyRegistryDefaultsToProvider } from "@miwu/core/providers/capability-registry";

export type DiscoveredProviderSourceKind = "local-server" | "shell-env" | "external-tool";

export type DiscoveredProviderCandidate = {
  apiKey?: string;
  baseUrl: string;
  detail: string;
  id: string;
  keyPreview?: string;
  kind: DiscoveredProviderSourceKind;
  modelMetadata?: Record<string, ProviderModelMetadata>;
  models: string[];
  name: string;
  presetId?: string;
  protocol: GatewayProviderProtocol;
  sourceLabel: string;
};

const LOCAL_PROBE_TIMEOUT_MS = 900;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function maskApiKey(key: string | undefined): string | undefined {
  const trimmed = key?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 14) return "****";
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = LOCAL_PROBE_TIMEOUT_MS): Promise<unknown | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) return undefined;
    return await response.json();
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOllamaModelContext(baseOrigin: string, modelName: string): Promise<number | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOCAL_PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseOrigin}/api/show`, {
      body: JSON.stringify({ name: modelName }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal: controller.signal
    });
    if (!response.ok) return undefined;
    const payload = await response.json();
    if (!isRecord(payload) || !isRecord(payload.model_info)) return undefined;
    for (const [k, v] of Object.entries(payload.model_info)) {
      if (k.endsWith(".context_length") && typeof v === "number" && v > 0) {
        return Math.trunc(v);
      }
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function extractOpenAiModelIds(payload: unknown): string[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) return [];
  const ids: string[] = [];
  for (const item of payload.data) {
    if (isRecord(item) && typeof item.id === "string" && item.id.trim()) {
      ids.push(item.id.trim());
    }
  }
  return [...new Set(ids)];
}

export async function scanLocalInferenceServers(): Promise<DiscoveredProviderCandidate[]> {
  const results: DiscoveredProviderCandidate[] = [];

  await Promise.all([
    // 1. Ollama (11434)
    (async () => {
      const origin = "http://127.0.0.1:11434";
      const payload = await fetchJsonWithTimeout(`${origin}/api/tags`);
      if (!isRecord(payload) || !Array.isArray(payload.models)) return;
      const models = payload.models
        .map((m) => (isRecord(m) && typeof m.name === "string" ? m.name.trim() : ""))
        .filter(Boolean);
      if (models.length === 0) return;

      const modelMetadata: Record<string, ProviderModelMetadata> = {};
      await Promise.all(
        models.slice(0, 8).map(async (model) => {
          const ctx = await fetchOllamaModelContext(origin, model);
          modelMetadata[model] = {
            ...(ctx ? { contextWindow: ctx, contextWindowPinned: true, maxContextWindow: ctx } : {}),
            supportsDeferredTools: false
          };
        })
      );

      results.push({
        apiKey: "ollama",
        baseUrl: `${origin}/v1`,
        detail: `Ollama (${models.length} local models)`,
        id: "local-server:ollama",
        kind: "local-server",
        modelMetadata,
        models,
        name: "Ollama Local",
        protocol: "openai_chat_completions",
        sourceLabel: "Ollama :11434"
      });
    })(),

    // 2. LM Studio (1234)
    (async () => {
      const origin = "http://127.0.0.1:1234";
      const v0 = await fetchJsonWithTimeout(`${origin}/api/v0/models`);
      if (isRecord(v0) && Array.isArray(v0.data)) {
        const models: string[] = [];
        const modelMetadata: Record<string, ProviderModelMetadata> = {};
        for (const item of v0.data) {
          if (!isRecord(item) || typeof item.id !== "string" || !item.id.trim()) continue;
          const id = item.id.trim();
          models.push(id);
          const ctx = typeof item.max_context_length === "number" && item.max_context_length > 0
            ? Math.trunc(item.max_context_length)
            : undefined;
          modelMetadata[id] = {
            ...(ctx ? { contextWindow: ctx, contextWindowPinned: true, maxContextWindow: ctx } : {}),
            supportsDeferredTools: false
          };
        }
        if (models.length > 0) {
          results.push({
            apiKey: "lm-studio",
            baseUrl: `${origin}/v1`,
            detail: `LM Studio (${models.length} models)`,
            id: "local-server:lm-studio",
            kind: "local-server",
            modelMetadata,
            models: [...new Set(models)],
            name: "LM Studio",
            protocol: "openai_chat_completions",
            sourceLabel: "LM Studio :1234"
          });
          return;
        }
      }
      const v1 = await fetchJsonWithTimeout(`${origin}/v1/models`);
      const models = extractOpenAiModelIds(v1);
      if (models.length > 0) {
        results.push({
          apiKey: "lm-studio",
          baseUrl: `${origin}/v1`,
          detail: `LM Studio (${models.length} models)`,
          id: "local-server:lm-studio",
          kind: "local-server",
          models,
          name: "LM Studio",
          protocol: "openai_chat_completions",
          sourceLabel: "LM Studio :1234"
        });
      }
    })(),

    // 3. Common OpenAI-compatible local inference servers (vLLM, llama.cpp, SGLang, MLX)
    ...[
      { id: "vllm", name: "vLLM Local", port: 8000 },
      { id: "llamacpp", name: "llama.cpp Local", port: 8080 },
      { id: "mlx", name: "MLX Local", port: 8081 },
      { id: "sglang", name: "SGLang Local", port: 30000 }
    ].map(async (server) => {
      const baseUrl = `http://127.0.0.1:${server.port}/v1`;
      const payload = await fetchJsonWithTimeout(`${baseUrl}/models`);
      const models = extractOpenAiModelIds(payload);
      if (models.length === 0) return;
      results.push({
        apiKey: "local",
        baseUrl,
        detail: `${server.name} (${models.length} models)`,
        id: `local-server:${server.id}`,
        kind: "local-server",
        models,
        name: server.name,
        protocol: "openai_chat_completions",
        sourceLabel: `${server.name} :${server.port}`
      });
    })
  ]);

  return results;
}

type EnvMapping = {
  baseUrlEnv?: string;
  keyEnv: string;
  presetId: string;
};

const knownEnvMappings: EnvMapping[] = [
  { baseUrlEnv: "OPENAI_BASE_URL", keyEnv: "OPENAI_API_KEY", presetId: "openai" },
  { baseUrlEnv: "ANTHROPIC_BASE_URL", keyEnv: "ANTHROPIC_API_KEY", presetId: "anthropic" },
  { baseUrlEnv: "ANTHROPIC_BASE_URL", keyEnv: "ANTHROPIC_AUTH_TOKEN", presetId: "anthropic" },
  { keyEnv: "GEMINI_API_KEY", presetId: "gemini" },
  { keyEnv: "OPENROUTER_API_KEY", presetId: "openrouter" },
  { baseUrlEnv: "DEEPSEEK_BASE_URL", keyEnv: "DEEPSEEK_API_KEY", presetId: "deepseek" },
  { keyEnv: "SILICONFLOW_API_KEY", presetId: "siliconflow" },
  { keyEnv: "MOONSHOT_API_KEY", presetId: "moonshot-cn" },
  { keyEnv: "ZHIPU_API_KEY", presetId: "zhipu-cn-general" },
  { keyEnv: "DASHSCOPE_API_KEY", presetId: "bailian" },
  { keyEnv: "MINIMAX_API_KEY", presetId: "minimax-cn" },
  { keyEnv: "MISTRAL_API_KEY", presetId: "mistral" },
  { keyEnv: "NVIDIA_API_KEY", presetId: "nvidia" }
];

function parseEnvFileEntries(content: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const match of content.matchAll(/^(?:export\s+)?([A-Z][A-Z0-9_]{2,})\s*=\s*(.+)$/gm)) {
    const key = match[1].trim();
    let val = match[2].trim().replace(/\s+#.*$/, "");
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (val && !val.startsWith("$")) {
      map[key] = val;
    }
  }
  return map;
}

export function scanExternalToolProviders(options: {
  cwd?: string;
  env?: Record<string, string | undefined>;
  homeDir?: string;
} = {}): DiscoveredProviderCandidate[] {
  const homeDir = options.homeDir ?? os.homedir();
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const candidates: DiscoveredProviderCandidate[] = [];
  const seenKey = new Set<string>();

  const pushCandidate = (candidate: DiscoveredProviderCandidate) => {
    if (!candidate.apiKey || /^\$|^\{\{|^<.*>$/.test(candidate.apiKey)) return;
    const dedupe = `${normalizeProviderBaseUrl(candidate.baseUrl)}::${candidate.apiKey ?? ""}`;
    if (seenKey.has(dedupe)) return;
    seenKey.add(dedupe);
    candidates.push(candidate);
  };

  // 1. Shell RC files, process.env, and cwd .env
  const envSources: Array<{ entries: Record<string, string | undefined>; label: string }> = [
    { entries: env, label: "Environment" }
  ];
  const shellFiles = [
    { file: path.join(cwd, ".env"), label: ".env" },
    { file: path.join(homeDir, ".zshrc"), label: "~/.zshrc" },
    { file: path.join(homeDir, ".zshenv"), label: "~/.zshenv" },
    { file: path.join(homeDir, ".bashrc"), label: "~/.bashrc" },
    { file: path.join(homeDir, ".profile"), label: "~/.profile" }
  ];
  for (const item of shellFiles) {
    try {
      if (!existsSync(item.file)) continue;
      const content = readFileSync(item.file, "utf8");
      envSources.push({ entries: parseEnvFileEntries(content), label: item.label });
    } catch {
      // Ignore unreadable files.
    }
  }

  for (const source of envSources) {
    for (const mapping of knownEnvMappings) {
      const apiKey = source.entries[mapping.keyEnv]?.trim();
      if (!apiKey || apiKey.length < 8 || isLocalAgentLogin(apiKey)) continue;
      const preset = providerPresets.find((p) => p.id === mapping.presetId);
      const endpoint = preset ? primaryProviderPresetEndpoint(preset) : undefined;
      const customBaseUrl = mapping.baseUrlEnv ? source.entries[mapping.baseUrlEnv]?.trim() : undefined;
      // Skip if baseUrl already points to local MIWU gateway itself
      if (customBaseUrl && /^https?:\/\/(127\.0\.0\.1|localhost):3456\b/i.test(customBaseUrl)) {
        continue;
      }
      const baseUrl = customBaseUrl || endpoint?.baseUrl;
      if (!baseUrl) continue;
      const isCustomRelay = Boolean(customBaseUrl && endpoint && normalizeProviderBaseUrl(customBaseUrl) !== normalizeProviderBaseUrl(endpoint.baseUrl));

      pushCandidate({
        apiKey,
        baseUrl,
        detail: `${source.label} (${mapping.keyEnv})`,
        id: `env:${source.label}:${mapping.keyEnv}`,
        keyPreview: maskApiKey(apiKey),
        kind: "shell-env",
        models: preset?.defaultModels ? [...preset.defaultModels] : [],
        name: isCustomRelay ? `${preset?.name ?? mapping.presetId} (Custom)` : (preset?.name ?? mapping.presetId),
        presetId: isCustomRelay ? undefined : preset?.id,
        protocol: endpoint?.protocols[0] ?? "openai_chat_completions",
        sourceLabel: source.label
      });
    }
  }

  // 2. Continue (~/.continue/config.json)
  try {
    const continueJson = path.join(homeDir, ".continue", "config.json");
    if (existsSync(continueJson)) {
      const parsed = JSON.parse(readFileSync(continueJson, "utf8"));
      if (isRecord(parsed) && Array.isArray(parsed.models)) {
        for (const item of parsed.models) {
          if (!isRecord(item)) continue;
          const apiKey = typeof item.apiKey === "string" ? item.apiKey.trim() : "";
          const apiBase = typeof item.apiBase === "string" ? item.apiBase.trim() : "";
          const model = typeof item.model === "string" ? item.model.trim() : "";
          const title = typeof item.title === "string" ? item.title.trim() : "";
          if (!apiBase || !apiKey) continue;
          if (/^https?:\/\/(127\.0\.0\.1|localhost):3456\b/i.test(apiBase)) continue;
          pushCandidate({
            apiKey,
            baseUrl: apiBase,
            detail: `Continue (${title || model || apiBase})`,
            id: `tool:continue:${title || apiBase}`,
            keyPreview: maskApiKey(apiKey),
            kind: "external-tool",
            models: model ? [model] : [],
            name: title || "Continue Provider",
            protocol: String(item.provider || "").toLowerCase().includes("anthropic")
              ? "anthropic_messages"
              : "openai_chat_completions",
            sourceLabel: "Continue"
          });
        }
      }
    }
  } catch {
    // Ignore parse errors.
  }

  // 3. Aider (~/.aider.conf.yml)
  try {
    const aiderYml = path.join(homeDir, ".aider.conf.yml");
    if (existsSync(aiderYml)) {
      const content = readFileSync(aiderYml, "utf8");
      const baseMatch = content.match(/^openai-api-base:\s*(.+)$/m);
      const keyMatch = content.match(/^openai-api-key:\s*(.+)$/m);
      const modelMatch = content.match(/^model:\s*(.+)$/m);
      const baseUrl = baseMatch?.[1]?.trim().replace(/^["']|["']$/g, "");
      const apiKey = keyMatch?.[1]?.trim().replace(/^["']|["']$/g, "");
      const model = modelMatch?.[1]?.trim().replace(/^["']|["']$/g, "");
      if (baseUrl && apiKey && !/^https?:\/\/(127\.0\.0\.1|localhost):3456\b/i.test(baseUrl)) {
        pushCandidate({
          apiKey,
          baseUrl,
          detail: `Aider (~/.aider.conf.yml)`,
          id: `tool:aider:${baseUrl}`,
          keyPreview: maskApiKey(apiKey),
          kind: "external-tool",
          models: model ? [model] : [],
          name: "Aider Provider",
          protocol: "openai_chat_completions",
          sourceLabel: "Aider"
        });
      }
    }
  } catch {
    // Ignore parse errors.
  }

  return candidates;
}

export type DiscoverySource = "services" | "credentials";

export async function discoverProviders(
  source: DiscoverySource,
  existingProviders: GatewayProviderConfig[] = []
): Promise<DiscoveredProviderCandidate[]> {
  if (source !== "services" && source !== "credentials") throw new Error("Select a discovery source.");
  const candidates = source === "services" ? await scanLocalInferenceServers() : scanExternalToolProviders();
  const existingNormalized = new Set(
    existingProviders.map((p) => {
      const url = normalizeProviderBaseUrl(p.api_base_url || p.baseUrl || p.baseurl || "");
      const key = p.api_key || p.apiKey || p.apikey || "";
      return `${url}::${key}`;
    })
  );

  return candidates.filter((item) => {
    try {
      const url = new URL(item.baseUrl);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return false;
    } catch {
      return false;
    }
    if (item.kind === "local-server") {
      return !existingProviders.some(p => normalizeProviderBaseUrl(p.api_base_url || p.baseUrl || p.baseurl || "") === normalizeProviderBaseUrl(item.baseUrl));
    }
    const sig = `${normalizeProviderBaseUrl(item.baseUrl)}::${item.apiKey ?? ""}`;
    return !existingNormalized.has(sig);
  });
}

/** Never put raw credentials in the list sent to a renderer. Resolve only an explicit selection. */
export async function previewDiscoveredProviders(source: DiscoverySource, providers: GatewayProviderConfig[]) {
  const candidates = await discoverProviders(source, providers);
  return candidates.map(({ apiKey: _secret, ...item }) => item);
}

export function resolveDiscoveredProvider(id: string, baseUrl: string, keyPreview: string) {
  const candidate = scanExternalToolProviders().find(item =>
    item.id === id && item.baseUrl === baseUrl && item.keyPreview === keyPreview
  );
  if (!candidate) throw new Error("Provider changed. Scan again.");
  return candidate;
}

export function discoveredCandidateToProviderConfig(
  candidate: DiscoveredProviderCandidate,
  uniqueName: string
): GatewayProviderConfig {
  const normalizedUrl = normalizeProviderBaseUrl(candidate.baseUrl) || candidate.baseUrl;
  const provider: GatewayProviderConfig = {
    api_base_url: normalizedUrl,
    api_key: candidate.apiKey ?? "",
    capabilities: [{ baseUrl: normalizedUrl, source: "preset", type: candidate.protocol }],
    ...(candidate.modelMetadata ? { modelMetadata: candidate.modelMetadata } : {}),
    models: candidate.models.length > 0 ? [...candidate.models] : ["default"],
    name: uniqueName,
    protocolDetectionMode: "manual",
    type: candidate.protocol
  };
  return applyRegistryDefaultsToProvider(provider);
}
