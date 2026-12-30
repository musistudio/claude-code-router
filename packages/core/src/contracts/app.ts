import { catalogAgentId, catalogClient, catalogLabels } from "./agent-catalog";
import type { PluginPageLayout, PluginPageBlock, PluginPageIcon, PluginPageAction, PluginPageBadge } from "./plugin-page";
import type { TrayTextConfig } from "./tray-text";
import { configuredScheduler } from "./account-scheduler";

export type AgentAppPaths = {
  antigravityAppPath?: string;
  chatgptAppPath?: string;
  opencodeAppPath?: string;
  workbuddyAppPath?: string;
};

export type AppInfo = AgentAppPaths & {
  cliPath?: string;
  configDbFile: string;
  configDir: string;
  dataDir: string;
  desktop: boolean;
  launchAtLoginSupported: boolean;
  requestLogsDbFile: string;
  name: string;
  platform: string;
  usageDbFile: string;
  version: string;
};

export type AppDataExportResult = {
  canceled: boolean;
  exportedAt?: string;
  file?: string;
};

export type AppCaptureElementPngRequest = {
  borderRadius?: number;
  exportId?: string;
  fileName: string;
  output?: {
    height: number;
    width: number;
  };
  rect: {
    height: number;
    width: number;
    x: number;
    y: number;
  };
};

export type AppCaptureElementPngResult = {
  canceled: boolean;
  file?: string;
};

export type AppImageExportTargetRequest = {
  fileName: string;
};

export type AppImageExportTargetResult = {
  canceled: boolean;
  exportId?: string;
  file?: string;
};

export type AppRenderHtmlPngRequest = {
  borderRadius?: number;
  exportId?: string;
  fileName: string;
  html: string;
  output?: {
    height: number;
    width: number;
  };
  size: {
    height: number;
    width: number;
  };
};

export type AppRenderHtmlPngResult = {
  canceled: boolean;
  file?: string;
};

export type AppUpdateState =
  | "idle"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "installing"
  | "error";

export type AppUpdateDownloadProgress = {
  bytesPerSecond?: number;
  percent?: number;
  total?: number;
  transferred?: number;
};

export type AppUpdateStatus = {
  availableVersion?: string;
  canCheck: boolean;
  canDownload: boolean;
  canInstall: boolean;
  currentVersion: string;
  downloadedAt?: string;
  feedUrl?: string;
  lastCheckedAt?: string;
  lastError?: string;
  progress?: AppUpdateDownloadProgress;
  releaseDate?: string;
  releaseName?: string;
  releaseNotes?: string;
  state: AppUpdateState;
  supported: boolean;
};

export const BUILTIN_FUSION_TOOL_SERVER_NAME = "miwu-fusion-builtins";
export const BUILTIN_FUSION_VISION_TOOL_NAME = "vision_understand";
export const BUILTIN_FUSION_WEB_SEARCH_TOOL_NAME = "web_search";
export const BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME = "image_generation";
export const BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME = "video_generation";
export const GROK_API_MEDIA_BASE_URL = "https://api.x.ai/v1";
export const GROK_API_DEFAULT_IMAGE_MODEL = "grok-imagine-image-quality";
export const GROK_API_DEFAULT_VIDEO_MODEL = "grok-imagine-video";
// Legacy sentinel retained only to migrate configs created before media execution
// moved from the Grok CLI subprocess to the Grok API.
export const GROK_CLI_MEDIA_MODEL_SELECTOR = "grok-cli";
export const MEDIA_TOOLS_MCP_SERVER_NAME = "miwu-media-tools";
export const MEDIA_IMAGE_GENERATE_TOOL_PREFIX = "image_generate";
export const MEDIA_IMAGE_EDIT_TOOL_PREFIX = "image_edit";
export const MEDIA_VIDEO_START_TOOL_PREFIX = "video_generate";
export const MEDIA_JOB_GET_TOOL_PREFIX = "media_job_get";
export const MEDIA_JOB_CANCEL_TOOL_PREFIX = "media_job_cancel";

// Legacy names are retained only so configs created by the first Grok-specific
// implementation can be opened and migrated into the generic media tools.
export const BUILTIN_FUSION_GROK_MEDIA_TOOL_NAME = "grok_media";
export const GROK_MEDIA_MCP_SERVER_NAME = MEDIA_TOOLS_MCP_SERVER_NAME;
export const GROK_MEDIA_IMAGE_GENERATE_TOOL_NAME = "grok_media_image_generate";
export const GROK_MEDIA_IMAGE_EDIT_TOOL_NAME = "grok_media_image_edit";
export const GROK_MEDIA_VIDEO_START_TOOL_NAME = "grok_media_video_start";
export const GROK_MEDIA_JOB_GET_TOOL_NAME = "grok_media_job_get";
export const GROK_MEDIA_JOB_CANCEL_TOOL_NAME = "grok_media_job_cancel";
export const GROK_MEDIA_CAPABILITIES_TOOL_NAME = "grok_media_capabilities";
export const GROK_MEDIA_FUSION_TOOL_NAMES = [
  GROK_MEDIA_IMAGE_GENERATE_TOOL_NAME,
  GROK_MEDIA_IMAGE_EDIT_TOOL_NAME,
  GROK_MEDIA_VIDEO_START_TOOL_NAME,
  GROK_MEDIA_JOB_GET_TOOL_NAME,
  GROK_MEDIA_JOB_CANCEL_TOOL_NAME,
  GROK_MEDIA_CAPABILITIES_TOOL_NAME
] as const;

export type GatewayProviderProtocol =
  | "openai_responses"
  | "openai_chat_completions"
  | "anthropic_messages"
  | "gemini_generate_content"
  | "gemini_interactions";

export type GatewayMediaProtocol =
  | "openai_image_generations"
  | "openai_video_generations"
  | "xai_video_generations";

export type GatewayProviderCapabilityProtocol = GatewayProviderProtocol | GatewayMediaProtocol;

export type GatewayProviderConfig = {
  /** Omitted on legacy providers, which accept both Responses transports. */
  responsesTransport?: "http" | "websocket" | "both";
  account?: ProviderAccountConfig;
  api_base_url?: string;
  api_key?: string;
  apiKey?: string;
  apikey?: string;
  baseUrl?: string;
  baseurl?: string;
  billing?: unknown;
  capabilities?: GatewayProviderCapability[];
  credentials?: ProviderCredentialConfig[];
  extraBody?: unknown;
  extraHeaders?: unknown;
  /**
   * Keep vendor `thinking` / `reasoning_split` request parameters on OpenAI-protocol requests
   * instead of stripping them. Required by upstreams such as Ark that use `thinking` to toggle
   * reasoning; leave off for strict OpenAI-compatible upstreams that reject unknown parameters.
   *
   * Must be a JSON boolean; the string `"true"` is ignored, like the other boolean fields.
   */
  forwardThinkingParameters?: boolean;
  /** Set false for upstreams that reject defer_loading tool declarations. */
  supportsDeferredTools?: boolean;
  icon?: string;
  id?: string;
  enabled?: boolean;
  autoFetchModels?: boolean;
  autoFetchKnownModels?: string[];
  modelDescriptions?: Record<string, string>;
  modelDisplayNames?: Record<string, string>;
  modelMetadata?: Record<string, ProviderModelMetadata>;
  models: string[];
  name: string;
  provider?: string;
  protocolDetectionMode?: "auto" | "manual";
  transformer?: unknown;
  type?: GatewayProviderProtocol | string;
};

export function isGatewayProviderEnabled(provider: Pick<GatewayProviderConfig, "enabled">): boolean {
  return provider.enabled !== false;
}

export type ProviderReasoningLevel = {
  description: string;
  effort: string;
};

export type ProviderModelCapabilities = {
  imageInput?: boolean;
  webSearch?: boolean;
};

export type ProviderModelPricing = {
  cacheReadUsdPerMillionTokens?: number;
  /** Legacy cache-write price, treated as the 5-minute price when no explicit 5m price exists. */
  cacheWriteUsdPerMillionTokens?: number;
  cacheWrite1hUsdPerMillionTokens?: number;
  cacheWrite5mUsdPerMillionTokens?: number;
  inputUsdPerMillionTokens?: number;
  outputUsdPerMillionTokens?: number;
};

export type ProviderModelOpenRouterDiscountRoutingConfig = {
  allowFallbacks?: boolean;
  cacheHitRate?: number;
  enabled?: boolean;
  endpointTtlMs?: number;
  minOutputTokens?: number;
  minSavingsRatio?: number;
  minSavingsUsd?: number;
  minUptime5m?: number;
  outputTokenRatio?: number;
  providerBlacklist?: string[];
  requireParameters?: boolean;
  respectExistingProviderOrder?: boolean;
};

export type ProviderModelMetadata = {
  additionalSpeedTiers?: unknown[];
  capabilities?: ProviderModelCapabilities;
  contextWindowPinned?: boolean;
  contextWindow?: number;
  defaultReasoningLevel?: string | null;
  defaultReasoningSummary?: string;
  effectiveContextWindowPercent?: number;
  /** Model-level override for provider forwardThinkingParameters. */
  forwardThinkingParameters?: boolean;
  maxContextWindow?: number;
  maxOutputTokens?: number;
  openRouterDiscountRouting?: ProviderModelOpenRouterDiscountRoutingConfig;
  pricing?: ProviderModelPricing;
  reasoningEffortMap?: Record<string, string>;
  reasoningRequired?: boolean;
  serviceTiers?: unknown[];
  /** Model-level override for provider supportsDeferredTools. */
  supportsDeferredTools?: boolean;
  supportsFastMode?: boolean;
  supportedReasoningLevels?: ProviderReasoningLevel[];
  supportsReasoningSummaries?: boolean;
};

export function effectiveProviderModelSupportsDeferredTools(
  provider: Pick<GatewayProviderConfig, "modelMetadata" | "supportsDeferredTools"> | undefined,
  model: string | undefined
): boolean {
  const modelValue = model ? provider?.modelMetadata?.[model]?.supportsDeferredTools : undefined;
  if (typeof modelValue === "boolean") {
    return modelValue;
  }
  return provider?.supportsDeferredTools !== false;
}

export function effectiveProviderModelForwardThinkingParameters(
  provider: Pick<GatewayProviderConfig, "forwardThinkingParameters" | "modelMetadata"> | undefined,
  model: string | undefined
): boolean {
  const modelValue = model ? provider?.modelMetadata?.[model]?.forwardThinkingParameters : undefined;
  if (typeof modelValue === "boolean") {
    return modelValue;
  }
  return provider?.forwardThinkingParameters === true;
}

export function effectiveContextWindowPercentFor(metadata: ProviderModelMetadata | undefined): number | undefined {
  if (metadata?.contextWindowPinned) {
    return 100;
  }
  const percent = metadata?.effectiveContextWindowPercent;
  return percent !== undefined && Number.isFinite(percent) && percent > 0 && percent <= 100
    ? percent
    : undefined;
}

export type ProviderCredentialConfig = {
  /** Imported Kimi provider id or a scheduler-owned Codex login reference. Never a token. */
  authRef?: string;
  account?: ProviderAccountConfig;
  api_key?: string;
  apiKey?: string;
  apikey?: string;
  enabled?: boolean;
  id?: string;
  label?: string;
  name?: string;
  limits?: ApiKeyLimitConfig;
  priority?: number;
  weight?: number;
};

export type ProviderAccountAuthMode = "provider-api-key" | "provider-api-key-raw" | "none";
export type ProviderAccountConnectorSource = "standard" | "http-json" | "webcontent-json" | "plugin" | "local-estimate" | "merged" | "unsupported";
export type ProviderAccountStatus = "ok" | "warning" | "critical" | "error" | "unsupported";
export type ProviderAccountMeterKind = "balance" | "subscription" | "quota" | "time_window" | "tokens" | "requests";
export type ProviderAccountMeterUnit = "USD" | "CNY" | "hours" | "minutes" | "tokens" | "requests" | string;
export type ProviderAccountMeterWindow = "5h" | "daily" | "weekly" | "monthly" | string;
export type ProviderAccountHttpJsonParser = "grok-subscription" | "kimi-code-usages" | "new-api-key-usage" | "new-api-user-self";
export type ProviderAccountBrowserCredentialsMode = "include" | "omit" | "same-origin";

