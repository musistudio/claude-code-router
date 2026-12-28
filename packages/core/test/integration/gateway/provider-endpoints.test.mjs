import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { parseProvidersForTest } from "@miwu/core/config/config";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import { compileRestaiRuntime } from "@miwu/core/gateway/core-runtime/restai";
import { providerEndpointCandidates } from "@miwu/core/providers/endpoints";
import { providerPresets } from "@miwu/core/providers/presets/index";
import { checkGatewayProviderConnectivity } from "@miwu/core/providers/probe";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import { standalone } from "./restai-standalone-fixture.mjs";

test("each preset default and optional protocol replays the verified URL after a configuration round trip", async t => {
  const fixtures = {
    openai_chat_completions: ["openai", { choices: [{ message: { role: "assistant", content: "ok" } }] }],
    openai_responses: ["openai-responses", { id: "resp_1", object: "response", status: "completed", output: [] }],
    anthropic_messages: ["anthropic", { type: "message", content: [{ type: "text", text: "ok" }] }],
    gemini_generate_content: ["gemini", { candidates: [{ content: { parts: [{ text: "ok" }] } }] }],
    gemini_interactions: ["gemini-interactions", { id: "demo", outputs: [{}] }]
  };
  const expected = new Map();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, String(url)]);
    const match = expected.get(String(url));
    return match ? Response.json(fixtures[match][1]) : Response.json({}, { status: 401 });
  });
  for (const preset of providerPresets) {
    expected.clear();
    calls.length = 0;
    const baseUrl = preset.endpoints[0].baseUrl;
    for (const ep of [...preset.endpoints, ...(preset.probeEndpoints ?? [])]) {
      const base = ep.baseUrl.replace(/\/+$/, "");
      const gemini = /\/v1(beta)?$/.test(base) ? base : base + "/v1beta";
      const urls = {
        openai_chat_completions: base + "/chat/completions", openai_responses: base + "/responses",
        anthropic_messages: base.replace(/\/v1$/, "") + "/v1/messages",
        gemini_generate_content: gemini + "/models/demo:generateContent", gemini_interactions: gemini + "/interactions"
      };
      for (const type of ep.protocols) expected.set(urls[type], type);
    }
    const candidates = providerEndpointCandidates(providerPresets, { baseUrl, presetId: preset.id });
    const report = await checkGatewayProviderConnectivity({ candidates, models: ["demo"], forceRefresh: true,
      protocols: [...expected.values()] });
    assert.deepEqual(calls.sort(), [...expected.keys()].map(url => ["POST", url]).sort(), preset.id);
    const Providers = parseProvidersForTest(JSON.parse(JSON.stringify([{
      name: preset.id, api_base_url: baseUrl, api_key: "fixture", models: ["demo"],
      capabilities: report.probe.capabilities, protocolDetectionMode: "auto"
    }])));
    const { routes } = compileRestaiRuntime({ ...createDefaultAppConfig(), Providers });
    for (const [url, type] of expected) {
      const [client] = fixtures[type];
      assert.equal(Providers[0].capabilities.find(c => c.type === type)?.endpoint, url, preset.id + " " + type);
      assert.ok(routes.some(r => r.client_protocol === client && r.upstream_protocol === client && r.upstream_url === url),
        preset.id + " " + url);
    }
  }
});

