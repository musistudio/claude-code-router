import { setPluginBrowserFactory } from "@miwu/core/plugins/browser";
import { debugBrowser, desktopPluginBrowser } from "./plugin-browser";
import { startCliBridge } from "@miwu/core/runtime/cli-bridge";
import type { CliMethod, ProviderImportSelection, ProviderImportSource } from "@miwu/core/contracts/management";
import type { ProfileFilePreviewRequest, ProfileRuntimeEntry, RequestLogDetailRequest, RequestLogBodyChunkRequest, LocalAgentProviderProbeRequest } from "@miwu/core/contracts/app";
import { app, BrowserWindow, dialog, nativeImage, session, shell, WebContentsView, type OpenDialogOptions, type Rectangle, type SaveDialogOptions } from "electron";
import { desktopCloud } from "./cloud";
import type { CloudRequest } from "@miwu/core/contracts/cloud";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { loadOnboardingFinished } from "@miwu/core/config/onboarding-state";
import { builtInBrowserService } from "./built-in-browser";
import { desktopLanguage, setDesktopLanguagePreference, tr } from "./locale";
import { syncClaudeAppGatewayConfig } from "@miwu/core/agents/claude-app/gateway-service";
import { getDesktopAppInfo } from "./app-info";
import { loadAppConfig, saveApiKeysConfig, saveAppConfig, saveAppThemePreference, withClaudeDesignRuntimePluginConfig } from "@miwu/core/config/config";
import {
  APP_CONFIG_DB_FILE,
  APP_NAME,
  IPC_CHANNELS,
  LEGACY_ACTIVE_CONFIG_FILE,
  LEGACY_API_KEYS_DB_FILES,
  LEGACY_CONFIG_FILE,
  REQUEST_LOGS_DB_FILE,
  USAGE_DB_FILE
} from "@miwu/core/config/constants";
import { deepLinkService } from "./deep-link";
import { chromeLoginImportService } from "./chrome-login-import";
import { gatewayService } from "@miwu/core/gateway/service";
import { shouldRestartGatewayForRuntimeConfigChange } from "@miwu/core/gateway/runtime-change";
import { getProviderAccountSnapshots, invalidateProviderAccountSnapshotCache, resetCodexRateLimitCredit, testProviderAccountConnector } from "@miwu/core/providers/account-service";
import type { DiscoverySource } from "@miwu/core/providers/local-discovery";
import type { ProviderOAuthConnectRequest } from "@miwu/core/providers/openrouter-oauth";
import { syncLaunchAtLogin } from "./launch-at-login";
import { getDesktopProviderCatalogModels } from "./model-catalog";
import { getProviderPresets } from "@miwu/core/providers/presets/index";
import { checkGatewayProviderConnectivity, probeGatewayProvider, probeGatewayProviderCandidates } from "@miwu/core/providers/probe";
import { syncProviderModelAutoRefreshService } from "@miwu/core/providers/model-auto-refresh";
import { applyProfileConfig, retryManagedProfile, previewGlobalProfileFiles, recoverGlobalAgentProfile } from "@miwu/core/profiles/service";
import { launchProfileTerminal } from "@miwu/core/profiles/terminal";
import { desktopCliCommandName, getProfileOpenCommand, getProfileRuntimeStatus, openProfileFromMiwu, stopProfileFromMiwu } from "@miwu/core/profiles/launch-service";
import { findProfileForOpen, resolveProfileOpenSurface } from "@miwu/core/profiles/launch-core";
import { commitSettings, recipeActivation, recipeCommand, type RecipeRequest } from "@miwu/core/recipes/service";
import { manifestPages } from "@miwu/core/plugins/pages";
import { getPluginCatalog, getPluginMarketplace, preparePluginModules } from "@miwu/core/plugins/marketplace";
import { localRelease } from "@miwu/core/plugins/versions";
import type { PluginModulesRequest } from "@miwu/core/contracts/app";
import { pluginService } from "@miwu/core/plugins/service";
import { mergeGlobalMcpServers } from "@miwu/core/contracts/mcp";
import { getAgentAnalysis, getAgentTracePayload, getRequestLogBodyChunk, getRequestLogDetail, getRequestLogs, requestLogRuntime } from "@miwu/core/observability/request-log-store";
import { getLiveTokenRateSnapshot } from "@miwu/core/observability/stream-experience";
import trayController from "./tray-controller";
import { appUpdateService } from "./update-service";
import { getUsageStats, pollUsageStats, resetOverviewStatistics } from "@miwu/core/usage/store";
import { loadAppearance, saveAppearance } from "@miwu/core/theme/repository";
import { validateAppearance } from "@miwu/core/theme/resolver";
import type { Appearance, Scheme } from "@miwu/core/theme/contracts";
import { applyNativeThemePreference } from "./native-theme";
import { registerProviderAccountWebContentFetchHandler } from "./provider-account-webcontent";
import windowsManager from "./windows";
import { CLAUDE_DESIGN_PLUGIN_ID, GATEWAY_PLUGIN_PERMISSION_IDS, GATEWAY_PLUGIN_SURFACE_IDS, type AgentAnalysisFilter, type AgentAnalysisTracePayloadRequest, type ApiKeyConfig, type AppCaptureElementPngRequest, type AppCaptureElementPngResult, type AppConfig, type AppDataExportResult, type AppImageExportTargetRequest, type AppImageExportTargetResult, type AppRenderHtmlPngRequest, type AppRenderHtmlPngResult, type AppSaveConfigOptions, type BotGatewayQrLoginCancelRequest, type BotGatewayQrLoginStartRequest, type BotGatewayQrLoginWaitRequest, type BotGatewayQrWindowCloseRequest, type BotGatewayQrWindowOpenRequest, type ChromeLoginImportRequest, type GatewayMcpServerConfig, type GatewayPluginAppConfig, type GatewayPluginPermission, type GatewayPluginSurface, type GatewayProviderConnectivityCheckRequest, type GatewayProviderProbeCandidatesRequest, type GatewayProviderProbeRequest, type GatewayStatus, type LocalAgentProviderImportRequest, type OpenRouterProviderCatalogRequest, type PluginDependency, type PluginDirectorySelection, type ProfileApplyResult, type ProfileOpenRequest, type ProfileOpenResult, type ProviderAccountResetRequest, type ProviderAccountSnapshotRequestOptions, type ProviderAccountTestRequest, type ProviderCatalogModelsRequest, type ProviderIconDetectionRequest, type ProviderManifestFetchRequest, type RequestLogListFilter, type RouteScriptTestRequest, type RouteScriptValidationRequest, type UsageStatsFilter, type UsageStatsRange } from "@miwu/core/contracts/app";
import type { DesktopHandlers } from "./ipc-router";

export const desktopHandlers: DesktopHandlers = { requests: new Map(), events: new Map() };

const imageExportTargets = new Map<string, string>();
const gatewayPluginPermissionIdSet = new Set<string>(GATEWAY_PLUGIN_PERMISSION_IDS);
const gatewayPluginSurfaceIdSet = new Set<string>(GATEWAY_PLUGIN_SURFACE_IDS);

registerProviderAccountWebContentFetchHandler({ WebContentsView, session });
setPluginBrowserFactory(desktopPluginBrowser);

// Only event-independent operations are shared with the authenticated local CLI.
// Renderer-specific operations below still validate their real IPC sender.
const actions = new Map<CliMethod, (...args: unknown[]) => unknown>();
function registerAction<Args extends unknown[]>(name: CliMethod, channel: string, handler: (...args: Args) => unknown) {
  desktopHandlers.requests.set(channel, (_event, ...args: Args) => handler(...args));
  actions.set(name, (...args) => handler(...args as Args));
}

const views = new WeakMap<Electron.WebContents, { page: string; language: string }>();
desktopHandlers.events.set(IPC_CHANNELS.appCliViewState, (event, page, language) => {
  if (windowsManager.isMainRenderer(event.sender, event.senderFrame) && typeof page === "string" && typeof language === "string") {
    views.set(event.sender, { page, language });
    windowsManager.rendererReady(event.sender);
    setDesktopLanguagePreference(language);
  }
});

