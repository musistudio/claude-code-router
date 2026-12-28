import { BaseWindow, WebContentsView, session, type Session } from "electron";
import { isZhLocale, tr } from "./locale";
import { createHash, randomUUID } from "node:crypto";
import type { GatewayPluginConfig, PluginBrowserGrant } from "@miwu/core/contracts/app";
import {
  browserGrant, browserOrigin, browserPageMethods, type BrowserEvent, type BrowserHost, type BrowserRequest
} from "@miwu/core/contracts/plugin-browser";

type Page = {
  window: BaseWindow;
  view: WebContentsView;
  controls?: WebContentsView;
  origins: Set<string>;
  events?: BrowserEvent[];
  busy: boolean;
  timeout: number;
  login?: (ok: boolean) => void;
};

const sessions = new WeakMap<Session, Map<number, Page>>();

function allowed(page: Page, url: string) {
  try { return page.origins.has(browserOrigin(url)); } catch { return false; }
}

function trackSession(ses: Session, shared: boolean) {
  const existing = sessions.get(ses);
  if (existing) return existing;
  const pages = new Map<number, Page>();
  sessions.set(ses, pages);
  if (!shared) {
    ses.setPermissionCheckHandler(() => false);
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  }
  // Electron allows one listener per request phase. Dispatch by webContents ID,
  // leaving ordinary built-in browser tabs and their traffic untouched.
  ses.webRequest.onBeforeRequest((request, callback) => {
    const page = pages.get(request.webContentsId ?? -1);
    if (!page) return callback({ cancel: !shared });
    const blocked = !allowed(page, request.url);
    if (!page.login && page.events) {
      page.events.push({ method: request.method, type: request.resourceType,
        origin: blocked ? "[blocked]" : new URL(request.url).origin, blocked });
      if (page.events.length > 100) page.events.shift();
    }
    callback({ cancel: blocked });
  });
  ses.webRequest.onCompleted(request => {
    const page = pages.get(request.webContentsId ?? -1);
    if (!page?.events || page.login || !allowed(page, request.url)) return;
    page.events.push({ method: request.method, type: request.resourceType, status: request.statusCode,
      origin: new URL(request.url).origin });
    if (page.events.length > 100) page.events.shift();
  });
  ses.on("will-download", (event, _item, contents) => {
    if (!shared || pages.has(contents?.id)) event.preventDefault();
  });
  return pages;
}

function timeout(value: unknown, fallback: number, max = 60000) {
  if (value == null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 100 || value > max) throw Error("Invalid browser timeout.");
  return value;
}

async function bounded<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error("Plugin browser operation timed out.")), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// Runs in Chromium's isolated world. Only fixed operations cross into the page.
// Selectors, form input and limits are serialized data, never executable source.
function pageScript(page: Page, op: string, args: unknown[]) {
  const input = JSON.stringify({ op, args, origins: [...page.origins] });
  if (input.length > 65536) throw Error("Browser operation too large.");
  return `(() => {
    const {op, args, origins} = ${input};
    if (!origins.includes(location.origin)) throw Error("Unexpected origin");
    const find = selector => {
      if (typeof selector !== "string" || !selector || selector.length > 1024) throw Error("Invalid selector");
      return document.querySelector(selector);
    };
    const get = selector => {
      const el = find(selector);
      if (!el || el.matches('input[type=password],input[type=file],input[type=hidden],[autocomplete=one-time-code]'))
        throw Error("Missing or restricted element");
      return el;
    };
    const text = selector => {
      const el = get(selector);
      if (el.matches("input,textarea,script,style")) throw Error("Restricted text");
      return (el.innerText || "").trim().slice(0, 16384);
    };
    if (op === "exists") return !!find(args[0]);
    if (op === "screenshot") return !document.querySelector('input[type=password],[autocomplete=one-time-code]');
    if (op === "text") return text(args[0]);
    if (op === "read") {
      const fields = Object.entries(args[0]);
      if (!fields.length || fields.length > 32) throw Error("Expected 1–32 fields");
      return Object.fromEntries(fields.map(([name,selector]) => [name,text(selector)]));
    }
    const el = get(args[0]);
    if (op === "click") { el.click(); return; }
    if (op === "fill") {
      if (!el.matches("input,textarea") || el.disabled || el.readOnly || typeof args[1] !== "string") throw Error("Invalid input");
      el.focus();
      el.value = args[1];
      el.dispatchEvent(new Event("input", {bubbles:true}));
      el.dispatchEvent(new Event("change", {bubbles:true}));
      return;
    }
    throw Error("Invalid operation");
  })()`;
}

