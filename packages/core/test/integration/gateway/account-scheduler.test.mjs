import { WebSocket, WebSocketServer } from "ws";
import { pluginService } from "@miwu/core/plugins/service.ts";
import { manageSchedulerAccounts } from "@miwu/core/accounts/manager.ts";
import { simulate } from "@miwu/core/recipes/service.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { startRestai, stopRestai } from "./restai-fixture.mjs";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";

test("managed Codex pool never falls back to the default login when both managed logins are absent", async t => {
  const config = createDefaultAppConfig();
  config.plugins.push({id:"account-scheduler",enabled:true,config:{mode:"enforce"}});
  config.profile.enabled = false;
  config.profile.profiles = [];
  t.after(async()=>stopRestai());
  const endpoint = await startRestai([{id:"miwu-codex-accounts",name:"Codex-OAuth",models:["gpt-5-codex"],
    type:"openai_responses",api_base_url:"https://chatgpt.com/backend-api/codex",
    credentials:[1,2].map(i=>({id:"login-"+i,authRef:"codex:88888888-0000-0000-0000-00000000000"+i}))}],config);
  const response = await fetch(endpoint+"/v1/responses",{method:"POST",headers:{"content-type":"application/json",
    authorization:"Bearer test-miwu"},body:JSON.stringify({model:"Codex-OAuth/gpt-5-codex",input:"test"})});
  const body = await response.text();
  assert.equal(response.status,503,body);
  assert.match(body,/authorization_unavailable/);
  assert.doesNotMatch(body,/auth.json|login-1|88888888/);
});

test("Codex stream-only transport returns ordinary Responses and Chat JSON via the native codecs", async t => {
  const upstream = createServer(async (req,res)=>{
    let data = "";
    for await(const chunk of req) data += chunk;
    const body = JSON.parse(data);
    if(!body.stream || !Array.isArray(body.input)) return res.writeHead(400).end();
    res.writeHead(200,{"content-type":"text/event-stream"});
    const message = {type:"message",role:"assistant",id:"msg_1",status:"completed",
      content:[{type:"output_text",text:"hello",annotations:[]}]};
    const result = {id:"resp_1",model:"test",object:"response",created_at:1741111111,status:"completed",output:[message],
      usage:{input_tokens:1,output_tokens:2,total_tokens:3}};
    res.write("data: "+JSON.stringify({type:"response.output_item.done",item:message,output_index:0})+"\n\n");
    res.end("data: "+JSON.stringify({type:"response.completed",response:result})+"\n\n");
  });
  upstream.listen(0,"127.0.0.1");
  await once(upstream,"listening");
  t.after(async()=>{await stopRestai();upstream.closeAllConnections();upstream.close();});
  const config=createDefaultAppConfig();
  config.profile.enabled=false;
  config.profile.profiles=[];
  config.plugins.push({id:"account-scheduler",enabled:true,config:{mode:"enforce"}});
  const endpoint=await startRestai([{name:"mock",type:"openai_responses",models:["test"],
    api_base_url:"http://127.0.0.1:"+upstream.address().port+"/v1",credentials:[{id:"mock",apiKey:"fixture"}]}],config);
  // Exercise the same transport flag with a loopback API-key fixture. OAuth credentials
  // cannot be sent to loopback, even for a test.
  const scheduler=pluginService.scheduler;
  const acquire=scheduler.acquire.bind(scheduler);
  scheduler.acquire=async plan=>{
    const lease=await acquire(plan);
    if(!(lease instanceof Response)) lease.codex=true;
    return lease;
  };
  for(const [path,body] of [["responses",{input:[{role:"user",content:"Hi"}]}],
    ["chat/completions",{messages:[{role:"user",content:"Hi"}]}],
    ["messages",{messages:[{role:"user",content:"Hi"}],max_tokens:50}]]) {
    const response=await fetch(endpoint+"/v1/"+path,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer test-miwu"},
      body:JSON.stringify({model:"mock/test",stream:false,...body})});
    const value=await response.text();
    assert.equal(response.status,200,path+" "+value);
    const json=JSON.parse(value);
    assert.equal(json.output?.[0].content[0].text ?? json.choices?.[0].message.content ?? json.content?.[0].text,"hello");
  }
});

