import { app } from "electron";
import path from "node:path";
import { getAppInfoPaths } from "@miwu/core/agents/app-info-paths";
import { APP_CONFIG_DB_FILE, APP_NAME, CONFIGDIR, DATADIR, REQUEST_LOGS_DB_FILE, USAGE_DB_FILE } from "@miwu/core/config/constants";
import type { AppInfo } from "@miwu/core/contracts/app";
import { desktopCliCommandName } from "@miwu/core/runtime/distribution";
import { isLaunchAtLoginSupported } from "./launch-at-login";

export function getDesktopAppInfo(): AppInfo {
  const { antigravityAppPath, chatgptAppPath, opencodeAppPath, workbuddyAppPath } = getAppInfoPaths();
  return {
    ...(antigravityAppPath ? { antigravityAppPath } : {}),
    ...(chatgptAppPath ? { chatgptAppPath } : {}),
    cliPath: path.join(CONFIGDIR, "bin", desktopCliCommandName + (process.platform === "win32" ? ".cmd" : "")),
    configDbFile: APP_CONFIG_DB_FILE,
    configDir: CONFIGDIR,
    dataDir: DATADIR,
    desktop: true,
    launchAtLoginSupported: isLaunchAtLoginSupported(),
    name: APP_NAME,
    ...(opencodeAppPath ? { opencodeAppPath } : {}),
    platform: process.platform,
    requestLogsDbFile: REQUEST_LOGS_DB_FILE,
    usageDbFile: USAGE_DB_FILE,
    version: app.getVersion(),
    ...(workbuddyAppPath ? { workbuddyAppPath } : {})
  };
}