function assertPage(page: Page) {
  if (page.window.isDestroyed() || page.view.webContents.isDestroyed() || !allowed(page, page.view.webContents.getURL())) {
    throw Error("Browser page closed or outside granted origins.");
  }
}

async function dom(page: Page, op: string, args: unknown[]) {
  assertPage(page);
  const code = pageScript(page, op, args);
  return page.view.webContents.executeJavaScriptInIsolatedWorld(1010, [{ code }])
    .catch(() => { throw Error("Browser " + op + " failed. Check the selector, page and field permissions."); });
}

async function navigate(page: Page, url: unknown) {
  if (typeof url !== "string" || !allowed(page, url)) throw Error("Browser origin is not granted.");
  await page.view.webContents.loadURL(url).catch(() => { throw Error("Browser navigation blocked or failed."); });
  assertPage(page);
}

function layoutPage(page: Page) {
  const { width, height } = page.window.getContentBounds();
  const top = page.controls ? 52 : 0;
  page.controls?.setBounds({ x: 0, y: 0, width, height: top });
  page.view.setBounds({ x: 0, y: top, width, height: Math.max(1, height - top) });
}

// The sign-in controls live in their own local document. Remote pages can
// neither style the bar nor trigger its completion handler with page scripts.
function loginControls(page: Page) {
  const controls = new WebContentsView({ webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true
  } });
  const wc = controls.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", event => {
    event.preventDefault();
    if (event.url === "https://miwu.invalid/finish") page.login?.(true);
    if (event.url === "https://miwu.invalid/cancel") page.login?.(false);
  });
  wc.on("before-input-event", (event, input) => {
    if (input.key === "Escape") { event.preventDefault(); page.login?.(false); }
  });
  return controls;
}

function loginBarHtml() {
  const zh = isZhLocale();
  return `<!doctype html><html lang="${zh ? "zh-CN" : "en"}"><head><meta charset="utf-8"><title>${tr("miwu · Plugin login", "miwu · 插件登录")}</title>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <style>
      body{font:14px system-ui;margin:0;padding:0 16px;display:flex;align-items:center;gap:12px;height:51px;
           background:#f5f7fa;color:#223246;border-bottom:1px solid #d4dbe4}
      span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      a{color:inherit;text-decoration:none;border:1px solid #cdd7e1;padding:6px 14px;border-radius:7px;white-space:nowrap}
      a:last-child{background:#1555b1;color:white;border-color:#1555b1}a:hover{filter:brightness(.9)}
    </style></head><body>
    <b>miwu</b><span>${zh ? "请核对窗口标题中的站点，登录完成后继续" : "Verify the site in the window title and sign in below."}</span>
    <a href="https://miwu.invalid/cancel">${zh ? "取消" : "Cancel"}</a>
    <a href="https://miwu.invalid/finish">${zh ? "完成登录" : "Finish sign-in"}</a></body></html>`;
}

