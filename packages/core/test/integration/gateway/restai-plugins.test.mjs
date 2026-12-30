import { standalone, echoMcp } from "./restai-standalone-fixture.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkGatewayProviderConnectivity } from "@miwu/core/providers/probe.ts";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";

async function fixture(t, responder) {
  const calls = [], rpc = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text || "{}");
    if (req.url === '/mcp') return echoMcp(req, res, body, rpc);
    calls.push({ body, headers: req.headers, path: req.url, method: req.method });
    res.setHeader("content-type", "application/json");
    const reply = responder(body, calls.length, req);
    if (typeof reply === "string") res.setHeader("content-type", "text/event-stream");
    res.end(typeof reply === "string" ? reply : JSON.stringify(reply));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { await stopRestai(); server.close(); server.closeAllConnections(); });
  return { calls, rpc, baseUrl: "http://127.0.0.1:" + server.address().port };
}

async function post(url, body, headers = {}) {
  const response = await fetch(url, { method: "POST", headers: {
    "content-type": "application/json", authorization: "Bearer test-miwu", ...headers
  }, body: JSON.stringify(body) });
  const text = await response.text();
  assert.equal(response.status, 200, text);
  return JSON.parse(text);
}
const input = { messages: [{ role: "user", content: "hello" }], max_tokens: 128 };

for (const native of [false, true]) test((native ? "Standalone " : "Managed ") + "passes agent metadata on matching protocols without forwarding credentials or hop headers", async t => {
  const { calls, baseUrl } = await fixture(t, (body, _, req) => {
    if (req.url.includes("generateContent")) return { candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] };
    if (req.url.endsWith("/messages")) return { id: "msg_test", type: "message", model: body.model,
      role: "assistant", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 2, output_tokens: 1 } };
    return { id: "chatcmpl_test", object: "chat.completion", model: body.model,
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] };
  });
  const providers = [
    { name: "Messages", type: "anthropic_messages", models: ["sonnet"] },
    { name: "Chat", type: "openai_chat_completions", models: ["text"] },
    { name: "Google", type: "gemini_generate_content", models: ["gemini"] }
  ].map(provider => ({ ...provider, baseUrl, api_key: "vendor", extraHeaders: { "Agent-Mode": "configured" } }));
  const config = createDefaultAppConfig();
  config.profile.profiles = [{ ...config.profile.profiles[0], id: "test-profile", enabled: true, model: "Messages/sonnet" }];
  config.APIKEYS = [{ id: "profile:test-profile", name: "Profile: agent", key: "profile-secret" }];
  const url = native ? (await standalone(t, providers)).endpoint : await startRestai(providers, config);
  const key = native ? "test-miwu" : "profile-secret";
  const common = { authorization: "Bearer " + key, "agent-mode": "client", "app-version": "1.0",
    "x-session-id": "conversation", "x-client-request-id": "original-client-id", "x-client-info": "test", "user-agent": "agent/test",
    cookie: "private", "cf-access-client-secret": "private", "x-session-token": "private",
    "x-goog-api-key": key, "x-auth-sub": "private", "x-miwu-field-authorization": "forged",
    "x-forwarded-for": "192.0.2.1", "x-client-api-key": "private", "x-remote-credential": "private",
    "x-openai-actor-authorization": "miwu-native-image-generation", "x-agent-signature": "private" };
  for (const [path, body, meta, auth] of [
    ["/v1/messages", { ...input, model: "Messages/sonnet" }, {
      "anthropic-beta": "test-beta", "anthropic-version": "2023-06-01", "x-claude-code-session-id": "claude", "x-stainless-lang": "js"
    }, "x-api-key"],
    ["/v1/chat/completions", { ...input, model: "Chat/text" }, {
      "x-opencode-session": "chat", "x-opencode-project": "sample", "http-referer": "https://example.test", "x-pi-session-id": "pi"
    }, "authorization"],
    ["/v1beta/models/gemini:generateContent", { contents: [{ role: "user", parts: [{ text: "hi" }] }] }, {
      "x-goog-api-client": "google-genai/test", "x-goog-user-project": "project", "x-gemini-session-id": "gemini"
    }, "x-goog-api-key"]
  ]) {
    await post(url + path, body, { ...common, ...meta });
    const { headers } = calls.at(-1);
    for (const [name, value] of Object.entries({ ...meta, "app-version": "1.0", "x-session-id": "conversation",
      "x-client-info": "test", "user-agent": "agent/test", "agent-mode": "configured" })) {
      assert.equal(headers[name], value, path + " " + name);
    }
    assert.equal(headers[auth], auth === "authorization" ? "Bearer vendor" : "vendor");
    assert.doesNotMatch(JSON.stringify(headers), /private|forged|profile-secret|test-miwu|original-client-id|miwu-native-image-generation|192\.0\.2\.1/);
  }
});

