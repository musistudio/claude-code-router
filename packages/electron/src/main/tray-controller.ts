import { BrowserWindow, Menu, Tray, app, nativeImage, nativeTheme, screen, type BrowserWindowConstructorOptions } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { loadAppConfig } from "@ccr/core/config/config";
import { APP_NAME, IPC_CHANNELS } from "@ccr/core/config/constants";
import { getProviderAccountSnapshots } from "@ccr/core/providers/account-service";
import { getTodayUsageTotals, onUsageRecorded } from "@ccr/core/usage/store";
import { getLiveTokenRateSnapshot, onLiveTokenRateChanged } from "@ccr/core/observability/stream-experience";
import { applyTrayLiquidGlass, isNativeLiquidGlassSupported, syncTrayLiquidGlassLayout } from "./tray-glass";
import windowsManager, { trackWindowVisibility } from "./windows";
import type { AppConfig, ProviderAccountMeter, TrayBalanceProgressConfig, TrayIconPreference } from "@ccr/core/contracts/app";

const popoverMenuWidth = 368;
const popoverInitialHeight = 440;
const popoverMinHeight = 180;
const popoverMaxHeight = 680;
const popoverMargin = 8;
const trayActivationSuppressMs = 750;
const trayMenuBarIconSize = 20;
const trayWindowDarkBackgroundColor = "#161618";
const trayWindowLightBackgroundColor = "#f5f5f7";
const trayTokenFallbackTitle = "0 tokens";
const trayTokenRateFallbackTitle = "0 tok/s";
const trayIconFallbackPath = path.join(__dirname, "../assets/tray.png");
const trayMascotIconIds = ["violet", "orange", "cyan"] as const;

type TrayMascotIconId = (typeof trayMascotIconIds)[number];

const trayMascotIconPaths: Record<TrayMascotIconId, string> = {
  cyan: path.join(__dirname, "../assets/tray-cyan.png"),
  orange: path.join(__dirname, "../assets/tray-orange.png"),
  violet: path.join(__dirname, "../assets/tray-violet.png")
};

class TrayController {
  private ignorePopoverBlurUntil = 0;
  private popover?: BrowserWindow;
  private popoverPreferredHeight = popoverInitialHeight;
  private popoverReady = false;
  private pendingPopoverShow = false;
  private randomTrayIconDateKey?: string;
  private resolvedRandomTrayIcon?: TrayMascotIconId;
  private refreshTimer?: NodeJS.Timeout;
  private usageTimer?: NodeJS.Timeout;
  private titlePending = false;
  private titleDirty = false;
  private trayTooltip?: string;
  private liveRateRefreshTimer?: NodeJS.Timeout;
  private suppressMainWindowActivationUntil = 0;
  private tray?: Tray;
  private trayBalanceProgress?: TrayBalanceProgressConfig;
  private trayIconPreference: TrayIconPreference = "random";
  private trayShowTokenRate = false;
  private trayTitle = trayTokenFallbackTitle;
  private unsubscribeLiveRateUpdates?: () => void;
  private unsubscribeUsageUpdates?: () => void;

  start(): void {
    if (!supportsTrayPlatform() || this.tray) {
      return;
    }

    const icon = createTrayIcon(this.resolveTrayIconId("random"));
    this.tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    this.applyTrayTitle(trayTokenFallbackTitle);
    this.tray.on("click", () => {
      this.suppressMainWindowActivation();
      this.togglePopover();
    });
    this.tray.on("double-click", () => {
      this.suppressMainWindowActivation();
      this.showMainWindow();
    });
    this.tray.on("right-click", () => {
      this.suppressMainWindowActivation();
      this.showContextMenu();
    });
    void this.refreshIconFromConfig();

    this.unsubscribeUsageUpdates = onUsageRecorded(() => {
      // Coalesce bursts of completed requests into one daily totals query.
      if (this.trayShowTokenRate || this.usageTimer) return;
      this.usageTimer = setTimeout(() => {
        this.usageTimer = undefined;
        this.refreshUsageTitle();
      }, 750);
    });
    this.unsubscribeLiveRateUpdates = onLiveTokenRateChanged((snapshot) => {
      if (this.trayShowTokenRate) {
        this.applyLiveTokenRateTitle(snapshot);
      }
      this.publishLiveTokenRateToPopover(snapshot);
    });
    this.refreshTimer = setInterval(() => {
      this.refreshUsageTitle();
    }, 15_000);
    this.syncLiveRateRefreshTimer();
  }