async function login(page: Page, pluginId: string, options: { url?: string; timeoutMs?: number } = {}) {
  const { window, view } = page;
  const ms = timeout(options.timeoutMs, 120000, 300000);
  const controls = loginControls(page);
  page.controls = controls;
  window.contentView.addChildView(controls);
  layoutPage(page);
  const done = new Promise<void>((resolve, reject) => {
    page.login = ok => ok ? resolve() : reject(Error("Browser login cancelled."));
  });
  const hidden = !window.isVisible();
  const title = window.getTitle();
  function showOrigin() {
    const url = view.webContents.getURL();
    if (allowed(page, url)) {
      const shortcut = process.platform === "darwin" ? "⌘ Enter" : "Ctrl+Enter";
      const hint = isZhLocale()
        ? "登录后按 " + shortcut + " 或关闭窗口继续，按 Esc 取消"
        : "Sign in, then " + shortcut + " or close to continue · Esc to cancel";
      window.setTitle(new URL(url).origin + " · " + hint + " · " + pluginId);
    }
  }
  try {
    view.webContents.on("did-navigate", showOrigin);
    showOrigin();
    window.show();
    window.focus();
    await bounded(Promise.all([done,
      controls.webContents.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(loginBarHtml())),
      options.url ? navigate(page, options.url) : Promise.resolve()
    ]), ms);
    assertPage(page);
  } finally {
    page.login = undefined;
    page.controls = undefined;
    if (!window.isDestroyed()) {
      view.webContents.off("did-navigate", showOrigin);
      window.contentView.removeChildView(controls);
      layoutPage(page);
      if (hidden) window.hide();
      window.setTitle(title);
    }
    if (!controls.webContents.isDestroyed()) controls.webContents.close();
  }
}