export function startDesktopCliBridge() {
  actions.set("pluginBrowserDebug", (action, token, input) => debugBrowser(action, token, input));
  actions.set("loginPluginBrowser", (id, url) => pluginService.loginBrowser(readString(id) ?? "", readString(url) ?? ""));
  actions.set("openThemeTray", () => trayController.openThemePreview());
  actions.set("saveAppearance", (value, preference) => persistAppearance(value, preference as AppConfig["theme"] | undefined));
  actions.set("getPluginStatus", () => pluginService.getStatus());
  const mainWindow = () => {
    const window = windowsManager.getWindow("main");
    return window && !window.isDestroyed() ? window : null;
  };
  actions.set("selectPluginDirectory", directory => {
    const location = readString(directory);
    if (!location) throw new Error("Supply an absolute plugin directory.");
    return inspectPluginDirectory(location);
  });
  actions.set("browserGetState", () => builtInBrowserService.getAutomationState());
  actions.set("browserNewTab", async url => {
    await builtInBrowserService.open(await loadAppConfig());
    return builtInBrowserService.createAutomationTab(readString(url));
  });
  actions.set("browserSelectTab", id => builtInBrowserService.selectAutomationTab(String(id)));
  actions.set("browserCloseTab", id => builtInBrowserService.closeAutomationTab(String(id)));
  actions.set("browserNavigate", (url, id) => builtInBrowserService.navigateAutomationTab(String(url), readString(id)));
  actions.set("browserReload", id => builtInBrowserService.reloadAutomationTab(readString(id)));
  actions.set("browserBack", id => builtInBrowserService.goBackAutomationTab(readString(id)));
  actions.set("browserForward", id => builtInBrowserService.goForwardAutomationTab(readString(id)));
  actions.set("browserDismissHandoff", () => builtInBrowserService.resolveAutomationHandoff("dismissed"));
  actions.set("getDesktopState", () => {
    const window = mainWindow();
    return window ? { visible: window.isVisible(), bounds: window.getContentBounds(), ...views.get(window.webContents) } : { visible: false };
  });
  actions.set("showDesktopPage", page => {
    windowsManager.sendToMain(IPC_CHANNELS.appCliNavigate, page);
    return page;
  });
  actions.set("setLanguagePreference", language => {
    windowsManager.sendToMain(IPC_CHANNELS.appCliLanguageChanged, language);
    return language;
  });
  actions.set("exportData", file => exportAppData(mainWindow(), readString(file) || dataExportSaveDialogOptions(new Date().toISOString()).defaultPath));
  actions.set("captureElementPng", (request, file) => captureElementPng(mainWindow(), request as AppCaptureElementPngRequest, readString(file)));
  actions.set("prepareImageExportTarget", request => prepareImageExportTarget(mainWindow(), request as AppImageExportTargetRequest));
  actions.set("renderHtmlPng", (request, file) => renderHtmlPng(mainWindow(), request as AppRenderHtmlPngRequest, readString(file)));
  actions.set("cloud", request => desktopCloud(request as CloudRequest,
    (previous, saved) => applySavedConfig(previous, saved, { applyProfile: false }), url => shell.openExternal(url), desktopLanguage()));
  actions.set("commitBatch", async next => commitSettings(await loadAppConfig(), next as AppConfig,
    recipeActivation(gatewayService, (previous, saved) => applySavedConfig(previous, saved, { applyProfile: false }))));
  return startCliBridge("desktop", async (method, args) => {
    const action = actions.get(method);
    if (!action) throw new Error("Unsupported desktop operation. Update miwu Desktop.");
    const result = await action(...args);
    if (["saveConfig", "saveApiKeys", "recipe", "commitBatch", "saveAppearance", "recoverGlobalProfile", "applyClaudeAppGateway", "setThemePreference", "cloud"].includes(method)) {
      mainWindow()?.webContents.send(IPC_CHANNELS.appCliConfigChanged);
    }
    return result;
  });
}

let pendingAppearance: { appearance: Appearance; scheme: Scheme } | undefined;
function publishAppearance(appearance: Appearance, scheme?: Scheme) {
  pendingAppearance = scheme ? { appearance, scheme } : undefined;
  trayController.setAppearance(appearance, scheme);
  builtInBrowserService.applyAppearance(appearance, scheme);
}

// A Tray or browser window may mount after a live preview has already started.
desktopHandlers.events.set(IPC_CHANNELS.appearanceSubscribe, event => {
  if (pendingAppearance) event.reply(IPC_CHANNELS.appearanceChanged, pendingAppearance.appearance, pendingAppearance.scheme);
});
desktopHandlers.requests.set(IPC_CHANNELS.appearanceOpenTray, event => {
  if (!windowsManager.isMainRenderer(event.sender, event.senderFrame)) return false;
  return trayController.openThemePreview();
});
registerAction("getAppearance", IPC_CHANNELS.appearanceGet, () => loadAppearance());
desktopHandlers.requests.set(IPC_CHANNELS.appearanceSave, async (event, value: unknown, preference?: AppConfig["theme"]) => {
  if (!windowsManager.isMainRenderer(event.sender, event.senderFrame)) throw new Error("Invalid theme sender");
  return persistAppearance(value, preference);
});
async function persistAppearance(value: unknown, preference?: AppConfig["theme"]) {
  const revision = ++previewRevision;
  const saved = await saveAppearance(value, preference);
  if (preference !== undefined) applyAppThemePreference(preference);
  if (revision === previewRevision) publishAppearance(saved);
  return saved;
}
let previewRevision = 0;
desktopHandlers.events.set(IPC_CHANNELS.appearancePreview, async (event, value: unknown, scheme?: Scheme) => {
  if (!windowsManager.isMainRenderer(event.sender, event.senderFrame)) return;
  const revision = ++previewRevision;
  try {
    const next = value === null ? await loadAppearance() : validateAppearance(value);
    if (revision === previewRevision) publishAppearance(next, scheme === "dark" || scheme === "light" ? scheme : undefined);
  } catch (error) {
    console.warn("Invalid theme preview", error);
  }
});

function applyAppThemePreference(theme: AppConfig["theme"]): void {
  applyNativeThemePreference(theme);
  trayController.refreshTheme(theme);
}

registerAction("getAppInfo", IPC_CHANNELS.appGetInfo, getDesktopAppInfo);

desktopHandlers.requests.set(IPC_CHANNELS.appExportData, async (event): Promise<AppDataExportResult> => {
  return exportAppData(BrowserWindow.fromWebContents(event.sender));
});
desktopHandlers.requests.set(IPC_CHANNELS.appCaptureElementPng, async (event, request: AppCaptureElementPngRequest): Promise<AppCaptureElementPngResult> => {
  return captureElementPng(BrowserWindow.fromWebContents(event.sender), request);
});
desktopHandlers.requests.set(IPC_CHANNELS.appPrepareImageExportTarget, async (event, request: AppImageExportTargetRequest): Promise<AppImageExportTargetResult> => {
  return prepareImageExportTarget(BrowserWindow.fromWebContents(event.sender), request);
});
desktopHandlers.requests.set(IPC_CHANNELS.appRenderHtmlPng, async (event, request: AppRenderHtmlPngRequest): Promise<AppRenderHtmlPngResult> => {
  return renderHtmlPng(BrowserWindow.fromWebContents(event.sender), request);
});

desktopHandlers.requests.set(IPC_CHANNELS.appCloud, async (event, request: CloudRequest) => {
  if (!windowsManager.isMainRenderer(event.sender, event.senderFrame)) return { ok: false, error: "failed" };
  const result = await desktopCloud(request, (previous, saved) => applySavedConfig(previous, saved, { applyProfile: false }),
    url => shell.openExternal(url), desktopLanguage());
  if ((request.action === "oauth" || request.action === "verifyMfa") &&
      (result.ok || result.error === "mfaRequired") && !event.sender.isDestroyed()) {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window?.isMinimized()) window.restore();
    window?.show();
  }
  return result;
});
registerAction("getConfig", IPC_CHANNELS.appGetConfig, loadAppConfig);
registerAction("getPendingProviderDeepLinks", IPC_CHANNELS.appGetPendingProviderDeepLinks, () => deepLinkService.consumePendingProviderRequests());
registerAction("getLocalAgentProviderCandidates", IPC_CHANNELS.appGetLocalAgentProviderCandidates, async () => (await import("@miwu/core/agents/local-providers/service.js")).getLocalAgentProviderCandidates());
registerAction("scanDiscoveredProviders", IPC_CHANNELS.appScanDiscoveredProviders, async (source: DiscoverySource) => {
  const config = await loadAppConfig();
  return (await import("@miwu/core/providers/local-discovery.js")).previewDiscoveredProviders(source, config.Providers);
});
registerAction("resolveDiscoveredProvider", IPC_CHANNELS.appResolveDiscoveredProvider, async (id: string, url: string, preview: string) => (await import("@miwu/core/providers/local-discovery.js")).resolveDiscoveredProvider(id, url, preview));
// Only the native picker can supply a custom path. Keep the path and reviewed
// IDs in the main process, never the parsed credentials between actions.
let lastImport: { source: ProviderImportSource; file: string; ids: Set<string> } | undefined;
registerAction("detectProviderImportSources", IPC_CHANNELS.appDetectProviderImportSources, async () => (await import("@miwu/core/providers/import/index.js")).detectProviderImportSources());
registerAction("previewProviderImport", IPC_CHANNELS.appPreviewProviderImport, async (source: ProviderImportSource, chooseFile?: boolean) => {
  if (source !== "cc-switch" && source !== "magpie") throw new Error("Unknown provider import source.");
  const { defaultImportFile, planProviderImport } = await import("@miwu/core/providers/import/index.js");
  let file = defaultImportFile(source);
  if (chooseFile) {
    const options: OpenDialogOptions = {
      filters: [source === "cc-switch"
        ? { name: "CC Switch", extensions: ["db", "sqlite", "sqlite3", "sql", "json"] }
        : { name: "Magpie", extensions: ["json"] }],
      properties: ["openFile", "showHiddenFiles"]
    };
    const window = windowsManager.getWindow("main");
    const selection = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (selection.canceled || !selection.filePaths[0]) return;
    file = selection.filePaths[0];
  }
  const { preview } = await planProviderImport(source, (await loadAppConfig()).Providers, file);
  lastImport = { source, file, ids: new Set(preview.candidates.map(candidate => candidate.id)) };
  return preview;
});
registerAction("resolveProviderImport", IPC_CHANNELS.appResolveProviderImport, async ({ ids }: ProviderImportSelection) => {
  const previous = lastImport;
  if (!previous || !Array.isArray(ids) || ids.some(id => !previous.ids.has(id))) {
    throw new Error("Provider selection changed. Preview again.");
  }
  const { planProviderImport } = await import("@miwu/core/providers/import/index.js");
  const plan = await planProviderImport(previous.source, (await loadAppConfig()).Providers, previous.file);
  return plan.resolve(ids);
});
registerAction("connectProviderOAuth", IPC_CHANNELS.appConnectProviderOAuth, async (request: ProviderOAuthConnectRequest) => {
  if (request?.provider === "openrouter") {
    return (await import("@miwu/core/providers/openrouter-oauth.js")).connectOpenRouterPkceOAuth((url) => shell.openExternal(url));
  }
  throw new Error("Unsupported OAuth provider.");
});
registerAction("getProfileOpenCommand", IPC_CHANNELS.appGetProfileOpenCommand, async (request: ProfileOpenRequest) => {
  return getProfileOpenCommand(await loadAppConfig(), request, {
    commandName: desktopCliCommandName,
    ensureLauncher: true
  });
});
registerAction("queryCodexRemoteCli", IPC_CHANNELS.appQueryCodexRemoteCli, async (request: unknown) => (await import("@miwu/core/agents/codex/remote-cli.js")).queryCodexRemoteCli(request));
registerAction("previewGlobalProfileFiles", IPC_CHANNELS.appPreviewGlobalProfileFiles, (request: ProfileFilePreviewRequest) => previewGlobalProfileFiles(request));
// Claude Design runs in a shared Electron window, never signal its process.
let designSession: { window: BrowserWindow; entry: ProfileRuntimeEntry } | undefined;
registerAction("getProfileRuntimeStatus", IPC_CHANNELS.appGetProfileRuntimeStatus, () => {
  const status = getProfileRuntimeStatus();
  if (designSession && !designSession.window.isDestroyed()) status.profiles.push(designSession.entry);
  return status;
});
registerAction("getProviderAccountSnapshots", IPC_CHANNELS.appGetProviderAccountSnapshots, (provider?: string, options?: ProviderAccountSnapshotRequestOptions) => getProviderAccountSnapshots(provider, options));
registerAction("getProviderCatalogModels", IPC_CHANNELS.appGetProviderCatalogModels, (request: ProviderCatalogModelsRequest) => getDesktopProviderCatalogModels(request));
registerAction("getOpenRouterProviderCatalog", IPC_CHANNELS.appGetOpenRouterProviderCatalog, async (request: OpenRouterProviderCatalogRequest) => (await import("@miwu/core/providers/openrouter-provider-catalog.js")).getOpenRouterProviderCatalog(request));
registerAction("getProviderPresets", IPC_CHANNELS.appGetProviderPresets, () => getProviderPresets());
registerAction("getAgentAnalysis", IPC_CHANNELS.appGetAgentAnalysis, (filter?: AgentAnalysisFilter) => getAgentAnalysis(filter));
registerAction("getAgentTracePayload", IPC_CHANNELS.appGetAgentTracePayload, (request: AgentAnalysisTracePayloadRequest) => getAgentTracePayload(request));
registerAction("getGatewayStatus", IPC_CHANNELS.appGetGatewayStatus, () => gatewayService.getStatus());
registerAction("recipe", IPC_CHANNELS.appRecipe, (request: RecipeRequest) =>
  recipeCommand(request, recipeActivation(gatewayService, (previous, saved) => applySavedConfig(previous, saved, { applyProfile: false }))));