export type ProviderAccountConfig = {
  connectors?: ProviderAccountConnectorConfig[];
  enabled?: boolean;
  refreshIntervalMs?: number;
};

export type ProviderAccountConnectorConfig =
  | ProviderAccountStandardConnectorConfig
  | ProviderAccountHttpJsonConnectorConfig
  | ProviderAccountWebContentJsonConnectorConfig
  | ProviderAccountPluginConnectorConfig
  | ProviderAccountLocalEstimateConnectorConfig;

export type ProviderAccountConnectorBaseConfig = {
  id?: string;
  type: ProviderAccountConnectorSource;
};

export type ProviderAccountStandardConnectorConfig = ProviderAccountConnectorBaseConfig & {
  auth?: ProviderAccountAuthMode;
  endpoint?: string;
  endpoints?: string[];
  headers?: Record<string, string>;
  type: "standard";
};

export type ProviderAccountHttpJsonConnectorConfig = ProviderAccountConnectorBaseConfig & {
  auth?: ProviderAccountAuthMode;
  body?: unknown;
  endpoint: string;
  headers?: Record<string, string>;
  mapping: ProviderAccountMappingConfig;
  method?: "GET" | "POST";
  parser?: ProviderAccountHttpJsonParser;
  type: "http-json";
};

export type ProviderAccountWebContentJsonConnectorConfig = ProviderAccountConnectorBaseConfig & {
  body?: unknown;
  browser?: {
    credentials?: ProviderAccountBrowserCredentialsMode;
    headerTemplates?: Record<string, string>;
    loginUrl?: string;
    partition?: "built-in-browser";
    requestOrigin?: string;
    timeoutMs?: number;
  };
  endpoint: string;
  headers?: Record<string, string>;
  mapping: ProviderAccountMappingConfig;
  method?: "GET" | "POST";
  parser?: ProviderAccountHttpJsonParser;
  type: "webcontent-json";
};

export type ProviderAccountPluginConnectorConfig = ProviderAccountConnectorBaseConfig & {
  connectorId: string;
  options?: unknown;
  pluginId: string;
  type: "plugin";
};

export type ProviderAccountLocalEstimateConnectorConfig = ProviderAccountConnectorBaseConfig & {
  type: "local-estimate";
  windows: ProviderAccountLocalWindowConfig[];
};

export type ProviderAccountLocalWindowConfig = {
  id: string;
  label: string;
  limit: number;
  unit: "hours" | "tokens" | "requests";
  window: ProviderAccountMeterWindow;
};

export type ProviderAccountMappingConfig = {
  meters: ProviderAccountMappedMeterConfig[];
  message?: string;
  status?: string;
};

export type ProviderAccountMappedNumberExpression = number | string | Array<number | string>;
export type ProviderAccountMappedStringExpression = string | string[];

export type ProviderAccountMappedMeterConfig = {
  id: string;
  kind?: ProviderAccountMeterKind;
  label: string;
  limit?: ProviderAccountMappedNumberExpression;
  remaining?: ProviderAccountMappedNumberExpression;
  resetAt?: ProviderAccountMappedStringExpression;
  unit?: ProviderAccountMeterUnit;
  used?: ProviderAccountMappedNumberExpression;
  window?: ProviderAccountMeterWindow;
};

export type ProviderAccountMeterDetail = {
  description?: string;
  effectiveAt?: string;
  expiresAt?: string;
  id?: string;
  label?: string;
  redeemable?: boolean;
  status?: string;
};

export type ProviderAccountMeter = {
  details?: ProviderAccountMeterDetail[];
  id: string;
  kind: ProviderAccountMeterKind;
  label: string;
  limit?: number;
  remaining?: number;
  resetAt?: string;
  source?: ProviderAccountConnectorSource;
  unit: ProviderAccountMeterUnit;
  used?: number;
  window?: ProviderAccountMeterWindow;
};

export type ProviderAccountConnectorError = {
  connectorId?: string;
  message: string;
  source: ProviderAccountConnectorSource;
};

export type ProviderAccountSnapshot = {
  credentialId?: string;
  credentialLabel?: string;
  errors?: ProviderAccountConnectorError[];
  message?: string;
  meters: ProviderAccountMeter[];
  nextRefreshAt?: string;
  provider: string;
  source: ProviderAccountConnectorSource;
  status: ProviderAccountStatus;
  updatedAt: string;
};

export type SchedulerVendor = "codex" | "claude-code";
export type DirectSelection = { revision: number; defaults: Partial<Record<SchedulerVendor, string>> };
export type DirectCheck = { vendor: SchedulerVendor; id?: string; conflicts: string[] };
export type AccountSwitchPolicy = {
  strategy: "quota" | "earliest-reset" | "round-robin";
  threshold: number;
  // Codex task failover alone never grants permission to replace auth.json.
  systemLogin?: boolean;
};
export type PoolAutoStatus = {
  enabled: boolean;
  policy?: AccountSwitchPolicy;
  state: "idle" | "checking" | "available" | "outside" | "unknown" | "empty" | "waiting" | "switched" | "failed";
  switchedAt?: string;
  lastEvent?: PoolEvent;
};
export type PoolEvent = {
  at: number; agent: string; session: string; group?: string; label: string;
  node?: string; reason: "quota" | "refresh" | "reauth" | "proxy" | "empty" | "reconnect" | "unknown";
};
export type AccountGroup = { id: string; name: string; members: string[]; profiles: string[]; exits?: Record<string, string> };
export type AccountGroups = {
  revision: number;
  groups: AccountGroup[];
  members: { key: string; label: string; kind: "codex" | "claude-code" | "gateway" }[];
  profiles: { key: string; label: string }[];
  enforced: boolean;
};
export type AccountGroupChange =
  | { action: "group-save"; revision: number; id?: string; name: string; members: string[]; profiles: string[]; exits?: Record<string, string> }
  | { action: "group-delete"; revision: number; id: string };
export type AccountQuota = {
  state: "ready" | "unavailable" | "reauth" | "unsupported";
  meters: ProviderAccountMeter[];
};
export type AccountProxyNode = { id: string; address: string; ip?: string; verify?: boolean; exclusive?: boolean; authenticated: boolean };
export type AccountProxySettings = {
  revision: number;
  pools: { id: string; name: string; nodes: AccountProxyNode[] }[];
  bindings: Partial<Record<SchedulerVendor, string>>;
};
export type AccountProxyAssignment = { nodeId: string; pinned: boolean };
export type AccountProxyChange = { revision: number; vendor: SchedulerVendor } & (
  | { action: "proxy-save"; id?: string; name: string; nodes: { id?: string; url?: string; ip?: string; verify?: boolean; exclusive?: boolean }[] }
  | { action: "proxy-delete"; id: string }
  | { action: "proxy-bind"; poolId: string | null }
  | { action: "proxy-assign"; id: string; fileName?: string; nodeId: string | null }
);
export type AccountFolder = {
  directory: string;
  files: { name: string; id: string; email?: string; current?: boolean; apiKeyOnly?: boolean; proxy?: AccountProxyAssignment }[];
  skipped: number;
  unavailable?: boolean;
};
export type SchedulerAccountRequest =
  | AccountProxyChange
  | AccountGroupChange
  | { action: "scheduler-status" }
  | { action: "group-list" }
  | { action: "proxy-list" }
  | { action: "proxy-check"; revision: number; nodeId?: string; url?: string }
  | { action: "proxy-launch"; vendor: SchedulerVendor; groupId?: string; agent?: "codex" | "pi"; model?: string }
  | { action: "auto-status"; vendor: SchedulerVendor }
  | { action: "auto-switch"; vendor: SchedulerVendor; enabled: boolean; policy?: AccountSwitchPolicy }
  | { action: "pool-pick" | "pool-list" | "pool-clear"; vendor: SchedulerVendor }
  | { action: "pool-quota"; vendor: SchedulerVendor; id: string; name: string }
  | { action: "login-quota"; vendor: SchedulerVendor; id: string }
  | { action: "import-account"; vendor: SchedulerVendor; name: string; id: string; confirm: true }
  | { action: "pool-switch"; vendor: SchedulerVendor; id: string; confirm: true }
  | { action: "switch-auth"; vendor: SchedulerVendor; id: string; confirm: true }
  | { action: "use"; vendor: SchedulerVendor; id: string; revision: number }
  | { action: "reset"; vendor: SchedulerVendor; revision: number }
  | { action: "check"; vendor: SchedulerVendor; id?: string }
  | { action: "direct"; vendor: SchedulerVendor; id: string; usage?: boolean }
  | { action: "list"; poolVendor?: SchedulerVendor }
  | { action: "login"; vendor: SchedulerVendor; label?: string; id?: string; directOnly?: boolean }
  | { action: "cancel" | "refresh" | "logout" | "claude-usage"; id: string };

export type SchedulerAccount = {
  proxy?: AccountProxyAssignment;
  current?: boolean;
  email?: string;
  id: string;
  vendor: SchedulerVendor;
  label: string;
  state: "ready" | "login" | "reauth" | "limited" | "unavailable";
  snapshot?: ProviderAccountSnapshot;
  retryAt?: string;
};
export type SchedulerAccountResult = {
  scheduler?: import("./account-scheduler").SchedulerStatus;
  groups?: AccountGroups;
  proxies?: AccountProxySettings;
  exitIp?: string;
  folder?: AccountFolder;
  auto?: PoolAutoStatus;
  quota?: AccountQuota;
  fileAuthVendors?: SchedulerVendor[];
  canPickAccountFolder?: boolean;
  imported?: { id: string; existing: boolean };
  direct?: DirectSelection;
  check?: DirectCheck;
  shellCommand?: string;
  accounts: SchedulerAccount[];
  login?: { id: string; vendor: SchedulerVendor; state: "pending" | "done" | "failed"; error?: string };
  launched?: string;
  codexModels?: string[];
};

export type ProviderAccountSnapshotRequestOptions = {
  forceRefresh?: boolean;
};

export type ProviderDeepLinkPayload = {
  account?: ProviderAccountConfig;
  apiKey?: string;
  baseUrl: string;
  capabilities?: GatewayProviderCapability[];
  icon?: string;
  modelDescriptions?: Record<string, string>;
  modelDisplayNames?: Record<string, string>;
  modelMetadata?: Record<string, ProviderModelMetadata>;
  models: string[];
  name?: string;
  protocol?: GatewayProviderProtocol;
  source?: string;
};

export type ProviderManifestDeepLinkPayload = {
  url: string;
};

export type ProviderManifestFetchRequest = {
  url: string;
};

export type ProviderManifestFetchResult = {
  fetchedAt: string;
  provider: ProviderDeepLinkPayload;
  url: string;
};

export type LocalAgentProviderKind = "claude-code" | "codex" | "grok" | "kimi" | "opencode" | "zcode";

export type LocalAgentProviderStatus = "available" | "locked" | "missing";

export type LocalAgentProviderCandidate = {
  detail?: string;
  id: string;
  importable: boolean;
  kind: LocalAgentProviderKind;
  modelDisplayNames?: Record<string, string>;
  modelMetadata?: Record<string, ProviderModelMetadata>;
  models: string[];
  name: string;
  protocol: GatewayProviderProtocol;
  sourceFile?: string;
  status: LocalAgentProviderStatus;
};

export type LocalAgentProviderImportRequest = {
  id: string;
  providerNames?: string[];
};

export type LocalAgentProviderImportResult = {
  candidate: LocalAgentProviderCandidate;
  provider: ProviderDeepLinkPayload;
  providerPlugins: unknown[];
};

export type LocalAgentProviderProbeRequest = {
  forceRefresh?: boolean;
  id: string;
};

export type LocalAgentProviderProbeResult = {
  candidate: LocalAgentProviderCandidate;
  probe: GatewayProviderProbeResult;
};