for (const native of [false, true]) test((native ? "Standalone " : "Managed ") + "provider headers match across detection and inference", async t => {
  const { calls, baseUrl } = await fixture(t, body => ({
    id: "resp_test", object: "response", model: body.model, status: "completed", output: []
  }));
  const extraHeaders = { "User-Agent": "codex_cli_rs/0.178.0", originator: "codex_cli_rs" };
  const type = "openai_responses";
  const { probe } = await checkGatewayProviderConnectivity({
    apiKey: "vendor", candidates: [{ baseUrl: baseUrl + "/v1", protocols: [type], source: "custom" }],
    models: ["one"], protocols: [type], extraHeaders, forceRefresh: true
  });
  assert.equal(probe.detectedProtocol, type);
  const providers = [{ name: "A", type, api_key: "vendor", baseUrl: baseUrl + "/v1",
    models: ["one"], capabilities: probe.capabilities, extraHeaders }];
  const url = native ? (await standalone(t, providers)).endpoint : await startRestai(providers);
  await post(url + "/v1/responses", { model: "A/one", input: "hello" },
    { "user-agent": "other-client", originator: "other", "session-id": "session", "x-codex-turn-metadata": "turn" });
  assert.equal(calls[1].headers["session-id"], "session");
  assert.equal(calls[1].headers["x-codex-turn-metadata"], "turn");
  assert.equal(calls.length, 2);
  for (const { headers } of calls) {
    assert.equal(headers["user-agent"], extraHeaders["User-Agent"]);
    assert.equal(headers.originator, extraHeaders.originator);
  }
});

for (const native of [false, true]) test((native ? "Standalone Rust " : "") + "converted Responses payload runs miwu hooks after RestAI encoding and isolates credentials", async t => {
  const { calls, baseUrl } = await fixture(t, body => ({ id: "resp_test", object: "response", model: body.model, status: "completed",
    output: [{ id: "msg_test", type: "message", role: "assistant", content: [{ type: "output_text", text: "done" }] }],
    usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } }));
  const config = createDefaultAppConfig();
  config.providerPlugins = [{ key: "test-hook", providerName: "Test", request: { query: { tag: "{{ model }}" }, bodyMerge: { nested: { a: 1 } }, bodySet: { "nested.b": "{{ model }}" }, bodyRemove: ["max_output_tokens"], headers: { "x-extra": "plugin" } } }];
  const providers = [{ name: "Test", baseUrl, type: "openai_responses", api_key: "private", models: ["model"],
    extraHeaders: { "User-Agent": "codex_cli_rs/0.178.0", originator: "codex_cli_rs", "x-provider": "yes", "content-length": "1" }, extraBody: { vendor_option: true } }];
  const url = native ? (await standalone(t, providers, {providerPlugins: config.providerPlugins})).endpoint : await startRestai(providers, config);
  await post(url + "/v1/messages", { ...input, model: "Test/model", tools: [{ name: "foo", input_schema: { type: "object", properties: {} } }] },
    { "user-agent": "other-client", originator: "other", "x-claude-code-session-id": "test-session", "x-miwu-prepare": "forged",
      "anthropic-beta": "original", "x-claude-feature": "feature", "client-version": "client", "x-trace-id": "trace" });
  const { headers, body } = calls[0];
  assert.equal(headers["user-agent"], "codex_cli_rs/0.178.0");
  assert.equal(headers.originator, "codex_cli_rs");
  assert.equal(headers.authorization, "Bearer private");
  assert.equal(headers["x-miwu-prepare"], undefined);
  assert.equal(headers["x-extra"], "plugin");
  for (const name of ["anthropic-beta", "x-claude-code-session-id", "x-claude-feature", "client-version"]) {
    assert.equal(headers[name], undefined, name);
  }
  assert.equal(headers["x-trace-id"], "trace");
  assert.equal(headers["x-provider"], "yes");
  assert.equal(body.vendor_option, true);
  assert.equal(calls[0].path, "/responses?tag=model");
  assert.deepEqual(body.nested, { a: 1, b: "model" });
  assert.equal(body.max_output_tokens, undefined);
  assert.equal(body.tools[0].strict, false);
  assert.equal(body.prompt_cache_key, "test-session");
});