registerAction("getPluginCatalog", IPC_CHANNELS.appGetPluginCatalog, (refresh?: boolean) => getPluginCatalog(refresh === true));
registerAction("preparePluginModules", IPC_CHANNELS.appPreparePluginModules, (request: PluginModulesRequest) => preparePluginModules(request));
registerAction("getPluginMarketplace", IPC_CHANNELS.appGetPluginMarketplace, () => getPluginMarketplace());
desktopHandlers.requests.set(IPC_CHANNELS.appInvokePluginPageAction, (_event, request) => pluginService.invokePageAction(request));
registerAction("getPluginPages", IPC_CHANNELS.appGetPluginPages, () => pluginService.getPages());
registerAction("getRequestLogDetail", IPC_CHANNELS.appGetRequestLogDetail, (request: RequestLogDetailRequest) => getRequestLogDetail(request));
registerAction("getRequestLogBodyChunk", IPC_CHANNELS.appGetRequestLogBodyChunk, (request: RequestLogBodyChunkRequest) => getRequestLogBodyChunk(request));
registerAction("getRequestLogs", IPC_CHANNELS.appGetRequestLogs, (filter?: RequestLogListFilter) => getRequestLogs(filter));
registerAction("getUpdateStatus", IPC_CHANNELS.appGetUpdateStatus, () => appUpdateService.getStatus());
registerAction("getUsageStats", IPC_CHANNELS.appGetUsageStats, (range?: UsageStatsRange, filter?: UsageStatsFilter) => getUsageStats(range, filter));
desktopHandlers.requests.set(IPC_CHANNELS.appPollRoutingLogs, (_event, revision?: string) =>
  requestLogRuntime.pollRoutingLogs(revision));
desktopHandlers.requests.set(IPC_CHANNELS.appPollRequestLogs, (_event, filter: RequestLogListFilter, revision?: string, preview?: boolean) =>
  requestLogRuntime.pollList(filter, revision, preview));
desktopHandlers.requests.set(IPC_CHANNELS.appPollUsageStats, (_event, range: UsageStatsRange, filter: UsageStatsFilter, previousRevision?: string) =>
  pollUsageStats(range, filter, previousRevision));