async function operate(page: Page, { op, args }: BrowserRequest, pluginId: string) {
  assertPage(page);
  switch (op) {
    case "goto": return navigate(page, args[0]);
    case "url": {
      const url = new URL(page.view.webContents.getURL());
      return url.origin + url.pathname;
    }
    case "waitForSelector": {
      const end = Date.now() + timeout(args[1], page.timeout);
      while (!await dom(page, "exists", args)) {
        if (Date.now() >= end) throw Error("Browser selector timed out.");
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return;
    }
    case "login": return login(page, pluginId, args[0] as Parameters<typeof login>[2]);
    case "network":
      if (!page.events) throw Error("Browser network metadata not granted.");
      return page.events.splice(0);
    case "text": case "read": case "click": case "fill": return dom(page, op, args);
    default: throw Error("Unknown browser operation.");
  }
}

export function desktopPluginBrowser(plugin: Pick<GatewayPluginConfig, "id" | "module" | "integrity">,
    access: PluginBrowserGrant, debug = false): BrowserHost {
  const grant = browserGrant(access);
  const key = createHash("sha256").update(JSON.stringify([plugin.id, plugin.module, plugin.integrity])).digest("hex");
  const pages = new Map<string, Page>();
  let disposed = false;

  async function open(input: unknown) {
    const options = input as Parameters<import("@miwu/core/contracts/plugin-browser").PluginBrowser["open"]>[0];
    const mode = options?.session ?? "plugin";
    if (pages.size >= 4) throw Error("Close a browser page before opening another (limit 4).");
    if (!["plugin", "temporary", "shared"].includes(mode)) throw Error("Unknown browser session.");
    if (mode === "shared" && (!grant.shared || debug)) throw Error("Shared browser session not granted.");
    if (!grant.origins.includes(browserOrigin(options?.url))) throw Error("Browser origin is not granted.");
    const ms = timeout(options.timeoutMs, 15000);
    const id = randomUUID();
    const partition = mode === "shared" ? "persist:miwu-built-in-browser" :
      mode === "temporary" || debug ? "miwu-plugin-temp-" + id : "persist:miwu-plugin-browser-" + key;
    const ses = session.fromPartition(partition);
    const tracked = trackSession(ses, mode === "shared");
    const window = new BaseWindow({
      width: 1100, height: 780, minWidth: 520, minHeight: 300, show: false, title: "miwu · " + plugin.id, autoHideMenuBar: true
    });
    const view = new WebContentsView({
      webPreferences: {
        partition, sandbox: true, nodeIntegration: false, contextIsolation: true,
        webSecurity: true, backgroundThrottling: false, webviewTag: false
      }
    });
    window.contentView.addChildView(view);
    const page: Page = { window, view, origins: new Set(grant.origins), events: grant.network ? [] : undefined, timeout: ms, busy: true };
    window.on("resize", () => layoutPage(page));
    layoutPage(page);
    const wc = view.webContents;
    const wcId = wc.id;
    pages.set(id, page);
    tracked.set(wcId, page);
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("page-title-updated", event => event.preventDefault());
    wc.on("will-frame-navigate", event => { if (!allowed(page, event.url)) event.preventDefault(); });
    wc.on("will-redirect", event => { if (!allowed(page, event.url)) event.preventDefault(); });
    wc.on("before-input-event", (event, input) => {
      if (!page.login || input.type !== "keyDown") return;
      if (input.key === "Escape") { event.preventDefault(); page.login(false); }
      if (input.key === "Enter" && (input.control || input.meta)) { event.preventDefault(); page.login(true); }
    });
    window.on("close", event => {
      if (page.login) { event.preventDefault(); page.login(true); }
    });
    wc.once("destroyed", () => {
      if (!window.isDestroyed() && pages.has(id)) window.destroy();
    });
    window.once("closed", () => {
      pages.delete(id);
      tracked.delete(wcId);
      page.login?.(false);
      if (!wc.isDestroyed()) wc.close();
    });
    try {
      await bounded(navigate(page, options.url), ms);
      if (options.background === false) window.show();
      page.busy = false;
      return id;
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
  }

  return {
    async call(request) {
      if (disposed || !Array.isArray(request?.args)) throw Error("Browser request unavailable.");
      if (request.op === "open") return open(request.args[0]);
      if (!browserPageMethods.includes(request.op)) throw Error("Unknown browser operation.");
      const page = pages.get(request.page ?? "");
      if (!page) {
        if (request.op === "close") return;
        throw Error("Unknown or closed browser page.");
      }
      if (page.busy) throw Error("Browser page is busy. Await each operation.");
      if (request.op === "close") { page.window.destroy(); return; }
      page.busy = true;
      try {
        if (request.op === "screenshot") {
          if (!grant.screenshots || !await dom(page, "screenshot", [])) throw Error("Browser screenshot not permitted.");
          const image = await bounded(page.view.webContents.capturePage(undefined, { stayHidden: true }), page.timeout);
          assertPage(page);
          const png = image.toPNG();
          if (!png.length || png.length > 4 * 1024 * 1024) throw Error("Browser screenshot unavailable or too large.");
          return png.toString("base64");
        }
        const result = operate(page, request, plugin.id);
        if (request.op === "login") return await result;
        const ms = request.op === "waitForSelector" ? timeout(request.args[1], page.timeout) + 500 : page.timeout;
        return await bounded(result, ms);
      } finally {
        page.busy = false;
      }
    },
    dispose() {
      disposed = true;
      for (const page of pages.values()) if (!page.window.isDestroyed()) page.window.destroy();
      pages.clear();
    }
  };
}
// Debug leases are only reachable over the authenticated local CLI socket.
// The worker never receives the socket credentials or a persistent session.
const leases = new Map<string, { host: BrowserHost; timer: NodeJS.Timeout }>();
export async function debugBrowser(action: unknown, id: unknown, input: unknown) {
  if (typeof id !== "string") throw Error("Invalid browser debug request.");
  if (action === "start") {
    if (leases.size >= 4) throw Error("Too many browser debug sessions.");
    const grant = browserGrant(input);
    if (grant.shared) throw Error("Shared sessions are not allowed during debug.");
    const token = randomUUID();
    const host = desktopPluginBrowser({ id: "debug-" + id }, grant, true);
    const timer = setTimeout(() => { leases.delete(token); host.dispose(); }, 75000);
    leases.set(token, { host, timer });
    return token;
  }
  const lease = leases.get(id);
  if (!lease) throw Error("Browser debug session expired.");
  if (action === "stop") {
    clearTimeout(lease.timer);
    leases.delete(id);
    lease.host.dispose();
    return;
  }
  if (action !== "call") throw Error("Invalid browser debug action.");
  return lease.host.call(input as BrowserRequest);
}
