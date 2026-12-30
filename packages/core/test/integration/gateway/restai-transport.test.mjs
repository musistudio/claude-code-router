import { checkGatewayProviderConnectivity } from "@miwu/core/providers/probe.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { standalone } from "./restai-standalone-fixture.mjs";
import { startRestai, stopRestai } from "./restai-fixture.mjs";

const auth = { authorization: "Bearer test-miwu" };
async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await stopRestai();
    server.closeAllConnections();
    server.close();
  });
  return "http://127.0.0.1:" + server.address().port;
}

test("authenticated Codex profile disambiguates its bare model without overriding explicit routes", async t => {
  const config = createDefaultAppConfig();
  const model = "gpt-6.3-astra";
  config.profile.enabled = true;
  config.profile.profiles = [{ ...config.profile.profiles[1], enabled: true, agent: "codex",
    id: "bs-2", name: "BS", model: "bs号池/" + model, scope: "miwu", surface: "auto" }];
  config.APIKEYS = [{ id: "profile:bs-2", key: "secret-bs", name: "BS" }];
  const seen = [];
  const metadata = {
    "user-agent": "codex-tui/0.178.0", originator: "codex-tui", "session-id": "session", "thread-id": "thread",
    "x-codex-beta-features": "feature", "x-codex-exclude": "exclude", "x-codex-exclude-stream-fields": "fields",
    "x-codex-turn-metadata": '{"turn_id":"turn"}', "x-codex-window-id": "window"
  };
  const options = { client_metadata: { window: "window" }, prompt_cache_key: "cache", reasoning: { effort: "high" },
    include: ["reasoning.encrypted_content"], parallel_tool_calls: true, store: false, tool_choice: "auto",
    tools: [{ type: "function", name: "test", parameters: { type: "object", properties: {} } }] };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push({ url: req.url, body: JSON.parse(body), headers: req.headers });
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      id: "resp_test", object: "response", status: "completed", model, output: []
    }));
  });
  const wss = new WebSocketServer({ server });
  const sockets = [];
  wss.on("connection", (ws, req) => ws.on("message", data => {
    sockets.push([req.url, JSON.parse(data).model]);
    ws.send(JSON.stringify({ type: "response.completed", response: { id: "resp_ws", status: "completed", model, output: [] } }));
  }));
  t.after(() => { for (const peer of wss.clients) peer.terminate(); wss.close(); });
  const base = await listen(t, server);
  const url = await startRestai(["other", "bs号池"].map((name, i) => ({
    name, type: "openai_responses", api_key: "vendor", models: [model, "shared"],
    baseUrl: base + "/" + i + "/v1", responsesTransport: "both"
  })), config);
  async function request(selector, key = "secret-bs") {
    const response = await fetch(url + "/v1/responses", {
      method: "POST", headers: { ...metadata, authorization: "Bearer " + key, "content-type": "application/json",
        cookie: "private", "x-codex-access-token": "private" },
      body: JSON.stringify({ model: selector, input: "hello", ...options })
    });
    await response.text();
    return response.status;
  }
  const peer = new WebSocket(url.replace(/^http/, "ws") + "/v1/responses", {
    headers: { ...metadata, authorization: "Bearer secret-bs" }
  });
  t.after(() => peer.terminate());
  await once(peer, "open");
  const reply = once(peer, "message", { signal: AbortSignal.timeout(5000) });
  peer.send(JSON.stringify({ type: "response.create", model, input: "hello" }));
  assert.equal(JSON.parse((await reply)[0].toString()).type, "response.completed");
  assert.deepEqual(sockets, [["/1/v1/responses", model]]);
  assert.equal(seen.length, 0);
  peer.terminate();
  assert.equal(await request(model), 200);
  assert.equal(await request("other/" + model), 200);
  assert.equal(await request("shared"), 400);
  assert.equal(await request(model, "test-miwu"), 400);
  assert.deepEqual(seen.map(call => call.url), ["/1/v1/responses", "/0/v1/responses"]);
  for (const { body, headers } of seen) {
    for (const [name, value] of Object.entries(metadata)) assert.equal(headers[name], value, name);
    assert.equal(headers.authorization, "Bearer vendor");
    assert.equal(headers.cookie, undefined);
    assert.equal(headers["x-codex-access-token"], undefined);
    for (const [name, value] of Object.entries({ ...options, model })) assert.deepEqual(body[name], value, name);
  }
});