registerAction("fetchProviderManifest", IPC_CHANNELS.appFetchProviderManifest, async (request: ProviderManifestFetchRequest) => (await import("@miwu/core/providers/manifest-service.js")).fetchProviderManifest(request));
registerAction("manageSchedulerAccounts", IPC_CHANNELS.appManageSchedulerAccounts, async (request: import("@miwu/core/contracts/app").SchedulerAccountRequest) => (await import("@miwu/core/accounts/manager.js")).manageSchedulerAccounts(request, loadAppConfig, {
  command: desktopCliCommandName,
  pickAccountFolder: async () => {
    const window = BrowserWindow.getFocusedWindow();
    const options: OpenDialogOptions = {
      properties: ["openDirectory"],
      title: tr("Choose account folder", "选择账号文件夹")
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return result.canceled ? undefined : result.filePaths[0];
  },
  launch: args => launchProfileTerminal({
    command: process.execPath,
    args: [path.join(__dirname, "cli.js"), ...args],
    env: { ELECTRON_RUN_AS_NODE: "1" }
  })
}));
registerAction("importLocalAgentProvider", IPC_CHANNELS.appImportLocalAgentProvider, async (request: LocalAgentProviderImportRequest) => (await import("@miwu/core/agents/local-providers/service.js")).importLocalAgentProvider(request));
registerAction("probeLocalAgentProvider", IPC_CHANNELS.appProbeLocalAgentProvider, async (request: LocalAgentProviderProbeRequest) => (await import("@miwu/core/agents/local-providers/service.js")).probeLocalAgentProvider(request));
registerAction("listMcpServerTools", IPC_CHANNELS.appListMcpServerTools, async (serverOrName: string | GatewayMcpServerConfig) => {
  if (serverOrName && typeof serverOrName === "object" && typeof serverOrName.transport === "string") {
    return (await import("@miwu/core/mcp/tool-discovery.js")).listMcpServerTools(serverOrName);
  }
  const name = typeof serverOrName === "string" ? serverOrName.trim() : "";
  if (!name) {
    throw new Error("MCP server name is required.");
  }
  const config = await loadAppConfig();
  const globalServers = mergeGlobalMcpServers(config);
  const server = globalServers.find((candidate) => candidate.name === name)
    ?? globalServers.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
  if (!server) {
    throw new Error("MCP server must be saved before tool discovery.");
  }
  return (await import("@miwu/core/mcp/tool-discovery.js")).listMcpServerTools(server);
});
registerAction("startChromeLoginImport", IPC_CHANNELS.appStartChromeLoginImport, async (request: ChromeLoginImportRequest) => {
  return await chromeLoginImportService.createJob(request);
});
registerAction("getChromeLoginImport", IPC_CHANNELS.appGetChromeLoginImport, (id: string) => {
  return chromeLoginImportService.getJob(typeof id === "string" ? id : "");
});
registerAction("openBuiltInBrowser", IPC_CHANNELS.appOpenBuiltInBrowser, async (url?: string) => {
  const config = await loadAppConfig();
  await builtInBrowserService.open(config, url);
});
registerAction("openPluginApp", IPC_CHANNELS.appOpenPluginApp, async (pluginId: string, appId?: string) => {
  const normalizedPluginId = readString(pluginId);
  if (!normalizedPluginId) {
    throw new Error("Plugin id is required.");
  }
  await deepLinkService.openPluginApp(normalizedPluginId, readString(appId));
});
registerAction("closeTray", IPC_CHANNELS.appCloseTray, () => {
  trayController.hidePopover();
});
registerAction("detectProviderIcon", IPC_CHANNELS.appDetectProviderIcon, async (request: ProviderIconDetectionRequest) => {
  return (await import("@miwu/core/providers/icons.js")).detectProviderIcon(request);
});
desktopHandlers.requests.set(IPC_CHANNELS.appSelectPluginDirectory, async (event) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  const options: OpenDialogOptions = {
    buttonLabel: tr("Select plugin", "选择插件"),
    properties: ["openDirectory"],
    title: tr("Select plugin directory", "选择插件目录")
  };
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) {
    return undefined;
  }
  return inspectPluginDirectory(result.filePaths[0]);
});
registerAction("openExternal", IPC_CHANNELS.appOpenExternal, async (url: string) => {
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only http and https URLs can be opened.");
  }
  await shell.openExternal(parsed.toString());
});
registerAction("openProfile", IPC_CHANNELS.appOpenProfile, async (request: ProfileOpenRequest) => {
  const saved = await loadAppConfig();
  const profile = findProfileForOpen(saved, request.profileId);
  const surface = resolveProfileOpenSurface(profile, request.surface);
  const config = profile.agent === CLAUDE_DESIGN_PLUGIN_ID
    ? withClaudeDesignRuntimePluginConfig(saved)
    : saved;
  if (profile.agent === CLAUDE_DESIGN_PLUGIN_ID) {
    const status = await gatewayService.ensureStarted(config);
    if (status.state !== "running") {
      throw new Error(status.lastError || "miwu gateway did not start.");
    }
    await deepLinkService.openPluginApp(CLAUDE_DESIGN_PLUGIN_ID);
    const design = config.plugins.find(plugin => plugin.id === CLAUDE_DESIGN_PLUGIN_ID);
    const app = design?.apps?.[0];
    const window = windowsManager.getWindow(`plugin-app:${CLAUDE_DESIGN_PLUGIN_ID}:${app?.id || app?.name || CLAUDE_DESIGN_PLUGIN_ID}`);
    if (!window) throw new Error("Claude Design window could not be opened.");
    designSession = { window, entry: {
      agent: profile.agent, profileId: profile.id, profileName: profile.name, surface,
      startedAt: new Date().toISOString(), state: "running"
    } };
    return {
      message: `Opened Claude Design with ${profile.name || profile.id}.`,
      profileId: profile.id,
      profileName: profile.name,
      surface
    } satisfies ProfileOpenResult;
  }
  return openProfileFromMiwu(config, request);
});
registerAction("applyClaudeAppGateway", IPC_CHANNELS.appApplyClaudeAppGateway, async (config?: AppConfig) => {
  const previousConfig = await loadAppConfig();
  const baseConfig = config ? await saveAppConfig(config) : previousConfig;
  applyNativeThemePreference(baseConfig.theme);
  const synced = await syncClaudeAppGatewayConfig(baseConfig);
  const savedConfig = synced.config;
  let runtimeStatus = gatewayService.getStatus();
  const restartRequired = synced.configChanged ||
    shouldRestartGatewayForRuntimeConfigChange(previousConfig, savedConfig) ||
    runtimeStatus.state !== "running";

  if (runtimeStatus.gatewayManagedExternally) {
    if (restartRequired) {
      runtimeStatus = await gatewayService.restart(savedConfig);
    } else {
      await gatewayService.updateConfig(savedConfig);
      runtimeStatus = gatewayService.getStatus();
    }
  } else if (restartRequired) {
    runtimeStatus = await gatewayService.start(savedConfig);
  } else {
    await gatewayService.updateConfig(savedConfig);
  }

  await builtInBrowserService.syncProxy(savedConfig);
  await trayController.refreshTrayFromConfig(savedConfig);
  if (config || synced.configChanged) {
    invalidateProviderAccountSnapshotCache();
  }

  const gatewayDetail = runtimeStatus.state === "running"
    ? "miwu gateway is running."
    : `miwu gateway did not start: ${runtimeStatus.lastError || "unknown error"}`;
  const apiKeyDetail = synced.result.apiKeyGenerated ? "Generated a Claude App API key." : "Reused an existing miwu API key.";
  return {
    ...synced.result,
    message: `${synced.result.message}\n${gatewayDetail}\n${apiKeyDetail}`
  };
});
registerAction("startBotGatewayQrLogin", IPC_CHANNELS.appBotGatewayQrLoginStart, async (request: BotGatewayQrLoginStartRequest) => {
  return (await import("@miwu/core/agents/bot-gateway/qr-login-service.js")).startBotGatewayQrLogin(request);
});
registerAction("waitBotGatewayQrLogin", IPC_CHANNELS.appBotGatewayQrLoginWait, async (request: BotGatewayQrLoginWaitRequest) => {
  return (await import("@miwu/core/agents/bot-gateway/qr-login-service.js")).waitBotGatewayQrLogin(request);
});
registerAction("cancelBotGatewayQrLogin", IPC_CHANNELS.appBotGatewayQrLoginCancel, async (request: BotGatewayQrLoginCancelRequest) => {
  return (await import("@miwu/core/agents/bot-gateway/qr-login-service.js")).cancelBotGatewayQrLogin(request);
});
registerAction("openBotGatewayQrWindow", IPC_CHANNELS.appBotGatewayQrWindowOpen, async (request: BotGatewayQrWindowOpenRequest) => {
  return (await import("./bot-gateway-qr-window-service.js")).openBotGatewayQrWindow(request);
});
registerAction("closeBotGatewayQrWindow", IPC_CHANNELS.appBotGatewayQrWindowClose, async (request: BotGatewayQrWindowCloseRequest) => {
  return (await import("./bot-gateway-qr-window-service.js")).closeBotGatewayQrWindow(request);
});
registerAction("scanBotHandoffWifiTargets", IPC_CHANNELS.appBotHandoffWifiTargetsScan, async () => {
  return (await import("@miwu/core/agents/bot-gateway/handoff-scan-service.js")).scanBotHandoffWifiTargets();
});
registerAction("scanBotHandoffBluetoothTargets", IPC_CHANNELS.appBotHandoffBluetoothTargetsScan, async () => {
  return (await import("@miwu/core/agents/bot-gateway/handoff-scan-service.js")).scanBotHandoffBluetoothTargets();
});
registerAction("applyProfile", IPC_CHANNELS.appApplyProfile, async (id?: string) => {
  const config = await loadAppConfig();
  return typeof id === "string" ? retryManagedProfile(config, id) : applyProfileConfig(config, { retryApproval: true });
});
registerAction("recoverGlobalProfile", IPC_CHANNELS.appRecoverGlobalProfile, (profileId: string) => recoverGlobalAgentProfile(profileId));
registerAction("checkProviderConnectivity", IPC_CHANNELS.appCheckProviderConnectivity, (request: GatewayProviderConnectivityCheckRequest) => {
  return checkGatewayProviderConnectivity(request);
});
registerAction("probeProvider", IPC_CHANNELS.appProbeProvider, (request: GatewayProviderProbeRequest) => {
  return probeGatewayProvider(request);
});
registerAction("probeProviderCandidates", IPC_CHANNELS.appProbeProviderCandidates, (request: GatewayProviderProbeCandidatesRequest) => {
  return probeGatewayProviderCandidates(request);
});
registerAction("resetCodexRateLimitCredit", IPC_CHANNELS.appResetCodexRateLimitCredit, (request: ProviderAccountResetRequest) => {
  return resetCodexRateLimitCredit(request);
});
registerAction("resetOverviewStatistics", IPC_CHANNELS.appResetOverviewStatistics, () => {
  return resetOverviewStatistics();
});
registerAction("testProviderAccountConnector", IPC_CHANNELS.appTestProviderAccountConnector, (request: ProviderAccountTestRequest) => {
  return testProviderAccountConnector(request);
});
registerAction("validateRouteScript", IPC_CHANNELS.appValidateRouteScript, (request: RouteScriptValidationRequest) => {
  return gatewayService.validateRouteScript(request);
});
registerAction("testRouteScript", IPC_CHANNELS.appTestRouteScript, async (request: RouteScriptTestRequest) => {
  return gatewayService.testRouteScript(await loadAppConfig(), request);
});
registerAction("updateCheck", IPC_CHANNELS.appUpdateCheck, () => appUpdateService.checkForUpdates());
registerAction("updateDownload", IPC_CHANNELS.appUpdateDownload, () => appUpdateService.downloadUpdate());
registerAction("updateInstall", IPC_CHANNELS.appUpdateInstall, () => appUpdateService.installUpdate());
registerAction("quitApp", IPC_CHANNELS.appQuit, () => {
  app.quit();
});
registerAction("saveConfig", IPC_CHANNELS.appSaveConfig, async (config: AppConfig, options?: AppSaveConfigOptions) => {
  const previousConfig = await loadAppConfig();
  const launchAtLoginChanged = Boolean(config.launchAtLogin) !== Boolean(previousConfig.launchAtLogin);
  const savedConfig = await saveAppConfig(config);
  applyAppThemePreference(savedConfig.theme);
  if (launchAtLoginChanged) {
    try {
      syncLaunchAtLogin(savedConfig);
    } catch (error) {
      await saveAppConfig({
        ...savedConfig,
        launchAtLogin: previousConfig.launchAtLogin
      });
      throw error;
    }
  }
  return applySavedConfig(previousConfig, savedConfig, options);
});

