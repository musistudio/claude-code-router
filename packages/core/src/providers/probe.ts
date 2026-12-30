import { verifiedProbeCapability } from "./probe-capability";
import { isLocalAgentLogin } from "@miwu/core/providers/plugin-templates";
import { WebSocket } from "ws";
import { fields, overlay } from "@miwu/core/providers/request-fields";
import { localCodexOauthConfig } from "@miwu/core/agents/local-providers/codex-scopes";
import { createHash, randomUUID } from "node:crypto";
import type {
  GatewayProviderConnectivityCheckReport,
  GatewayProviderConnectivityCheckRequest,
  GatewayProviderCapability,
  GatewayProviderProbeCandidate,
  GatewayProviderProbeCandidateResult,
  GatewayProviderProbeCandidatesRequest,
  GatewayProviderProbeProtocolResult,
  GatewayProviderProbeRequest,
  GatewayProviderProbeResult,
  GatewayProviderCapabilityProtocol,
  GatewayProviderProtocol
} from "@miwu/core/contracts/app";
import { codexDefaultBaseUrl, readCodexAuth } from "@miwu/core/agents/local-providers/codex";
import { opencodeCatalogProtocolModelMap } from "@miwu/core/agents/local-providers/opencode";
import { readClaudeCodeOauth } from "@miwu/core/agents/local-providers/service";
import { isLocalClaudeCodeOauthProviderPlugin, mergeAnthropicBetaValues } from "@miwu/core/providers/oauth-plugin";
import { findProviderPresetByBaseUrl, providerApiKeySafetyIssue, providerPresets } from "@miwu/core/providers/presets/index";
import { inferenceEndpoint, openCodeCatalogBase, providerEndpointCandidates } from "./endpoints";
import { getProviderCatalogModels } from "@miwu/core/providers/model-catalog";
import { fetchWithSystemProxy } from "@miwu/core/proxy/system-proxy-fetch";
import {
  compactProviderUrl,
  parseProviderBaseUrl,
  type ParsedProviderBaseUrl
} from "@miwu/core/providers/url";
import {
  detectedProviderFromHeaders,
  newApiKeyUsageAccountConfig,
  type DetectedProviderKind
} from "@miwu/core/providers/new-api";
import { recordGatewayRequestLog } from "@miwu/core/observability/request-log-store";
import { requestLogSampled } from "@miwu/core/observability/raw-trace-sync";

type ModelSource = NonNullable<GatewayProviderProbeResult["modelSource"]>;

type ParsedProviderUrl = ParsedProviderBaseUrl & {
  hints: GatewayProviderCapabilityProtocol[];
};

type FetchJsonResult = {
  detectedProvider?: DetectedProviderKind;
  headers?: Record<string, string>;
  payload?: unknown;
  status?: number;
  text: string;
};

type ModelProbeResult = ModelFetchResult & { source?: ModelSource };

type ModelFetchResult = {
  modelDiscoveryError?: string;
  detectedProvider?: DetectedProviderKind;
  baseUrl?: string;
  modelDisplayNames?: Record<string, string>;
  models: string[];
};

type ProtocolEndpoint = {
  baseUrl: string;
  endpoint: string;
};

// Cached probes contain only the endpoints, never the providers' catalogs.
// Background discovery reads the network results without touching metadata.
type Probe = GatewayProviderProbeResult & { catalogUrls?: string | string[] };
type CandidateResult = GatewayProviderProbeCandidateResult & { probe: Probe };

function exposeProbe({ catalogUrls, ...probe }: Probe): GatewayProviderProbeResult {
  if (!catalogUrls) return probe;
  // Only the returned view may retain a materialized result. Repeated probes
  // get a fresh view so a catalog update is visible even on a probe cache hit.
  let loaded = false;
  let value: GatewayProviderProbeResult["catalogModelMetadata"];
  return {
    ...probe,
    get catalogModelMetadata() {
      if (loaded) return value;
      const metadata = (baseUrl: string) => getProviderCatalogModels({ baseUrl }).modelMetadata;
      if (typeof catalogUrls === "string") {
        value = metadata(catalogUrls);
      } else {
        value = {};
        // Keep the last occurrence of each endpoint in merge order.
        const urls = new Set([...catalogUrls].reverse());
        for (const url of [...urls].reverse()) Object.assign(value, metadata(url));
      }
      loaded = true;
      return value;
    }
  };
}

type ProbeCacheEntry = {
  expiresAt: number;
  result: Probe;
};

type GatewayProviderConnectivityCheckOptions = {
  requestLog?: {
    bodyCapturePolicy?: "all" | "errors" | "none";
    enabled?: boolean;
    maxBodyBytes?: number;
    successSampleRate?: number;
  };
};

const protocolOrder: GatewayProviderProtocol[] = [
  "openai_responses",
  "openai_chat_completions",
  "anthropic_messages",
  "gemini_generate_content",
  "gemini_interactions"
];

const modelSourceOrder: ModelSource[] = ["openai", "anthropic", "gemini"];
const probeTimeoutMs = 10000;
const probeOutputTokenLimit = 16;
const protocolProbeCacheMs = 60 * 1000;
const connectivityProbeCacheMs = 15 * 1000;
const failedProbeCacheMs = 10 * 1000;
const maxProbeCacheEntries = 500;
const codexOauthTokenEndpoint = "https://auth.openai.com/oauth/token";
const codexOauthClientId = "app_EMoamEEZ73f0CkXaXp7hrann";
const codexOauthDefaultScope = "openid profile email offline_access";
const codexOauthRequiredScopes = ["api.connectors.read", "api.connectors.invoke"];
const codexOauthDefaultTimeoutMs = 8_000;
const codexProbeOauthCache = new Map<string, CodexProbeOauthRefreshResult>();
const inFlightCodexProbeOauthRefreshes = new Map<string, Promise<CodexProbeOauthRefreshResult>>();
const probeCache = new Map<string, ProbeCacheEntry>();
const inFlightProbes = new Map<string, Promise<Probe>>();

type CodexProbeOauthRefreshResult = {
  accessToken?: string;
  accountId?: string;
  expiresAtMs: number;
  refreshToken?: string;
};

export async function probeGatewayProvider(request: GatewayProviderProbeRequest): Promise<GatewayProviderProbeResult> {
  return exposeProbe(await runProbe(request));
}

async function runProbe(request: GatewayProviderProbeRequest): Promise<Probe> {
  const models = uniqueStrings(request.models ?? []);
  if (request.mode !== "models" && models.length > 1 && request.capabilities?.some(cap => cap.models)) {
    const probes = await mapProbeModels(models, model => runProbe({ ...request, models: [model] }));
    return mergeProbes(probes)!;
  }
  const candidates = providerEndpointCandidates(providerPresets, {
    baseUrl: request.baseUrl, capabilities: request.capabilities,
    forCatalog: request.mode === "models", model: request.mode === "models" ? undefined : models[0]
  });
  if ((request.mode === "models" && request.skipModelDiscovery) ||
      (candidates.length === 1 && candidates[0].source === "custom" && !request.capabilities?.length)) {
    return probeSingleBase(request);
  }
  const result = await probeCandidates({ ...request, candidates });
  // A protocol filter may exclude every route (e.g. Chat on a shared GLM base).
  // Never fall back to guessing a new endpoint from the original address.
  return result?.probe ?? {
    normalizedBaseUrl: parseProviderUrl(request.baseUrl).normalizedInputBaseUrl, models: [], protocols: [], capabilities: []
  };
}

type SingleBaseRequest = GatewayProviderProbeRequest & { checkCodexWs?: boolean | "only"; preferredEndpoint?: string };