for (const native of [false, true]) for (const automatic of [false, true])
test((native ? "standalone " : "managed ") + (automatic ? "detected " : "manual ") + "Codex WS only keeps Responses HTTP disabled", async t => {
  let posts = 0;
  const server = createServer((req, res) => { posts++; res.writeHead(400).end(); });
  const wss = new WebSocketServer({ server });
  wss.on("connection", ws => ws.on("message", () => ws.send(JSON.stringify({
    type: "response.completed", response: { id: "resp_1", status: "completed", output: [], model: "one" }
  }))));
  t.after(() => { for (const peer of wss.clients) peer.terminate(); wss.close(); });
  const baseUrl = await listen(t, server) + "/v1";
  const type = "openai_responses";
  const detected = automatic && await checkGatewayProviderConnectivity({
    candidates: [{ baseUrl, protocols: [type], source: "custom" }], apiKey: "vendor",
    models: ["one"], checkCodexWs: true, forceRefresh: true
  });
  if (automatic) {
    assert.equal(detected.passed.length, 1);
    assert.equal(posts, 1);
    posts = 0;
  }
  const providers = [{ name: "A", type, api_key: "vendor", models: ["one"], baseUrl,
    ...(automatic ? { capabilities: detected.probe.capabilities, protocolDetectionMode: "auto" }
      : { capabilities: [{ type, baseUrl }], responsesTransport: "websocket" }) }];
  const url = (native ? (await standalone(t, providers)).endpoint : await startRestai(providers)) + "/v1/responses";
  const peer = new WebSocket(url.replace(/^http/, "ws"), { headers: auth });
  t.after(() => peer.terminate());
  await once(peer, "open");
  const next = once(peer, "message", { signal: AbortSignal.timeout(5000) });
  peer.send(JSON.stringify({ type: "response.create", model: "A/one", input: "hello" }));
  const reply = JSON.parse((await next)[0].toString());
  assert.equal(reply.type, "response.completed", JSON.stringify(reply));
  peer.terminate();
  const http = await fetch(url, { method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ model: "A/one", input: "hello" }) });
  assert.equal(http.ok, false);
  assert.equal(posts, 0);
});

