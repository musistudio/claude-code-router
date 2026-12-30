import { ipcMain } from "electron";
import { IPC_CHANNELS } from "@miwu/core/contracts/ipc-channels";

// Browser windows use a separate, sender-restricted bridge. Only expose the
// desktop request channels here, never main-to-renderer notifications.
const requests = [
  "appApplyClaudeAppGateway", "appApplyProfile", "appBotGatewayQrLoginCancel",
  "appBotGatewayQrLoginStart", "appBotGatewayQrLoginWait", "appBotGatewayQrWindowClose",
  "appBotGatewayQrWindowOpen", "appBotHandoffBluetoothTargetsScan", "appBotHandoffWifiTargetsScan",
  "appCaptureElementPng", "appCheckProviderConnectivity", "appCloseTray",
  "appCloud", "appConnectProviderOAuth", "appDetectProviderIcon",
  "appDetectProviderImportSources", "appExportData", "appFetchProviderManifest",
  "appGetAgentAnalysis", "appGetAgentTracePayload", "appGetChromeLoginImport",
  "appGetConfig", "appGetGatewayStatus", "appGetInfo",
  "appGetLiveTokenRate", "appGetLocalAgentProviderCandidates", "appGetOpenRouterProviderCatalog",
  "appGetPendingProviderDeepLinks", "appGetPluginCatalog", "appGetPluginMarketplace",
  "appGetPluginPages", "appGetProfileOpenCommand", "appGetProfileRuntimeStatus",
  "appGetProviderAccountSnapshots", "appGetProviderCatalogModels", "appGetProviderPresets",
  "appGetRequestLogBodyChunk", "appGetRequestLogDetail", "appGetRequestLogs",
  "appGetUpdateStatus", "appGetUsageStats", "appImportLocalAgentProvider",
  "appInvokePluginPageAction", "appListMcpServerTools", "appManageSchedulerAccounts",
  "appOpenBuiltInBrowser", "appOpenExternal", "appOpenPluginApp",
  "appOpenProfile", "appPollRequestLogs", "appPollRoutingLogs",
  "appPollUsageStats", "appPrepareImageExportTarget", "appPreparePluginModules",
  "appPreviewGlobalProfileFiles", "appPreviewProviderImport", "appProbeLocalAgentProvider",
  "appProbeProvider", "appProbeProviderCandidates", "appQueryCodexRemoteCli",
  "appQuit", "appRecipe", "appRecoverGlobalProfile",
  "appRenderHtmlPng", "appResetCodexRateLimitCredit", "appResetOverviewStatistics",
  "appResizeTray", "appResolveDiscoveredProvider", "appResolveProviderImport",
  "appRestartGateway", "appSaveApiKeys", "appSaveConfig",
  "appScanDiscoveredProviders", "appSelectPluginDirectory", "appSetThemePreference",
  "appSetTrayDetailOpen", "appShowMainWindow", "appStartChromeLoginImport",
  "appStartGateway", "appStopGateway", "appStopProfile",
  "appTestProviderAccountConnector", "appTestRouteScript", "appUpdateCheck",
  "appUpdateDownload", "appUpdateInstall", "appValidateRouteScript",
  "appearanceGet", "appearanceOpenTray", "appearanceSave",
] as const satisfies readonly (keyof typeof IPC_CHANNELS)[];
const events = ["appearanceSubscribe", "appearancePreview", "appCliViewState"] as const;

export type DesktopHandlers = {
  requests: Map<string, Parameters<Electron.IpcMain["handle"]>[1]>;
  events: Map<string, Parameters<Electron.IpcMain["on"]>[1]>;
};

type RequestChannel = (typeof IPC_CHANNELS)[typeof requests[number]];
type StartupReads = Partial<Record<RequestChannel, () => unknown>>;

// Queue service calls until activation and keep the original sender and frame.
export function registerDesktopIpc(ready: Promise<DesktopHandlers>, reads: StartupReads): void {
  // Drop the initial config promise on activation. Future reads need to see
  // edits made by the CLI or other clients.
  const clear = () => { reads = {}; };
  void ready.then(clear, clear);
  for (const key of requests) {
    const channel = IPC_CHANNELS[key];
    ipcMain.handle(channel, async (event, ...args) => {
      const read = reads[channel];
      if (read) return read();
      const handler = (await ready).requests.get(channel);
      if (!handler) throw new Error("Missing desktop handler: " + channel);
      return handler(event, ...args);
    });
  }
  for (const key of events) {
    const channel = IPC_CHANNELS[key];
    ipcMain.on(channel, (event, ...args) => {
      void ready.then(handlers => {
        if (!event.sender.isDestroyed()) return handlers.events.get(channel)?.(event, ...args);
      }).catch(error => console.error("Desktop event failed", channel, error));
    });
  }
}