async function applySavedConfig(previousConfig: AppConfig, savedConfig: AppConfig, options?: AppSaveConfigOptions) {
  const syncedClaudeAppConfig = options?.applyProfile === false
    ? { config: savedConfig, configChanged: false } : await syncClaudeAppGatewayConfig(savedConfig);
  savedConfig = syncedClaudeAppConfig.config;
  let runtimeStatus = gatewayService.getStatus();
  const restartRequired = syncedClaudeAppConfig.configChanged ||
    shouldRestartGatewayForRuntimeConfigChange(previousConfig, savedConfig);
  const gatewayActive = runtimeStatus.state === "running" || runtimeStatus.state === "starting";
  if (runtimeStatus.gatewayManagedExternally) {
    if (restartRequired) {
      runtimeStatus = await gatewayService.restart(savedConfig);
    } else {
      await gatewayService.updateConfig(savedConfig);
      runtimeStatus = gatewayService.getStatus();
    }
  } else if (restartRequired && gatewayActive) {
    runtimeStatus = await gatewayService.restart(savedConfig);
  } else {
    await gatewayService.updateConfig(savedConfig);
  }
  if (options?.applyProfile !== false) {
    await applyProfileIfServiceRunning(savedConfig, runtimeStatus);
  }
  await builtInBrowserService.syncProxy(savedConfig);
  await trayController.refreshTrayFromConfig(savedConfig);
  invalidateProviderAccountSnapshotCache();
  syncProviderModelAutoRefresh(savedConfig);
  return savedConfig;
}
registerAction("setThemePreference", IPC_CHANNELS.appSetThemePreference, async (theme: unknown) => {
  const savedTheme = await saveAppThemePreference(theme);
  applyAppThemePreference(savedTheme);
  return savedTheme;
});
registerAction("saveApiKeys", IPC_CHANNELS.appSaveApiKeys, async (apiKeys: ApiKeyConfig[], expected?: ApiKeyConfig[]) => {
  const savedConfig = await saveApiKeysConfig(apiKeys, expected);
  const syncedClaudeAppConfig = await syncClaudeAppGatewayConfig(savedConfig);
  const nextConfig = syncedClaudeAppConfig.config;
  await gatewayService.updateConfig(nextConfig);
  logProfileApplyResult(await applyProfileConfig(nextConfig));
  invalidateProviderAccountSnapshotCache();
  return nextConfig;
});
registerAction("restartGateway", IPC_CHANNELS.appRestartGateway, async () => {
  const syncedClaudeAppConfig = await syncClaudeAppGatewayConfig(await loadAppConfig());
  const config = syncedClaudeAppConfig.config;
  const status = await gatewayService.restart(config);
  await applyProfileIfServiceRunning(config, status);
  await builtInBrowserService.syncProxy(config);
  return gatewayService.getStatus();
});
registerAction("startGateway", IPC_CHANNELS.appStartGateway, async () => {
  const syncedClaudeAppConfig = await syncClaudeAppGatewayConfig(await loadAppConfig());
  const config = syncedClaudeAppConfig.config;
  const status = await gatewayService.ensureStarted(config);
  await applyProfileIfServiceRunning(config, status);
  await builtInBrowserService.syncProxy(config);
  return gatewayService.getStatus();
});
registerAction("stopGateway", IPC_CHANNELS.appStopGateway, async () => {
  const status = await gatewayService.stop();
  await builtInBrowserService.clearProxy();
  return status;
});
registerAction("stopProfile", IPC_CHANNELS.appStopProfile, async (request: ProfileOpenRequest) => {
  if (request.surface === "app" && designSession?.entry.profileId === request.profileId) {
    const { window, entry } = designSession;
    if (!window.isDestroyed()) window.close();
    const stopped = window.isDestroyed();
    return {
      profileId: entry.profileId, profileName: entry.profileName, surface: request.surface, stopped,
      message: stopped ? `Stopped ${entry.profileName}.` : `Stop requested for ${entry.profileName}. It may take a moment to close.`
    };
  }
  return stopProfileFromMiwu(await loadAppConfig(), request);
});
registerAction("setTrayDetailOpen", IPC_CHANNELS.appSetTrayDetailOpen, (open: boolean, provider?: string) => {
  trayController.setDetailOpen(Boolean(open), provider);
});
registerAction("resizeTray", IPC_CHANNELS.appResizeTray, (height: number) => {
  trayController.resizePopover(height);
});
registerAction("getLiveTokenRate", IPC_CHANNELS.appGetLiveTokenRate, () => {
  return getLiveTokenRateSnapshot();
});
registerAction("showMainWindow", IPC_CHANNELS.appShowMainWindow, () => {
  trayController.hidePopover();
  windowsManager.showMainWindow();
});

async function applyProfileIfServiceRunning(config: AppConfig, status: GatewayStatus): Promise<void> {
  if (status.state !== "running") {
    return;
  }
  logProfileApplyResult(await applyProfileConfig(config));
}

function syncProviderModelAutoRefresh(config: AppConfig): void {
  syncProviderModelAutoRefreshService(config, {
    logger: console,
    onConfigChanged: async (nextConfig) => {
      await gatewayService.updateConfig(nextConfig);
      await applyProfileIfServiceRunning(nextConfig, gatewayService.getStatus());
      invalidateProviderAccountSnapshotCache();
      trayController.refreshUsageTitle();
    }
  });
}

function logProfileApplyResult(result: ProfileApplyResult): void {
  for (const client of result.clients) {
    if (client.ok) {
      continue;
    }
    console.warn(`[profile:${client.client}] ${client.message}`);
  }
}

async function exportAppData(window: BrowserWindow | null, destination?: string): Promise<AppDataExportResult> {
  const exportedAt = new Date().toISOString();
  const result = destination ? cliExportTarget(destination, ".json") : window
    ? await dialog.showSaveDialog(window, dataExportSaveDialogOptions(exportedAt))
    : await dialog.showSaveDialog(dataExportSaveDialogOptions(exportedAt));
  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  assertExportTargetIsNotInternalDataFile(result.filePath);
  const config = await loadAppConfig();
  const onboardingFinished = await loadOnboardingFinished();
  const payload = {
    app: {
      name: APP_NAME,
      platform: process.platform,
      version: app.getVersion()
    },
    appState: {
      onboardingFinished
    },
    config,
    exportedAt,
    files: readDataExportFiles(),
    kind: "miwu-data-export",
    version: 1
  };

  writeFileSync(result.filePath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: destination ? "wx" : "w" });
  return {
    canceled: false,
    exportedAt,
    file: result.filePath
  };
}

function cliExportTarget(filePath: string, extension: string) {
  if (!path.isAbsolute(filePath) || path.extname(filePath).toLowerCase() !== extension) {
    throw new Error("Supply an absolute path to a new " + extension + " file.");
  }
  return { canceled: false, filePath };
}

async function captureElementPng(window: BrowserWindow | null, request: AppCaptureElementPngRequest, destination?: string): Promise<AppCaptureElementPngResult> {
  if (!window) {
    throw new Error("Window is unavailable.");
  }

  const rect = sanitizeCaptureRect(request.rect);
  const result = destination ? cliExportTarget(destination, ".png") : await imageExportFile(window, request.fileName, request.exportId);
  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  const image = await window.webContents.capturePage(rect);
  const png = image.toPNG();
  writeFileSync(result.filePath, pngWithExportProcessing(png, request, rect.width), { mode: 0o600, flag: destination ? "wx" : "w" });
  return { canceled: false, file: result.filePath };
}

async function renderHtmlPng(window: BrowserWindow | null, request: AppRenderHtmlPngRequest, destination?: string): Promise<AppRenderHtmlPngResult> {
  const html = typeof request.html === "string" ? request.html : "";
  if (!html.trim()) {
    throw new Error("Export HTML is empty.");
  }

  const size = sanitizeRenderSize(request.size);
  const result = destination ? cliExportTarget(destination, ".png") : await imageExportFile(window, request.fileName, request.exportId);
  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  const renderWindow = new BrowserWindow({
    backgroundColor: "#00000000",
    frame: false,
    height: size.height,
    paintWhenInitiallyHidden: true,
    resizable: false,
    show: false,
    skipTaskbar: true,
    transparent: true,
    useContentSize: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true,
      sandbox: true
    },
    width: size.width
  });

  const tempDir = mkdtempSync(path.join(app.getPath("temp"), "miwu-export-"));
  const tempHtmlFile = path.join(tempDir, "export.html");
  writeFileSync(tempHtmlFile, html, { encoding: "utf8", mode: 0o600 });

  try {
    await renderWindow.loadFile(tempHtmlFile);
    await waitForExportWindowPaint(renderWindow);
    const image = await renderWindow.webContents.capturePage({
      height: size.height,
      width: size.width,
      x: 0,
      y: 0
    });
    const png = image.toPNG();
    writeFileSync(result.filePath, pngWithExportProcessing(png, request, size.width), { mode: 0o600, flag: destination ? "wx" : "w" });
    return { canceled: false, file: result.filePath };
  } finally {
    if (!renderWindow.isDestroyed()) {
      renderWindow.destroy();
    }
    rmSync(tempDir, { force: true, recursive: true });
  }
}

async function prepareImageExportTarget(window: BrowserWindow | null, request: AppImageExportTargetRequest): Promise<AppImageExportTargetResult> {
  const result = window
    ? await dialog.showSaveDialog(window, shareCardSaveDialogOptions(request.fileName))
    : await dialog.showSaveDialog(shareCardSaveDialogOptions(request.fileName));
  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  const exportId = randomUUID();
  imageExportTargets.set(exportId, result.filePath);
  return {
    canceled: false,
    exportId,
    file: result.filePath
  };
}

