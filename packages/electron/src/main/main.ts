import { app, dialog } from "electron";
import { mkdirSync } from "node:fs";
import { installSocketTypeOfServiceCompat } from "@miwu/core/platform/socket-compat";
import { markDesktopAppRuntime } from "@miwu/core/runtime/desktop-app";
import { APP_NAME, resolveRuntimeDataDir, setRuntimeAppPaths } from "@miwu/core/runtime/app-paths";
import { copyMissingDirectoryContents, sameFilesystemPath } from "@miwu/core/storage/migration";

installSocketTypeOfServiceCompat();
markDesktopAppRuntime();

const appDataPath = readConfiguredRuntimePath("MIWU_INTERNAL_APP_DATA_DIR") ?? app.getPath("appData");
const homePath = readConfiguredRuntimePath("MIWU_INTERNAL_HOME_DIR") ?? app.getPath("home");
setRuntimeAppPaths({
  appData: appDataPath,
  home: homePath,
  userData: readConfiguredRuntimePath("MIWU_INTERNAL_USER_DATA_DIR")
});
const userDataPath = configureRuntimeUserDataPath(app.getPath("userData"));
app.setName(APP_NAME);
setRuntimeAppPaths({
  appData: appDataPath,
  home: homePath,
  userData: userDataPath
});

let fatalStartupErrorReported = false;

process.once("uncaughtException", reportFatalStartupError);
process.once("unhandledRejection", reportFatalStartupError);

void import("./main-app.js")
  .then(() => {
    process.off("uncaughtException", reportFatalStartupError);
    process.off("unhandledRejection", reportFatalStartupError);
  })
  .catch((error) => {
    reportFatalStartupError(error);
  });

function reportFatalStartupError(error: unknown): void {
  if (fatalStartupErrorReported) {
    return;
  }
  fatalStartupErrorReported = true;

  const detail = formatErrorDetail(error);
  console.error(detail);

  try {
    const zh = Boolean(app.getLocale?.()?.toLowerCase().startsWith("zh"));
    dialog.showErrorBox(zh ? "miwu 启动失败" : "miwu failed to start", detail);
  } catch {
    // If the platform dialog is unavailable, the console output above still
    // preserves the actionable failure for command-line launches.
  }

  app.exit(1);
}

function readConfiguredRuntimePath(key: string): string | undefined {
  const value = process.env[key]?.trim();
  return value || undefined;
}

function configureRuntimeUserDataPath(currentUserDataPath: string): string {
  const sharedUserDataPath = resolveRuntimeDataDir();
  mkdirSync(sharedUserDataPath, { recursive: true });
  if (sameFilesystemPath(currentUserDataPath, sharedUserDataPath)) {
    return currentUserDataPath;
  }

  copyMissingDirectoryContents(currentUserDataPath, sharedUserDataPath, "Electron app data directory");
  app.setPath("userData", sharedUserDataPath);
  return app.getPath("userData");
}

function formatErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.stack || error.message;
  }
  return String(error);
}