async function probeSingleBase(request: SingleBaseRequest): Promise<Probe> {
  pruneProbeCache();
  const cacheKey = providerProbeCacheKey(request);
  const cached = probeCache.get(cacheKey);
  if (!request.forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const inFlight = inFlightProbes.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const probe = resolveGatewayProviderProbe(request);
  inFlightProbes.set(cacheKey, probe);
  probe.then(
    (result) => {
      const cacheTtlMs = providerProbeCacheTtl(request, result);
      probeCache.set(cacheKey, {
        expiresAt: Date.now() + cacheTtlMs,
        result
      });
      pruneProbeCache();
      if (inFlightProbes.get(cacheKey) === probe) {
        inFlightProbes.delete(cacheKey);
      }
    },
    () => {
      if (inFlightProbes.get(cacheKey) === probe) {
        inFlightProbes.delete(cacheKey);
      }
    }
  );
  return probe;
}

export async function probeGatewayProviderCandidates(
  request: GatewayProviderProbeCandidatesRequest
): Promise<GatewayProviderProbeCandidateResult | undefined> {
  const result = await probeCandidates(request);
  return result && { candidate: result.candidate, probe: exposeProbe(result.probe) };
}

async function probeCandidates(request: GatewayProviderProbeCandidatesRequest): Promise<CandidateResult | undefined> {
  const results: CandidateResult[] = [];
  const mode = request.mode ?? "protocols";
  const catalogs = new Set<string>();

  for (const candidate of request.candidates) {
    let protocols = request.protocols?.length
      ? candidate.protocols.filter((protocol) => request.protocols?.includes(protocol))
      : candidate.protocols;
    const catalog = mode === "models" ? openCodeCatalogBase(candidate.baseUrl) : undefined;
    if (mode === "models" && protocols.length) {
      // Chat and Responses at one base use the same authenticated GET /models.
      if (catalog) protocols = ["openai_chat_completions"];
      const key = (type: GatewayProviderCapabilityProtocol) => JSON.stringify([catalog ?? candidate.baseUrl, protocolModelSource(type)]);
      protocols = protocols.filter(type => !catalogs.has(key(type)));
      for (const type of protocols) catalogs.add(key(type));
    }
    if (protocols.length === 0) {
      continue;
    }

    try {
      const probe = await probeSingleBase({
        apiKey: request.apiKey,
        checkCodexWs: request.checkCodexWs,
        baseUrl: catalog ?? candidate.baseUrl,
        preferredEndpoint: candidate.preferredEndpoint,
        forceRefresh: request.forceRefresh,
        mode,
        models: mode === "models" ? [] : request.models,
        extraBody: request.extraBody,
        extraHeaders: request.extraHeaders,
        providerPlugins: request.providerPlugins,
        protocols
      });
      results.push({ candidate, probe });
    } catch {
      // Keep probing later candidates; the UI still receives the best usable result.
    }
  }

  return mergeProviderProbeCandidateResults(results);
}

// Bound concurrent paid requests even when a user selects a large catalog.
async function mapProbeModels<T>(models: string[], check: (model: string) => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, models.length) }, async () => {
    while (next < models.length) {
      const index = next++;
      results[index] = await check(models[index]);
    }
  }));
  return results;
}

export async function checkGatewayProviderConnectivity(
  request: GatewayProviderConnectivityCheckRequest,
  options: GatewayProviderConnectivityCheckOptions = {}
): Promise<GatewayProviderConnectivityCheckReport> {
  const models = uniqueStrings(request.models);
  const checks = await mapProbeModels(models, async (model) => {
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    try {
      const result = await probeCandidates({
        apiKey: request.apiKey,
        candidates: request.candidates,
        checkCodexWs: request.checkCodexWs,
        extraBody: request.extraBody,
        extraHeaders: request.extraHeaders,
        forceRefresh: request.forceRefresh,
        mode: "connectivity",
        models: [model],
        providerPlugins: request.providerPlugins,
        protocols: request.protocols
      });
      if (!result) {
        return {
          durationMs: Date.now() - startedAtMs,
          model,
          probe: undefined,
          report: {
            message: "Request failed.",
            model,
            protocols: [],
            supported: false
          },
          startedAt
        };
      }

      const supported = providerProbeHasSupportedProtocol(result.probe);
      return {
        durationMs: Date.now() - startedAtMs,
        model,
        probe: result.probe,
        report: {
          message: supported
            ? "Connection verified"
            : result.probe.protocols.find((item) => item.message)?.message || "Request failed.",
          model,
          protocols: result.probe.protocols,
          supported
        },
        startedAt
      };
    } catch (error) {
      return {
        durationMs: Date.now() - startedAtMs,
        model,
        probe: undefined,
        report: {
          message: formatError(error),
          model,
          protocols: [],
          supported: false
        },
        startedAt
      };
    }
  });
  for (const check of checks) {
    recordProviderConnectivityRequestLog(request, check, options.requestLog);
  }
  const reports = checks.map((check) => check.report);
  const probe = mergeProbes(checks.flatMap((check) => check.probe ? [check.probe] : []));
  return {
    failed: reports.filter((item) => !item.supported),
    passed: reports.filter((item) => item.supported),
    probe: probe && exposeProbe(probe),
    results: reports
  };
}

function recordProviderConnectivityRequestLog(
  request: GatewayProviderConnectivityCheckRequest,
  check: {
    durationMs: number;
    model: string;
    report: GatewayProviderConnectivityCheckReport["results"][number];
    startedAt: string;
  },
  options: GatewayProviderConnectivityCheckOptions["requestLog"]
): void {
  if (!options?.enabled) {
    return;
  }

  const protocol = check.report.protocols.find(item => item.supported || item.codexWs?.supported) ?? check.report.protocols[0];
  const transport = !protocol?.supported && protocol?.codexWs?.supported ? protocol.codexWs : protocol;
  const candidate = protocol
    ? request.candidates.find((item) => item.baseUrl === protocol.baseUrl)
    : request.candidates[0];
  const successful = check.report.supported;
  const requestId = randomUUID();
  if (successful && !requestLogSampled(requestId, options.successSampleRate ?? 1)) {
    return;
  }
  const bodyCapturePolicy = options.bodyCapturePolicy ?? "none";
  const captureBody = bodyCapturePolicy === "all" || (bodyCapturePolicy === "errors" && !successful);
  const responseBodyText = JSON.stringify({
    message: check.report.message,
    protocols: check.report.protocols.map((item) => ({
      endpoint: item.endpoint,
      codexWs: item.codexWs,
      message: item.message,
      protocol: item.protocol,
      status: item.status,
      supported: item.supported
    })),
    supported: check.report.supported
  });

  recordGatewayRequestLog({
    bodyCapturePolicy,
    captureBody,
    client: "provider-connectivity-check",
    completedAt: new Date(new Date(check.startedAt).getTime() + check.durationMs).toISOString(),
    durationMs: check.durationMs,
    error: successful ? undefined : check.report.message,
    maxBodyBytes: options.maxBodyBytes,
    method: "POST",
    model: check.model,
    path: "/__miwu/provider-connectivity",
    providerName: providerProbeCandidateName(candidate),
    providerProtocol: protocol?.protocol as GatewayProviderProtocol | undefined,
    requestedModel: check.model,
    requestBody: Buffer.from(JSON.stringify({
      candidates: request.candidates.map((item) => ({
        baseUrl: item.baseUrl,
        name: providerProbeCandidateName(item),
        protocols: item.protocols
      })),
      model: check.model,
      protocols: request.protocols
    })),
    requestHeaders: {},
    requestId,
    resolvedModel: check.model,
    responseBodyText,
    responseHeaders: {},
    startedAt: check.startedAt,
    statusCode: transport?.status ?? (successful ? 200 : 599),
    url: transport?.endpoint ?? candidate?.baseUrl ?? "provider-connectivity-check"
  });
}

function providerProbeCandidateName(candidate: GatewayProviderProbeCandidate | undefined): string | undefined {
  const value: unknown = candidate;
  return isRecord(value) ? readString(value.name) : undefined;
}

