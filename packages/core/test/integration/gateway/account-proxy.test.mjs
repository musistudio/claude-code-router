import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { home, saveFile } from "@miwu/core/accounts/account-home.ts";
import { manageSchedulerAccounts } from "@miwu/core/accounts/manager.ts";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { agentCatalog } from "@miwu/core/contracts/agent-catalog.ts";
import { pluginService } from "@miwu/core/plugins/service.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";

test("native HTTP, resource and WS calls use the selected proxy without leaking private routing headers", {
  skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR, timeout: 20000
}, async t => {
  const id = randomUUID();
  const dir = home(id, true);
  saveFile(id, "account.json", { vendor: "codex", label: "Work", subject: "a".repeat(64) });
  const seen = [];
  const nodes = [];
  const proxies = [];
  const sockets = [];
  t.after(async () => {
    await stopRestai();
    for (const ws of sockets) {
      for (const peer of ws.clients) peer.terminate();
      ws.close();
    }
    for (const server of proxies) { server.closeAllConnections(); server.close(); }
    rmSync(dir, { recursive: true, force: true });
  });
  const response = { id: "resp_proxy", object: "response", model: "one", status: "completed",
    output: [], usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } };
  for (const name of ["a", "b"]) {
    const capture = req => seen.push({ name, path: req.url, private: req.headers["x-miwu-proxy-credential"],
      auth: req.headers.authorization, method: req.method });
    const proxy = createServer(async (req, res) => {
      capture(req);
      req.resume();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(response));
    });
    const ws = new WebSocketServer({ server: proxy });
    sockets.push(ws);
    ws.on("connection", (socket, req) => {
      capture(req);
      socket.on("message", () => socket.send(JSON.stringify({ type: "response.completed", response })));
    });
    proxies.push(proxy);
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    nodes.push({ url: "http://127.0.0.1:" + proxy.address().port });
  }
  const change = request => manageSchedulerAccounts({ vendor: "codex", ...request }, () => assert.fail());
  const { proxies: saved } = await change({ action: "proxy-save", revision: 0, name: "Office", nodes });
  const config = createDefaultAppConfig();
  config.plugins.push({ id: "account-scheduler", config: { mode: "enforce" } });
  // Exercise the native private transport with a loopback API key fixture.
  // No managed OAuth token may ever be sent to a test endpoint.
  const endpoint = await startRestai([{ name: "lab", id: "lab", type: "openai_responses", models: ["one"],
    credentials: [{ id: "credential", apiKey: "fixture" }], baseUrl: "http://127.0.0.1:9/v1" }], config);
  const scheduler = pluginService.scheduler;
  const acquire = scheduler.acquire.bind(scheduler);
  scheduler.acquire = async plan => {
    const lease = await acquire(plan);
    if (!(lease instanceof Response)) lease.codexId = id;
    return lease;
  };
  const headers = { authorization: "Bearer test-miwu", "content-type": "application/json",
    "x-miwu-proxy-credential": "http://127.0.0.1:10" };
  const request = () => fetch(endpoint + "/v1/responses", { method: "POST", headers, body: JSON.stringify({ model: "lab/one", input: "hi" }) });
  const first = await request();
  assert.equal(first.status, 200, await first.text());
  await change({ action: "proxy-assign", id, revision: saved.revision, nodeId: saved.pools[0].nodes[1].id });
  const second = await request();
  assert.equal(second.status, 200, await second.text());
  const resource = await fetch(endpoint + "/v1/responses/resp_proxy", { headers });
  assert.equal(resource.status, 200, await resource.text());
  const peer = new WebSocket(endpoint.replace(/^http/, "ws") + "/v1/responses", { headers });
  t.after(() => peer.terminate());
  await once(peer, "open");
  const next = once(peer, "message", { signal: AbortSignal.timeout(5000) });
  peer.send(JSON.stringify({ type: "response.create", model: "lab/one", input: "hi" }));
  const event = JSON.parse((await next)[0]);
  assert.equal(event.type, "response.completed", JSON.stringify(event));
  peer.terminate();
  assert.deepEqual(seen.map(row => row.name), ["a", "b", "b", "b"]);
  assert.ok(seen.every(row => row.path.startsWith("http://127.0.0.1:9/v1/responses") &&
    row.private === undefined && row.auth === "Bearer fixture"), JSON.stringify(seen));
});

