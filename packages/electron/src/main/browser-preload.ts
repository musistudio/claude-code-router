import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Appearance, Scheme } from "@ccr/core/theme/contracts";
import { IPC_CHANNELS } from "@ccr/core/contracts/ipc-channels";
import type { BuiltInBrowserState, ChromeLoginImportJob, ChromeLoginImportRequest } from "@ccr/core/contracts/app";

contextBridge.exposeInMainWorld("ccrBrowser", {
  getAppearance: () => ipcRenderer.invoke(IPC_CHANNELS.appearanceGet) as Promise<Appearance>,
  onAppearanceChanged: (callback: (value: Appearance, scheme?: Scheme) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: Appearance, scheme?: Scheme) => callback(value, scheme);
    ipcRenderer.on(IPC_CHANNELS.appearanceChanged, handler);
    ipcRenderer.send(IPC_CHANNELS.appearanceSubscribe);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.appearanceChanged, handler);
  },
  back: (tabId?: string) => ipcRenderer.invoke(IPC_CHANNELS.browserBack, tabId) as Promise<BuiltInBrowserState>,
  closeTab: (tabId: string) => ipcRenderer.invoke(IPC_CHANNELS.browserCloseTab, tabId) as Promise<BuiltInBrowserState>,
  forward: (tabId?: string) => ipcRenderer.invoke(IPC_CHANNELS.browserForward, tabId) as Promise<BuiltInBrowserState>,
  getChromeLoginImport: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.browserGetChromeLoginImport, id) as Promise<ChromeLoginImportJob | undefined>,
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.browserGetState) as Promise<BuiltInBrowserState>,
  navigate: (url: string, tabId?: string) => ipcRenderer.invoke(IPC_CHANNELS.browserNavigate, url, tabId) as Promise<BuiltInBrowserState>,
  newTab: (url?: string) => ipcRenderer.invoke(IPC_CHANNELS.browserNewTab, url) as Promise<BuiltInBrowserState>,
  reload: (tabId?: string) => ipcRenderer.invoke(IPC_CHANNELS.browserReload, tabId) as Promise<BuiltInBrowserState>,
  resolveAutomationHandoff: (status: "completed" | "dismissed") => ipcRenderer.invoke(IPC_CHANNELS.browserResolveAutomationHandoff, status) as Promise<BuiltInBrowserState>,
  selectTab: (tabId: string) => ipcRenderer.invoke(IPC_CHANNELS.browserSelectTab, tabId) as Promise<BuiltInBrowserState>,
  setOverlayOpen: (open: boolean) => ipcRenderer.invoke(IPC_CHANNELS.browserSetOverlayOpen, open) as Promise<void>,
  startChromeLoginImport: (request: ChromeLoginImportRequest) => ipcRenderer.invoke(IPC_CHANNELS.browserStartChromeLoginImport, request) as Promise<ChromeLoginImportJob>,
  onStateChanged: (callback: (state: BuiltInBrowserState) => void) => {
    const handler = (_event: IpcRendererEvent, state: BuiltInBrowserState) => callback(state);
    ipcRenderer.on(IPC_CHANNELS.browserStateChanged, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.browserStateChanged, handler);
  }
});