const keys = (count = 2, extra = {}) => Array.from({length: count}, (_, i) => ({
  id: "account-" + i, apiKey: "mock-" + i, priority: 1, weight: i ? 1 : 3, ...extra
}));

async function fixture(t, providers, settings = {}, fallback = []) {
  const config = createDefaultAppConfig();
  config.Router.fallback = { mode: fallback.length ? "model-chain" : "off", models: fallback, retryCount: 0 };
  config.profile.enabled = false;
  config.profile.profiles = [];
  config.plugins.push({ id: "account-scheduler", enabled: true,
    config: { defaultPolicy: { strategy: "weighted" }, ...settings } });
  const calls = [];
  const arrived = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const upstream = createServer(async (req,res) => {
    let text = "";
    for await (const part of req) text += part;
    const {model} = JSON.parse(text);
    const key = req.headers.authorization.split("-").at(-1);
    const pool = req.url.split("/")[1];
    calls.push([pool, model, key].join("/"));
    const slow = pool === "race" && calls.filter(v => v.startsWith("race/")).length === 1;
    if (slow) { arrived.resolve(); await finish.promise; }
    const status = pool === "invalid" || pool === "single" ? 400 :
      pool === "forbid" ? 403 :
      pool.startsWith("cool") || (pool === "race" && !slow && key === "0") ||
      (pool === "scope" && model === "one" && key === "0") ? 429 : 200;
    res.writeHead(status, { "content-type": "application/json", ...(status === 429 ? { "retry-after": "120" } : {}) });
    res.end(JSON.stringify(status === 200 ? { id:"chat_test", object:"chat.completion", model,
      choices:[{index:0,message:{role:"assistant",content:"ok"},finish_reason:"stop"}],
      usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3} } : {error:{message:"synthetic " + status}}));
  });
  upstream.listen(0,"127.0.0.1");
  await once(upstream, "listening");
  t.after(async () => {
    finish.resolve();
    await stopRestai();
    upstream.closeAllConnections();
    upstream.close();
  });
  const endpoint = await startRestai(Object.entries(providers).map(([id,credentials]) => ({
    name:id, id, type:"openai_chat_completions", api_base_url:"http://127.0.0.1:" + upstream.address().port + "/" + id + "/v1",
    models:["one","two"], ...(credentials ? {credentials} : {api_key:"mock-solo"})
  })),config);
  async function request(model) {
    const response = await fetch(endpoint+"/v1/chat/completions", { method:"POST",
      headers:{authorization:"Bearer test-miwu","content-type":"application/json","user-agent":"routing-probe"},
      body:JSON.stringify({model,messages:[{role:"user",content:"hi"}],max_tokens:32,stream:false}) });
    const body = await response.text();
    return {status: response.status, retry: response.headers.get("retry-after"), body};
  }
  return { calls, request, arrived: arrived.promise, finish, endpoint, config };
}

test("gateway dispatch uses the earliest weekly reset before short windows and falls back at the cap", async t => {
  const {calls, request} = await fixture(t, { weekly:keys() }, {defaultPolicy:{strategy:"earliest-reset"}});
  const readPage = () => pluginService.getPages().find(p => p.pluginId === "account-scheduler").page;
  const initial = readPage();
  assert.deepEqual(initial.blocks.map(b => b.type), ["metrics", "tabs"]);
  assert.equal(initial.blocks[0].items[0].value, 0);
  assert.deepEqual(initial.blocks[1].items[0].blocks[0].rows, []);
  const now = Date.now();
  const snapshot = (i, used) => ({
    provider:"weekly", credentialId:"account-" + i, status:"ok", updatedAt:new Date(now).toISOString(),
    meters:[
      {window:"5h", limit:100, used:5, resetAt:new Date(now + (i ? 3 : 1) * 3600000).toISOString()},
      {window:"weekly", limit:100, used, resetAt:new Date(now + (i ? 1 : 5) * 86400000).toISOString()}
    ]
  });
  pluginService.scheduler.updateSnapshots([snapshot(0,10), snapshot(1,70)]);
  assert.equal((await request("weekly/one")).status, 200);
  pluginService.scheduler.updateSnapshots([snapshot(1,100)]);
  assert.equal((await request("weekly/one")).status, 200);
  assert.deepEqual(calls, ["weekly/one/1", "weekly/one/0"]);
  const { scheduler } = await manageSchedulerAccounts({ action: "scheduler-status" });
  assert.equal("mode" in scheduler, false);
  assert.deepEqual(scheduler.recent.map(row => [row.provider, row.credential, row.strategy]),
    [["weekly", "account-0", "earliest-reset"], ["weekly", "account-1", "earliest-reset"]]);
  const page = readPage();
  // API keys remain schedulable but never populate the managed login dashboard.
  assert.equal(page.blocks[0].items[2].value, 0);
  assert.deepEqual(page.blocks[1].items[1].blocks[0].rows, []);
  assert.doesNotMatch(JSON.stringify(page), /account-0|account-1|mock-0|mock-1|Bearer test-miwu/);
  await assert.rejects(pluginService.invokePageAction({ pluginId: "account-scheduler", pageId: "main", actionId: "accounts" }), /unavailable/);
});