test("profile groups isolate agent credentials and exits across Chat, Messages and Gemini requests", {
  skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR, timeout: 25000
}, async t => {
  const config = createDefaultAppConfig();
  const chat = ["opencode", "kilo", "qwen", "kimi", "grok", "goose"];
  const agents = [...chat, "gemini", "claude-code"];
  const provider = agent => chat.includes(agent) ? "grouped" : agent;
  config.plugins.push({ id: "account-scheduler", config: { mode: "enforce" } });
  config.profile.enabled = true;
  config.profile.profiles = agents.map(agent => ({
    ...config.profile.profiles[1], id: "fixture-" + agent, agent, enabled: true, name: agent, model: provider(agent) + "/one", scope: "miwu"
  }));
  config.APIKEYS = config.profile.profiles.map(p => ({ id: "profile:" + p.id, key: "access-" + p.agent, name: p.name }));
  const seen = [];
  const proxy = createServer((req, res) => {
    req.resume();
    const key = req.headers["x-api-key"] ?? req.headers["x-goog-api-key"] ?? req.headers.authorization?.replace(/^Bearer /, "");
    seen.push([key, req.headers["x-miwu-proxy-credential"]]);
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url.includes(":generateContent")) return res.end(JSON.stringify({
      candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }]
    }));
    if (req.url.includes("/messages")) return res.end(JSON.stringify({
      type: "message", id: "msg_1", model: "one", role: "assistant", content: [{ type: "text", text: "ok" }],
      stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }
    }));
    res.end(JSON.stringify({ id: "chatcmpl-test", model: "one", object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }));
  });
  t.after(async () => { await stopRestai(); proxy.closeAllConnections(); proxy.close(); });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const call = req => manageSchedulerAccounts(req, async () => config);
  const initial = (await call({action:"proxy-list"})).proxies;
  const saved = (await call({action:"proxy-save",vendor:"codex",revision:initial.revision,name:"Scoped",
    nodes:[{url:"127.0.0.1:"+proxy.address().port}]})).proxies;
  const node = saved.pools.at(-1).nodes[0].id;
  config.Providers = [["grouped", "openai_chat_completions"], ["gemini", "gemini_generate_content"],
    ["claude-code", "anthropic_messages"]].map(([name, type]) => ({
    id: name, name, models: ["one"], type, api_base_url: "http://127.0.0.1:9/v1",
    credentials: [...agents.filter(id => provider(id) === name), "outside"].map(id => ({ id, label: id, api_key: "synthetic-" + id }))
  }));
  let catalog = (await call({ action:"group-list" })).groups;
  assert.doesNotMatch(JSON.stringify(catalog), /synthetic-|access-opencode/);
  for (const agent of agents) {
    const member = catalog.members.find(m => m.label === provider(agent) + " · " + agent).key;
    catalog = (await call({action:"group-save", revision:catalog.revision, name:agent, members:[member],
      profiles:["fixture-" + agent], exits:{[member]:node}})).groups;
  }
  const endpoint = await startRestai(config.Providers,config);
  const send = agent => {
    const path = agent === "gemini" ? "/v1beta/models/gemini%2Fone:generateContent" :
      agent === "claude-code" ? "/v1/messages" : "/v1/chat/completions";
    return fetch(endpoint + path, {method:"POST",
      headers:{authorization:"Bearer access-"+agent,"content-type":"application/json","x-miwu-profile":"fixture-grok"},
      body:JSON.stringify(agent === "gemini" ? { contents: [{ role: "user", parts: [{ text: "test" }] }] } :
        {model:provider(agent) + "/one", max_tokens: 10, messages:[{role:"user",content:"test"}]})});
  };
  for (const agent of agents) {
    const res = await send(agent);
    assert.equal(res.status,200,await res.text());
    assert.deepEqual(seen.at(-1),["synthetic-"+agent,undefined]);
  }
  const old = catalog.groups.find(g => g.name === "opencode");
  const other = catalog.groups.find(g => g.name === "gemini");
  await call({ ...old, action: "group-save", revision: catalog.revision, members: other.members, exits: other.exits });
  const denied = await send("opencode");
  assert.ok(!denied.ok, await denied.text());
  assert.equal(seen.length, agents.length);
});

