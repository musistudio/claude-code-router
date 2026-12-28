import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { acceptGatewayBridge } from "@miwu/core/gateway/core-runtime/restai-public.ts";
import { simulate } from "@miwu/core/recipes/service.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import { standalone } from "./restai-standalone-fixture.mjs";

async function mock(t, failureStatus = () => 429) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const body = JSON.parse(Buffer.concat(parts));
    calls.push({ headers: req.headers, body, url: req.url });
    if (req.headers.authorization === "Bearer stall") return;
    const failed = ["Bearer exhausted", "Bearer spent"].includes(req.headers.authorization);
    res.writeHead(failed ? failureStatus() : 200, { "content-type": "application/json", "retry-after": "0.01" });
    res.end(JSON.stringify(failed ? { error: { message: "quota" } } : {
      id: "chatcmpl_public", object: "chat.completion", model: body.model, created: 1,
      choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, prompt_tokens_details: { cached_tokens: 5 }, completion_tokens: 3, total_tokens: 15 }
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const provider = { name: "C", models: ["demo"], api_key: "vendor", type: "openai_chat_completions",
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1" };
  return { calls, provider, port: server.address().port };
}

const post = (base, key, model = "C/demo", path = "/v1/chat/completions", extra = {}) =>
  fetch(base + path, {
    method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json",
      "x-miwu-host-token": "forged", "x-miwu-peer": "127.0.0.2", "x-miwu-field-authorization": "forged",
      "x-custom-probe": "ok", "x-api-key": "other", cookie: "secret" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "你好" }], max_tokens: 100, ...extra }),
    signal: AbortSignal.timeout(5000)
  });

test("public Rust listener dispatches once and routes constrained keys and non-text requests through the plugin host", async t => {
  const { calls, provider } = await mock(t);
  const config = createDefaultAppConfig();
  config.APIKEYS = [{ id: "constrained", key: "limited", limits: { maxRequests: 1, windowMs: 86400000 } }];
  const url = await startRestai([provider], config);
  t.after(stopRestai);
  for (const path of ["/v1/chat/completions", "/v1/messages"]) {
    const r = await post(url, "test-miwu", "C/demo", path);
    assert.equal(r.headers.get("x-miwu-engine"), "restai");
    assert.equal(r.status, 200, await r.text());
  }
  const special = await post(url, "test-miwu", "C/demo", "/v1/chat/completions", { tools: [] });
  assert.equal(special.status, 200, await special.text());
  assert.equal(special.headers.get("x-miwu-engine"), null);
  assert.equal((await post(url, "limited")).status, 200);
  assert.equal((await post(url, "limited")).status, 429);
  assert.equal((await post(url, "wrong")).status, 401);
  assert.equal(calls.length, 4);
  for (const { headers, body } of calls) {
    assert.equal(body.model, "demo");
    assert.equal(headers.authorization, "Bearer vendor");
    assert.equal(headers["x-custom-probe"], "ok");
    for (const name of ["x-miwu-host-token", "x-miwu-peer", "x-miwu-field-authorization", "x-api-key", "cookie"])
      assert.equal(headers[name], undefined);
  }
});

test("MCP discovery does not disable native text routing", async t => {
  const { provider } = await mock(t);
  const config = createDefaultAppConfig();
  config.toolHub.enabled = true;
  config.toolHub.browserAutomation = true;
  config.agent.mcpServers = [{ name: "rare", mode: "deferred", command: "unused", transport: "stdio" }];
  const url = await startRestai([provider], config);
  t.after(stopRestai);
  const response = await post(url, "test-miwu", "C/demo", "/v1/chat/completions");
  assert.equal(response.status, 200, await response.text());
  assert.equal(response.headers.get("x-miwu-engine"), "restai");
});

test("private plugin bridge rejects forged callers and removes internal credentials before hooks", () => {
  const req = { headers: { "x-miwu-peer": "192.0.2.5", "x-miwu-host-token": "secret" },
    rawHeaders: ["Host", "example", "X-MIWU-Host-Token", "secret", "X-MIWU-Peer", "192.0.2.5"], socket: {} };
  assert.equal(acceptGatewayBridge(req, "forged"), false);
  assert.equal(acceptGatewayBridge(req, "secret"), true);
  assert.equal(req.socket.remoteAddress, "192.0.2.5");
  assert.deepEqual(req.headers, {});
  assert.deepEqual(req.rawHeaders, ["Host", "example"]);
});

