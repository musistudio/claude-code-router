import type { BrowserWindow } from "electron";
import { AppConfigLoadError, loadAppConfig } from "@miwu/core/config/config";
import type { AppConfig } from "@miwu/core/contracts/app";
import { translateErrorMessage } from "@miwu/core/contracts/i18n";
import { desktopLanguage, tr } from "./locale";
import { getProviderPresets } from "@miwu/core/providers/presets/index";
import { loadAppearance } from "@miwu/core/theme/repository";
import { getDesktopAppInfo } from "./app-info";
import { APP_NAME, IPC_CHANNELS } from "@miwu/core/config/constants";
import { registerDesktopIpc } from "./ipc-router";
import { setupApplicationMenu } from "./app-menu";
import { installDesktopModelCatalog } from "./model-catalog";
import { applyNativeThemePreference } from "./native-theme";
import windowsManager from "./windows";

export function prepareDesktop(
  shell: BrowserWindow | undefined,
  activate: (services: typeof import("./main-app.js"), config: AppConfig) => void
) {
  // did-finish-load can precede React's first IPC reads. Compiling the
  // service graph there would still block the config reply on a cold cache.
  const firstRead = Promise.withResolvers<void>();
  installDesktopModelCatalog();
  const configReady = loadAppConfig().catch(error => {
    if (error instanceof AppConfigLoadError) {
      throw new Error(tr(`${APP_NAME} configuration could not be loaded`, `${APP_NAME} 配置读取失败`) +
        "\n" + translateErrorMessage(desktopLanguage(), error.message));
    }
    throw error;
  }).then(config => {
    applyNativeThemePreference(config.theme);
    setupApplicationMenu();
    return config;
  });
  const shown = new Promise<void>(resolve => {
    if (shell) windowsManager.createMainWindow(shell, configReady, resolve);
    else resolve();
  });
  const servicesReady = shown.then(async () => {
    // A page that fails to mount must not stall the CLI or auto-start forever.
    if (!shell) return import("./main-app.js");
    const fallback = setTimeout(firstRead.resolve, 500);
    await firstRead.promise;
    clearTimeout(fallback);
    return import("./main-app.js");
  });
  const ready = Promise.all([servicesReady, configReady]).then(([services, config]) => {
    activate(services, config);
    return services.desktopHandlers;
  });
  registerDesktopIpc(ready, {
    [IPC_CHANNELS.appGetInfo]: getDesktopAppInfo,
    [IPC_CHANNELS.appGetConfig]: async () => {
      const config = await configReady;
      // Dispatch the reply before importing services on the next loop turn.
      setImmediate(firstRead.resolve);
      return config;
    },
    [IPC_CHANNELS.appearanceGet]: loadAppearance,
    [IPC_CHANNELS.appGetProviderPresets]: getProviderPresets
  });
  return ready;
}