  hidePopover(): void {
    if (this.popover && !this.popover.isDestroyed()) {
      this.popover.hide();
    }
  }

  destroy(): void {
    clearTimeout(this.usageTimer);
    this.usageTimer = undefined;
    this.trayTooltip = undefined;
    this.titleDirty = false;
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    this.stopLiveRateRefreshTimer();
    this.unsubscribeLiveRateUpdates?.();
    this.unsubscribeLiveRateUpdates = undefined;
    this.unsubscribeUsageUpdates?.();
    this.unsubscribeUsageUpdates = undefined;
    if (this.popover && !this.popover.isDestroyed()) {
      this.popover.destroy();
      this.popover = undefined;
    }
    this.popoverReady = false;
    this.pendingPopoverShow = false;
    if (this.tray) {
      this.tray.destroy();
      this.tray = undefined;
    }
  }

  refreshUsageTitle(): void {
    this.refreshRandomTrayIconForCurrentDay();
    if (this.titlePending) {
      this.titleDirty = true;
      return;
    }
    this.titlePending = true;
    void this.refreshTrayTitle().finally(() => {
      this.titlePending = false;
      if (this.titleDirty) {
        this.titleDirty = false;
        this.refreshUsageTitle();
      }
    });
  }

  consumeMainWindowActivationSuppression(): boolean {
    if (process.platform !== "darwin" || Date.now() > this.suppressMainWindowActivationUntil) {
      return false;
    }
    this.suppressMainWindowActivationUntil = 0;
    return true;
  }

  async refreshIconFromConfig(config?: AppConfig): Promise<void> {
    if (!supportsTrayPlatform() || !this.tray) {
      return;
    }

    const nextConfig = config ?? await loadAppConfig();
    const nextPreference = normalizeTrayIconPreference(nextConfig.trayIcon);
    if (nextPreference === "random" && this.trayIconPreference !== "random") {
      this.randomTrayIconDateKey = undefined;
      this.resolvedRandomTrayIcon = undefined;
    }
    this.trayIconPreference = nextPreference;
    this.trayShowTokenRate = nextConfig.trayShowTokenRate === true;
    this.syncLiveRateRefreshTimer();
    this.trayBalanceProgress = normalizeTrayBalanceProgressConfig(nextConfig.trayBalanceProgress);
    if (nextPreference === "progress" && this.trayBalanceProgress) {
      if (this.trayShowTokenRate) void this.refreshBalanceProgressTrayIcon();
    } else {
      this.applyTrayIcon(this.resolveTrayIconId(nextPreference));
    }
    this.refreshUsageTitle();
  }

  refreshTheme(theme: AppConfig["theme"]): void {
    if (!this.popover || this.popover.isDestroyed()) {
      return;
    }
    applyTrayWindowMaterial(this.popover, theme);
    if (!this.popover.webContents.isDestroyed()) {
      this.popover.webContents.send(IPC_CHANNELS.appThemePreferenceChanged, theme);
    }
  }

  setDetailOpen(_open: boolean, _provider?: string): void {
    // Legacy tray detail popover has been removed; keep IPC handler as a no-op.
  }