async function imageExportFile(window: BrowserWindow | null, fileName: string, exportId?: string): Promise<{ canceled: boolean; filePath?: string }> {
  const targetFile = exportId ? consumeImageExportTarget(exportId) : undefined;
  return targetFile
    ? { canceled: false, filePath: targetFile }
    : window
      ? await dialog.showSaveDialog(window, shareCardSaveDialogOptions(fileName))
      : await dialog.showSaveDialog(shareCardSaveDialogOptions(fileName));
}

function dataExportSaveDialogOptions(exportedAt: string): SaveDialogOptions {
  return {
    buttonLabel: tr("Export", "导出"),
    defaultPath: path.join(app.getPath("downloads"), `miwu-data-${fileSafeTimestamp(exportedAt)}.json`),
    filters: [
      { extensions: ["json"], name: tr("miwu data export", "miwu 数据备份") }
    ],
    title: tr("Export miwu data", "导出 miwu 数据")
  };
}

function shareCardSaveDialogOptions(fileName: string): SaveDialogOptions {
  return {
    buttonLabel: tr("Save image", "保存图片"),
    defaultPath: path.join(app.getPath("downloads"), safePngFileName(fileName)),
    filters: [
      { extensions: ["png"], name: tr("PNG image", "PNG 图片") }
    ],
    title: tr("Save image", "保存图片")
  };
}

function sanitizeCaptureRect(rect: AppCaptureElementPngRequest["rect"]): Rectangle {
  const x = finiteNumber(rect?.x, "capture x");
  const y = finiteNumber(rect?.y, "capture y");
  const width = finiteNumber(rect?.width, "capture width");
  const height = finiteNumber(rect?.height, "capture height");
  if (width <= 0 || height <= 0) {
    throw new Error("Capture area must not be empty.");
  }
  return {
    height: Math.ceil(height),
    width: Math.ceil(width),
    x: Math.max(0, Math.floor(x)),
    y: Math.max(0, Math.floor(y))
  };
}

function sanitizeRenderSize(size: AppRenderHtmlPngRequest["size"]): { height: number; width: number } {
  const width = finiteNumber(size?.width, "render width");
  const height = finiteNumber(size?.height, "render height");
  if (width <= 0 || height <= 0 || width > 4096 || height > 4096) {
    throw new Error("Render size is out of range.");
  }
  return {
    height: Math.ceil(height),
    width: Math.ceil(width)
  };
}

async function waitForExportWindowPaint(window: BrowserWindow): Promise<void> {
  await window.webContents.executeJavaScript(`
    new Promise((resolve) => {
      const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready.catch(() => undefined) : Promise.resolve();
      fontsReady.then(() => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
      });
    });
  `);
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function safePngFileName(value: string): string {
  const raw = typeof value === "string" ? value : "";
  const safe = path.basename(raw).replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").trim() || "miwu-share-card.png";
  return safe.toLowerCase().endsWith(".png") ? safe : `${safe}.png`;
}

function consumeImageExportTarget(exportId: string): string {
  const target = imageExportTargets.get(exportId);
  imageExportTargets.delete(exportId);
  if (!target) {
    throw new Error("Image export target is unavailable.");
  }
  return target;
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type PngExportProcessingRequest = {
  borderRadius?: number;
  output?: {
    height: number;
    width: number;
  };
};

type DecodedPngPixels = {
  bitDepth: number;
  colorType: 2 | 6;
  height: number;
  pixels: Uint8Array;
  width: number;
};

function pngWithExportProcessing(png: Buffer, request: PngExportProcessingRequest, cssWidth: number): Buffer {
  const radius = typeof request.borderRadius === "number" && Number.isFinite(request.borderRadius) ? Math.max(0, request.borderRadius) : 0;
  const outputWidth = sanitizePngOutputDimension(request.output?.width);
  const outputHeight = sanitizePngOutputDimension(request.output?.height);
  if (radius <= 0 && (!outputWidth || !outputHeight)) {
    return png;
  }

  try {
    const decoded = decodePngPixels(png);
    let width = decoded.width;
    let height = decoded.height;
    let rgba = pngPixelsToRgba(decoded);
    if (outputWidth && outputHeight && (outputWidth !== width || outputHeight !== height)) {
      rgba = resizeRgbaBilinear(rgba, width, height, outputWidth, outputHeight);
      width = outputWidth;
      height = outputHeight;
    }
    if (radius > 0 && cssWidth > 0) {
      const pixelRadius = Math.min(width / 2, height / 2, radius * width / cssWidth);
      applyRoundedAlphaMask(rgba, width, height, pixelRadius);
    }
    return encodeRgbaPng(width, height, rgba);
  } catch (error) {
    console.warn(`[export] Failed to process exported PNG: ${formatError(error)}`);
    const resized = resizePngWithNativeImage(png, outputWidth, outputHeight);
    if (resized) {
      return resized;
    }
    return png;
  }
}

function resizePngWithNativeImage(png: Buffer, width?: number, height?: number): Buffer | undefined {
  if (!width || !height) {
    return undefined;
  }
  try {
    const image = nativeImage.createFromBuffer(png);
    if (image.isEmpty()) {
      return undefined;
    }
    return image.resize({ height, width }).toPNG();
  } catch (error) {
    console.warn(`[export] Failed to resize exported PNG fallback: ${formatError(error)}`);
    return undefined;
  }
}

function sanitizePngOutputDimension(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  const rounded = Math.round(value);
  return rounded > 0 && rounded <= 4096 ? rounded : undefined;
}

function decodePngPixels(png: Buffer): DecodedPngPixels {
  if (png.length < 33 || !png.subarray(0, pngSignature.length).equals(pngSignature)) {
    throw new Error("Invalid PNG file.");
  }

  let offset = pngSignature.length;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlaceMethod = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset);
    offset += 4;
    const type = png.toString("ascii", offset, offset + 4);
    offset += 4;
    const data = png.subarray(offset, offset + length);
    offset += length + 4;

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlaceMethod = data[12];
    } else if (type === "IDAT") {
      idatChunks.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlaceMethod !== 0) {
    throw new Error("Unsupported PNG format.");
  }

  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const inflated = inflateSync(Buffer.concat(idatChunks));
  const pixels = new Uint8Array(width * height * channels);
  let sourceOffset = 0;
  let previousRow = new Uint8Array(stride);

  for (let y = 0; y < height; y += 1) {
    const filter = inflated[sourceOffset];
    sourceOffset += 1;
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x += 1) {
      const raw = inflated[sourceOffset + x];
      const left = x >= channels ? row[x - channels] : 0;
      const up = previousRow[x] ?? 0;
      const upLeft = x >= channels ? previousRow[x - channels] ?? 0 : 0;
      row[x] = unfilterPngByte(filter, raw, left, up, upLeft);
    }
    pixels.set(row, y * stride);
    previousRow = row;
    sourceOffset += stride;
  }

  return {
    bitDepth,
    colorType: colorType as 2 | 6,
    height,
    pixels,
    width
  };
}

function unfilterPngByte(filter: number, raw: number, left: number, up: number, upLeft: number): number {
  if (filter === 0) return raw;
  if (filter === 1) return (raw + left) & 0xff;
  if (filter === 2) return (raw + up) & 0xff;
  if (filter === 3) return (raw + Math.floor((left + up) / 2)) & 0xff;
  if (filter === 4) return (raw + pngPaethPredictor(left, up, upLeft)) & 0xff;
  throw new Error(`Unsupported PNG filter: ${filter}`);
}

function pngPaethPredictor(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const upLeftDistance = Math.abs(estimate - upLeft);
  if (leftDistance <= upDistance && leftDistance <= upLeftDistance) return left;
  if (upDistance <= upLeftDistance) return up;
  return upLeft;
}

function pngPixelsToRgba(decoded: DecodedPngPixels): Uint8Array {
  const rgba = new Uint8Array(decoded.width * decoded.height * 4);
  const sourceChannels = decoded.colorType === 6 ? 4 : 3;
  for (let source = 0, target = 0; source < decoded.pixels.length; source += sourceChannels, target += 4) {
    rgba[target] = decoded.pixels[source];
    rgba[target + 1] = decoded.pixels[source + 1];
    rgba[target + 2] = decoded.pixels[source + 2];
    rgba[target + 3] = sourceChannels === 4 ? decoded.pixels[source + 3] : 255;
  }
  return rgba;
}

function resizeRgbaBilinear(source: Uint8Array, sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number): Uint8Array {
  const target = new Uint8Array(targetWidth * targetHeight * 4);
  const xRatio = targetWidth > 1 ? (sourceWidth - 1) / (targetWidth - 1) : 0;
  const yRatio = targetHeight > 1 ? (sourceHeight - 1) / (targetHeight - 1) : 0;

  for (let y = 0; y < targetHeight; y += 1) {
    const sourceY = y * yRatio;
    const y0 = Math.floor(sourceY);
    const y1 = Math.min(sourceHeight - 1, y0 + 1);
    const yWeight = sourceY - y0;
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX = x * xRatio;
      const x0 = Math.floor(sourceX);
      const x1 = Math.min(sourceWidth - 1, x0 + 1);
      const xWeight = sourceX - x0;
      const targetOffset = (y * targetWidth + x) * 4;
      const topLeft = (y0 * sourceWidth + x0) * 4;
      const topRight = (y0 * sourceWidth + x1) * 4;
      const bottomLeft = (y1 * sourceWidth + x0) * 4;
      const bottomRight = (y1 * sourceWidth + x1) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const top = source[topLeft + channel] * (1 - xWeight) + source[topRight + channel] * xWeight;
        const bottom = source[bottomLeft + channel] * (1 - xWeight) + source[bottomRight + channel] * xWeight;
        target[targetOffset + channel] = Math.round(top * (1 - yWeight) + bottom * yWeight);
      }
    }
  }

  return target;
}

