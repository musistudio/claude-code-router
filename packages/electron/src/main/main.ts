import { app, dialog, Menu } from "electron";
import { enableCompileCache } from "node:module";
import path from "node:path";
import { createMainWindowShell } from "./main-window";
import { mkdirSync } from "node:fs";
import { markDesktopAppRuntime } from "@miwu/core/runtime/desktop-app";
import { APP_NAME, resolveRuntimeDataDir, setRuntimeAppPaths } from "@miwu/core/runtime/app-paths";
import { sameFilesystemPath } from "@miwu/core/storage/migration";
import { migrateElectronUserData } from "./user-data-migration";

// The gateway installs its socket compatibility shim when its service loads.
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // macOS can deliver open-url before ready, while the service bundle is
  // deliberately absent. Hand off to the normal handlers synchronously.
  const urls: string[] = [];
  const instances: string[][] = [];
  const queueUrl = (event: Electron.Event, url: string) => {
    event.preventDefault();
    urls.push(url);
  };
  const queueInstance = (_event: Electron.Event, argv: string[]) => { instances.push(argv); };
  app.on("open-url", queueUrl);
  app.on("second-instance", queueInstance);

  // Favor smaller V8 heaps in child renderers. Preserve caller-supplied flags.
  if (process.env.NODE_ENV !== "development" && !app.commandLine.hasSwitch("js-flags")) {
    app.commandLine.appendSwitch("js-flags", "--optimize-for-size");
  }

  // The configured app menu replaces Electron's default before first show.
  // Avoid building both menus during macOS launch.
  if (process.platform === "darwin") Menu.setApplicationMenu(null);

  void app.whenReady().then(() => {
    const background = (process.platform === "darwin" || process.platform === "win32")
      && process.argv.includes("--miwu-background");
    const window = background ? undefined : createMainWindowShell();
    // An unavailable or read-only cache must never prevent startup. Node
    // invalidates stale entries by runtime version and source content.
    if (process.env.NODE_ENV !== "development") {
      try {
        enableCompileCache(path.join(userDataPath, "compile-cache"));
      } catch (error) {
        console.warn("Unable to enable the desktop compile cache", error);
      }
    }
    const runtime: typeof import("./startup.js") = require("./startup.mjs");
    return runtime.prepareDesktop(window, (services, config) => {
      app.off("open-url", queueUrl);
      app.off("second-instance", queueInstance);
      services.startPrimaryInstance(window, urls, instances, config);
      process.off("uncaughtException", reportFatalStartupError);
      process.off("unhandledRejection", reportFatalStartupError);
    });
  }).catch(reportFatalStartupError);
}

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

  migrateElectronUserData(currentUserDataPath, sharedUserDataPath);
  app.setPath("userData", sharedUserDataPath);
  return app.getPath("userData");
}

function formatErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.stack || error.message;
  }
  return String(error);
}