  resizePopover(requestedHeight: number): void {
    if (!Number.isFinite(requestedHeight) || requestedHeight <= 0) {
      return;
    }
    const clampedHeight = Math.round(clamp(requestedHeight, popoverMinHeight, popoverMaxHeight));
    if (Math.abs(clampedHeight - this.popoverPreferredHeight) < 2) {
      return;
    }
    this.popoverPreferredHeight = clampedHeight;
    if (!this.popover || this.popover.isDestroyed()) {
      return;
    }
    const nextBounds = resolvePopoverLayout(this.tray?.getBounds(), this.popoverPreferredHeight);
    const current = this.popover.getBounds();
    if (
      Math.abs(current.height - nextBounds.height) < 2 &&
      Math.abs(current.y - nextBounds.y) < 2 &&
      Math.abs(current.width - nextBounds.width) < 2
    ) {
      return;
    }
    this.popover.setBounds(nextBounds, false);
    if (isNativeLiquidGlassSupported()) {
      syncTrayLiquidGlassLayout(this.popover);
    }
  }

  private publishLiveTokenRateToPopover(snapshot: { activeRequests: number; tokensPerSecond: number }): void {
    if (!this.popover || this.popover.isDestroyed() || !this.popover.isVisible() || this.popover.webContents.isDestroyed()) {
      return;
    }
    this.popover.webContents.send(IPC_CHANNELS.appLiveTokenRateChanged, snapshot);
  }

  private syncLiveRateRefreshTimer(): void {
    if (!this.trayShowTokenRate || !this.tray) {
      this.stopLiveRateRefreshTimer();
      return;
    }
    if (this.liveRateRefreshTimer) {
      return;
    }
    this.liveRateRefreshTimer = setInterval(() => {
      if (this.trayShowTokenRate) {
        this.applyLiveTokenRateTitle(getLiveTokenRateSnapshot());
      }
    }, 250);
    this.liveRateRefreshTimer.unref?.();
  }

  private stopLiveRateRefreshTimer(): void {
    if (this.liveRateRefreshTimer) {
      clearInterval(this.liveRateRefreshTimer);
      this.liveRateRefreshTimer = undefined;
    }
  }

  private togglePopover(): void {
    if (this.popover?.isVisible()) {
      this.hidePopover();
      return;
    }
    this.showPopover();
  }

  private suppressMainWindowActivation(): void {
    if (process.platform === "darwin") {
      this.suppressMainWindowActivationUntil = Date.now() + trayActivationSuppressMs;
    }
  }

  private showPopover(): void {
    const popover = this.ensurePopover();
    const bounds = resolvePopoverLayout(this.tray?.getBounds(), this.popoverPreferredHeight);

    popover.setBounds(bounds, false);
    if (!this.popoverReady) {
      this.pendingPopoverShow = true;
      return;
    }
    this.presentPopover(popover);
  }

  private presentPopover(popover: BrowserWindow): void {
    if (popover.isDestroyed()) {
      return;
    }
    this.pendingPopoverShow = false;
    const bounds = resolvePopoverLayout(this.tray?.getBounds(), this.popoverPreferredHeight);
    popover.setBounds(bounds, false);
    if (isNativeLiquidGlassSupported()) {
      syncTrayLiquidGlassLayout(popover);
    }
    this.ignorePopoverBlurUntil = Date.now() + 120;
    popover.show();
    popover.focus();
    popover.moveTop();
    this.publishLiveTokenRateToPopover(getLiveTokenRateSnapshot());
  }