for (const native of [false, true]) test((native ? "Standalone Rust " : "") + "Fusion invokes a configured internal MCP tool, hides it and resumes native Messages", async t => {
  const { calls, baseUrl, rpc } = await fixture(t, (body, turn) => {
    const useTool = turn % 2 === 1;
    const message = { id: "msg_test", type: "message", role: "assistant", model: body.model,
      content: useTool ? [{ type: "tool_use", id: "use_1", name: "echo", input: { value: "example" } }] : [{ type: "text", text: "done" }],
      usage: { input_tokens: 2, output_tokens: 3 }, stop_reason: useTool ? "tool_use" : "end_turn" };
    if (!body.stream) return message;
    const data = [
      { type: "message_start", message: { ...message, content: [], stop_reason: null } },
      { type: "content_block_start", index: 0, content_block: useTool ? { ...message.content[0], input: {} } : { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: useTool ? { type: "input_json_delta", partial_json: '{"value":"example"}' } : { type: "text_delta", text: "done" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: message.stop_reason }, usage: { output_tokens: 3 } },
      { type: "message_stop" }
    ];
    return data.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join("");
  });
  const config = createDefaultAppConfig();
  const code = `
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const { id, method, params } = JSON.parse(line);
      if (id == null) return;
      const result = method === "tools/list" ? { tools: [{ name: "echo", inputSchema: { type: "object" } }] }
        : method === "tools/call" ? { content: [{ type: "text", text: "echo " + params.arguments.value }] }
        : { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "echo", version: "1" } };
      console.log(JSON.stringify({ id, jsonrpc: "2.0", result }));
    });`;
  config.agent.mcpServers = [{ name: "echo", transport: "stdio", command: process.execPath, args: ["-e", code] }];
  config.virtualModelProfiles = [{ id: "a", key: "a", enabled: true, displayName: "a", match: { exactAliases: ["a"], prefixes: [], suffixes: [] },
    instructions: { prepend: "tool instructions" }, baseModel: { mode: "fixed", fixedModel: "Test/model" },
    execution: { mode: "tool_loop", clientToolsPolicy: "deny", streamMode: "optimistic" },
    tools: [{ name: "echo", visibility: "internal" }], materialization: { enabled: true, includeInGatewayModels: true } }];
  const providers = [{ name: "Test", baseUrl, type: "anthropic_messages", api_key: "private", models: ["model"] }];
  const url = native ? (await standalone(t, providers, {
    gateway: {port: 0, mcpServers: [{name:"echo", transport:"streamable-http", url: baseUrl + "/mcp"}]},
    virtualModelProfiles: config.virtualModelProfiles
  })).endpoint : await startRestai(providers, config);
  if (native) {
    const denied = await fetch(url + "/v1/messages", {method:"POST", headers: {authorization:"Bearer test-miwu"},
      body:JSON.stringify({...input, model:"Fusion/a", safeguards:{}})});
    assert.equal(denied.status,400);
    assert.equal(calls.length,0);
    assert.equal(rpc.length,0);
  }
  const result = await post(url + "/v1/messages", { ...input, model: "Fusion/a" });
  assert.equal(result.content[0].text, "done");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.system, "tool instructions");
  assert.equal(calls[0].body.tools[0].name, "echo");
  assert.equal(calls[1].body.messages.at(-1).content[0].content, "echo example");
  const response = await fetch(url + "/v1/messages", { method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-miwu" },
    body: JSON.stringify({ ...input, model: "Fusion/a", stream: true }) });
  const stream = await response.text();
  assert.equal(calls.length, 4, stream);
  if (native) assert.deepEqual(rpc.map(entry => entry.method),
    ["initialize", "notifications/initialized", "tools/list", "tools/call", "tools/call"]);
  assert.equal(calls[3].body.messages.at(-1).content[0].content, "echo example");
  assert.equal(stream.match(/event: message_start/g)?.length, 1);
  assert.equal(stream.match(/event: message_stop/g)?.length, 1);
  assert.match(stream, /done/);
  assert.doesNotMatch(stream, /tool_use|use_1|echo|example|event: error/);
});

