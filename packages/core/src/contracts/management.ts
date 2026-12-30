// Local automation is explicitly allowlisted. Web RPC and renderer-only events
// have their own permission boundaries and must not be forwarded wholesale.
export type ManagementAction = {
  args: string[];
  requires: "local" | "runtime" | "desktop";
  confirm?: boolean;
};

function local(...args: string[]): ManagementAction { return { args, requires: "local" }; }
function runtime(...args: string[]): ManagementAction { return { args, requires: "runtime" }; }
function desktop(...args: string[]): ManagementAction { return { args, requires: "desktop" }; }
function confirm(action: ManagementAction): ManagementAction { return { ...action, confirm: true }; }

export const managementActions = {
  getAppInfo: local(),
  getGatewayStatus: runtime(),
  getPluginStatus: runtime(),
  getPluginPages: runtime(),
  startGateway: runtime(),
  stopGateway: confirm(runtime()),
  restartGateway: runtime(),
  getLiveTokenRate: runtime(),
  getProviderPresets: local(),
  getProviderCatalogModels: local("ProviderCatalogModelsRequest"),
  getOpenRouterProviderCatalog: local("OpenRouterProviderCatalogRequest"),
  getProviderAccountSnapshots: local("string?", "ProviderAccountSnapshotRequestOptions?"),
  testProviderAccountConnector: local("ProviderAccountTestRequest"),
  resetCodexRateLimitCredit: confirm(local("ProviderAccountResetRequest")),
  checkProviderConnectivity: local("GatewayProviderConnectivityCheckRequest"),
  probeProviderCandidates: local("GatewayProviderProbeCandidatesRequest"),
  probeProvider: local("GatewayProviderProbeRequest"),
  detectProviderIcon: local("ProviderIconDetectionRequest"),
  fetchProviderManifest: local("ProviderManifestFetchRequest"),
  getPendingProviderDeepLinks: confirm(desktop()),
  getLocalAgentProviderCandidates: local(),
  manageSchedulerAccounts: confirm(runtime("SchedulerAccountRequest")),
  importLocalAgentProvider: local("LocalAgentProviderImportRequest"),
  probeLocalAgentProvider: local("LocalAgentProviderProbeRequest"),
  scanDiscoveredProviders: runtime("DiscoverySource"),
  resolveDiscoveredProvider: desktop("string", "string", "string"),
  detectProviderImportSources: desktop(),
  previewProviderImport: desktop("ProviderImportSource", "boolean?"),
  resolveProviderImport: desktop("ProviderImportSelection"),
  connectProviderOAuth: local("ProviderOAuthConnectRequest"),
  getProfileRuntimeStatus: runtime(),
  getProfileOpenCommand: confirm(local("ProfileOpenRequest")),
  previewGlobalProfileFiles: local("ProfileFilePreviewRequest"),
  openProfile: runtime("ProfileOpenRequest"),
  stopProfile: confirm(runtime("ProfileOpenRequest")),
  recoverGlobalProfile: confirm(local("string")),
  applyProfile: confirm(local()),
  applyClaudeAppGateway: confirm(runtime()),
  queryCodexRemoteCli: local("CodexRemoteQuery"),
  testRouteScript: local("RouteScriptTestRequest"),
  validateRouteScript: local("RouteScriptValidationRequest"),
  getPluginMarketplace: local(),
  getPluginCatalog: local("boolean?"),
  preparePluginModules: local("PluginModulesRequest"),
  selectPluginDirectory: local("string"),
  listMcpServerTools: local("McpServerInput"),
  getAgentAnalysis: local("AgentAnalysisFilter?"),
  getAgentTracePayload: local("AgentAnalysisTracePayloadRequest"),
  getRequestLogs: local("RequestLogListFilter?"),
  getRequestLogDetail: local("RequestLogDetailRequest"),
  getRequestLogBodyChunk: local("RequestLogBodyChunkRequest"),
  getUsageStats: local("UsageStatsRange?", "UsageStatsFilter?"),
  resetOverviewStatistics: confirm(local()),
  exportData: confirm(local("string?")),
  getAppearance: desktop(),
  saveAppearance: confirm(desktop("Appearance", "Theme?")),
  openThemeTray: desktop(),
  setThemePreference: local("Theme"),
  startBotGatewayQrLogin: runtime("BotGatewayQrLoginStartRequest"),
  waitBotGatewayQrLogin: runtime("BotGatewayQrLoginWaitRequest"),
  cancelBotGatewayQrLogin: runtime("BotGatewayQrLoginCancelRequest"),
  openBotGatewayQrWindow: desktop("BotGatewayQrWindowOpenRequest"),
  closeBotGatewayQrWindow: desktop("BotGatewayQrWindowCloseRequest"),
  scanBotHandoffBluetoothTargets: local(),
  scanBotHandoffWifiTargets: local(),
  openBuiltInBrowser: desktop("string?"),
  browserGetState: desktop(),
  browserNewTab: desktop("string?"),
  browserSelectTab: desktop("string"),
  browserCloseTab: confirm(desktop("string")),
  browserNavigate: desktop("string", "string?"),
  browserReload: desktop("string?"),
  browserBack: desktop("string?"),
  browserForward: desktop("string?"),
  browserDismissHandoff: confirm(desktop()),
  showDesktopPage: desktop("DesktopPage"),
  getDesktopState: desktop(),
  setLanguagePreference: desktop("Language"),
  openExternal: desktop("string"),
  loginPluginBrowser: confirm(desktop("string", "string")),
  openPluginApp: desktop("string", "string?"),
  startChromeLoginImport: desktop("ChromeLoginImportRequest"),
  getChromeLoginImport: desktop("string"),
  showMainWindow: desktop(),
  closeTray: desktop(),
  setTrayDetailOpen: desktop("boolean", "string?"),
  resizeTray: desktop("number"),
  prepareImageExportTarget: desktop("AppImageExportTargetRequest"),
  captureElementPng: desktop("AppCaptureElementPngRequest", "string?"),
  renderHtmlPng: desktop("AppRenderHtmlPngRequest", "string?"),
  getUpdateStatus: desktop(),
  updateCheck: desktop(),
  updateDownload: desktop(),
  updateInstall: confirm(desktop()),
  quitApp: confirm(desktop()),
  cloud: confirm(desktop("CloudRequest"))
};