for (const native of [false, true]) test((native ? "standalone " : "managed ") + "native Responses WebSocket authenticates, converts Chat, pins the session and rejects model changes", { timeout: 20000 }, async t => {
  const server = createServer();
  const wss = new WebSocketServer({ server });
  const connections = [], frames = [];
  wss.on("connection", (ws, request) => {
    connections.push(request);
    ws.on("message", data => {
      frames.push(JSON.parse(data.toString()));
      ws.send(JSON.stringify({ type: "response.completed", response: { id: "resp_" + frames.length,
        output: [], status: "completed", model: "one", usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 } } }));
    });
  });
  t.after(() => { for (const peer of wss.clients) peer.terminate(); wss.close(); });
  const baseUrl = await listen(t, server);
  const { config, entries } = extension(t, `module.exports = {
    providerHooks: [{ key:"ws", sourceRoutes:["websocket"], authenticate({upstreamRequest}) {
      log("ws"); return {...upstreamRequest, headers:{...upstreamRequest.headers,"x-ws-plugin":"yes"}}
    }}]
  }`);
  config.APIKEYS = [{ id:"ws-limits", key:"test-miwu", limits:{maxRequests:6,windowMs:86400000} }];
  let stop = stopRestai;
  const start = native ? async providers => {
    const gateway = await standalone(t, providers, { APIKEYS: config.APIKEYS, plugins: config.plugins });
    stop = gateway.stop;
    return gateway.endpoint;
  } : startRestai;
  const url = (await start([{ name: "A", type: "openai_responses", api_key: "vendor", models: ["one", "two"],
    extraHeaders: { "User-Agent": "codex_cli_rs/0.178.0", originator: "codex_cli_rs", "x-test": "provider", "sec-websocket-key": "invalid" }, baseUrl: baseUrl + "/v1/responses" }], config)).replace(/^http/, "ws") + "/v1/responses";
  for (const [headers, expected] of [[{}, 401], [{ ...auth, origin: "https://other.invalid" }, 403]]) {
    const rejected = new WebSocket(url, { headers });
    const [, response] = await once(rejected, "unexpected-response");
    response.resume();
    assert.equal(response.statusCode, expected);
  }
  const peer = new WebSocket(url, { headers: { ...auth, "user-agent": "other-client", originator: "other", "thread-id": "thread", "x-codex-window-id": "window",
    "agent-version": "2", "x-pi-session-id": "session", "x-client-secret": "private", cookie: "secret", "x-miwu-field-authorization": "forged" } });
  t.after(() => peer.terminate());
  await once(peer, "open");
  async function exchange(event) {
    const next = once(peer, "message", { signal: AbortSignal.timeout(5000) });
    peer.send(JSON.stringify(event));
    return JSON.parse((await next)[0].toString());
  }
  assert.equal(connections.length, 0);
  assert.equal((await exchange({source_adapter:"openai_chat",body:{model:"A/one",messages:[]}})).status, 400);
  assert.equal(connections.length, 0);
  const first = await exchange({ type: "response.create", model: "A/one", input: "first" });
  assert.equal(first.type, "response.completed", JSON.stringify(first));
  assert.equal(connections[0].url, "/v1/responses");
  assert.equal(connections[0].headers["user-agent"], "codex_cli_rs/0.178.0");
  assert.equal(connections[0].headers.originator, "codex_cli_rs");
  assert.equal(connections[0].headers["thread-id"], "thread");
  assert.equal(connections[0].headers["agent-version"], "2");
  assert.equal(connections[0].headers["x-pi-session-id"], "session");
  assert.equal(connections[0].headers["x-client-secret"], undefined);
  assert.equal(connections[0].headers["x-codex-window-id"], "window");
  assert.equal(connections[0].headers.authorization, "Bearer vendor");
  assert.equal(connections[0].headers.cookie, undefined);
  assert.equal(connections[0].headers["x-test"], "provider");
  assert.equal(connections[0].headers["x-ws-plugin"], "yes");
  assert.equal(entries()[0], "ws");
  assert.equal(frames[0].model, "one");
  assert.equal((await exchange({ type: "response.create", model: "A/two", input: "wrong" })).type, "error");
  const second = await exchange({ type: "response.create", previous_response_id: first.response.id, input: "next" });
  assert.equal(second.type, "response.completed", JSON.stringify(second));
  assert.equal(frames[1].previous_response_id, "resp_1");
  // Legacy spelling for the same model must keep the existing socket pinned.
  const chat = await exchange({ model: native ? "a,ONE" : "A/one", seed: 7, user: "ws-user", messages: [{ role: "user", content: "converted" }] });
  assert.equal(chat.type, "response.completed", JSON.stringify(chat));
  assert.equal(frames[2].model, "one");
  assert.match(JSON.stringify(frames[2].input), /converted/);
  assert.equal(frames[2].stream, true);
  assert.equal(frames[2].messages, undefined);
  assert.equal(frames[2].user, "ws-user");
  for (const event of [
    { source_adapter:"anthropic_messages", top_k:5, context_management:{edits:[]}, messages:[{role:"user",content:"anthropic-wire"}] },
    { contents:[{role:"user",parts:[{text:"gemini-wire"}]}] }
  ]) {
    const result = await exchange(event);
    assert.equal(result.type, "response.completed", JSON.stringify(result));
    assert.match(JSON.stringify(frames.at(-1).input), event.contents ? /gemini-wire/ : /anthropic-wire/);
  }
  assert.equal((await exchange({type:"response.append", model:"two", input:"wrong"})).status, 400);
  assert.equal((await exchange({type:"response.append", input:"over limit"})).status, 429);
  assert.equal((await exchange({type:"response.create", input:"over limit"})).status, 429);
  assert.equal(frames.length, 5);
  assert.equal(connections.length, 1);
  const closed = once(peer, "close");
  await stop();
  await closed;
});