async function resolveGatewayProviderProbe(request: SingleBaseRequest): Promise<Probe> {
  const mode = request.mode ?? "protocols";
  const safetyIssue = providerApiKeySafetyIssue({
    apiKey: request.apiKey,
    baseUrl: request.baseUrl
  });
  if (safetyIssue) {
    throw new Error(safetyIssue.message);
  }

  const parsed = parseProviderUrl(request.baseUrl);
  const protocols = providerProbeProtocolsForBaseUrl(request.baseUrl, request.protocols ?? []);
  const typedModels = uniqueStrings(request.models ?? []);
  const modelProbe: ModelProbeResult = mode !== "models" || request.skipModelDiscovery
    ? { models: [] }
    : await probeModels(parsed, request.apiKey, protocols, request.providerPlugins ?? [], request.extraHeaders);
  const openCodeProtocolModelMap = modelProbe.models.length > 0
    ? opencodeCatalogProtocolModelMap(request.baseUrl, protocols)
    : undefined;
  const openCodeProtocolModels = openCodeProtocolModelMap
    ? uniqueStrings(Object.values(openCodeProtocolModelMap).flatMap((models) => models ?? []))
    : undefined;
  const resolvedModelProbe = openCodeProtocolModels && openCodeProtocolModels.length > 0
    ? { ...modelProbe, models: modelProbe.models.filter((model) => openCodeProtocolModels.includes(model)) }
    : modelProbe;
  const resolvedOpenCodeProtocolModelMap = openCodeProtocolModels && openCodeProtocolModels.length > 0
    ? intersectProtocolModels(openCodeProtocolModelMap ?? {}, resolvedModelProbe.models)
    : undefined;
  // Model discovery also runs in the background. It must never trigger inference.
  const candidates = orderedProtocols(parsed, protocols).filter(isChatProtocol);
  const protocolResults = mode === "models" ? [] : (await mapProbeModels(typedModels, async (model) => {
    const results: GatewayProviderProbeProtocolResult[] = [];
    for (const protocol of candidates) {
      if (request.checkCodexWs === "only" && protocol === "openai_responses") {
        // Keep socket success out of HTTP capability inference.
        const codexWs = await probeCodexWs(parsed, request, model);
        results.push({ model, protocol, supported: false, endpoint: codexWs.endpoint, message: codexWs.message, codexWs });
        continue;
      }
      const result = await probeProtocolConnectivity(parsed, request, model, protocol);
      if (request.checkCodexWs && protocol === "openai_responses") {
        result.codexWs = await probeCodexWs(parsed, request, model);
      }
      results.push({ ...result, model });
    }
    return results;
  })).flat();
  const supported = protocolResults.find((result) => result.supported);
  const detectedProtocol = supported && isChatProtocol(supported.protocol) ? supported.protocol : undefined;
  const normalizedBaseUrl = supported?.baseUrl ?? resolvedModelProbe.baseUrl ?? parsed.normalizedInputBaseUrl;
  const detectedProvider = detectProvider(protocolResults) ?? resolvedModelProbe.detectedProvider;
  const account = detectedProvider === "new-api" ? newApiKeyUsageAccountConfig(normalizedBaseUrl) : undefined;

  return {
    ...(account ? { account } : {}),
    capabilities: capabilitiesFromProtocolResults(protocolResults),
    catalogUrls: normalizedBaseUrl,
    ...(detectedProvider ? { detectedProvider } : {}),
    detectedProtocol,
    modelDisplayNames: resolvedModelProbe.modelDisplayNames,
    ...(resolvedModelProbe.modelDiscoveryError ? { modelDiscoveryError: resolvedModelProbe.modelDiscoveryError } : {}),
    modelSource: resolvedModelProbe.source,
    models: resolvedModelProbe.models,
    normalizedBaseUrl,
    protocolModels: resolvedOpenCodeProtocolModelMap ?? verifiedProtocolModels(protocolResults),
    protocols: protocolResults
  };
}

function intersectProtocolModels(
  protocolModels: Partial<Record<GatewayProviderCapabilityProtocol, string[]>>,
  discoveredModels: string[]
): Partial<Record<GatewayProviderCapabilityProtocol, string[]>> {
  const discovered = new Set(discoveredModels);
  return Object.fromEntries(
    Object.entries(protocolModels).map(([protocol, models]) => [
      protocol,
      (models ?? []).filter((model) => discovered.has(model))
    ])
  );
}

function providerProbeCacheKey(request: SingleBaseRequest): string {
  return JSON.stringify({
    apiKeyHash: hashSensitiveValue(request.apiKey ?? ""),
    fieldsHash: hashSensitiveValue(JSON.stringify([request.extraBody, request.extraHeaders])),
    localClaudeTokenHash: hashSensitiveValue(localClaudeProbeToken(request.apiKey, request.providerPlugins ?? []) ?? ""),
    baseUrl: request.baseUrl.trim(),
    checkCodexWs: request.checkCodexWs ?? false,
    preferredEndpoint: request.preferredEndpoint,
    mode: request.mode ?? "protocols",
    models: uniqueStrings(request.models ?? []),
    providerPluginsHash: hashSensitiveValue(JSON.stringify(request.providerPlugins ?? [])),
    protocols: providerProbeProtocolsForBaseUrl(request.baseUrl, request.protocols ?? []),
    skipModelDiscovery: request.skipModelDiscovery === true
  });
}

function providerProbeCacheTtl(request: GatewayProviderProbeRequest, result: GatewayProviderProbeResult): number {
  const hasSupportedProtocol = providerProbeHasSupportedProtocol(result);
  if (!hasSupportedProtocol && result.models.length === 0) {
    return failedProbeCacheMs;
  }
  return (request.mode ?? "protocols") === "connectivity"
    ? connectivityProbeCacheMs
    : protocolProbeCacheMs;
}

function pruneProbeCache(now = Date.now()): void {
  for (const [key, entry] of probeCache.entries()) {
    if (entry.expiresAt <= now) {
      probeCache.delete(key);
    }
  }
  if (probeCache.size <= maxProbeCacheEntries) {
    return;
  }

  const oldestEntries = [...probeCache.entries()]
    .sort(([, left], [, right]) => left.expiresAt - right.expiresAt)
    .slice(0, probeCache.size - maxProbeCacheEntries);
  for (const [key] of oldestEntries) {
    probeCache.delete(key);
  }
}

function hashSensitiveValue(value: string): string {
  return value
    ? createHash("sha256").update(value).digest("hex").slice(0, 16)
    : "";
}

function providerProbeHasSupportedProtocol(probe: GatewayProviderProbeResult): boolean {
  return probe.protocols.some(item => item.supported || item.codexWs?.supported);
}

function mergeProviderProbeCandidateResults(
  results: CandidateResult[]
): CandidateResult | undefined {
  if (results.length === 0) {
    return undefined;
  }

  const usable = results.find(({ probe }) => providerProbeHasSupportedProtocol(probe))
    ?? results.find(({ probe }) => probe.models.length) ?? results[0];
  return { candidate: usable.candidate, probe: mergeProbes(results.map(({ probe }) => probe))! };
}

function mergeProbes(probes: Probe[]): Probe | undefined {
  if (!probes.length) return undefined;
  const primary = probes.find(providerProbeHasSupportedProtocol) ?? probes.find(p => p.models.length) ?? probes[0];
  const protocols = probes.flatMap(p => p.protocols);
  const models = uniqueStrings(probes.flatMap(p => p.models));
  return {
    ...primary,
    models,
    protocols,
    capabilities: capabilitiesFromProtocolResults(protocols),
    protocolModels: verifiedProtocolModels(protocols) ?? primary.protocolModels,
    modelDisplayNames: Object.assign({}, ...probes.map(p => p.modelDisplayNames)),
    catalogUrls: probes.flatMap(p => p.catalogUrls ?? [])
  };
}

function verifiedProtocolModels(results: GatewayProviderProbeProtocolResult[]): GatewayProviderProbeResult["protocolModels"] {
  if (!results.length) return undefined;
  const map: NonNullable<GatewayProviderProbeResult["protocolModels"]> = {};
  for (const { model, protocol, supported } of results) {
    if (!model || !supported) continue;
    const models = map[protocol] ??= [];
    if (!models.includes(model)) models.push(model);
  }
  return map;
}

function providerProbeProtocolsForBaseUrl(
  baseUrl: string,
  requestedProtocols: GatewayProviderCapabilityProtocol[]
): GatewayProviderCapabilityProtocol[] {
  if (findProviderPresetByBaseUrl(baseUrl)?.id === "nvidia") {
    // NVIDIA NIM's official OpenAI-compatible endpoint only exposes Chat
    // Completions. Never probe /responses: an auth-only response can otherwise
    // be mistaken for protocol support and persisted as a false capability.
    return ["openai_chat_completions"];
  }
  return uniqueProtocols(requestedProtocols);
}

function capabilitiesFromProtocolResults(results: GatewayProviderProbeProtocolResult[]): GatewayProviderCapability[] {
  const capabilities = new Map<string, GatewayProviderCapability & { models: string[] }>();
  for (const row of results) {
    const { model } = row;
    const verified = verifiedProbeCapability(row);
    if (!verified || !model) continue;
    // Models sharing a URL may support different Responses transports.
    const { type, baseUrl, endpoint, responsesTransport } = verified;
    const key = JSON.stringify([type, type === "gemini_generate_content" ? baseUrl : endpoint, responsesTransport]);
    let capability = capabilities.get(key);
    if (!capability) {
      capability = { ...verified, models: [] };
      capabilities.set(key, capability);
    }
    if (!capability.models.includes(model)) capability.models.push(model);
  }
  return [...capabilities.values()];
}