test("native gateway enforces expiration and model limits, flushes usage and never opens Agent files", async t => {
  const { calls, provider } = await mock(t);
  const { dir, endpoint, stop } = await standalone(t, [{ ...provider, models: ["demo", "hidden"] }], {
    APIKEYS: [
      { id: "expired", key: "old", expiresAt: "2020-01-01T00:00:00Z" },
      { id: "limited", key: "single", availableModels: ["C/demo"], limits: { maxRequests: 1, windowMs: 86400000 } }
    ]
  });
  assert.equal((await post(endpoint, "old")).status, 401);
  assert.equal((await post(endpoint, "single", "C/hidden")).status, 403);
  assert.equal((await post(endpoint, "single")).status, 200);
  assert.equal((await post(endpoint, "single")).status, 429);
  assert.equal((await post(endpoint, "test-miwu", "demo", "/miwu/0")).status, 404);
  assert.equal(calls.length, 1);
  await stop();
  const db = new DatabaseSync(join(dir, "usage.sqlite"), {readOnly:true});
  try {
    const rows = db.prepare("SELECT * FROM usage_events").all();
    assert.equal(rows.length, 1);
    const r = rows[0];
    assert.deepEqual([r.client,r.model,r.provider,r.status_code,r.input_tokens,r.cache_read_tokens,r.output_tokens,r.total_tokens],
      ["limited","demo","C",200,7,5,3,15]);
  } finally { db.close(); }
  assert.deepEqual((await readdir(dir)).filter(name => !name.startsWith("usage.sqlite")), ["gateway.json"]);
});

test("standalone uses the configured proxy, rotates credentials and applies provider hooks after conversion", async t => {
  const { calls, port, provider } = await mock(t);
  const { endpoint } = await standalone(t, [{ ...provider, baseUrl: "http://upstream.invalid/v1",
    credentials: [{ apiKey: "vendor", priority: 2 }, { apiKey: "exhausted", priority: 1 }],
    extraHeaders: { "x-provider-probe": "set" }, extraBody: { tag: "set" } }], {
      proxy: { upstream: { mode: "custom", custom: { server: "127.0.0.1", port, username: "u", password: "p@ss" } } }
    });
  const r = await post(endpoint, "test-miwu", "C/demo", "/v1/messages");
  assert.equal(r.status, 200, await r.text());
  assert.equal(r.headers.get("x-miwu-fallback-attempts"), null);
  assert.deepEqual(calls.map(c => c.headers.authorization), ["Bearer exhausted", "Bearer vendor"]);
  for (const c of calls) {
    assert.equal(c.url, "http://upstream.invalid/v1/chat/completions");
    assert.equal(c.headers["proxy-authorization"], "Basic " + Buffer.from("u:p@ss").toString("base64"));
    assert.equal(c.headers["x-provider-probe"], "set");
    assert.equal(c.body.tag, "set");
  }
});

test("all SDK key headers authorize the same route without exposing caller secrets", async t => {
  const { calls, provider } = await mock(t);
  const { endpoint } = await standalone(t, [provider]);
  const names = ["authorization", "x-api-key", "api-key", "x-goog-api-key", "x-mcp-key", "x-codex-access-token"];
  for (const name of names) {
    const response = await fetch(endpoint + "/v1/chat/completions", {
      method: "POST", headers: { [name]: name === "authorization" ? "Bearer test-miwu" : "test-miwu", "content-type": "application/json" },
      body: JSON.stringify({ model: "demo", messages: [{role:"user", content:"test"}] })
    });
    assert.equal(response.status, 200, await response.text());
    assert.equal(calls.at(-1).headers.authorization, "Bearer vendor");
    assert.doesNotMatch(JSON.stringify(calls.at(-1).headers), /test-miwu/);
  }
  assert.equal(calls.length, names.length);
});

test("native model-chain deduplicates the primary and does not bypass model permissions", async t => {
  const { calls, provider } = await mock(t);
  const { endpoint } = await standalone(t, [{ ...provider, api_key: "exhausted" }, { ...provider, name: "B" }], {
    Router: { fallback: {mode:"model-chain", models:["C/demo","c,DEMO","B/demo"]} },
    APIKEYS: [{ key: "primary-only", id:"restricted", availableModels: ["C/demo"] }]
  });
  assert.equal((await post(endpoint, "primary-only", "b,DEMO")).status, 403);
  assert.equal((await post(endpoint, "primary-only")).status, 429);
  assert.equal(calls.length, 1);
  assert.equal((await post(endpoint, "test-miwu")).status, 200);
  assert.deepEqual(calls.map(c => c.headers.authorization),["Bearer exhausted","Bearer exhausted","Bearer vendor"]);
});