for (const native of [false, true]) test((native ? "standalone " : "managed ") + "multipart image edits and videos retain binary files, rewrite model metadata and reject invalid forms", async t => {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = Buffer.concat(chunks);
    const form = await new Response(data, { headers: { "content-type": req.headers["content-type"] } }).formData().catch(() => null);
    calls.push({ url: req.url, headers: req.headers, form });
    res.writeHead(form ? 200 : 400, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "video_1" }));
  });
  const baseUrl = await listen(t, server);
  const config = createDefaultAppConfig();
  config.APIKEYS = [{id:"image-quota",key:"single-image",limits:{ipm:1}}];
  const start = native ? async providers => (await standalone(t, providers, { APIKEYS: config.APIKEYS })).endpoint : startRestai;
  const url = await start([{ name: "Media", api_key: "vendor", models: ["image", "video"], extraBody: { tag: "set" },
    capabilities: ["openai_image_generations", "openai_video_generations"].map(type => ({ type, source: "manual", baseUrl: baseUrl + "/v1" })) }], config);
  const bytes = Buffer.from([0, 255, 253, 13, 10, 128, 1]);
  for (const [endpoint, model] of [["images/edits", "image"], ["images/generations", "image"], ["videos", "video"], ["videos/generations", "video"]]) {
    const body = new FormData();
    body.set("model", "Media/" + model);
    body.set("prompt", "保留中文");
    body.append("image", new Blob([bytes], { type: "image/png" }), "test.png");
    body.append("image", new Blob(["second"]), "other.bin");
    if (endpoint === "images/edits") {
      const limited = await fetch(url + "/v1/" + endpoint, { method:"POST", headers:{authorization:"Bearer single-image"}, body });
      assert.equal(limited.status, 429, await limited.text());
      assert.equal(calls.length, 0);
    }
    const response = await fetch(url + "/v1/" + endpoint, { method: "POST", headers: auth, body });
    assert.equal(response.status, 200, await response.text());
    const call = calls.at(-1);
    assert.equal(call.headers.authorization, "Bearer vendor");
    assert.equal(call.url, "/v1/" + endpoint);
    assert.equal(call.form.get("model"), model);
    assert.equal(call.form.get("prompt"), "保留中文");
    assert.equal(call.form.get("tag"), "set");
    assert.equal(call.form.getAll("image").length, 2);
    const file = call.form.get("image");
    assert.equal(file.name, "test.png");
    assert.equal(file.type, "image/png");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
  }
  const invalid = new FormData();
  invalid.append("model", "Media/image");
  invalid.append("model", "Media/video");
  for (const [body, headers] of [[invalid, auth], ["broken", { ...auth, "content-type": "multipart/form-data; boundary=bad" }]]) {
    const response = await fetch(url + "/v1/images/edits", { method: "POST", headers, body });
    assert.equal(response.status, 400, await response.text());
  }
  const huge = new FormData();
  huge.set("model","Media/image");
  huge.set("prompt","a".repeat(256 * 1024 + 1));
  for (const [endpoint, status] of [["images/edits",413],["chat/completions",415]]) {
    const response = await fetch(url + "/v1/" + endpoint, {method:"POST",headers:auth,body:huge});
    assert.equal(response.status,status,await response.text());
  }
  if (native) {
    // A rejected body can span several writes. The 415 must reach each caller.
    for (const endpoint of ["embeddings", "messages", "responses", "chat/completions"]) {
      const res = await fetch(url + "/v1/" + endpoint, {method:"POST",headers:auth,body:huge});
      assert.equal(res.status,415,await res.text());
    }
  }
  assert.equal(calls.length, 4);
});