export type ProviderCatalogModelsRequest = {
  baseUrl?: string;
  name?: string;
  providerIds?: string[];
  providerPresetId?: string;
};

export type ProviderCatalogModelsResult = {
  loadedFrom?: string;
  matchedBy?: "base-url" | "provider-id" | "provider-name";
  modelDisplayNames?: Record<string, string>;
  modelMetadata?: Record<string, ProviderModelMetadata>;
  models: string[];
  provider?: string;
  providerName?: string;
};

export type OpenRouterProviderCatalogRequest = {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
};

export type OpenRouterProviderCatalogItem = {
  name: string;
  quantizations?: string[];
  slug: string;
  tokensYesterday?: number;
  uptimePercent?: number;
};

export type OpenRouterProviderCatalogResult = {
  loadedFrom?: string;
  providers: OpenRouterProviderCatalogItem[];
};

export type ProviderAccountTestRequest = {
  apiKey?: string;
  baseUrl: string;
  connector: ProviderAccountHttpJsonConnectorConfig | ProviderAccountWebContentJsonConnectorConfig;
  providerName?: string;
};

export type ProviderAccountTestPath = {
  path: string;
  preview: string;
  type: "array" | "boolean" | "null" | "number" | "object" | "string";
};

export type ProviderAccountTestResult = {
  message?: string;
  meters: ProviderAccountMeter[];
  paths: ProviderAccountTestPath[];
  payload: unknown;
  status?: ProviderAccountStatus;
};

export type ProviderAccountResetRequest = {
  credentialId?: string;
  creditId: string;
  provider: string;
};

export type ProviderAccountResetResult = {
  code?: string;
  creditId: string;
  ok: boolean;
};

export type ProviderDeepLinkRequest = {
  error?: string;
  id: string;
  manifest?: ProviderManifestDeepLinkPayload;
  provider?: ProviderDeepLinkPayload;
  rawUrl: string;
  receivedAt: string;
};

export type GatewayProviderCapability = {
  responsesTransport?: GatewayProviderConfig["responsesTransport"];
  /** Inference-verified upstream model IDs. Omitted for provider-wide capabilities. */
  models?: string[];
  baseUrl: string;
  endpoint?: string;
  source?: "detected" | "preset";
  type: GatewayProviderCapabilityProtocol;
};

export type GatewayProviderDetectedProvider = "new-api";

export type GatewayProviderProbeRequest = {
  capabilities?: GatewayProviderCapability[];
  extraBody?: unknown;
  extraHeaders?: unknown;
  apiKey?: string;
  baseUrl: string;
  forceRefresh?: boolean;
  mode?: "connectivity" | "models" | "protocols";
  models?: string[];
  providerPlugins?: unknown[];
  protocols?: GatewayProviderCapabilityProtocol[];
  skipModelDiscovery?: boolean;
};

export type GatewayProviderProbeCandidate = {
  baseUrl: string;
  /** Only used to order the protocol's own allowed paths. */
  preferredEndpoint?: string;
  declaredProtocols?: GatewayProviderCapabilityProtocol[];
  label?: string;
  protocols: GatewayProviderCapabilityProtocol[];
  source: "custom" | "preset";
};

export type GatewayProviderProbeCandidatesRequest = {
  checkCodexWs?: boolean | "only";
  extraBody?: unknown;
  extraHeaders?: unknown;
  apiKey?: string;
  candidates: GatewayProviderProbeCandidate[];
  forceRefresh?: boolean;
  mode?: "connectivity" | "models" | "protocols";
  models?: string[];
  providerPlugins?: unknown[];
  protocols?: GatewayProviderCapabilityProtocol[];
};

export type ProviderIconDetectionRequest = {
  baseUrl: string;
  force?: boolean;
  sourceUrls?: string[];
};

export type ProviderIconDetectionResult = {
  cachedFile?: string;
  icon?: string;
  sourceUrl?: string;
};

export type GatewayProviderProbeProtocolResult = {
  // Transport diagnostic only. HTTP capabilities must never be inferred from WS.
  codexWs?: { endpoint: string; message: string; status?: number; supported: boolean };
  model?: string;
  baseUrl?: string;
  detectedProvider?: GatewayProviderDetectedProvider;
  endpoint: string;
  message: string;
  protocol: GatewayProviderCapabilityProtocol;
  status?: number;
  supported: boolean;
};

export type GatewayProviderProbeResult = {
  modelDiscoveryError?: string;
  account?: ProviderAccountConfig;
  capabilities?: GatewayProviderCapability[];
  catalogModelMetadata?: Record<string, ProviderModelMetadata>;
  detectedProvider?: GatewayProviderDetectedProvider;
  detectedProtocol?: GatewayProviderProtocol;
  modelDisplayNames?: Record<string, string>;
  modelMetadata?: Record<string, ProviderModelMetadata>;
  modelSource?: "anthropic" | "gemini" | "openai";
  models: string[];
  normalizedBaseUrl: string;
  protocolModels?: Partial<Record<GatewayProviderCapabilityProtocol, string[]>>;
  protocols: GatewayProviderProbeProtocolResult[];
};

export type GatewayProviderProbeCandidateResult = {
  candidate: GatewayProviderProbeCandidate;
  probe: GatewayProviderProbeResult;
};

export type GatewayProviderConnectivityCheckModelResult = {
  message: string;
  model: string;
  protocols: GatewayProviderProbeProtocolResult[];
  supported: boolean;
};

export type GatewayProviderConnectivityCheckRequest = {
  checkCodexWs?: boolean | "only";
  extraBody?: unknown;
  extraHeaders?: unknown;
  apiKey?: string;
  candidates: GatewayProviderProbeCandidate[];
  forceRefresh?: boolean;
  models: string[];
  providerPlugins?: unknown[];
  protocols?: GatewayProviderCapabilityProtocol[];
};

export type GatewayProviderConnectivityCheckReport = {
  failed: GatewayProviderConnectivityCheckModelResult[];
  passed: GatewayProviderConnectivityCheckModelResult[];
  probe?: GatewayProviderProbeResult;
  results: GatewayProviderConnectivityCheckModelResult[];
};

export type RouterRuleType =
  | "condition"
  | "model-prefix"
  | "script";

export type RouterRuleOperator =
  | "=="
  | "!="
  | ">"
  | ">="
  | "<"
  | "<="
  | "contains"
  | "contains-deep"
  | "not-contains"
  | "starts-with";

export type RouterRuleCondition = {
  left: string;
  operator: RouterRuleOperator;
  right: string;
};

export type RouterRuleRewriteOperation =
  | "array-append"
  | "array-prepend"
  | "array-remove"
  | "array-replace"
  | "delete"
  | "set";

export type RouterRuleRewrite = {
  key: string;
  match?: string;
  operation?: RouterRuleRewriteOperation;
  value?: string;
};

export const ROUTER_SCRIPT_API_VERSION = 1 as const;
export const ROUTER_SCRIPT_MAX_SOURCE_BYTES = 5 * 1024 * 1024;
export const ROUTER_SCRIPT_DEFAULT_TIMEOUT_MS = 2_000;
export const ROUTER_SCRIPT_MAX_TIMEOUT_MS = 30_000;

export type RouterRuleScript = {
  apiVersion: typeof ROUTER_SCRIPT_API_VERSION;
  file?: string;
  language: "javascript";
  /** Legacy inline source. New rules persist `file` instead. */
  source?: string;
  timeoutMs: number;
};

export type RouterRule = {
  condition?: RouterRuleCondition;
  enabled: boolean;
  fallback?: RouterFallbackConfig;
  id: string;
  name: string;
  pattern?: string;
  rewrite?: RouterRuleRewrite;
  rewrites?: RouterRuleRewrite[];
  script?: RouterRuleScript;
  target?: string;
  threshold?: number;
  type: RouterRuleType;
};

export type RouterFallbackMode = "off" | "retry" | "model-chain";

export const ROUTER_MAX_RETRY_AFTER_MS = 60_000;
export const ROUTER_FALLBACK_MAX_RETRY_COUNT = 9999;

export type RouterFallbackConfig = {
  mode: RouterFallbackMode;
  models: string[];
  retryCount: number;
};

export type RouterConfig = {
  fallback: RouterFallbackConfig;
  rules: RouterRule[];
};

export type ProfileRoutingConfig = {
  enabled: boolean;
  rules: RouterRule[];
};

export type RouteScriptDiagnostic = {
  code: string;
  column?: number;
  line?: number;
  message: string;
};

export type RouteScriptValidationRequest = {
  script: RouterRuleScript;
};

export type RouteScriptValidationResult = {
  diagnostics: RouteScriptDiagnostic[];
  ok: boolean;
};

export type RouteScriptSampleRequest = {
  body: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
  method?: string;
  sessionId?: string;
  tokenCount?: number;
  url?: string;
};

export type RouteScriptTestRequest = RouteScriptValidationRequest & {
  request: RouteScriptSampleRequest;
};

export type RouteScriptTestResult = RouteScriptValidationResult & {
  durationMs?: number;
  matched: boolean;
  output?: unknown;
};

export type GatewayRuntimeConfig = {
  coreHost: string;
  corePort: number;
  enabled: boolean;
  host: string;
  port: number;
};

export type ProxyUpstreamMode = "none" | "system" | "custom";

export type ProxyUpstreamCustomConfig = {
  password: string;
  port: number;
  server: string;
  username: string;
};

export type ProxyUpstreamConfig = {
  custom: ProxyUpstreamCustomConfig;
  mode: ProxyUpstreamMode;
};

export type PluginPageText = string | { en: string; zh: string };
export type PluginPageValue = string | number;
export type GatewayPluginPage = {
  id: string;
  name: PluginPageText;
  description?: PluginPageText;
  icon?: PluginPageIcon;
  layout?: PluginPageLayout;
  blocks?: PluginPageBlock[];
  actions?: PluginPageAction[];
  badge?: PluginPageBadge;
  footer?: PluginPageText;
  metrics?: { label: PluginPageText; value: PluginPageValue }[];
  sections?: {
    title: PluginPageText;
    columns: PluginPageText[];
    rows: PluginPageValue[][];
    empty?: PluginPageText;
  }[];
};

export type RegisteredPluginPage = {
  interactive?: boolean;
  pluginId: string;
  page: GatewayPluginPage;
};

export type GatewayPluginAppConfig = {
  description?: string;
  icon?: string;
  id?: string;
  name: string;
  url: string;
};

export const CLAUDE_DESIGN_PLUGIN_ID = "claude-design";
export const CLAUDE_SHIP_PLUGIN_ID = "claude-ship";
export const DEFAULT_CLAUDE_DESIGN_APP: GatewayPluginAppConfig = {
  description: "Open Claude Design in a dedicated miwu Electron window.",
  icon: "palette",
  id: "claude-design",
  name: "Claude Design",
  url: "https://claude-design.miwudesk.top/design"
};
export const DEFAULT_CLAUDE_SHIP_APP: GatewayPluginAppConfig = {
  description: "Open Claude Ship in a dedicated miwu Electron window.",
  icon: "rocket",
  id: "claude-ship",
  name: "Claude Ship",
  url: "https://claude.ai/claude-ship"
};

export const GATEWAY_PLUGIN_SURFACE_IDS = [
  "apps",
  "gateway",
  "provider"
] as const;

export type GatewayPluginSurface = typeof GATEWAY_PLUGIN_SURFACE_IDS[number];

export type GatewayPluginSurfacesConfig = Partial<Record<GatewayPluginSurface, boolean>>;

export const GATEWAY_PLUGIN_PERMISSION_IDS = [
  "trusted-code",
  "pages",
  "apps",
  "gateway-routes",
  "http-backends",
  "provider-account-connectors",
  "browser",
  "gateway-request-transforms",
  "core-gateway-config",
  "core-gateway-plugins",
  "core-provider-plugins",
  "virtual-model-profiles",
  "sqlite-store",
  "system-launcher"
] as const;

export type GatewayPluginPermission = typeof GATEWAY_PLUGIN_PERMISSION_IDS[number];

