import { directAccountMenu } from "./direct-account-menu";
import { isZhLocale, tr } from "./locale";
import { accounts } from "@miwu/core/accounts/account-home";
import { directSelection, saveSelection } from "@miwu/core/accounts/state";
import { chooseDirect } from "@miwu/core/accounts/direct";
import { BrowserWindow, dialog, Menu, Tray, app, nativeImage, nativeTheme, screen, type BrowserWindowConstructorOptions } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadAppConfig } from "@miwu/core/config/config";
import { usageRevision } from "@miwu/core/usage/source-revision";
import { APP_NAME, IPC_CHANNELS, USAGE_DB_FILE, REQUEST_LOGS_DB_FILE } from "@miwu/core/config/constants";
import { getTodayUsageTokenCount, onUsageRecorded } from "@miwu/core/usage/store";
import { getLiveTokenRateSnapshot, onLiveTokenRateChanged } from "@miwu/core/observability/stream-experience";
import { applyTrayLiquidGlass, isNativeLiquidGlassSupported, syncTrayLiquidGlassLayout } from "./tray-glass";
import windowsManager, { trackWindowVisibility } from "./windows";
import { formatTrayText, normalizeTrayText, trayBalanceMeter } from "@miwu/core/contracts/tray-text";
import { getProviderAccountSnapshots } from "@miwu/core/providers/account-service";
import type { AppConfig, ProviderAccountMeter } from "@miwu/core/contracts/app";

import { defaultAppearance, type Appearance, type Scheme } from "@miwu/core/theme/contracts";
import { resolveTheme, themeId } from "@miwu/core/theme/resolver";

const popoverMenuWidth = 368;
const popoverInitialHeight = 440;
const popoverMinHeight = 180;
const popoverMaxHeight = 680;
const popoverMargin = 8;
// Keep rapid tray toggles instant. Once the menu has been idle for a short time
// release its whole renderer, including the hidden chart and account snapshots.
const popoverIdleMs = 15_000;
const trayActivationSuppressMs = 750;
const trayMenuBarIconSize = 20;
const trayWindowDarkBackgroundColor = "#161618";
const trayWindowLightBackgroundColor = "#f5f5f7";

class TrayController {
  private ignorePopoverBlurUntil = 0;
  private popover?: BrowserWindow;
  private popoverRelease?: NodeJS.Timeout;
  private popoverPreferredHeight = popoverInitialHeight;
  private popoverReady = false;
  private pendingPopoverShow = false;
  private refreshTimer?: NodeJS.Timeout;
  private usageTimer?: NodeJS.Timeout;
  private usageDeferred = false;
  private titlePending = false;
  private titleDirty = false;
  private trayTooltip?: string;
  private liveRateRefreshTimer?: NodeJS.Timeout;
  private suppressMainWindowActivationUntil = 0;
  private tray?: Tray;
  private trayShowTokenRate = false;
  private trayText = normalizeTrayText(undefined);
  private todayTokens?: number;
  private tokenRevision?: string;
  private tokenCheckedAt = 0;
  private balanceMeter?: ProviderAccountMeter;
  private balanceRequest?: Promise<void>;
  private trayTitle = "";
  private unsubscribeLiveRateUpdates?: () => void;
  private unsubscribeUsageUpdates?: () => void;

  private appearance = defaultAppearance;
  private previewScheme?: Scheme;
  private currentIcon?: string;
  private titleFont?: "monospaced" | "monospacedDigit";

  setAppearance(appearance: Appearance, scheme?: Scheme) {
    this.appearance = appearance;
    this.previewScheme = scheme;
    this.updateAppearance();
  }

  private updateAppearance = () => {
    const popover = this.popover;
    const system = this.previewScheme ?? (nativeTheme.shouldUseDarkColors ? "dark" : "light");
    const selected = resolveTheme(this.appearance, themeId(this.appearance, system, true));
    const source = selected.icons?.["tray.icon"];
    if (this.tray && this.currentIcon !== source) {
      const icon = source && nativeImage.createFromDataURL(source);
      if (icon && !icon.isEmpty()) {
        const size = trayIconPixelSize();
        const scaled = icon.resize({width:size,height:size,quality:"best"});
        if (process.platform === "darwin") scaled.setTemplateImage(true);
        this.tray.setImage(scaled);
      } else this.tray.setImage(createTrayIcon());
      this.currentIcon = source;
    }
    const font = selected.styles?.["tray.icon"]?.fontType;
    this.titleFont = font === "monospaced" || font === "monospacedDigit" ? font : undefined;
    this.syncNativeTitle();
    if (!popover || popover.isDestroyed()) return;
    applyTrayWindowMaterial(popover, this.appearance, system);
    if (!popover.webContents.isDestroyed()) popover.webContents.send(IPC_CHANNELS.appearanceChanged, this.appearance, this.previewScheme);
  };