function extension(t, code) {
  const dir = mkdtempSync(join(tmpdir(), "restai-extension-"));
  const modulePath = join(dir, "test.cjs");
  const log = join(dir, "log");
  writeFileSync(log, "");
  writeFileSync(modulePath, 'const log = value => require("node:fs").appendFileSync(' + JSON.stringify(log) + ', value + "\\n");\n' + code);
  const config = createDefaultAppConfig();
  config.plugins = [{ id: "extension", enabled: true, permissions: ["core-gateway-plugins", "trusted-code"],
    coreGateway: { plugins: [{ key: "test", enabled: true, modulePath, config: { label: "configured" } }] } }];
  t.after(async () => { await stopRestai(); rmSync(dir, { recursive: true, force: true }); });
  return { config, entries: () => readFileSync(log, "utf8").trim().split("\n") };
}

for (const native of [false, true]) test((native ? "Standalone Rust " : "") + "legacy gateway lifecycle covers auth, routing, prechecks, provider and response hooks, billing, health and shutdown", async t => {
  const { config, entries } = extension(t, `
    module.exports.createGatewayPlugin = ({config, plugin}) => {
      log(plugin.config.label + ":" + config.providers.length);
      const sink = { key: "sink", init() { log("init") }, ready() { log("ready"); return true },
        health() { return {status: "healthy"} }, delivery: {maxAttempts: 2},
        publish(event, context) { log("publish:" + event.tag + ":" + context.attempt); return context.attempt === 2 },
        drain() { log("drain") }, flush() { log("flush") }, close() { log("close") } };
      return {
        requestHooks: [{ key: "gate", beforeAuth({request}) {
          log("beforeAuth");
          if (request.headers.block) return {ok:false, status:418, error:"blocked"};
        }, beforeRouting() { log("beforeRouting") },
        beforePrecheck({request}) { log("beforePrecheck"); if (request.headers.deny) return {ok:true,value:{allow:false,statusCode:422,message:"denied"}} },
        afterPrecheck({result}) { if (result.allow) log("afterPrecheck") } }],
        requestTransforms: [{ key: "early", stage: "beforeRouting", transform({requestBody}) {
          log("early"); return { requestBody: {...requestBody, temperature:0.25} };
        } }, { key: "late", providerName: "A", models:["o*"], stage:"beforeUpstream", transform({requestBody}) {
          log("late"); return {ok:true,value:{headers:{set:{"x-extension":"trusted"}}, requestBody:{...requestBody, top_p:0.4}}};
        }}],
        routeResolvers: [{ key:"route", resolve() { log("resolve"); return { targetProviderName:"A", model:"one" } } }],
        providerPlugins:[{ key:"provider", authenticate({upstreamRequest}) {log("authenticate"); return {ok:true,value:upstreamRequest}},
          transformRequest({upstreamRequest}) {log("transformRequest"); return {ok:true,value:upstreamRequest}},
          transformResponse({upstreamPayload}) {log("providerResponse"); return {ok:true,value:{...upstreamPayload,flag:1}}} }],
        responseHooks:[{ key:"json", transformResponse({responsePayload}) {
          log("json:" + responsePayload.flag); return {responsePayload:{...responsePayload, flag:2}, headers:{"x-modified":"yes"}, statusCode:201}
        }}],
        streamHooks:[{key:"skip", models:["other"],transformResponse(){throw new Error("wrong model")}},
          {key:"sse",transformResponse({upstreamResponse}){log("sse"); return {ok:true,value:new Response(upstreamResponse.body,{headers:{"content-type":"text/event-stream","x-stream":"yes"}})}}}],
        billingEventHooks:[{key:"usage",transform({event}){log("billing");return {...event,tag:"done"}}}],
        billingPublishers:[sink], eventPublishers:[sink],
        httpRoutes:[{key:"status",path:"/v1/demo",handler({reply}){reply.code(202).send({demo:true})}}]
      };
    };`);
  const calls = [];
  const baseUrl = await listen(t, createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    calls.push({ body, headers: req.headers });
    const reply = { id: "chatcmpl_1", model: "one", object: "chat.completion", choices: [{ index:0, message: { role: "assistant", content:"ok" }, finish_reason:"stop" }],
      usage: {prompt_tokens:2,completion_tokens:3,total_tokens:5} };
    res.setHeader("content-type", body.stream ? "text/event-stream" : "application/json");
    res.end(body.stream ? 'data: {"choices":[{"index":0,"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n' : JSON.stringify(reply));
  }));
  const providers = [{name:"A", type:"openai_chat_completions", baseUrl, models:["one"], api_key:"vendor"}];
  const app = native && await standalone(t, providers, {plugins:config.plugins});
  const url = native ? app.endpoint : await startRestai(providers, config);
  assert.deepEqual((await (await fetch(url + "/health")).json()).extensions, [{key:"sink",status:"healthy"}]);
  const post = (headers = {}, stream = false) => fetch(url + "/v1/chat/completions", { method:"POST",
    headers: { ...auth, "content-type": "application/json", ...headers },
    body: JSON.stringify({ model:"alias", stream, messages:[{role:"user",content:"hello"}] }) });
  const result = await post();
  const content = await result.text();
  assert.equal(result.status, 201, content + JSON.stringify(entries()));
  assert.equal(result.headers.get("x-modified"), "yes");
  assert.equal(JSON.parse(content).flag, 2);
  assert.equal(calls[0].body.model, "one");
  assert.equal(calls[0].body.temperature, 0.25);
  assert.equal(calls[0].body.top_p, 0.4);
  assert.equal(calls[0].headers["x-extension"], "trusted");
  assert.deepEqual(entries().slice(0,14), ["configured:1","init","ready","beforeAuth","early","beforeRouting","resolve",
    "beforePrecheck","afterPrecheck","late","authenticate","transformRequest","providerResponse","json:1"]);
  assert.equal((await post({block:"1"})).status, 418);
  assert.equal((await post({deny:"1"})).status, 422);
  assert.equal(calls.length, 1);
  const stream = await post({},true);
  assert.equal(stream.headers.get("x-stream"), "yes", await stream.text());
  assert.equal((await fetch(url + "/v1/demo")).status, 401);
  assert.equal((await fetch(url + "/v1/demo", {headers:auth})).status, 202);
  if (native) await app.stop(); else await stopRestai();
  assert.ok(entries().includes("publish:done:2"), JSON.stringify(entries()));
  assert.deepEqual(entries().slice(-3), ["drain","flush","close"]);
  assert.equal(entries().filter(e => e === "close").length, 1);
});