export type KnownGatewayPluginDefaults = {
  permissions: GatewayPluginPermission[];
  surfaces: GatewayPluginSurfacesConfig;
};

export const KNOWN_GATEWAY_PLUGIN_DEFAULTS: Record<string, KnownGatewayPluginDefaults> = {
  "claude-design": {
    permissions: ["trusted-code", "apps", "gateway-routes", "http-backends", "sqlite-store"],
    surfaces: { apps: true, gateway: true, provider: false }
  },
  "claude-ship": {
    permissions: ["trusted-code", "apps", "gateway-routes", "http-backends", "sqlite-store"],
    surfaces: { apps: true, gateway: true, provider: false }
  },
  "cursor-proxy": {
    permissions: ["trusted-code", "gateway-routes", "http-backends"],
    surfaces: { apps: false, gateway: true, provider: false }
  }
};

export function knownGatewayPluginDefaultPermissions(id: string): GatewayPluginPermission[] | undefined {
  const permissions = KNOWN_GATEWAY_PLUGIN_DEFAULTS[id.trim().toLowerCase()]?.permissions;
  return permissions ? [...permissions] : undefined;
}

export function knownGatewayPluginDefaultSurfaces(id: string): GatewayPluginSurfacesConfig | undefined {
  const surfaces = KNOWN_GATEWAY_PLUGIN_DEFAULTS[id.trim().toLowerCase()]?.surfaces;
  return surfaces ? { ...surfaces } : undefined;
}

export function knownGatewayPluginDefaultApps(id: string): GatewayPluginAppConfig[] | undefined {
  const pluginId = id.trim().toLowerCase();
  if (pluginId === CLAUDE_DESIGN_PLUGIN_ID) {
    return [{ ...DEFAULT_CLAUDE_DESIGN_APP }];
  }
  if (pluginId === CLAUDE_SHIP_PLUGIN_ID) {
    return [{ ...DEFAULT_CLAUDE_SHIP_APP }];
  }
  return undefined;
}

export type GatewayMcpServerTransport = "stdio" | "streamable-http" | "sse";
export type GatewayMcpStdioMessageMode = "content-length" | "newline-json";

export type GatewayMcpServerBaseConfig = {
  /** Omitted in legacy configurations. Discovery off then means Fusion only. */
  mode?: "direct" | "deferred" | "fusion";
  name: string;
  protocolVersion: string;
  requestTimeoutMs: number;
  startupTimeoutMs: number;
  transport: GatewayMcpServerTransport;
};

export type GatewayMcpStdioServerConfig = GatewayMcpServerBaseConfig & {
  args: string[];
  command: string;
  cwd?: string;
  env: Record<string, string>;
  stdioMessageMode: GatewayMcpStdioMessageMode;
  transport: "stdio";
};

export type GatewayMcpRemoteServerConfig = GatewayMcpServerBaseConfig & {
  apiKey?: string;
  apiKeyEnv?: string;
  headers: Record<string, string>;
  transport: "streamable-http" | "sse";
  url: string;
};

export type GatewayMcpServerConfig = GatewayMcpStdioServerConfig | GatewayMcpRemoteServerConfig;

export type GatewayAgentConfig = {
  mcpServers: GatewayMcpServerConfig[];
};

export type ToolHubLlmConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
};

export type ToolHubServerTools = {
  mode: "off" | "auto" | "gateway";
  webSearch: Omit<VirtualModelFusionWebSearchConfig, "toolName" | "provider"> & { provider: VirtualModelFusionWebSearchProvider };
  webFetch?: boolean;
  pageReader?: "builtin" | "tavily";
  imageModel?: string;
  remoteMcpServers?: string[];
  codexLive?: boolean;
};

export type ToolHubConfig = {
  serverTools?: ToolHubServerTools;
  searchMode?: "auto" | "native" | "gateway" | "mcp";
  browserAutomation: boolean;
  enabled: boolean;
  llm: ToolHubLlmConfig;
  mcpServers: GatewayMcpServerConfig[];
  maxTools: number;
  requestTimeoutMs: number;
};

export type ContextArchiveConfig = {
  enabled: boolean;
  maxBytes: number;
  maxSnapshotBytes: number;
  maxSnapshots: number;
  mcpEnabled: boolean;
  replayTimeoutMs: number;
  retentionDays: number;
  storagePath: string;
  toolName: string;
};

export type MediaToolsConfig = {
  allowedInputRoots: string[];
  artifactTtlHours: number;
  enabled: boolean;
  jobTimeoutMs: number;
  maxImageConcurrency: number;
  maxVideoConcurrency: number;
};

export const CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY_ENV = "CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY";
export const CLAUDE_CODE_DEFAULT_ENV: Record<string, string> = {
  [CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY_ENV]: "1"
};

export type GatewayMcpToolInfo = {
  description?: string;
  inputSchema?: Record<string, unknown>;
  name: string;
};

export type VirtualModelMatchConfig = {
  exactAliases: string[];
  prefixes: string[];
  suffixes: string[];
};

export type VirtualModelBaseModelMode = "fixed" | "request" | "strip_prefix" | "strip_suffix";

export type VirtualModelBaseModelConfig = {
  fixedModel?: string;
  mode?: VirtualModelBaseModelMode;
};

export type VirtualModelInstructionsConfig = {
  append?: string;
  prepend?: string;
  replace?: string;
};

export type VirtualModelToolVisibility = "client" | "internal";

export type VirtualModelToolConfig = {
  description?: string;
  inputSchema?: Record<string, unknown>;
  name: string;
  visibility: VirtualModelToolVisibility;
};

export type VirtualModelExecutionMode = "decorate_only" | "tool_loop";

export type VirtualModelExecutionConfig = {
  clientToolsPolicy: "allow" | "deny";
  matchMultimodal?: boolean;
  matchWebSearch?: boolean;
  mode: VirtualModelExecutionMode;
  streamMode: "buffered" | "optimistic";
};

export type VirtualModelMaterializationConfig = {
  descriptionTemplate?: string;
  displayNameTemplate?: string;
  enabled: boolean;
  includeInGatewayModels: boolean;
};

export type VirtualModelFusionVisionConfig = {
  apiKey?: string;
  baseUrl?: string;
  fallbackModels?: string[];
  model?: string;
  modelSelector?: string;
  retryCount?: number;
  timeoutMs?: number;
  toolName?: string;
};

export type VirtualModelFusionWebSearchProvider =
  | "browser"
  | "brave"
  | "bing"
  | "google_cse"
  | "serper"
  | "serpapi"
  | "serply"
  | "tavily"
  | "exa";

export type VirtualModelFusionWebSearchConfig = {
  env?: Record<string, string>;
  provider?: VirtualModelFusionWebSearchProvider;
  resultCount?: number;
  timeoutMs?: number;
  toolName?: string;
};

export type VirtualModelFusionMediaConfig = {
  imageEditToolName?: string;
  imageFallbackModelSelectors?: string[];
  imageGenerateToolName?: string;
  imageModelSelector?: string;
  imageRetryCount?: number;
  jobCancelToolName?: string;
  jobGetToolName?: string;
  videoFallbackModelSelectors?: string[];
  videoModelSelector?: string;
  videoRetryCount?: number;
  videoStartToolName?: string;
};

export type VirtualModelFusionCustomToolConfig = {
  env?: Record<string, string>;
  mcpServerName?: string;
};

export type VirtualModelProfileConfig = {
  baseModel?: VirtualModelBaseModelConfig;
  description?: string;
  displayName: string;
  enabled: boolean;
  execution: VirtualModelExecutionConfig;
  id: string;
  instructions?: VirtualModelInstructionsConfig;
  key: string;
  match: VirtualModelMatchConfig;
  materialization: VirtualModelMaterializationConfig;
  metadata?: Record<string, unknown>;
  toolChoice?: unknown;
  tools: VirtualModelToolConfig[];
};

export const NO_AVAILABLE_GATEWAY_MODELS_MESSAGE =
  "No available models. Configure at least one provider with a model before opening an agent through miwu.";

export function assertAvailableGatewayModels(config: Pick<AppConfig, "Providers" | "virtualModelProfiles">): void {
  if (!hasAvailableGatewayModels(config)) {
    throw new Error(NO_AVAILABLE_GATEWAY_MODELS_MESSAGE);
  }
}

export function hasAvailableGatewayModels(config: Pick<AppConfig, "Providers" | "virtualModelProfiles">): boolean {
  return availableGatewayModelIds(config).length > 0;
}

export function availableGatewayModelIds(config: Pick<AppConfig, "Providers" | "virtualModelProfiles"> & Partial<Pick<AppConfig, "plugins">>): string[] {
  const baseEntries = availableGatewayBaseModelEntries(config.Providers);
  const ids = baseEntries.map((entry) => `${entry.providerName}/${entry.modelName}`);

  for (const profile of config.virtualModelProfiles ?? []) {
    if (!isGatewayModelVisibleVirtualProfile(profile)) {
      continue;
    }

    for (const entry of baseEntries) {
      for (const prefix of profile.match?.prefixes ?? []) {
        const normalizedPrefix = prefix.trim();
        if (normalizedPrefix) {
          ids.push(`${entry.providerName}/${normalizedPrefix}${entry.modelName}`);
        }
      }
      for (const suffix of profile.match?.suffixes ?? []) {
        const normalizedSuffix = suffix.trim();
        if (normalizedSuffix) {
          ids.push(`${entry.providerName}/${entry.modelName}${normalizedSuffix}`);
        }
      }
    }

    for (const alias of profile.match?.exactAliases ?? []) {
      const normalizedAlias = alias.trim();
      if (normalizedAlias && baseEntries.length > 0) {
        ids.push(normalizedAlias.toLowerCase().startsWith("fusion/") ? normalizedAlias : `Fusion/${normalizedAlias}`);
      }
    }
  }

  const scheduler = configuredScheduler(config);
  if (scheduler) ids.push(...scheduler.groups.map(group => "group/" + group.id));
  return uniqueGatewayModelIds(ids);
}

function availableGatewayBaseModelEntries(providers: GatewayProviderConfig[]): Array<{ modelName: string; providerName: string }> {
  return providers.flatMap((provider) => {
    const providerName = provider.name?.trim();
    if (!isGatewayProviderEnabled(provider) || !providerName || !Array.isArray(provider.models)) {
      return [];
    }
    return provider.models.flatMap((rawModel) => {
      const modelName = rawModel.trim();
      return modelName ? [{ modelName, providerName }] : [];
    });
  });
}

function isGatewayModelVisibleVirtualProfile(profile: VirtualModelProfileConfig): boolean {
  return profile.enabled !== false &&
    profile.materialization?.enabled !== false &&
    profile.materialization?.includeInGatewayModels !== false;
}

