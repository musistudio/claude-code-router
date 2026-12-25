import type {
  GatewayProviderCapability,
  GatewayProviderConfig,
  GatewayProviderProtocol,
  ProviderModelMetadata
} from "@ccr/core/contracts/app";
import type { ProviderPreset } from "@ccr/core/providers/presets/types";
import { primaryProviderPresetEndpoint } from "@ccr/core/providers/presets/utils";
import { normalizeProviderBaseUrl, providerUrlWithDefaultScheme } from "@ccr/core/providers/url";

export type QuickImportSource = "api-key" | "curl" | "deeplink" | "env" | "json" | "recipe" | "text" | "url";

export type QuickProviderImportResult = {
  apiKey?: string;
  baseUrl?: string;
  capabilities?: GatewayProviderCapability[];
  extraBody?: Record<string, unknown>;
  extraHeaders?: Record<string, string>;
  forwardThinkingParameters?: boolean;
  matchedPreset?: ProviderPreset;
  modelMetadata?: Record<string, ProviderModelMetadata>;
  models?: string[];
  name?: string;
  protocol?: GatewayProviderProtocol;
  source: QuickImportSource;
  supportsDeferredTools?: boolean;
};

export type ProviderRecipePayload = {
  baseUrl: string;
  capabilities?: GatewayProviderCapability[];
  extraBody?: Record<string, unknown>;
  extraHeaders?: Record<string, string>;
  forwardThinkingParameters?: boolean;
  modelDescriptions?: Record<string, string>;
  modelDisplayNames?: Record<string, string>;
  modelMetadata?: Record<string, ProviderModelMetadata>;
  models: string[];
  name: string;
  supportsDeferredTools?: boolean;
  type?: GatewayProviderProtocol | string;
  version: 1;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function inferNameFromUrl(baseUrl: string): string {
  try {
    const url = new URL(providerUrlWithDefaultScheme(baseUrl));
    return url.hostname.replace(/^api\./i, "") || "provider";
  } catch {
    return "provider";
  }
}

function matchPresetByApiKey(apiKey: string, presets: ProviderPreset[]): ProviderPreset | undefined {
  const trimmed = apiKey.trim();
  if (!trimmed || trimmed.length < 8) return undefined;
  for (const preset of presets) {
    for (const pattern of preset.officialApiKeyPatterns ?? []) {
      try {
        if (new RegExp(pattern.source, pattern.flags).test(trimmed)) {
          return preset;
        }
      } catch {
        // Ignore invalid regex patterns.
      }
    }
  }
  return undefined;
}

function matchPresetByUrl(baseUrl: string, presets: ProviderPreset[]): ProviderPreset | undefined {
  const normalized = normalizeProviderBaseUrl(baseUrl);
  if (!normalized) return undefined;
  try {
    const targetHost = new URL(providerUrlWithDefaultScheme(normalized)).hostname.toLowerCase();
    return presets.find((preset) =>
      preset.endpoints.some((endpoint) => {
        try {
          return new URL(endpoint.baseUrl).hostname.toLowerCase() === targetHost;
        } catch {
          return false;
        }
      })
    );
  } catch {
    return undefined;
  }
}

function inferProtocolAndBaseUrl(rawUrl: string, envKeys: string[] = []): {
  baseUrl: string;
  geminiModel?: string;
  protocol?: GatewayProviderProtocol;
} {
  let cleanUrl = rawUrl.trim().replace(/[.,;)]+$/, "");
  let protocol: GatewayProviderProtocol | undefined;
  let geminiModel: string | undefined;

  // Strip known endpoint paths so baseUrl is clean and protocol is accurate
  const geminiMatch = cleanUrl.match(/^(https?:\/\/[^?#]+?)\/models\/([^/:?#]+)(?::(?:stream)?generateContent)?(?:[?#].*)?$/i);
  if (geminiMatch) {
    cleanUrl = geminiMatch[1];
    geminiModel = decodeURIComponent(geminiMatch[2]);
    protocol = "gemini_generate_content";
  } else if (/\/chat\/completions\/?(?:[?#].*)?$/i.test(cleanUrl)) {
    cleanUrl = cleanUrl.replace(/\/chat\/completions\/?(?:[?#].*)?$/i, "");
    protocol = "openai_chat_completions";
  } else if (/\/responses\/?(?:[?#].*)?$/i.test(cleanUrl)) {
    cleanUrl = cleanUrl.replace(/\/responses\/?(?:[?#].*)?$/i, "");
    protocol = "openai_responses";
  } else if (/\/v1\/messages\/?(?:[?#].*)?$/i.test(cleanUrl)) {
    cleanUrl = cleanUrl.replace(/\/v1\/messages\/?(?:[?#].*)?$/i, "");
    protocol = "anthropic_messages";
  } else if (/\/messages\/?(?:[?#].*)?$/i.test(cleanUrl)) {
    cleanUrl = cleanUrl.replace(/\/messages\/?(?:[?#].*)?$/i, "");
    protocol = "anthropic_messages";
  } else if (/\/models\/?(?:[?#].*)?$/i.test(cleanUrl)) {
    cleanUrl = cleanUrl.replace(/\/models\/?(?:[?#].*)?$/i, "");
  }

  if (!protocol) {
    const joinedKeys = envKeys.join(" ").toUpperCase();
    const lower = cleanUrl.toLowerCase();
    if (joinedKeys.includes("ANTHROPIC") || lower.includes("/anthropic")) {
      protocol = "anthropic_messages";
    } else if (joinedKeys.includes("GEMINI") || joinedKeys.includes("GOOGLE") || lower.includes("generativelanguage.googleapis.com") || lower.includes("/v1beta")) {
      protocol = "gemini_generate_content";
    }
  }

  return { baseUrl: cleanUrl.replace(/\/+$/, ""), geminiModel, protocol };
}

function tokenizeShellArgs(input: string): string[] {
  const joined = input.replace(/\\\r?\n/g, " ");
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;

  for (let i = 0; i < joined.length; i += 1) {
    const ch = joined[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

const standardBodyKeys = new Set([
  "input",
  "max_completion_tokens",
  "max_output_tokens",
  "max_tokens",
  "messages",
  "model",
  "n",
  "prompt",
  "stop",
  "stream",
  "stream_options",
  "system",
  "temperature",
  "tool_choice",
  "tools",
  "top_p"
]);

const ignoredHeaderNames = new Set([
  "accept",
  "anthropic-version",
  "authorization",
  "content-length",
  "content-type",
  "host",
  "user-agent",
  "x-api-key",
  "x-goog-api-key"
]);

export function parseCurlProviderCommand(
  rawText: string,
  presets: ProviderPreset[]
): QuickProviderImportResult | undefined {
  const trimmed = rawText.trim();
  if (!/^curl(?:\s|$)/i.test(trimmed)) {
    return undefined;
  }

  const tokens = tokenizeShellArgs(trimmed);
  let rawUrl: string | undefined;
  let apiKey: string | undefined;
  const extraHeaders: Record<string, string> = {};
  const dataChunks: string[] = [];

  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "-H" || token === "--header") {
      const header = tokens[++i] ?? "";
      const colon = header.indexOf(":");
      if (colon > 0) {
        const key = header.slice(0, colon).trim();
        const val = header.slice(colon + 1).trim();
        const lower = key.toLowerCase();
        if (lower === "authorization") {
          const bearer = val.replace(/^Bearer\s+/i, "").trim();
          if (bearer && !bearer.startsWith("$") && !/^<.*>$/.test(bearer)) {
            apiKey = bearer;
          }
        } else if (lower === "x-api-key" || lower === "x-goog-api-key" || lower === "api-key") {
          if (val && !val.startsWith("$") && !/^<.*>$/.test(val)) {
            apiKey = val;
          }
        } else if (!ignoredHeaderNames.has(lower) && val) {
          extraHeaders[key] = val;
        }
      }
      continue;
    }
    if (token === "-d" || token === "--data" || token === "--data-raw" || token === "--data-binary" || token === "--json") {
      const chunk = tokens[++i];
      if (chunk) dataChunks.push(chunk);
      continue;
    }
    if (token === "--url") {
      rawUrl = tokens[++i];
      continue;
    }
    if (token === "-X" || token === "--request" || token === "-u" || token === "--user") {
      i += 1;
      continue;
    }
    if (!token.startsWith("-") && /^https?:\/\//i.test(token) && !rawUrl) {
      rawUrl = token;
    }
  }

  if (!rawUrl) {
    return undefined;
  }

  // Extract ?key=... for Gemini-style URLs
  try {
    const parsedUrl = new URL(rawUrl);
    const queryKey = parsedUrl.searchParams.get("key") || parsedUrl.searchParams.get("api_key");
    if (!apiKey && queryKey && !queryKey.startsWith("$")) {
      apiKey = queryKey;
    }
  } catch {
    // Ignore malformed query.
  }

  const { baseUrl, geminiModel, protocol } = inferProtocolAndBaseUrl(rawUrl);
  let model: string | undefined = geminiModel;
  let extraBodyForModel: Record<string, unknown> | undefined;
  let forwardThinkingParameters: boolean | undefined;

  for (const chunk of dataChunks) {
    try {
      const parsed = JSON.parse(chunk);
      if (!isRecord(parsed)) continue;
      if (typeof parsed.model === "string" && parsed.model.trim()) {
        model = parsed.model.trim();
      }
      const extras: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (standardBodyKeys.has(k)) continue;
        extras[k] = v;
        if (k === "thinking" || k === "reasoning_split" || k === "enable_thinking") {
          forwardThinkingParameters = true;
        }
      }
      if (Object.keys(extras).length > 0) {
        extraBodyForModel = { ...(extraBodyForModel ?? {}), ...extras };
      }
    } catch {
      // Non-JSON payload; ignore.
    }
  }

  const matchedPreset = matchPresetByUrl(baseUrl, presets) ?? (apiKey ? matchPresetByApiKey(apiKey, presets) : undefined);
  const resolvedProtocol = protocol ?? (matchedPreset ? primaryProviderPresetEndpoint(matchedPreset)?.protocols[0] : "openai_chat_completions");

  return {
    apiKey,
    baseUrl,
    ...(extraBodyForModel ? { extraBody: model ? { [model]: extraBodyForModel } : { default: extraBodyForModel } } : {}),
    ...(Object.keys(extraHeaders).length > 0 ? { extraHeaders } : {}),
    ...(forwardThinkingParameters !== undefined ? { forwardThinkingParameters } : {}),
    matchedPreset,
    ...(model ? { models: [model] } : {}),
    name: matchedPreset?.name || inferNameFromUrl(baseUrl),
    protocol: resolvedProtocol,
    source: "curl"
  };
}

function toBase64Url(input: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(input, "utf8").toString("base64url");
  }
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(input, "base64url").toString("utf8");
  }
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

// Public provider links are also consumed by the renderer and the CLI.
// Project fields before serialization rather than relying on URL encoding.
const publicHeaderNames = new Set(["http-referer", "x-title", "x-team", "anthropic-version"]);
const publicTuningKeys = new Set(["temperature", "top_p", "top_k", "reasoning_effort", "max_tokens"]);
function shareableFields(value: unknown, allow: Set<string>) {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value).filter(([key, field]) => allow.has(key.toLowerCase()) &&
    (typeof field === "number" || (typeof field === "string" && !/[\r\n]/.test(field))));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function publicEndpoint(raw: string, base?: string) {
  const value = new URL(raw, base);
  if (value.protocol !== "https:" || value.username || value.password || value.search || value.hash ||
      /^(?:localhost|.*\.(?:local|internal|lan|home|localhost)|[0-9.]+|\[.*\])$/i.test(value.hostname) ||
      (base && value.origin !== new URL(base).origin)) {
    throw new Error("Share only public HTTPS provider URLs without credentials.");
  }
}
function checkLinkPayload(payload: ProviderRecipePayload) {
  publicEndpoint(payload.baseUrl);
  for (const c of payload.capabilities ?? []) {
    publicEndpoint(c.baseUrl);
    publicEndpoint(c.baseUrl, payload.baseUrl);
    if (c.endpoint) publicEndpoint(c.endpoint, payload.baseUrl);
  }
  if (Object.keys(payload.extraHeaders ?? {}).some(key => !publicHeaderNames.has(key.toLowerCase()))) throw new Error("Unsupported provider headers.");
  for (const [model, tuning] of Object.entries(payload.extraBody ?? {})) {
    if (!(model === "default" || payload.models.includes(model)) || !isRecord(tuning) ||
        Object.keys(tuning).some(k => !publicTuningKeys.has(k))) throw new Error("Unsupported model settings.");
  }
  if (/"(?:__proto__|constructor|prototype|api[-_]?key|password|authorization|cookie|token|secret|refresh[-_]?token|access[-_]?token)"\s*:|\bsk-[\w-]{12,}|\bBearer\s+|\$\{/i.test(JSON.stringify(payload))) {
    throw new Error("Remove private settings before sharing.");
  }
}

export function encodeProviderRecipeLink(
  provider: GatewayProviderConfig,
  options: { model?: string } = {}
): string {
  const baseUrl = normalizeProviderBaseUrl(
    provider.api_base_url || provider.baseUrl || provider.baseurl || ""
  );
  const models = options.model ? [options.model] : [...provider.models];
  const modelSet = new Set(models);

  const filteredMetadata = provider.modelMetadata
    ? Object.fromEntries(Object.entries(provider.modelMetadata).filter(([m]) => modelSet.has(m)))
    : undefined;
  const filteredDescriptions = provider.modelDescriptions
    ? Object.fromEntries(Object.entries(provider.modelDescriptions).filter(([m]) => modelSet.has(m)))
    : undefined;
  const filteredDisplayNames = provider.modelDisplayNames
    ? Object.fromEntries(Object.entries(provider.modelDisplayNames).filter(([m]) => modelSet.has(m)))
    : undefined;

  let filteredExtraBody: Record<string, unknown> | undefined;
  if (isRecord(provider.extraBody)) {
    const picked: Record<string, unknown> = {};
    for (const m of ["default", ...models]) {
      const tuning = shareableFields(provider.extraBody[m], publicTuningKeys);
      if (tuning) picked[m] = tuning;
    }
    if (Object.keys(picked).length > 0) filteredExtraBody = picked;
  }

  const payload: ProviderRecipePayload = {
    baseUrl,
    ...(provider.capabilities?.length ? { capabilities: provider.capabilities } : {}),
    ...(filteredExtraBody ? { extraBody: filteredExtraBody } : {}),
    extraHeaders: shareableFields(provider.extraHeaders, publicHeaderNames) as Record<string, string> | undefined,
    ...(provider.forwardThinkingParameters !== undefined ? { forwardThinkingParameters: provider.forwardThinkingParameters } : {}),
    ...(filteredDescriptions && Object.keys(filteredDescriptions).length > 0 ? { modelDescriptions: filteredDescriptions } : {}),
    ...(filteredDisplayNames && Object.keys(filteredDisplayNames).length > 0 ? { modelDisplayNames: filteredDisplayNames } : {}),
    ...(filteredMetadata && Object.keys(filteredMetadata).length > 0 ? { modelMetadata: filteredMetadata } : {}),
    models,
    name: provider.name,
    ...(provider.supportsDeferredTools !== undefined ? { supportsDeferredTools: provider.supportsDeferredTools } : {}),
    ...(provider.type ? { type: provider.type } : {}),
    version: 1
  };

  checkLinkPayload(payload);
  return `ccr://recipe?payload=${encodeURIComponent(toBase64Url(JSON.stringify(payload)))}`;
}

export function decodeProviderRecipeLink(rawUrl: string): ProviderRecipePayload | undefined {
  const trimmed = rawUrl.trim();
  if (!/^ccr:\/\/recipe\b/i.test(trimmed)) {
    return undefined;
  }
  try {
    const url = new URL(trimmed);
    const encoded = url.searchParams.get("payload");
    if (!encoded) return undefined;
    if (encoded.length > 700000) return undefined;
    const parsed = JSON.parse(fromBase64Url(encoded));
    if (!isRecord(parsed) || typeof parsed.baseUrl !== "string" || !parsed.baseUrl.trim()) {
      return undefined;
    }
    if (parsed.version !== 1 || !Array.isArray(parsed.models)) return undefined;
    checkLinkPayload(parsed as ProviderRecipePayload);
    const models = Array.isArray(parsed.models)
      ? parsed.models.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    return {
      baseUrl: parsed.baseUrl.trim(),
      capabilities: Array.isArray(parsed.capabilities) ? (parsed.capabilities as GatewayProviderCapability[]) : undefined,
      extraBody: isRecord(parsed.extraBody) ? parsed.extraBody : undefined,
      extraHeaders: isRecord(parsed.extraHeaders) ? (parsed.extraHeaders as Record<string, string>) : undefined,
      forwardThinkingParameters: typeof parsed.forwardThinkingParameters === "boolean" ? parsed.forwardThinkingParameters : undefined,
      modelDescriptions: isRecord(parsed.modelDescriptions) ? (parsed.modelDescriptions as Record<string, string>) : undefined,
      modelDisplayNames: isRecord(parsed.modelDisplayNames) ? (parsed.modelDisplayNames as Record<string, string>) : undefined,
      modelMetadata: isRecord(parsed.modelMetadata) ? (parsed.modelMetadata as Record<string, ProviderModelMetadata>) : undefined,
      models,
      name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : inferNameFromUrl(parsed.baseUrl),
      supportsDeferredTools: typeof parsed.supportsDeferredTools === "boolean" ? parsed.supportsDeferredTools : undefined,
      type: typeof parsed.type === "string" ? parsed.type : undefined,
      version: 1
    };
  } catch {
    return undefined;
  }
}

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseUniversalProviderInput(
  rawText: string,
  presets: ProviderPreset[]
): QuickProviderImportResult | undefined {
  const text = rawText.trim();
  if (!text) return undefined;

  // 1. Shareable CCR recipe link
  const recipe = decodeProviderRecipeLink(text);
  if (recipe) {
    const matchedPreset = matchPresetByUrl(recipe.baseUrl, presets);
    return {
      baseUrl: recipe.baseUrl,
      capabilities: recipe.capabilities,
      extraBody: recipe.extraBody,
      extraHeaders: recipe.extraHeaders,
      forwardThinkingParameters: recipe.forwardThinkingParameters,
      matchedPreset,
      modelMetadata: recipe.modelMetadata,
      models: recipe.models,
      name: recipe.name,
      protocol: (recipe.type as GatewayProviderProtocol | undefined) ?? undefined,
      source: "recipe",
      supportsDeferredTools: recipe.supportsDeferredTools
    };
  }

  // 2. curl command
  const curlResult = parseCurlProviderCommand(text, presets);
  if (curlResult) {
    return curlResult;
  }

  // 3. JSON snippet
  if (text.startsWith("{") && text.endsWith("}")) {
    try {
      const parsed = JSON.parse(text);
      if (isRecord(parsed)) {
        const rawUrl = [parsed.api_base_url, parsed.baseUrl, parsed.base_url, parsed.url, parsed.endpoint]
          .find((item): item is string => typeof item === "string" && item.trim().length > 0)?.trim();
        const apiKey = [parsed.api_key, parsed.apiKey, parsed.apikey, parsed.key, parsed.token]
          .find((item): item is string => typeof item === "string" && item.trim().length > 0)?.trim();
        const name = typeof parsed.name === "string" ? parsed.name.trim() : undefined;
        const models = Array.isArray(parsed.models)
          ? parsed.models.filter((m): m is string => typeof m === "string" && m.trim().length > 0)
          : typeof parsed.model === "string" && parsed.model.trim()
            ? [parsed.model.trim()]
            : undefined;
        if (rawUrl || apiKey) {
          const urlInfo = rawUrl ? inferProtocolAndBaseUrl(rawUrl) : undefined;
          const baseUrl = urlInfo?.baseUrl;
          const matchedPreset = (baseUrl ? matchPresetByUrl(baseUrl, presets) : undefined) ??
            (apiKey ? matchPresetByApiKey(apiKey, presets) : undefined);
          return {
            apiKey,
            baseUrl: baseUrl ?? (matchedPreset ? primaryProviderPresetEndpoint(matchedPreset)?.baseUrl : undefined),
            matchedPreset,
            models,
            name: name || matchedPreset?.name || (baseUrl ? inferNameFromUrl(baseUrl) : undefined),
            protocol: urlInfo?.protocol,
            source: "json"
          };
        }
      }
    } catch {
      // Fall through.
    }
  }

  // 4. Shell export / .env lines
  const envMatches = [...text.matchAll(/^(?:export\s+)?([A-Z][A-Z0-9_]{2,})\s*=\s*(.+)$/gm)];
  if (envMatches.length > 0) {
    let rawUrl: string | undefined;
    let apiKey: string | undefined;
    let model: string | undefined;
    const keys: string[] = [];
    for (const match of envMatches) {
      const key = match[1].trim().toUpperCase();
      const value = stripWrappingQuotes(match[2].replace(/\s+#.*$/, ""));
      if (!value) continue;
      keys.push(key);
      if (!rawUrl && (key.includes("BASE_URL") || key.includes("API_URL") || key.includes("ENDPOINT") || key.endsWith("_HOST"))) {
        if (/^https?:\/\//i.test(value)) rawUrl = value;
      }
      if (!apiKey && (key.includes("API_KEY") || key.includes("AUTH_TOKEN") || key.endsWith("_TOKEN") || key.endsWith("_KEY"))) {
        apiKey = value;
      }
      if (!model && (key.endsWith("_MODEL") || key === "MODEL")) {
        model = value;
      }
    }
    if (rawUrl || apiKey) {
      const urlInfo = rawUrl ? inferProtocolAndBaseUrl(rawUrl, keys) : undefined;
      const baseUrl = urlInfo?.baseUrl;
      const matchedPreset = (baseUrl ? matchPresetByUrl(baseUrl, presets) : undefined) ??
        (apiKey ? matchPresetByApiKey(apiKey, presets) : undefined);
      const envBrandHint = keys.find((k) => k.startsWith("DEEPSEEK")) ? presets.find((p) => p.id === "deepseek")
        : keys.find((k) => k.startsWith("OPENROUTER")) ? presets.find((p) => p.id === "openrouter")
        : keys.find((k) => k.startsWith("SILICONFLOW")) ? presets.find((p) => p.id === "siliconflow")
        : keys.find((k) => k.startsWith("MOONSHOT")) ? presets.find((p) => p.id === "moonshot-cn")
        : keys.find((k) => k.startsWith("ANTHROPIC")) && !baseUrl ? presets.find((p) => p.id === "anthropic")
        : keys.find((k) => k.startsWith("OPENAI")) && !baseUrl ? presets.find((p) => p.id === "openai")
        : keys.find((k) => k.startsWith("GEMINI")) && !baseUrl ? presets.find((p) => p.id === "gemini")
        : undefined;
      const preset = matchedPreset ?? envBrandHint;
      return {
        apiKey,
        baseUrl: baseUrl ?? (preset ? primaryProviderPresetEndpoint(preset)?.baseUrl : undefined),
        matchedPreset: preset,
        ...(model ? { models: [model] } : {}),
        name: preset?.name || (baseUrl ? inferNameFromUrl(baseUrl) : undefined),
        protocol: urlInfo?.protocol ?? inferProtocolAndBaseUrl("", keys).protocol,
        source: "env"
      };
    }
  }

  // 5. Single API key matching a known official preset pattern
  if (!/\s/.test(text) && !/^https?:\/\//i.test(text)) {
    const preset = matchPresetByApiKey(text, presets);
    if (preset) {
      return {
        apiKey: text,
        baseUrl: primaryProviderPresetEndpoint(preset)?.baseUrl,
        matchedPreset: preset,
        name: preset.name,
        protocol: primaryProviderPresetEndpoint(preset)?.protocols[0],
        source: "api-key"
      };
    }
  }

  // 6. Plain URL or multi-token text containing URL + Key
  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  const keyMatch = text.match(/\b(?:sk-[a-zA-Z0-9._-]{10,}|AIza[0-9A-Za-z_-]{20,}|gsk_[a-zA-Z0-9_-]{12,})\b/);
  if (urlMatch || keyMatch) {
    const urlInfo = urlMatch ? inferProtocolAndBaseUrl(urlMatch[0]) : undefined;
    const baseUrl = urlInfo?.baseUrl;
    const apiKey = keyMatch?.[0];
    const matchedPreset = (baseUrl ? matchPresetByUrl(baseUrl, presets) : undefined) ??
      (apiKey ? matchPresetByApiKey(apiKey, presets) : undefined);
    return {
      apiKey,
      baseUrl: baseUrl ?? (matchedPreset ? primaryProviderPresetEndpoint(matchedPreset)?.baseUrl : undefined),
      matchedPreset,
      ...(urlInfo?.geminiModel ? { models: [urlInfo.geminiModel] } : {}),
      name: matchedPreset?.name || (baseUrl ? inferNameFromUrl(baseUrl) : undefined),
      protocol: urlInfo?.protocol,
      source: baseUrl && !apiKey ? "url" : "text"
    };
  }

  return undefined;
}