for (const native of [false, true]) test((native ? "Standalone Rust " : "") + "plugin targetProviders uses the ordered miwu fallback chain and stops at the first resolver", async t => {
  const { config } = extension(t, `module.exports = {routeResolvers:[
    {key:"primary",resolve(){return {model:"one",targetProviders:[{providerName:"A"},{providerName:"B"}]}}},
    {key:"skipped",resolve(){throw Error("unexpected resolver")}}
  ]};`);
  const attempts = [];
  const baseUrl = await listen(t, createServer(async (req, res) => {
    for await (const _ of req) {}
    const auth = req.headers.authorization;
    attempts.push(auth);
    res.setHeader("content-type","application/json");
    if (auth === "Bearer A") {
      res.writeHead(503).end(JSON.stringify({error:{message:"unavailable"}}));
      return;
    }
    res.end(JSON.stringify({id:"chatcmpl_test",model:"one",object:"chat.completion",
      choices:[{index:0,message:{role:"assistant",content:"ok"},finish_reason:"stop"}]}));
  }));
  const providers = ["A","B"].map(name => ({name,baseUrl,type:"openai_chat_completions",api_key:name,models:["one"]}));
  const url = native ? (await standalone(t, providers, {plugins:config.plugins})).endpoint : await startRestai(providers, config);
  const response = await fetch(url + "/v1/chat/completions", {method:"POST",headers:{...auth,"content-type":"application/json"},
    body:JSON.stringify({model:"alias",messages:[{role:"user",content:"hello"}]})});
  assert.equal(response.status,200,await response.text());
  assert.deepEqual(attempts,["Bearer A","Bearer B"]);
});

test("plugin readiness failure drains previously initialized extensions and closes failing extension", async t => {
  const { config, entries } = extension(t, `module.exports = { eventOutboxes: [
    {key:"first",init(){log("start")},drain(){log("drain");throw Error()},flush(){log("flush")},close(){log("close")}},
    {key:"bad",ready(){return false},close(){log("failed")}}
  ] };`);
  await assert.rejects(startRestai([{name:"A",type:"openai_responses",baseUrl:"http://127.0.0.1:1",models:["one"]}], config), /not ready/);
  assert.deepEqual(entries(), ["start","failed","drain","flush","close"]);
});

