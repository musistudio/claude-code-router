import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Appearance, Scheme } from "@miwu/core/theme/contracts";
import { IPC_CHANNELS } from "@miwu/core/contracts/ipc-channels";
import { browserErrorI18nLanguage, formatLocalizedErrorMessage } from "@miwu/core/contracts/i18n";
import type { BuiltInBrowserState, ChromeLoginImportJob, ChromeLoginImportRequest } from "@miwu/core/contracts/app";

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return await ipcRenderer.invoke(channel, ...args) as T;
  } catch (error) {
    throw new Error(formatLocalizedErrorMessage(browserErrorI18nLanguage(), error));
  }
}

contextBridge.exposeInMainWorld("miwuBrowser", {
  getAppearance: () => invoke<Appearance>(IPC_CHANNELS.appearanceGet),
  onAppearanceChanged: (callback: (value: Appearance, scheme?: Scheme) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: Appearance, scheme?: Scheme) => callback(value, scheme);
    ipcRenderer.on(IPC_CHANNELS.appearanceChanged, handler);
    ipcRenderer.send(IPC_CHANNELS.appearanceSubscribe);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appearanceChanged, handler);
  },
  back: (tabId?: string) => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserBack, tabId),
  closeTab: (tabId: string) => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserCloseTab, tabId),
  forward: (tabId?: string) => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserForward, tabId),
  getChromeLoginImport: (id: string) => invoke<ChromeLoginImportJob | undefined>(IPC_CHANNELS.browserGetChromeLoginImport, id),
  getState: () => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserGetState),
  navigate: (url: string, tabId?: string) => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserNavigate, url, tabId),
  newTab: (url?: string) => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserNewTab, url),
  reload: (tabId?: string) => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserReload, tabId),
  resolveAutomationHandoff: (status: "completed" | "dismissed") => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserResolveAutomationHandoff, status),
  selectTab: (tabId: string) => invoke<BuiltInBrowserState>(IPC_CHANNELS.browserSelectTab, tabId),
  setOverlayOpen: (open: boolean) => invoke<void>(IPC_CHANNELS.browserSetOverlayOpen, open),
  startChromeLoginImport: (request: ChromeLoginImportRequest) => invoke<ChromeLoginImportJob>(IPC_CHANNELS.browserStartChromeLoginImport, request),
  onStateChanged: (callback: (state: BuiltInBrowserState) => void) => {
    const handler = (_event: IpcRendererEvent, state: BuiltInBrowserState) => callback(state);
    ipcRenderer.on(IPC_CHANNELS.browserStateChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.browserStateChanged, handler);
  }
});