function uniqueGatewayModelIds(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = value.trim();
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

export type InstalledBrowserApp = GatewayPluginAppConfig & {
  id: string;
  pluginId: string;
};

export type GatewayPluginRelease = {
  author?: string;
  homepage?: string;
  repository?: string;
  module?: string;
  integrity?: string;
  marketplaceApp?: true;
  version?: string;
  engines?: PluginEngines;
  requirements?: PluginRequirement[];
  runtime?: "application-v1";
  permissions?: GatewayPluginPermission[];
  surfaces?: GatewayPluginSurfacesConfig;
  apps?: GatewayPluginAppConfig[];
  pages?: GatewayPluginPage[];
};

export type PluginBrowserGrant = {
  origins: string[];
  shared?: boolean;
  screenshots?: boolean;
  network?: boolean;
};

export type GatewayPluginConfig = {
  author?: string;
  homepage?: string;
  repository?: string;
  browserGrant?: PluginBrowserGrant;
  version?: string;
  versionPinned?: boolean;
  /** Only marketplace installs opt static apps and pages into release management. */
  marketplaceApp?: true;
  engines?: PluginEngines;
  requirements?: PluginRequirement[];
  previousRelease?: GatewayPluginRelease;
  applicationGrant?: { keyId: string; models: string[] };
  runtime?: "application-v1";
  /** SHA-256 pinned at installation for registry modules. */
  integrity?: string;
  apps?: GatewayPluginAppConfig[];
  pages?: GatewayPluginPage[];
  config?: unknown;
  coreGateway?: {
    config?: Record<string, unknown>;
    plugins?: unknown[];
    providerPlugins?: unknown[];
    virtualModelProfiles?: VirtualModelProfileConfig[];
  };
  enabled?: boolean;
  id: string;
  module?: string;
  permissions?: GatewayPluginPermission[];
  surfaces?: GatewayPluginSurfacesConfig;
};

export type PluginEngines = { miwu: string };

export type PluginRequirement = {
  id: string;
  integrity?: string;
  surfaces?: GatewayPluginSurfacesConfig;
};

export type PluginDependency = PluginRequirement & {
  modulePath?: string;
  name?: string;
  permissions?: GatewayPluginPermission[];
};

export type PluginDirectorySelection = {
  author?: string;
  homepage?: string;
  repository?: string;
  version?: string;
  engines?: PluginEngines;
  runtime?: "application-v1";
  apps?: GatewayPluginAppConfig[];
  pages?: GatewayPluginPage[];
  dependencies: PluginDependency[];
  directory: string;
  id: string;
  modulePath: string;
  name?: string;
  permissions?: GatewayPluginPermission[];
  surfaces?: GatewayPluginSurfacesConfig;
};

export type PluginMarketplaceEntry = {
  author?: string;
  homepage?: string;
  repository?: string;
  marketplaceApp?: true;
  version?: string;
  engines?: PluginEngines;
  compatible?: boolean;
  changelog?: string;
  runtime?: "application-v1";
  apps?: GatewayPluginAppConfig[];
  pages?: GatewayPluginPage[];
  capabilities: string[];
  dependencies: PluginDependency[];
  description: string;
  id: string;
  integrity?: string;
  modulePath: string;
  name: string;
  permissions?: GatewayPluginPermission[];
  surfaces?: GatewayPluginSurfacesConfig;
};

export type PluginCatalog = {
  entries: PluginMarketplaceEntry[];
  hostVersion: string;
  offline: boolean;
  revokedSha256: string[];
};

export type PluginModulesRequest = {
  modules: { id: string; integrity: string; modulePath: string }[];
};

export type ProxyRuntimeConfig = {
  upstream: ProxyUpstreamConfig;
};

export type ObservabilityConfig = {
  /** Compatibility mirror of requestLogs. */
  agentAnalysis: boolean;
  requestLogRetentionDays?: number;
  requestLogBodyCapture?: "all" | "errors" | "none";
  requestLogMaxBodyBytes?: number;
  requestLogSuccessSampleRate?: number;
  requestLogs: boolean;
};

export type TrayAccountComponentVariant = "bar" | "compact" | "ring" | "arc" | "stacked";
export type TrayFlowComponentVariant = "line" | "area" | "bar" | "sparkline";
export type TrayStatsComponentVariant = "cards" | "compact" | "pills";
export type TrayTokenMixComponentVariant = "bars" | "stacked" | "donut" | "pie";
export type TrayRingsComponentVariant = "rings" | "arcs" | "gauges";
export type TrayModelShareComponentVariant = "bars" | "list" | "donut" | "pie";
export type TrayWidgetVariant =
  | TrayAccountComponentVariant
  | TrayFlowComponentVariant
  | TrayStatsComponentVariant
  | TrayTokenMixComponentVariant
  | TrayRingsComponentVariant
  | TrayModelShareComponentVariant;

export type TrayComponentVariants = {
  account: TrayAccountComponentVariant;
  modelShare: TrayModelShareComponentVariant;
  rings: TrayRingsComponentVariant;
  stats: TrayStatsComponentVariant;
  tokenFlow: TrayFlowComponentVariant;
  tokenMix: TrayTokenMixComponentVariant;
};

export const DEFAULT_TRAY_COMPONENT_VARIANTS: TrayComponentVariants = {
  account: "ring",
  modelShare: "bars",
  rings: "rings",
  stats: "cards",
  tokenFlow: "line",
  tokenMix: "bars"
};

export type OverviewWidgetType =
  | "account-balance"
  | "client-analysis"
  | "metric"
  | "model-distribution"
  | "provider-analysis"
  | "system-status"
  | "token-activity"
  | "token-mix"
  | "usage-trend";

export const OVERVIEW_WIDGET_SIZE_VALUES = [
  "1:1",
  "2:1",
  "3:1",
  "4:1",
  "1:2",
  "2:2",
  "3:2",
  "4:2",
  "1:3",
  "2:3",
  "3:3",
  "4:3",
  "1:4",
  "2:4",
  "3:4",
  "4:4"
] as const;

export type OverviewWidgetSize = typeof OVERVIEW_WIDGET_SIZE_VALUES[number];
export type OverviewChartType = "request-heatmap" | "requests-failures" | "model-mix" | "model-performance" | "route-flow";
export type OverviewChartVariant = "3d" | "flat" | "bars" | "table" | "dial" | "donut" | "bubble" | "sankey";
export type OverviewChartMetric = "auto" | "requests" | "tokens" | "cost";
export type OverviewChartDimension = "model" | "provider";

export type OverviewChartConfig = {
  id: string;
  type: OverviewChartType;
  enabled: boolean;
  size: OverviewWidgetSize;
  variant: OverviewChartVariant;
  metric?: OverviewChartMetric;
  dimension?: OverviewChartDimension;
};

export type OverviewWidgetVariant =
  | "area"
  | "bar"
  | "bars"
  | "card"
  | "cards"
  | "compact"
  | "composed"
  | "donut"
  | "heatmap"
  | "line"
  | "arc"
  | "nested-rings"
  | "pie"
  | "ring"
  | "semicircle"
  | "stacked"
  | "table"
  | "timeline";

export type OverviewMetricKind =
  | "avg-latency"
  | "cache-ratio"
  | "cache-tokens"
  | "errors"
  | "estimated-cost"
  | "input-tokens"
  | "output-tokens"
  | "requests"
  | "success-rate"
  | "total-tokens";

export type OverviewAccountCardSize = "1:1" | "1:2" | "2:1" | "2:2";

export type OverviewWidgetConfig = {
  accountCardOrder?: string[];
  accountCardSizes?: Record<string, OverviewAccountCardSize>;
  accountProvider?: string;
  accountProviders?: string[];
  enabled: boolean;
  id: string;
  metric?: OverviewMetricKind;
  size: OverviewWidgetSize;
  type: OverviewWidgetType;
  variant: OverviewWidgetVariant;
};

export const LEGACY_DEFAULT_OVERVIEW_WIDGETS: OverviewWidgetConfig[] = [
  { enabled: true, id: "system-status", size: "4:1", type: "system-status", variant: "timeline" },
  { enabled: true, id: "account-balance", size: "4:2", type: "account-balance", variant: "cards" },
  { enabled: true, id: "metric-requests", metric: "requests", size: "1:1", type: "metric", variant: "card" },
  { enabled: true, id: "metric-input-tokens", metric: "input-tokens", size: "1:1", type: "metric", variant: "card" },
  { enabled: true, id: "metric-output-tokens", metric: "output-tokens", size: "1:1", type: "metric", variant: "card" },
  { enabled: true, id: "metric-cache-tokens", metric: "cache-tokens", size: "1:1", type: "metric", variant: "card" },
  { enabled: true, id: "metric-cache-ratio", metric: "cache-ratio", size: "1:1", type: "metric", variant: "card" },
  { enabled: true, id: "metric-estimated-cost", metric: "estimated-cost", size: "1:1", type: "metric", variant: "card" },
  { enabled: true, id: "usage-trend", size: "3:2", type: "usage-trend", variant: "composed" },
  { enabled: true, id: "token-activity", size: "4:2", type: "token-activity", variant: "heatmap" },
  { enabled: true, id: "token-mix", size: "1:2", type: "token-mix", variant: "bars" },
  { enabled: true, id: "client-analysis", size: "2:2", type: "client-analysis", variant: "table" },
  { enabled: true, id: "provider-analysis", size: "2:2", type: "provider-analysis", variant: "table" }
];

// The analysis board is always present. Only account cards are configurable.
export const DEFAULT_OVERVIEW_WIDGETS: OverviewWidgetConfig[] = [
  { enabled: true, id: "account-balance", size: "4:2", type: "account-balance", variant: "cards" }
];

export const TRAY_WINDOW_MODULE_IDS = [
  "source-tabs",
  "header",
  "live-rate",
  "account",
  "health-pulse",
  "token-flow",
  "request-heatmap",
  "model-performance",
  "route-flow",
  "activity",
  "stats",
  "token-mix",
  "rings",
  "model-share",
  "footer"
] as const;

export type TrayWindowModuleId = (typeof TRAY_WINDOW_MODULE_IDS)[number];
export type TrayWidgetType = Exclude<TrayWindowModuleId, "footer">;
export const TRAY_SINGLETON_WIDGET_TYPES = ["source-tabs", "header"] as const satisfies readonly TrayWidgetType[];
export const TRAY_TOP_WIDGET_TYPES = ["source-tabs", "header"] as const satisfies readonly TrayWidgetType[];

export type TrayWidgetConfig = {
  accountProvider?: string;
  accountProviders?: string[];
  id: string;
  type: TrayWidgetType;
  variant?: TrayWidgetVariant;
};

export const DEFAULT_TRAY_WINDOW_MODULES: TrayWindowModuleId[] = [...TRAY_WINDOW_MODULE_IDS];
export function defaultTrayWidgetVariant(
  type: TrayWidgetType,
  variants: TrayComponentVariants = DEFAULT_TRAY_COMPONENT_VARIANTS
): TrayWidgetVariant | undefined {
  switch (type) {
    case "account": return variants.account;
    case "model-share": return variants.modelShare;
    case "rings": return variants.rings;
    case "stats": return variants.stats;
    case "token-flow": return variants.tokenFlow;
    case "token-mix": return variants.tokenMix;
    default: return undefined;
  }
}

export function trayWidgetsFromModules(
  modules: readonly TrayWindowModuleId[],
  variants: TrayComponentVariants = DEFAULT_TRAY_COMPONENT_VARIANTS
): TrayWidgetConfig[] {
  const widgets = modules.filter((type): type is TrayWidgetType => type !== "footer").map(type => {
    const variant = defaultTrayWidgetVariant(type, variants);
    return { id: type, type, ...(variant ? { variant } : {}) };
  });
  const pinned: readonly TrayWidgetType[] = TRAY_TOP_WIDGET_TYPES;
  return [...widgets.filter(widget => pinned.includes(widget.type)), ...widgets.filter(widget => !pinned.includes(widget.type))];
}

export const DEFAULT_TRAY_WIDGETS = trayWidgetsFromModules(TRAY_WINDOW_MODULE_IDS);

export const PROFILE_AGENT_LABELS = {
  "claude-code": "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  grok: "Grok CLI",
  kimi: "Kimi CLI",
  kilo: "Kilo CLI",
  opencode: "OpenCode",
  pi: "Pi",
  workbuddy: "Workbuddy",
  zcode: "ZCode",
  "claude-design": "Claude Design",
  ...catalogLabels
} as const;

export type ProfileClientKind = keyof typeof PROFILE_AGENT_LABELS;

export function isProfileClientKind(value: unknown): value is ProfileClientKind {
  return typeof value === "string" && Object.hasOwn(PROFILE_AGENT_LABELS, value);
}

export function isAntigravityAgent(value: string): boolean {
  return /^(?:agy|antigravity(?:[. -](?:cli|app))?)$/i.test(value.trim());
}

export function parseProfileAgent(value: unknown): ProfileClientKind | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (isProfileClientKind(normalized)) return normalized;
  if (normalized === "claude" || normalized === "claude-code" || normalized === "claude code") {
    return "claude-code";
  }
  if (normalized === "codex") {
    return "codex";
  }
  if (isAntigravityAgent(normalized)) {
    return "antigravity";
  }
  if (normalized === "grok" || normalized === "grok-cli" || normalized === "grok cli") {
    return "grok";
  }
  if (normalized === "kimi" || normalized === "kimi-cli" || normalized === "kimi cli" || normalized === "kimi-code" || normalized === "kimi code") {
    return "kimi";
  }
  if (normalized === "opencode" || normalized === "open-code" || normalized === "open code") {
    return "opencode";
  }
  if (normalized === "kilo" || normalized === "kilo-cli" || normalized === "kilo cli" || normalized === "kilocode" || normalized === "kilo-code" || normalized === "kilo code") {
    return "kilo";
  }
  if (normalized === "pi" || normalized === "pi-agent" || normalized === "pi agent" || normalized === "pi-coding-agent" || normalized === "pi coding agent") {
    return "pi";
  }
  if (normalized === "workbuddy" || normalized === "work-buddy" || normalized === "work buddy" || normalized === "workbuddy-agent" || normalized === "workbuddy agent") {
    return "workbuddy";
  }
  if (normalized === "zcode" || normalized === "z-code" || normalized === "z code") {
    return "zcode";
  }
  if (normalized === "claude-design" || normalized === "claude design" || normalized === "design") {
    return CLAUDE_DESIGN_PLUGIN_ID;
  }
  return catalogAgentId(normalized);
}