test("extension recovery handles reloads, limits, event deduplication and exhausted delivery", async t => {
  const { RestaiLifecycle } = await import("@miwu/core/gateway/core-runtime/restai-lifecycle.ts");
  const { config, entries } = extension(t, `
    const claimed = new Set();
    module.exports = {
      deliveryStateStores: [{key:"state",
        claimDelivery(k) { if (claimed.has(k)) return false; claimed.add(k); return true },
        releaseDeliveryClaim(k) { claimed.delete(k); log("released") },
        writeDeadLetter(e) { log("stored:" + e.eventId) }
      }],
      agentEventHooks:[{key:"event",transform({event}){return event.skip ? false : {...event,tag:"tagged"}}}],
      agentEventOutboxes:[{key:"queue",delivery:{dedupe:true},append(event){log("append:"+event.tag)}}],
      eventPublishers:[{key:"pub",delivery:{dedupe:true,maxAttempts:2,deadLetter:true},
        publish(event,context){log("attempt:" + context.attempt);return false},
        deadLetter(e){log("dead:"+e.attempts)}
      }]
    };`);
  const lifecycle = new RestaiLifecycle();
  const plugin = config.plugins[0].coreGateway.plugins[0];
  await lifecycle.load(plugin, {});
  lifecycle.emit("agent", { id:"skipped", skip:true });
  lifecycle.emit("agent", { id:"event" });
  lifecycle.emit("agent", { id:"event" });
  await lifecycle.close();
  assert.deepEqual(entries().sort(), ["append:tagged","attempt:1","attempt:2","dead:2","released","stored:event"].sort());

  writeFileSync(plugin.modulePath, 'module.exports={requestHooks:[{key:"new",beforeAuth(){return {ok:false,status:401}}}]}');
  const next = new RestaiLifecycle();
  await next.load(plugin, {});
  assert.equal(next.list("requestHooks")[0].key, "new");
  let attempts = 0;
  const fail = { execution: { failureThreshold: 1, cooldownMs: 5000 }, transform() { attempts++; throw Error("private failure"); } };
  await assert.rejects(next.invoke(fail, "transform", {}), {status:502});
  await assert.rejects(next.invoke(fail, "transform", {}), {status:503});
  assert.equal(attempts, 1);
  const optional = { execution: {failureMode:"fail_open"}, transform:fail.transform };
  assert.equal(await next.invoke(optional,"transform",{}), undefined);
  let finish;
  const busy = { execution: { concurrency:1, maxQueueSize:0 }, transform() { return new Promise(resolve => { finish = resolve; }); } };
  const first = next.invoke(busy, "transform", {});
  await assert.rejects(next.invoke(busy,"transform",{}), {status:503});
  finish();
  await first;
  await next.close();
});

test("timed out delivery aborts without overlapping retries or losing its in-memory claim", async t => {
  const { RestaiLifecycle } = await import("@miwu/core/gateway/core-runtime/restai-lifecycle.ts");
  const { config, entries } = extension(t, `
    module.exports = {eventPublishers: [{key:"slow",delivery:{
      timeoutMs:25, concurrency:1, maxQueueSize:0, dedupe:true, maxAttempts:3, deadLetter:true
    }, publish(event, context) {
      log(context.idempotencyKey);
      context.signal.addEventListener("abort", () => log("aborted"));
      return new Promise(resolve => { this.resolve = resolve; });
    }}]};`);
  const runtime = new RestaiLifecycle();
  await runtime.load(config.plugins[0].coreGateway.plugins[0], {});
  runtime.emit("agent", {id:"a"});
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.deepEqual(entries(), ["slow:a", "aborted"]);
  assert.equal(runtime.listDeadLetters("slow")[0].attempts, 1);
  runtime.emit("agent", {id:"a"});
  runtime.emit("agent", {id:"b"});
  const publisher = runtime.list("eventPublishers")[0];
  await runtime.close();
  publisher.resolve();
  assert.deepEqual(entries(), ["slow:a", "aborted"]);
  assert.deepEqual(runtime.listDeadLetters("slow").map(e => e.eventId), ["a","b"]);
});