test("managed scheduler enforces weight, RPM, cooldown and stale success across native dispatch", async t => {
  const capped = keys(2, { limits: { rpm: 1, rpd: 1 } });
  const {calls, request, arrived, finish} = await fixture(t, { weighted: keys(), rpm: capped, burst: capped,
    cool:keys(), scope:keys(), race:keys() });
  for (let i=0;i<12;i++) assert.equal((await request("weighted/one")).status,200);
  assert.equal(calls.filter(v=>v==="weighted/one/0").length,9);
  assert.deepEqual([(await request("rpm/one")).status,(await request("rpm/one")).status,(await request("rpm/one")).status],[200,200,429]);
  const results = await Promise.all(Array.from({length:8},()=>request("burst/one")));
  assert.equal(results.filter(r=>r.status===429 && Number(r.retry)>0).length,6);
  assert.deepEqual(calls.filter(v=>v.startsWith("burst/")).sort(),["burst/one/0","burst/one/1"]);
  assert.equal((await request("cool/one")).status,429);
  const paused = await request("cool/one");
  assert.equal(paused.status,429);
  assert.ok(Number(paused.retry) > 60);
  assert.equal(calls.filter(v=>v.startsWith("cool/")).length,2);
  await request("scope/one");
  await request("scope/two");
  assert.deepEqual(calls.slice(-3),["scope/one/0","scope/one/1","scope/two/1"]);
  const first = request("race/one");
  await arrived;
  await request("race/one");
  finish.resolve();
  await first;
  await request("race/one");
  assert.deepEqual(calls.slice(-4),["race/one/0","race/one/0","race/one/1","race/one/1"]);
});

test("ordinary 400 and 403 are final, budgets are shared across fallback models", async t => {
  const {calls,request} = await fixture(t, { invalid:keys(), single:null, forbid:keys(), cool:keys(), cool2:keys(5), cool3:keys(5) },
    {defaultPolicy:{onExhausted:"next-allowed-model"}},["cool2/one","cool3/two"]);
  for (const id of ["single","invalid","forbid"]) assert.equal((await request(id+"/one")).status,id==="forbid"?403:400);
  assert.equal(calls.length,3);
  assert.equal((await request("cool/one")).status,429);
  assert.equal(calls.length,7);
});

test("group and provider weights advance independently, group is discoverable", async t => {
  const {calls,request,endpoint,config} = await fixture(t, { primary:keys(2,{weight:1}), secondary:null },
    {groups:[{id:"coding",strategy:"weighted",members:[{model:"primary/one",weight:3},{model:"secondary/two"}]}]});
  const models = await (await fetch(endpoint+"/v1/models",{headers:{authorization:"Bearer test-miwu"}})).json();
  assert.ok(models.data.some(item=>item.id==="group/coding"));
  for (let i=0;i<8;i++) {
    const preview = await simulate(config, { action: "explain", live: true, path:"/v1/chat/completions", body:{model:"group/coding", messages:[]} });
    assert.equal(preview.accountPlan.state, "live");
    assert.equal(preview.attempts.length, 2);
    const result = await request("group/coding");
    assert.equal(result.status,200,result.body);
  }
  assert.deepEqual(calls.sort(),[...Array(3).fill("primary/one/0"),...Array(3).fill("primary/one/1"),...Array(2).fill("secondary/two/solo")]);
});

