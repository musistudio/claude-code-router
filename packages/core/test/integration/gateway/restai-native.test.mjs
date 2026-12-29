import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { WebSocket } from "ws";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { gatewayService } from "@miwu/core/gateway/service.ts";
import { compileRestaiRuntime } from "@miwu/core/gateway/core-runtime/restai.ts";
import { getSystemProxyUrlForProtocol, readEnvProxyUrl } from "@miwu/core/proxy/system-proxy-fetch.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";

test("gateway starts without providers and returns an empty model list", async (t) => {
  t.after(stopRestai);
  const endpoint = await startRestai([]);
  const response = await fetch(endpoint + "/v1/models", {
    headers: { Authorization: "Bearer test-miwu" }
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, []);
});

test("proxy selection respects the destination protocol and explicit direct mode", async () => {
  const previous = { HTTP_PROXY: process.env.HTTP_PROXY, HTTPS_PROXY: process.env.HTTPS_PROXY };
  try {
    process.env.HTTP_PROXY = "http://127.0.0.1:8001";
    process.env.HTTPS_PROXY = "http://127.0.0.1:8002";
    assert.equal(readEnvProxyUrl("http"), process.env.HTTP_PROXY);
    assert.equal(readEnvProxyUrl("https"), process.env.HTTPS_PROXY);
    const config = createDefaultAppConfig();
    config.proxy.upstream.mode = "none";
    for (const protocol of ["http", "https"]) {
      assert.equal(await getSystemProxyUrlForProtocol(protocol, config), undefined);
    }
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function port() {
  const server = createServer();
  const result = await listen(server);
  await new Promise(resolve => server.close(resolve));
  return result;
}

test("RestAI native host runs the public MIWU pipeline and isolates credentials", { timeout: 30000 }, async t => {
  const requests = [];
  const upstream = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    requests.push({ body, headers: req.headers, path: req.url });
    if (req.url.startsWith("/native/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: body.model,
        content: [{ type: "text", text: "native" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 2 } }));
      return;
    }
    if (req.url.includes("/models/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Gemini" }] }, finishReason: "STOP" }] }));
      return;
    }
    if (req.url.endsWith("/interactions")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "interaction_1", status: "completed", outputs: [] }));
      return;
    }
    if (req.url.endsWith("/responses")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "resp_1", object: "response", model: body.model, status: "completed", output: [] }));
      return;
    }
    if (req.headers.authorization === "Bearer first") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "invalid key" } }));
      return;
    }
    const base = { id: "chatcmpl_test", created: 123, model: body.model };
    if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const frame = (delta, finish_reason = null) => "data: " + JSON.stringify({
        ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }]
      }) + "\n\n";
      res.write(frame({ role: "assistant", content: "你好" }));
      if (body.messages?.[0].content === "truncated") res.end();
      else res.end(frame({}, "stop") + "data: [DONE]\n\n");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ...base, object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 8, completion_tokens: 1, total_tokens: 9 } }));
  });
  const origin = "http://127.0.0.1:" + await listen(upstream);
  t.after(async () => {
    await gatewayService.stop();
    upstream.closeAllConnections();
    upstream.close();
  });
  const config = createDefaultAppConfig();
  config.gateway.port = await port();
  config.gateway.corePort = await port();
  config.APIKEY = "miwu-test-key";
  config.proxy.upstream.mode = "none";
  config.Providers = [{
    name: "mock", id: "mock", type: "openai_chat_completions",
    api_base_url: origin + "/v1", models: ["vendor/chat"],
    credentials: [{ id: "a", apiKey: "first", priority: 1 }, { id: "b", apiKey: "second", priority: 2 }]
  }];
  const status = await gatewayService.start(config);
  assert.equal(status.state, "running", status.lastError);
  assert.notEqual(status.coreEndpoint, status.endpoint);
  const health = await (await fetch(status.endpoint + "/health")).json();
  assert.equal(health.engine, "restai");
  assert.equal(health.runtimeId, (await (await fetch(status.coreEndpoint + "/health")).json()).runtimeId);
  const post = (url, body) => fetch(url, {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", authorization: "Bearer miwu-test-key", cookie: "secret=value", "anthropic-beta": "test-beta" }
  });
  const input = { model: "mock/vendor/chat", messages: [{ role: "user", content: "hi" }], max_tokens: 32 };
  assert.equal((await post(status.coreEndpoint + "/miwu/0", input)).status, 401);
  assert.equal((await fetch(status.endpoint + "/v1/models")).status, 401);
  assert.equal(requests.length, 0);
  const call = async (path, body) => {
    const response = await post(status.endpoint + path, body);
    const text = await response.text();
    assert.equal(response.status, 200, text);
    return text;
  };
  const reply = JSON.parse(await call("/v1/messages", input));
  assert.equal(reply.type, "message");
  assert.equal(reply.content[0].text, "ok");
  assert.equal(reply.usage.input_tokens, 8);
  assert.deepEqual(requests.map(r => r.headers.authorization), ["Bearer first", "Bearer second"]);
  for (const request of requests) {
    assert.equal(request.body.model, "vendor/chat");
    assert.equal(request.path, "/v1/chat/completions");
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers["x-miwu-core-auth"], undefined);
  }
  const stream = await call("/v1/messages", { ...input, stream: true });
  const streamBody = requests.at(-1).body;
  assert.match(stream, /你好/);
  assert.match(stream, /event: message_stop/);
  const responses = JSON.parse(await call("/v1/responses", { model: input.model, input: "hi" }));
  assert.equal(responses.output[0].content[0].text, "ok");
  const chat = JSON.parse(await call("/v1/chat/completions", input));
  assert.equal(chat.choices[0].message.content, "ok");
  assert.equal(requests.length, 5);
  const unknown = await post(status.endpoint + "/v1/messages", { ...input, model: "missing" });
  assert.equal(unknown.status, 400);
  assert.equal(requests.length, 5);

  const converted = await call("/v1/messages", { ...input, stream: true, safeguards: { example: true } });
  assert.match(converted, /你好/);
  assert.match(converted, /event: message_stop/);
  assert.doesNotMatch(converted, /safeguard_results/);
  assert.equal(requests.length, 6);
  assert.deepEqual(requests.at(-1).body, streamBody, "Chat receives the same stream request without safeguards");
  assert.equal(Object.hasOwn(requests.at(-1).body, "safeguards"), false);
  const truncated = await call("/v1/messages", {
    ...input, stream: true, messages: [{ role: "user", content: "truncated" }]
  });
  assert.match(truncated, /event: error/);
  assert.doesNotMatch(truncated, /event: message_stop/);
  assert.equal(requests.length, 7, "never replay a partially delivered stream");

  const next = structuredClone(config);
  next.Providers = [
    { name: "native", type: "anthropic_messages", api_base_url: origin + "/native", api_key: "anthropic", models: ["messages"] },
    { name: "google", type: "gemini_generate_content", api_base_url: origin, api_key: "gemini", models: ["flash"] },
    { name: "interact", type: "gemini_interactions", api_base_url: origin, api_key: "gemini", models: ["interaction"] },
    { name: "responses", type: "openai_responses", api_base_url: origin + "/v1", api_key: "openai", models: ["responses"] }
  ];
  const restarted = await gatewayService.restart(next);
  assert.equal(restarted.state, "running", restarted.lastError);
  assert.notEqual((await (await fetch(status.endpoint + "/health")).json()).runtimeId, health.runtimeId);
  const native = JSON.parse(await call("/v1/messages", { ...input, model: "native/messages", safeguards: { example: true } }));
  assert.equal(native.content[0].text, "native");
  assert.equal(requests.at(-1).path, "/native/v1/messages");
  assert.equal(requests.at(-1).headers["x-api-key"], "anthropic");
  assert.equal(requests.at(-1).headers["anthropic-beta"], "test-beta");
  assert.deepEqual(requests.at(-1).body.safeguards, { example: true });
  const gemini = JSON.parse(await call("/v1beta/models/flash:generateContent", { contents: [{ role: "user", parts: [{ text: "hi" }] }] }));
  assert.equal(gemini.candidates[0].content.parts[0].text, "Gemini");
  assert.equal(requests.at(-1).headers["x-goog-api-key"], "gemini");
  assert.equal(requests.at(-1).path, "/v1beta/models/flash:generateContent");
  assert.equal(requests.at(-1).body.model, undefined);
  const interaction = JSON.parse(await call("/v1beta/interactions", { model: "interact/interaction", input: "hi" }));
  assert.equal(interaction.id, "interaction_1");
  assert.equal(requests.at(-1).body.model, "interaction");
  const nativeResponses = JSON.parse(await call("/v1/responses", { model: "responses/responses", input: "hi" }));
  assert.equal(nativeResponses.id, "resp_1");
  assert.equal(requests.at(-1).body.model, "responses");
});

