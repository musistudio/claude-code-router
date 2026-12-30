import { startDesktopLaunch } from "./pages/home/components/desktop-launch";

type MiwuApi = NonNullable<Window["miwu"]>;

const rpcEndpoint = "/api/miwu/rpc";
const webAuthHeader = "x-miwu-web-auth";
const webAuthQueryParam = "miwu_web_token";
const webAuthStorageKey = "miwu.webAuthToken";
const webAuthToken = readWebAuthToken();

type RpcResponse =
  | { ok: true; value: unknown }
  | { error: { message: string; stack?: string }; ok: false };

async function rpc(method: string, args: unknown[] = []): Promise<unknown> {
  const response = await fetch(rpcEndpoint, {
    body: JSON.stringify({ args: trimTrailingUndefined(args), method }),
    headers: {
      "content-type": "application/json",
      ...(webAuthToken ? { [webAuthHeader]: webAuthToken } : {})
    },
    method: "POST"
  });
  let payload: RpcResponse | undefined;
  try {
    payload = await response.json() as RpcResponse;
  } catch {
    payload = undefined;
  }
  if (!response.ok || !payload?.ok) {
    const message = payload && !payload.ok
      ? payload.error.message
      : response.status === 404
        ? "miwu management service is unavailable. Make sure the miwu app or miwu ui command is running, then retry."
        : `miwu web API failed with HTTP ${response.status}`;
    throw new Error(message);
  }
  return payload.value;
}

function trimTrailingUndefined(args: unknown[]): unknown[] {
  let end = args.length;
  while (end > 0 && args[end - 1] === undefined) {
    end -= 1;
  }
  return end === args.length ? args : args.slice(0, end);
}

function readWebAuthToken(): string {
  const tokenFromUrl = readWebAuthTokenFromUrl();
  if (tokenFromUrl) {
    writeStoredWebAuthToken(tokenFromUrl);
    return tokenFromUrl;
  }
  return readStoredWebAuthToken();
}

function readWebAuthTokenFromUrl(): string {
  try {
    const url = new URL(window.location.href);
    const token = url.searchParams.get(webAuthQueryParam)?.trim() ?? "";
    if (!token) {
      return "";
    }
    url.searchParams.delete(webAuthQueryParam);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    return token;
  } catch {
    return "";
  }
}

function readStoredWebAuthToken(): string {
  try {
    return window.sessionStorage.getItem(webAuthStorageKey)?.trim() ?? "";
  } catch {
    return "";
  }
}

function writeStoredWebAuthToken(token: string): void {
  try {
    window.sessionStorage.setItem(webAuthStorageKey, token);
  } catch {
    // The in-memory token still works for the current page load if storage is unavailable.
  }
}

function noopSubscription(): () => void {
  return () => undefined;
}

async function selectPluginDirectory(): Promise<unknown> {
  const directory = window.prompt("Plugin directory path");
  if (!directory?.trim()) {
    return undefined;
  }
  return rpc("selectPluginDirectory", [directory.trim()]);
}

function normalizeExternalHttpUrl(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http and https URLs can be opened.");
  }
  return url.toString();
}

