import { once } from "node:events";
import { createServer } from "node:http";
import { fixture } from "./tool-search-fixture.mjs";

export const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
export async function hosted(t, choose, configure) {
  const remote = [];
  const media = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    res.setHeader("content-type", "application/json");
    if (req.url.includes("/images/")) {
      media.push({ path: req.url, body, auth: req.headers.authorization });
      return res.end(JSON.stringify({ data: [{ b64_json: png }] }));
    }
    remote.push({ ...body, path: req.url, auth: req.headers.authorization });
    if (body.method === "notifications/initialized") return res.writeHead(202).end();
    const result = body.method === "tools/list" ? {
      nextCursor: body.params.cursor ? undefined : "next",
      tools: [body.params.cursor ? "delete_record" : "lookup"].map(name => ({
      name, description: "Inspect a local issue", annotations: { readOnlyHint: name === "lookup" },
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }
    })) } : body.method === "tools/call" ? { content: [{ type: "text", text: "issue-" + body.params.arguments.id }] }
      : { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "lab", version: "1" } };
    res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  const url = baseUrl + "/mcp";
  const settings = { mode: "off", webSearch: { provider: "brave" }, imageModel: "paint/pixel", remoteMcpServers: ["lab"] };
  let config;
  const api = await fixture(t, choose, [{ name: "lab", transport: "streamable-http", url, mode: "fusion", apiKey: "remote-key" }],
    settings, true, c => {
      c.profile.enabled = true;
      c.profile.profiles = ["antigravity", "codex", "claude-code"].map(agent =>
        ({ agent, id: agent, scope: "isolated", enabled: true, model: "mock/third", name: agent }));
      c.APIKEYS = c.profile.profiles.map(p => ({ id: "profile:" + p.id, key: "test-" + p.id, createdAt: new Date().toISOString() }));
      c.mediaTools.enabled = true;
      c.mediaTools.jobTimeoutMs = 5000;
      config = c;
      configure?.(c);
    }, [{ name: "paint", models: ["pixel", "gpt-image-1"], api_key: "image-secret",
      capabilities: [{ type: "openai_image_generations", baseUrl: baseUrl + "/v1", source: "manual" }] }]);
  return { ...api, config, remote, media, serverUrl: url, mcp: { type: "mcp", server_url: url, server_label: "lab", allowed_tools: ["lookup"] } };
}
export const methods = calls => calls.filter(c => c.method === "tools/call");
export const names = body => body.tools?.map(tool => tool.function.name);
export async function invoke(url, body, key = "test-miwu", path = "/v1/responses") {
  return fetch(url + path, { method: "POST", signal: AbortSignal.timeout(12000),
    headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify({ model: "mock/third", ...body }) });
}