export function fixedProfileSurface(agent: ProfileClientKind): ProfileOpenSurface | undefined {
  if (agent === "workbuddy" || agent === "zcode" || agent === "claude-design") return "app";
  if (agent === "grok" || agent === "kimi" || agent === "pi" || agent === "kilo") return "cli";
  return catalogClient(agent)?.surface;
}

export function supportedProfileSurfaces(profile: Pick<ProfileConfig, "agent" | "surface">): ProfileOpenSurface[] {
  const fixed = fixedProfileSurface(profile.agent);
  if (fixed) return [fixed];
  return profile.surface === "app" || profile.surface === "cli" ? [profile.surface] : ["cli", "app"];
}

export type CodexProfileConfigFormat = "legacy" | "separate_profile_files";
export type CodexRemoteFrontendMode = "app" | "cli" | "claude-code";
export const CODEX_NATIVE_IMAGE_GENERATION_HEADER = "x-openai-actor-authorization";
export const CODEX_NATIVE_IMAGE_GENERATION_MARKER = "miwu-native-image-generation";
export type ProfileScope = "miwu" | "global" | "custom";
export type ProfileSurface = "auto" | "cli" | "app";
export type ProfileOpenSurface = "cli" | "app";

export type ClaudeCodeProfileConfig = {
  claudeSettings?: Record<string, unknown>;
  enabled: boolean;
  fableModel: string;
  haikuModel: string;
  model: string;
  opusModel: string;
  settingsFile: string;
  sonnetModel: string;
  smallFastModel: string;
};

export type CodexProfileConfig = {
  cliMiddleware: boolean;
  codexCliPath: string;
  codexRemoteCliUrl?: string;
  codexRemoteCliForward?: boolean;
  codexHome: string;
  codexNativeImageGeneration?: boolean;
  codexNativeImageModel?: string;
  configFormat: CodexProfileConfigFormat;
  configFile: string;
  enabled: boolean;
  model: string;
  providerId: string;
  providerName: string;
  remoteFrontendMode?: CodexRemoteFrontendMode;
  showAllSessions: boolean;
};

export type ProfileFilePreviewRequest = Pick<ProfileConfig, "agent" | "settingsFile" | "configFile" | "codexHome">;

export type ProfileConfig = {
  agent: ProfileClientKind;
  appPath?: string;
  availableModels?: string[];
  botConfigId?: string;
  botGateway?: BotGatewayRuntimeConfig;
  configFile?: string;
  cliMiddleware?: boolean;
  claudeAgents?: Record<string, unknown>;
  claudeSettings?: Record<string, unknown>;
  codexCliPath?: string;
  codexRemoteCliUrl?: string;
  codexRemoteCliForward?: boolean;
  codexHome?: string;
  codexNativeImageGeneration?: boolean;
  codexNativeImageModel?: string;
  configFormat?: CodexProfileConfigFormat;
  enabled: boolean;
  env?: Record<string, string>;
  fableModel?: string;
  haikuModel?: string;
  id: string;
  model: string;
  name: string;
  opusModel?: string;
  providerId?: string;
  providerName?: string;
  remoteFrontendMode?: CodexRemoteFrontendMode;
  routing?: ProfileRoutingConfig;
  scope?: ProfileScope;
  showAllSessions?: boolean;
  settingsFile?: string;
  sonnetModel?: string;
  smallFastModel?: string;
  surface?: ProfileSurface;
};

export type ProfileRuntimeConfig = {
  claudeCode: ClaudeCodeProfileConfig;
  codex: CodexProfileConfig;
  enabled: boolean;
  profiles: ProfileConfig[];
};

export function normalizeProfileScopeValue(value: unknown): ProfileScope {
  return value === "miwu" || value === "custom" ? value : "global";
}

export function isEnabledGlobalProfile(profile: Pick<ProfileConfig, "enabled" | "scope">): boolean {
  return profile.enabled && normalizeProfileScopeValue(profile.scope) === "global";
}

export function enforceSingleEnabledGlobalProfilePerAgent(
  profiles: ProfileConfig[],
  preferredIndex?: number
): ProfileConfig[] {
  // Both entries can target the same Claude Desktop installation.
  const claimed = new Set<ProfileClientKind>();
  const result = profiles.slice();
  function claim(index: number) {
    const profile = profiles[index];
    if (!profile || !isEnabledGlobalProfile(profile)) return;
    const targets: ProfileClientKind[] = profile.agent === "claude-code" && profile.surface !== "cli"
      ? ["claude-code", "claude-desktop"] : [profile.agent];
    if (targets.some(target => claimed.has(target))) result[index] = { ...profile, enabled: false };
    else targets.forEach(target => claimed.add(target));
  }
  if (preferredIndex !== undefined) claim(preferredIndex);
  profiles.forEach((_, index) => { if (index !== preferredIndex) claim(index); });
  return result;
}

export type ProfileClientApplyStatus = {
  skipped?: boolean;
  launchBlocked?: boolean;
  awaitingApproval?: boolean;
  appliedAt?: string;
  backupFile?: string;
  changed?: boolean;
  /** Cleanup of an orphaned global file may have no current profile. */
  profileId?: string;
  client: ProfileClientKind;
  enabled: boolean;
  message: string;
  ok: boolean;
  path: string;
};

export type ProfileApplyResult = {
  appliedAt: string;
  clients: ProfileClientApplyStatus[];
  enabled: boolean;
};

export type ProfileOpenRequest = {
  profileId: string;
  surface: ProfileOpenSurface;
};

export type ProfileOpenCommandResult = {
  command: string;
  profileId: string;
  profileName: string;
  surface: ProfileOpenSurface;
};

export type ProfileOpenResult = {
  message: string;
  profileId: string;
  profileName: string;
  surface: ProfileOpenSurface;
};

export type ProfileRuntimeEntry = {
  agent: AgentKind;
  botGateway?: BotGatewayRuntimeStatus;
  pid?: number;
  profileId: string;
  profileName: string;
  startedAt: string;
  state: "running";
  surface: ProfileOpenSurface;
};

export type BotGatewayRuntimeStatus = {
  lastDeliveryAt?: string;
  lastDeliveryStatus?: string;
  lastError?: string;
  lastErrorAt?: string;
  lastEventAt?: string;
  lastEventType?: string;
  outboxCount: number;
  state: "connected" | "error" | "starting" | "stopped" | "unknown";
  updatedAt?: string;
};

export type ProfileRuntimeStatus = {
  profiles: ProfileRuntimeEntry[];
};

export type ProfileStopResult = {
  message: string;
  profileId: string;
  profileName: string;
  stopped: boolean;
  surface: ProfileOpenSurface;
};

export type ApiKeyLimitConfig = {
  ipd?: number;
  iph?: number;
  ipm?: number;
  maxRequests?: number;
  maxTokens?: number;
  quotaWindowMs?: number;
  rpd?: number;
  rph?: number;
  rpm?: number;
  tpd?: number;
  tph?: number;
  tpm?: number;
  windowMs?: number;
};

export type ApiKeyConfig = {
  createdAt: string;
  expiresAt?: string;
  id: string;
  key: string;
  limits?: ApiKeyLimitConfig;
  name?: string;
};

export type BotGatewayHandoffConfig = {
  enabled: boolean;
  idleSeconds: number;
  phoneBluetoothTargets: string[];
  phoneWifiTargets: string[];
  screenLock: boolean;
  userIdle: boolean;
};

export type BotHandoffScanTarget = {
  detail: string;
  id: string;
  label: string;
  source: "bluetooth" | "selected" | "wifi" | string;
  target: string;
};

export type BotGatewayConversationConfig = {
  gatewayConversationId?: string;
  platformConversationId?: string;
  threadId?: string;
  type: "dm" | "group" | "channel" | "thread";
};

export type BotGatewayRuntimeConfig = {
  acknowledgeEvents: boolean;
  args: string[];
  authType: string;
  autoStartIntegration: boolean;
  command: string;
  conversationRef?: BotGatewayConversationConfig;
  createIntegration: boolean;
  credentials: Record<string, unknown>;
  cwd: string;
  enabled: boolean;
  forwardAllAgentMessages: boolean;
  handoff: BotGatewayHandoffConfig;
  integrationConfig: Record<string, unknown>;
  integrationId: string;
  language: "auto" | "en" | "zh-CN";
  maxAttachmentBytes: number;
  maxTurnTimeMs: number;
  mediaEnabled: boolean;
  messageChunkChars: number;
  platform: string;
  pollIntervalMs: number;
  requestTimeoutMs: number;
  sessionIdleMinutes: number;
  shellEnabled: boolean;
  sourceDir: string;
  startupTimeoutMs: number;
  stateDir: string;
  streamReplies: boolean;
  tenantId: string;
};

export type BotGatewaySavedConfig = {
  botGateway: BotGatewayRuntimeConfig;
  id: string;
  name: string;
  updatedAt?: string;
};

export type BotGatewayQrLoginStartRequest = {
  config: BotGatewaySavedConfig;
  force?: boolean;
};

export type BotGatewayQrLoginStartResult = {
  botConfigId: string;
  expiresAt: string;
  integrationId: string;
  message: string;
  platform: string;
  qrCodeUrl: string;
  sessionId: string;
  stateDir: string;
  tenantId: string;
};

export type BotGatewayQrLoginWaitRequest = {
  sessionId: string;
  timeoutMs?: number;
  verifyCode?: string;
};

export type BotGatewayQrLoginWaitResult = {
  botConfigId?: string;
  confirmed: boolean;
  integrationId: string;
  message: string;
  sessionId: string;
  stateDir: string;
  status: string;
  tenantId: string;
};

export type BotGatewayQrLoginCancelRequest = {
  sessionId: string;
};

export type BotGatewayQrLoginCancelResult = {
  canceled: boolean;
};

export type BotGatewayQrWindowOpenRequest = {
  scanTimeoutMs?: number;
  sessionId: string;
  title?: string;
  url: string;
  waitForScan?: boolean;
};

export type BotGatewayQrWindowOpenResult = {
  message?: string;
  observed?: boolean;
  opened: boolean;
  reason?: "closed" | "error" | "scan_detected" | "timeout";
};

export type BotGatewayQrWindowCloseRequest = {
  sessionId: string;
};

export type BotGatewayQrWindowCloseResult = {
  closed: boolean;
};