async function probeModels(
  parsed: ParsedProviderUrl,
  apiKey: string | undefined,
  allowedProtocols: GatewayProviderCapabilityProtocol[] = [],
  providerPlugins: unknown[] = [],
  extraHeaders?: unknown
): Promise<ModelProbeResult> {
  let firstFailure: ModelFetchResult | undefined;
  for (const source of orderedModelSources(parsed, allowedProtocols)) {
    const result = await fetchModelsForSource(parsed, source, apiKey, providerPlugins, extraHeaders);
    if (result.models.length) return { ...result, source };
    firstFailure ??= result;
  }
  return firstFailure ?? { models: [] };
}

async function fetchModelsForSource(
  parsed: ParsedProviderUrl,
  source: ModelSource,
  apiKey: string | undefined,
  providerPlugins: unknown[] = [],
  extraHeaders?: unknown
): Promise<ModelFetchResult> {
  const headers = source === "openai" ? openAiHeaders(apiKey) :
    source === "anthropic" ? anthropicHeaders(apiKey) : geminiHeaders(apiKey);
  overlay(headers, fields(extraHeaders, ""));
  const bases = source === "openai" ? parsed.openaiBaseUrlCandidates
    : source === "anthropic" ? parsed.anthropicBaseUrlCandidates : [parsed.geminiBaseUrl];
  let modelDiscoveryError: string | undefined;
  for (const baseUrl of bases) {
    const url = source === "openai" ? baseUrl + "/models"
      : source === "anthropic" ? baseUrl + "/v1/models"
      : withGeminiKey(geminiApiEndpoint(baseUrl, "models"), apiKey);
    const request = await applyProviderRequestPlugin(url, { headers, method: "GET" }, providerPlugins, apiKey, { model: "" });
    const result = await requestJson(request.url, request.init);
    if (result.status && result.status >= 200 && result.status < 300) {
      const list = parseModelList(result.payload, source);
      if (list.models.length) return { baseUrl, detectedProvider: result.detectedProvider, ...list };
    }
    // Keep the preferred endpoint's failure when fallback paths also fail.
    // Never expose query strings, response bodies or echoed credentials.
    if (!modelDiscoveryError) {
      const path = new URL(url).pathname;
      const status = result.status ? "HTTP " + result.status : "Network error";
      let detail = readPayloadMessage(result.payload) ?? "";
      for (const secret of [apiKey, ...Object.values(headers)]) {
        if (secret) detail = detail.replaceAll(secret, "[redacted]");
      }
      modelDiscoveryError = ("GET " + path + " · " + status + (detail ? " · " + detail : "")).slice(0, 320);
    }
  }
  return { models: [], modelDiscoveryError };
}

function diagnosticEndpoint(value: string): string {
  const url = new URL(value);
  return url.origin + url.pathname;
}