test("Interactions retrieval, cancellation and deletion use the original provider and strip client credentials", async t => {
  const { calls, baseUrl } = await fixture(t, () => ({ id: "interaction_1", status: "completed", outputs: [] }));
  const url = await startRestai(["other", "google"].map(name => ({ name, type: "gemini_interactions", baseUrl: baseUrl + "/" + name, api_key: name + "-key", models: [name + "-model"] })));
  await post(url + "/v1beta/interactions", { model: "google/google-model", input: "hi" });
  for (const [method, suffix] of [["GET", "?include_input=true"], ["POST", "/cancel"], ["DELETE", ""]]) {
    const response = await fetch(url + "/v1beta/interactions/interaction_1" + suffix, { method, headers: { authorization: "Bearer test-miwu" } });
    assert.equal(response.status, 200, await response.text());
    const call = calls.at(-1);
    assert.equal(call.method, method);
    assert.equal(call.path, "/google/v1beta/interactions/interaction_1" + suffix);
    assert.equal(call.headers["x-goog-api-key"], "google-key");
    assert.equal(call.headers.authorization, undefined);
  }
});

test("media-only gateway creates and polls a video on its selected credential", async t => {
  const { calls, baseUrl } = await fixture(t, () => ({ request_id: "job_1", status: "pending" }));
  const config = createDefaultAppConfig();
  config.mediaTools.enabled = true;
  const url = await startRestai(["alpha", "beta"].map(name => ({ name, models: ["video"],
    capabilities: [{ type: "xai_video_generations", baseUrl: baseUrl + "/" + name + "/v1", source: "manual" }],
    api_key: name + "-secret", extraBody: { option: "enabled" } })), config);
  await post(url + "/v1/videos/generations", { model: "beta/video", prompt: "mock" },
    { "agent-version": "1", "x-agent-session-id": "media", "x-private-token": "private" });
  assert.equal(calls[0].headers["agent-version"], "1");
  assert.equal(calls[0].headers["x-agent-session-id"], "media");
  assert.equal(calls[0].headers["x-private-token"], undefined);
  assert.equal(calls[0].body.model, "video");
  assert.equal(calls[0].body.option, "enabled");
  const status = await fetch(url + "/v1/videos/job_1", { headers: { authorization: "Bearer test-miwu" } });
  assert.equal(status.status, 200, await status.text());
  assert.equal(calls.at(-1).path, "/beta/v1/videos/job_1");
  assert.equal(calls.at(-1).headers.authorization, "Bearer beta-secret");
});