export type ManagementMethod = keyof typeof managementActions;
export type CliMethod = ManagementMethod | "commitBatch" | "pluginBrowserDebug" | "getConfig" | "saveConfig" | "saveApiKeys" | "recipe";
export type CliHandler = (method: CliMethod, args: unknown[]) => Promise<unknown>;

export function isManagementMethod(name: string): name is ManagementMethod {
  return Object.hasOwn(managementActions, name);
}

export const managementGroups = ["doctor", "describe", "wait", "batch", "logs", "request", "provider", "model", "agent", "profile", "key", "gateway", "config", "rpc", "plugin", "mcp", "bot", "rule", "fusion", "overview", "tray", "balance"];
export const cliCommandGroups = ["help", ...managementGroups, "run", "account",
  "cloud", "recipe", "capabilities", "schema", "routing", "add", "scan", "import-curl", "ui", "serve", "web", "start", "stop"];

export type McpServerInput = string | import("./app").GatewayMcpServerConfig;
export type Language = "system" | "zh" | "en";
export type DesktopPage = "overview" | "providers" | "observability" | "logs" | "api-keys" | "toolhub" | "extensions" | "cloud"
  | `plugin:${string}`
  | "settings.general" | "settings.appearance" | "settings.tray" | "settings.observability" | "settings.toolhub" | "settings.bots";
export type Theme = import("./app").AppConfig["theme"];
export type DiscoverySource = "services" | "credentials";
export type ProviderImportSource = "cc-switch" | "magpie";
export type ProviderImportSelection = { ids: string[] };
export type ProviderOAuthConnectRequest = { provider: "openrouter" };