function probeFailureMessage(message: string, request: SingleBaseRequest, model: string, init?: RequestInit): string {
  const headers: Record<string, string> = {};
  overlay(headers, fields(request.extraHeaders, model));
  const sent = new Headers(init?.headers);
  const secrets = [request.apiKey, ...Object.values(headers), sent.get("authorization")?.replace(/^Bearer /i, ""),
    sent.get("x-api-key"), sent.get("x-goog-api-key")];
  for (const secret of secrets) {
    if (secret) message = message.replaceAll(secret, "[redacted]");
  }
  return message.replace(/(https?:\/\/[^\s?#]+)\?[^\s]+/gi, "$1?[redacted]").slice(0, 1024);
}

function networkError(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error ? cause.message : formatError(error);
}

type CodexWsResult = NonNullable<GatewayProviderProbeProtocolResult["codexWs"]>;

async function probeCodexWs(parsed: ParsedProviderUrl, request: SingleBaseRequest, model: string): Promise<CodexWsResult> {
  const paths = endpointsForProtocol(parsed, "openai_responses", model);
  const preferred = request.preferredEndpoint ?? parsed.raw;
  paths.sort((a, b) => Number(b.endpoint === preferred) - Number(a.endpoint === preferred));
  let result: CodexWsResult = { endpoint: "", supported: false, message: "No endpoint candidates available." };
  for (const { endpoint } of paths) {
    let wsEndpoint = diagnosticEndpoint(endpoint).replace(/^http/, "ws");
    try {
      const init = requestForProtocol("openai_responses", model, request, false);
      const transformed = await applyProviderRequestPlugin(endpoint, init, request.providerPlugins ?? [], request.apiKey, { model });
      const headers = new Headers(transformed.init.headers);
      if (!headers.has("openai-beta")) headers.set("openai-beta", "responses_websockets=2026-02-06");
      const body = JSON.parse(String(transformed.init.body));
      const frame = JSON.stringify({ ...body, type: "response.create", stream: true, store: false });
      const url = new URL(transformed.url);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      wsEndpoint = diagnosticEndpoint(url.href);
      result = await new Promise<CodexWsResult>((resolve) => {
        const socket = new WebSocket(url, { headers: Object.fromEntries(headers), maxPayload: 1024 * 1024 });
        const timer = setTimeout(() => finish(false, "WebSocket timeout."), probeTimeoutMs);
        let done = false;
        function finish(supported: boolean, message: string, status?: number) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve({ endpoint: wsEndpoint, supported, status,
            message: supported ? message : probeFailureMessage(message, request, model, transformed.init) });
          socket.terminate();
        }
        socket.on("error", error => finish(false, networkError(error)));
        socket.once("close", () => finish(false, "WebSocket closed before response.completed."));
        socket.once("unexpected-response", (_, response) => {
          let text = "";
          const complete = () => {
            const detail = upstreamError({ text, status: response.statusCode, payload: parseJson(text) });
            finish(false, detail || response.statusMessage || "WebSocket handshake failed.", response.statusCode);
          };
          response.setEncoding("utf8");
          response.on("data", chunk => {
            text += chunk;
            if (text.length >= 8192) {
              complete();
              response.destroy();
            }
          });
          response.once("end", complete);
          response.once("error", complete);
        });
        socket.once("open", () => socket.send(frame));
        socket.on("message", data => {
          try {
            const event = JSON.parse(data.toString());
            if (event.type === "response.completed" && isRecord(event.response) && !event.response.error) {
              finish(true, "Connection verified", 101);
            } else if (["error", "response.failed", "response.incomplete", "response.completed", "response.cancelled"].includes(event.type)) {
              finish(false, readPayloadMessage(event.response ?? event) || event.type, 101);
            }
          } catch {
            finish(false, "Invalid WebSocket response.", 101);
          }
        });
      });
    } catch (error) {
      return { endpoint: wsEndpoint, supported: false, message: probeFailureMessage(networkError(error), request, model) };
    }
    if (result.status !== 404 && result.status !== 405) break;
  }
  return result;
}

async function probeProtocolConnectivity(
  parsed: ParsedProviderUrl,
  request: SingleBaseRequest,
  model: string,
  protocol: GatewayProviderProtocol
): Promise<GatewayProviderProbeProtocolResult> {
  let lastResult: GatewayProviderProbeProtocolResult | undefined;
  const paths = endpointsForProtocol(parsed, protocol, model);
  const preferred = request.preferredEndpoint ?? parsed.raw;
  paths.sort((a, b) => Number(b.endpoint === preferred) - Number(a.endpoint === preferred));
  for (const { baseUrl, endpoint } of paths) {
    let address = diagnosticEndpoint(endpoint);
    let sent: RequestInit | undefined;
    const send = async (completionTokens = false): Promise<FetchJsonResult> => {
      try {
        const init = requestForProtocol(protocol, model, request, completionTokens);
        const transformed = await applyProviderRequestPlugin(endpoint, init, request.providerPlugins ?? [], request.apiKey, { model });
        address = diagnosticEndpoint(transformed.url);
        sent = transformed.init;
        return await requestJson(transformed.url, sent);
      } catch (error) {
        return { text: networkError(error) };
      }
    };
    let result = await send();
    // Only retry a rejected parameter when the service names its replacement.
    if (protocol === "openai_chat_completions" && (result.status === 400 || result.status === 422) &&
        result.text.includes("max_tokens") && result.text.includes("max_completion_tokens")) {
      result = await send(true);
    }
    const supported = isSuccessfulInference(result, protocol);
    lastResult = {
      baseUrl, endpoint: supported ? endpoint : address, protocol, supported,
      ...(result.detectedProvider ? { detectedProvider: result.detectedProvider } : {}),
      message: supported ? `HTTP ${result.status}` : probeFailureMessage(readResponseMessage(result), request, model, sent),
      status: result.status
    };
    // Only try an alternate path for a missing route.
    if (result.status !== 404 && result.status !== 405) return lastResult;
  }
  return lastResult ?? { endpoint: parsed.normalizedInputBaseUrl, message: "No endpoint candidates available.", protocol, supported: false };
}

function isSuccessfulInference(result: FetchJsonResult, protocol: GatewayProviderProtocol): boolean {
  if (!result.status || result.status < 200 || result.status >= 300) return false;
  const payload = result.payload;
  if (!isRecord(payload)) {
    // OAuth request transforms may force streaming even for a short probe.
    if (!result.headers?.["content-type"]?.includes("text/event-stream")) return false;
    const events = result.text.split(/\r?\n/).filter(line => line.startsWith("data:"))
      .map(line => parseJson(line.slice(5))).filter(isRecord);
    if (events.some(e => e.error || e.type === "error" || e.type === "response.failed")) return false;
    return events.some(e => {
      if (protocol === "openai_responses") return e.type === "response.completed" && isRecord(e.response) && !e.response.error;
      if (protocol === "anthropic_messages") return e.type === "message_stop";
      if (protocol === "openai_chat_completions") return Array.isArray(e.choices) && e.choices.some(c => isRecord(c) && isRecord(c.delta));
      return protocol === "gemini_generate_content" && Array.isArray(e.candidates) && e.candidates.length > 0;
    });
  }
  if (payload.error || payload.status === "failed" || payload.status === "cancelled") return false;
  switch (protocol) {
    case "openai_chat_completions":
      return Array.isArray(payload.choices) && payload.choices.some(c => isRecord(c) && isRecord(c.message));
    case "openai_responses":
      return Array.isArray(payload.output) && (payload.object === "response" || typeof payload.id === "string");
    case "anthropic_messages":
      return payload.type === "message" && Array.isArray(payload.content);
    case "gemini_generate_content":
      return Array.isArray(payload.candidates) && payload.candidates.some(isRecord);
    case "gemini_interactions":
      return typeof payload.id === "string" && (Array.isArray(payload.outputs) || Array.isArray(payload.steps));
  }
}

function requestForProtocol(
  protocol: GatewayProviderProtocol,
  model: string,
  request: GatewayProviderProbeRequest,
  completionTokens: boolean
): RequestInit {
  const { apiKey } = request;
  const body = { ...fields(request.extraBody, model) };
  const headers: Record<string, string> = { "content-type": "application/json" };
  // Keep the model, prompt and output limit under the control of the probe.
  switch (protocol) {
    case "openai_responses":
      Object.assign(headers, openAiHeaders(apiKey));
      Object.assign(body, { input: "ping", max_output_tokens: probeOutputTokenLimit, model, stream: false });
      break;
    case "openai_chat_completions":
    case "anthropic_messages":
      Object.assign(headers, protocol === "anthropic_messages" ? anthropicHeaders(apiKey) : openAiHeaders(apiKey));
      delete body.max_tokens;
      delete body.max_completion_tokens;
      Object.assign(body, {
        [completionTokens ? "max_completion_tokens" : "max_tokens"]: probeOutputTokenLimit,
        messages: [{ content: "ping", role: "user" }],
        model,
        stream: false
      });
      break;
    case "gemini_interactions":
      Object.assign(headers, geminiHeaders(apiKey));
      Object.assign(body, {
        generation_config: { max_output_tokens: probeOutputTokenLimit },
        input: "ping", model, store: false
      });
      break;
    case "gemini_generate_content":
      Object.assign(headers, geminiHeaders(apiKey));
      Object.assign(body, {
        contents: [{ parts: [{ text: "ping" }], role: "user" }],
        generationConfig: { maxOutputTokens: probeOutputTokenLimit }
      });
      break;
  }
  overlay(headers, fields(request.extraHeaders, model));
  return { method: "POST", headers, body: JSON.stringify(body) };
}

export async function applyProviderRequestPlugin(
  url: string,
  init: RequestInit,
  providerPlugins: unknown[],
  apiKey: string | undefined,
  context: { model: string }
): Promise<{ init: RequestInit; url: string }> {
  const auth = providerPlugins
    .map(providerPluginAuth)
    .find((item): item is Record<string, unknown> => Boolean(item));
  let codexOauth = providerPlugins
    .map(providerPluginCodexOauth)
    .find((item): item is Record<string, unknown> => Boolean(item));
  let requestTransform = providerPlugins
    .map(providerPluginRequest)
    .find((item): item is Record<string, unknown> => Boolean(item));
  const liveCodexAuth = providerProbeLiveCodexOauth(url, apiKey);
  if (codexOauth && liveCodexAuth) {
    codexOauth = {
      ...codexOauth,
      ...liveCodexAuth.codexOauth
    };
  } else {
    codexOauth ??= liveCodexAuth?.codexOauth;
  }
  requestTransform ??= liveCodexAuth?.request;
  if (codexOauth && isLocalAgentLogin(apiKey) && isCodexProbeEndpoint(url)) {
    requestTransform = withCodexProbeBackendRequestTransform(requestTransform);
  }
  let request = { init, url };

  if (auth) {
    request = providerProbeStaticAuthRequest(request.url, request.init, auth);
  }

  if (codexOauth) {
    request = await providerProbeCodexOauthRequest(request.url, request.init, codexOauth);
  }

  if (liveCodexAuth?.isFedrampAccount) {
    const headers = new Headers(request.init.headers);
    headers.set("X-OpenAI-Fedramp", "true");
    request = {
      ...request,
      init: {
        ...request.init,
        headers
      }
    };
  }

  if (requestTransform) {
    request = providerProbeRequestTransformRequest(request.url, request.init, requestTransform, context);
  }

  {
    const token = localClaudeProbeToken(apiKey, providerPlugins);
    if (token) {
      const headers = new Headers(request.init.headers);
      headers.set("authorization", `Bearer ${token}`);
      headers.delete("x-api-key");
      headers.set("anthropic-beta", mergeAnthropicBetaValues(headers.get("anthropic-beta") ?? undefined, "oauth-2025-04-20"));
      request = { ...request, init: { ...request.init, headers } };
    }
  }

  return request;
}

function localClaudeProbeToken(apiKey: string | undefined, providerPlugins: unknown[]): string | undefined {
  return isLocalAgentLogin(apiKey) && providerPlugins.some(isLocalClaudeCodeOauthProviderPlugin)
    ? readClaudeCodeOauth()?.accessToken
    : undefined;
}

function providerProbeLiveCodexOauth(
  url: string,
  apiKey: string | undefined
): { codexOauth: Record<string, unknown>; isFedrampAccount?: boolean; request: Record<string, unknown> } | undefined {
  if (!isLocalAgentLogin(apiKey) || !isCodexProbeEndpoint(url)) {
    return undefined;
  }

  const auth = readCodexAuth();
  if (!auth?.accessToken && !auth?.refreshToken) {
    return undefined;
  }
  return {
    codexOauth: {
      ...(auth.accessToken ? { accessToken: auth.accessToken } : {}),
      ...(auth.accountId ? { accountId: auth.accountId } : {}),
      requiredScopes: [],
      refreshIfMissingAccessToken: true,
      ...(auth.refreshToken ? { refreshToken: auth.refreshToken } : {}),
      required: true
    },
    isFedrampAccount: auth.isFedrampAccount,
    request: codexProbeBackendRequestTransform()
  };
}

function isCodexProbeEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    const codexBase = new URL(codexDefaultBaseUrl);
    return parsed.origin === codexBase.origin &&
      parsed.pathname.toLowerCase().startsWith(codexBase.pathname.toLowerCase());
  } catch {
    return false;
  }
}

function providerProbeStaticAuthRequest(
  url: string,
  init: RequestInit,
  auth: Record<string, unknown>
): { init: RequestInit; url: string } {
  const headers = new Headers(init.headers);
  for (const header of readStringArray(auth.removeHeaders)) {
    headers.delete(header);
  }
  for (const [name, value] of Object.entries(isRecord(auth.headers) ? auth.headers : {})) {
    const headerValue = readString(value);
    if (headerValue) {
      headers.set(name, headerValue);
    }
  }

  const nextUrl = new URL(url);
  for (const [name, value] of Object.entries(isRecord(auth.query) ? auth.query : {})) {
    const queryValue = readString(value);
    if (queryValue) {
      nextUrl.searchParams.set(name, queryValue);
    }
  }

  return {
    init: {
      ...init,
      headers
    },
    url: nextUrl.toString()
  };
}

