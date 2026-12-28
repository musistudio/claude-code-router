import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import { webSettings } from "./server-tools-fixture.mjs";

test("Responses WebSocket handles web tools on the pinned upstream connection", { timeout: 15000 }, async t => {
  const config = createDefaultAppConfig();
  const backend = await webSettings(t);
  config.toolHub.serverTools = backend.config;
  config.observability.requestLogs = true;
  const server = createServer();
  const wss = new WebSocketServer({ server });
  const frames = [];
  let connections = 0;
  wss.on("connection", socket => {
    connections++;
    socket.on("message", bytes => {
      const frame = JSON.parse(bytes.toString());
      frames.push(frame);
      const item = frames.length === 1
        ? { type: "function_call", id: "fc_1", call_id: "call_1", arguments: '{"query":"news"}', name: frame.tools[0].name }
        : { type: "message", id: "msg_1", role: "assistant", content: [{ type: "output_text", text: "done" }] };
      socket.send(JSON.stringify({ type: "response.output_item.done", output_index: 0, item }));
      socket.send(JSON.stringify({ type: "response.completed", response: {
        id: "resp_" + frames.length, status: "completed", store: false, model: "third", output: [item]
      } }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    await stopRestai();
    server.close();
  });
  const url = await startRestai([{ name: "mock", type: "openai_responses", api_key: "vendor", models: ["third"],
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1/responses" }], config);
  const ws = new WebSocket(url.replace(/^http/, "ws") + "/v1/responses", { headers: { authorization: "Bearer test-miwu" } });
  t.after(() => ws.terminate());
  await once(ws, "open");
  const events = [];
  const done = new Promise((resolve, reject) => {
    ws.on("message", bytes => {
      const event = JSON.parse(bytes.toString());
      events.push(event);
      if (event.type === "error") reject(new Error(bytes.toString()));
      if (event.type === "response.completed") resolve(event.response.output);
    });
    ws.on("close", () => reject(new Error("closed")));
  });
  ws.send(JSON.stringify({ type: "response.create", model: "mock/third", store: false, input: "news", tools: [{ type: "web_search" }] }));
  const output = await done;
  assert.deepEqual(output.map(item => item.type), ["web_search_call", "message"]);
  assert.doesNotMatch(JSON.stringify(events), /miwu_web_search/);
  assert.match(JSON.stringify(frames[1].input), /news-42/);
  assert.equal(backend.searches.length, 1);
  assert.equal(connections, 1);
});