for (const native of [false, true]) test((native ? "Standalone Rust " : "") + "trusted legacy adapters use the native transport, scoped provider and authenticated parameter routes", async t => {
  const received = [];
  const base = await listen(t, createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ path: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks)) });
    res.writeHead(200, {"content-type":"application/json"});
    res.end(JSON.stringify({ answer: "pong" }));
  }));
  const { config } = extension(t, `
    module.exports = {
      providers: [{ name: "Bridge", type: "openai_chat_completions", models: ["one"], apikey: "vendor", baseurl: ${JSON.stringify(base + "/v1")} }],
      httpRoutes: [{ path: "/plugin/:name", method: "GET", handler({request,reply}) {
        return reply.headers({"x-test": "ok"}).code(201).send({ name: request.params.name, flag: request.query.flag });
      }}],
      sourceAdapters: [{ key: "custom", provider: "openai", routes: [{ method: "POST", path: "/plugin/ask/:model" }],
        toStandardRequest({body,request}) { return {ok:true, value:{model: "Bridge/" + request.params.model, input: body.question}}; },
        fromStandardResponse({response}) { return {answer:response.output_text}; }, isStreamingRequest() {return false;}
      }],
      targetAdapters: [{ key:"customTarget", provider:"openai", providerTypes:["openai_chat_completions"], providerName:"Bridge",
        buildRequestFromStandard({standardRequest:s,targetProviderConfig:p}) {
          return {ok:true,value:{url:s.input==="redirect" ? "https://invalid.example/" : p.baseurl+"/custom?version=1",
            headers:{"x-adapter":"trusted"},body:{prompt:s.input,model:s.model}}};
        },
        toStandardResponse(payload,{standardRequest:s}) {return {ok:true,value:{
          id:"resp_plugin",object:"response",model:s.model,status:"completed",output_text:payload.answer,
          output:[{type:"message",role:"assistant",content:[{type:"output_text",text:payload.answer}]}],
          usage:{input_tokens:1,output_tokens:2,total_tokens:3}
        }};}
      }]
    }
  `);
  const providers = [{ name: "Other", type: "openai_chat_completions", models: ["two"], api_key: "other", baseUrl:base }];
  const endpoint = native ? (await standalone(t, providers, {plugins:config.plugins})).endpoint : await startRestai(providers,config);
  const ask = (question, headers=auth) => fetch(endpoint+"/plugin/ask/one",{method:"POST",headers,body:JSON.stringify({question})});
  assert.equal((await ask("ping",{})).status,401);
  const reply = await ask("ping", { ...auth, "x-trace-id": "client", "x-adapter": "untrusted", "x-claude-feature": "other" });
  const text = await reply.text();
  assert.equal(reply.status,200,text);
  assert.deepEqual(JSON.parse(text),{answer:"pong"});
  assert.equal(received[0].path,"/v1/custom?version=1");
  assert.deepEqual(received[0].body,{prompt:"ping",model:"one"});
  assert.equal(received[0].headers.authorization,"Bearer vendor");
  assert.equal(received[0].headers["x-adapter"],"trusted");
  assert.equal(received[0].headers["x-trace-id"], "client");
  assert.equal(received[0].headers["x-claude-feature"], undefined);
  assert.equal((await ask("redirect")).status,400);
  assert.equal(received.length,1);
  const chat = await fetch(endpoint+"/v1/chat/completions",{method:"POST",headers:auth,
    body:JSON.stringify({model:"Bridge/one",messages:[{role:"user",content:"ping"}]})});
  assert.equal((await chat.json()).choices[0].message.content,"pong");
  const route = await fetch(endpoint+"/plugin/a%20b?flag=1",{headers:auth});
  assert.equal(route.status,201);
  assert.equal(route.headers.get("x-test"),"ok");
  assert.deepEqual(await route.json(),{name:"a b",flag:"1"});
  assert.equal((native ? providers : config.Providers).length,1);
});