  start(mainWindow?: BrowserWindow): void {
    if (!supportsTrayPlatform() || this.tray) {
      return;
    }

    const icon = createTrayIcon();
    this.tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    this.updateAppearance();
    nativeTheme.on("updated", this.updateAppearance);
    this.trayTitle = "";
    this.applyTrayTitle("");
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
    // The first tray meter can import an entire day of request history.
    // Keep the tray interactive but let the window paint before that disk work.
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      this.usageDeferred = true;
      const resume = () => {
        mainWindow.off("ready-to-show", resume);
        mainWindow.off("closed", resume);
        this.usageDeferred = false;
        this.refreshUsageTitle();
      };
      mainWindow.once("ready-to-show", resume);
      mainWindow.once("closed", resume);
    }
    void this.refreshTrayFromConfig();

    this.unsubscribeUsageUpdates = onUsageRecorded(() => {
      // Coalesce bursts of completed requests into one daily totals query.
      if (!this.trayText.showTokens || this.usageTimer) return;
      this.usageTimer = setTimeout(() => {
        this.usageTimer = undefined;
        this.refreshUsageTitle();
      }, 750);
    });
    this.unsubscribeLiveRateUpdates = onLiveTokenRateChanged((snapshot) => {
      if (this.trayShowTokenRate) {
        this.renderTrayTitle(snapshot);
      }
      this.publishLiveTokenRateToPopover(snapshot);
    });
  }

  hidePopover(): void {
    const popover = this.popover;
    if (!popover || popover.isDestroyed()) return;
    this.pendingPopoverShow = false;
    popover.hide();
    if (this.popoverRelease) return;
    this.popoverRelease = setTimeout(() => {
      this.popoverRelease = undefined;
      if (this.popover === popover && !this.pendingPopoverShow && !popover.isDestroyed() && !popover.isVisible()) {
        popover.destroy();
      }
    }, popoverIdleMs);
    this.popoverRelease.unref();
  }

  private cancelPopoverRelease(): void {
    clearTimeout(this.popoverRelease);
    this.popoverRelease = undefined;
  }

  destroy(): void {
    this.cancelPopoverRelease();
    nativeTheme.off("updated", this.updateAppearance);
    this.currentIcon = undefined;
    clearTimeout(this.usageTimer);
    this.usageTimer = undefined;
    this.trayTooltip = undefined;
    this.titleDirty = false;
    clearInterval(this.refreshTimer);
    this.refreshTimer = undefined;
    clearInterval(this.liveRateRefreshTimer);
    this.liveRateRefreshTimer = undefined;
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

  refreshUsageTitle(periodic = false): void {
    if (!this.tray || this.usageDeferred || !this.trayText.showTokens) return;
    if (this.titlePending) {
      this.titleDirty = true;
      return;
    }
    this.titlePending = true;
    void this.refreshTrayTitle(periodic).finally(() => {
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

  async refreshTrayFromConfig(config?: AppConfig): Promise<void> {
    if (!supportsTrayPlatform() || !this.tray) {
      return;
    }

    const nextConfig = config ?? await loadAppConfig();
    if (!this.tray) return;
    this.trayShowTokenRate = nextConfig.trayShowTokenRate === true;
    this.trayText = normalizeTrayText(nextConfig.trayText, this.trayShowTokenRate);
    this.balanceMeter = undefined;
    this.balanceRequest = undefined;
    this.renderTrayTitle();
    this.refreshBalance();
    this.syncRefreshTimer();
    this.refreshUsageTitle();
  }

  refreshTheme(theme: AppConfig["theme"]): void {
    if (!this.popover || this.popover.isDestroyed()) {
      return;
    }
    this.updateAppearance();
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

  private syncRefreshTimer(): void {
    if (!this.trayText.showTokens && !this.trayText.balance) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = undefined;
      return;
    }
    this.refreshTimer ??= setInterval(() => {
      this.refreshBalance();
      this.refreshUsageTitle(true);
    }, 15_000);
  }

  private syncLiveRateRefreshTimer(activeRequests: number): void {
    // Stream start/finish are pushed. Only a running stream needs polling
    // between events to keep the sliding rate window up to date.
    if (!this.tray || !this.trayShowTokenRate || !activeRequests) {
      clearInterval(this.liveRateRefreshTimer);
      this.liveRateRefreshTimer = undefined;
      return;
    }
    if (this.liveRateRefreshTimer) return;
    this.liveRateRefreshTimer = setInterval(() => this.renderTrayTitle(), 250);
    this.liveRateRefreshTimer.unref?.();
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

  openThemePreview(): boolean {
    if (!this.tray) return false;
    this.showPopover();
    return true;
  }

  private showPopover(): void {
    this.cancelPopoverRelease();
    const popover = this.ensurePopover();
    if (!this.popoverReady) {
      popover.setBounds(resolvePopoverLayout(this.tray?.getBounds(), this.popoverPreferredHeight), false);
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
      title: tr(`${APP_NAME} Usage`, `${APP_NAME} 用量`),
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
    reinforceTrayWindowMaterial(popover, this.updateAppearance);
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
        this.cancelPopoverRelease();
        this.popover = undefined;
        this.popoverReady = false;
        this.pendingPopoverShow = false;
      }
    });

    void popover.loadURL(createTrayPageUrl("menu"));
    return popover;
  }

  private directMenu(): Electron.MenuItemConstructorOptions[] {
    const zh = isZhLocale();
    return directAccountMenu(zh, accounts(), directSelection(), async (vendor, id, revision) => {
      try {
        if (id) await chooseDirect(vendor, id, revision);
        else saveSelection(vendor, null, revision);
      } catch {
        dialog.showErrorBox(zh ? "无法切换直连账号" : "Cannot switch direct account",
          zh ? "请在直连账号中检查登录和连接设置，然后重试。" : "Check sign-in and connection settings in Direct accounts, then retry.");
      }
    });
  }

  private showContextMenu(): void {
    let direct: Electron.MenuItemConstructorOptions[] = [];
    try { direct = this.directMenu(); } catch { /* Keep tray controls available if local storage is unavailable. */ }
    const menu = Menu.buildFromTemplate([
      {
        enabled: false,
        label: this.trayTitle || APP_NAME
      },
      { type: "separator" },
      {
        click: () => this.showMainWindow(),
        label: tr(`Open ${APP_NAME}`, `打开 ${APP_NAME}`)
      },
      {
        click: () => this.showPopover(),
        label: tr("Show Usage", "查看用量")
      },
      ...(direct.length ? [{
        label: tr("Direct accounts · New sessions", "直连账号 · 新会话"),
        submenu: direct
      }] : []),
      { type: "separator" },
      {
        click: () => app.quit(),
        label: tr(`Quit ${APP_NAME}`, `退出 ${APP_NAME}`)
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

  private async refreshTrayTitle(periodic: boolean): Promise<void> {
    try {
      const revision = await usageRevision([USAGE_DB_FILE, REQUEST_LOGS_DB_FILE]);
      // Local completion events and explicit refreshes always bypass the cache.
      // Bound staleness even on filesystems with coarse timestamps.
      if (periodic && revision && revision === this.tokenRevision &&
          performance.now() - this.tokenCheckedAt < 300_000) return;
      this.todayTokens = await getTodayUsageTokenCount();
      this.tokenRevision = revision;
      this.tokenCheckedAt = performance.now();
    } catch {
      this.todayTokens = undefined;
      this.tokenRevision = undefined;
    }
    this.renderTrayTitle();
  }

  private refreshBalance(): void {
    const target = this.trayText.balance;
    if (!this.tray || !target || this.balanceRequest) return;
    this.balanceRequest = getProviderAccountSnapshots(target.provider)
      .then(accounts => trayBalanceMeter(accounts, target))
      .catch(() => undefined)
      .then(meter => {
        if (this.trayText.balance !== target) return;
        this.balanceRequest = undefined;
        this.balanceMeter = meter;
        this.renderTrayTitle();
      });
  }

  private renderTrayTitle(snapshot = this.trayShowTokenRate ? getLiveTokenRateSnapshot() : undefined): void {
    this.syncLiveRateRefreshTimer(snapshot?.activeRequests ?? 0);
    const speed = snapshot
      ? (snapshot.activeRequests > 0 ? snapshot.tokensPerSecond : 0)
      : undefined;
    const title = formatTrayText(this.trayText, this.todayTokens, speed, this.balanceMeter);
    const activeCount = snapshot?.activeRequests ?? 0;
    const detail = snapshot
      ? tr(
          `\n${activeCount} active ${activeCount === 1 ? "stream" : "streams"} · estimated`,
          `\n${activeCount} 个活跃流 · 估算`
        )
      : "";
    this.applyTrayTitle(title, detail);
  }

  private syncNativeTitle(): void {
    if (!this.tray || !supportsTrayTitle()) return;
    // Electron validates an explicitly present fontType even when undefined.
    if (this.titleFont) this.tray.setTitle(this.trayTitle, { fontType: this.titleFont });
    else this.tray.setTitle(this.trayTitle);
  }

  private applyTrayTitle(title: string, detail = ""): void {
    if (!this.tray) {
      return;
    }
    const titleChanged = this.trayTitle !== title;
    this.trayTitle = title;
    if (titleChanged) this.syncNativeTitle();
    const tooltip = title ? `${tr(`${APP_NAME} Usage`, `${APP_NAME} 用量`)}\n${title}${detail}` : APP_NAME;
    if (this.trayTooltip !== tooltip) {
      this.tray.setToolTip(tooltip);
      this.trayTooltip = tooltip;
    }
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

function reinforceTrayWindowMaterial(window: BrowserWindow, applyMaterial: () => void): void {

  applyMaterial();
  window.webContents.on("did-finish-load", applyMaterial);
  window.on("show", () => {
    if (isNativeLiquidGlassSupported()) {
      syncTrayLiquidGlassLayout(window);
    }
  });

}

function applyTrayWindowMaterial(window: BrowserWindow, appearance: Appearance, scheme: Scheme): void {
  const selection = resolveTheme(appearance, themeId(appearance,scheme,true));
  const settings = selection.styles?.["tray.window"];
  const resolvedTheme = selection.base.endsWith(".dark") ? "dark" : "light";
  const isDark = resolvedTheme === "dark";
  const solid = settings?.material === "solid";
  const background = String(settings?.background ?? selection.colors?.["tray-shell-bg"] ??
    (isDark ? trayWindowDarkBackgroundColor : trayWindowLightBackgroundColor)).slice(0,7);
  if (window.isDestroyed()) {
    return;
  }
  if (process.platform === "darwin") {
    window.setBackgroundColor("#00000000");

    // Keep Liquid Glass tint whisper-light (12%-14%) so live blur and optical edge refraction
    // stay vividly visible while gently anchoring dark/light glass against opposite-polarity windows.
    const tint = solid ? background : settings?.tint;
    const tintColor = typeof tint === "string" ? {
      r: parseInt(tint.slice(1,3),16)/255, g: parseInt(tint.slice(3,5),16)/255,
      b: parseInt(tint.slice(5,7),16)/255, a: tint.length===9 ? parseInt(tint.slice(7),16)/255 : 1
    } : isDark
      ? { a: 0.14, b: 0.11, g: 0.08, r: 0.08 }
      : { a: 0.12, b: 1.0, g: 1.0, r: 1.0 };
    if (applyTrayLiquidGlass(window, { cornerRadius: Number(settings?.radius ?? 16), style: settings?.material === "clear" ? "clear" : "regular", theme: resolvedTheme, tintColor })) {
      return;
    }
    window.setVibrancy(solid ? null : "hud");
    return;
  }
  window.setBackgroundColor(background);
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

function createTrayIcon(): Electron.NativeImage {
  if (process.platform === "darwin") {
    // Outline from brand/miwu/app-icon.svg without the white background. Electron loads the @2x representation alongside it.
    const mark = nativeImage.createFromPath(path.join(__dirname, "../assets/miwuTemplate.png"));
    mark.setTemplateImage(true);
    return mark;
  }
  const size = trayIconPixelSize();
  const image = nativeImage.createFromPath(path.join(__dirname, "../assets/logo.png"));
  return image.isEmpty() ? image : image.resize({ height: size, width: size, quality: "best" });
}

function trayIconPixelSize(): number {
  return process.platform === "win32" ? 16 : trayMenuBarIconSize;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}