  private ensurePopover(): BrowserWindow {
    if (this.popover && !this.popover.isDestroyed()) {
      return this.popover;
    }

    this.popoverReady = false;
    this.pendingPopoverShow = false;
    const popover = new BrowserWindow({
      acceptFirstMouse: true,
      alwaysOnTop: true,
      frame: false,
      fullscreenable: false,
      hasShadow: true,
      height: this.popoverPreferredHeight,
      maximizable: false,
      minimizable: false,
      movable: false,
      roundedCorners: true,
      resizable: false,
      show: false,
      skipTaskbar: true,
      title: `${APP_NAME} Usage`,
      ...trayWindowMaterialOptions(),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, "preload.js"),
        sandbox: true,
        webSecurity: true,
        zoomFactor: 1
      },
      width: popoverMenuWidth
    });
    this.popover = popover;

    trackWindowVisibility(popover);
    reinforceTrayWindowMaterial(popover);
    prepareTrayWindowForSharpRendering(popover);
    popover.setAlwaysOnTop(true, "pop-up-menu");
    popover.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    popover.once("ready-to-show", () => {
      this.popoverReady = true;
      if (this.pendingPopoverShow && this.popover === popover) {
        this.presentPopover(popover);
      }
    });
    popover.on("blur", () => this.handlePopoverBlur());
    popover.on("closed", () => {
      if (this.popover === popover) {
        this.popover = undefined;
        this.popoverReady = false;
        this.pendingPopoverShow = false;
      }
    });

    void popover.loadURL(createTrayPageUrl("menu"));
    return popover;
  }

  private showContextMenu(): void {
    const menu = Menu.buildFromTemplate([
      {
        enabled: false,
        label: this.trayTitle
      },
      { type: "separator" },
      {
        click: () => this.showMainWindow(),
        label: `Open ${APP_NAME}`
      },
      {
        click: () => this.showPopover(),
        label: "Show Usage"
      },
      { type: "separator" },
      {
        click: () => app.quit(),
        label: `Quit ${APP_NAME}`
      }
    ]);

    this.tray?.popUpContextMenu(menu);
  }

  private showMainWindow(): void {
    this.hidePopover();
    windowsManager.showMainWindow();
  }

  private handlePopoverBlur(): void {
    setTimeout(() => {
      if (Date.now() < this.ignorePopoverBlurUntil) {
        return;
      }
      const focused = BrowserWindow.getFocusedWindow();
      if (focused && focused === this.popover) {
        return;
      }
      this.hidePopover();
    }, 30);
  }

  private async refreshTrayTitle(): Promise<void> {
    if (!this.tray) {
      return;
    }

    if (this.trayShowTokenRate) {
      this.applyLiveTokenRateTitle(getLiveTokenRateSnapshot());
      return;
    }

    try {
      const totals = await getTodayUsageTotals(undefined, { includeProxy: true });
      if (this.trayIconPreference === "progress" && this.trayBalanceProgress) {
        await this.refreshBalanceProgressTrayIcon();
      }
      if (!this.trayShowTokenRate) this.applyTrayTitle(formatTokenTitle(totals.totalTokens));
    } catch {
      this.applyTrayTitle(trayTokenFallbackTitle);
    }
  }

  private applyTrayTitle(title: string, detail = ""): void {
    if (!this.tray) {
      return;
    }
    const titleChanged = this.trayTitle !== title;
    this.trayTitle = title;
    if (supportsTrayTitle() && titleChanged) {
      this.tray.setTitle(title);
    }
    const tooltip = `${APP_NAME} Usage\n${title}${detail}`;
    if (this.trayTooltip !== tooltip) {
      this.tray.setToolTip(tooltip);
      this.trayTooltip = tooltip;
    }
  }

  private applyLiveTokenRateTitle(snapshot: { activeRequests: number; tokensPerSecond: number }): void {
    const title = snapshot.activeRequests > 0
      ? formatTokenRateTitle(snapshot.tokensPerSecond)
      : trayTokenRateFallbackTitle;
    this.applyTrayTitle(title,
      `\n${snapshot.activeRequests} active stream${snapshot.activeRequests === 1 ? "" : "s"} · estimated`
    );
  }

  private applyTrayIcon(iconId: TrayMascotIconId): void {
    if (!this.tray) {
      return;
    }
    const icon = createTrayIcon(iconId);
    this.tray.setImage(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  }

  private applyProgressTrayIcon(progress: number): void {
    if (!this.tray) {
      return;
    }
    const icon = createTrayProgressIcon(progress);
    this.tray.setImage(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  }

  private async refreshBalanceProgressTrayIcon(): Promise<void> {
    if (!this.trayBalanceProgress) {
      return;
    }
    const target = this.trayBalanceProgress;
    try {
      const snapshots = await getProviderAccountSnapshots(target.provider);
      if (this.trayBalanceProgress !== target) return;
      const snapshot = snapshots.find((account) => account.provider === this.trayBalanceProgress?.provider) ?? snapshots[0];
      const meter = snapshot?.meters.find((candidate) => candidate.id === this.trayBalanceProgress?.meterId);
      this.applyProgressTrayIcon(meter ? calculateTrayBalanceProgress(meter) : 0);
    } catch {
      if (this.trayBalanceProgress === target) this.applyProgressTrayIcon(0);
    }
  }

  private refreshRandomTrayIconForCurrentDay(): void {
    if (this.trayIconPreference !== "random") {
      return;
    }
    const previousDateKey = this.randomTrayIconDateKey;
    const previousIconId = this.resolvedRandomTrayIcon;
    const iconId = this.resolveTrayIconId("random");
    if (previousDateKey !== this.randomTrayIconDateKey || previousIconId !== iconId) {
      this.applyTrayIcon(iconId);
    }
  }

  private resolveTrayIconId(preference: TrayIconPreference): TrayMascotIconId {
    if (preference === "violet" || preference === "orange" || preference === "cyan") {
      return preference;
    }

    const dateKey = formatLocalDateKey(new Date());
    if (this.resolvedRandomTrayIcon && this.randomTrayIconDateKey === dateKey) {
      return this.resolvedRandomTrayIcon;
    }

    this.randomTrayIconDateKey = dateKey;
    this.resolvedRandomTrayIcon = trayMascotIconIds[Math.floor(Math.random() * trayMascotIconIds.length)];
    return this.resolvedRandomTrayIcon;
  }
}

const trayController = new TrayController();

export default trayController;

function supportsTrayPlatform(): boolean {
  return process.platform === "darwin" || process.platform === "win32";
}

function supportsTrayTitle(): boolean {
  return process.platform === "darwin";
}

function resolvePopoverLayout(
  trayBounds: Electron.Rectangle | undefined,
  preferredHeight: number
): Electron.Rectangle {
  const anchor = trayBounds
    ? { x: trayBounds.x + trayBounds.width / 2, y: trayBounds.y + trayBounds.height / 2 }
    : screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(anchor);
  const workArea = display.workArea;
  const availableWidth = Math.max(320, workArea.width - popoverMargin * 2);
  const menuWidth = Math.min(popoverMenuWidth, availableWidth);
  const maxAvailableHeight = Math.max(popoverMinHeight, Math.min(popoverMaxHeight, workArea.height - popoverMargin * 2));
  const height = clamp(Math.round(preferredHeight), popoverMinHeight, maxAvailableHeight);
  const menuX = Math.round(anchor.x - menuWidth / 2);
  const x = clamp(menuX, workArea.x + popoverMargin, workArea.x + workArea.width - menuWidth - popoverMargin);
  const y = resolvePopoverY(trayBounds, workArea, height);

  return alignBoundsToDevicePixels({
    height,
    width: menuWidth,
    x,
    y
  }, display.scaleFactor);
}

function resolvePopoverY(
  trayBounds: Electron.Rectangle | undefined,
  workArea: Electron.Rectangle,
  height: number
): number {
  if (!trayBounds) {
    const cursor = screen.getCursorScreenPoint();
    return clamp(
      cursor.y + popoverMargin,
      workArea.y + popoverMargin,
      workArea.y + workArea.height - height - popoverMargin
    );
  }

  const taskbarIsVertical = trayBounds.x + trayBounds.width <= workArea.x ||
    trayBounds.x >= workArea.x + workArea.width;
  if (taskbarIsVertical) {
    return clamp(
      Math.round(trayBounds.y + trayBounds.height / 2 - height / 2),
      workArea.y + popoverMargin,
      workArea.y + workArea.height - height - popoverMargin
    );
  }

  const topSpace = trayBounds.y - workArea.y;
  const bottomSpace = workArea.y + workArea.height - (trayBounds.y + trayBounds.height);
  const placeBelow = bottomSpace >= height + popoverMargin || bottomSpace > topSpace;
  const preferredY = placeBelow
    ? trayBounds.y + trayBounds.height + popoverMargin
    : trayBounds.y - height - popoverMargin;

  return clamp(
    Math.round(preferredY),
    workArea.y + popoverMargin,
    workArea.y + workArea.height - height - popoverMargin
  );
}

function createTrayPageUrl(mode: "detail" | "menu", provider?: string): string {
  const url = new URL(pathToFileURL(path.join(__dirname, "../renderer/pages/tray/index.html")).toString());
  url.searchParams.set("mode", mode);
  url.searchParams.set("platform", process.platform);
  if (process.platform === "darwin") {
    url.searchParams.set("glass", isNativeLiquidGlassSupported() ? "liquid" : "vibrancy");
  }
  if (nativeTheme.themeSource === "light" || nativeTheme.themeSource === "dark") {
    url.searchParams.set("theme", nativeTheme.themeSource);
  }
  if (provider) {
    url.searchParams.set("provider", provider);
  }
  return url.toString();
}

function reinforceTrayWindowMaterial(window: BrowserWindow): void {
  const applyMaterial = () => {
    applyTrayWindowMaterial(window);
  };

  applyMaterial();
  window.webContents.on("did-finish-load", applyMaterial);
  window.on("show", () => {
    if (isNativeLiquidGlassSupported()) {
      syncTrayLiquidGlassLayout(window);
    }
  });
  nativeTheme.on("updated", applyMaterial);
  window.once("closed", () => nativeTheme.off("updated", applyMaterial));
}

function applyTrayWindowMaterial(window: BrowserWindow, theme?: AppConfig["theme"]): void {
  if (window.isDestroyed()) {
    return;
  }
  if (process.platform === "darwin") {
    window.setBackgroundColor("#00000000");
    const resolvedTheme = theme === "light" || theme === "dark" || theme === "system"
      ? theme
      : nativeTheme.themeSource;
    const isDark = resolvedTheme === "dark" || (resolvedTheme !== "light" && nativeTheme.shouldUseDarkColors);
    // Keep Liquid Glass tint whisper-light (12%-14%) so live blur and optical edge refraction
    // stay vividly visible while gently anchoring dark/light glass against opposite-polarity windows.
    const tintColor = isDark
      ? { a: 0.14, b: 0.11, g: 0.08, r: 0.08 }
      : { a: 0.12, b: 1.0, g: 1.0, r: 1.0 };
    if (applyTrayLiquidGlass(window, { cornerRadius: 16, style: "regular", theme: resolvedTheme, tintColor })) {
      return;
    }
    window.setVibrancy("hud");
    return;
  }
  window.setBackgroundColor(trayWindowBackgroundColor());
}

function trayWindowBackgroundColor(): string {
  return nativeTheme.shouldUseDarkColors
    ? trayWindowDarkBackgroundColor
    : trayWindowLightBackgroundColor;
}

function trayWindowMaterialOptions(): Pick<
  BrowserWindowConstructorOptions,
  "backgroundColor" | "transparent" | "vibrancy" | "visualEffectState"
> {
  if (process.platform === "darwin") {
    // Do NOT enable Electron built-in vibrancy alongside NSGlassEffectView; they conflict and muddy the blur.
    if (isNativeLiquidGlassSupported()) {
      return {
        backgroundColor: "#00000000",
        transparent: true
      };
    }
    return {
      backgroundColor: "#00000000",
      transparent: true,
      vibrancy: "hud",
      visualEffectState: "active"
    };
  }
  return {
    backgroundColor: trayWindowBackgroundColor(),
    transparent: false
  };
}

function prepareTrayWindowForSharpRendering(window: BrowserWindow): void {
  const resetZoom = () => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.setZoomFactor(1);
    }
  };

  resetZoom();
  void window.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  window.webContents.on("did-finish-load", resetZoom);
  window.webContents.on("zoom-changed", (event) => {
    event.preventDefault();
    resetZoom();
  });
}

