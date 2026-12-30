/**
 * Extracted from gateway/service.ts. Keep this module focused on its named gateway boundary.
 */
import { localAgentProviderApiKey } from "@miwu/core/agents/local-providers/shared";
import { isGatewayProviderEnabled } from "@miwu/core/contracts/app";
import type { AppConfig, GatewayProviderCapability, GatewayProviderCapabilityProtocol, GatewayProviderConfig, GatewayProviderProtocol, ProviderCredentialConfig } from "@miwu/core/contracts/app";
import { findProviderPresetByBaseUrl, providerApiKeySafetyIssue } from "@miwu/core/providers/presets/index";
import { normalizeProviderBaseUrl as normalizeProviderBaseUrlInput } from "@miwu/core/providers/url";
import { providerCapabilityPriority } from "./endpoints";
import { modelRegistryForConfig, parseProviderModelSelector, providerRuntimeId } from "@miwu/core/routing/model-registry";
import { gatewayProviderProtocolFallbackOrder, type CoreGatewayProvider } from "@miwu/core/gateway/internal/shared";

export function responsesTransportForModel(provider: GatewayProviderConfig, model?: string) {
  const responses = normalizedProviderCapabilities(provider, model).find(cap => cap.type === "openai_responses");
  if (responses) return responses.responsesTransport ?? provider.responsesTransport;
  // Never restore a capability that failed detection for this model.
  if (provider.capabilities?.length) return undefined;
  const protocol = normalizeProviderProtocol(provider.type) ?? normalizeProviderProtocol(provider.provider) ?? inferProtocol(provider);
  return protocol === "openai_responses" ? provider.responsesTransport : undefined;
}

export function providerCapabilityForClientProtocol(
  provider: GatewayProviderConfig,
  clientProtocol: GatewayProviderProtocol,
  model?: string
): (GatewayProviderCapability & { type: GatewayProviderProtocol }) | undefined {
  return selectProviderCapability(provider, clientProtocol, normalizedProviderCapabilities(provider, model));
}

function selectProviderCapability(
  provider: GatewayProviderConfig,
  clientProtocol: GatewayProviderProtocol,
  capabilities: GatewayProviderCapability[]
): (GatewayProviderCapability & { type: GatewayProviderProtocol }) | undefined {
  // Keep the legacy OpenRouter Chat preference unless this model actually passed Messages.
  if (clientProtocol === "anthropic_messages" &&
      !capabilities.some(item => item.type === clientProtocol && item.source === "detected")) {
    const openRouterChat = capabilities.find((item) => item.type === "openai_chat_completions" &&
      /^https:\/\/openrouter\.ai\/api\/v1(?:\/|$)/i.test(item.baseUrl || readBaseUrl(provider) || ""));
    if (openRouterChat) {
      return { ...openRouterChat, type: "openai_chat_completions" };
    }
  }
  for (const protocol of providerProtocolPreferenceForClient(clientProtocol)) {
    const capability = capabilities.find(
      (item): item is GatewayProviderCapability & { type: GatewayProviderProtocol } => item.type === protocol &&
        (protocol !== "openai_responses" || (item.responsesTransport ?? provider.responsesTransport) !== "websocket")
    );
    if (capability) return capability;
  }
  return undefined;
}

export function providerProtocolForClientProtocol(
  provider: GatewayProviderConfig,
  clientProtocol: GatewayProviderProtocol,
  model?: string
): GatewayProviderProtocol | undefined {
  const capability = providerCapabilityForClientProtocol(provider, clientProtocol, model);
  return capability?.type ?? fallbackProviderProtocol(provider, clientProtocol, model);
}

function fallbackProviderProtocol(
  provider: GatewayProviderConfig,
  clientProtocol: GatewayProviderProtocol,
  model?: string
): GatewayProviderProtocol | undefined {
  // A failed protocol for this model must not be restored by the provider default.
  if (model && hasModelScopedProtocols(provider)) return undefined;
  const directProtocol =
    normalizeProviderProtocol(provider.type) ??
    normalizeProviderProtocol(provider.provider) ??
    inferProtocol(provider);
  if (directProtocol === "openai_responses" && responsesTransportForModel(provider, model) === "websocket") return undefined;
  return providerProtocolPreferenceForClient(clientProtocol).includes(directProtocol)
    ? directProtocol
    : undefined;
}