function messageStream(text, limited = false, readFile) {
  const events = [];
  const send = (type, payload = {}) => events.push("event: " + type + "\ndata: " + JSON.stringify({ type, ...payload }) + "\n\n");
  send("message_start", { message: { id: "msg_" + randomUUID(), type: "message", role: "assistant", model: "one",
    content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });
  send("content_block_start", { index: 0, content_block: readFile
    ? { type: "tool_use", id: "toolu_step", name: "Read", input: {} } : { type: "text", text: "" } });
  send("content_block_delta", { index: 0, delta: readFile
    ? { type: "input_json_delta", partial_json: JSON.stringify({ file_path: readFile }) } : { type: "text_delta", text } });
  if (limited) send("error", { error: { type: "rate_limit_error", message: "Quota exhausted" } });
  else {
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: readFile ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
    send("message_stop");
  }
  return events.join("");
}

function responsesStream(id, text, limited) {
  const part = { type: "output_text", text, annotations: [] };
  const item = { id: "msg_" + id, type: "message", role: "assistant", content: [part] };
  const response = { id: "resp_" + id, object: "response", model: "one", status: "in_progress", output: [] };
  const index = { output_index: 0, item_id: item.id, content_index: 0 };
  const events = [];
  const emit = (type, payload) => events.push("event: " + type + "\ndata: " +
    JSON.stringify({ type, sequence_number: events.length, ...payload }) + "\n\n");
  emit("response.created", { response });
  emit("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
  emit("response.content_part.added", { ...index, part: { ...part, text: "" } });
  emit("response.output_text.delta", { ...index, delta: text });
  if (limited) {
    emit("response.failed", { response: { ...response, status: "failed", error: { code: "insufficient_quota" } } });
  } else {
    emit("response.output_text.done", { ...index, text });
    emit("response.content_part.done", { ...index, part });
    emit("response.output_item.done", { output_index: 0, item });
    emit("response.completed", { response: { ...response, status: "completed", output: [item] } });
  }
  return events.join("");
}

test("a visible tool follow-up survives stream quota exhaustion inside its bound account group", {
  skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR, timeout: 60000
}, async t => {
  const config = createDefaultAppConfig();
  const catalogClis = Object.entries(agentCatalog).filter(([, client]) => client.surface === "cli" && client.mode === "launch");
  const agents = ["opencode", "kilo", "kimi", "grok", "claude-code", ...catalogClis.map(([id]) => id)];
  const messagesApi = agent => agent === "claude-code" || agentCatalog[agent]?.protocol === "Anthropic Messages";
  const responsesApi = agent => agentCatalog[agent]?.protocol === "OpenAI Responses";
  config.plugins.push({ id: "account-scheduler", config: { mode: "enforce", defaultPolicy: { strategy: "priority" } } });
  config.profile.enabled = true;
  config.profile.profiles = agents.map(agent => ({ ...config.profile.profiles[1], id: "resume-" + agent, agent, enabled: true,
    name: agent, model: "resume-" + agent + "/one", scope: "miwu" }));
  config.APIKEYS = config.profile.profiles.map(p => ({ id: "profile:" + p.id, key: "resume-key-" + p.agent, name: p.name }));
  const seen = [];
  let delivered;
  const localClaude = process.env.MIWU_TEST_CLAUDE_BIN;
  const file = process.env.HOME + "/read-fixture.txt";
  const upstream = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const key = req.headers["x-api-key"] ?? req.headers["x-goog-api-key"] ?? req.headers.authorization?.replace(/^Bearer /, "");
    const limited = key.endsWith("-a");
    const read = raw.includes("MIWU_TOOL_RESULT");
    seen.push({ key, read, prefix: raw.includes("VISIBLE_PART") });
    if (req.url.includes("/messages") && !JSON.parse(raw).stream) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ id: "msg_end", type: "message", role: "assistant", model: "one",
        content: [{ type: "text", text: limited ? "WRONG_ACCOUNT" : "MIWU_FINISHED" }], stop_reason: "end_turn",
        stop_sequence: null, usage: { input_tokens: 3, output_tokens: 1 } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const text = limited ? "VISIBLE_PART" : "MIWU_FINISHED";
    const frame = data => "data: " + JSON.stringify(data) + "\n\n";
    if (req.url.includes("streamGenerateContent")) {
      res.write(frame({ candidates: [{ content: { role: "model", parts: [{ text }] } }] }));
      if (limited) await delivered.promise;
      res.end(limited ? frame({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } }) :
        frame({ candidates: [{ finishReason: "STOP", content: { role: "model", parts: [] } }] }));
    } else if (req.url.includes("/responses")) {
      const reply = responsesStream(key, text, limited);
      if (!limited) return res.end(reply);
      const cut = reply.indexOf("event: response.failed");
      res.write(reply.slice(0, cut));
      await delivered.promise;
      res.end(reply.slice(cut));
    } else if (req.url.includes("/messages")) {
      if (localClaude && !read) return res.end(messageStream("", false, file));
      const reply = messageStream(text, limited);
      if (!limited) return res.end(reply);
      const cut = reply.indexOf("event: error");
      res.write(reply.slice(0, cut));
      await delivered.promise;
      res.end(reply.slice(cut));
    } else {
      res.write(frame({ id: "chatcmpl-first", object: "chat.completion.chunk", model: "one",
        choices: [{ index: 0, delta: { content: text }, finish_reason: null }] }));
      if (limited) await delivered.promise;
      res.end(limited ? frame({ error: { code: "insufficient_quota", message: "Quota exhausted" } }) : "data: [DONE]\n\n");
    }
  });
  t.after(async () => { await stopRestai(); upstream.closeAllConnections(); upstream.close(); });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  config.Providers = agents.map(agent => ({
    id: "resume-" + agent, name: "resume-" + agent, models: ["one"],
    type: agent === "gemini" ? "gemini_generate_content" : messagesApi(agent) ? "anthropic_messages" :
      responsesApi(agent) ? "openai_responses" : "openai_chat_completions",
    api_base_url: "http://127.0.0.1:" + upstream.address().port + "/v1",
    credentials: ["a", "b", "outside"].map(id => ({ id, label: id, api_key: agent + "-" + id }))
  }));
  const call = async request => (await manageSchedulerAccounts(request, async () => config)).groups;
  let catalog = await call({ action: "group-list" });
  for (const agent of agents) {
    const name = "resume-" + agent;
    const members = ["a", "b"].map(id => catalog.members.find(m => m.label === name + " · " + id).key);
    catalog = await call({ action: "group-save", revision: catalog.revision, name, members, profiles: [name] });
  }
  const endpoint = await startRestai(config.Providers, config);
  for (const agent of agents) {
    const model = "resume-" + agent + "/one";
    const claude = agent === "claude-code";
    const gemini = agent === "gemini";
    const key = "resume-key-" + agent;
    const from = seen.length;
    delivered = Promise.withResolvers();
    let output = "";
    if (claude && localClaude) {
      const { spawn } = await import("node:child_process");
      const { writeFileSync } = await import("node:fs");
      writeFileSync(file, "MIWU_TOOL_RESULT");
      const child = spawn(localClaude, ["--bare", "--strict-mcp-config", "--no-session-persistence",
        "--verbose", "--output-format", "stream-json", "--include-partial-messages",
        "--tools", "Read", "--allowedTools", "Read", "--model", model, "-p", "Read read-fixture.txt and report."], {
        cwd: process.env.HOME, stdio: ["ignore", "pipe", "ignore"], timeout: 25000, env: { HOME: process.env.HOME, PATH: process.env.PATH,
          CLAUDE_CONFIG_DIR: process.env.HOME + "/claude", ANTHROPIC_BASE_URL: endpoint, ANTHROPIC_API_KEY: key,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", DISABLE_TELEMETRY: "1",
          HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" }
      });
      child.stdout.on("data", chunk => {
        output += chunk;
        if (output.includes("VISIBLE_PART")) delivered.resolve();
      });
      const [code] = await once(child, "close");
      assert.equal(code, 0);
    } else {
      const messages = messagesApi(agent) ? [{ role: "assistant", content: [{ type: "tool_use", id: "step", name: "read", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "step", content: "MIWU_TOOL_RESULT" }] }] :
        [{ role: "assistant", tool_calls: [{ id: "step", type: "function", function: { name: "read", arguments: "{}" } }] },
          { role: "tool", tool_call_id: "step", content: "MIWU_TOOL_RESULT" }];
      const path = gemini ? "/v1beta/models/" + encodeURIComponent(model) + ":streamGenerateContent?alt=sse" :
        messagesApi(agent) ? "/v1/messages" : responsesApi(agent) ? "/v1/responses" : "/v1/chat/completions";
      const response = await fetch(endpoint + path, { method: "POST", headers: { authorization: "Bearer " + key,
        "content-type": "application/json" }, body: JSON.stringify(gemini ?
          { contents: [{ role: "user", parts: [{ functionResponse: { name: "read", response: { result: "MIWU_TOOL_RESULT" } } }] }] } :
          responsesApi(agent) ? { model, store: false, stream: true, input: [
            { type: "function_call", call_id: "step", name: "read", arguments: "{}" },
            { type: "function_call_output", call_id: "step", output: "MIWU_TOOL_RESULT" }] } :
          { model, messages, stream: true, max_tokens: 128 }) });
      for await (const chunk of response.body) {
        output += Buffer.from(chunk);
        // Withhold the quota error until the first text really reached this client.
        if (output.includes("VISIBLE_PART")) delivered.resolve();
      }
      if (claude) {
        assert.match(output, /rate_limit_error/);
        const retry = await fetch(endpoint + path, { method: "POST", headers: { authorization: "Bearer " + key,
          "content-type": "application/json" }, body: JSON.stringify({ model, messages, stream: false, max_tokens: 128 }) });
        output += await retry.text();
      }
      assert.equal(response.status, 200, agent + " " + output);
    }
    const expected = [{ key: agent + "-a", read: true, prefix: false }, { key: agent + "-b", read: true, prefix: !claude }];
    if (claude && localClaude) expected.unshift({ key: agent + "-a", read: false, prefix: false });
    assert.deepEqual(seen.slice(from), expected, agent + " " + output.slice(-320) + " " + JSON.stringify(seen.slice(from)));
    assert.match(output, /MIWU_FINISHED/);
    assert.match(output, /VISIBLE_PART/);
    if (!claude) assert.doesNotMatch(output, /insufficient_quota|RESOURCE_EXHAUSTED/);
    if (responsesApi(agent)) {
      const events = output.split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)));
      assert.deepEqual(events.map(event => event.sequence_number), events.map((_, i) => i));
      assert.equal(events.at(-1).response.id, "resp_" + agent + "-a");
      assert.equal(events.at(-1).response.output[0].content[0].text, "VISIBLE_PARTMIWU_FINISHED");
      assert.doesNotMatch(output, new RegExp(agent + "-b"));
    } else if (!claude && messagesApi(agent)) {
      assert.equal(output.match(/event: message_start/g)?.length, 1);
      assert.match(output, /event: message_stop/);
    }
  }
});