function alignBoundsToDevicePixels(
  bounds: Electron.Rectangle,
  scaleFactor: number
): Electron.Rectangle {
  const scale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  return {
    height: alignDimensionToDevicePixel(bounds.height, scale),
    width: alignDimensionToDevicePixel(bounds.width, scale),
    x: alignCoordinateToDevicePixel(bounds.x, scale),
    y: alignCoordinateToDevicePixel(bounds.y, scale)
  };
}

function alignCoordinateToDevicePixel(value: number, scaleFactor: number): number {
  return Math.round(value * scaleFactor) / scaleFactor;
}

function alignDimensionToDevicePixel(value: number, scaleFactor: number): number {
  if (value <= 0) {
    return 0;
  }
  return Math.max(1, Math.round(value * scaleFactor) / scaleFactor);
}

function createTrayIcon(iconId: TrayMascotIconId): Electron.NativeImage {
  const size = trayIconPixelSize();
  const image = nativeImage.createFromPath(trayMascotIconPaths[iconId]);
  if (image.isEmpty()) {
    const fallback = nativeImage.createFromPath(trayIconFallbackPath);
    if (fallback.isEmpty()) {
      return nativeImage.createEmpty();
    }
    const fallbackIcon = fallback.resize({ height: size, width: size });
    fallbackIcon.setTemplateImage(process.platform === "darwin");
    return fallbackIcon;
  }
  const resized = image.resize({ height: size, width: size });
  resized.setTemplateImage(false);
  return resized;
}