test("standalone applies the upstream timeout before continuing to the next model", async t => {
  const { calls, provider } = await mock(t);
  const { endpoint } = await standalone(t, [{ ...provider, api_key: "stall" }, { ...provider, name: "B" }], {
    API_TIMEOUT_MS: 2000, Router: { fallback: { mode: "model-chain", models: ["B/demo"] } }
  });
  const result = await post(endpoint, "test-miwu");
  assert.equal(result.status, 200, await result.text());
  assert.equal(result.headers.get("x-miwu-fallback-failures"), "504");
  assert.equal(result.headers.get("x-miwu-fallback-attempts"), "2");
  assert.equal(result.headers.get("x-miwu-fallback-model"), "B/demo");
  assert.deepEqual(calls.map(c => c.headers.authorization), ["Bearer stall", "Bearer vendor"]);
});

test("native retry honors the configured retry count", async t => {
  const { calls, provider } = await mock(t);
  const { endpoint } = await standalone(t, [{ ...provider, api_key: "exhausted" }], {
    Router: {fallback:{mode:"retry",retryCount:2}}
  });
  const result = await post(endpoint, "test-miwu");
  assert.equal(result.status, 429);
  assert.equal(result.headers.get("x-miwu-fallback-attempts"), "3");
  assert.equal(result.headers.get("x-miwu-fallback-failures"), "429,429");
  assert.equal(result.headers.get("x-miwu-fallback-delays-ms"), "10,10");
  assert.equal(result.headers.get("x-miwu-fallback-model"), "C/demo");
  assert.equal(calls.length, 3);
});

test("simulation, native and host routing match partial array elements recursively", async t => {
  const { calls, provider } = await mock(t);
  const config = createDefaultAppConfig();
  config.APIKEYS = [{ id: "host-only", key: "host-only", limits: { rpm: 100 } }];
  config.Router.rules = [{
    id: "user", name: "user", type: "condition", enabled: true,
    condition: { left: "request.body.messages", operator: "contains", right: '{"role":"user","content":[{"type":"text"}]}' },
    rewrites: [{ key: "request.body.model", operation: "set", value: "B/demo" }]
  }];
  const endpoint = await startRestai([provider, { ...provider, name: "B", api_key: "backup" }], config);
  t.after(stopRestai);
  const part = { type: "text", text: "hello" };
  for (const [role, content, expected] of [
    ["user", [part], "B"],
    ["user", [part, part], "C"],
    ["assistant", [part], "C"]
  ]) {
    const messages = [{ role, content }];
    const path = "/v1/chat/completions";
    const preview = await simulate(config, { action: "simulate", path, body: { messages, model: "C/demo" } });
    assert.equal(preview.model, expected + "/demo");
    for (const key of ["test-miwu", "host-only"]) {
      const res = await post(endpoint, key, "C/demo", path, { messages });
      assert.equal(res.status, 200, await res.text());
      assert.equal(res.headers.get("x-miwu-engine"), key === "test-miwu" ? "restai" : null);
      assert.equal(calls.at(-1).headers.authorization, expected === "B" ? "Bearer backup" : "Bearer vendor");
    }
  }
});

for (const requestLogs of [false, true]) {
  test("legacy and mixed-case selectors work with requestLogs=" + requestLogs, async t => {
    const { calls, provider } = await mock(t);
    const config = createDefaultAppConfig();
    config.observability.requestLogs = requestLogs;
    const endpoint = await startRestai([provider], config);
    t.after(stopRestai);
    for (const model of ["C/demo", "C,demo", "c/demo", "C/DEMO", "  c , DEMO  "]) {
      const res = await post(endpoint, "test-miwu", model);
      assert.equal(res.status, 200, model + " " + await res.text());
      if (requestLogs) assert.equal(res.headers.get("x-miwu-engine"), "restai");
      assert.equal(calls.at(-1).body.model, "demo");
    }
    assert.equal(calls.length, 5);
  });
}

test("case folding preserves exact matches and rejects ambiguous bare selectors", async t => {
  const { calls, provider } = await mock(t);
  const { endpoint } = await standalone(t, [
    provider, { ...provider, name: "B", models: ["DEMO"], api_key: "backup" }
  ]);
  assert.equal((await post(endpoint, "test-miwu", "demo")).status, 200);
  assert.equal((await post(endpoint, "test-miwu", "DEMO")).status, 200);
  assert.equal((await post(endpoint, "test-miwu", "DeMo")).status, 400);
  assert.deepEqual(calls.map(c => c.headers.authorization), ["Bearer vendor", "Bearer backup"]);
});

