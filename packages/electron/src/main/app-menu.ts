import { app, dialog, Menu, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { APP_NAME, IPC_CHANNELS } from "@miwu/core/config/constants";
import { onDesktopLanguageChange, tr } from "./locale";
import windowsManager from "./windows";

let menuListenerRegistered = false;

export function setupApplicationMenu(): void {
  if (!menuListenerRegistered) {
    menuListenerRegistered = true;
    onDesktopLanguageChange(() => {
      if (app.isReady()) {
        Menu.setApplicationMenu(Menu.buildFromTemplate(createMenuTemplate()));
      }
    });
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(createMenuTemplate()));
}

function createMenuTemplate(): MenuItemConstructorOptions[] {
  const template: MenuItemConstructorOptions[] = [];

  if (process.platform === "darwin") {
    template.push({
      label: APP_NAME,
      submenu: [
        { label: tr(`About ${APP_NAME}`, `关于 ${APP_NAME}`), click: showAboutPanel },
        { type: "separator" },
        { label: tr("Settings...", "设置..."), accelerator: "CmdOrCtrl+,", click: openSettings },
        { label: tr("Check for Updates...", "检查更新..."), click: checkForUpdatesFromMenu },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" }
      ]
    });
  } else {
    template.push({
      label: tr("File", "文件"),
      submenu: [
        { label: tr("Settings...", "设置..."), accelerator: "Ctrl+,", click: openSettings },
        { type: "separator" },
        { role: "quit" }
      ]
    });
  }

  template.push(
    {
      label: tr("Edit", "编辑"),
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        ...(process.platform === "darwin"
          ? [
              { role: "pasteAndMatchStyle" as const },
              { role: "delete" as const },
              { role: "selectAll" as const },
              { type: "separator" as const },
              {
                label: tr("Speech", "语音"),
                submenu: [
                  { role: "startSpeaking" as const },
                  { role: "stopSpeaking" as const }
                ]
              }
            ]
          : [
              { role: "delete" as const },
              { type: "separator" as const },
              { role: "selectAll" as const }
            ])
      ]
    },
    {
      label: tr("View", "视图"),
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" }
      ]
    },
    {
      label: tr("Window", "窗口"),
      submenu: process.platform === "darwin"
        ? [
            { role: "minimize" },
            { role: "zoom" },
            { type: "separator" },
            { role: "front" }
          ]
        : [
            { role: "minimize" },
            { role: "close" }
          ]
    }
  );

  if (process.platform !== "darwin") {
    template.push({
      label: tr("Help", "帮助"),
      submenu: [
        { label: tr("Check for Updates...", "检查更新..."), click: checkForUpdatesFromMenu },
        { type: "separator" },
        { label: tr(`About ${APP_NAME}`, `关于 ${APP_NAME}`), click: showAboutPanel }
      ]
    });
  }

  return template;
}

function openSettings(): void {
  const window = windowsManager.showMainWindow();
  sendWhenReady(window, IPC_CHANNELS.appOpenSettings);
}

function showAboutPanel(): void {
  const window = windowsManager.getWindow("main");
  const options = {
    detail: tr(`Version ${app.getVersion()}`, `版本 ${app.getVersion()}`),
    message: APP_NAME,
    title: tr(`About ${APP_NAME}`, `关于 ${APP_NAME}`),
    type: "info"
  } as const;
  void (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
}

function checkForUpdatesFromMenu(): void {
  const window = windowsManager.showMainWindow();
  sendWhenReady(window, IPC_CHANNELS.appOpenUpdate);
}

function sendWhenReady(window: BrowserWindow, channel: string): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return;
  }

  const send = () => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(channel);
    }
  };

  if (window.webContents.isLoading()) {
    window.webContents.once("did-finish-load", send);
    return;
  }

  send();
}