/** Resolve all protocol and credential combinations for a single synchronous configuration build. */
export function createProviderProtocolResolver(provider: GatewayProviderConfig) {
  const byModel = new Map<string, GatewayProviderCapability[]>();
  const modelSpecific = provider.capabilities?.some(item => item.models);
  return (client: GatewayProviderProtocol, model: string) => {
    const key = modelSpecific ? model : "";
    let capabilities = byModel.get(key);
    if (!capabilities) {
      capabilities = normalizedProviderCapabilities(provider, model);
      byModel.set(key, capabilities);
    }
    const capability = selectProviderCapability(provider, client, capabilities);
    return { capability, target: capability?.type ?? fallbackProviderProtocol(provider, client, model) };
  };
}

const responseProtocols: GatewayProviderProtocol[] = [
  "openai_responses", "openai_chat_completions", "anthropic_messages", "gemini_interactions", "gemini_generate_content"
];
const chatProtocols: GatewayProviderProtocol[] = [
  "openai_chat_completions", "openai_responses", "anthropic_messages", "gemini_generate_content"
];
const geminiProtocols: GatewayProviderProtocol[] = [
  "gemini_generate_content", "openai_chat_completions", "anthropic_messages", "openai_responses"
];
const interactionProtocols: GatewayProviderProtocol[] = ["gemini_interactions"];

function providerProtocolPreferenceForClient(clientProtocol: GatewayProviderProtocol): readonly GatewayProviderProtocol[] {
  switch (clientProtocol) {
    case "openai_responses": return responseProtocols;
    case "openai_chat_completions": return chatProtocols;
    case "gemini_generate_content": return geminiProtocols;
    case "anthropic_messages": return gatewayProviderProtocolFallbackOrder;
    case "gemini_interactions": return interactionProtocols;
    default: return [clientProtocol];
  }
}

export function findProviderByPublicOrInternalName(config: AppConfig, name: string): GatewayProviderConfig | undefined {
  const normalized = name.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }
  const credentialInternalName = parseProviderCredentialInternalName(name);
  if (credentialInternalName) {
    const internalProviderId = credentialInternalName.providerId.toLowerCase();
    return config.Providers.find((provider) => {
      if (!isGatewayProviderEnabled(provider)) {
        return false;
      }
      return provider.name.trim().toLowerCase() === internalProviderId ||
        providerRuntimeId(provider).toLowerCase() === internalProviderId;
    });
  }
  return modelRegistryForConfig(config).findProvider(normalized);
}

export function activeProviderCredentials(provider: GatewayProviderConfig): ProviderCredentialConfig[] {
  if (!isGatewayProviderEnabled(provider)) {
    return [];
  }
  return (provider.credentials ?? []).filter((credential) =>
    credential.enabled !== false &&
    Boolean(providerCredentialApiKey(credential))
  );
}

export function providerCredentialPriority(credential: ProviderCredentialConfig, index: number): number {
  return Number.isFinite(credential.priority) ? Number(credential.priority) : index + 1;
}

export function toCoreGatewayProviders(provider: GatewayProviderConfig): CoreGatewayProvider[] {
  if (!isGatewayProviderEnabled(provider)) {
    return [];
  }
  const capabilities = normalizedProviderCapabilities(provider);
  const credentials = activeProviderCredentials(provider).sort(compareProviderCredentials);
  const providers: CoreGatewayProvider[] = [];
  for (const capability of capabilities.length ? capabilities : [undefined]) {
    const type =
      capability?.type ??
      normalizeProviderProtocol(provider.type) ??
      normalizeProviderProtocol(provider.provider) ??
      inferProtocol(provider);
    const baseurl = normalizeProviderRuntimeBaseUrl(capability?.baseUrl ?? readBaseUrl(provider), type);
    // Filter models once per protocol. Scoped lists remain independently mutable per credential.
    const models = capability?.models ? modelsForProtocol(provider, type) : provider.models;
    if (!provider.name || !models.length) continue;

    for (let i = 0; i < Math.max(1, credentials.length); i++) {
      const credential = credentials[i];
      const apikey = credential ? providerCredentialApiKey(credential) : provider.apikey || provider.apiKey || provider.api_key;
      const safetyIssue = providerApiKeySafetyIssue({ apiKey: apikey, baseUrl: baseurl ?? "", name: provider.name });
      if (safetyIssue) throw new Error(safetyIssue.message);

      providers.push({
        apikey,
        baseurl,
        billing: provider.billing,
        extraBody: provider.extraBody,
        extraHeaders: provider.extraHeaders,
        models: i > 0 && capability?.models ? models.slice() : models,
        name: credential
          ? providerCredentialInternalName(provider, type, credential)
          : capability
            ? providerCapabilityInternalName(provider, type)
            : providerRuntimeId(provider),
        type
      });
    }
  }
  return providers;
}

