import type { ProfileFilePreviewRequest } from "@miwu/core/contracts/app";
export {};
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
import type { DiscoveredProviderCandidate } from "@miwu/core/providers/local-discovery";
import type { ProviderImportSource, ProviderImportSelection } from "@miwu/core/contracts/management";
import type { ProviderImportPreview } from "@miwu/core/providers/import";
import type { GatewayProviderConfig } from "@miwu/core/contracts/app";
import type { ProviderOAuthConnectRequest, ProviderOAuthConnectResult } from "@miwu/core/providers/openrouter-oauth";

declare global {
  interface Window {
    desktopStartup?: {
      config: Promise<AppConfig>;
      usage?: Promise<UsageStatsPollResult | undefined>;
    };
    miwu?: {
      applyClaudeAppGateway: (config?: AppConfig) => Promise<ClaudeAppGatewayApplyResult>;
      applyProfile: (id?: string) => Promise<ProfileApplyResult>;
      recoverGlobalProfile: (profileId: string) => Promise<GlobalProfileRecoveryResult>;
      cancelBotGatewayQrLogin: (request: BotGatewayQrLoginCancelRequest) => Promise<BotGatewayQrLoginCancelResult>;
      captureElementPng?: (request: AppCaptureElementPngRequest) => Promise<AppCaptureElementPngResult>;
      checkProviderConnectivity: (request: GatewayProviderConnectivityCheckRequest) => Promise<GatewayProviderConnectivityCheckReport>;
      closeBotGatewayQrWindow: (request: BotGatewayQrWindowCloseRequest) => Promise<BotGatewayQrWindowCloseResult>;
      closeTray: () => Promise<void>;
      resizeTray?: (height: number) => Promise<void>;
      detectProviderIcon: (request: ProviderIconDetectionRequest) => Promise<ProviderIconDetectionResult>;
      exportData: () => Promise<AppDataExportResult>;
      fetchProviderManifest: (request: ProviderManifestFetchRequest) => Promise<ProviderManifestFetchResult>;
      getAgentAnalysis: (filter?: AgentAnalysisFilter) => Promise<AgentAnalysisSnapshot>;
      getAgentTracePayload: (request: AgentAnalysisTracePayloadRequest) => Promise<AgentAnalysisTracePayloadFullResult>;
      getAppInfo: () => Promise<AppInfo>;
      getChromeLoginImport?: (id: string) => Promise<ChromeLoginImportJob | undefined>;
      getConfig: () => Promise<AppConfig>;
      getFilePath?: (file: File) => string;
      getGatewayStatus: () => Promise<GatewayStatus>;
      getLiveTokenRate?: () => Promise<{ activeRequests: number; tokensPerSecond: number }>;
      getLocalAgentProviderCandidates: () => Promise<LocalAgentProviderCandidate[]>;
      scanDiscoveredProviders?: (source: "services" | "credentials") => Promise<DiscoveredProviderCandidate[]>;
      detectProviderImportSources?: () => Promise<ProviderImportSource[]>;
      previewProviderImport?: (source: ProviderImportSource, chooseFile?: boolean) => Promise<ProviderImportPreview | undefined>;
      resolveProviderImport?: (selection: ProviderImportSelection) => Promise<GatewayProviderConfig[]>;
      resolveDiscoveredProvider?: (id: string, url: string, preview: string) => Promise<DiscoveredProviderCandidate>;
      connectProviderOAuth?: (request: ProviderOAuthConnectRequest) => Promise<ProviderOAuthConnectResult>;
      getPendingProviderDeepLinks: () => Promise<ProviderDeepLinkRequest[]>;
      getProfileOpenCommand: (request: ProfileOpenRequest) => Promise<ProfileOpenCommandResult>;
      previewGlobalProfileFiles: (request: ProfileFilePreviewRequest) => Promise<string[]>;
      getProfileRuntimeStatus: () => Promise<ProfileRuntimeStatus>;
      cloud?: (request: CloudRequest) => Promise<CloudResult>;
      queryCodexRemoteCli: (request: CodexRemoteQuery) => Promise<CodexRemoteResult<CodexRemoteSnapshot>>;
      getProviderAccountSnapshots: (provider?: string, options?: ProviderAccountSnapshotRequestOptions) => Promise<ProviderAccountSnapshot[]>;
      getProviderCatalogModels: (request: ProviderCatalogModelsRequest) => Promise<ProviderCatalogModelsResult>;
      getOpenRouterProviderCatalog: (request: OpenRouterProviderCatalogRequest) => Promise<OpenRouterProviderCatalogResult>;
      getProviderPresets: () => Promise<ProviderPreset[]>;
      recipe: (request: import("@miwu/core/recipes/service").RecipeRequest) => Promise<unknown>;
      getPluginMarketplace: () => Promise<PluginMarketplaceEntry[]>;
      invokePluginPageAction: (request: import("@miwu/core/contracts/plugin-page").PluginPageActionRequest) =>
        Promise<import("@miwu/core/contracts/app").GatewayPluginPage>;
      getPluginPages: () => Promise<import("@miwu/core/contracts/app").RegisteredPluginPage[]>;
      getPluginCatalog: (refresh?: boolean) => Promise<PluginCatalog>;
      preparePluginModules: (request: PluginModulesRequest) => Promise<boolean>;
      getRequestLogDetail: (request: RequestLogDetailRequest) => Promise<RequestLogEntry | undefined>;
      getRequestLogBodyChunk: (request: RequestLogBodyChunkRequest) => Promise<RequestLogBodyChunk | undefined>;
      getRequestLogs: (filter?: RequestLogListFilter) => Promise<RequestLogPage>;
      getUpdateStatus: () => Promise<AppUpdateStatus>;
      getUsageStats: (range?: UsageStatsRange, filter?: UsageStatsFilter) => Promise<UsageStatsSnapshot>;
      pollRoutingLogs?: (revision?: string) => Promise<RequestLogPollResult<RoutingLogSnapshot>>;
      pollRequestLogs?: (filter: RequestLogListFilter, revision?: string, preview?: boolean) => Promise<RequestLogPollResult>;
      pollUsageStats?: (range: UsageStatsRange, filter: UsageStatsFilter, previousRevision?: string) => Promise<UsageStatsPollResult>;
      manageSchedulerAccounts: (request: import("@miwu/core/contracts/app").SchedulerAccountRequest) => Promise<import("@miwu/core/contracts/app").SchedulerAccountResult>;
      importLocalAgentProvider: (request: LocalAgentProviderImportRequest) => Promise<LocalAgentProviderImportResult>;
      listMcpServerTools: (server: string | GatewayMcpServerConfig) => Promise<GatewayMcpToolInfo[]>;
      openBuiltInBrowser: (url?: string) => Promise<void>;
      openBotGatewayQrWindow: (request: BotGatewayQrWindowOpenRequest) => Promise<BotGatewayQrWindowOpenResult>;
      openExternal: (url: string) => Promise<void>;
      openPluginApp?: (pluginId: string, appId?: string) => Promise<void>;
      openProfile: (request: ProfileOpenRequest) => Promise<ProfileOpenResult>;
      prepareImageExportTarget?: (request: AppImageExportTargetRequest) => Promise<AppImageExportTargetResult>;
      probeLocalAgentProvider?: (request: LocalAgentProviderProbeRequest) => Promise<LocalAgentProviderProbeResult>;
      probeProviderCandidates: (request: GatewayProviderProbeCandidatesRequest) => Promise<GatewayProviderProbeCandidateResult | undefined>;
      probeProvider: (request: GatewayProviderProbeRequest) => Promise<GatewayProviderProbeResult>;
      quitApp: () => Promise<void>;
      renderHtmlPng?: (request: AppRenderHtmlPngRequest) => Promise<AppRenderHtmlPngResult>;
      resetCodexRateLimitCredit: (request: ProviderAccountResetRequest) => Promise<ProviderAccountResetResult>;
      resetOverviewStatistics: () => Promise<UsageStatsResetResult>;
      restartGateway: () => Promise<GatewayStatus>;
      saveApiKeys: (apiKeys: ApiKeyConfig[]) => Promise<AppConfig>;
      /** Saves settings while preserving the credentials managed by saveApiKeys. */
      saveConfig: (config: AppConfig, options?: AppSaveConfigOptions) => Promise<AppConfig>;
      selectPluginDirectory: () => Promise<PluginDirectorySelection | undefined>;
      getAppearance?: () => Promise<import("@miwu/core/theme/contracts").Appearance>;
      saveAppearance?: (appearance: import("@miwu/core/theme/contracts").Appearance, preference?: "system" | "dark" | "light") => Promise<import("@miwu/core/theme/contracts").Appearance>;
      openThemeTray?: () => Promise<boolean>;
      previewAppearance?: (appearance: import("@miwu/core/theme/contracts").Appearance | null, scheme?: "light" | "dark") => void;
      onAppearanceChanged?: (callback: (appearance: import("@miwu/core/theme/contracts").Appearance, scheme?: "light" | "dark") => void) => () => void;
      setThemePreference?: (theme: AppConfig["theme"]) => Promise<AppConfig["theme"]>;
      setTrayDetailOpen: (open: boolean, provider?: string) => Promise<void>;
      showMainWindow: () => Promise<void>;
      startChromeLoginImport?: (request: ChromeLoginImportRequest) => Promise<ChromeLoginImportJob>;
      startGateway: () => Promise<GatewayStatus>;
      startBotGatewayQrLogin: (request: BotGatewayQrLoginStartRequest) => Promise<BotGatewayQrLoginStartResult>;
      stopGateway: () => Promise<GatewayStatus>;
      stopProfile: (request: ProfileOpenRequest) => Promise<ProfileStopResult>;
      scanBotHandoffBluetoothTargets: () => Promise<BotHandoffScanTarget[]>;
      scanBotHandoffWifiTargets: () => Promise<BotHandoffScanTarget[]>;
      testProviderAccountConnector: (request: ProviderAccountTestRequest) => Promise<ProviderAccountTestResult>;
      testRouteScript: (request: RouteScriptTestRequest) => Promise<RouteScriptTestResult>;
      updateCheck: () => Promise<AppUpdateStatus>;
      updateDownload: () => Promise<AppUpdateStatus>;
      updateInstall: () => Promise<void>;
      validateRouteScript: (request: RouteScriptValidationRequest) => Promise<RouteScriptValidationResult>;
      waitBotGatewayQrLogin: (request: BotGatewayQrLoginWaitRequest) => Promise<BotGatewayQrLoginWaitResult>;
      onBeforeQuit: (callback: () => void) => () => void;
      onOpenSettingsRequest: (callback: () => void) => () => void;
      onOpenUpdateRequest: (callback: () => void) => () => void;
      onProviderDeepLink: (callback: (request: ProviderDeepLinkRequest) => void) => () => void;
      onLiveTokenRateChanged?: (callback: (snapshot: { activeRequests: number; tokensPerSecond: number }) => void) => () => void;
      onThemePreferenceChanged?: (callback: (theme: AppConfig["theme"]) => void) => () => void;
      onCliLanguageChanged?: (callback: (language: string) => void) => () => void;
      onCliNavigate?: (callback: (page: import("@miwu/core/contracts/management").DesktopPage) => void) => () => void;
      reportCliView?: (page: string, language: string) => void;
      onCliConfigChanged?: (callback: () => void) => () => void;
      onWindowVisibilityChanged?: (callback: (visible: boolean) => void) => () => void;
      onGatewayStartupFinished?: (callback: (status: GatewayStatus) => void) => () => void;
      onUpdateStatusChanged: (callback: (status: AppUpdateStatus) => void) => () => void;
    };
  }
}