function createTrayProgressIcon(progress: number): Electron.NativeImage {
  const size = trayIconPixelSize();
  const clamped = Math.max(0, Math.min(1, progress));
  const image = nativeImage.createFromBuffer(createBalanceProgressBarPng(clamped));
  if (image.isEmpty()) {
    return nativeImage.createEmpty();
  }
  const resized = image.resize({ height: size, width: size });
  resized.setTemplateImage(false);
  return resized;
}

function trayIconPixelSize(): number {
  return process.platform === "win32" ? 16 : trayMenuBarIconSize;
}

function normalizeTrayIconPreference(value: unknown): TrayIconPreference {
  return value === "violet" || value === "orange" || value === "cyan" || value === "progress" || value === "random"
    ? value
    : "random";
}

function normalizeTrayBalanceProgressConfig(value: unknown): TrayBalanceProgressConfig | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const provider = readRecordString(value, "provider");
  const meterId = readRecordString(value, "meterId");
  return provider && meterId ? { meterId, provider } : undefined;
}

function calculateTrayBalanceProgress(meter: ProviderAccountMeter): number {
  if (meter.limit && meter.limit > 0) {
    if (meter.remaining !== undefined) {
      return Math.max(0, Math.min(1, meter.remaining / meter.limit));
    }
    if (meter.used !== undefined) {
      return Math.max(0, Math.min(1, 1 - meter.used / meter.limit));
    }
  }
  if (meter.unit === "%") {
    if (meter.remaining !== undefined) {
      return Math.max(0, Math.min(1, meter.remaining / 100));
    }
    if (meter.used !== undefined) {
      return Math.max(0, Math.min(1, 1 - meter.used / 100));
    }
  }
  const rawValue = meter.remaining ?? meter.limit ?? meter.used ?? 0;
  return rawValue > 0 ? 1 : 0;
}