function applyRoundedAlphaMask(rgba: Uint8Array, width: number, height: number, radius: number): void {
  if (radius <= 0) {
    return;
  }

  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const innerHalfWidth = Math.max(0, halfWidth - radius);
  const innerHalfHeight = Math.max(0, halfHeight - radius);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const qx = Math.abs(x + 0.5 - halfWidth) - innerHalfWidth;
      const qy = Math.abs(y + 0.5 - halfHeight) - innerHalfHeight;
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = Math.min(Math.max(qx, qy), 0);
      const distance = outside + inside - radius;
      const coverage = Math.max(0, Math.min(1, 0.5 - distance));
      if (coverage >= 1) {
        continue;
      }
      const alphaOffset = (y * width + x) * 4 + 3;
      rgba[alphaOffset] = Math.round(rgba[alphaOffset] * coverage);
    }
  }
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4;
  const scanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const target = y * (stride + 1);
    scanlines[target] = 0;
    scanlines.set(rgba.subarray(y * stride, (y + 1) * stride), target + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    pngSignature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, "ascii");
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  typeBuffer.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 8 + data.length);
  return chunk;
}

let crc32Table: Uint32Array | undefined;

function crc32(buffer: Buffer): number {
  const table = crc32Table ?? createCrc32Table();
  crc32Table = table;
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createCrc32Table(): Uint32Array {
  const table = new Uint32Array(256);
  for (let index = 0; index < table.length; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
}

function readDataExportFiles(): Array<{ base64: string; name: string; path: string; sizeBytes: number }> {
  const files: Array<{ base64: string; name: string; path: string; sizeBytes: number }> = [];
  for (const file of dataExportCandidateFiles()) {
    try {
      if (!existsSync(file)) {
        continue;
      }
      const stat = statSync(file);
      if (!stat.isFile()) {
        continue;
      }
      files.push({
        base64: readFileSync(file).toString("base64"),
        name: path.basename(file),
        path: file,
        sizeBytes: stat.size
      });
    } catch (error) {
      console.warn(`[export] Failed to include ${file}: ${formatError(error)}`);
    }
  }
  return files;
}

function dataExportCandidateFiles(): string[] {
  return uniqueStrings([
    ...sqliteDataFiles(APP_CONFIG_DB_FILE),
    ...LEGACY_API_KEYS_DB_FILES.flatMap(sqliteDataFiles),
    ...sqliteDataFiles(REQUEST_LOGS_DB_FILE),
    ...sqliteDataFiles(USAGE_DB_FILE)
  ]);
}

function sqliteDataFiles(file: string): string[] {
  return [file, `${file}-wal`, `${file}-shm`];
}

function assertExportTargetIsNotInternalDataFile(file: string): void {
  const target = path.resolve(file);
  const reserved = new Set([
    LEGACY_ACTIVE_CONFIG_FILE,
    LEGACY_CONFIG_FILE,
    ...dataExportCandidateFiles()
  ].map((item) => path.resolve(item)));
  if (reserved.has(target)) {
    throw new Error("Choose a different export path. Internal miwu data files cannot be overwritten.");
  }
}

function fileSafeTimestamp(value: string): string {
  return value.replace(/[:.]/g, "-");
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    result.push(value);
  }
  return result;
}

function inspectPluginDirectory(directory: string): PluginDirectorySelection {
  const manifest = readFirstJson([
    path.join(directory, "plugin.json"),
    path.join(directory, "miwu-plugin.json"),
    path.join(directory, ".miwu-plugin", "plugin.json"),
    path.join(directory, ".codex-plugin", "plugin.json")
  ]);
  const packageJson = readFirstJson([path.join(directory, "package.json")]);
  const moduleValue =
    readString(manifest?.module) ||
    readString(manifest?.main) ||
    readString(manifest?.path) ||
    readString(readRecord(packageJson?.miwu)?.module) ||
    readString(readRecord(packageJson?.miwuPlugin)?.module) ||
    readString(packageJson?.main);
  const id =
    pluginIdValue(readString(manifest?.id) || readString(manifest?.key) || readString(packageJson?.name)) ||
    pluginIdValue(path.basename(directory)) ||
    "plugin";
  const name = readString(manifest?.name) || readString(packageJson?.displayName) || readString(packageJson?.name);
  const apps = readPluginApps(manifest, packageJson);
  const pages = manifestPages(manifest, packageJson);
  const permissions = readPluginPermissions(manifest, packageJson);
  const surfaces = readPluginSurfaces(manifest, packageJson);
  const dependencies = readPluginDependencies(directory, manifest, packageJson);
  if (manifest?.runtime !== undefined && manifest.runtime !== "application-v1") {
    throw new Error("Unsupported extension runtime.");
  }
  if (manifest?.runtime === "application-v1" && (!moduleValue || dependencies.length)) {
    throw new Error("Applications must ship as standalone bundles.");
  }
  return {
    ...(apps.length ? { apps } : {}),
    ...(pages ? { pages } : {}),
    ...localRelease(manifest, packageJson),
    dependencies,
    directory,
    id,
    ...(manifest?.runtime === "application-v1" ? { runtime: manifest.runtime } : {}),
    modulePath: resolvePluginDirectoryModule(directory, moduleValue, Boolean(manifest || packageJson)),
    ...(name ? { name } : {}),
    ...(permissions ? { permissions } : {}),
    ...(surfaces ? { surfaces } : {})
  };
}

function readPluginApps(
  manifest: Record<string, unknown> | undefined,
  packageJson: Record<string, unknown> | undefined
): GatewayPluginAppConfig[] {
  const values = [
    manifest?.apps,
    readRecord(manifest?.miwu)?.apps,
    readRecord(manifest?.miwuPlugin)?.apps,
    readRecord(packageJson?.miwu)?.apps,
    readRecord(packageJson?.miwuPlugin)?.apps
  ];
  const apps = values.flatMap(parsePluginApps);
  const byId = new Map<string, GatewayPluginAppConfig>();
  for (const app of apps) {
    const key = app.id || `${app.name}:${app.url}`;
    if (byId.has(key)) {
      continue;
    }
    byId.set(key, app);
  }
  return [...byId.values()];
}

function parsePluginApps(value: unknown): GatewayPluginAppConfig[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map(parsePluginAppItem).filter((item): item is GatewayPluginAppConfig => Boolean(item));
}

function parsePluginAppItem(value: unknown): GatewayPluginAppConfig | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const name = readString(record.name) || readString(record.title);
  const url = normalizePluginAppUrl(readString(record.url) || readString(record.href) || readString(record.target));
  if (!name || !url) {
    return undefined;
  }
  const id = pluginIdValue(readString(record.id) || name);
  const description = readString(record.description);
  const icon = readString(record.icon);
  return {
    ...(description ? { description } : {}),
    ...(icon ? { icon } : {}),
    ...(id ? { id } : {}),
    name,
    url
  };
}