function providerProbeRequestTransformRequest(
  url: string,
  init: RequestInit,
  requestTransform: Record<string, unknown>,
  context: { model: string }
): { init: RequestInit; url: string } {
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(isRecord(requestTransform.headers) ? requestTransform.headers : {})) {
    const headerValue = renderProviderProbeTemplate(readString(value), context);
    if (headerValue) {
      headers.set(name, headerValue);
    }
  }

  const nextUrl = new URL(url);
  for (const [name, value] of Object.entries(isRecord(requestTransform.query) ? requestTransform.query : {})) {
    const queryValue = renderProviderProbeTemplate(readString(value), context);
    if (queryValue) {
      nextUrl.searchParams.set(name, queryValue);
    }
  }

  const transformedBody = providerProbeTransformedJsonBody(init.body, requestTransform, context);
  return {
    init: {
      ...init,
      body: transformedBody ?? init.body,
      headers
    },
    url: nextUrl.toString()
  };
}

export function providerProbeTransformedJsonBody(
  body: BodyInit | null | undefined,
  requestTransform: Record<string, unknown>,
  context: { model: string }
): string | undefined {
  const payload = requestBodyJsonObject(body);
  if (!payload) {
    return undefined;
  }

  let changed = false;
  for (const path of readStringArray(requestTransform.bodyRemove)) {
    changed = deleteJsonPath(payload, path) || changed;
  }
  const bodyMerge = isRecord(requestTransform.bodyMerge) ? requestTransform.bodyMerge : undefined;
  if (bodyMerge) {
    const renderedMerge = renderJsonTemplateValues(bodyMerge, context);
    if (isRecord(renderedMerge)) {
      mergeJsonObject(payload, renderedMerge);
      changed = true;
    }
  }
  const bodySet = isRecord(requestTransform.bodySet) ? requestTransform.bodySet : undefined;
  if (bodySet) {
    for (const [path, value] of Object.entries(bodySet)) {
      setJsonPath(payload, path, renderJsonTemplateValues(value, context));
      changed = true;
    }
  }

  return changed ? JSON.stringify(payload) : undefined;
}

function requestBodyJsonObject(body: BodyInit | null | undefined): Record<string, unknown> | undefined {
  if (typeof body !== "string") {
    return undefined;
  }
  const payload = parseJson(body);
  return isRecord(payload) ? { ...payload } : undefined;
}

function deleteJsonPath(target: Record<string, unknown>, path: string): boolean {
  const parts = jsonPathParts(path);
  if (parts.length === 0) {
    return false;
  }
  const parent = jsonPathParent(target, parts);
  const key = parts[parts.length - 1];
  if (!parent || key === undefined || !Object.prototype.hasOwnProperty.call(parent, key)) {
    return false;
  }
  delete parent[key];
  return true;
}

function setJsonPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = jsonPathParts(path);
  if (parts.length === 0) {
    return;
  }
  let current = target;
  for (const part of parts.slice(0, -1)) {
    const next = current[part];
    if (!isRecord(next)) {
      current[part] = {};
    }
    current = current[part] as Record<string, unknown>;
  }
  const key = parts[parts.length - 1];
  if (key !== undefined) {
    current[key] = value;
  }
}

function jsonPathParent(target: Record<string, unknown>, parts: string[]): Record<string, unknown> | undefined {
  let current: unknown = target;
  for (const part of parts.slice(0, -1)) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[part];
  }
  return isRecord(current) ? current : undefined;
}

function jsonPathParts(path: string): string[] {
  const parts = path.split(".").map((part) => part.trim()).filter(Boolean);
  return parts.some(key => ["__proto__", "constructor", "prototype"].includes(key)) ? [] : parts;
}

function mergeJsonObject(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(source)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) continue;
    if (isRecord(value) && isRecord(target[key])) {
      mergeJsonObject(target[key], value);
    } else {
      target[key] = value;
    }
  }
}

function renderJsonTemplateValues(value: unknown, context: { model: string }): unknown {
  if (typeof value === "string") {
    return renderProviderProbeTemplate(value, context);
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderJsonTemplateValues(item, context));
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, renderJsonTemplateValues(item, context)])
    );
  }
  return value;
}

export function renderProviderProbeTemplate(value: string | undefined, context: { model: string }): string | undefined {
  return value
    ?.split("{{ model }}").join(context.model)
    .split("{{ request.body.model }}").join(context.model)
    .split("{{ upstreamRequest.body.model }}").join(context.model);
}

function codexProbeBackendRequestTransform(): Record<string, unknown> {
  return withCodexProbeBackendRequestTransform();
}

function withCodexProbeBackendRequestTransform(requestTransform: Record<string, unknown> = {}): Record<string, unknown> {
  const bodyRemove = readStringArray(requestTransform.bodyRemove);
  return {
    ...requestTransform,
    bodyRemove: uniqueStrings([...bodyRemove, "max_output_tokens", "stop"])
  };
}

async function providerProbeCodexOauthRequest(
  url: string,
  init: RequestInit,
  codexOauth: Record<string, unknown>
): Promise<{ init: RequestInit; url: string }> {
  const requiredScopes = codexRequiredScopes(codexOauth.requiredScopes);
  const scope = codexOauthScope(readString(codexOauth.scope), requiredScopes);
  let accessToken = readString(codexOauth.accessToken) || readString(codexOauth.access_token);
  let refreshToken = readString(codexOauth.refreshToken) || readString(codexOauth.refresh_token);
  let accountId = readString(codexOauth.accountId) || readString(codexOauth.account_id);

  if (refreshToken && shouldRefreshCodexProbeToken(accessToken, codexOauth, requiredScopes)) {
    const refreshed = await refreshCodexProbeAccessToken(codexOauth, refreshToken, scope);
    accessToken = refreshed.accessToken || accessToken;
    refreshToken = refreshed.refreshToken || refreshToken;
    accountId = refreshed.accountId || accountId;
  }

  const required = readBoolean(codexOauth.required) !== false;
  if (!accessToken) {
    if (required) {
      throw new Error("Codex OAuth access token is required but missing.");
    }
    return { init, url };
  }

  const missingScopes = codexMissingRequiredScopes(accessToken, requiredScopes);
  if (missingScopes.length > 0 && required) {
    throw new Error(`Codex OAuth access token is missing required scopes: ${missingScopes.join(", ")}.`);
  }

  const headers = new Headers(init.headers);
  const authHeader = readString(codexOauth.authHeader) || "authorization";
  const authScheme = readString(codexOauth.authScheme) || "Bearer";
  headers.set(authHeader, authScheme ? `${authScheme} ${accessToken}` : accessToken);

  accountId = accountId || codexAccountIdFromToken(accessToken);
  if (accountId) {
    headers.set("ChatGPT-Account-Id", accountId);
  }

  return {
    init: {
      ...init,
      headers
    },
    url
  };
}

function providerPluginAuth(plugin: unknown): Record<string, unknown> | undefined {
  if (!isRecord(plugin) || !isRecord(plugin.auth)) {
    return undefined;
  }
  return plugin.auth;
}

function providerPluginCodexOauth(plugin: unknown): Record<string, unknown> | undefined {
  if (!isRecord(plugin) || !isRecord(plugin.codexOauth)) {
    return undefined;
  }
  return localCodexOauthConfig(plugin);
}

function providerPluginRequest(plugin: unknown): Record<string, unknown> | undefined {
  if (!isRecord(plugin) || !isRecord(plugin.request)) {
    return undefined;
  }
  return plugin.request;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(readString).filter((item): item is string => Boolean(item))
    : [];
}

async function refreshCodexProbeAccessToken(
  codexOauth: Record<string, unknown>,
  refreshToken: string,
  scope: string
): Promise<CodexProbeOauthRefreshResult> {
  const tokenEndpoint =
    readString(codexOauth.tokenEndpoint) ||
    readString(process.env.CODEX_REFRESH_TOKEN_URL_OVERRIDE) ||
    codexOauthTokenEndpoint;
  const clientId = readString(codexOauth.clientId) || codexOauthClientId;
  const cacheKey = [
    tokenEndpoint,
    clientId,
    scope,
    hashSensitiveValue(refreshToken)
  ].join("\n");
  const now = Date.now();
  const cached = codexProbeOauthCache.get(cacheKey);
  if (cached?.accessToken && cached.expiresAtMs > now + 60_000) {
    return cached;
  }
  const inFlight = inFlightCodexProbeOauthRefreshes.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const refresh = refreshCodexProbeAccessTokenUncached(codexOauth, refreshToken, scope, tokenEndpoint, clientId, now)
    .finally(() => {
      if (inFlightCodexProbeOauthRefreshes.get(cacheKey) === refresh) {
        inFlightCodexProbeOauthRefreshes.delete(cacheKey);
      }
    });
  inFlightCodexProbeOauthRefreshes.set(cacheKey, refresh);
  return refresh;
}

