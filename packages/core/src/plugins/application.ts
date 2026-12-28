import { browserPageMethods, type BrowserHost, type BrowserRequest, type PluginBrowser } from "@miwu/core/contracts/plugin-browser";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DATADIR } from "@miwu/core/config/constants";
import type { AppConfig, GatewayPluginConfig } from "@miwu/core/contracts/app";
import { backendService } from "./backend-service";

export interface ApplicationContext {
  browser: PluginBrowser;
  app: { id: string };
  storage: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
  gateway: { chat(model: string, messages: { role: string; content: string }[]): Promise<unknown> };
}
export type ApplicationHandler = (input: { path: string; method: string; body: string }, context: ApplicationContext) =>
  Promise<{ body: string; type?: "html" | "text" | "json" }> | { body: string; type?: "html" | "text" | "json" };

// A dedicated process is a fault boundary for trusted applications. No host
// config, session headers, absolute data paths or API keys cross this RPC.
const bootstrap = `
const pending = new Map();
let seq = 0;
const call = (method, ...args) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, {resolve, reject});
  process.send({method, args, id});
});
process.on("disconnect", () => process.exit());
const handler = (await import(process.argv[1])).default;
if (typeof handler !== "function") throw Error("Expected a default request handler");
const context = {
  app: {id: process.argv[2]},
  browser: {
    available: process.argv[4] === "browser",
    async open(options) {
      const page = await call("browser", { op: "open", args: [options] });
      return Object.fromEntries(${JSON.stringify(browserPageMethods)}.map(op =>
        [op, (...args) => call("browser", { op, page, args })]));
    }
  },
  storage: {get: key => call("get", key), set: (key, value) => call("set", key, value)},
  gateway: {chat: (model, messages) => call("chat", model, messages)}
};
process.on("message", async msg => {
  if (msg.kind === "reply") {
    const cb = pending.get(msg.id);
    pending.delete(msg.id);
    if (cb) msg.error ? cb.reject(Error(msg.error)) : cb.resolve(msg.value);
    return;
  }
  try { process.send({id: msg.id, result: await handler(msg.input, context)}); }
  catch (error) {
    if (process.argv[3] === "debug") console.error(error);
    process.send({id: msg.id, error: true});
  }
});
process.send({id: 0, result: {body: "ready"}});
`;

type Reply = Awaited<ReturnType<ApplicationHandler>>;
type Message = { id: number; method?: string; args?: unknown[]; result?: Reply; error?: boolean };
export async function startApplication(plugin: GatewayPluginConfig, file: string, config: AppConfig, debug = false, browser?: BrowserHost) {
  const id = plugin.id;
  const folder = path.join(DATADIR, "applications", createHash("sha256").update(id).digest("hex"));
  const store = plugin.permissions?.includes("sqlite-store")
    ? await backendService.openSqliteStore(id, folder, { filename: "app.sqlite" }) : undefined;
  store?.exec("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  const controller = new AbortController();
  async function rpc(method: string, [key, value]: unknown[]) {
    if (method === "browser" && browser) return browser.call(key as BrowserRequest);
    if (typeof key !== "string" || !key || key.length > 512) throw Error();
    if (method === "chat") {
      const grant = plugin.applicationGrant;
      const credential = config.APIKEYS.find(k => k.id === grant?.keyId);
      if (!credential || !grant?.models.includes(key) || !Array.isArray(value) || !value.every(m =>
        typeof m?.content === "string" && ["user", "assistant", "system"].includes(m.role))) throw Error();
      const response = await fetch("http://127.0.0.1:" + config.gateway.port + "/v1/chat/completions", {
        method: "POST", redirect: "error", headers: { "content-type": "application/json", authorization: "Bearer " + credential.key },
        body: JSON.stringify({ model: key, messages: value.map(({ role, content }) => ({ role, content })), stream: false }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45000)])
      });
      if (!response.ok) throw Error();
      return response.json();
    }
    if (!store) throw Error();
    if (method === "get") return store.exec("SELECT v FROM kv WHERE k=?", [key])[0]?.values[0]?.[0] ?? null;
    if (method !== "set" || typeof value !== "string" || Buffer.byteLength(value) > 256 * 1024) throw Error();
    store.exec("INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)", [key, value]);
    store.persist();
  }

  const child = spawn(process.execPath, ["--permission", "--allow-fs-read=" + file, "--max-old-space-size=96",
    "--input-type=module", "-e", bootstrap, pathToFileURL(file).href, id, debug ? "debug" : "live", browser ? "browser" : ""], {
    cwd: path.dirname(file), env: { ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true,
    stdio: ["ignore", debug ? "inherit" : "ignore", debug ? "inherit" : "ignore", "ipc"]
  });
  const pending = new Map<number, (reply?: Reply) => void>();
  let seq = 0;
  function close() {
    if (controller.signal.aborted) return;
    controller.abort();
    browser?.dispose();
    for (const finish of pending.values()) finish();
    if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
  }
  child.on("error", close);
  child.once("exit", close);
  function send(data: object) {
    if (child.connected) child.send(data, err => { if (err) close(); });
  }
  child.on("message", (message: Message) => {
    if (!message || typeof message.id !== "number") return;
    if (message.method) {
      const reply = { kind: "reply", id: message.id };
      void rpc(message.method, message.args ?? []).then(
        value => send({ ...reply, value }), () => send({ ...reply, error: "Application operation denied or failed." }));
    } else pending.get(message.id)?.(message.error ? undefined : message.result);
  });
  function wait(index: number) {
    return new Promise<Reply>((resolve, reject) => {
      if (controller.signal.aborted || pending.size >= 16) return reject(Error("Application unavailable."));
      const timer = setTimeout(close, index ? 60000 : 8000);
      pending.set(index, result => {
        clearTimeout(timer);
        pending.delete(index);
        if (typeof result?.body === "string" && Buffer.byteLength(result.body) <= 2 ** 20) resolve(result);
        else reject(Error("Application failed to respond."));
      });
    });
  }
  try {
    await wait(0);
    const prefix = "/" + randomBytes(24).toString("hex") + "/";
    const backend = await backendService.registerHttpBackend(id, {
      async handler(req, res) {
        const host = "127.0.0.1:" + req.socket.localPort;
        if (req.headers.host !== host || !req.url?.startsWith(prefix) ||
            (req.headers.origin && req.headers.origin !== "http://" + host) ||
            !["GET","HEAD","POST"].includes(req.method ?? "")) {
          res.writeHead(403).end(); return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 262144) { res.writeHead(413).end(); return; }
          chunks.push(chunk);
        }
        if (pending.size >= 16 || controller.signal.aborted) { res.writeHead(503).end(); return; }
        const index = ++seq;
        const response = wait(index);
        send({ id: index, input: { method: req.method, path: req.url.slice(prefix.length - 1), body: Buffer.concat(chunks).toString() } });
        const result = await response;
        const mime = result.type === "html" ? "text/html" : result.type === "json" ? "application/json" : "text/plain";
        res.writeHead(200, { "content-type": mime + "; charset=utf-8", "referrer-policy": "no-referrer",
          "cache-control": "no-store", "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" }).end(result.body);
      }
    });
    return { url: backend.url + prefix, stop: close };
  } catch (error) {
    close();
    throw error;
  }
}
