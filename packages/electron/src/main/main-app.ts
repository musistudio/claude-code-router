import { browserToolsEnabled } from "@miwu/core/runtime/features";
import { refreshModelCatalog } from "@miwu/core/models/catalog-file";
import { app, dialog, type BrowserWindow } from "electron";
import { APP_NAME, IPC_CHANNELS } from "@miwu/core/config/constants";
import { translateErrorMessage } from "@miwu/core/contracts/i18n";
import { desktopLanguage, tr } from "./locale";
import { AppConfigLoadError, loadAppConfig } from "@miwu/core/config/config";
import { restoreClaudeAppGatewayConfig, syncClaudeAppGatewayConfig } from "@miwu/core/agents/claude-app/gateway-service";
import { deepLinkService } from "./deep-link";
import { gatewayService } from "@miwu/core/gateway/service";
import { startAutoSwitch, stopAutoSwitch } from "@miwu/core/accounts/auto-switch";
export { desktopHandlers } from "./ipc";
import { startDesktopCliBridge } from "./ipc";
import { applyProfileConfig, restoreGlobalProfileConfigsOnExit } from "@miwu/core/profiles/service";
import { ensureMiwuCliLauncher, persistPreparedMiwuCliPath, prepareMiwuCliLauncherRuntime, syncRunningCodexAppServices, type MiwuCliLauncherPreparation } from "@miwu/core/profiles/launch-service";
import { syncLaunchAtLogin } from "./launch-at-login";
import trayController from "./tray-controller";
import { appUpdateService } from "./update-service";
import { browserAutomationMcpService } from "./browser-automation-mcp";
import { browserWebSearchMcpService } from "./electron-web-search-mcp";
import { loadAppearance } from "@miwu/core/theme/repository";
import windowsManager from "./windows";
import { closeRequestLogRuntime } from "@miwu/core/observability/request-log-store";
import { stopProviderModelAutoRefreshService, syncProviderModelAutoRefreshService } from "@miwu/core/providers/model-auto-refresh";
import type { AppConfig } from "@miwu/core/contracts/app";

let closeCliBridge: (() => void) | undefined;
let quitPrepared = false;
let stoppingForQuit = false;
let startServicesPromise: Promise<void> | undefined;
let stopForQuitPromise: Promise<void> | undefined;

export function startPrimaryInstance(mainWindow: BrowserWindow | undefined, urls: string[], instances: string[][], config: AppConfig): void {
  if (browserToolsEnabled) gatewayService.setBrowserAutomationMcpIntegration(browserAutomationMcpService);
  gatewayService.setBrowserWebSearchMcpIntegration(browserWebSearchMcpService);
  deepLinkService.register();

  app.on("second-instance", (_event, argv) => {
    windowsManager.showMainWindow();
    deepLinkService.handleArgv(argv);
  });

  void Promise.resolve().then(async () => {
    void refreshModelCatalog();
    deepLinkService.handleArgv(process.argv);
    for (const url of urls) deepLinkService.handleUrl(url);
    for (const argv of instances) {
      windowsManager.showMainWindow();
      deepLinkService.handleArgv(argv);
    }
    // Start the gateway while the renderer loads and plays its launch animation.
    void startConfiguredServices(config);

    let miwuLauncherPreparation: MiwuCliLauncherPreparation | undefined;
    try {
      miwuLauncherPreparation = prepareMiwuCliLauncherRuntime();
    } catch (error) {
      console.error(`Failed to prepare miwu CLI runtime: ${formatError(error)}`);
    }
    if (miwuLauncherPreparation?.persistentPathRequired) {
      setTimeout(() => {
        try {
          persistPreparedMiwuCliPath(miwuLauncherPreparation);
        } catch (error) {
          console.error(`Failed to persist miwu CLI PATH: ${formatError(error)}`);
        }
      }, 0);
    }
    try {
      ensureMiwuCliLauncher(config, { persistPath: false, preparation: miwuLauncherPreparation });
    } catch (error) {
      console.error(`Failed to install miwu CLI launcher during startup: ${formatError(error)}`);
    }
    try {
      closeCliBridge = await startDesktopCliBridge();
    } catch (error) {
      console.error("Failed to start the local CLI bridge:", formatError(error));
    }
    trayController.setAppearance(await loadAppearance());
    trayController.start(mainWindow);
    startAutoSwitch();
    appUpdateService.start();
    appUpdateService.setInstallPreparation(prepareForUpdateInstall);
    try {
      syncLaunchAtLogin(config);
    } catch (error) {
      console.error(`Failed to sync launch-at-login setting during startup: ${formatError(error)}`);
    }

    app.on("activate", () => {
      const mainWindow = windowsManager.getWindow("main");
      if (!trayController.consumeMainWindowActivationSuppression() && (!mainWindow || !mainWindow.isVisible())) {
        windowsManager.showMainWindow();
      }
    });
  }).catch((error) => {
    const detail = formatErrorDetail(error);
    console.error(`Failed to initialize ${app.name || "application"}: ${detail}`);
    try {
      if (error instanceof AppConfigLoadError) {
        dialog.showErrorBox(
          tr(`${APP_NAME} configuration could not be loaded`, `${APP_NAME} 配置读取失败`),
          translateErrorMessage(desktopLanguage(), error.message)
        );
      } else {
        dialog.showErrorBox(
          tr(`${APP_NAME} failed to start`, `${APP_NAME} 启动失败`),
          translateErrorMessage(desktopLanguage(), detail)
        );
      }
    } catch {
      // Keep the console log as the fallback diagnostic channel.
    }
    app.exit(1);
  });

  app.on("before-quit", (event) => {
    if (quitPrepared || appUpdateService.isInstallingUpdate()) {
      return;
    }
    event.preventDefault();
    prepareAndQuit();
  });

  app.on("will-quit", (event) => {
    if (quitPrepared || appUpdateService.isInstallingUpdate()) {
      return;
    }
    event.preventDefault();
    prepareAndQuit();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && process.platform !== "win32") {
      app.quit();
    }
  });

  process.once("SIGINT", () => handleTerminationSignal("SIGINT"));
  process.once("SIGTERM", () => handleTerminationSignal("SIGTERM"));
}

