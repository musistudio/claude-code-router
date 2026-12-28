import assert from "node:assert/strict";
import test from "node:test";
import { providerPresets } from "@miwu/core/providers/presets/index";
import { parseUniversalProviderInput } from "@miwu/core/providers/quick-import";
import { providerEndpointCandidates, rebaseProviderCapabilities, resolveProviderEndpoints } from "@miwu/core/providers/endpoints";
import { probeGatewayProvider } from "@miwu/core/providers/probe";
import { normalizeProviderBaseUrl } from "@miwu/core/providers/url";

const chat = "openai_chat_completions";
const messages = "anthropic_messages";
const responses = "openai_responses";

function addresses(baseUrl, options = {}) {
  return providerEndpointCandidates(providerPresets, { baseUrl, ...options })
    .flatMap(c => c.protocols.map(protocol => [protocol, normalizeProviderBaseUrl(c.baseUrl, protocol)]))
    .sort();
}

for (const [host, name] of [["open.bigmodel.cn", "zhipu-cn"], ["api.z.ai", "zai-global"]]) {
  const root = "https://" + host + "/api";
  const shared = [[messages, root + "/anthropic"], [responses, root + "/v1"]];
  for (const [plan, path] of [["general", "/paas/v4"], ["coding", "/coding/paas/v4"]]) {
    const base = root + path;
    test(name + " " + plan + " imports use the correct Chat billing path", () => {
      const expected = [[chat, base], ...shared].sort();
      for (const input of [base + "/", base + "/chat/completions", "curl " + base + "/chat/completions",
        "OPENAI_BASE_URL=" + base, JSON.stringify({ baseUrl: base })]) {
        const draft = parseUniversalProviderInput(input, providerPresets);
        assert.equal(draft.matchedPreset.id, name + "-" + plan);
        assert.deepEqual(addresses(draft.baseUrl), expected);
      }
      assert.deepEqual(addresses(root + "/anthropic", { presetId: name + "-" + plan }), expected);
    });
  }
  test(name + " shared compatibility addresses do not select a Chat billing path", () => {
    for (const url of [root + "/anthropic/v1/messages", root + "/v1/responses", root + "/v1"]) {
      const parsed = parseUniversalProviderInput(url, providerPresets);
      assert.equal(parsed.matchedPreset, undefined);
      assert.equal(parsed.protocol, url.endsWith("/messages") ? messages : responses);
      assert.deepEqual(addresses(url), shared.slice().sort());
    }
  });
}

test("each named and regional endpoint stays on the user's original origin", () => {
  for (const [host, api, anthropic] of [
    ["api.deepseek.com", "", "/anthropic"], ["dashscope.aliyuncs.com", "/compatible-mode/v1", "/apps/anthropic"],
    ["dashscope-intl.aliyuncs.com", "/compatible-mode/v1", "/apps/anthropic"],
    ["my-workspace.eu-central-1.maas.aliyuncs.com", "/compatible-mode/v1", "/apps/anthropic"],
    ["api.moonshot.ai", "/v1", "/anthropic"], ["api.moonshot.cn", "/v1", "/anthropic"],
    ["api.minimax.io", "/v1", "/anthropic"], ["api.minimaxi.com", "/v1", "/anthropic"],
    ["openrouter.ai", "/api/v1", "/api"], ["api.xiaomimimo.com", "/v1", "/anthropic"],
    ["opencode.ai", "/inference/go/openai/v1", "/inference/go/anthropic"]
  ]) {
    const origin = "https://" + host;
    const expected = [[chat, origin + api], [responses, origin + api], [messages, origin + anthropic]].sort();
    assert.deepEqual(addresses(origin + api), expected);
    assert.deepEqual(addresses(origin + anthropic + "/v1/messages"), expected);
  }
  assert.deepEqual(addresses("https://coding.dashscope.aliyuncs.com/v1"), [
    [messages, "https://coding.dashscope.aliyuncs.com/apps/anthropic"],
    [chat, "https://coding.dashscope.aliyuncs.com/v1"]
  ]);
  assert.deepEqual(addresses("https://generativelanguage.googleapis.com/v1beta/openai"),
    [[chat, "https://generativelanguage.googleapis.com/v1beta/openai"]]);
  assert.deepEqual(addresses("https://api.deepseek.com/v1/chat/completions"), [
    [messages, "https://api.deepseek.com/anthropic"], [chat, "https://api.deepseek.com/v1"],
    [responses, "https://api.deepseek.com"]
  ]);
  assert.equal(addresses("https://generativelanguage.googleapis.com/v1beta").length, 2);
  assert.equal(addresses("https://infistar.ai/v1").length, 5);
});

