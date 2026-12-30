import type { ProfileFilePreviewRequest } from "@miwu/core/contracts/app";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import { browserErrorI18nLanguage, formatLocalizedErrorMessage } from "@miwu/core/contracts/i18n";
import type { Appearance, Scheme } from "@miwu/core/theme/contracts";
import { IPC_CHANNELS } from "@miwu/core/contracts/ipc-channels";
import type { CloudRequest, CloudResult } from "@miwu/core/contracts/cloud";
import type { CodexRemoteQuery, CodexRemoteResult, CodexRemoteSnapshot } from "@miwu/core/contracts/codex-remote";
import type {
  AgentAnalysisFilter,
  AgentAnalysisSnapshot,
  AgentAnalysisTracePayloadFullResult,
  AgentAnalysisTracePayloadRequest,
  AppConfig,
  AppCaptureElementPngRequest,
  AppCaptureElementPngResult,
  AppDataExportResult,
  AppInfo,
  AppImageExportTargetRequest,
  AppImageExportTargetResult,
  AppRenderHtmlPngRequest,
  AppRenderHtmlPngResult,
  AppSaveConfigOptions,
  GlobalProfileRecoveryResult,
  AppUpdateStatus,
  ApiKeyConfig,
  BotGatewayQrLoginCancelRequest,
  BotGatewayQrLoginCancelResult,
  BotGatewayQrLoginStartRequest,
  BotGatewayQrLoginStartResult,
  BotGatewayQrLoginWaitRequest,
  BotGatewayQrLoginWaitResult,
  BotGatewayQrWindowCloseRequest,
  BotGatewayQrWindowCloseResult,
  BotGatewayQrWindowOpenRequest,
  BotGatewayQrWindowOpenResult,
  BotHandoffScanTarget,
  ChromeLoginImportJob,
  ChromeLoginImportRequest,
  ClaudeAppGatewayApplyResult,
  GatewayMcpServerConfig,
  GatewayMcpToolInfo,
  GatewayProviderConnectivityCheckReport,
  GatewayProviderConnectivityCheckRequest,
  GatewayProviderProbeCandidateResult,
  GatewayProviderProbeCandidatesRequest,
  GatewayProviderProbeRequest,
  GatewayProviderProbeResult,
  GatewayStatus,
  LocalAgentProviderCandidate,
  LocalAgentProviderImportRequest,
  LocalAgentProviderImportResult,
  LocalAgentProviderProbeRequest,
  LocalAgentProviderProbeResult,
  OpenRouterProviderCatalogRequest,
  OpenRouterProviderCatalogResult,
  PluginDirectorySelection,
  PluginMarketplaceEntry,
  PluginCatalog,
  PluginModulesRequest,
  ProfileOpenCommandResult,
  ProfileOpenRequest,
  ProfileOpenResult,
  ProfileRuntimeStatus,
  ProfileStopResult,
  ProviderAccountResetRequest,
  ProviderAccountResetResult,
  ProviderAccountSnapshotRequestOptions,
  ProviderAccountTestRequest,
  ProviderAccountTestResult,
  ProviderIconDetectionRequest,
  ProviderIconDetectionResult,
  ProviderAccountSnapshot,
  ProviderCatalogModelsRequest,
  ProviderCatalogModelsResult,
  ProviderDeepLinkRequest,
  ProviderManifestFetchRequest,
  ProviderManifestFetchResult,
  ProfileApplyResult,
  RequestLogDetailRequest,
  RequestLogBodyChunk,
  RequestLogBodyChunkRequest,
  RequestLogEntry,
  RequestLogListFilter,
  RequestLogPage,
  RoutingLogSnapshot,
  RequestLogPollResult,
  RouteScriptTestRequest,
  RouteScriptTestResult,
  RouteScriptValidationRequest,
  RouteScriptValidationResult,
  UsageStatsFilter,
  UsageStatsPollResult,
  UsageStatsRange,
  UsageStatsResetResult,
  UsageStatsSnapshot
} from "@miwu/core/contracts/app";
import type { ProviderPreset } from "@miwu/core/providers/presets/types";
import type { DiscoveredProviderCandidate, DiscoverySource } from "@miwu/core/providers/local-discovery";
import type { ProviderImportSource, ProviderImportSelection } from "@miwu/core/contracts/management";
import type { ProviderImportPreview } from "@miwu/core/providers/import";
import type { GatewayProviderConfig } from "@miwu/core/contracts/app";
import type { ProviderOAuthConnectRequest, ProviderOAuthConnectResult } from "@miwu/core/providers/openrouter-oauth";

