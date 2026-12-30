import type { BrowserRequest } from "@miwu/core/contracts/plugin-browser";
import { setPluginBrowserFactory } from "@miwu/core/plugins/browser";
import { withBrowserDebug, type BrowserDebugCall } from "./plugin-browser-debug";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { CliError } from "./cli-error";
import { createServer, validateHeaderName, validateHeaderValue } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import type { GatewayPluginConfig } from "@miwu/core/contracts/app";
import { pluginService } from "@miwu/core/plugins/service";
import type { Options } from "./edits";
import { isObject, readJson, readObject, redact } from "./inputs";

type DebugStep = {
  headers?: Record<string, string>;
  fixture?: unknown;
  routedModel?: string;
  sessionId?: string;
  tokenCount?: number;
  connector?: string;
  mode: string;
  method: string;
  path: string;
  body?: unknown;
};
type DebugRequest = { plugin: GatewayPluginConfig; steps: DebugStep[]; testing: boolean };
type DebugReply = { error?: string; result?: object };

function cleanDiagnostic(message: string) {
  return message.replace(/((?:api[_-]?key|password|secret|token|authorization)["']?\s*[:=]\s*)[^\r\n]+/gi, "$1[REDACTED]");
}

function prepareStep(plugin: GatewayPluginConfig, options: Options): DebugStep {
  const timeout = Number(options.get("--timeout") ?? 10000);
  if (!Number.isSafeInteger(timeout) || timeout < 100 || timeout > 60000) throw new Error("Use --timeout 100 to 60000 milliseconds.");
  const app = plugin.runtime === "application-v1";
  const mode = options.get("--mode") ?? (options.has("--path") || app ? "request" : "setup");
  if (!["setup", "request", "transform", "browser", "connector"].includes(mode) || app && !["setup", "request"].includes(mode)) throw new Error("Use setup or request. Wrappers also support transform, connector and browser modes.");
  const connector = mode === "browser" || mode === "connector";
  if (!connector && options.has("--connector")) throw Error("Use --connector with --mode browser or connector.");
  if (mode !== "connector" && options.has("--fixture")) throw Error("Use --fixture with --mode connector.");
  if (mode !== "transform" && ["--session-id", "--routed-model", "--token-count"].some(key => options.has(key))) throw Error("Use transform mode for routing metadata.");
  const tokenCount = options.has("--token-count") ? Number(options.get("--token-count")) : undefined;
  if (tokenCount !== undefined && (!Number.isSafeInteger(tokenCount) || tokenCount < 0)) throw Error("Invalid token count.");
  const headers: Record<string, string> = Object.create(null);
  if (options.has("--headers")) {
    if (!["request", "transform"].includes(mode) || app) throw Error("Use --headers with a wrapper request or transform.");
    for (const [key, value] of Object.entries(readObject(options.get("--headers")!))) {
      const name = key.toLowerCase();
      if (typeof value !== "string" || /^(host|connection|content-length|transfer-encoding|upgrade|expect|x-miwu-debug)$/.test(name) || name in headers) {
        throw Error("Invalid or reserved debug header.");
      }
      validateHeaderName(name);
      validateHeaderValue(name, value);
      headers[name] = value;
    }
  }
  if (connector && (options.has("--path") || options.has("--method"))) throw Error("Use --config for the plugin and --body for connector options.");
  if (mode === "setup" && ["--path", "--body", "--method"].some(flag => options.has(flag))) throw new Error("Provide --path for a request or use --mode transform.");
  if (mode === "request" && !app && !options.has("--path")) throw new Error("Supply --path matching a gateway route.");
  const route = options.get("--path") ?? (mode === "transform" ? "/v1/messages" : "/");
  if (!/^\/(?!\/)/.test(route) || /[\\#\s]/.test(route) || new URL(route, "http://localhost").pathname !== route.split("?")[0]) {
    throw new Error("Use a local path starting with / without a host, fragment or parent segments.");
  }
  const method = options.get("--method")?.toUpperCase() ?? (mode === "transform" || options.has("--body") ? "POST" : "GET");
  if (!(app ? ["GET", "HEAD", "POST"] : ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]).includes(method)) {
    throw new Error("Unsupported method. See help plugin debug.");
  }
  if (mode !== "browser" && options.has("--body") && ["GET", "HEAD"].includes(method)) throw new Error("GET and HEAD cannot have a body.");
  if (app && options.has("--config")) throw new Error("application-v1 does not receive plugin config.");
  const body = options.has("--body") ? readJson(options.get("--body")!) : undefined;
  if (mode === "transform" && body !== undefined && !isObject(body)) throw new Error("Supply a JSON object for transform --body.");
  return { mode, method, path: route, body, headers, connector: options.get("--connector"),
    routedModel: options.get("--routed-model"), sessionId: options.get("--session-id"), tokenCount,
    fixture: options.has("--fixture") ? readJson(options.get("--fixture")!) : undefined };
}

export function debugPlugin(plugin: GatewayPluginConfig, options: Options, signal?: AbortSignal) {
  return prepareDebug(plugin, [options], false)(signal);
}

// Prepare the complete scenario before executing any trusted code.
export function prepareDebug(plugin: GatewayPluginConfig, inputs: Options[], testing: boolean) {
  const options = inputs[0];
  const steps = inputs.map(input => prepareStep(plugin, input));
  const timeout = Number(options.get("--timeout") ?? 10000);
  const config = options.has("--config") ? readObject(options.get("--config")!) : undefined;
  // Do not forward stored plugin settings, release history or a real app grant to a debug run.
  const { id, module, permissions, surfaces, runtime, apps, pages, integrity, coreGateway } = plugin;
  const isolated = { id, enabled: true, module, permissions, surfaces, runtime, apps, pages, integrity, coreGateway, config };
  return (signal?: AbortSignal) => withBrowserDebug(isolated, options, browser =>
    runChild({ plugin: isolated, steps, testing }, timeout, browser, signal));
}

async function runChild(request: DebugRequest, timeout: number, browser?: BrowserDebugCall, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const home = mkdtempSync(path.join(tmpdir(), "miwu-plugin-"));
  const started = Date.now();
  try {
    return await new Promise<object>((resolve, reject) => {
      // Reuse the bundled CLI even in a desktop-only install. Do not pass the
      // user's Node preloads, credentials, CLI bridge or provider environment.
      const separateGroup = process.platform !== "win32";
      const child = fork(path.resolve(process.argv[1]), [], {
        cwd: home, silent: true, execArgv: [], detached: separateGroup,
        env: {
          PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_PATH: process.env.NODE_PATH,
          HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home,
          MIWU_INTERNAL_HOME_DIR: home, MIWU_INTERNAL_APP_DATA_DIR: path.join(home, "app"),
          MIWU_INTERNAL_USER_DATA_DIR: path.join(home, "data"), MIWU_INTERNAL_PLUGIN_DEBUG_CHILD: "1",
          ELECTRON_RUN_AS_NODE: "1", NODE_NO_WARNINGS: "1"
        }
      });
      let logs = "";
      function capture(chunk: string) {
        logs = (logs + chunk).slice(-16384);
      }
      child.stdout!.setEncoding("utf8").on("data", capture);
      child.stderr!.setEncoding("utf8").on("data", capture);
      child.stdin!.end();
      let reply: DebugReply | undefined;
      let timedOut = false;
      function terminate() {
        // A CPU-bound application handler cannot react to an IPC disconnect.
        // On POSIX terminate the debug worker's dedicated process group.
        if (separateGroup && child.pid) {
          try { process.kill(-child.pid, "SIGKILL"); return; } catch { /* Worker may already be exiting. */ }
        }
        child.kill("SIGKILL");
      }
      const timer = setTimeout(() => {
        timedOut = true;
        terminate();
      }, timeout);
      signal?.addEventListener("abort", terminate, { once: true });
      function cleanup() {
        clearTimeout(timer);
        signal?.removeEventListener("abort", terminate);
      }
      child.on("error", error => {
        cleanup();
        if (child.pid && child.exitCode === null) child.kill("SIGKILL");
        reject(error);
      });
      child.on("message", (message: DebugReply & { kind?: string; seq: number; request: BrowserRequest }) => {
        if (message?.kind !== "browser") { reply = message; return; }
        const send = (data: object) => {
          if (child.connected) child.send({ kind: "browser-reply", seq: message.seq, ...data }, () => {});
        };
        if (!browser) return send({ error: "Browser debug access not granted." });
        void browser(message.request).then(value => send({ value }), error => send({ error: error.message }));
      });
      child.once("exit", (code, signal) => {
        cleanup();
        const error = timedOut ? "Plugin debug timed out after " + timeout + " ms." :
          reply?.error ?? (code !== 0 || !reply?.result ? "Plugin worker exited unexpectedly (" + (signal ?? code) + ")." : undefined);
        const output = cleanDiagnostic(logs.trim());
        if (error) reject(new CliError(timedOut ? "TIMEOUT" : "PLUGIN_FAILED", cleanDiagnostic(error) + (output ? "\n" + output : "")));
        else resolve({ ...reply!.result, logs: output, durationMs: Date.now() - started });
      });
      child.send(request);
    });
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function runPluginDebugChild() {
  process.once("disconnect", () => process.exit(1));
  process.once("message", async (input: DebugRequest) => {
    let reply: DebugReply;
    if (input.plugin.browserGrant) {
      let seq = 0;
      const pending = new Map<number, (message: { error?: string; value?: unknown }) => void>();
      process.on("message", (message: { kind: string; seq: number }) => {
        if (message.kind === "browser-reply") {
          pending.get(message.seq)?.(message as { error?: string; value?: unknown });
          pending.delete(message.seq);
        }
      });
      setPluginBrowserFactory(() => ({
        call: request => new Promise((resolve, reject) => {
          pending.set(++seq, msg => msg.error ? reject(Error(msg.error)) : resolve(msg.value));
          process.send!({ kind: "browser", seq, request });
        }),
        dispose() { pending.clear(); }
      }));
    }
    try {
      reply = { result: await exercise(input) };
    } catch (error) {
      reply = { error: (error instanceof Error ? error.message : String(error)).slice(0, 4096) };
    }
    process.send!(reply, () => process.exit(reply.error ? 1 : 0));
  });
}

async function exercise(input: DebugRequest) {
  const { plugin } = input;
  const config = createDefaultAppConfig();
  config.plugins = [plugin];
  let stage = "setup";
  let failure: Error | undefined;
  let result: object | undefined;
  const fail = (error: unknown) => {
    const file = plugin.module;
    const frame = error instanceof Error && file && error.stack?.split("\n").find(line =>
      line.trimStart().startsWith("at ") && line.includes(file));
    const message = error instanceof Error ? error.message : String(error);
    failure ??= new Error(stage + " failed: " + message + (frame ? "\n" + frame : ""));
  };
  try {
    await pluginService.start(config, fail);
    const [status] = pluginService.getStatus();
    if (status?.state !== "loaded") throw new Error("Plugin " + plugin.id + " is " + status?.state + " in this runtime.");
    const results: object[] = [];
    for (const [i, step] of input.steps.entries()) {
      const { mode, method, path } = step;
      let current: object = { ...status, mode, coreProviderPlugins: pluginService.getCoreProviderPlugins().length,
        virtualModels: pluginService.getVirtualModelProfiles().length };
      stage = input.testing ? "step " + (i + 1) + " " + mode : mode;
      if (mode === "request") {
        const response = await probe({ ...step, plugin });
        if (!input.testing && response.status >= 400) throw new Error("HTTP " + response.status + " " + JSON.stringify(redact(response.body)).slice(0, 1000));
        current = { ...current, response };
      } else if (mode === "browser" || mode === "connector") {
        const connectorId = step.connector ?? "balance";
        const connector = pluginService.getProviderAccountConnector(plugin.id, connectorId);
        if (!connector) throw Error("No matching provider connector. Check --connector and the provider surface.");
        const account = await connector.resolve({
          config, provider: { name: "debug", models: [] }, now: new Date().toISOString(),
          connector: { type: "plugin", pluginId: plugin.id, connectorId, options: step.body },
          fetchProviderAccountJson: async () => {
            if (mode === "connector" && step.fixture !== undefined) return structuredClone(step.fixture);
            throw Error("No shared login data in debug. Use connector mode with a synthetic --fixture.");
          }
        });
        const meters = Array.isArray(account) ? account : account?.meters;
        if (!Array.isArray(meters)) throw Error("Expected a meter array or an account snapshot from the connector.");
        current = { ...current, meters,
          ...(!Array.isArray(account) && account ? { snapshot: account } : {}) };
      } else if (mode === "transform") {
        if (!status.transforms.length) throw new Error("No gateway request transform registered.");
        const transform = await pluginService.applyGatewayRequestTransforms({
          method, path: path.split("?")[0], url: "http://localhost" + path, requestId: randomUUID(),
          body: isObject(step.body) ? step.body : {}, headers: step.headers ?? {},
          routedModel: step.routedModel, sessionId: step.sessionId, tokenCount: step.tokenCount
        });
        current = { ...current, transform };
      }
      if (failure) break;
      results.push(current);
    }
    result = input.testing ? { steps: results } : results[0];
  } catch (error) {
    fail(error);
  } finally {
    stage = "stop";
    await pluginService.stop();
  }
  if (failure) throw failure;
  return result;
}

async function probe(input: DebugStep & { plugin: GatewayPluginConfig }) {
  const { plugin, path, method } = input;
  if (plugin.runtime === "application-v1") {
    // This URL is issued by startApplication. Never fetch a manifest URL.
    const app = pluginService.getApps().find(item => item.pluginId === plugin.id);
    if (!app || new URL(app.url).hostname !== "127.0.0.1") throw new Error("Missing local application backend.");
    return send(input, app.url + path.slice(1));
  }
  const route = pluginService.matchGatewayRoute(method, path.split("?")[0]);
  if (!route) throw new Error("No route matches " + method + " " + path + ". Run --mode setup to list registered routes.");
  const token = randomUUID();
  const server = createServer((req, res) => {
    if (req.headers["x-miwu-debug"] !== token || req.method !== method || req.url !== path) return res.writeHead(403).end();
    delete req.headers["x-miwu-debug"];
    void pluginService.handleGatewayRoute(route, req, res);
  });
  try {
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Local debug listener unavailable.");
    return await send(input, "http://127.0.0.1:" + address.port + path, token);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

async function send(input: DebugStep, url: string, token?: string) {
  const response = await fetch(url, {
    method: input.method, redirect: "manual", body: JSON.stringify(input.body),
    headers: { ...input.headers, ...(token ? { "x-miwu-debug": token } : {}), ...(input.body !== undefined ? { "content-type": "application/json" } : {}) }
  });
  const chunks: Buffer[] = [];
  let size = 0;
  if (response.body) {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 65536) {
        await reader.cancel();
        throw new Error("Debug response exceeds 64 KiB.");
      }
      chunks.push(Buffer.from(value));
    }
  }
  const text = Buffer.concat(chunks).toString();
  const contentType = response.headers.get("content-type");
  const body = contentType?.includes("json") && text ? JSON.parse(text) : text;
  return { method: input.method, path: input.path, status: response.status, headers: Object.fromEntries(response.headers), contentType, body };
}