export type AppConfig = {
  /** Revision returned by getConfig; required when replacing existing settings. */
  configRevision?: string;
  APIKEY: string;
  APIKEYS: ApiKeyConfig[];
  API_TIMEOUT_MS: number | string;
  CUSTOM_ROUTER_PATH: string;
  HOST: string;
  PORT: number;
  Providers: GatewayProviderConfig[];
  Router: RouterConfig;
  agent: GatewayAgentConfig;
  autoStart: boolean;
  botConfigs: BotGatewaySavedConfig[];
  botGateway: BotGatewayRuntimeConfig;
  contextArchive: ContextArchiveConfig;
  gateway: GatewayRuntimeConfig;
  mediaTools: MediaToolsConfig;
  launchAtLogin: boolean;
  observability: ObservabilityConfig;
  preferredProvider: string;
  plugins: GatewayPluginConfig[];
  profile: ProfileRuntimeConfig;
  proxy: ProxyRuntimeConfig;
  providerPlugins?: unknown[];
  overviewCharts: OverviewChartConfig[];
  overviewLayout: string[];
  overviewWidgets: OverviewWidgetConfig[];
  routerEndpoint: string;
  theme: "system" | "light" | "dark";
  trayShowTokenRate: boolean;
  trayProgressTargetTokens: number;
  trayComponentVariants: TrayComponentVariants;
  trayText: TrayTextConfig;
  trayWidgets: TrayWidgetConfig[];
  trayWindowModules: TrayWindowModuleId[];
  toolHub: ToolHubConfig;
  virtualModelProfiles?: VirtualModelProfileConfig[];
};

export type AppSaveConfigOptions = {
  applyProfile?: boolean;
};

export type GlobalProfileRecoveryResult = {
  config: AppConfig;
  status: ProfileClientApplyStatus;
};

export type ClaudeAppGatewayApplyResult = {
  apiKeyGenerated: boolean;
  configFile: string;
  configLibraryFile: string;
  dataDir: string;
  endpoint: string;
  message: string;
  model: string;
  requiresRestart: boolean;
};

export type GatewayNetworkEndpoint = {
  address: string;
  interfaceName: string;
  endpoint: string;
};

export type ProfileGatewayRequest = {
  receivedAt: string;
  transport: "http" | "websocket";
  statusCode?: number;
  provider?: string;
  model?: string;
};

export type ProfileConnectionStatus = {
  profileId: string;
  profileName: string;
  agent: ProfileClientKind;
  writeState: "pending" | "approval" | "skipped" | "written" | "unchanged" | "failed" | "disabled" | "on-launch" | "managed";
  appliedAt?: string;
  path?: string;
  error?: string;
  requestState: "waiting" | "received" | "unavailable" | "disabled";
  lastRequest?: ProfileGatewayRequest;
};

export type GatewayStatus = {
  /** Management only. Never include this data in public gateway health responses. */
  profileConnections?: ProfileConnectionStatus[];
  coreEndpoint: string;
  coreManagedExternally?: boolean;
  endpoint: string;
  gatewayManagedExternally?: boolean;
  lastError?: string;
  lastStartedAt?: string;
  networkEndpoints: GatewayNetworkEndpoint[];
  pid?: number;
  state: "stopped" | "starting" | "running" | "error";
};

export type BuiltInBrowserTabState = {
  canGoBack: boolean;
  canGoForward: boolean;
  id: string;
  isLoading: boolean;
  title: string;
  url: string;
};

export type BuiltInBrowserAutomationHandoffKind =
  | "blocked"
  | "human_verification"
  | "login_required"
  | "other"
  | "verification_code";

export type BuiltInBrowserAutomationHandoff = {
  id: string;
  kind: BuiltInBrowserAutomationHandoffKind;
  message: string;
  reason?: string;
  requestedAt: number;
  sessionId?: string;
  status: "pending";
  tabId?: string;
};

export type BuiltInBrowserState = {
  activeTabId?: string;
  apps: InstalledBrowserApp[];
  automationHandoff?: BuiltInBrowserAutomationHandoff;
  platform?: string;
  tabs: BuiltInBrowserTabState[];
};

export type ChromeLoginImportTarget = "browser" | "browser-and-web-search";

export type ChromeLoginImportStatus =
  | "completed"
  | "expired"
  | "failed"
  | "pending";

export type ChromeLoginImportRequest = {
  domains: string[];
  openConfirmationPage?: boolean;
  target?: ChromeLoginImportTarget;
};

export type ChromeLoginImportResult = {
  completedAt: number;
  cookieImported: number;
  cookieSkipped: number;
  domains: string[];
  errors?: string[];
  imported: number;
  localStorageImported: number;
  localStorageSkipped: number;
  partitions: string[];
  skipped: number;
};

export type ChromeLoginImportJob = {
  confirmUrl: string;
  createdAt: number;
  domains: string[];
  endpointUrl: string;
  expiresAt: number;
  id: string;
  importUrl: string;
  result?: ChromeLoginImportResult;
  status: ChromeLoginImportStatus;
  target: ChromeLoginImportTarget;
};

export type ChromeLoginImportCookie = {
  domain: string;
  expirationDate?: number;
  hostOnly?: boolean;
  httpOnly?: boolean;
  name: string;
  partitionKey?: unknown;
  path?: string;
  sameSite?: "lax" | "no_restriction" | "strict" | "unspecified";
  secure?: boolean;
  session?: boolean;
  storeId?: string;
  value: string;
};

export type ChromeLoginImportLocalStorage = {
  items: Record<string, string>;
  origin: string;
};

export type RequestLogStatusFilter = "all" | "error" | "success";

export function requestLogProtocol(item: Pick<RequestLogEntry, "requestHeaders" | "url" | "method">) {
  const upgrade = item.requestHeaders.upgrade ?? item.requestHeaders.Upgrade ??
    Object.entries(item.requestHeaders).find(([name]) => name.toLowerCase() === "upgrade")?.[1];
  return /^wss?:/i.test(item.url) || /^(ws|websocket)$/i.test(item.method) ||
    /(^|,)\s*websocket\s*(,|$)/i.test(String(upgrade)) ? "WebSocket" : "HTTP";
}

export type RequestLogListFilter = {
  /** Stream committed rows in insertion order, including late completions. */
  afterId?: number;
  protocol?: "HTTP" | "WebSocket";
  isStream?: boolean;
  credential?: string;
  model?: string;
  page?: number;
  pageSize?: number;
  provider?: string;
  query?: string;
  status?: RequestLogStatusFilter;
};

export type RequestLogDetailRequest = {
  id: number;
};

export type RequestLogBody = {
  bodyRef?: string;
  contentType?: string;
  decodedFrom?: string;
  encoding: "base64" | "utf8";
  error?: string;
  preview?: boolean;
  sizeBytes: number;
  text: string;
  truncated: boolean;
};

export type RequestLogBodySide = "request" | "response";

export type RequestLogBodyChunkRequest = {
  id: number;
  length?: number;
  offset?: number;
  side: RequestLogBodySide;
};

export type RequestLogBodyChunk = {
  bodyRef?: string;
  contentType?: string;
  encoding: "base64" | "utf8";
  eof: boolean;
  length: number;
  nextOffset?: number;
  offset: number;
  sizeBytes: number;
  text: string;
  truncated: boolean;
};

export type RequestLogRetryAttempt = {
  attempt: number;
  delayMs: number;
  final: boolean;
  status?: string;
};

export type RequestRouteTracePhase =
  | "ingress"
  | "compatibility"
  | "routing"
  | "capability"
  | "enrichment"
  | "planning"
  | "attempt"
  | "core"
  | "outcome";

export type RequestRouteTraceChange = {
  after?: unknown;
  before?: unknown;
  operation: "add" | "remove" | "replace";
  path: string;
  redacted?: boolean;
  scope: "body" | "headers" | "routing" | "url";
  truncated?: boolean;
};

export type RequestRouteTraceDecision = {
  diagnostics?: Array<{
    code: string;
    message: string;
    model?: string;
    ruleId?: string;
    source?: string;
  }>;
  policyId?: string;
  reason?: string;
  ruleId?: string;
  ruleName?: string;
  source?: string;
};

export type RequestRouteTraceTarget = {
  credentialCandidates?: string[];
  credentialId?: string;
  model?: string;
  protocol?: GatewayProviderProtocol;
  provider?: string;
};

export type RequestRouteTraceOutcome = {
  error?: string;
  fallbackReason?: string;
  retryDelayMs?: number;
  statusCode?: number;
};

export type RequestRouteTraceSnapshot = {
  body?: unknown;
  bodySizeBytes: number;
  bodyTruncated: boolean;
  /** Older final snapshots may contain the ingress fields again. */
  headerSource?: "upstream";
  headers: Record<string, unknown>;
  method: string;
  routing?: Record<string, unknown>;
  url: string;
};

export type RequestRouteTraceHop = {
  attempt?: number;
  changes: RequestRouteTraceChange[];
  decision?: RequestRouteTraceDecision;
  durationMs: number;
  kind: "attempt" | "decision" | "mutation" | "outcome" | "snapshot";
  name: string;
  outcome?: RequestRouteTraceOutcome;
  phase: RequestRouteTracePhase;
  seq: number;
  startedOffsetMs: number;
  status: "error" | "noop" | "ok";
  target?: RequestRouteTraceTarget;
  truncated?: boolean;
};

/** Captured at routing time. Never infer this identity from client headers or current config. */
export type RequestRouteSelection = Pick<RequestRouteTraceDecision, "source" | "policyId" | "ruleId" | "ruleName"> & {
  profile?: Pick<ProfileConfig, "id" | "agent" | "name">;
};

export type RequestRouteTrace = {
  selection?: RequestRouteSelection;
  attemptCount: number;
  complete: boolean;
  finalSnapshot?: RequestRouteTraceSnapshot;
  hopCount: number;
  hops: RequestRouteTraceHop[];
  ingressSnapshot?: RequestRouteTraceSnapshot;
  truncated: boolean;
  version: 1 | 2;
};

export type StreamSpeedSampleStatus =
  | "complete"
  | "partial"
  | "usage_missing"
  | "insufficient_tokens"
  | "unsupported_protocol"
  | "hidden_reasoning"
  | "batched_output";

export type RequestStreamMetrics = {
  activeOutputMs?: number;
  upstreamSamplingMs?: number;
  estimatedOutputTokens: number;
  maxInterEventGapMs?: number;
  p95InterEventGapMs?: number;
  reasoningObserved: boolean;
  responseHeadersMs?: number;
  sampleStatus: StreamSpeedSampleStatus;
  tailMs?: number;
  textObserved: boolean;
  timeToFirstSignalMs?: number;
  timeToFirstTextMs?: number;
  toolObserved: boolean;
  upstreamTimeToFirstSignalMs?: number;
};

export function requestLogOutcome(entry: { error?: string; ok: boolean; statusCode: number }): "completed" | "error" | "unknown" {
  if (entry.error) return "error";
  if (entry.statusCode <= 0) return "unknown";
  return entry.ok ? "completed" : "error";
}

export type RequestLogEntry = {
  apiKeyName?: string;
  activeOutputMs?: number;
  upstreamSamplingMs?: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  client: string;
  completedAt?: string;
  costUsd?: number;
  createdAt: string;
  credentialChain: string[];
  credentialId?: string;
  credentialSaturated: boolean;
  durationMs: number;
  error?: string;
  id: number;
  inputTokens: number;
  isStream: boolean;
  maxInterEventGapMs?: number;
  method: string;
  model: string;
  ok: boolean;
  outputTokens: number;
  outputTokensPerSecond?: number;
  path: string;
  p95InterEventGapMs?: number;
  provider: string;
  reasoningTokens: number;
  responseHeadersMs?: number;
  requestedModel?: string;
  requestBody: RequestLogBody;
  requestHeaders: Record<string, string | string[]>;
  requestId: string;
  routeAttemptCount: number;
  routeHopCount: number;
  routeTrace?: RequestRouteTrace;
  routeTraceTruncated: boolean;
  retryAttempts: RequestLogRetryAttempt[];
  resolvedModel?: string;
  responseBody?: RequestLogBody;
  responseModel?: string;
  responseHeaders: Record<string, string | string[]>;
  statusCode: number;
  streamSpeedSampleStatus?: StreamSpeedSampleStatus;
  tailMs?: number;
  timeToFirstSignalMs?: number;
  timeToFirstTextMs?: number;
  totalTokens: number;
  upstreamTimeToFirstSignalMs?: number;
  url: string;
};