test("large model catalogs use the next RestAI table after route 1024", { timeout: 30000 }, async t => {
  const { calls, baseUrl } = await fixture(t, () => ({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] }));
  const url = await startRestai([{ name: "Gemini", type: "gemini_generate_content", baseUrl, api_key: "secret",
    models: Array.from({ length: 520 }, (_, index) => "m" + index) }]);
  await post(url + "/v1beta/models/m519:generateContent", { contents: [{ role: "user", parts: [{ text: "hi" }] }] });
  assert.equal(calls[0].path, "/v1beta/models/m519:generateContent");
});

test("Standalone Rust routes via conditions, QuickJS, fallback and scoped keys without Node", async t => {
  const { calls, baseUrl } = await fixture(t, body => ({id:"chatcmpl_a",object:"chat.completion",model:body.model,
    choices:[{index:0,message:{role:"assistant",content:"ok"},finish_reason:"stop"}]}));
  const providers = ["A","B"].map(name => ({name, api_key:name, models:["one"], type:"openai_chat_completions", baseUrl}));
  const rule = (source, timeoutMs = 1000) => ({type:"script",script:{language:"javascript",apiVersion:1,source,timeoutMs}});
  const rules = [
    {type:"condition", condition:{left:"request.headers.x-mode",operator:"==",right:"permit"},
      rewrites:[{key:"request.body.model",value:"one"},{key:"request.header.x-target-provider",value:"A"}]},
    {...rule("while (true) {}", 25),condition:{left:"request.model",operator:"==",right:"timeout"}},
    rule('return {model:"missing",rewrites:[{key:"request.body.user",value:"discard"}]};'),
    rule('return {model:"A/one",rewrites:[{key:"request.headers.authorization",value:"unsafe"}]};'),
    rule('if(input.apiKeyId!=="limited"||input.headers.authorization||input.model!=="js"||input.summary.lastUserText!=="hello")return false;'
      + 'return {model:"A/one",rewrites:[{key:"request.body.temperature",value:0.3},'
      + '{key:"request.headers.x-script",value:"yes"},{key:"request.body.messages",operation:"array-append",value:{role:"user",content:"added"}}]};'),
    {type:"model-prefix",pattern:"time",target:"A/one"},
    {type:"condition",condition:{left:"request.auth.apiKeyId",operator:"==",right:"limited"},target:"B/one"}
  ];
  const {endpoint} = await standalone(t, providers, {APIKEYS:[{id:"limited",key:"limited-key",availableModels:["A/one"]}],Router:{rules}});
  const send = (model,headers={}) => fetch(endpoint+"/v1/chat/completions",{method:"POST",
    headers:{authorization:"Bearer limited-key","content-type":"application/json",...headers},
    body:JSON.stringify({...input,model}),signal:AbortSignal.timeout(5000)});
  for (const [model,h] of [["alias",{"x-mode":"permit"}],["js",{}],["timeout",{}]]) {
    const res = await send(model,h);
    assert.equal(res.status,200,await res.text());
  }
  assert.equal(calls[1].body.temperature,0.3);
  assert.equal(calls[1].body.messages.at(-1).content,"added");
  assert.equal(calls[1].headers["x-script"],"yes");
  assert.ok(calls.every(c => c.headers.authorization==="Bearer A"&&c.body.model==="one"&&!c.body.user));
  assert.equal((await send("denied",{"x-auth-api-key-id":"legacy"})).status,403);
  assert.equal(calls.length,3);
});

test("Managed ingress selects the Rust script and provider plugins before forwarding", async t => {
  const {calls,baseUrl} = await fixture(t, body => ({ id:"chatcmpl_r", object:"chat.completion", model:body.model,
    choices:[{index:0,message:{role:"assistant",content:"OK"},finish_reason:"stop"}] }));
  const config = createDefaultAppConfig();
  config.Router.rules = [{id:"quickjs", name:"quickjs", enabled:true, type:"script",
    script:{apiVersion:1, language:"javascript", source:'return input.model === "alias" ? {model:"A/one"} : false;', timeoutMs:1000}}];
  config.providerPlugins = [{key:"header",providerName:"A",request:{headers:{"x-route":"rust"}}}];
  const endpoint = await startRestai([{name:"A",type:"openai_chat_completions",api_key:"vendor",models:["one"],baseUrl}],config);
  const res = await fetch(endpoint+"/v1/chat/completions",{method:"POST",
    headers:{authorization:"Bearer test-miwu","content-type":"application/json"},body:JSON.stringify({...input,model:"alias"})});
  assert.equal(res.status,200,await res.text());
  assert.equal(res.headers.get("x-miwu-engine"),"restai");
  assert.equal(calls.length,1);
  assert.equal(calls[0].headers["x-route"],"rust");
  assert.equal(calls[0].body.model,"one");
});

