import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { parseProvidersForTest } from "@miwu/core/config/config.ts";
import { checkGatewayProviderConnectivity } from "@miwu/core/providers/probe.ts";
import { providerProtocolForClientProtocol, toCoreGatewayProviders } from "@miwu/core/providers/runtime-topology.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";

test("inference results survive config loading and select the verified path per model", async t => {
  const calls = [];
  const upstream = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { model } = JSON.parse(raw);
    calls.push([req.url, model]);
    res.setHeader("content-type", "application/json");
    if (model === "chat-only" && req.url === "/v1/chat/completions") {
      res.end(JSON.stringify({ model, object: "chat.completion", id: "chat-1",
        choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }));
    } else if (model === "messages-only" && req.url === "/messages") {
      res.end(JSON.stringify({ model, type: "message", id: "msg-1", role: "assistant", stop_reason: "end_turn",
        content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }));
    } else {
      res.writeHead(404);
      res.end(JSON.stringify({ error: { message: "Unknown route" } }));
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  t.after(async () => {
    await stopRestai();
    upstream.closeAllConnections();
    upstream.close();
  });
  const baseUrl = "http://127.0.0.1:" + upstream.address().port;
  const models = ["chat-only", "messages-only"];
  const report = await checkGatewayProviderConnectivity({
    apiKey: "test", candidates: [{ baseUrl, source: "custom", protocols: ["openai_chat_completions", "anthropic_messages"] }],
    models, forceRefresh: true
  });
  assert.equal(report.passed.length, 2);
  const providers = parseProvidersForTest([{ name: "Mixed", api_base_url: baseUrl, api_key: "test",
    type: "anthropic_messages", models, capabilities: report.probe.capabilities }]);
  assert.equal(providerProtocolForClientProtocol(providers[0], "anthropic_messages", "chat-only"), "openai_chat_completions");
  assert.equal(providerProtocolForClientProtocol(providers[0], "anthropic_messages", "unknown"), undefined);
  assert.deepEqual(toCoreGatewayProviders(providers[0]).map(p => p.models), [["chat-only"], ["messages-only"]]);
  const config = createDefaultAppConfig();
  config.Router.fallback = { mode: "off", models: [], retryCount: 0 };
  config.observability = { ...config.observability, requestLogs: false, agentAnalysis: false };
  const gateway = await startRestai(providers, config);
  calls.length = 0;
  for (const model of models) {
    const r = await fetch(gateway + "/v1/messages", {
      method: "POST",
      headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
      body: JSON.stringify({ model: "Mixed/" + model, max_tokens: 16, messages: [{ role: "user", content: "hi" }] })
    });
    assert.equal(r.status, 200, await r.text());
  }
  assert.deepEqual(calls, [["/v1/chat/completions", "chat-only"], ["/messages", "messages-only"]]);
});