test("overrides, private prefixes, different ports and unrelated domains cannot inherit preset targets", () => {
  const old = "https://open.bigmodel.cn/api/coding/paas/v4";
  for (const baseUrl of ["https://open.bigmodel.cn/tenant", "https://open.bigmodel.cn:8443/api/paas/v4",
    "https://proxy.example/api/paas/v4", "https://open.bigmodel.cn.example/api/paas/v4", "http://open.bigmodel.cn/api/paas/v4"]) {
    assert.equal(resolveProviderEndpoints(providerPresets, { baseUrl, presetId: "zhipu-cn-coding" }).preset, undefined);
    const [candidate] = providerEndpointCandidates(providerPresets, { baseUrl, presetId: "zhipu-cn-coding" });
    assert.equal(candidate.baseUrl, baseUrl);
    assert.equal(candidate.source, "custom");
    assert.equal(candidate.protocols.length, 5);
  }
  const caps = [{ type: messages, baseUrl: "https://open.bigmodel.cn/api/anthropic",
    endpoint: "https://open.bigmodel.cn/api/anthropic/v1/messages", source: "detected", models: ["a"] }];
  assert.deepEqual(rebaseProviderCapabilities(providerPresets, caps, old, "https://proxy.example/v1"),
    [{ type: messages, baseUrl: "https://proxy.example", source: "preset", models: ["a"] }]);
  assert.deepEqual(rebaseProviderCapabilities(providerPresets, caps, old, old + "/"), caps);
});

test("model overrides win during rechecks and catalogs include both scoped and default paths", async t => {
  const baseUrl = "https://relay.example/v1";
  const capabilities = [{ type: messages, baseUrl: "https://relay.example" }, {
    type: messages, source: "detected", baseUrl: "https://relay.example/tenant",
    endpoint: "https://relay.example/tenant/messages", models: ["b"]
  }];
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, new URL(url).pathname]);
    return Response.json(init.method === "GET" ? { data: [{ id: "demo" }] } : { type: "message", content: [] });
  });
  const request = { baseUrl, capabilities, models: ["a", "b"], protocols: [messages], forceRefresh: true };
  await probeGatewayProvider(request);
  assert.deepEqual(calls.sort(), [["POST", "/tenant/messages"], ["POST", "/v1/messages"]]);
  calls.length = 0;
  await probeGatewayProvider({ ...request, mode: "models" });
  assert.deepEqual(calls.sort(), [["GET", "/tenant/v1/models"], ["GET", "/v1/models"]]);
});

test("model discovery carries tenant headers and never sends inference, even across presets", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, new URL(url).pathname, new Headers(init.headers).get("x-tenant")]);
    return Response.json({ data: [{ id: "demo" }] });
  });
  const result = await probeGatewayProvider({ baseUrl: "https://open.bigmodel.cn/api/paas/v4", mode: "models",
    models: ["demo"], extraHeaders: { "X-Tenant": "local" }, forceRefresh: true });
  assert.deepEqual(result.models, ["demo"]);
  assert.deepEqual(result.capabilities, []);
  assert.ok(calls.some(([, path]) => path === "/api/anthropic/v1/models"));
  assert.ok(calls.every(([method, , tenant]) => method === "GET" && tenant === "local"));
  calls.length = 0;
  await probeGatewayProvider({ baseUrl: "https://api.moonshot.ai/v1", mode: "models", forceRefresh: true });
  assert.deepEqual(calls.map(([, path]) => path), ["/v1/models", "/anthropic/v1/models"]);
  calls.length = 0;
  const go = "https://opencode.ai/inference/go";
  assert.deepEqual(addresses(go + "/v1/models"), addresses(go + "/anthropic"));
  await probeGatewayProvider({ baseUrl: go + "/anthropic", mode: "models", forceRefresh: true });
  assert.deepEqual(calls.map(([method, path]) => [method, path]), [["GET", "/inference/go/v1/models"]]);
});

test("direct probes respect the protocol plan with discovery disabled and never guess a shared billing path", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(String(url));
    return Response.json({ error: { message: "Unauthorized" } }, { status: 401 });
  });
  const input = { models: ["demo"], skipModelDiscovery: true, forceRefresh: true };
  const baseUrl = "https://open.bigmodel.cn/api";
  await probeGatewayProvider({ ...input, baseUrl: baseUrl + "/paas/v4", protocols: [messages, responses] });
  assert.deepEqual(calls, [baseUrl + "/anthropic/v1/messages", baseUrl + "/v1/responses"]);
  calls.length = 0;
  const report = await probeGatewayProvider({ ...input, baseUrl: baseUrl + "/anthropic", protocols: [chat] });
  assert.deepEqual(calls, []);
  assert.deepEqual(report.capabilities, []);
});