test("RestAI compiles media, billing and plugin metadata without a secondary engine", () => {
  const config = createDefaultAppConfig();
  config.mediaTools.enabled = true;
  config.Providers = [{ name: "provider", api_base_url: "https://example.invalid/v1", models: ["test"], billing: { default: { enabled: true } } }];
  config.providerPlugins = [{ key: "oauth" }];
  const compiled = compileRestaiRuntime(config);
  assert.deepEqual(compiled.providers[0].billing, config.Providers[0].billing);
  assert.ok(compiled.routes.length);
});

test("RestAI uses the configured authenticated HTTP proxy, tunnels HTTPS and bypasses loopback", async t => {
  const received = [];
  const respond = (req, res) => {
    received.push([req.method, req.url, req.headers["proxy-authorization"], req.headers.authorization]);
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "chatcmpl_proxy", object: "chat.completion", model: "test", created: 1,
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }));
  };
  const proxy = createServer(respond);
  const direct = createServer(respond);
  proxy.on("connect", (req, socket) => {
    received.push([req.method, req.url, req.headers["proxy-authorization"], req.headers.authorization]);
    socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
  });
  t.after(async () => {
    await gatewayService.stop();
    for (const server of [proxy, direct]) { server.closeAllConnections(); server.close(); }
  });
  const config = createDefaultAppConfig();
  config.gateway.port = await port();
  config.gateway.corePort = await port();
  config.APIKEY = "client";
  config.proxy.upstream = { mode: "custom", custom: {
    server: "127.0.0.1", port: await listen(proxy), username: "user", password: "p@ss"
  } };
  const directPort = await listen(direct);
  config.Providers = ["http://inference.invalid", "https://inference.invalid", "http://127.0.0.1:" + directPort]
    .map((origin, index) => ({ name: "provider" + index, api_base_url: origin + "/v1",
      api_key: "upstream", type: "openai_chat_completions", models: ["test"] }));
  config.Providers.push({ name: "Ws", api_base_url: "https://socket.invalid/v1", api_key: "vendor",
    type: "openai_responses", models: ["test"] });
  const status = await gatewayService.start(config);
  assert.equal(status.state, "running", status.lastError);
  const request = async index => {
    const response = await fetch(status.endpoint + "/v1/chat/completions", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer client" },
      body: JSON.stringify({ model: "provider" + index + "/test", messages: [{ role: "user", content: "hi" }] })
    });
    await response.text();
    return response.status;
  };
  const basic = "Basic " + Buffer.from("user:p@ss").toString("base64");
  assert.equal(await request(0), 200);
  assert.deepEqual(received.shift(), ["POST", "http://inference.invalid/v1/chat/completions", basic, "Bearer upstream"]);
  assert.equal(await request(2), 200);
  assert.deepEqual(received.shift(), ["POST", "/v1/chat/completions", undefined, "Bearer upstream"]);
  assert.ok(await request(1) >= 400);
  assert.deepEqual(received.shift(), ["CONNECT", "inference.invalid:443", basic, undefined]);
  const peer = new WebSocket(status.endpoint.replace(/^http/, "ws") + "/v1/responses", { headers: { authorization: "Bearer client" } });
  t.after(() => peer.terminate());
  await once(peer, "open");
  const error = once(peer, "message", { signal: AbortSignal.timeout(8000) });
  peer.send(JSON.stringify({ type: "response.create", model: "Ws/test", input: "hello" }));
  assert.equal(JSON.parse((await error)[0].toString()).status, 502);
  assert.deepEqual(received.shift(), ["CONNECT", "socket.invalid:443", basic, undefined]);
  peer.close();
});
