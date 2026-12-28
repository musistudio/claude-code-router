import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";

// The provider knows only ordinary Chat Completions function calls.
export async function fixture(t, choose, servers = [], serverTools, discovery = true, configure, extraProviders = []) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    calls.push(body);
    const [name, args] = choose(body, calls.length);
    const call = { id: "call_" + calls.length, type: "function", function: { name, arguments: JSON.stringify(args) } };
    const base = { id: "chatcmpl_" + calls.length, model: body.model, created: 1700000000 };
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const [delta, finish_reason] of name ? [
        [{ role: "assistant", tool_calls: [{ index: 0, ...call, function: { name, arguments: "" } }] }, null],
        [{ tool_calls: [{ index: 0, function: { arguments: call.function.arguments } }] }, null],
        [{}, "tool_calls"]
      ] : [[{ role: "assistant", content: "done" }, null], [{}, "stop"]]) res.write("data: " + JSON.stringify({ ...base, object: "chat.completion.chunk",
        choices: [{ index: 0, delta, finish_reason }] }) + "\n\n");
      res.end("data: [DONE]\n\n");
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ...base, object: "chat.completion",
        choices: [{ index: 0, message: name ? { role: "assistant", content: null, tool_calls: [call] } : { role: "assistant", content: "done" }, finish_reason: name ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 8, total_tokens: 18 } }));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { await stopRestai(); server.closeAllConnections(); server.close(); });
  const config = createDefaultAppConfig();
  config.agent.mcpServers = servers;
  config.toolHub.enabled = discovery;
  config.toolHub.maxTools = 1;
  if (serverTools) config.toolHub.serverTools = serverTools;
  config.observability.requestLogs = true;
  configure?.(config);
  const url = await startRestai([{ name: "mock", type: "openai_chat_completions", api_key: "test",
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1", models: ["third", "gpt-5.4", "claude-sonnet-4-6"], supportsDeferredTools: false }, ...extraProviders], config);
  async function post(path, body) {
    const response = await fetch(url + "/v1/" + path, { method: "POST", signal: AbortSignal.timeout(10000),
      headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
      body: JSON.stringify({ model: "mock/third", ...body }) });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    return body.stream ? text : JSON.parse(text);
  }
  return { post, calls, url };
}