test("both gateways apply explicit model flags before provider defaults", async t => {
  const { calls, provider } = await mock(t);
  const config = createDefaultAppConfig();
  config.APIKEYS = [{ id: "host-only", key: "host-only", limits: { rpm: 100 } }];
  const endpoint = await startRestai([{
    ...provider, models: ["demo", "other"],
    forwardThinkingParameters: false, supportsDeferredTools: true,
    modelMetadata: { demo: { forwardThinkingParameters: true, supportsDeferredTools: false } }
  }, {
    ...provider, name: "B", models: ["demo", "other"],
    forwardThinkingParameters: true, supportsDeferredTools: false,
    modelMetadata: { demo: { forwardThinkingParameters: false, supportsDeferredTools: true } }
  }], config);
  t.after(stopRestai);
  const thinking = { type: "enabled" };
  const tools = [{ type: "function", function: { name: "probe", parameters: { type: "object" } }, defer_loading: true }];
  for (const key of ["test-miwu", "host-only"]) {
    for (const [model, forward, defer] of [
      ["C/demo", true, false], ["C/other", false, true],
      ["B/demo", false, true], ["B/other", true, false]
    ]) {
      const res = await post(endpoint, key, model, "/v1/chat/completions", { thinking, reasoning_split: true, tools });
      assert.equal(res.status, 200, await res.text());
      assert.equal(res.headers.get("x-miwu-engine"), key === "test-miwu" ? "restai" : null);
      const { body } = calls.at(-1);
      assert.deepEqual(body.thinking, forward ? thinking : undefined);
      assert.equal(body.reasoning_split, forward ? true : undefined);
      assert.equal(body.tools[0].defer_loading, defer ? true : undefined);
    }
  }
});

for (const mode of ["retry", "model-chain"]) {
  test("standalone credential rotation does not suppress " + mode, async t => {
    let failure;
    const { calls, provider } = await mock(t, () => failure);
    const credentials = [{ id: "a", apiKey: "exhausted", priority: 1 }, { id: "b", apiKey: "spent", priority: 2 }];
    const chain = mode === "model-chain";
    const { endpoint } = await standalone(t, [{ ...provider, credentials }, { ...provider, name: "B" }], {
      Router: { fallback: { mode, models: chain ? ["B/demo"] : [], retryCount: 1 } }
    });
    for (const status of [400, 401, 403, 408, 409, 429, 503]) {
      failure = status;
      const offset = calls.length;
      const res = await post(endpoint, "test-miwu");
      assert.equal(res.status, chain ? 200 : status, await res.text());
      const first = [401, 403, 429, 503].includes(status) ? ["Bearer exhausted", "Bearer spent"] : ["Bearer exhausted"];
      const next = chain ? ["Bearer vendor"] : [408, 409, 429, 503].includes(status) ? first : [];
      assert.deepEqual(calls.slice(offset).map(c => c.headers.authorization), [...first, ...next]);
      assert.equal(res.headers.get("x-miwu-fallback-attempts"), next.length ? "2" : null);
      assert.equal(res.headers.get("x-miwu-fallback-failures"), next.length ? String(status) : null);
    }
  });

  test("native and plugin-host gateways agree on " + mode + " for client and upstream failures", async t => {
    let failure = 0;
    const { calls, provider } = await mock(t, () => failure);
    const config = createDefaultAppConfig();
    config.APIKEYS = [{ id: "host-only", key: "host-only", limits: { maxRequests: 1000, windowMs: 60000 } }];
    config.Router.fallback = { mode, models: mode === "model-chain" ? ["B/demo"] : [], retryCount: 1 };
    const endpoint = await startRestai([{ ...provider, api_key: "exhausted" }, { ...provider, name: "B" }], config);
    t.after(stopRestai);
    for (const status of [400, 401, 403, 404, 408, 409, 429, 503]) {
      failure = status;
      const expected = mode === "model-chain" ? ["Bearer exhausted", "Bearer vendor"]
        : [408, 409, 429, 503].includes(status) ? ["Bearer exhausted", "Bearer exhausted"] : ["Bearer exhausted"];
      for (const native of [true, false]) {
        const offset = calls.length;
        // A constrained gateway key selects the plugin host without changing the upstream request.
        const result = await post(endpoint, native ? "test-miwu" : "host-only");
        const label = [mode, status, native ? "native" : "host"].join(" ");
        const body = await result.text();
        assert.equal(result.headers.get("x-miwu-engine"), native ? "restai" : null, label);
        assert.deepEqual(calls.slice(offset).map(call => call.headers.authorization), expected, label);
        assert.equal(result.status, mode === "model-chain" ? 200 : status, label + " " + body);
        const repeated = expected.length > 1;
        assert.equal(result.headers.get("x-miwu-fallback-attempts"), repeated ? "2" : null, label);
        assert.equal(result.headers.get("x-miwu-fallback-failures"), repeated ? String(status) : null, label);
        assert.equal(result.headers.get("x-miwu-fallback-delays-ms"), repeated ? "10" : null, label);
        assert.equal(result.headers.get("x-miwu-fallback-model"), repeated ? mode === "retry" ? "C/demo" : "B/demo" : null, label);
      }
    }
  });
}