function modelsForProtocol(provider: GatewayProviderConfig, type: GatewayProviderCapabilityProtocol): string[] {
  const supported = new Set<string>();
  for (const item of provider.capabilities ?? []) {
    if (item.type !== type) continue;
    if (!item.models) return provider.models.slice();
    for (const model of item.models) supported.add(model);
  }
  // Multiple endpoints may cover different models. Preserve configured order and duplicates.
  return provider.models.filter(model => supported.has(model));
}

function compareProviderCredentials(left: ProviderCredentialConfig, right: ProviderCredentialConfig): number {
  return providerCredentialPriority(left, 0) - providerCredentialPriority(right, 0) ||
    providerCredentialSortKey(left).localeCompare(providerCredentialSortKey(right));
}

export function sortProviderCredentialsForConfig(credentials: ProviderCredentialConfig[]): ProviderCredentialConfig[] {
  return [...credentials].sort(compareProviderCredentials);
}

export function hasModelScopedProtocols(provider: GatewayProviderConfig): boolean {
  return Boolean(provider.capabilities?.some(item => item.models && normalizeProviderProtocol(item.type)));
}

export function normalizedProviderCapabilities(provider: GatewayProviderConfig, model?: string): GatewayProviderCapability[] {
  const capabilities = Array.isArray(provider.capabilities) ? provider.capabilities : [];
  const byProtocol = new Map<GatewayProviderCapabilityProtocol, GatewayProviderCapability | undefined>();
  for (const capability of capabilities) {
    const type = normalizeProviderCapabilityProtocol(capability.type);
    if (!type) continue;
    // The first declaration sets protocol order even when it doesn't cover this model.
    if (!byProtocol.has(type)) byProtocol.set(type, undefined);
    if (model && capability.models && !capability.models.includes(model)) continue;
    if (!capability.baseUrl?.trim()) continue;
    const existing = byProtocol.get(type);
    if (!existing || providerCapabilityPriority(capability, model) < providerCapabilityPriority(existing, model)) {
      byProtocol.set(type, capability);
    }
  }

  const normalized: GatewayProviderCapability[] = [];
  for (const [type, capability] of byProtocol) {
    if (capability) normalized.push({ ...capability, baseUrl: capability.baseUrl.trim(), type });
  }
  const locked = lockedProviderPresetProtocols(provider, normalized);
  if (!locked) return normalized;

  const matches = normalized.filter(item => locked.includes(item.type));
  // A provider-wide preset cannot restore a protocol that failed for this model.
  if (matches.length || (model && hasModelScopedProtocols(provider))) return matches;

  const baseUrl = normalizeProviderRuntimeBaseUrl(readBaseUrl(provider), locked[0]);
  return baseUrl ? [{ baseUrl, source: "preset", type: locked[0] }] : [];
}

const geminiPresetProtocols: GatewayProviderProtocol[] = ["gemini_generate_content", "gemini_interactions"];
const nvidiaPresetProtocols: GatewayProviderProtocol[] = ["openai_chat_completions"];

function lockedProviderPresetProtocols(
  provider: GatewayProviderConfig,
  capabilities: GatewayProviderCapability[]
): readonly GatewayProviderCapabilityProtocol[] | undefined {
  const baseUrls: string[] = [];
  const providerUrl = readBaseUrl(provider)?.trim();
  if (providerUrl) baseUrls.push(providerUrl);
  for (const { baseUrl } of capabilities) {
    if (!baseUrls.includes(baseUrl)) baseUrls.push(baseUrl);
  }

  const hasGeminiOpenAiEndpoint = baseUrls.some((url) =>
    /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/openai(?:\/|$)/i.test(url)
  );
  for (const baseUrl of baseUrls) {
    const presetId = findProviderPresetByBaseUrl(baseUrl)?.id;
    if (presetId === "gemini" && !hasGeminiOpenAiEndpoint) {
      return geminiPresetProtocols;
    }
    if (presetId === "nvidia") {
      // NVIDIA NIM exposes OpenAI Chat Completions at this official endpoint,
      // but not the Responses API. Ignore stale or auth-only probe results that
      // would otherwise route Codex directly to a non-existent /responses path.
      return nvidiaPresetProtocols;
    }
  }

  return undefined;
}