async function refreshCodexProbeAccessTokenUncached(
  codexOauth: Record<string, unknown>,
  refreshToken: string,
  scope: string,
  tokenEndpoint: string,
  clientId: string,
  now: number
): Promise<CodexProbeOauthRefreshResult> {
  const timeoutMs = Math.max(1, Number(codexOauth.timeoutMs) || codexOauthDefaultTimeoutMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchWithSystemProxy(tokenEndpoint, {
      body: JSON.stringify({
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        scope
      }),
      headers: {
        "content-type": "application/json"
      },
      method: "POST",
      signal: controller.signal
    });
    const text = await response.text();
    const payload = parseJson(text);
    if (!response.ok) {
      throw new Error(`Codex OAuth token refresh returned HTTP ${response.status}${codexTokenRefreshErrorMessage(payload, text)}`);
    }
    if (!isRecord(payload)) {
      throw new Error("Codex OAuth token refresh returned an invalid JSON payload.");
    }

    const accessToken = readString(payload.access_token) || readString(payload.accessToken);
    if (!accessToken) {
      throw new Error("Codex OAuth token refresh did not return an access token.");
    }

    const result = {
      accessToken,
      accountId: readString(payload.account_id) || readString(payload.accountId) || codexAccountIdFromToken(accessToken),
      expiresAtMs: codexTokenExpiresAtMs(accessToken) ?? now + 30 * 60 * 1000,
      refreshToken: readString(payload.refresh_token) || readString(payload.refreshToken) || refreshToken
    };
    codexProbeOauthCache.set([
      tokenEndpoint,
      clientId,
      scope,
      hashSensitiveValue(refreshToken)
    ].join("\n"), result);
    pruneCodexProbeOauthCache();
    return result;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Codex OAuth token refresh timed out after ${timeoutMs}ms.`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function pruneCodexProbeOauthCache(): void {
  if (codexProbeOauthCache.size <= maxProbeCacheEntries) {
    return;
  }
  const oldestEntries = [...codexProbeOauthCache.entries()]
    .sort(([, left], [, right]) => left.expiresAtMs - right.expiresAtMs)
    .slice(0, codexProbeOauthCache.size - maxProbeCacheEntries);
  for (const [key] of oldestEntries) {
    codexProbeOauthCache.delete(key);
  }
}

async function requestJson(url: string, init: RequestInit): Promise<FetchJsonResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), probeTimeoutMs);

  try {
    const response = await fetchWithSystemProxy(url, {
      ...init,
      redirect: "error",
      signal: controller.signal
    });
    const text = await response.text();
    const headers = responseHeadersRecord(response.headers);
    return {
      detectedProvider: detectedProviderFromHeaders(headers),
      headers,
      payload: parseJson(text),
      status: response.status,
      text
    };
  } catch (error) {
    return {
      text: controller.signal.aborted ? "Request timed out." : networkError(error)
    };
  } finally {
    clearTimeout(timer);
  }
}

function detectProvider(protocols: GatewayProviderProbeProtocolResult[]): DetectedProviderKind | undefined {
  return protocols.find((item) => item.detectedProvider)?.detectedProvider;
}

function responseHeadersRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

function parseProviderUrl(value: string): ParsedProviderUrl {
  const parsed = parseProviderBaseUrl(value);
  const url = new URL(parsed.normalizedInputBaseUrl);
  const hints = uniqueProtocols([...protocolHints(parsed.raw), ...protocolHints(url.hostname)]);

  return {
    ...parsed,
    hints
  };
}

function endpointsForProtocol(
  parsed: ParsedProviderUrl,
  protocol: GatewayProviderProtocol,
  model: string
): ProtocolEndpoint[] {
  const bases = protocol === "openai_responses" || protocol === "openai_chat_completions"
    ? parsed.openaiBaseUrlCandidates
    : protocol === "anthropic_messages" ? parsed.anthropicBaseUrlCandidates : [parsed.geminiBaseUrl];
  return uniqueProtocolEndpoints(bases.flatMap(baseUrl => {
    const endpoints = [inferenceEndpoint(protocol, baseUrl, model)];
    if (protocol === "anthropic_messages") endpoints.push(baseUrl + "/messages");
    if (protocol === "gemini_interactions") endpoints.push(geminiApiEndpoint(baseUrl, "interactions", "v1"));
    return endpoints.map(endpoint => ({ baseUrl, endpoint }));
  }));
}

function geminiApiEndpoint(baseUrl: string, path: string, defaultVersion: "v1" | "v1beta" = "v1beta"): string {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");
  if (/\/v1(?:beta)?$/i.test(normalizedBaseUrl)) {
    return `${normalizedBaseUrl}/${path}`;
  }
  return `${normalizedBaseUrl}/${defaultVersion}/${path}`;
}

function withGeminiKey(url: string, apiKey: string | undefined): string {
  const key = apiKeyCredentialValue(apiKey);
  if (!key) {
    return url;
  }

  const parsed = new URL(url);
  parsed.searchParams.set("key", key);
  return compactProviderUrl(parsed);
}

function openAiHeaders(apiKey: string | undefined): Record<string, string> {
  return authorizationHeaders(apiKey);
}

function anthropicHeaders(apiKey: string | undefined): Record<string, string> {
  const key = apiKeyCredentialValue(apiKey);
  return {
    "anthropic-version": "2023-06-01",
    ...authorizationHeaders(apiKey),
    ...(key ? { "x-api-key": key } : {})
  };
}

function geminiHeaders(apiKey: string | undefined): Record<string, string> {
  const key = apiKeyCredentialValue(apiKey);
  return {
    ...(key?.startsWith("AIza") ? {} : authorizationHeaders(apiKey)),
    ...(key ? { "x-goog-api-key": key } : {})
  };
}

function authorizationHeaders(apiKey: string | undefined): Record<string, string> {
  const trimmed = apiKey?.trim();
  if (!trimmed) {
    return {};
  }
  return {
    authorization: /^Bearer\s+/i.test(trimmed) ? trimmed : `Bearer ${trimmed}`
  };
}

function apiKeyCredentialValue(apiKey: string | undefined): string | undefined {
  const trimmed = apiKey?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.replace(/^Bearer\s+/i, "");
}

function parseModelList(payload: unknown, source: ModelSource): Pick<ModelFetchResult, "modelDisplayNames" | "models"> {
  if (!isRecord(payload)) {
    return {
      models: []
    };
  }

  const items = Array.isArray(payload.data) ? payload.data : Array.isArray(payload.models) ? payload.models : [];
  const models: string[] = [];
  const modelDisplayNames: Record<string, string> = {};

  for (const item of items) {
    const model = readModelId(item, source);
    if (!model) {
      continue;
    }
    models.push(model);

    const displayName = readModelDisplayName(item);
    if (displayName && displayName !== model) {
      modelDisplayNames[model] = displayName;
    }
  }

  const uniqueModels = uniqueStrings(models);
  const uniqueDisplayNames = Object.fromEntries(
    uniqueModels
      .map((model) => [model, modelDisplayNames[model]] as const)
      .filter((entry): entry is [string, string] => Boolean(entry[1]))
  );

  return {
    modelDisplayNames: Object.keys(uniqueDisplayNames).length > 0 ? uniqueDisplayNames : undefined,
    models: uniqueModels
  };
}

function readModelId(value: unknown, source: ModelSource): string | undefined {
  if (typeof value === "string") {
    return source === "gemini" ? stripGeminiModelPrefix(value) : value;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  const rawId = readString(value.id) || (source === "openai" && readString(value.slug)) || readString(value.name) || readString(value.model);
  if (!rawId) {
    return undefined;
  }

  if (source === "gemini") {
    const methods = Array.isArray(value.supportedGenerationMethods)
      ? value.supportedGenerationMethods.map((item) => String(item))
      : [];
    if (methods.length > 0 && !methods.includes("generateContent")) {
      return undefined;
    }
    return stripGeminiModelPrefix(rawId);
  }

  return rawId;
}

function readModelDisplayName(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return readString(value.display_name) || readString(value.displayName) || readString(value.label);
}

function stripGeminiModelPrefix(value: string): string {
  return value.replace(/^models\//i, "");
}

function orderedProtocols(
  parsed: ParsedProviderUrl,
  allowedProtocols: GatewayProviderCapabilityProtocol[] = []
): GatewayProviderCapabilityProtocol[] {
  const ordered = uniqueProtocols([...parsed.hints, ...protocolOrder]);
  if (allowedProtocols.length === 0) {
    return ordered;
  }
  const allowed = new Set(allowedProtocols);
  return ordered.filter((protocol) => allowed.has(protocol));
}

function orderedModelSources(
  parsed: ParsedProviderUrl,
  allowedProtocols: GatewayProviderCapabilityProtocol[] = []
): ModelSource[] {
  const allowedSources = allowedProtocols.length > 0
    ? new Set(allowedProtocols.map(protocolModelSource))
    : undefined;
  const hintedSources = parsed.hints
    .map(protocolModelSource)
    .filter((item): item is ModelSource => Boolean(item));
  const ordered = uniqueModelSources([...hintedSources, ...modelSourceOrder]);
  if (!allowedSources) {
    return ordered;
  }
  return ordered.filter((source) => allowedSources.has(source));
}

function protocolModelSource(protocol: GatewayProviderCapabilityProtocol): ModelSource {
  if (protocol === "anthropic_messages") {
    return "anthropic";
  }
  if (protocol === "gemini_generate_content" || protocol === "gemini_interactions") {
    return "gemini";
  }
  return "openai";
}

function isChatProtocol(protocol: GatewayProviderCapabilityProtocol): protocol is GatewayProviderProtocol {
  return protocol !== "openai_image_generations" &&
    protocol !== "openai_video_generations" &&
    protocol !== "xai_video_generations";
}

function protocolHints(value: string): GatewayProviderCapabilityProtocol[] {
  const normalized = value.toLowerCase();
  const hints: GatewayProviderCapabilityProtocol[] = [];

  if (normalized.includes("chat/completions")) {
    hints.push("openai_chat_completions");
  }
  if (normalized.includes("responses")) {
    hints.push("openai_responses");
  }
  if (normalized.includes("api.openai.com") || normalized.includes("openai")) {
    hints.push("openai_responses");
  }
  if (normalized.includes("anthropic") || normalized.includes("/messages")) {
    hints.push("anthropic_messages");
  }
  if (normalized.includes("interactions") || normalized.includes("gemini_interactions") || normalized.includes("google_interactions")) {
    hints.push("gemini_interactions");
  }
  if (normalized.includes("generativelanguage.googleapis.com") || normalized.includes("gemini") || normalized.includes("generatecontent")) {
    hints.push("gemini_generate_content");
  }
  if (normalized.includes("generativelanguage.googleapis.com")) {
    hints.push("gemini_interactions");
  }
  return hints;
}

function upstreamError(result: FetchJsonResult): string | undefined {
  const message = readPayloadMessage(result.payload);
  if (message) return message;
  if (result.headers?.["content-type"]?.includes("text/event-stream")) {
    for (const line of result.text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const event = parseJson(line.slice(5));
      if (isRecord(event) && (event.error || event.type === "error" || event.type === "response.failed")) {
        return readPayloadMessage(event.response ?? event) ?? readString(event.type);
      }
    }
    return undefined;
  }
  if (result.status && result.status >= 400) {
    if (typeof result.payload === "string") return result.payload;
    const text = result.text.trim();
    if (!result.payload && text && !text.startsWith("<")) return text;
    return text.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
  }
  return undefined;
}

function readResponseMessage(result: FetchJsonResult): string {
  if (!result.status) return result.text || "Request failed.";
  const detail = upstreamError(result) || (result.status < 300 ? "Unexpected inference response." : "");
  return detail ? `HTTP ${result.status}: ${detail}` : `HTTP ${result.status}`;
}

function readPayloadMessage(payload: unknown): string | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const directMessage = readString(payload.message) || readString(payload.error) || readString(payload.detail) || readString(payload.msg);
  if (directMessage) {
    return directMessage;
  }

  if (isRecord(payload.error)) {
    return readString(payload.error.message) || readString(payload.error.type) || readString(payload.error.code);
  }

  return undefined;
}

function parseJson(value: string): unknown {
  if (!value.trim()) {
    return undefined;
  }

  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function codexRequiredScopes(value: unknown): string[] {
  if (value === undefined) {
    return [...codexOauthRequiredScopes];
  }
  if (!Array.isArray(value)) {
    return [...codexOauthRequiredScopes];
  }
  if (value.length === 0) {
    return [];
  }

  const scopes: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !item.trim()) {
      return [...codexOauthRequiredScopes];
    }
    for (const scope of item.split(/\s+/)) {
      const normalized = scope.trim();
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        scopes.push(normalized);
      }
    }
  }
  return scopes.length > 0 ? scopes : [...codexOauthRequiredScopes];
}

function codexOauthScope(configuredScope: string | undefined, requiredScopes: string[]): string {
  return uniqueStrings([
    ...((configuredScope || codexOauthDefaultScope).split(/\s+/)),
    ...requiredScopes
  ]).join(" ");
}

function shouldRefreshCodexProbeToken(
  accessToken: string | undefined,
  codexOauth: Record<string, unknown>,
  requiredScopes: string[]
): boolean {
  if (readBoolean(codexOauth.forceRefresh)) {
    return true;
  }
  if (!accessToken) {
    return readBoolean(codexOauth.refreshIfMissingAccessToken) !== false;
  }
  if (codexAccessTokenExpired(accessToken)) {
    return true;
  }
  return codexMissingRequiredScopes(accessToken, requiredScopes).length > 0;
}

function codexAccessTokenExpired(token: string | undefined): boolean {
  const expiresAtMs = codexTokenExpiresAtMs(token);
  return expiresAtMs !== undefined && Date.now() >= expiresAtMs - 60_000;
}

function codexTokenExpiresAtMs(token: string | undefined): number | undefined {
  const payload = codexJwtPayload(token);
  const exp = typeof payload?.exp === "number" && Number.isFinite(payload.exp) ? payload.exp : undefined;
  return exp !== undefined ? exp * 1000 : undefined;
}

function codexMissingRequiredScopes(token: string, requiredScopes: string[]): string[] {
  if (requiredScopes.length === 0) {
    return [];
  }
  const payload = codexJwtPayload(token);
  if (!payload) {
    return [];
  }
  const scopes = codexTokenScopes(payload);
  if (scopes.length === 0) {
    return [];
  }
  return requiredScopes.filter((scope) => !scopes.includes(scope));
}

function codexTokenScopes(payload: Record<string, unknown>): string[] {
  const scopes: string[] = [];
  const pushScope = (value: unknown) => {
    if (typeof value === "string") {
      scopes.push(...value.split(/\s+/));
      return;
    }
    if (Array.isArray(value)) {
      scopes.push(...value.map(readString).filter((item): item is string => Boolean(item)));
    }
  };
  pushScope(payload.scope);
  pushScope(payload.scopes);
  pushScope(payload.scp);
  return uniqueStrings(scopes);
}

function codexAccountIdFromToken(token: string): string | undefined {
  const payload = codexJwtPayload(token);
  if (!payload) {
    return undefined;
  }
  const auth = isRecord(payload["https://api.openai.com/auth"])
    ? payload["https://api.openai.com/auth"]
    : {};
  return readString(auth.chatgpt_account_id) ||
    readString(auth.account_id) ||
    readString(auth.accountId) ||
    readString(payload.account_id) ||
    readString(payload.accountId);
}

function codexJwtPayload(token: string | undefined): Record<string, unknown> | undefined {
  const encoded = token?.split(".")[1];
  if (!encoded) {
    return undefined;
  }
  try {
    const padded = encoded.padEnd(encoded.length + ((4 - encoded.length % 4) % 4), "=");
    const decoded = Buffer.from(padded.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const payload = JSON.parse(decoded) as unknown;
    return isRecord(payload) ? payload : undefined;
  } catch {
    return undefined;
  }
}

function codexTokenRefreshErrorMessage(payload: unknown, text: string): string {
  const message = readPayloadMessage(payload);
  if (message) {
    return `: ${message}`;
  }
  const trimmed = text.trim();
  return trimmed ? `: ${trimmed.slice(0, 500)}` : "";
}

function readBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  return undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}

function uniqueProtocols(values: GatewayProviderCapabilityProtocol[]): GatewayProviderCapabilityProtocol[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

function uniqueProtocolEndpoints(values: ProtocolEndpoint[]): ProtocolEndpoint[] {
  const seen = new Set<string>();
  const result: ProtocolEndpoint[] = [];
  for (const value of values) {
    const key = `${value.baseUrl}\n${value.endpoint}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(value);
  }
  return result;
}

function uniqueModelSources(values: ModelSource[]): ModelSource[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