test("Grok Responses retries a converted stream failure only for the matching session and full tool history", {
  skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR, timeout: 30000
}, async t => {
  const config = createDefaultAppConfig();
  const id = "grok-retry";
  const model = "grok-retry/one";
  const seen = [];
  const upstream = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    seen.push([req.headers.authorization, body.includes("fixture-result")]);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (content, finish_reason = null) => "data: " + JSON.stringify({ id: "chatcmpl-" + seen.length, model: "one",
      object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason }] }) + "\n\n";
    if (seen.length === 1) {
      res.write(chunk("first part"));
      res.end('data: {"error":{"code":"insufficient_quota","message":"Quota exhausted"}}\n\n');
    } else res.end(chunk("finished", "stop") + "data: [DONE]\n\n");
  });
  t.after(async () => { await stopRestai(); upstream.closeAllConnections(); upstream.close(); });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  config.plugins.push({ id: "account-scheduler", config: { mode: "enforce", defaultPolicy: { strategy: "priority" } } });
  config.profile.enabled = true;
  config.profile.profiles = [{ ...config.profile.profiles[1], id, agent: "grok", name: id, model, scope: "miwu", enabled: true }];
  config.APIKEYS = [{ id: "profile:" + id, key: "retry-fixture", name: id }];
  config.Providers = [{ id, name: id, models: ["one"], type: "openai_chat_completions",
    api_base_url: "http://127.0.0.1:" + upstream.address().port + "/v1",
    credentials: ["a", "b"].map(id => ({ id, label: id, api_key: id })) }];
  const call = async request => (await manageSchedulerAccounts(request, async () => config)).groups;
  const catalog = await call({ action: "group-list" });
  const members = ["a","b"].map(slot => catalog.members.find(m => m.label === id + " · " + slot).key);
  await call({ action: "group-save", revision: catalog.revision, name: id, members, profiles: [id] });
  const endpoint = await startRestai(config.Providers, config);
  const send = async (session, output) => {
    const response = await fetch(endpoint + "/v1/responses", { method: "POST", headers: {
      authorization: "Bearer retry-fixture", "content-type": "application/json"
    }, body: JSON.stringify({ model, store: false, prompt_cache_key: session, stream: true,
      input: [{ role: "user", content: "read" }, { type: "function_call", call_id: "step", name: "read", arguments: "{}" },
        { type: "function_call_output", call_id: "step", output }] }) });
    assert.equal(response.status, 200);
    return response.text();
  };
  assert.match(await send("one", "fixture-result"), /response.failed/);
  assert.match(await send("two", "fixture-result"), /response.completed/);
  assert.match(await send("one", "different"), /response.completed/);
  assert.match(await send("one", "fixture-result"), /response.completed/);
  assert.deepEqual(seen, [["Bearer a", true], ["Bearer a", true], ["Bearer a", false], ["Bearer b", true]]);
});
