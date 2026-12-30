import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { localAddress } from "@miwu/core/agents/catalog/managed/endpoint.ts";
import { REQUEST_LOGS_DB_FILE } from "@miwu/core/config/constants.ts";
import { closeRequestLogRuntime, requestLogRuntime, RequestLogStore } from "@miwu/core/observability/request-log-store.ts";
import { UsageStore } from "@miwu/core/usage/store.ts";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import { standalone } from "./restai-standalone-fixture.mjs";

// Managed gateway tests write usage and prune logs when the gateway starts.
assert.ok(process.env.MIWU_INTERNAL_USER_DATA_DIR && process.env.MIWU_INTERNAL_HOME_DIR,
  "Run gateway tests through build/run-tests.mjs with an isolated data directory");

const auth = { authorization: "Bearer test-miwu", "content-type": "application/json" };
const batch = Array.from({length: 8}, (_, n) => "batch" + n);
const rates = { inputPerMillionUsd: 2, outputPerMillionUsd: 6, cacheReadPerMillionUsd: 1 };
async function mock(t, received) {
  const server = createServer(async (req, res) => {
    received?.push(req.headers);
    let input = "";
    for await (const chunk of req) input += chunk;
    const { model, stream } = JSON.parse(input);
    const usage = { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14, prompt_tokens_details: { cached_tokens: 3 },
      completion_tokens_details: { reasoning_tokens: 2 } };
    const base = { id: "chatcmpl_test", model, object: "chat.completion.chunk" };
    res.setHeader("set-cookie", "private-upstream");
    if (model === "headers") {
      res.writeHead(200, {"content-type":"application/json","x-gateway-billing-input-tokens":"10",
        "x-gateway-billing-cache-read-tokens":"3","x-gateway-billing-output-tokens":"4"});
      res.end(JSON.stringify({...base,object:"chat.completion",choices:[{index:0,message:{role:"assistant",content:"hello"},finish_reason:"stop"}]}));
    } else if (model === "failed") {
      res.writeHead(503, {"content-type": "application/json", "retry-after":"0"});
      res.end('{"error":{"message":"synthetic failure"}}');
    } else if (stream) {
      res.writeHead(200, {"content-type":"text/event-stream"});
      const frame = v => "data: " + JSON.stringify({...base, ...v}) + "\r\n\r\n";
      res.write(frame({choices:[{index:0,delta:{content:"hello"}}]}));
      if (model === "cut") return res.end();
      if (model === "abort") return;
      if (model === "inband") return res.end('event: error\r\ndata: {"error":{"message":"intentional stream error"}}\r\n\r\ndata: [DONE]\r\n\r\n');
      await sleep(20);
      res.write(frame({choices:[{index:0,delta:{content:"world"},finish_reason:"stop"}]}));
      res.end(frame({choices:[], usage}) + "data: [DONE]\r\n\r\n");
    } else {
      res.writeHead(200, {"content-type":"application/json"});
      if (model.startsWith("batch")) { res.write(" "); await sleep(180); }
      const content = model === "large" ? "hello".repeat(40000) + "TAIL" : "hello";
      res.end(JSON.stringify(model === "embed"
        ? { object:"list", data:[{object:"embedding",index:0,embedding:[0.5]}], usage:{prompt_tokens:5,total_tokens:5} }
        : {...base, object:"chat.completion", choices:[{index:0,message:{role:"assistant",content},finish_reason:"stop"}],usage}));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server,"listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return {name:"Probe",type:"openai_chat_completions",baseUrl:"http://127.0.0.1:" + server.address().port + "/v1",api_key:"private-vendor",
    models:["headers","abort","json","sse","failed","cut","inband","embed","large",...batch],billing:rates};
}

async function send(url, model, {path = "/v1/chat/completions", headers = {}, stream = false} = {}) {
  const res = await fetch(url + path, {method:"POST",
    headers:{...auth,cookie:"private-client","x-client-name":"desktop-probe","x-other-token":"hidden-value",...headers},
    body:JSON.stringify({model:"Probe/" + model,...(model === "embed" ? {input:"embed"} :
      {messages:[{role:"user",content:"hello"}],max_tokens:64,stream})}),signal:AbortSignal.timeout(10000)});
  const body = await res.text();
  return {code:res.status,body,engine:res.headers.get("x-miwu-engine")};
}
function rows(dir, name="usage", table="usage_events") {
  const db = new DatabaseSync(join(dir,name+".sqlite"),{readOnly:true});
  try { return db.prepare("SELECT * FROM "+table+" ORDER BY rowid").all(); } finally {db.close();}
}
async function waitFor(read) {
  for (let i=0; i<100; i++) {
    if (await read()) return;
    await sleep(30);
  }
  assert.fail("Gateway writer did not flush in time");
}

for (const managed of [false, true]) test((managed ? "host-routed" : "standalone") + " logs actual outbound headers separately from redacted agent headers without body capture", async t => {
  const received = [];
  const provider = await mock(t, received);
  provider.extraHeaders = { "User-Agent": "configured", "x-added": "new", "x-company-secret": "private-custom" };
  const config = createDefaultAppConfig();
  config.observability = { ...config.observability, requestLogs: true, requestLogBodyCapture: "none" };
  config.APIKEYS = [{ id: "log-test", key: "private-profile", limits: { maxRequests: 3, windowMs: 86400000 } }];
  const { endpoint, dir, stop } = managed
    ? { endpoint: await startRestai([provider], config), dir: dirname(REQUEST_LOGS_DB_FILE), stop: stopRestai }
    : await standalone(t, [provider], { observability: config.observability });
  if (managed) t.after(stopRestai);
  const headers = { "user-agent": "original", "x-keep": "client", "x-client-request-id": "client-only",
    "x-private": "Bearer private-custom", ...(managed && { authorization: "Bearer private-profile" }) };
  for (const model of ["json", "failed", "embed"]) {
    const result = await send(endpoint, model, { headers, path: model === "embed" ? "/v1/embeddings" : undefined });
    assert.equal(result.code, model === "failed" ? 503 : 200);
  }
  await stop();
  const logs = rows(dir, "request-logs", "request_logs").slice(-3);
  const traces = rows(dir, "request-logs", "request_route_traces").slice(-3);
  assert.equal(traces.length, 3);
  assert.doesNotMatch(JSON.stringify([logs, traces]), /private-|test-miwu|hidden-value|x-miwu-field-/);
  for (const [index, row] of traces.entries()) {
    const trace = JSON.parse(row.trace_json);
    const agent = trace.ingressSnapshot.headers;
    const upstream = trace.finalSnapshot.headers;
    assert.equal(trace.finalSnapshot.headerSource, "upstream");
    assert.deepEqual(agent, JSON.parse(logs[index].request_headers));
    assert.equal(agent["user-agent"], "original");
    assert.equal(agent["x-client-request-id"], "client-only");
    assert.equal(agent["x-private"], "[redacted]");
    assert.equal(agent.cookie, "[redacted]");
    assert.equal(agent.authorization, "[redacted]");
    assert.equal(upstream.authorization, "[redacted]");
    assert.equal(upstream["x-company-secret"], "[redacted]");
    assert.equal(upstream.cookie, undefined);
    assert.equal(upstream["x-client-request-id"], undefined);
    for (const key of ["user-agent", "x-keep", "x-added", "content-type"]) {
      assert.equal(upstream[key], received[index][key], key);
    }
    assert.equal(upstream["user-agent"], "configured");
    assert.equal(upstream["x-added"], "new");
    assert.equal(upstream["x-keep"], "client");
    assert.equal(logs[index].request_body_text, "");
  }
});

test("local agent addresses log the final upstream fields without leaking address credentials or private callback headers", async t => {
  requestLogRuntime.options.workerFile = join(process.cwd(), ".test-dist/core/runtime/request-log-worker.js");
  t.after(() => closeRequestLogRuntime());
  const config = createDefaultAppConfig();
  config.observability.requestLogs = true;
  config.observability.requestLogBodyCapture = "none";
  config.profile.profiles = [{ id: "local", name: "Local", agent: "openbot", scope: "miwu", model: "Probe/json",
    availableModels: ["Probe/json"], enabled: true }];
  config.APIKEYS = [{ id: "profile:local", key: "private-profile", name: "Local" }];
  const received = [];
  const provider = await mock(t, received);
  provider.extraHeaders = { "x-test": "provider", "x-custom-token": "private-token" };
  const endpoint = await startRestai([provider], config);
  t.after(stopRestai);
  const address = localAddress(endpoint, "openbot", "private-profile");
  const store = new RequestLogStore(REQUEST_LOGS_DB_FILE);
  try {
    const response = await fetch(address + "/v1/chat/completions", {
      method: "POST", headers: { "content-type": "application/json", "x-test": "local", "x-task": "agent-header-test" },
      body: JSON.stringify({ model: "Probe/json", messages: [{role:"user",content:"hello"}] })
    });
    assert.equal(response.status, 200, await response.text());
    assert.equal(response.headers.has("x-miwu-log-headers"), false);
    assert.equal(received[0]["x-miwu-log-headers"], undefined);
    const find = async () => (await store.list({pageSize:100})).items.find(r => r.requestHeaders["x-task"] === "agent-header-test");
    await waitFor(find);
    const detail = await store.getDetail({ id: (await find()).id });
    assert.equal(detail.requestHeaders["x-test"], "local");
    assert.equal(detail.routeTrace.finalSnapshot.headerSource, "upstream");
    assert.equal(detail.routeTrace.finalSnapshot.headers["x-test"], "provider");
    assert.equal(detail.routeTrace.finalSnapshot.headers["x-custom-token"], "[redacted]");
    assert.equal(detail.routeTrace.finalSnapshot.headers.authorization, "[redacted]");
    assert.doesNotMatch(JSON.stringify(detail), /private-|miwu-client|x-miwu-log-headers/);
    assert.ok(!JSON.stringify(detail).includes(address.split("/").at(-1)));
  } finally { await store.close(); }
});

test("native agent logs retain cross-day metadata without retaining prompts or full headers", async t => {
  const provider = await mock(t);
  const { dir, endpoint, stop } = await standalone(t, [provider], {
    observability: { requestLogs: true, agentAnalysis: false, requestLogBodyCapture: "all" }
  });
  const result = await send(endpoint, "json", { headers: { "user-agent": "codex-cli", "x-codex-session-id": "from-native" } });
  assert.equal(result.code, 200);
  await stop();
  const path = join(dir, "request-logs.sqlite");
  const db = new DatabaseSync(path);
  try {
    const age = new Date(Date.now() - 36 * 3_600_000).toISOString();
    db.prepare("UPDATE request_logs SET created_at = ?, completed_at = ?").run(age, age);
  } finally { db.close(); }
  const store = new RequestLogStore(path);
  try {
    assert.equal((await store.analyze({ range: "24h" })).totals.requestCount, 0);
    const week = await store.analyze({ range: "7d", agent: "codex" });
    assert.equal(week.sessions[0]?.id, "from-native");
    assert.equal(week.totals.totalTokens, 14);
    assert.equal(week.hasArchivedRequests, true);
    assert.doesNotMatch(JSON.stringify(rows(dir, "request-logs", "agent_history")), /private-|hidden-value|hello/);
  } finally { await store.close(); }
});

test("standalone idle streams time out after headers despite RestAI keepalives", async t => {
  const provider = await mock(t);
  const { endpoint } = await standalone(t, [provider], { API_TIMEOUT_MS: 2000 });
  const response = await fetch(endpoint + "/v1/messages", {
    method: "POST", headers: auth,
    body: JSON.stringify({ model: "Probe/abort", messages: [{ role: "user", content: "hello" }], max_tokens: 32, stream: true }),
    signal: AbortSignal.timeout(8000)
  });
  assert.equal(response.status, 200);
  await assert.rejects(response.text(), error => error.name === "TypeError");
});

test("standalone Rust records errors, late SSE usage, cache pricing and embeddings in both desktop stores", async t => {
  const provider = await mock(t);
  const {dir,endpoint,stop} = await standalone(t,[provider],{observability:{requestLogs:true,requestLogBodyCapture:"all"}});
  for (const model of ["json","sse","inband","cut","failed","embed","missing","invalid-key"]) {
    const result = await send(endpoint,model,{stream:["sse","inband","cut"].includes(model),
      path:model==="embed"?"/v1/embeddings":undefined,headers:model==="invalid-key"?{authorization:"Bearer private-invalid"}:{}});
    assert.equal(result.code,({failed:503, missing:400, "invalid-key":401})[model] ?? 200);
  }
  await stop();
  const events=rows(dir);
  assert.deepEqual(events.map(e=>e.status_code),[200,200,502,502,503,200,400,401]);
  const logs=rows(dir,"request-logs","request_logs");
  assert.deepEqual(logs.map(e=>e.request_id),events.map(e=>e.request_id));
  assert.deepEqual(logs.map(e=>e.gateway_status_code),[200,200,200,200,503,200,400,401]);
  assert.doesNotMatch(JSON.stringify(logs),/private-|test-miwu|hidden-value/);
  for(const e of events.slice(0,2)){
    assert.deepEqual([e.client,e.input_tokens,e.output_tokens,e.cache_read_tokens,e.total_tokens,e.cost_usd,e.cost_source],
      ["desktop-probe",7,4,3,14,0.000041,"custom"]);
  }
  assert.equal(events[5].input_tokens,5);
  const db=join(dir,"request-logs.sqlite");
  const store=new RequestLogStore(db);
  const usage=new UsageStore(join(dir,"usage.sqlite"),{requestLogDbFile:db});
  try {
    const page=await store.list({pageSize:100});
    assert.equal(page.total,8);
    const details=await Promise.all(logs.map(({id})=>store.getDetail({id})));
    assert.equal(details[1].isStream,true);
    assert.equal(details[1].reasoningTokens,2);
    assert.equal(details[1].routeTrace.hops[0].target.provider,"Probe");
    assert.ok(details[1].timeToFirstTextMs>=0);
    assert.match(details[2].error,/intentional stream error/);
    assert.match(details[3].error,/terminal event/);
    assert.equal(details[3].ok,false);
    assert.equal(details[3].streamSpeedSampleStatus,"partial");
    const stats=await usage.getStats("today",{includeProxy:true});
    assert.equal(stats.totals.requestCount,8);
    assert.equal(stats.totals.totalTokens,33);
  } finally {await store.close();}
});

test("managed Rust logs all eight concurrent original provider exchanges before conversion",async t=>{
  const config=createDefaultAppConfig();
  config.observability.requestLogs=true;
  config.observability.requestLogBodyCapture="all";
  const endpoint=await startRestai([await mock(t)],config);
  t.after(stopRestai);
  const responses=await Promise.all(batch.map(m=>send(endpoint,m,{path:"/v1/messages"})));
  for(const r of responses){
    assert.equal(r.engine,"restai");
    assert.equal(JSON.parse(r.body).type,"message");
  }
  const store=new RequestLogStore(REQUEST_LOGS_DB_FILE);
  try {
    const list=async()=> (await store.list({pageSize:100,provider:"Probe"})).items.filter(r=>batch.includes(r.model));
    await waitFor(async()=> (await list()).length>=8);
    const entries=await list();
    assert.equal(new Set(entries.map(r=>r.requestId)).size,8);
    for(const entry of entries){
      const d=await store.getDetail({id:entry.id});
      assert.ok(d.requestId.startsWith("native-"));
      assert.equal(JSON.parse(d.requestBody.text).model,entry.model);
      const raw=JSON.parse(d.responseBody.text);
      assert.equal(raw.model,entry.model);
      assert.equal(raw.usage.prompt_tokens,10);
      assert.equal(d.totalTokens,14);
    }
  }finally{await store.close();}
});

test("sampling and body limits leave usage intact and retain failed requests", async t=>{
  const p=await mock(t);
  for(const capture of ["none","errors","all"]){
    const {dir,endpoint,stop}=await standalone(t,[p],{observability:{requestLogs:true,requestLogBodyCapture:capture,requestLogMaxBodyBytes:9,requestLogSuccessSampleRate:capture==="all"?0:1}});
    await send(endpoint,"json");
    await send(endpoint,"failed");
    await stop();
    const events=rows(dir);
    assert.equal(events.length,2);
    assert.equal(events[0].total_tokens,14);
    const logs=rows(dir,"request-logs","request_logs");
    assert.equal(logs.length,capture==="all"?1:2);
    if(logs.length===2)assert.equal(logs[0].request_body_text+logs[0].response_body_text,"");
    const failed=logs.at(-1);
    assert.equal(failed.request_body_text.length,capture==="none"?0:9);
    assert.equal(failed.response_body_text.length,capture==="none"?0:9);
    assert.equal(failed.response_body_truncated,1);
    assert.ok(failed.response_body_size_bytes>9);
  }
});

test("analysis-only mode observes external writes, sidecar chunks and fallback trace", async t=>{
  const p=await mock(t);
  const {dir,endpoint,stop}=await standalone(t,[p],{observability:{agentAnalysis:true,requestLogBodyCapture:"all"}, Router:{fallback:{mode:"model-chain",models:["Probe/large"]}}});
  const store=new RequestLogStore(join(dir,"request-logs.sqlite"));
  try {
    assert.equal((await store.analyze()).scannedRequestCount,0);
    assert.equal((await send(endpoint,"failed")).code,200);
    await waitFor(async()=> (await store.list()).total===1);
    assert.equal((await store.analyze()).scannedRequestCount,1);
    const d=await store.getDetail({id:(await store.list()).items[0].id});
    assert.equal(d.routeTrace.attemptCount,2);
    assert.deepEqual(d.routeTrace.hops.map(h=>h.outcome.statusCode),[503,200]);
    assert.deepEqual(d.retryAttempts.map(r=>r.status),["503","200"]);
    assert.equal(d.responseModel,"large");
    assert.ok(d.responseBody.bodyRef);
    const chunk=await store.getBodyChunk({id:d.id,side:"response",offset:199990,length:1000});
    assert.match(chunk.text,/TAIL/);
    assert.equal(chunk.eof,true);
  }finally{await store.close();await stop();}
});

for(const managed of [false,true]) test((managed?"host-routed":"standalone")+" WebSocket logs one correlated entry per Responses turn",async t=>{
  const server=createServer();
  const wss=new WebSocketServer({server});
  let turn = 0;
  wss.on("connection",ws=>ws.on("message",()=>{
    const id = "resp_obs_" + ++turn;
    ws.send(JSON.stringify({type:"response.output_text.delta",delta:"hello"}));
    if (turn === 1) ws.send(JSON.stringify({type:"responsesapi.websocket_timing",timing_metrics:{
      response_id:id, num_engine_calls:1, num_sampled_tokens_total:3, engine_iapi_sampling_total_ms:125
    }}));
    ws.send(JSON.stringify({type:"response.completed",response:{id,model:"one",status:"completed",output:[],usage:{input_tokens:5,output_tokens:3,total_tokens:8}}}));
  }));
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(()=>{for(const peer of wss.clients)peer.terminate();wss.close();server.close();});
  const providers=[{name:"A",type:"openai_responses",api_key:"private-vendor",models:["one"],billing:rates,
    extraHeaders: { "x-ws-test": "provider" },
    baseUrl:"http://127.0.0.1:"+server.address().port+"/v1/responses"}];
  const config=createDefaultAppConfig();
  config.observability.requestLogs=true;
  config.observability.requestLogBodyCapture="all";
  config.APIKEYS=[{id:"ws-test-id",key:"ws-limited",limits:{maxRequests:4,windowMs:86400000}}];
  const {dir,endpoint,stop}=managed
    ? {dir:dirname(REQUEST_LOGS_DB_FILE),endpoint:await startRestai(providers,config),stop:stopRestai}
    : await standalone(t,providers,{observability:{requestLogs:true,requestLogBodyCapture:"all"}});
  if(managed)t.after(stopRestai);
  const peer=new WebSocket(endpoint.replace(/^http/,"ws")+"/v1/responses",{headers:{
    ...(managed ? {authorization:"Bearer ws-limited"} : auth), "x-ws-test": "client", originator: "ws-agent" }});
  t.after(()=>peer.terminate());
  await once(peer,"open");
  for (let n = 1; n <= 2; n++) {
    peer.send(JSON.stringify({type:"response.create",model:"A/one",input:"hello"}));
    await waitFor(()=>rows(dir).filter(r=>r.provider==="A"&&r.model==="one").length===n);
  }
  peer.close();await once(peer,"close");
  await stop();
  const logs=rows(dir,"request-logs","request_logs").filter(r=>r.provider==="A"&&r.model==="one");
  assert.equal(logs.length,2);
  const traces = rows(dir, "request-logs", "request_route_traces").filter(row => logs.some(log => log.request_id === row.request_id));
  assert.equal(traces.length, 2);
  assert.doesNotMatch(JSON.stringify(traces), /private-vendor|ws-limited|test-miwu/);
  for (const row of traces) {
    const { ingressSnapshot, finalSnapshot } = JSON.parse(row.trace_json);
    assert.equal(ingressSnapshot.headers["x-ws-test"], "client");
    assert.equal(finalSnapshot.headers["x-ws-test"], "provider");
    assert.equal(finalSnapshot.headers.originator, "ws-agent");
    assert.equal(finalSnapshot.headers.authorization, "[redacted]");
    assert.equal(finalSnapshot.headers["sec-websocket-key"], "[redacted]");
  }
  const metrics = n => JSON.parse(logs.find(r => r.response_body_text.includes("resp_obs_" + n)).stream_metrics_json);
  assert.equal(metrics(1).upstreamSamplingMs, 125);
  assert.equal(metrics(2).upstreamSamplingMs, undefined);
  assert.equal(metrics(2).sampleStatus, "batched_output");
  if (managed) assert.equal(logs[0].api_key_name, "ws-test-id");
  assert.equal(logs[0].total_tokens,8);
  assert.match(logs[0].response_body_text,/response.output_text.delta/);
  assert.match(logs[0].response_body_text,/response.completed/);
});


test("Rust migrates legacy SQLite in place and expires only unreferenced request bodies", async t => {
  const bodyPath = (dir, name) => join(dir, "request-log-bodies", "ab", name);
  const beforeStart = async dir => {
    const usage = new DatabaseSync(join(dir, "usage.sqlite"));
    usage.exec("CREATE TABLE usage_events(id INTEGER PRIMARY KEY,created_at TEXT,model TEXT,total_tokens INTEGER);" +
      "INSERT INTO usage_events VALUES(1,'2020-01-01T00:00:00.000Z','legacy-model',77)");
    usage.close();
    await mkdir(join(dir, "request-log-bodies", "ab"), {recursive:true});
    for (const name of ["ab-share", "ab-old"]) await writeFile(bodyPath(dir,name), name);
    const db = new DatabaseSync(join(dir, "request-logs.sqlite"));
    db.exec("CREATE TABLE request_logs(id INTEGER PRIMARY KEY,source_usage_id INTEGER,created_at TEXT,method TEXT,path TEXT," +
      "request_body_ref TEXT DEFAULT '',response_body_ref TEXT DEFAULT '',status_code INTEGER,ok INTEGER);" +
      "INSERT INTO request_logs VALUES(1,NULL,'2000-01-01','POST','/old','ab-old','ab-share',200,1);" +
      "INSERT INTO request_logs VALUES(2,1,'2000-01-01','POST','/imported','','',200,1);" +
      "INSERT INTO request_logs VALUES(3,NULL,strftime('%Y-%m-%dT%H:%M:%fZ','now','-36 hours'),'POST','/existing','ab-share','',403,0);" +
      "CREATE TABLE request_log_pending_updates(request_id TEXT PRIMARY KEY,received_at INTEGER NOT NULL,update_json TEXT NOT NULL);");
    db.close();
  };
  const {dir,endpoint,stop}=await standalone(t,[await mock(t)],{beforeStart,observability:{requestLogs:true,requestLogRetentionDays:3,requestLogBodyCapture:"all"}});
  assert.equal((await send(endpoint,"json")).code,200);
  await stop();
  const events=rows(dir);
  assert.equal(events[0].total_tokens,77);
  assert.equal(events[0].logical_model,"legacy-model");
  assert.equal(events[1].total_tokens,14);
  const logs=rows(dir,"request-logs","request_logs");
  assert.deepEqual(logs.map(r=>r.path),["/imported","/existing","/v1/chat/completions"]);
  assert.equal(logs[1].gateway_status_code,403);
  assert.equal(logs[2].request_id,events[1].request_id);
  assert.equal(await readFile(bodyPath(dir,"ab-share"),"utf8"),"ab-share");
  await assert.rejects(readFile(bodyPath(dir,"ab-old")), {code:"ENOENT"});
  const store=new RequestLogStore(join(dir,"request-logs.sqlite"));
  try {
    const detail=await store.getDetail({id:logs[2].id});
    assert.equal(detail.totalTokens,14);
    assert.equal(detail.routeTrace.attemptCount,1);
  } finally {await store.close();}
});

test("host-routed requests use the same Rust observer without a second desktop log",async t=>{
  const config=createDefaultAppConfig();
  config.observability.requestLogs=true;
  config.observability.requestLogBodyCapture="all";
  config.APIKEYS=[{id:"constrained",name:"Test key",key:"limited",limits:{maxRequests:3,windowMs:86400000}}];
  const p=await mock(t);
  const endpoint=await startRestai([p],config);
  t.after(stopRestai);
  const store=new RequestLogStore(REQUEST_LOGS_DB_FILE);
  const state=await store.list({pageSize:100});
  try{
    const headers={authorization:"Bearer limited","x-miwu-observation":"forged"};
    const normal=await send(endpoint,"json",{path:"/v1/messages",headers});
    assert.equal(normal.code,200);
    assert.equal(JSON.parse(normal.body).type,"message");
    assert.equal((await send(endpoint,"cut",{stream:true,headers})).code,200);
    assert.equal((await send(endpoint,"embed",{path:"/v1/embeddings",headers})).code,200);
    assert.equal((await send(endpoint,"json",{headers:{authorization:"Bearer invalid"}})).code,401);
    await waitFor(async()=> (await store.list()).total>=state.total+4);
    const page=await store.list({pageSize:100});
    assert.equal(page.total,state.total+4);
    const records=page.items.filter(r=>!state.items.some(old=>old.id===r.id));
    assert.ok(records.every(r=>r.requestId.startsWith("native-")));
    assert.ok(records.some(r=>r.statusCode===401));
    assert.ok(records.every(r=>r.apiKeyName===(r.statusCode===401 ? undefined : "Test key")));
    assert.equal(records.find(r=>r.model==="cut").statusCode,502);
    assert.equal(records.find(r=>r.model==="embed").totalTokens,5);
    const d=await store.getDetail({id:records.find(r=>r.model==="json").id});
    assert.equal(d.provider,"Probe");
    assert.equal(d.costUsd,0.000041);
    assert.equal(JSON.parse(d.responseBody.text).usage.prompt_tokens,10);
  }finally{await store.close();}
});

test("standalone multipart logs form fields and excludes binary file data",async t=>{
  const upstream=createServer(async(req,res)=>{
    for await (const _ of req) { /* drain uploaded data */ }
    res.writeHead(200,{"content-type":"application/json"});
    res.end('{"data":[],"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}');
  });
  upstream.listen(0,"127.0.0.1");await once(upstream,"listening");
  t.after(()=>{upstream.closeAllConnections();upstream.close();});
  const media={name:"Media",api_key:"vendor",models:["image"],billing:rates,capabilities:[
    {type:"openai_image_generations",source:"manual",baseUrl:"http://127.0.0.1:"+upstream.address().port+"/v1"}]};
  const {dir,endpoint,stop}=await standalone(t,[media],{observability:{requestLogs:true,requestLogBodyCapture:"all"}});
  const data=new FormData();
  data.set("model","Media/image");
  data.set("prompt","保留文本");
  data.append("image",new Blob(["sensitive-file-data"]),"private.png");
  const result=await fetch(endpoint+"/v1/images/edits",{method:"POST",headers:{authorization:"Bearer test-miwu"},body:data});
  assert.equal(result.status,200,await result.text());
  await stop();
  const logs=rows(dir,"request-logs","request_logs");
  assert.equal(logs.length,1);
  assert.equal(logs[0].total_tokens,3);
  assert.match(logs[0].request_body_text,/保留文本/);
  assert.doesNotMatch(JSON.stringify(logs),/sensitive-file-data|private.png/);
});

test("routing and billing survive the default metadata-only capture policy", async t=>{
  const p=await mock(t);
  delete p.billing;
  const {dir,endpoint,stop}=await standalone(t,[p],{
    observability:{requestLogs:true},
    plugins:[{permissions:["core-gateway-config"],coreGateway:{config:{billing:{rates:{openai:rates}}}}}],
    Router:{rules:[{id:"rule-1",name:"Test route",type:"script",script:{source:'return {model:"Probe/headers"};'}}]}
  });
  const result=await send(endpoint,"alias",{headers:{"x-miwu-profile":"forged","x-client-name":"Profile: forged","x-auth-api-key-id":"profile:forged"}});
  assert.equal(result.code,200,result.body);
  await stop();
  const [log]=rows(dir,"request-logs","request_logs");
  assert.equal(log.request_body_text + log.response_body_text, "");
  assert.deepEqual([log.requested_model,log.resolved_model,log.input_tokens,log.cache_read_tokens,log.total_tokens,log.cost_usd],
    ["Probe/alias","headers",7,3,14,0.000041]);
  const traceStore=new RequestLogStore(join(dir,"request-logs.sqlite"));
  try{
    const detail=await traceStore.getDetail({id:log.id});
    const hop=detail.routeTrace.hops[0];
    assert.equal(hop.phase,"routing");
    assert.equal(hop.decision.ruleId,"rule-1");
    assert.equal(detail.routeTrace.selection.ruleId, "rule-1");
    assert.equal(detail.routeTrace.selection.profile, undefined);
    assert.equal(hop.changes[0].after,"Probe/headers");
    assert.equal(detail.routeTrace.attemptCount,1);
    assert.equal(detail.requestBody.text,"");
  }finally{await traceStore.close();}
});

test("early client disconnect records one 499 and releases the streaming observer", {timeout:12000},async t=>{
  const {dir,endpoint,stop}=await standalone(t,[await mock(t)],{observability:{requestLogs:true,requestLogBodyCapture:"all"}});
  const controller=new AbortController();
  const response=await fetch(endpoint+"/v1/chat/completions",{method:"POST",headers:auth,signal:controller.signal,
    body:JSON.stringify({model:"Probe/abort",messages:[{role:"user",content:"hi"}],stream:true})});
  assert.equal(response.status,200);
  const reader=response.body.getReader();
  assert.equal((await reader.read()).done,false);
  controller.abort();
  await waitFor(()=>rows(dir).length===1);
  await stop();
  const logs=rows(dir,"request-logs","request_logs");
  assert.equal(logs.length,1);
  assert.equal(logs[0].status_code,499);
  assert.match(logs[0].error,/disconnect/i);
});

test("full observation queue keeps reading WebSocket completions without dropping a queued turn", {timeout:20000},async t=>{
  const upstream=createServer();
  const wss=new WebSocketServer({server:upstream});
  const pending=[];
  let ready=false,serial=0;
  const complete=ws=>ws.send(JSON.stringify({type:"response.completed",response:{
    id:"resp_queue_"+ ++serial,model:"one",status:"completed",output:[],usage:{input_tokens:1,output_tokens:2,total_tokens:3}
  }}));
  wss.on("connection",ws=>ws.on("message",()=>ready?complete(ws):pending.push(ws)));
  upstream.listen(0,"127.0.0.1");await once(upstream,"listening");
  t.after(()=>{for(const peer of wss.clients)peer.terminate();wss.close();upstream.close();});
  const {dir,endpoint,stop}=await standalone(t,[{name:"A",type:"openai_responses",api_key:"private-vendor",models:["one"],billing:rates,
    baseUrl:"http://127.0.0.1:"+upstream.address().port+"/v1/responses"}],{observability:{requestLogs:true,requestLogBodyCapture:"all"}});
  const peers=Array.from({length:8},()=>new WebSocket(endpoint.replace(/^http/,"ws")+"/v1/responses",{headers:auth}));
  t.after(()=>peers.forEach(peer=>peer.terminate()));
  await Promise.all(peers.map(peer=>once(peer,"open")));
  const create=JSON.stringify({type:"response.create",model:"A/one",input:"ping"});
  for(const peer of peers)for(let i=0;i<8;i++)peer.send(create);
  await waitFor(()=>pending.length===64);
  for(const peer of peers)peer.send(create);
  await sleep(50);
  ready=true;
  pending.forEach(complete);
  await waitFor(()=>rows(dir).length===72);
  for(const peer of peers)peer.terminate();
  await stop();
  const logs=rows(dir,"request-logs","request_logs");
  assert.equal(new Set(logs.map(e=>e.request_id)).size,72);
  assert.ok(logs.every(e=>e.ok===1 && e.total_tokens===3));
});

test("route diagnostics retain authenticated profiles, matched rules, retries and the actual fallback target", async t => {
  const config = createDefaultAppConfig();
  config.observability.requestLogs = true;
  config.observability.requestLogBodyCapture = "none";
  config.observability.requestLogSuccessSampleRate = 1;
  const rule = (id, pattern, target, fallback) => ({
    id, name: "规则 " + id, enabled: true, type: "model-prefix", pattern, fallback,
    rewrites: [{ key: "request.body.model", operation: "set", value: target }]
  });
  config.Router.rules = [rule("global", "Probe/", "Backup/ok")];
  const profiles = ["one", "two"].map(id => ({
    ...config.profile.profiles[1], id, name: "开发", model: "Probe/json", scope: "miwu",
    routing: { enabled: true, rules: id === "one" ? [
      rule("switch", "Probe/json", "Probe/failed", { mode: "model-chain", models: ["Backup/ok"], retryCount: 0 }),
      rule("again", "Probe/limited", "Probe/limited", { mode: "retry", models: [], retryCount: 1 }),
      rule("turn", "Socket/first", "Socket/two")
    ] : [] }
  }));
  config.profile.profiles = profiles;
  config.APIKEYS = profiles.map(p => ({ id: "profile:" + p.id, key: "secret-" + p.id, name: "Profile: " + p.name }));
  const seen = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { model } = JSON.parse(body);
    seen.push([model, req.headers["x-miwu-route-capture"]]);
    const status = model === "failed" ? 503 : model === "limited" ? 429 : 200;
    res.writeHead(status, { "content-type": "application/json", "retry-after": "0.01",
      "x-miwu-route-capture": "forged" });
    res.end(JSON.stringify(status >= 400 ? { error: { message: "unavailable" } } :
      { model, id: "chat_ok", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "done" }, finish_reason: "stop" }] }));
  });
  const ws = new WebSocketServer({ server });
  ws.on("connection", socket => socket.on("message", () => socket.send(JSON.stringify({
    type: "response.completed", response: { id: "resp", model: "two", status: "completed", output: [] }
  }))));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { for (const socket of ws.clients) socket.terminate(); ws.close(); server.closeAllConnections(); server.close(); });
  const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
  const provider = { name: "Probe", models: ["json", "failed", "limited"], baseUrl, type: "openai_chat_completions", api_key: "private-upstream" };
  const endpoint = await startRestai([provider, { ...provider, name: "Backup", models: ["ok"], extraHeaders: { "x-backup": "final" } },
    { ...provider, name: "Socket", models: ["two"], type: "openai_responses" }], config);
  t.after(stopRestai);
  const store = new RequestLogStore(REQUEST_LOGS_DB_FILE);
  t.after(() => store.close());
  const before = (await store.list()).total;
  const call = async (id, model, status) => {
    const response = await fetch(endpoint + "/v1/chat/completions", {
      method: "POST", headers: { authorization: "Bearer secret-" + id, "content-type": "application/json",
        "x-miwu-route-capture": "forged", "x-auth-api-key-id": "profile:two", "x-miwu-profile": "two" },
      body: JSON.stringify({ model, messages: [{ role: "user", content: "private-prompt" }] })
    });
    assert.equal(response.status, status, await response.text());
    assert.equal(response.headers.has("x-miwu-route-capture"), false);
  };
  await call("one", "Probe/json", 200);
  await call("one", "Probe/limited", 429);
  await call("two", "Probe/json", 200);
  assert.deepEqual(seen, ["failed", "ok", "limited", "limited", "ok"].map(m => [m, undefined]));
  const peer = new WebSocket(endpoint.replace(/^http/, "ws") + "/v1/responses", { headers: { authorization: "Bearer secret-one" } });
  t.after(() => peer.terminate());
  await once(peer, "open");
  for (const model of ["Socket/first", "Socket/two"]) {
    const reply = once(peer, "message", { signal: AbortSignal.timeout(5000) });
    peer.send(JSON.stringify({ type: "response.create", model, input: "private-prompt" }));
    assert.equal(JSON.parse((await reply)[0]).type, "response.completed");
  }
  peer.terminate();
  await waitFor(async () => (await store.list()).total >= before + 5);
  const entries = (await store.list()).items.slice(0, 5);
  assert.ok(entries.every(entry => entry.apiKeyName === "开发"));
  const details = await Promise.all(entries.map(({ id }) => store.getDetail({ id })));
  const selections = details.map(d => d.routeTrace.selection);
  assert.doesNotMatch(JSON.stringify(selections), /secret-|private-|forged/);
  const switched = details.find(d => d.routeTrace.selection?.ruleId === "switch");
  assert.ok(switched, JSON.stringify(selections));
  assert.deepEqual(switched.routeTrace.selection.profile, { agent: "codex", id: "one", name: "开发" });
  assert.equal(switched.routeTrace.selection.source, "profile");
  assert.equal(switched.routeTrace.selection.ruleName, "规则 switch");
  assert.deepEqual([switched.requestedModel, switched.provider, switched.resolvedModel], ["Probe/json", "Backup", "ok"]);
  assert.equal(switched.routeTrace.finalSnapshot.headers["x-backup"], "final");
  assert.equal(switched.requestHeaders["x-backup"], undefined);
  const attempts = switched.routeTrace.hops.filter(h => h.kind === "attempt");
  assert.deepEqual(attempts.map(h => [h.target.provider, h.target.model, h.outcome.statusCode]),
    [["Probe", "failed", 503], ["Backup", "ok", 200]]);
  assert.match(attempts[0].outcome.fallbackReason, /503/);
  assert.equal(switched.requestBody.text, "");
  assert.equal(selections.find(s => s.ruleId === "global").profile.id, "two");
  const limited = details.find(d => d.routeTrace.selection.ruleId === "again");
  const retried = limited.routeTrace.hops.filter(h => h.kind === "attempt");
  assert.deepEqual(retried.map(h => h.outcome.statusCode), [429, 429]);
  assert.equal(retried[0].outcome.retryDelayMs, 10);
  assert.equal(limited.retryAttempts[0].delayMs, 10);
  const turns = details.filter(d => d.provider === "Socket");
  assert.deepEqual(turns.map(d => d.routeTrace.selection.source).sort(), ["default", "profile"]);
  assert.ok(turns.every(d => d.routeTrace.selection.profile.id === "one"));
});