test("probed addresses survive reload and are used on the wire by managed and standalone gateways", async t => {
  const calls = [];
  const upstream = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { model } = JSON.parse(raw);
    calls.push([req.url, model]);
    res.setHeader("content-type", "application/json");
    if (req.url === (model === "b" ? "/tenant/chat/completions" : "/api/coding/paas/v4/chat/completions")) {
      res.end(JSON.stringify({ id: "chatcmpl-1", object: "chat.completion", model, created: 1,
        choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }));
    } else if (req.url === "/api/v1/responses") {
      res.end(JSON.stringify({ id: "resp_1", object: "response", status: "completed", model, output: [] }));
    } else if (req.url === "/google/v1/interactions") {
      res.end(JSON.stringify({ id: "interaction_1", status: "completed", outputs: [{ type: "text", text: "ok" }] }));
    } else if (req.url === "/google/v1beta/models/flash~demo:generateContent") {
      res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] }));
    } else if (req.url === (model === "a" ? "/api/anthropic/v1/messages" : "/tenant/messages")) {
      res.end(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model, stop_reason: "end_turn",
        content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }));
    } else {
      res.writeHead(404).end("{}");
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const origin = "http://127.0.0.1:" + upstream.address().port;
  const candidate = (prefix, protocol) => ({ baseUrl: origin + prefix, protocols: [protocol], source: "custom" });
  const capabilities = [];
  for (const model of ["a", "b"]) {
    const candidates = [
      candidate(model === "a" ? "/api/coding/paas/v4" : "/tenant", "openai_chat_completions"),
      candidate("/api/v1", "openai_responses"),
      candidate(model === "a" ? "/api/anthropic" : "/tenant", "anthropic_messages")
    ];
    const report = await checkGatewayProviderConnectivity({ apiKey: "fixture", candidates, models: [model], forceRefresh: true });
    assert.equal(report.probe.capabilities.length, 3);
    for (const cap of report.probe.capabilities) {
      const existing = capabilities.find(c => c.endpoint === cap.endpoint);
      if (existing) existing.models.push(model);
      else capabilities.push(structuredClone(cap));
    }
  }
  // Legacy provider-wide Chat plus a detected model override. Messages has
  // two disjoint scopes, so both representations are exercised on the wire.
  const defaultChat = capabilities.find(c => c.type === "openai_chat_completions" && c.models.includes("a"));
  delete defaultChat.models;
  delete defaultChat.source;
  const gemini = await checkGatewayProviderConnectivity({
    apiKey: "fixture", models: ["models/flash~demo"], forceRefresh: true,
    candidates: [candidate("/google", "gemini_generate_content"), candidate("/google", "gemini_interactions")]
  });
  assert.equal(gemini.probe.capabilities.length, 2);
  capabilities.push(...gemini.probe.capabilities);
  const saved = parseProvidersForTest(JSON.parse(JSON.stringify([{
    name: "vendor", api_base_url: origin + "/api/coding/paas/v4", api_key: "fixture", capabilities,
    models: ["a", "b", "models/flash~demo"], type: "openai_chat_completions", protocolDetectionMode: "auto"
  }])));
  const managed = await startRestai(saved);
  t.after(stopRestai);
  const native = await standalone(t, saved);
  for (const url of [managed, native.endpoint]) {
    calls.length = 0;
    for (const [path, model, expected] of [
      ["/v1/messages", "a", "/api/anthropic/v1/messages"],
      ["/v1/messages", "b", "/tenant/messages"],
      ["/v1/responses", "a", "/api/v1/responses"],
      ["/v1/chat/completions", "a", "/api/coding/paas/v4/chat/completions"],
      ["/v1/chat/completions", "b", "/tenant/chat/completions"]
    ]) {
      const body = path.endsWith("responses") ? { input: "ping" } : { max_tokens: 16, messages: [{ role: "user", content: "ping" }] };
      const response = await fetch(url + path, { method: "POST", signal: AbortSignal.timeout(5000),
        headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
        body: JSON.stringify({ ...body, model: "vendor/" + model }) });
      assert.equal(response.status, 200, await response.text());
      assert.deepEqual(calls.at(-1), [expected, model]);
    }
    const selector = "vendor/models/flash~demo";
    for (const [path, body, expected] of [
      ["/v1beta/interactions", { model: selector, input: "ping" }, "/google/v1/interactions"],
      ["/v1beta/models/" + encodeURIComponent(selector) + ":generateContent",
        { contents: [{ role: "user", parts: [{ text: "ping" }] }] }, "/google/v1beta/models/flash~demo:generateContent"]
    ]) {
      const response = await fetch(url + path, { method: "POST", signal: AbortSignal.timeout(5000),
        headers: { authorization: "Bearer test-miwu", "content-type": "application/json" }, body: JSON.stringify(body) });
      assert.equal(response.status, 200, await response.text());
      assert.equal(calls.at(-1)[0], expected);
    }
    assert.equal(calls.length, 7);
  }
});