function prepareAndQuit(): void {
  if (stoppingForQuit) {
    return;
  }

  stoppingForQuit = true;
  void stopServicesForQuit().finally(() => {
    quitPrepared = true;
    app.quit();
  });
}

async function prepareForUpdateInstall(): Promise<void> {
  if (!stoppingForQuit) {
    stoppingForQuit = true;
  }
  await stopServicesForQuit();
  quitPrepared = true;
}

function handleTerminationSignal(signal: NodeJS.Signals): void {
  if (stoppingForQuit) {
    return;
  }

  stoppingForQuit = true;
  void stopServicesForQuit().finally(() => {
    quitPrepared = true;
    app.exit(signal === "SIGINT" ? 130 : 143);
  });
}

function stopServicesForQuit(): Promise<void> {
  if (!stopForQuitPromise) {
    stopAutoSwitch();
    closeCliBridge?.();
    stopProviderModelAutoRefreshService();
    stopForQuitPromise = gatewayService
      .stop()
      .then(() => undefined)
      .catch((error) => {
        console.error(`Failed to stop services before quit: ${formatError(error)}`);
      })
      .finally(async () => {
        await closeRequestLogRuntime().catch((error) => {
          console.error(`Failed to flush request logs before quit: ${formatError(error)}`);
        });
        try {
          const config = await loadAppConfig();
          for (const status of restoreGlobalProfileConfigsOnExit(config.profile.profiles)) {
            if (!status.ok) {
              console.error(`Failed to restore ${status.client} global profile config before quit: ${status.message}`);
            }
          }
        } catch (error) {
          console.error(`Failed to restore global profile configs before quit: ${formatError(error)}`);
        }
        try {
          restoreClaudeAppGatewayConfig();
        } catch (error) {
          console.error(`Failed to restore Claude App gateway config before quit: ${formatError(error)}`);
        }
        trayController.destroy();
      });
  }
  return stopForQuitPromise;
}

function startConfiguredServices(config: AppConfig): Promise<void> {
  if (!startServicesPromise) {
    startServicesPromise = syncClaudeAppGatewayConfig(config)
      .catch((error) => {
        console.error(`Failed to sync Claude App gateway config during startup: ${formatError(error)}`);
        return { config };
      })
      .then(async ({ config }) => {
        const status = await gatewayService.startConfiguredServices(config);
        windowsManager.getWindow("main")?.webContents.send(IPC_CHANNELS.appGatewayStartupFinished, status);
        if (status.state === "error") {
          console.error(`Failed to start gateway during startup: ${status.lastError}`);
        }
        if (status.state === "running") {
          const profileResult = await applyProfileConfig(config, { excludeAgents: ["zcode"] });
          for (const client of profileResult.clients) {
            if (!client.ok) {
              console.error(`Failed to apply ${client.client} profile during startup: ${client.message}`);
            }
          }
        }
        await syncRunningCodexAppServices(config);
        syncProviderModelAutoRefresh(config);
      })
      .catch((error) => {
        console.error(`Failed to start configured services during startup: ${formatError(error)}`);
      })
      .finally(() => {
        trayController.refreshUsageTitle();
        startServicesPromise = undefined;
      });
  }
  return startServicesPromise;
}

function syncProviderModelAutoRefresh(config: AppConfig): void {
  syncProviderModelAutoRefreshService(config, {
    logger: console,
    onConfigChanged: async (nextConfig) => {
      await gatewayService.updateConfig(nextConfig);
      if (gatewayService.getStatus().state === "running") {
        const profileResult = await applyProfileConfig(nextConfig);
        for (const client of profileResult.clients) {
          if (!client.ok) {
            console.error(`Failed to apply ${client.client} profile during provider model refresh: ${client.message}`);
          }
        }
      }
      trayController.refreshUsageTitle();
    }
  });
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatErrorDetail(error: unknown): string {
  return error instanceof Error ? error.stack || error.message : String(error);
}