function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  return ipcRenderer.invoke(channel, ...args).catch((error) => {
    throw localizedIpcError(error);
  });
}

function localizedIpcError(error: unknown): Error {
  const localized = new Error(formatLocalizedErrorMessage(browserErrorI18nLanguage(), error));
  if (error instanceof Error && error.stack) {
    localized.stack = error.stack.replace(error.message, localized.message);
  }
  return localized;
}

let windowVisible = false;
const visibilityListeners = new Set<(visible: boolean) => void>();
ipcRenderer.on(IPC_CHANNELS.appWindowVisibilityChanged, (_event, visible: boolean) => {
  windowVisible = visible;
  for (const listener of visibilityListeners) listener(visible);
});

contextBridge.exposeInMainWorld("miwu", {
  onWindowVisibilityChanged: (callback: (visible: boolean) => void) => {
    visibilityListeners.add(callback);
    callback(windowVisible);
    return () => { visibilityListeners.delete(callback); };
  },
  onGatewayStartupFinished: (callback: (status: GatewayStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: GatewayStatus) => callback(status);
    ipcRenderer.on(IPC_CHANNELS.appGatewayStartupFinished, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appGatewayStartupFinished, handler);
  },
  applyClaudeAppGateway: (config?: AppConfig) => invoke(IPC_CHANNELS.appApplyClaudeAppGateway, config) as Promise<ClaudeAppGatewayApplyResult>,
  applyProfile: (id?: string) => invoke(IPC_CHANNELS.appApplyProfile, id) as Promise<ProfileApplyResult>,
  recoverGlobalProfile: (profileId: string) => invoke(IPC_CHANNELS.appRecoverGlobalProfile, profileId) as Promise<GlobalProfileRecoveryResult>,
  cancelBotGatewayQrLogin: (request: BotGatewayQrLoginCancelRequest) => invoke(IPC_CHANNELS.appBotGatewayQrLoginCancel, request) as Promise<BotGatewayQrLoginCancelResult>,
  captureElementPng: (request: AppCaptureElementPngRequest) => invoke(IPC_CHANNELS.appCaptureElementPng, request) as Promise<AppCaptureElementPngResult>,
  checkProviderConnectivity: (request: GatewayProviderConnectivityCheckRequest) => invoke(IPC_CHANNELS.appCheckProviderConnectivity, request) as Promise<GatewayProviderConnectivityCheckReport>,
  closeBotGatewayQrWindow: (request: BotGatewayQrWindowCloseRequest) => invoke(IPC_CHANNELS.appBotGatewayQrWindowClose, request) as Promise<BotGatewayQrWindowCloseResult>,
  closeTray: () => invoke(IPC_CHANNELS.appCloseTray) as Promise<void>,
  resizeTray: (height: number) => invoke(IPC_CHANNELS.appResizeTray, height) as Promise<void>,
  detectProviderIcon: (request: ProviderIconDetectionRequest) => invoke(IPC_CHANNELS.appDetectProviderIcon, request) as Promise<ProviderIconDetectionResult>,
  exportData: () => invoke(IPC_CHANNELS.appExportData) as Promise<AppDataExportResult>,
  fetchProviderManifest: (request: ProviderManifestFetchRequest) => invoke(IPC_CHANNELS.appFetchProviderManifest, request) as Promise<ProviderManifestFetchResult>,
  getAgentAnalysis: (filter?: AgentAnalysisFilter) => invoke(IPC_CHANNELS.appGetAgentAnalysis, filter) as Promise<AgentAnalysisSnapshot>,
  getAgentTracePayload: (request: AgentAnalysisTracePayloadRequest) => invoke(IPC_CHANNELS.appGetAgentTracePayload, request) as Promise<AgentAnalysisTracePayloadFullResult>,
  getAppInfo: () => invoke(IPC_CHANNELS.appGetInfo) as Promise<AppInfo>,
  getConfig: () => invoke(IPC_CHANNELS.appGetConfig) as Promise<AppConfig>,
  getFilePath: (file: File) => webUtils.getPathForFile(file),
  getGatewayStatus: () => invoke(IPC_CHANNELS.appGetGatewayStatus) as Promise<GatewayStatus>,
  getLiveTokenRate: () => invoke(IPC_CHANNELS.appGetLiveTokenRate) as Promise<{ activeRequests: number; tokensPerSecond: number }>,
  getLocalAgentProviderCandidates: () => invoke(IPC_CHANNELS.appGetLocalAgentProviderCandidates) as Promise<LocalAgentProviderCandidate[]>,
  getPendingProviderDeepLinks: () => invoke(IPC_CHANNELS.appGetPendingProviderDeepLinks) as Promise<ProviderDeepLinkRequest[]>,
  getProfileOpenCommand: (request: ProfileOpenRequest) => invoke(IPC_CHANNELS.appGetProfileOpenCommand, request) as Promise<ProfileOpenCommandResult>,
  previewGlobalProfileFiles: (request: ProfileFilePreviewRequest) => invoke(IPC_CHANNELS.appPreviewGlobalProfileFiles, request) as Promise<string[]>,
  getProfileRuntimeStatus: () => invoke(IPC_CHANNELS.appGetProfileRuntimeStatus) as Promise<ProfileRuntimeStatus>,
  cloud: (request: CloudRequest) => invoke(IPC_CHANNELS.appCloud, request) as Promise<CloudResult>,
  queryCodexRemoteCli: (request: CodexRemoteQuery) => invoke(IPC_CHANNELS.appQueryCodexRemoteCli, request) as Promise<CodexRemoteResult<CodexRemoteSnapshot>>,
  getProviderAccountSnapshots: (provider?: string, options?: ProviderAccountSnapshotRequestOptions) => invoke(IPC_CHANNELS.appGetProviderAccountSnapshots, provider, options) as Promise<ProviderAccountSnapshot[]>,
  getProviderCatalogModels: (request: ProviderCatalogModelsRequest) => invoke(IPC_CHANNELS.appGetProviderCatalogModels, request) as Promise<ProviderCatalogModelsResult>,
  getOpenRouterProviderCatalog: (request: OpenRouterProviderCatalogRequest) => invoke(IPC_CHANNELS.appGetOpenRouterProviderCatalog, request) as Promise<OpenRouterProviderCatalogResult>,
  getProviderPresets: () => invoke(IPC_CHANNELS.appGetProviderPresets) as Promise<ProviderPreset[]>,
  recipe: (request: import("@miwu/core/recipes/service").RecipeRequest) => invoke(IPC_CHANNELS.appRecipe, request),
  getPluginMarketplace: () => invoke(IPC_CHANNELS.appGetPluginMarketplace) as Promise<PluginMarketplaceEntry[]>,
  invokePluginPageAction: (request: import("@miwu/core/contracts/plugin-page").PluginPageActionRequest) =>
    invoke(IPC_CHANNELS.appInvokePluginPageAction, request) as Promise<import("@miwu/core/contracts/app").GatewayPluginPage>,
  getPluginPages: () => invoke(IPC_CHANNELS.appGetPluginPages) as Promise<import("@miwu/core/contracts/app").RegisteredPluginPage[]>,
  getPluginCatalog: (refresh?: boolean) => invoke(IPC_CHANNELS.appGetPluginCatalog, refresh) as Promise<PluginCatalog>,
  preparePluginModules: (request: PluginModulesRequest) => invoke(IPC_CHANNELS.appPreparePluginModules, request) as Promise<boolean>,
  getRequestLogDetail: (request: RequestLogDetailRequest) => invoke(IPC_CHANNELS.appGetRequestLogDetail, request) as Promise<RequestLogEntry | undefined>,
  getRequestLogBodyChunk: (request: RequestLogBodyChunkRequest) => invoke(IPC_CHANNELS.appGetRequestLogBodyChunk, request) as Promise<RequestLogBodyChunk | undefined>,
  getRequestLogs: (filter?: RequestLogListFilter) => invoke(IPC_CHANNELS.appGetRequestLogs, filter) as Promise<RequestLogPage>,
  getUpdateStatus: () => invoke(IPC_CHANNELS.appGetUpdateStatus) as Promise<AppUpdateStatus>,
  getUsageStats: (range?: UsageStatsRange, filter?: UsageStatsFilter) => invoke(IPC_CHANNELS.appGetUsageStats, range, filter) as Promise<UsageStatsSnapshot>,
  pollRoutingLogs: (revision?: string) =>
    invoke(IPC_CHANNELS.appPollRoutingLogs, revision) as Promise<RequestLogPollResult<RoutingLogSnapshot>>,
  pollRequestLogs: (filter: RequestLogListFilter, revision?: string, preview?: boolean) =>
    invoke(IPC_CHANNELS.appPollRequestLogs, filter, revision, preview) as Promise<RequestLogPollResult>,
  pollUsageStats: (range: UsageStatsRange, filter: UsageStatsFilter, previousRevision?: string) =>
    invoke(IPC_CHANNELS.appPollUsageStats, range, filter, previousRevision) as Promise<UsageStatsPollResult>,
  manageSchedulerAccounts: (request: import("@miwu/core/contracts/app").SchedulerAccountRequest) => invoke(IPC_CHANNELS.appManageSchedulerAccounts, request) as Promise<import("@miwu/core/contracts/app").SchedulerAccountResult>,
  importLocalAgentProvider: (request: LocalAgentProviderImportRequest) => invoke(IPC_CHANNELS.appImportLocalAgentProvider, request) as Promise<LocalAgentProviderImportResult>,
  resolveDiscoveredProvider: (id: string, url: string, preview: string) => invoke(IPC_CHANNELS.appResolveDiscoveredProvider, id, url, preview) as Promise<DiscoveredProviderCandidate>,
  scanDiscoveredProviders: (source: DiscoverySource) => invoke(IPC_CHANNELS.appScanDiscoveredProviders, source) as Promise<DiscoveredProviderCandidate[]>,
  detectProviderImportSources: () => invoke(IPC_CHANNELS.appDetectProviderImportSources) as Promise<ProviderImportSource[]>,
  previewProviderImport: (source: ProviderImportSource, chooseFile?: boolean) => invoke(IPC_CHANNELS.appPreviewProviderImport, source, chooseFile) as Promise<ProviderImportPreview | undefined>,
  resolveProviderImport: (selection: ProviderImportSelection) => invoke(IPC_CHANNELS.appResolveProviderImport, selection) as Promise<GatewayProviderConfig[]>,
  connectProviderOAuth: (request: ProviderOAuthConnectRequest) => invoke(IPC_CHANNELS.appConnectProviderOAuth, request) as Promise<ProviderOAuthConnectResult>,
  listMcpServerTools: (server: string | GatewayMcpServerConfig) => invoke(IPC_CHANNELS.appListMcpServerTools, server) as Promise<GatewayMcpToolInfo[]>,
  getChromeLoginImport: (id: string) => invoke(IPC_CHANNELS.appGetChromeLoginImport, id) as Promise<ChromeLoginImportJob | undefined>,
  openBuiltInBrowser: (url?: string) => invoke(IPC_CHANNELS.appOpenBuiltInBrowser, url) as Promise<void>,
  openBotGatewayQrWindow: (request: BotGatewayQrWindowOpenRequest) => invoke(IPC_CHANNELS.appBotGatewayQrWindowOpen, request) as Promise<BotGatewayQrWindowOpenResult>,
  openExternal: (url: string) => invoke(IPC_CHANNELS.appOpenExternal, url) as Promise<void>,
  openPluginApp: (pluginId: string, appId?: string) => invoke(IPC_CHANNELS.appOpenPluginApp, pluginId, appId) as Promise<void>,
  openProfile: (request: ProfileOpenRequest) => invoke(IPC_CHANNELS.appOpenProfile, request) as Promise<ProfileOpenResult>,
  prepareImageExportTarget: (request: AppImageExportTargetRequest) => invoke(IPC_CHANNELS.appPrepareImageExportTarget, request) as Promise<AppImageExportTargetResult>,
  probeLocalAgentProvider: (request: LocalAgentProviderProbeRequest) => invoke(IPC_CHANNELS.appProbeLocalAgentProvider, request) as Promise<LocalAgentProviderProbeResult>,
  probeProviderCandidates: (request: GatewayProviderProbeCandidatesRequest) => invoke(IPC_CHANNELS.appProbeProviderCandidates, request) as Promise<GatewayProviderProbeCandidateResult | undefined>,
  probeProvider: (request: GatewayProviderProbeRequest) => invoke(IPC_CHANNELS.appProbeProvider, request) as Promise<GatewayProviderProbeResult>,
  quitApp: () => invoke(IPC_CHANNELS.appQuit) as Promise<void>,
  renderHtmlPng: (request: AppRenderHtmlPngRequest) => invoke(IPC_CHANNELS.appRenderHtmlPng, request) as Promise<AppRenderHtmlPngResult>,
  resetCodexRateLimitCredit: (request: ProviderAccountResetRequest) => invoke(IPC_CHANNELS.appResetCodexRateLimitCredit, request) as Promise<ProviderAccountResetResult>,
  resetOverviewStatistics: () => invoke(IPC_CHANNELS.appResetOverviewStatistics) as Promise<UsageStatsResetResult>,
  restartGateway: () => invoke(IPC_CHANNELS.appRestartGateway) as Promise<GatewayStatus>,
  saveApiKeys: (apiKeys: ApiKeyConfig[]) => invoke(IPC_CHANNELS.appSaveApiKeys, apiKeys) as Promise<AppConfig>,
  saveConfig: (config: AppConfig, options?: AppSaveConfigOptions) => invoke(IPC_CHANNELS.appSaveConfig, config, options) as Promise<AppConfig>,
  selectPluginDirectory: () => invoke(IPC_CHANNELS.appSelectPluginDirectory) as Promise<PluginDirectorySelection | undefined>,
  getAppearance: () => ipcRenderer.invoke(IPC_CHANNELS.appearanceGet) as Promise<Appearance>,
  onAppearanceChanged: (callback: (value: Appearance, scheme?: Scheme) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: Appearance, scheme?: Scheme) => callback(value, scheme);
    ipcRenderer.on(IPC_CHANNELS.appearanceChanged, handler);
    ipcRenderer.send(IPC_CHANNELS.appearanceSubscribe);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appearanceChanged, handler);
  },
  saveAppearance: (value: Appearance, preference?: AppConfig["theme"]) => invoke(IPC_CHANNELS.appearanceSave, value, preference) as Promise<Appearance>,
  openThemeTray: () => ipcRenderer.invoke(IPC_CHANNELS.appearanceOpenTray) as Promise<boolean>,
  previewAppearance: (value: Appearance | null, scheme?: Scheme) => ipcRenderer.send(IPC_CHANNELS.appearancePreview, value, scheme),
  setThemePreference: (theme: AppConfig["theme"]) => invoke(IPC_CHANNELS.appSetThemePreference, theme) as Promise<AppConfig["theme"]>,
  setTrayDetailOpen: (open: boolean, provider?: string) => invoke(IPC_CHANNELS.appSetTrayDetailOpen, open, provider) as Promise<void>,
  showMainWindow: () => invoke(IPC_CHANNELS.appShowMainWindow) as Promise<void>,
  startChromeLoginImport: (request: ChromeLoginImportRequest) => invoke(IPC_CHANNELS.appStartChromeLoginImport, request) as Promise<ChromeLoginImportJob>,
  startGateway: () => invoke(IPC_CHANNELS.appStartGateway) as Promise<GatewayStatus>,
  startBotGatewayQrLogin: (request: BotGatewayQrLoginStartRequest) => invoke(IPC_CHANNELS.appBotGatewayQrLoginStart, request) as Promise<BotGatewayQrLoginStartResult>,
  stopGateway: () => invoke(IPC_CHANNELS.appStopGateway) as Promise<GatewayStatus>,
  stopProfile: (request: ProfileOpenRequest) => invoke(IPC_CHANNELS.appStopProfile, request) as Promise<ProfileStopResult>,
  scanBotHandoffBluetoothTargets: () => invoke(IPC_CHANNELS.appBotHandoffBluetoothTargetsScan) as Promise<BotHandoffScanTarget[]>,
  scanBotHandoffWifiTargets: () => invoke(IPC_CHANNELS.appBotHandoffWifiTargetsScan) as Promise<BotHandoffScanTarget[]>,
  testProviderAccountConnector: (request: ProviderAccountTestRequest) => invoke(IPC_CHANNELS.appTestProviderAccountConnector, request) as Promise<ProviderAccountTestResult>,
  testRouteScript: (request: RouteScriptTestRequest) => invoke(IPC_CHANNELS.appTestRouteScript, request) as Promise<RouteScriptTestResult>,
  updateCheck: () => invoke(IPC_CHANNELS.appUpdateCheck) as Promise<AppUpdateStatus>,
  updateDownload: () => invoke(IPC_CHANNELS.appUpdateDownload) as Promise<AppUpdateStatus>,
  updateInstall: () => invoke(IPC_CHANNELS.appUpdateInstall) as Promise<void>,
  validateRouteScript: (request: RouteScriptValidationRequest) => invoke(IPC_CHANNELS.appValidateRouteScript, request) as Promise<RouteScriptValidationResult>,
  waitBotGatewayQrLogin: (request: BotGatewayQrLoginWaitRequest) => invoke(IPC_CHANNELS.appBotGatewayQrLoginWait, request) as Promise<BotGatewayQrLoginWaitResult>,
  onCliNavigate: (callback: (page: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, page: string) => callback(page);
    ipcRenderer.on(IPC_CHANNELS.appCliNavigate, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appCliNavigate, handler);
  },
  reportCliView: (page: string, language: string) => ipcRenderer.send(IPC_CHANNELS.appCliViewState, page, language),
  onCliLanguageChanged: (callback: (language: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, language: string) => callback(language);
    ipcRenderer.on(IPC_CHANNELS.appCliLanguageChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appCliLanguageChanged, handler);
  },
  onCliConfigChanged: (callback: () => void) => {
    ipcRenderer.on(IPC_CHANNELS.appCliConfigChanged, callback);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appCliConfigChanged, callback);
  },
  onBeforeQuit: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on(IPC_CHANNELS.appBeforeQuit, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appBeforeQuit, handler);
  },
  onProviderDeepLink: (callback: (request: ProviderDeepLinkRequest) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, request: ProviderDeepLinkRequest) => callback(request);
    ipcRenderer.on(IPC_CHANNELS.appProviderDeepLink, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appProviderDeepLink, handler);
  },
  onOpenSettingsRequest: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on(IPC_CHANNELS.appOpenSettings, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appOpenSettings, handler);
  },
  onOpenUpdateRequest: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on(IPC_CHANNELS.appOpenUpdate, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appOpenUpdate, handler);
  },
  onLiveTokenRateChanged: (callback: (snapshot: { activeRequests: number; tokensPerSecond: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: { activeRequests: number; tokensPerSecond: number }) => callback(snapshot);
    ipcRenderer.on(IPC_CHANNELS.appLiveTokenRateChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appLiveTokenRateChanged, handler);
  },
  onThemePreferenceChanged: (callback: (theme: AppConfig["theme"]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, theme: AppConfig["theme"]) => callback(theme);
    ipcRenderer.on(IPC_CHANNELS.appThemePreferenceChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appThemePreferenceChanged, handler);
  },
  onUpdateStatusChanged: (callback: (status: AppUpdateStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: AppUpdateStatus) => callback(status);
    ipcRenderer.on(IPC_CHANNELS.appUpdateStatusChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appUpdateStatusChanged, handler);
  }
});
