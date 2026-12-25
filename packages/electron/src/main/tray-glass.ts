import type { BrowserWindow } from "electron";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export type TrayLiquidGlassStyle = "clear" | "regular";
export type TrayLiquidGlassTheme = "dark" | "light" | "system";

export type TrayLiquidGlassOptions = {
  cornerRadius?: number;
  style?: TrayLiquidGlassStyle;
  theme?: TrayLiquidGlassTheme;
  tintColor?: { a: number; b: number; g: number; r: number } | null;
};

type NativeTrayGlassModule = {
  applyGlass: (handle: Buffer, options?: TrayLiquidGlassOptions) => boolean;
  isSupported: () => boolean;
  syncLayout: (handle: Buffer) => void;
};

let resolvedAddon: NativeTrayGlassModule | null | undefined;

function loadNativeTrayGlassAddon(): NativeTrayGlassModule | null {
  if (resolvedAddon !== undefined) {
    return resolvedAddon;
  }
  if (process.platform !== "darwin") {
    resolvedAddon = null;
    return null;
  }

  const candidates = [
    path.join(__dirname, "tray-glass.node"),
    path.join(__dirname.replace(/\.asar([\\/])/, ".asar.unpacked$1"), "tray-glass.node")
  ];

  const runtimeRequire = createRequire(__filename);
  for (const candidate of candidates) {
    if (!existsSync(candidate)) {
      continue;
    }
    try {
      const loaded = runtimeRequire(candidate) as Partial<NativeTrayGlassModule>;
      if (
        typeof loaded?.isSupported === "function" &&
        typeof loaded?.applyGlass === "function" &&
        typeof loaded?.syncLayout === "function"
      ) {
        resolvedAddon = loaded as NativeTrayGlassModule;
        return resolvedAddon;
      }
    } catch (error) {
      console.warn(`[tray-glass] Failed to load native Liquid Glass addon at ${candidate}:`, error);
    }
  }

  resolvedAddon = null;
  return null;
}

export function isNativeLiquidGlassSupported(): boolean {
  const addon = loadNativeTrayGlassAddon();
  if (!addon) {
    return false;
  }
  try {
    return addon.isSupported();
  } catch {
    return false;
  }
}

export function applyTrayLiquidGlass(window: BrowserWindow, options?: TrayLiquidGlassOptions): boolean {
  if (window.isDestroyed()) {
    return false;
  }
  const addon = loadNativeTrayGlassAddon();
  if (!addon) {
    return false;
  }
  try {
    return addon.applyGlass(window.getNativeWindowHandle(), options);
  } catch (error) {
    console.warn("[tray-glass] Failed to apply Liquid Glass:", error);
    return false;
  }
}

export function syncTrayLiquidGlassLayout(window: BrowserWindow): void {
  if (window.isDestroyed()) {
    return;
  }
  const addon = loadNativeTrayGlassAddon();
  if (!addon) {
    return;
  }
  try {
    addon.syncLayout(window.getNativeWindowHandle());
  } catch {
    // Ignore layout sync errors during window teardown.
  }
}