test("Standalone Rust Fusion uses a stdio MCP peer without a JavaScript runtime on PATH", {skip:process.platform==="win32"}, async t => {
  const {calls,baseUrl} = await fixture(t,(body,n)=>({id:"chatcmpl_stdio",model:body.model,object:"chat.completion",
    choices:[{index:0,message:n===1?{role:"assistant",content:null,tool_calls:[{id:"t1",type:"function",
      function:{name:"echo",arguments:'{"value":"hi"}'}}]}:{role:"assistant",content:"ok"},finish_reason:n===1?"tool_calls":"stop"}]}));
  const code = [
    'if command -v node >/dev/null; then exit 2; fi',
    'read -r init',
    "echo '{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{\"tools\":{}}}}'",
    'read -r notification', 'read -r list',
    "echo '{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[{\"name\":\"echo\",\"inputSchema\":{\"type\":\"object\"}}]}}'",
    'read -r call',
    "echo '{\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"from stdio\"}]}}'"
  ].join("\n");
  const profile = {key:"local",match:{exactAliases:["alias"]},baseModel:{mode:"fixed",fixedModel:"A/one"},
    execution:{mode:"tool_loop"},tools:[{name:"echo",visibility:"internal"}],materialization:{enabled:true,includeInGatewayModels:true}};
  const {endpoint} = await standalone(t,[{name:"A",baseUrl,type:"openai_chat_completions",models:["one"],api_key:"vendor"}],
    {gateway:{port:0,mcpServers:[{name:"echo",transport:"stdio",command:"/bin/sh",args:["-c",code],startupTimeoutMs:1000,requestTimeoutMs:1000}]},
      virtualModelProfiles:[profile],APIKEYS:[{id:"limited",key:"denied",availableModels:["other"]}]});
  const list = async key => (await (await fetch(endpoint+"/v1/models",{headers:{authorization:"Bearer "+key}})).json()).data.map(m => m.id);
  assert.ok((await list("test-miwu")).includes("Fusion/local"));
  assert.deepEqual(await list("denied"),[]);
  const result = await post(endpoint+"/v1/chat/completions",{...input,model:"alias"});
  assert.equal(result.choices[0].message.content,"ok");
  assert.deepEqual(calls[1].body.messages.at(-1),{role:"tool",tool_call_id:"t1",content:"from stdio"});
});