export type RequestLogFilterOptions = {
  credentials: string[];
  models: string[];
  providers: string[];
};

export type RoutingLogEntry = Pick<RequestLogEntry, "createdAt" | "provider" | "model" | "ok" | "error">;
export type RoutingLogSnapshot = { generatedAt: string; items: RoutingLogEntry[] };

export type RequestLogPollResult<T = RequestLogPage> = {
  revision?: string;
  snapshot?: T;
};

export type RequestLogPage = {
  /** First page only. Totals and filter options are still being computed. */
  metadataPending?: boolean;
  latestId?: number;
  generatedAt: string;
  items: RequestLogEntry[];
  options: RequestLogFilterOptions;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type UsageStatsRange = "today" | "24h" | "7d" | "30d";

export type UsageStatsFilter = {
  credential?: string;
  includeProxy?: boolean;
  model?: string;
  provider?: string;
};

export type UsageTotals = {
  /** requestCount remains the upstream attempt count for existing consumers. */
  attemptCount?: number;
  /** Client outcomes are grouped by request ID within the selected time range and filters. */
  clientRequestCount?: number;
  firstAttemptFailureCount?: number;
  recoveredRequestCount?: number;
  successCount?: number;
  /** costUsd is the subtotal of priced attempts, including explicitly free attempts. */
  costStatus?: "complete" | "partial" | "unknown";
  unpricedAttemptCount?: number;
  avgDurationMs: number;
  cacheRatio: number;
  cacheTokens: number;
  costUsd: number;
  errorCount: number;
  inputTokens: number;
  outputTokens: number;
  requestCount: number;
  successRate: number;
  totalTokens: number;
};

export type UsageSeriesPoint = UsageTotals & {
  bucket: string;
  label: string;
};

export type UsageComparisonRow = UsageTotals & {
  caption: string;
  client?: string;
  credentialId?: string;
  key: string;
  label: string;
  logicalModel?: string;
  maxShare: number;
  model?: string;
  provider?: string;
};

/** Non-empty time buckets, grouped without credentials or individual request IDs. */
export type UsageRoutePoint = {
  bucket: string;
  client: string;
  provider: string;
  model: string;
  requestCount: number;
  successCount: number;
  errorCount: number;
  totalTokens: number;
  costUsd: number;
  unpricedAttemptCount?: number;
  durationMs: number;
};

export type UsageStatsSnapshot = {
  routeSeries?: UsageRoutePoint[];
  clientModels: UsageComparisonRow[];
  generatedAt: string;
  models: UsageComparisonRow[];
  providerModels: UsageComparisonRow[];
  range: UsageStatsRange;
  recentRequests: UsageComparisonRow[];
  series: UsageSeriesPoint[];
  totals: UsageTotals;
};

// Only the desktop polling bridge supports conditional reads. The timestamp
// advances even when all data belongs to the caller's existing snapshot.
export type UsageStatsPollResult = {
  generatedAt: string;
  revision?: string;
  snapshot?: UsageStatsSnapshot;
};

export type UsageStatsResetResult = {
  deletedEvents: number;
  resetAt: string;
};

export type AgentKind = ProfileClientKind | "unknown";

export function isAgentKind(value: unknown): value is AgentKind {
  return value === "unknown" || isProfileClientKind(value);
}

export function agentDisplayName(agent: AgentKind): string {
  return isProfileClientKind(agent) ? PROFILE_AGENT_LABELS[agent] : "Unknown";
}

export type AgentAnalysisFilter = {
  agent?: AgentKind | "all";
  range?: UsageStatsRange;
  sessionAgent?: AgentKind;
  sessionId?: string;
};

export type AgentAnalysisTotals = UsageTotals & {
  cacheReadTokens: number;
  cacheWriteTokens: number;
  errorCount: number;
  maxConcurrentRequests: number;
  maxDurationMs: number;
  p50DurationMs: number;
  p95DurationMs: number;
  p99DurationMs: number;
  sessionCount: number;
  subagentCallCount: number;
  toolCallCount: number;
};

export type AgentAnalysisAgentRow = AgentAnalysisTotals & {
  agent: AgentKind;
  key: AgentKind;
  label: string;
  maxShare: number;
};

export type AgentAnalysisConcurrencyPoint = {
  bucket: string;
  label: string;
  maxConcurrentRequests: number;
  requestCount: number;
};

export type AgentAnalysisRequestRow = {
  archived?: boolean;
  agent: AgentKind;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  client: string;
  concurrentRequests: number;
  costUsd?: number;
  createdAt: string;
  durationMs: number;
  error?: string;
  id: number;
  inputTokens: number;
  method: string;
  model: string;
  ok: boolean;
  outputTokens: number;
  path: string;
  provider: string;
  requestId: string;
  routeReason?: string;
  sessionId: string;
  statusCode: number;
  subagentModel?: string;
  toolCallCount: number;
  tools: string[];
  totalTokens: number;
  userAgent?: string;
};

export type AgentAnalysisSessionRow = AgentAnalysisTotals & {
  title?: string;
  agent: AgentKind;
  client: string;
  durationMs: number;
  id: string;
  lastRequestId?: string;
  lastSeenAt: string;
  models: string[];
  providers: string[];
  startedAt: string;
  topTools: Array<{ count: number; name: string }>;
  userAgent?: string;
};

export type AgentAnalysisSessionSelection = {
  agent: AgentKind;
  id: string;
};

export type AgentAnalysisSessionModelRow = AgentAnalysisTotals & {
  key: string;
  lastSeenAt: string;
  model: string;
  provider: string;
};

export type AgentAnalysisToolRow = {
  agents: AgentKind[];
  count: number;
  lastSeenAt: string;
  name: string;
  requestCount: number;
  sessions: number;
};

export type AgentAnalysisSubagentRow = {
  agent: AgentKind;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  count: number;
  lastSeenAt: string;
  model: string;
  provider: string;
  sessionId: string;
  totalTokens: number;
};

export type AgentAnalysisTraceRunKind = "agent" | "llm" | "route" | "subagent" | "tool";

export type AgentAnalysisTraceRunStatus = "error" | "partial" | "success";

export type AgentAnalysisTracePayloadPreview = {
  kind: "empty" | "json" | "text";
  preview: string;
  sizeBytes: number;
  truncated: boolean;
};

export type AgentAnalysisTracePayloadPart = "tool-input" | "tool-result";

export type AgentAnalysisTracePayloadRequest = {
  callId?: string;
  part: AgentAnalysisTracePayloadPart;
  requestLogId: number;
};

export type AgentAnalysisTracePayloadFullResult = {
  content: string;
  found: boolean;
  kind: "empty" | "json" | "text";
  sizeBytes: number;
  sourceTruncated: boolean;
};

export type AgentAnalysisTraceToolDetail = {
  callId?: string;
  input?: AgentAnalysisTracePayloadPreview;
  result?: AgentAnalysisTracePayloadPreview;
  resultRequestId?: string;
  resultRequestLogId?: number;
};

export type AgentAnalysisTraceRun = {
  agent: AgentKind;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  concurrentRequests: number;
  costUsd?: number;
  depth: number;
  durationMs: number;
  endedAt: string;
  error?: string;
  id: string;
  inputTokens: number;
  kind: AgentAnalysisTraceRunKind;
  model?: string;
  name: string;
  offsetMs: number;
  outputTokens: number;
  parentId?: string;
  path?: string;
  provider?: string;
  requestId?: string;
  requestLogId?: number;
  routeReason?: string;
  sessionId: string;
  startedAt: string;
  status: AgentAnalysisTraceRunStatus;
  statusCode?: number;
  tool?: AgentAnalysisTraceToolDetail;
  toolName?: string;
  totalTokens: number;
};

export type AgentAnalysisTrace = {
  agent: AgentKind;
  durationMs: number;
  endedAt: string;
  errorCount: number;
  id: string;
  llmRunCount: number;
  maxDepth: number;
  rootRunId: string;
  runCount: number;
  runs: AgentAnalysisTraceRun[];
  sessionId: string;
  startedAt: string;
  subagentRunCount: number;
  toolRunCount: number;
};

export type AgentObservabilityClientRow = AgentAnalysisTotals & {
  agent: AgentKind;
  key: string;
  label: string;
  lastSeenAt: string;
  userAgent?: string;
};

export type AgentObservabilityEndpointRow = AgentAnalysisTotals & {
  agent: AgentKind;
  key: string;
  lastSeenAt: string;
  method: string;
  model: string;
  path: string;
  provider: string;
  statusCodes: Array<{ count: number; statusCode: number }>;
};

export type AgentObservabilityRouteRow = {
  agent: AgentKind;
  cacheRatio: number;
  errorCount: number;
  key: string;
  lastSeenAt: string;
  model: string;
  p95DurationMs: number;
  provider: string;
  requestCount: number;
  routeReason: string;
  successRate: number;
  totalTokens: number;
};

export type AgentObservabilityErrorRow = {
  agent: AgentKind;
  client: string;
  createdAt: string;
  durationMs: number;
  error?: string;
  id: number;
  method: string;
  model: string;
  path: string;
  provider: string;
  requestId: string;
  routeReason?: string;
  sessionId: string;
  statusCode: number;
  userAgent?: string;
};

export type AgentAnalysisConversationRole = "assistant" | "context" | "developer" | "system" | "tool" | "user";

export type AgentAnalysisConversationMessage = {
  content: string;
  sourcePreview: boolean;
  sourceTruncated: boolean;
  truncated: boolean;
};

export type AgentAnalysisConversationItem = AgentAnalysisConversationMessage & {
  id: string;
  role: AgentAnalysisConversationRole;
};

export type AgentAnalysisConversationTurn = {
  agent: AgentKind;
  assistant?: AgentAnalysisConversationMessage;
  createdAt: string;
  durationMs: number;
  id: number;
  messages?: AgentAnalysisConversationItem[];
  model: string;
  provider: string;
  requestId: string;
  sessionId: string;
  statusCode: number;
  user?: AgentAnalysisConversationMessage;
};

export type SessionTokenOutline = {
  provider: string;
  model: string;
  createdAt: string;
  effort?: string;
  contextWindow?: number;
  total: number;
  estimatedTotal: boolean;
  tokens: Record<"system" | "definitions" | "instructions" | "skills" | "user" | "assistant" | "reasoning" | "calls" | "results" | "summary", number>;
  tools: Array<{ name: string; count: number; tokens: number }>;
};

export type AgentAnalysisSessionDetail = {
  tokenOutline?: SessionTokenOutline;
  conversation: AgentAnalysisConversationTurn[];
  endpoints: AgentObservabilityEndpointRow[];
  errors: AgentObservabilityErrorRow[];
  models: AgentAnalysisSessionModelRow[];
  requests: AgentAnalysisRequestRow[];
  routes: AgentObservabilityRouteRow[];
  session: AgentAnalysisSessionRow;
  statusCodes: Array<{ count: number; statusCode: number }>;
  subagents: AgentAnalysisSubagentRow[];
  tools: AgentAnalysisToolRow[];
  totals: AgentAnalysisTotals;
  trace: AgentAnalysisTrace;
};

export type AgentAnalysisSnapshot = {
  hasArchivedRequests?: boolean;
  agents: AgentAnalysisAgentRow[];
  clients: AgentObservabilityClientRow[];
  concurrency: AgentAnalysisConcurrencyPoint[];
  endpoints: AgentObservabilityEndpointRow[];
  errors: AgentObservabilityErrorRow[];
  generatedAt: string;
  range: UsageStatsRange;
  recentRequests: AgentAnalysisRequestRow[];
  routes: AgentObservabilityRouteRow[];
  requestScanLimit: number;
  requestScanTruncated: boolean;
  scannedRequestCount: number;
  selectedSession?: AgentAnalysisSessionDetail;
  sessions: AgentAnalysisSessionRow[];
  subagents: AgentAnalysisSubagentRow[];
  tools: AgentAnalysisToolRow[];
  totals: AgentAnalysisTotals;
};