function normalizePluginAppUrl(value: string | undefined): string {
  const trimmed = value?.trim() || "";
  if (!trimmed) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return new URL(trimmed).toString();
  }
  if (trimmed.startsWith("//")) {
    throw new Error("Plugin app URL cannot be protocol-relative.");
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new Error("Plugin app URL must be an http(s) URL or a miwu gateway path.");
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function readPluginPermissions(
  manifest: Record<string, unknown> | undefined,
  packageJson: Record<string, unknown> | undefined
): GatewayPluginPermission[] | undefined {
  const values = [
    manifest?.permissions,
    readRecord(manifest?.miwu)?.permissions,
    readRecord(manifest?.miwuPlugin)?.permissions,
    readRecord(packageJson?.miwu)?.permissions,
    readRecord(packageJson?.miwuPlugin)?.permissions
  ];
  const parsedValues = values.map(parsePluginPermissions).filter((value): value is GatewayPluginPermission[] => Boolean(value));
  return parsedValues.length > 0 ? uniquePluginPermissions(parsedValues.flat()) : undefined;
}

function parsePluginPermissions(value: unknown): GatewayPluginPermission[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  const permissions: GatewayPluginPermission[] = [];
  const seen = new Set<GatewayPluginPermission>();
  const add = (rawValue: unknown): void => {
    const permission = normalizePluginPermission(rawValue);
    if (!permission || seen.has(permission)) {
      return;
    }
    seen.add(permission);
    permissions.push(permission);
  };

  if (typeof value === "string") {
    add(value);
  } else if (Array.isArray(value)) {
    value.forEach(add);
  } else {
    const record = readRecord(value);
    if (!record) {
      return permissions;
    }
    for (const [key, enabled] of Object.entries(record)) {
      if (enabled === false) {
        continue;
      }
      if (isAllPluginPermissionsKey(key)) {
        GATEWAY_PLUGIN_PERMISSION_IDS.forEach(add);
      } else {
        add(key);
      }
    }
  }

  return permissions;
}

function readPluginSurfaces(
  manifest: Record<string, unknown> | undefined,
  packageJson: Record<string, unknown> | undefined
): PluginDirectorySelection["surfaces"] | undefined {
  const values = [
    manifest?.surfaces,
    manifest?.surface,
    readRecord(manifest?.miwu)?.surfaces,
    readRecord(manifest?.miwu)?.surface,
    readRecord(manifest?.miwuPlugin)?.surfaces,
    readRecord(manifest?.miwuPlugin)?.surface,
    readRecord(packageJson?.miwu)?.surfaces,
    readRecord(packageJson?.miwu)?.surface,
    readRecord(packageJson?.miwuPlugin)?.surfaces,
    readRecord(packageJson?.miwuPlugin)?.surface
  ];
  const parsedValues = values.map(parsePluginSurfaces).filter((value): value is PluginDirectorySelection["surfaces"] => Boolean(value));
  return parsedValues.length > 0 ? Object.assign({}, ...parsedValues) as PluginDirectorySelection["surfaces"] : undefined;
}

function parsePluginSurfaces(value: unknown): PluginDirectorySelection["surfaces"] | undefined {
  if (value === undefined) {
    return undefined;
  }

  const surfaces: PluginDirectorySelection["surfaces"] = {};
  const setSurface = (rawValue: unknown, enabled = true): boolean => {
    const surface = normalizePluginSurface(rawValue);
    if (!surface) {
      return false;
    }
    surfaces[surface] = enabled;
    return true;
  };

  if (typeof value === "string") {
    if (isAllPluginSurfacesKey(value)) {
      GATEWAY_PLUGIN_SURFACE_IDS.forEach((surface) => {
        surfaces[surface] = true;
      });
      return surfaces;
    }
    if (!setSurface(value)) {
      return undefined;
    }
    GATEWAY_PLUGIN_SURFACE_IDS.forEach((surface) => {
      surfaces[surface] ??= false;
    });
  } else if (Array.isArray(value)) {
    let matched = false;
    for (const item of value) {
      if (typeof item === "string" && isAllPluginSurfacesKey(item)) {
        GATEWAY_PLUGIN_SURFACE_IDS.forEach((surface) => {
          surfaces[surface] = true;
        });
        matched = true;
      } else {
        matched = setSurface(item) || matched;
      }
    }
    if (!matched) {
      return undefined;
    }
    GATEWAY_PLUGIN_SURFACE_IDS.forEach((surface) => {
      surfaces[surface] ??= false;
    });
  } else {
    const record = readRecord(value);
    if (!record) {
      return undefined;
    }
    for (const [key, enabled] of Object.entries(record)) {
      if (isAllPluginSurfacesKey(key)) {
        GATEWAY_PLUGIN_SURFACE_IDS.forEach((surface) => {
          surfaces[surface] = enabled !== false;
        });
      } else {
        setSurface(key, enabled !== false);
      }
    }
  }

  return Object.keys(surfaces).length > 0 ? surfaces : undefined;
}

function normalizePluginPermission(value: unknown): GatewayPluginPermission | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
  const mapped = pluginPermissionAlias(normalized);
  return gatewayPluginPermissionIdSet.has(mapped) ? mapped as GatewayPluginPermission : undefined;
}

function normalizePluginSurface(value: unknown): GatewayPluginSurface | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
  const mapped = pluginSurfaceAlias(normalized);
  return gatewayPluginSurfaceIdSet.has(mapped) ? mapped as GatewayPluginSurface : undefined;
}

function pluginSurfaceAlias(value: string): string {
  switch (value) {
    case "app":
    case "browser-app":
    case "browser-apps":
    case "ui":
      return "apps";
    case "gateway-route":
    case "route":
    case "routes":
    case "gateway-routes":
    case "http-backend":
    case "http-backends":
    case "backend":
    case "backends":
    case "core-gateway":
    case "core-gateway-config":
    case "fusion-profile":
    case "fusion-profiles":
    case "virtual-model":
    case "virtual-models":
    case "virtual-model-profile":
    case "virtual-model-profiles":
    case "request":
    case "requests":
      return "gateway";
    case "core-provider-plugin":
    case "provider-plugin":
    case "provider-plugins":
    case "provider-account":
    case "provider-account-connector":
    case "provider-account-connectors":
    case "providers":
      return "provider";
    default:
      return value;
  }
}

function pluginPermissionAlias(value: string): string {
  switch (value) {
    case "code":
    case "execute-code":
    case "trusted":
    case "trusted-code":
      return "trusted-code";
    case "app":
    case "browser-app":
    case "browser-apps":
      return "apps";
    case "gateway-route":
    case "route":
    case "routes":
      return "gateway-routes";
    case "gateway-request-transform":
    case "gateway-request-transforms":
    case "request-transform":
    case "request-transforms":
      return "gateway-request-transforms";
    case "backend":
    case "backends":
    case "http-backend":
      return "http-backends";
    case "provider-account":
    case "provider-account-connector":
      return "provider-account-connectors";
    case "core-gateway":
      return "core-gateway-config";
    case "provider-plugin":
    case "provider-plugins":
    case "core-provider-plugin":
      return "core-provider-plugins";
    case "fusion-profile":
    case "fusion-profiles":
    case "virtual-model":
    case "virtual-models":
    case "virtual-model-profile":
      return "virtual-model-profiles";
    case "sqlite":
    case "data-store":
    case "store":
      return "sqlite-store";
    case "launcher":
    case "mac-launcher":
      return "system-launcher";
    default:
      return value;
  }
}

function uniquePluginPermissions(values: GatewayPluginPermission[]): GatewayPluginPermission[] | undefined {
  const unique = [...new Set(values)];
  return unique;
}

function isAllPluginPermissionsKey(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "*" || normalized === "all";
}

function isAllPluginSurfacesKey(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "*" || normalized === "all";
}

function readPluginDependencies(
  directory: string,
  manifest: Record<string, unknown> | undefined,
  packageJson: Record<string, unknown> | undefined
): PluginDependency[] {
  const values = [
    manifest?.dependencies,
    manifest?.pluginDependencies,
    readRecord(manifest?.miwu)?.dependencies,
    readRecord(manifest?.miwuPlugin)?.dependencies,
    readRecord(packageJson?.miwu)?.dependencies,
    readRecord(packageJson?.miwuPlugin)?.dependencies
  ];
  const dependencies = values.flatMap((value) => parsePluginDependencies(value, directory));
  const byId = new Map<string, PluginDependency>();
  for (const dependency of dependencies) {
    if (!dependency.id || byId.has(dependency.id)) {
      continue;
    }
    byId.set(dependency.id, dependency);
  }
  return [...byId.values()];
}

function parsePluginDependencies(value: unknown, directory: string): PluginDependency[] {
  if (Array.isArray(value)) {
    return value.map((item) => parsePluginDependencyItem(item, directory)).filter((item): item is PluginDependency => Boolean(item));
  }

  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value as Record<string, unknown>)
      .map(([id, item]) => parsePluginDependencyEntry(id, item, directory))
      .filter((item): item is PluginDependency => Boolean(item));
  }

  return [];
}

function parsePluginDependencyEntry(idValue: string, value: unknown, directory: string): PluginDependency | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return parsePluginDependencyItem({ id: idValue, ...(value as Record<string, unknown>) }, directory);
  }

  const id = pluginIdValue(idValue);
  if (!id) {
    return undefined;
  }
  const specifier = readString(value);
  const modulePath = specifier && looksLikeDependencyModulePath(specifier) ? resolveDependencyModulePath(directory, specifier) : undefined;
  return {
    id,
    ...(modulePath ? { modulePath } : {})
  };
}

function parsePluginDependencyItem(value: unknown, directory: string): PluginDependency | undefined {
  if (typeof value === "string") {
    const id = pluginIdValue(value);
    return id ? { id } : undefined;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const id = pluginIdValue(readString(record.id) || readString(record.key) || readString(record.name));
  if (!id) {
    return undefined;
  }
  const moduleValue = readString(record.module) || readString(record.path) || readString(record.modulePath);
  const modulePath = moduleValue ? resolveDependencyModulePath(directory, moduleValue) : undefined;
  const name = readString(record.name);
  const permissions = parsePluginPermissions(record.permissions);
  return {
    id,
    ...(modulePath ? { modulePath } : {}),
    ...(name ? { name } : {}),
    ...(permissions ? { permissions } : {})
  };
}

function resolveDependencyModulePath(directory: string, value: string): string {
  if (value === "~" || value.startsWith("~/")) {
    return path.join(app.getPath("home"), value.slice(2));
  }
  return path.isAbsolute(value) ? value : path.join(directory, value);
}

function looksLikeDependencyModulePath(value: string): boolean {
  return value.startsWith(".") || value.startsWith("/") || value.startsWith("~");
}

function resolvePluginDirectoryModule(directory: string, moduleValue: string | undefined, hasManifest = false): string {
  if (moduleValue) {
    return path.isAbsolute(moduleValue) ? moduleValue : path.join(directory, moduleValue);
  }
  if (hasManifest) {
    return "";
  }

  for (const filename of ["index.cjs", "index.mjs", "index.js", "plugin.cjs", "plugin.mjs", "plugin.js"]) {
    const candidate = path.join(directory, filename);
    if (isFile(candidate)) {
      return candidate;
    }
  }

  return "";
}

function readFirstJson(files: string[]): Record<string, unknown> | undefined {
  for (const file of files) {
    if (!isFile(file)) {
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore invalid plugin metadata and fall back to directory inference.
    }
  }
  return undefined;
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function pluginIdValue(value: string | undefined): string {
  return value?.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "";
}

function isFile(file: string): boolean {
  try {
    return existsSync(file) && statSync(file).isFile();
  } catch {
    return false;
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
