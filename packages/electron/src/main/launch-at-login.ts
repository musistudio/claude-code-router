import { app } from "electron";
import type { AppConfig } from "@miwu/core/contracts/app";

export function isLaunchAtLoginSupported(platform = process.platform): boolean {
  return platform === "darwin" || platform === "win32";
}

export function syncLaunchAtLogin(config: Pick<AppConfig, "launchAtLogin">): void {
  if (!isLaunchAtLoginSupported()) {
    return;
  }
  const openAtLogin = Boolean(config.launchAtLogin);
  const current = app.getLoginItemSettings();
  if (current.openAtLogin === openAtLogin) {
    return;
  }
  app.setLoginItemSettings(loginItemSettings(openAtLogin));
}

function loginItemSettings(openAtLogin: boolean): Electron.Settings {
  const settings: Electron.Settings = {
    openAtLogin
  };

  if (process.platform === "darwin") {
    settings.openAsHidden = false;
    return settings;
  }

  settings.path = process.execPath;
  settings.args = process.defaultApp ? [app.getAppPath()] : [];
  return settings;
}