test("previously observational configs never activate the scheduler or register a page", async t => {
  const {calls,request} = await fixture(t, { weighted:keys() }, {mode:"shadow"});
  assert.equal(pluginService.scheduler, undefined);
  assert.equal(pluginService.getPages().some(p => p.pluginId === "account-scheduler"), false);
  for (let i=0;i<8;i++) await request("weighted/one");
  assert.deepEqual(calls,Array(8).fill("weighted/one/0"));
});

test("standalone Rust fails closed for managed scheduling", async t => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(),"scheduler-native-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const config = join(dir,"config.json");
  writeFileSync(config,JSON.stringify({gateway:{port:0},APIKEY:"test",Providers:[],
    plugins:[{id:"account-scheduler",enabled:true}]}));
  const result = spawnSync(process.env.MIWU_RESTAI_BIN,["--config",config],{cwd:dir,timeout:5000,encoding:"utf8"});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/account-scheduler requires the managed miwu plugin host/);
});

test("scheduled native Responses and WebSocket continuations keep the original credential", {timeout:20000}, async t=>{
  const seen = [];
  const server = createServer(async (req,res)=>{
    let text = "";
    for await (const chunk of req) text += chunk;
    seen.push(req.headers.authorization);
    res.writeHead(200,{"content-type":"application/json"});
    res.end(JSON.stringify({id:"resp_"+seen.length,object:"response",model:"one",status:"completed",
      output:[{type:"message",id:"msg_test",role:"assistant",content:[{type:"output_text",text:"ok",annotations:[]}]}],
      usage:{input_tokens:2,output_tokens:1,total_tokens:3}}));
  });
  const sockets = new WebSocketServer({server});
  const connections = [];
  sockets.on("connection",(socket,req)=>{
    connections.push(req.headers.authorization);
    let i=0;
    socket.on("message",()=>socket.send(JSON.stringify({type:"response.completed",
      response:{id:"resp_ws_"+(++i),status:"completed",model:"one",output:[],usage:{total_tokens:3}}})));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(async()=>{
    await stopRestai();
    for (const peer of sockets.clients) peer.terminate();
    sockets.close();
    server.closeAllConnections();
    server.close();
  });
  const config=createDefaultAppConfig();
  config.plugins.push({id:"account-scheduler",config:{mode:"enforce",defaultPolicy:{strategy:"weighted",maxInFlightPerAccount:1}}});
  const endpoint = await startRestai([{name:"lab",id:"lab",type:"openai_responses",models:["one"],credentials:keys(2,{weight:1}),
    baseUrl:"http://127.0.0.1:"+server.address().port+"/v1/responses"}],config);
  const headers = {authorization:"Bearer test-miwu","content-type":"application/json"};
  const request = previous_response_id=>fetch(endpoint+"/v1/responses",{method:"POST",headers,
    body:JSON.stringify({model:"lab/one",input:"hi",previous_response_id})});
  const first = await (await request()).json();
  assert.equal(first.id,"resp_1");
  const follow = await request(first.id);
  assert.equal(follow.status,200,await follow.text());
  assert.deepEqual(seen,["Bearer mock-0","Bearer mock-0"]);
  assert.equal((await request("resp_missing")).status,404);
  assert.equal(seen.length,2);
  const peer = new WebSocket(endpoint.replace(/^http/,"ws")+"/v1/responses",{headers});
  t.after(()=>peer.terminate());
  await once(peer,"open");
  for (const previous_response_id of [undefined,"resp_ws_1"]) {
    const next = once(peer,"message",{signal:AbortSignal.timeout(5000)});
    peer.send(JSON.stringify({type:"response.create",model:"lab/one",input:"hi",previous_response_id}));
    const event=JSON.parse((await next)[0]);
    assert.equal(event.type,"response.completed",JSON.stringify(event));
  }
  assert.deepEqual(connections,["Bearer mock-1"]);
});