function createBalanceProgressBarPng(progress: number): Buffer {
  const size = 36;
  const rgba = Buffer.alloc(size * size * 4);
  const clamped = Math.max(0, Math.min(1, progress));
  const track = { a: 0.48, b: 184, g: 163, r: 148 };
  const fill = clamped <= 0.05
    ? { a: 1, b: 68, g: 68, r: 248 }
    : clamped <= 0.2
      ? { a: 1, b: 36, g: 191, r: 245 }
      : { a: 1, b: 252, g: 250, r: 248 };
  const accent = { a: 0.95, b: 191, g: 212, r: 45 };
  const background = { a: 0.92, b: 42, g: 23, r: 15 };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const index = (y * size + x) * 4;
      blendPngPixel(rgba, index, background, roundedRectAlpha(px, py, 3, 3, 30, 30, 8));
      blendPngPixel(rgba, index, { a: 0.74, b: 250, g: 250, r: 248 }, roundedRectAlpha(px, py, 7, 9, 12, 2.5, 1.25));
      blendPngPixel(rgba, index, accent, roundedRectAlpha(px, py, 7, 15, 18, 2.5, 1.25));
      blendPngPixel(rgba, index, track, roundedRectAlpha(px, py, 7, 22, 22, 5, 2.5));
      blendPngPixel(rgba, index, fill, roundedRectAlpha(px, py, 7, 22, Math.max(2, 22 * clamped), 5, 2.5));
    }
  }

  return encodePngRgba(rgba, size, size);
}

