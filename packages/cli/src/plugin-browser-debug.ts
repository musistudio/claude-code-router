import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { GatewayPluginConfig } from "@miwu/core/contracts/app";
import { browserGrant, type BrowserEvent, type BrowserRequest } from "@miwu/core/contracts/plugin-browser";
import { pluginBrowserDebug, owner } from "./management-client";
import { isObject, readJson } from "./inputs";
import type { Options } from "./edits";

export type BrowserDebugCall = (request: BrowserRequest) => Promise<unknown>;

export async function withBrowserDebug(plugin: GatewayPluginConfig, options: Options,
    run: (call?: BrowserDebugCall) => Promise<object>) {
  const source = options.get("--browser");
  const file = options.get("--screenshot");
  if (!source) {
    if (file || options.get("--mode") === "browser") throw Error("Supply --browser fixture or --browser '[\"https://example.org\"]'.");
    return run();
  }
  if (!plugin.permissions?.includes("browser")) throw Error("Declare browser in the plugin permissions before debugging.");
  if (owner() !== "desktop") throw Error("Open miwu Desktop to debug browser plugins.");
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(`<!doctype html><title>miwu browser fixture</title><h1>Test account</h1>
      <input id="query" aria-label="Query"><button id="refresh">Refresh</button>
      <p>Balance <strong id="balance">42.50</strong> <span id="unit">USD</span></p>
      <output id="result"></output><script>
      document.querySelector('#refresh').onclick = () => {
        document.querySelector('#result').textContent = document.querySelector('#query').value;
      };
      </script>`);
  });
  let token: string | undefined;
  try {
    let origins: unknown;
    if (source === "fixture") {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (!address || typeof address === "string") throw Error("Could not start the browser fixture.");
      const url = "http://127.0.0.1:" + address.port;
      origins = [url];
      plugin.config = { ...(isObject(plugin.config) ? plugin.config : {}), url };
    } else origins = readJson(source);
    const grant = browserGrant({ origins, screenshots: !!file, network: true });
    plugin.browserGrant = grant;
    token = await pluginBrowserDebug("start", plugin.id, grant) as string;
    const network: BrowserEvent[] = [];
    let screenshot: string | undefined;
    const opened = new Set<string>();
    let lastOperation: string | undefined;
    const rpc: BrowserDebugCall = request => {
      lastOperation = request.op;
      if (source === "fixture" && request.op === "open") {
        const options = request.args[0];
        if (isObject(options) && options.url === "fixture") {
          request = { ...request, args: [{ ...options, url: grant.origins[0] }] };
        }
      }
      return pluginBrowserDebug("call", token!, request);
    };
    async function inspect(page: string) {
      const events = await rpc({ op: "network", page, args: [] }) as BrowserEvent[];
      network.push(...events.slice(0, 100 - network.length));
      if (file && !screenshot) {
        const png = await rpc({ op: "screenshot", page, args: [] }) as string;
        writeFileSync(path.resolve(file), Buffer.from(png, "base64"), { flag: "wx", mode: 0o600 });
        screenshot = path.resolve(file);
      }
    }
    const result = await run(async request => {
      if (request.op === "close" && request.page && opened.delete(request.page)) await inspect(request.page);
      const value = await rpc(request);
      if (request.op === "open" && typeof value === "string") opened.add(value);
      return value;
    }).catch(error => {
      if (lastOperation && error instanceof Error && error.message.startsWith("Plugin debug timed out")) {
        throw Error(error.message + " Last browser operation: " + lastOperation + ".");
      }
      throw error;
    });
    for (const page of opened) await inspect(page);
    if (file && !screenshot) throw Error("No browser page was opened for the requested screenshot.");
    return { ...result, browser: { session: "temporary", network, screenshot } };
  } finally {
    if (token) await pluginBrowserDebug("stop", token).catch(() => undefined);
    if (server.listening) { server.close(); server.closeAllConnections(); }
  }
}