const webClientBridge: MiwuApi = {
  applyClaudeAppGateway: (config) => rpc("applyClaudeAppGateway", [config]) as ReturnType<MiwuApi["applyClaudeAppGateway"]>,
  applyProfile: (id) => rpc("applyProfile", id ? [id] : []) as ReturnType<MiwuApi["applyProfile"]>,
  recoverGlobalProfile: (profileId) => rpc("recoverGlobalProfile", [profileId]) as ReturnType<MiwuApi["recoverGlobalProfile"]>,
  cancelBotGatewayQrLogin: (request) => rpc("cancelBotGatewayQrLogin", [request]) as ReturnType<MiwuApi["cancelBotGatewayQrLogin"]>,
  checkProviderConnectivity: (request) => rpc("checkProviderConnectivity", [request]) as ReturnType<MiwuApi["checkProviderConnectivity"]>,
  closeBotGatewayQrWindow: (request) => rpc("closeBotGatewayQrWindow", [request]) as ReturnType<MiwuApi["closeBotGatewayQrWindow"]>,
  closeTray: () => Promise.resolve(),
  detectProviderIcon: (request) => rpc("detectProviderIcon", [request]) as ReturnType<MiwuApi["detectProviderIcon"]>,
  exportData: () => rpc("exportData") as ReturnType<MiwuApi["exportData"]>,
  fetchProviderManifest: (request) => rpc("fetchProviderManifest", [request]) as ReturnType<MiwuApi["fetchProviderManifest"]>,
  getAgentAnalysis: (filter) => rpc("getAgentAnalysis", [filter]) as ReturnType<MiwuApi["getAgentAnalysis"]>,
  getAgentTracePayload: (request) => rpc("getAgentTracePayload", [request]) as ReturnType<MiwuApi["getAgentTracePayload"]>,
  getAppInfo: () => rpc("getAppInfo") as ReturnType<MiwuApi["getAppInfo"]>,
  getConfig: () => rpc("getConfig") as ReturnType<MiwuApi["getConfig"]>,
  getGatewayStatus: () => rpc("getGatewayStatus") as ReturnType<MiwuApi["getGatewayStatus"]>,
  getLocalAgentProviderCandidates: () => rpc("getLocalAgentProviderCandidates") as ReturnType<MiwuApi["getLocalAgentProviderCandidates"]>,
  scanDiscoveredProviders: source => rpc("scanDiscoveredProviders", [source]) as ReturnType<NonNullable<MiwuApi["scanDiscoveredProviders"]>>,
  connectProviderOAuth: (request) => rpc("connectProviderOAuth", [request]) as ReturnType<NonNullable<MiwuApi["connectProviderOAuth"]>>,
  getPendingProviderDeepLinks: () => Promise.resolve([]),
  recipe: (request) => rpc("recipe", [request]),
  getPluginMarketplace: () => rpc("getPluginMarketplace") as ReturnType<MiwuApi["getPluginMarketplace"]>,
  invokePluginPageAction: request => rpc("invokePluginPageAction", [request]) as ReturnType<MiwuApi["invokePluginPageAction"]>,
  getPluginPages: () => rpc("getPluginPages") as ReturnType<MiwuApi["getPluginPages"]>,
  getPluginCatalog: refresh => rpc("getPluginCatalog", [refresh]) as ReturnType<MiwuApi["getPluginCatalog"]>,
  preparePluginModules: request => rpc("preparePluginModules", [request]) as Promise<boolean>,
  getProfileOpenCommand: (request) => rpc("getProfileOpenCommand", [request]) as ReturnType<MiwuApi["getProfileOpenCommand"]>,
  previewGlobalProfileFiles: request => rpc("previewGlobalProfileFiles", [request]) as Promise<string[]>,
  getProfileRuntimeStatus: () => rpc("getProfileRuntimeStatus") as ReturnType<MiwuApi["getProfileRuntimeStatus"]>,
  queryCodexRemoteCli: (request) => rpc("queryCodexRemoteCli", [request]) as ReturnType<MiwuApi["queryCodexRemoteCli"]>,
  getProviderAccountSnapshots: (provider, options) => rpc("getProviderAccountSnapshots", [provider, options]) as ReturnType<MiwuApi["getProviderAccountSnapshots"]>,
  getProviderCatalogModels: (request) => rpc("getProviderCatalogModels", [request]) as ReturnType<MiwuApi["getProviderCatalogModels"]>,
  getOpenRouterProviderCatalog: (request) => rpc("getOpenRouterProviderCatalog", [request]) as ReturnType<MiwuApi["getOpenRouterProviderCatalog"]>,
  getProviderPresets: () => rpc("getProviderPresets") as ReturnType<MiwuApi["getProviderPresets"]>,
  getRequestLogDetail: (request) => rpc("getRequestLogDetail", [request]) as ReturnType<MiwuApi["getRequestLogDetail"]>,
  getRequestLogBodyChunk: (request) => rpc("getRequestLogBodyChunk", [request]) as ReturnType<MiwuApi["getRequestLogBodyChunk"]>,
  getRequestLogs: (filter) => rpc("getRequestLogs", [filter]) as ReturnType<MiwuApi["getRequestLogs"]>,
  getUpdateStatus: () => rpc("getUpdateStatus") as ReturnType<MiwuApi["getUpdateStatus"]>,
  getUsageStats: (range, filter) => rpc("getUsageStats", [range, filter]) as ReturnType<MiwuApi["getUsageStats"]>,
  manageSchedulerAccounts: request => rpc("manageSchedulerAccounts", [request]) as ReturnType<MiwuApi["manageSchedulerAccounts"]>,
  importLocalAgentProvider: (request) => rpc("importLocalAgentProvider", [request]) as ReturnType<MiwuApi["importLocalAgentProvider"]>,
  listMcpServerTools: (server) => rpc("listMcpServerTools", [server]) as ReturnType<MiwuApi["listMcpServerTools"]>,
  onBeforeQuit: noopSubscription,
  onOpenSettingsRequest: noopSubscription,
  onOpenUpdateRequest: noopSubscription,
  onProviderDeepLink: noopSubscription,
  onUpdateStatusChanged: noopSubscription,
  openBotGatewayQrWindow: (request) => rpc("openBotGatewayQrWindow", [request]) as ReturnType<MiwuApi["openBotGatewayQrWindow"]>,
  openBuiltInBrowser: (url) => rpc("openBuiltInBrowser", [url]) as ReturnType<MiwuApi["openBuiltInBrowser"]>,
  openExternal: async (url) => {
    window.open(normalizeExternalHttpUrl(url), "_blank", "noopener,noreferrer");
  },
  openProfile: (request) => rpc("openProfile", [request]) as ReturnType<MiwuApi["openProfile"]>,
  probeLocalAgentProvider: (request) => rpc("probeLocalAgentProvider", [request]) as ReturnType<NonNullable<MiwuApi["probeLocalAgentProvider"]>>,
  probeProvider: (request) => rpc("probeProvider", [request]) as ReturnType<MiwuApi["probeProvider"]>,
  probeProviderCandidates: (request) => rpc("probeProviderCandidates", [request]) as ReturnType<MiwuApi["probeProviderCandidates"]>,
  quitApp: () => rpc("quitApp") as ReturnType<MiwuApi["quitApp"]>,
  restartGateway: () => rpc("restartGateway") as ReturnType<MiwuApi["restartGateway"]>,
  resetCodexRateLimitCredit: (request) => rpc("resetCodexRateLimitCredit", [request]) as ReturnType<MiwuApi["resetCodexRateLimitCredit"]>,
  resetOverviewStatistics: () => rpc("resetOverviewStatistics") as ReturnType<MiwuApi["resetOverviewStatistics"]>,
  getAppearance: () => rpc("getAppearance") as Promise<import("@miwu/core/theme/contracts").Appearance>,
  saveAppearance: (value, preference) => rpc("saveAppearance", [value, preference]) as Promise<import("@miwu/core/theme/contracts").Appearance>,
  setThemePreference: value => rpc("setThemePreference", [value]) as Promise<typeof value>,
  saveApiKeys: (apiKeys) => rpc("saveApiKeys", [apiKeys]) as ReturnType<MiwuApi["saveApiKeys"]>,
  saveConfig: (config, options) => rpc("saveConfig", [config, options]) as ReturnType<MiwuApi["saveConfig"]>,
  scanBotHandoffBluetoothTargets: () => rpc("scanBotHandoffBluetoothTargets") as ReturnType<MiwuApi["scanBotHandoffBluetoothTargets"]>,
  scanBotHandoffWifiTargets: () => rpc("scanBotHandoffWifiTargets") as ReturnType<MiwuApi["scanBotHandoffWifiTargets"]>,
  selectPluginDirectory: () => selectPluginDirectory() as ReturnType<MiwuApi["selectPluginDirectory"]>,
  setTrayDetailOpen: () => Promise.resolve(),
  showMainWindow: () => Promise.resolve(),
  startBotGatewayQrLogin: (request) => rpc("startBotGatewayQrLogin", [request]) as ReturnType<MiwuApi["startBotGatewayQrLogin"]>,
  startGateway: () => rpc("startGateway") as ReturnType<MiwuApi["startGateway"]>,
  stopGateway: () => rpc("stopGateway") as ReturnType<MiwuApi["stopGateway"]>,
  stopProfile: (request) => rpc("stopProfile", [request]) as ReturnType<MiwuApi["stopProfile"]>,
  testProviderAccountConnector: (request) => rpc("testProviderAccountConnector", [request]) as ReturnType<MiwuApi["testProviderAccountConnector"]>,
  testRouteScript: (request) => rpc("testRouteScript", [request]) as ReturnType<MiwuApi["testRouteScript"]>,
  updateCheck: () => rpc("updateCheck") as ReturnType<MiwuApi["updateCheck"]>,
  updateDownload: () => rpc("updateDownload") as ReturnType<MiwuApi["updateDownload"]>,
  updateInstall: () => rpc("updateInstall") as ReturnType<MiwuApi["updateInstall"]>,
  validateRouteScript: (request) => rpc("validateRouteScript", [request]) as ReturnType<MiwuApi["validateRouteScript"]>,
  waitBotGatewayQrLogin: (request) => rpc("waitBotGatewayQrLogin", [request]) as ReturnType<MiwuApi["waitBotGatewayQrLogin"]>
};

if (!window.miwu) {
  window.miwu = webClientBridge;
}

startDesktopLaunch();