test("Standalone Rust reloads router files and replaces the vendor credential on matched routes only", async t => {
  const dir = await mkdtemp(join(tmpdir(), "miwu-router-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const custom = join(dir, "route.mjs");
  const script = join(dir, "select.js");
  await writeFile(custom, 'export default async (req, config) => req.body.model === "custom" ? config.Providers[0].name + "/one" : undefined;');
  await writeFile(script, 'return {model:"B/one"};');
  const {calls,baseUrl} = await fixture(t, body => ({id:"chatcmpl_r",object:"chat.completion",model:body.model,
    choices:[{index:0,message:{role:"assistant",content:"ok"},finish_reason:"stop"}]}));
  const providers = ["A","B"].map(name=>({name,type:"openai_chat_completions",baseUrl,api_key:name,models:["one"]}));
  const {endpoint} = await standalone(t,providers,{CUSTOM_ROUTER_PATH:custom,
    Router:{rules:[{type:"script",script:{file:script,timeoutMs:1000}}]},
    providerPlugins:[{key:"auth",providerName:"A",auth:{removeHeaders:["authorization"],headers:{"x-api-key":"replaced"}}}]
  });
  const send = model => post(endpoint+"/v1/chat/completions",{...input,model});
  await send("custom");
  await send("rule");
  await writeFile(script, 'return await api.fs.exists(' + JSON.stringify(custom) + ').then(ok => ok && {model:"A/one"});');
  await send("rule");
  assert.deepEqual(calls.map(c => [c.headers.authorization,c.headers["x-api-key"]]),
    [[undefined,"replaced"],["Bearer B",undefined],[undefined,"replaced"]]);
});

test("Fusion optimistic SSE forwards text before a split tool call and shifts continuation indices", {timeout:15000}, async t => {
  let release;
  const gate = new Promise(resolve => release = resolve);
  const rpc = [];
  let turns = 0;
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    if (req.url === "/mcp") return echoMcp(req, res, JSON.parse(data || "{}"), rpc);
    const first = ++turns === 1;
    res.writeHead(200,{"content-type":"text/event-stream"});
    const packet = e => "event: " + e.type + "\r\ndata: " + JSON.stringify(e) + "\r\n\r\n";
    res.write(packet({type:"message_start",message:{id:"msg_stream",type:"message",role:"assistant",model:"one",content:[]}}));
    res.write(packet({type:"content_block_start",index:0,content_block:{type:"text",text:""}}));
    res.write(packet({type:"content_block_delta",index:0,delta:{type:"text_delta",text:first?"先返回":"结束"}}));
    res.write(packet({type:"content_block_stop",index:0}));
    if (first) {
      await gate;
      res.write(packet({type:"content_block_start",index:1,content_block:{type:"tool_use",id:"private_id",name:"echo",input:{}}}));
      for (const partial_json of ['{"value":','"private"}']) {
        res.write(packet({type:"content_block_delta",index:1,delta:{type:"input_json_delta",partial_json}}));
      }
      res.write(packet({type:"content_block_stop",index:1}));
    }
    res.write(packet({type:"message_delta",delta:{stop_reason:first?"tool_use":"end_turn"},usage:{output_tokens:2}}));
    res.end(packet({type:"message_stop"}));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{release(); server.close(); server.closeAllConnections();});
  const baseUrl="http://127.0.0.1:"+server.address().port;
  const {endpoint} = await standalone(t,[{name:"A",baseUrl,type:"anthropic_messages",models:["one"],api_key:"vendor"}],{
    gateway:{port:0,mcpServers:[{transport:"streamable-http",url:baseUrl+"/mcp"}]},
    virtualModelProfiles:[{key:"visible",baseModel:{mode:"fixed",fixedModel:"A/one"},
      execution:{mode:"tool_loop",streamMode:"optimistic"},tools:[{name:"echo",visibility:"internal"}]}]
  });
  const res=await fetch(endpoint+"/v1/messages",{method:"POST",headers:{authorization:"Bearer test-miwu","content-type":"application/json"},
    body:JSON.stringify({...input,model:"Fusion/visible",stream:true}), signal:AbortSignal.timeout(6000)});
  const decoder=new TextDecoder();
  let text="";
  for await(const chunk of res.body){
    text+=decoder.decode(chunk,{stream:true});
    if(text.includes("先返回")) release();
  }
  assert.match(text,/先返回[\s\S]*结束/);
  assert.doesNotMatch(text,/private|tool_use|echo|event: error/);
  assert.equal(turns,2);
  assert.equal(rpc.filter(r=>r.method==="tools/call").length,1);
  const events=text.split(/\r?\n/).filter(line=>line.startsWith("data: ")).map(line=>JSON.parse(line.slice(6)));
  assert.equal(events.filter(e=>e.type==="message_start").length,1);
  assert.equal(events.filter(e=>e.type==="message_stop").length,1);
  assert.deepEqual(events.filter(e=>e.type==="content_block_start").map(e=>e.index),[0,1]);
});