function roundedRectAlpha(
  px: number,
  py: number,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): number {
  const halfWidth = Math.max(0, width / 2 - radius);
  const halfHeight = Math.max(0, height / 2 - radius);
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const dx = Math.abs(px - centerX) - halfWidth;
  const dy = Math.abs(py - centerY) - halfHeight;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return Math.max(0, Math.min(1, 0.5 - (outside + inside - radius)));
}

function readRecordString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function blendPngPixel(
  rgba: Buffer,
  index: number,
  color: { a: number; b: number; g: number; r: number },
  alpha: number
): void {
  const sourceAlpha = Math.max(0, Math.min(1, alpha * color.a));
  if (sourceAlpha <= 0) {
    return;
  }
  const targetAlpha = rgba[index + 3] / 255;
  const outAlpha = sourceAlpha + targetAlpha * (1 - sourceAlpha);
  rgba[index] = Math.round((color.r * sourceAlpha + rgba[index] * targetAlpha * (1 - sourceAlpha)) / outAlpha);
  rgba[index + 1] = Math.round((color.g * sourceAlpha + rgba[index + 1] * targetAlpha * (1 - sourceAlpha)) / outAlpha);
  rgba[index + 2] = Math.round((color.b * sourceAlpha + rgba[index + 2] * targetAlpha * (1 - sourceAlpha)) / outAlpha);
  rgba[index + 3] = Math.round(outAlpha * 255);
}

function encodePngRgba(rgba: Buffer, width: number, height: number): Buffer {
  const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const sourceOffset = y * width * 4;
    const targetOffset = y * (width * 4 + 1);
    raw[targetOffset] = 0;
    rgba.copy(raw, targetOffset + 1, sourceOffset, sourceOffset + width * 4);
  }
  return Buffer.concat([
    header,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(pngCrc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function pngCrc32(buffer: Buffer): number {
  const table = pngCrcTable();
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

let cachedPngCrcTable: Uint32Array | undefined;

function pngCrcTable(): Uint32Array {
  if (cachedPngCrcTable) {
    return cachedPngCrcTable;
  }
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  cachedPngCrcTable = table;
  return table;
}

function formatLocalDateKey(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function formatCompactNumber(value: number): string {
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: value >= 1000 ? 1 : 0,
    notation: value >= 10000 ? "compact" : "standard"
  }).format(value);
}

function formatTokenTitle(value: number): string {
  return `${formatCompactNumber(Math.max(0, value))} tokens`;
}

function formatTokenRateTitle(value: number): string {
  const rate = Math.max(0, value);
  const formatted = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: rate < 10 ? 1 : 0
  }).format(rate);
  return `${formatted} tok/s`;
}