export function providerCapabilityInternalName(provider: GatewayProviderConfig, protocol: GatewayProviderCapabilityProtocol): string {
  return `${providerRuntimeId(provider)}::${protocol}`;
}

function providerCapabilityLegacyInternalName(providerName: string, protocol: GatewayProviderCapabilityProtocol): string {
  return `${providerName}::${protocol}`;
}

export function providerCapabilityNameMatches(provider: GatewayProviderConfig, protocol: GatewayProviderCapabilityProtocol, value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return providerCapabilityInternalName(provider, protocol).toLowerCase() === normalized ||
    providerCapabilityLegacyInternalName(provider.name, protocol).toLowerCase() === normalized;
}

export function sanitizeHeaderValue(value: unknown): string {
  // HTTP header values must be ByteString (code point <= 255). Values derived
  // from user-facing names — model selectors like "小米mimo/...", provider
  // names, route reasons — can contain non-ASCII characters that crash Node's
  // fetch/undici with "Cannot convert argument to a ByteString" (surfaced as
  // 502). Normalize to ASCII while preserving case and printable punctuation.
  const text = typeof value === "string" && value.trim() ? value : "unknown";
  const sanitized = text
    .replace(/[^\x20-\x7E]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  return sanitized || "unknown";
}

export function providerCredentialInternalName(
  provider: GatewayProviderConfig,
  protocol: GatewayProviderCapabilityProtocol,
  credential: ProviderCredentialConfig
): string {
  return `${providerCapabilityInternalName(provider, protocol)}::cred:${providerCredentialSlug(providerCredentialRuntimeId(provider, credential))}`;
}

export function parseProviderCredentialInternalName(value: string | undefined): {
  credentialSlug: string;
  providerId: string;
  protocol: GatewayProviderCapabilityProtocol;
} | undefined {
  const marker = "::cred:";
  const markerIndex = value?.lastIndexOf(marker) ?? -1;
  if (!value || markerIndex <= 0) {
    return undefined;
  }
  const baseName = value.slice(0, markerIndex);
  const credentialSlug = value.slice(markerIndex + marker.length).trim();
  const protocolSeparator = baseName.lastIndexOf("::");
  if (!credentialSlug || protocolSeparator <= 0) {
    return undefined;
  }
  const protocol = normalizeProviderCapabilityProtocol(baseName.slice(protocolSeparator + 2));
  const providerId = baseName.slice(0, protocolSeparator).trim();
  return protocol && providerId ? { credentialSlug, providerId, protocol } : undefined;
}

export function providerCredentialSlug(value: string | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "key";
}

export function providerCredentialRuntimeId(
  provider: GatewayProviderConfig,
  credential: ProviderCredentialConfig,
  index = provider.credentials?.indexOf(credential) ?? -1
): string {
  const explicitId = credential.id?.trim();
  if (explicitId) {
    return explicitId;
  }
  const oneBasedIndex = index >= 0 ? index + 1 : 1;
  const label = credential.name?.trim() || credential.label?.trim();
  return label ? `${providerCredentialSlug(label)}-${oneBasedIndex}` : `key-${oneBasedIndex}`;
}

function providerCredentialSortKey(credential: ProviderCredentialConfig): string {
  return providerCredentialSlug(credential.id || credential.name || credential.label);
}

export function providerCredentialApiKey(credential: ProviderCredentialConfig): string {
  if (credential.authRef) return localAgentProviderApiKey;
  return credential.api_key || credential.apiKey || credential.apikey || "";
}

export function findProviderCredentialByRuntimeId(
  provider: GatewayProviderConfig,
  credentialId: string
): ProviderCredentialConfig | undefined {
  const normalizedId = credentialId.trim();
  const normalizedSlug = providerCredentialSlug(normalizedId);
  return (provider.credentials ?? []).find((credential, index) => {
    const runtimeId = providerCredentialRuntimeId(provider, credential, index);
    return runtimeId === normalizedId || providerCredentialSlug(runtimeId) === normalizedSlug || credential.id?.trim() === normalizedId;
  });
}

export function findProviderCredentialBySlug(
  provider: GatewayProviderConfig,
  credentialSlug: string
): ProviderCredentialConfig | undefined {
  const normalizedSlug = providerCredentialSlug(credentialSlug);
  return (provider.credentials ?? []).find((credential, index) => providerCredentialSlug(providerCredentialRuntimeId(provider, credential, index)) === normalizedSlug);
}

export function normalizeProviderProtocol(value: unknown): GatewayProviderProtocol | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "openai" || normalized === "openai_responses") {
    return "openai_responses";
  }
  if (normalized === "openai_chat" || normalized === "openai_chat_completions") {
    return "openai_chat_completions";
  }
  if (normalized === "anthropic" || normalized === "anthropic_messages") {
    return "anthropic_messages";
  }
  if (normalized === "gemini" || normalized === "gemini_generate_content") {
    return "gemini_generate_content";
  }
  if (
    normalized === "gemini_interactions" ||
    normalized === "gemini-interactions" ||
    normalized === "google_interactions" ||
    normalized === "google-interactions" ||
    normalized === "interactions" ||
    normalized === "interaction"
  ) {
    return "gemini_interactions";
  }
  return undefined;
}

