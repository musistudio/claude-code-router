import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import { acceptGatewayBridge } from "@ccr/core/gateway/core-runtime/restai-public.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import { standalone } from "./restai-standalone-fixture.mjs";

async function mock(t, failureStatus = () => 429) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const body = JSON.parse(Buffer.concat(parts));
    calls.push({ headers: req.headers, body, url: req.url });
    const failed = req.headers.authorization === "Bearer exhausted";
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
      "x-ccr-host-token": "forged", "x-ccr-peer": "127.0.0.2", "x-ccr-field-authorization": "forged",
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
    const r = await post(url, "test-ccr", "C/demo", path);
    assert.equal(r.headers.get("x-ccr-engine"), "restai");
    assert.equal(r.status, 200, await r.text());
  }
  const special = await post(url, "test-ccr", "C/demo", "/v1/chat/completions", { tools: [] });
  assert.equal(special.status, 200, await special.text());
  assert.equal(special.headers.get("x-ccr-engine"), null);
  assert.equal((await post(url, "limited")).status, 200);
  assert.equal((await post(url, "limited")).status, 429);
  assert.equal((await post(url, "wrong")).status, 401);
  assert.equal(calls.length, 4);
  for (const { headers, body } of calls) {
    assert.equal(body.model, "demo");
    assert.equal(headers.authorization, "Bearer vendor");
    assert.equal(headers["x-custom-probe"], "ok");
    for (const name of ["x-ccr-host-token", "x-ccr-peer", "x-ccr-field-authorization", "x-api-key", "cookie"])
      assert.equal(headers[name], undefined);
  }
});

test("private plugin bridge rejects forged callers and removes internal credentials before hooks", () => {
  const req = { headers: { "x-ccr-peer": "192.0.2.5", "x-ccr-host-token": "secret" },
    rawHeaders: ["Host", "example", "X-CCR-Host-Token", "secret", "X-CCR-Peer", "192.0.2.5"], socket: {} };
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
  assert.equal((await post(endpoint, "test-ccr", "demo", "/ccr/0")).status, 404);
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
  const r = await post(endpoint, "test-ccr", "C/demo", "/v1/messages");
  assert.equal(r.status, 200, await r.text());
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
      method: "POST", headers: { [name]: name === "authorization" ? "Bearer test-ccr" : "test-ccr", "content-type": "application/json" },
      body: JSON.stringify({ model: "demo", messages: [{role:"user", content:"test"}] })
    });
    assert.equal(response.status, 200, await response.text());
    assert.equal(calls.at(-1).headers.authorization, "Bearer vendor");
    assert.doesNotMatch(JSON.stringify(calls.at(-1).headers), /test-ccr/);
  }
  assert.equal(calls.length, names.length);
});

test("native model-chain deduplicates the primary and does not bypass model permissions", async t => {
  const { calls, provider } = await mock(t);
  const { endpoint } = await standalone(t, [{ ...provider, api_key: "exhausted" }, { ...provider, name: "B" }], {
    Router: { fallback: {mode:"model-chain", models:["C/demo","B/demo"]} },
    APIKEYS: [{ key: "primary-only", id:"restricted", availableModels: ["C/demo"] }]
  });
  assert.equal((await post(endpoint, "primary-only")).status, 429);
  assert.equal(calls.length, 1);
  assert.equal((await post(endpoint, "test-ccr")).status, 200);
  assert.deepEqual(calls.map(c => c.headers.authorization),["Bearer exhausted","Bearer exhausted","Bearer vendor"]);
});

test("native retry honors the configured retry count", async t => {
  const { calls, provider } = await mock(t);
  const { endpoint } = await standalone(t, [{ ...provider, api_key: "exhausted" }], {
    Router: {fallback:{mode:"retry",retryCount:2}}
  });
  assert.equal((await post(endpoint, "test-ccr")).status, 429);
  assert.equal(calls.length, 3);
});

for (const mode of ["retry", "model-chain"]) {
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
        const result = await post(endpoint, native ? "test-ccr" : "host-only");
        const label = [mode, status, native ? "native" : "host"].join(" ");
        const body = await result.text();
        assert.equal(result.headers.get("x-ccr-engine"), native ? "restai" : null, label);
        assert.deepEqual(calls.slice(offset).map(call => call.headers.authorization), expected, label);
        assert.equal(result.status, mode === "model-chain" ? 200 : status, label + " " + body);
      }
    }
  });
}
