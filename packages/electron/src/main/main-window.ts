import { app, BrowserWindow, nativeTheme, screen } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { APP_NAME, resolveRuntimeDataDir } from "@miwu/core/runtime/app-paths";
import { distribution } from "@miwu/core/runtime/distribution";

export type WindowBounds = { height: number; width: number; x?: number; y?: number };

const titleBarHeight = 46;
const macOSTrafficLightDiameter = 14;
const mainWindowTrafficLightPosition = {
  x: 16,
  y: Math.round((titleBarHeight - macOSTrafficLightDiameter) / 2)
};
const mainWindowDefaultHeight = 760;
const mainWindowDefaultWidth = 1180;
export const mainWindowMargin = 48;
export const mainWindowMinHeight = 560;
export const mainWindowMinWidth = 860;
const mainWindowBoundsFile = () => path.join(resolveRuntimeDataDir(), "main-window-bounds.json");

export const mainRendererUrl = pathToFileURL(path.join(__dirname, "../renderer/pages/home/index.html")).toString();

// Keep this factory independent of configuration, IPC and plugin services.
// Navigation starts the sandboxed renderer while the main bundle initializes.
export function createMainWindowShell(resume = false): BrowserWindow {
  const url = resume ? mainRendererUrl + "#resume" : mainRendererUrl;
  const bounds = getMainWindowInitialBounds();

  const options: Electron.BrowserWindowConstructorOptions = {
    ...bounds,
    acceptFirstMouse: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0e0e0e" : "#f2f2f5",
    minHeight: mainWindowMinHeight,
    minWidth: mainWindowMinWidth,
    show: false,
    title: APP_NAME,
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: mainWindowTrafficLightPosition
        }
      : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      devTools: distribution?.devTools ?? true,
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      webSecurity: true
    }
  };

  // Electron emits browser-window-created synchronously, before the constructor
  // finishes platform window setup. Let Chromium start navigating in that gap.
  let navigating: BrowserWindow | undefined;
  const startNavigation = (_event: Electron.Event, window: BrowserWindow) => {
    navigating = window;
    void window.loadURL(url);
  };
  app.once("browser-window-created", startNavigation);
  let window: BrowserWindow;
  try {
    window = new BrowserWindow(options);
  } finally {
    // Also handle a failed constructor or a runtime that emits the event later.
    app.off("browser-window-created", startNavigation);
  }
  if (navigating !== window) void window.loadURL(url);
  return window;
}

export function fitWindowSize(preferred: number, minimum: number, available: number): number {
  return Math.max(minimum, Math.min(preferred, available > 0 ? available : preferred));
}

function getMainWindowInitialBounds(): WindowBounds {
  const saved = loadPersistedMainWindowBounds();
  if (saved) {
    return saved;
  }

  const { workArea } = screen.getPrimaryDisplay();
  const width = fitWindowSize(mainWindowDefaultWidth, mainWindowMinWidth, workArea.width - mainWindowMargin);
  const height = fitWindowSize(mainWindowDefaultHeight, mainWindowMinHeight, workArea.height - mainWindowMargin);
  return {
    height,
    width,
    x: Math.round(workArea.x + Math.max(0, (workArea.width - width) / 2)),
    y: Math.round(workArea.y + Math.max(0, (workArea.height - height) / 2))
  };
}

function loadPersistedMainWindowBounds(): WindowBounds | undefined {
  try {
    const raw = JSON.parse(readFileSync(mainWindowBoundsFile(), "utf8")) as Partial<WindowBounds>;
    if (
      typeof raw.width !== "number"
      || typeof raw.height !== "number"
      || !Number.isFinite(raw.width)
      || !Number.isFinite(raw.height)
    ) {
      return undefined;
    }
    const display = typeof raw.x === "number" && typeof raw.y === "number" && Number.isFinite(raw.x) && Number.isFinite(raw.y)
      ? screen.getDisplayMatching({
        height: Math.max(mainWindowMinHeight, Math.round(raw.height)),
        width: Math.max(mainWindowMinWidth, Math.round(raw.width)),
        x: Math.round(raw.x),
        y: Math.round(raw.y)
      })
      : screen.getPrimaryDisplay();
    const { workArea } = display;
    const width = fitWindowSize(Math.round(raw.width), mainWindowMinWidth, workArea.width);
    const height = fitWindowSize(Math.round(raw.height), mainWindowMinHeight, workArea.height);
    const x = typeof raw.x === "number" && Number.isFinite(raw.x)
      ? clampNumber(Math.round(raw.x), workArea.x, Math.max(workArea.x, workArea.x + workArea.width - width))
      : Math.round(workArea.x + Math.max(0, (workArea.width - width) / 2));
    const y = typeof raw.y === "number" && Number.isFinite(raw.y)
      ? clampNumber(Math.round(raw.y), workArea.y, Math.max(workArea.y, workArea.y + workArea.height - height))
      : Math.round(workArea.y + Math.max(0, (workArea.height - height) / 2));
    return { height, width, x, y };
  } catch {
    return undefined;
  }
}

export function persistMainWindowBounds(window: BrowserWindow): void {
  if (window.isDestroyed() || window.isMinimized() || window.isMaximized() || window.isFullScreen()) {
    return;
  }
  try {
    const file = mainWindowBoundsFile();
    const bounds = window.getBounds();
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(bounds, null, 2)}\n`, "utf8");
  } catch {
    // Ignore persistence errors on read-only or unavailable data directories.
  }
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}