export function normalizeProviderCapabilityProtocol(value: unknown): GatewayProviderCapabilityProtocol | undefined {
  const chatProtocol = normalizeProviderProtocol(value);
  if (chatProtocol) {
    return chatProtocol;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "openai_image_generations" || normalized === "openai_images") {
    return "openai_image_generations";
  }
  if (normalized === "openai_video_generations" || normalized === "openai_videos") {
    return "openai_video_generations";
  }
  if (normalized === "xai_video_generations" || normalized === "xai_videos") {
    return "xai_video_generations";
  }
  return undefined;
}

export function inferProtocol(provider: GatewayProviderConfig): GatewayProviderProtocol {
  const url = readBaseUrl(provider)?.toLowerCase() ?? "";
  const transformerNames = provider.transformer ? JSON.stringify(provider.transformer).toLowerCase() : "";
  if (/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/openai(?:\/|$)/.test(url)) {
    return "openai_chat_completions";
  }
  if (url.includes("/interactions") || transformerNames.includes("gemini_interactions")) {
    return "gemini_interactions";
  }
  if (url.includes("generativelanguage.googleapis.com") || transformerNames.includes("gemini")) {
    return "gemini_generate_content";
  }
  if (url.includes("anthropic") || transformerNames.includes("anthropic")) {
    return "anthropic_messages";
  }
  return "openai_chat_completions";
}

export function resolveResponseProviderProtocol(headers: Headers, config: AppConfig | undefined): GatewayProviderProtocol | undefined {
  const miwuProtocol = normalizeProviderProtocol(headers.get("x-miwu-provider-protocol"));
  if (miwuProtocol) {
    return miwuProtocol;
  }
  const providerName =
    headers.get("x-gateway-target-provider-name")?.trim() ||
    headers.get("x-gateway-target-provider")?.trim();
  if (!providerName) {
    return undefined;
  }
  const credentialInternalName = parseProviderCredentialInternalName(providerName);
  if (credentialInternalName) {
    return normalizeProviderProtocol(credentialInternalName.protocol);
  }
  const provider = config ? findProviderByPublicOrInternalName(config, providerName) : undefined;
  if (!provider) {
    return normalizeProviderProtocol(providerName);
  }
  const capability = normalizedProviderCapabilities(provider).find((item) =>
    providerCapabilityNameMatches(provider, item.type, providerName)
  );
  if (capability && normalizeProviderProtocol(capability.type)) {
    return normalizeProviderProtocol(capability.type);
  }
  return normalizeProviderProtocol(provider.type) ?? normalizeProviderProtocol(provider.provider) ?? inferProtocol(provider);
}

export function resolveProviderLogName(headers: Headers, config: AppConfig | undefined, fallbackModel?: string): string | undefined {
  const providerSelector =
    headers.get("x-gateway-target-provider-name")?.trim() ||
    headers.get("x-gateway-target-provider")?.trim();
  const headerProvider = providerSelector && config
    ? findProviderByPublicOrInternalName(config, providerSelector)
    : undefined;
  if (headerProvider) {
    return headerProvider.name;
  }

  const routeProvider = parseProviderModelSelector(fallbackModel)?.provider;
  const modelProvider = routeProvider && config
    ? findProviderByPublicOrInternalName(config, routeProvider)
    : undefined;
  return modelProvider?.name;
}

function normalizeProviderRuntimeBaseUrl(value: string | undefined, type: GatewayProviderCapabilityProtocol): string | undefined {
  if (!value) {
    return undefined;
  }
  return normalizeProviderBaseUrlInput(value, normalizeProviderProtocol(type)) || undefined;
}

function readBaseUrl(provider: GatewayProviderConfig): string | undefined {
  return provider.baseurl || provider.baseUrl || provider.api_base_url;
}
