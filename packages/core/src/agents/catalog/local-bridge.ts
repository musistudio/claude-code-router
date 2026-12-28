import { checkPrivatePath } from "./managed/files";
import { museModels } from "./muse";
import { fxSettings } from "./fx";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { ClientConnection } from "../../contracts/agent-setup";

export type BridgeConfig = ClientConnection & { home: string; agent: "claude-science" | "muse" | "fx" };

// These clients cannot use a normal provider key or need a private discovery
// API. Only the launched process gets the random path. No upstream URL,
// credentials, cookies or headers from that process are passed through.
export async function startClientBridge(config: BridgeConfig) {
  const { agent, home, model, ids } = config;
  const secret = randomBytes(32).toString("hex");
  const prefix = "/" + secret;
  const route = agent === "fx" ? "/v1/chat/completions" : agent === "muse" ? "/v1/responses" : "/v1/messages";
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
  });
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const { model, ids, root, apiKey } = config;
    const path = req.url?.split("?")[0];
    if (req.headers.origin || req.headers.host !== address) return res.writeHead(403).end();
    if (req.method === "GET" && agent === "muse" && path === "/muse-code/models" && req.headers.authorization === "Bearer " + secret) {
      const data = museModels(ids);
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data }));
    }
    if (req.method === "GET" && agent === "claude-science" && path === prefix + "/v1/models") {
      const item = { id: "claude-miwu-1", type: "model", display_name: "Miwu · " + model };
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [item], has_more: false }));
    }
    const counting = agent === "claude-science" && path === prefix + "/v1/messages/count_tokens";
    if (req.method !== "POST" || !(path === prefix + route || counting)) return res.writeHead(404).end();

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024 * 1024) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (agent === "claude-science") body.model = model;
    if (!ids.includes(body.model)) return res.writeHead(403).end();
    const upstream = request(root + (counting ? "/v1/messages/count_tokens" : route), {
      method: "POST", headers: {
        authorization: "Bearer " + apiKey, "content-type": "application/json",
        ...(agent === "claude-science" && { "anthropic-version": "2023-06-01" })
      }
    }, reply => {
      res.writeHead(reply.statusCode ?? 502, { "content-type": reply.headers["content-type"] ?? "application/json" });
      reply.on("error", () => res.destroy());
      reply.pipe(res);
    });
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    res.once("close", () => upstream.destroy());
    upstream.end(JSON.stringify(body));
  }

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("Missing client bridge address.");
  const address = "127.0.0.1:" + bound.port;
  const base = "http://" + address + prefix;
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  const env: Record<string, string> = {};
  try {
    if (agent === "claude-science") {
      env.ANTHROPIC_BASE_URL = base;
    } else {
      const dir = join(home, agent === "fx" ? ".fx" : "muse");
      checkPrivatePath(home, join(dir, "settings.json"));
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const settings = agent === "fx" ? fxSettings(base, model, ids) : { schema_version: 1, model, endpoint_transport: { base_url: base + "/v1", auth: "bearer" } };
      writeFileSync(join(dir, "settings.json"), JSON.stringify(settings, null, 2) + "\n", { mode: 0o600 });
      if (agent === "fx") env.HOME = env.USERPROFILE = home;
      else {
        env.XDG_CONFIG_HOME = home;
        env.META_API_KEY = secret;
      }
    }
    return { env, close, unref: () => server.unref() };
  } catch (error) {
    close();
    throw error;
  }
}
