import assert from "node:assert/strict";
import { test } from "node:test";
import { AccountScheduler } from "@miwu/core/plugins/built-ins/account-scheduler/index.ts";
import { classify } from "@miwu/core/plugins/built-ins/account-scheduler/outcome.ts";
import { configuredScheduler, parseSchedulerConfig } from "@miwu/core/contracts/account-scheduler.ts";

const account = (id, extra) => ({ id, api_key: "test-" + id, ...extra });
function fixture(credentials, policy = {}, extra = {}) {
  let time = 120001;
  const scheduler = new AccountScheduler(parseSchedulerConfig({mode:"enforce",
    defaultPolicy:{strategy:"weighted",queueWaitMs:0,...policy},...extra}),()=>time);
  const provider = { id:"lab",name:"Lab",models:["one","two"],type:"openai_chat_completions",credentials };
  const request = (overrides = {}) => ({ budget:scheduler.begin(), name:"lab", model:"one", protocol:provider.type,
    provider, headers:{}, body:{}, usage:{totalTokens:10,imageCount:0}, ...overrides });
  const lease = async (overrides) => {
    const result = await scheduler.acquire(request(overrides));
    assert.ok(!(result instanceof Response));
    result.markSent();
    return result;
  };
  return {scheduler, provider, request, lease, advance: ms => time+=ms};
}
const success = {status:200};

test("absent, disabled and malformed scheduler settings are distinct", () => {
  assert.equal(configuredScheduler({plugins:[]}),undefined);
  assert.equal(configuredScheduler({plugins:[{id:"account-scheduler",enabled:false}]}),undefined);
  assert.throws(()=>parseSchedulerConfig({maxUpstreamAttempts:0}));
  assert.throws(()=>parseSchedulerConfig({defaultPolicy:{strategy:"random"}}));
  assert.throws(()=>parseSchedulerConfig({groups:[{id:"g",strategy:"weighted",members:[{model:"group/g"}]}]}));
  assert.throws(()=>configuredScheduler({plugins:[{id:"account-scheduler",module:"external"}]}));
});

test("100 concurrent requests never exceed two slots, FIFO cancellation and settlement are idempotent", async () => {
  const {scheduler,request,lease} = fixture([account("a")],{queueWaitMs:1000,queueLimit:100});
  const held = await lease();
  const held2 = await lease();
  const controller = new AbortController();
  const cancelled = scheduler.acquire(request({budget:scheduler.begin(controller.signal)}));
  controller.abort();
  await assert.rejects(cancelled,{name:"AbortError"});
  let peak = 0, concurrent = 0;
  const order = [];
  const runs = Array.from({length:100},async (_,i)=>{
    const current = await lease();
    order.push(i);
    peak = Math.max(peak,++concurrent);
    await new Promise(resolve=>setImmediate(resolve));
    concurrent--;
    current.settle(success);
    current.settle(success);
  });
  held.settle(success);
  held2.settle(success);
  await Promise.all(runs);
  assert.equal(peak,2);
  assert.deepEqual(order,Array.from({length:100},(_,i)=>i));
  assert.ok(scheduler.preview(request()).available);
});

test("weighted routing ignores previews and unsent attempts, respects tier and debits sticky winners",async()=>{
  const {scheduler,lease,request} = fixture([account("a",{weight:3}),account("b"),account("reserve",{priority:2})]);
  for(let i=0;i<100;i++) assert.equal(scheduler.preview(request()).credentialId,"a");
  const unused = await scheduler.acquire(request());
  unused.settle({status:499});
  const ids=[];
  for(let i=0;i<100;i++){const l=await lease();ids.push(l.id);l.settle(success);}
  assert.equal(ids.filter(x=>x==="a").length,75);
  assert.equal(ids.filter(x=>x==="b").length,25);
  const turn = fixture([account("a"),account("b")],{affinity:"turn"});
  const headers={session_id:"s","x-auth-api-key-id":"client"};
  const messages=[{role:"user",content:"hello"}];
  const a = await turn.lease({headers,body:{messages}});
  a.settle(success);
  const b = await turn.lease({headers,body:{messages:[...messages,{role:"user",content:[{type:"tool_result"}]}]}});
  assert.equal(b.id,a.id);
  b.settle(success);
  assert.equal(turn.scheduler.preview(turn.request({headers,body:{messages:[...messages,{role:"user",content:"next"}]}})).credentialId,"b");
  assert.equal(turn.scheduler.preview(turn.request({headers:{...headers,"x-auth-api-key-id":"other"},body:{messages}})).credentialId,"b");
});

test("fixed windows keep billed tokens on their original epoch and release unused estimates", async()=>{
  const {scheduler,lease,request,advance} = fixture([account("a",{limits:{tpm:15}})]);
  const old = await lease();
  assert.equal((await scheduler.acquire(request())).status,429);
  advance(60000);
  const first = await lease();
  old.settle({...success,tokens:1});
  assert.equal((await scheduler.acquire(request())).status,429);
  first.settle({...success,tokens:3});
  (await lease()).settle({...success,tokens:20});
  assert.equal((await scheduler.acquire(request())).status,429);
  advance(60000);
  (await lease()).settle(success);
  assert.equal((await scheduler.acquire(request())).status,429);
});

test("date and delta cooldowns use the latest trusted time and grant exactly one recovery probe", async()=>{
  const {scheduler,request,lease,advance} = fixture([account("a")],{maxInFlightPerAccount:100});
  const old = await lease();
  const failure=classify(429,new Headers({"retry-after":new Date(240000).toUTCString(),"x-ratelimit-scope":"model"}),"",120001);
  assert.equal(failure.until,240000);
  (await lease()).settle({status:429,failure});
  old.settle(success);
  assert.equal(scheduler.preview(request({model:"two"})).available,true);
  assert.equal((await scheduler.acquire(request())).headers.get("retry-after"),"120");
  advance(120000);
  const results=await Promise.all(Array.from({length:100},()=>scheduler.acquire(request())));
  const probes=results.filter(x=>!(x instanceof Response));
  assert.equal(probes.length,1);
  probes[0].markSent();
  probes[0].settle(success);
  assert.equal(scheduler.preview(request()).available,true);
  assert.equal(classify(429,new Headers({"retry-after":"120"}),"",0).until,120000);
});

test("SSE slot lasts through final read or cancellation and an interrupted stream never replays", async()=>{
  const {scheduler,request} = fixture([account("a")],{maxInFlightPerAccount:1});
  let sends=0;
  for (const interrupted of [false,true]) {
    let stream;
    const response = await scheduler.dispatch(request(),async lease=>{
      lease.markSent();
      sends++;
      return new Response(new ReadableStream({start(controller){
        stream=controller;
        controller.enqueue(Buffer.from("data: {}\n\n"));
      }}),{headers:{"content-type":"text/event-stream"}});
    });
    const reader=response.body.getReader();
    await reader.read();
    assert.equal((await scheduler.acquire(request())).status,503);
    if (interrupted) {
      stream.error(new Error("interrupted"));
      await assert.rejects(reader.read());
    } else {
      await reader.cancel();
      assert.ok(scheduler.preview(request()).available);
    }
  }
  assert.equal(sends,2);
});

test("smart, usage and pace separate weekly and short quotas, unknowns and stale readings",()=>{
  const select=(strategy,window,used)=>{
    const {scheduler,request}=fixture([account("a"),account("b"),account("c")],{strategy});
    scheduler.updateSnapshots(["a","b"].map((credentialId,i)=>({
      provider:"Lab",credentialId,updatedAt:new Date(120000).toISOString(),status:"ok",
      meters:[{window,kind:"quota",unit:"tokens",limit:100,used:i?30:used,
        resetAt:new Date(120000+(i?20:10)*3600000).toISOString()}]
    })));
    return scheduler.preview(request()).credentialId;
  };
  assert.equal(select("smart","weekly",93),"a");
  assert.equal(select("smart","5h",93),"b");
  assert.equal(select("smart","weekly",99),"b");
  assert.equal(select("usage","weekly",80),"b");
  assert.equal(select("pace","weekly",80),"b");
  const {scheduler,request,advance}=fixture([account("a")],{strictQuota:true});
  assert.equal(scheduler.preview(request()).available,false);
  scheduler.updateSnapshots([{provider:"Lab",credentialId:"a",updatedAt:new Date(120000).toISOString(),status:"ok",
    meters:[{kind:"quota",unit:"tokens",limit:100,used:10}]}]);
  assert.equal(scheduler.preview(request()).available,true);
  advance(600000);
  assert.equal(scheduler.preview(request()).available,false);
});

test("a shared quota pool cannot double book a slot and explicit ownership cannot float", async()=>{
  const {scheduler,request,provider,lease}=fixture([account("a")],{maxInFlightPerAccount:1},
    {quotaPools:{"lab/a":"team","other/a":"team"}});
  const l=await lease();
  const other={...provider,id:"other",name:"Other"};
  assert.equal((await scheduler.acquire(request({provider:other}))).status,503);
  l.settle(success);
  const budget=scheduler.begin();
  budget.pinned=l.name;
  assert.equal((await scheduler.acquire(request({provider:other,budget}))).status,503);
});

test("model groups are intersected with both logical and physical grants",()=>{
  const {scheduler,provider}=fixture([account("a")],{},{groups:[{id:"coding",strategy:"weighted",
    members:[{model:"lab/one"},{model:"other/two"}]}]});
  const config={Providers:[provider,{...provider,id:"other",name:"Other"}]};
  const group=availableModels=>scheduler.group(config,"group/coding",provider.type,{model:"group/coding",availableModels});
  assert.deepEqual(group(["lab/one"]),["lab/one"]);
  assert.deepEqual(group(["lab/two"]),[]);
});

test("shared limits apply even through an alias with no local rules",async()=>{
  const {scheduler,provider,lease,request}=fixture([account("a",{limits:{rpm:1}})],{},
    {quotaPools:{"lab/a":"team","other/default":"team"}});
  const other={...provider,id:"other",name:"Other",credentials:undefined,api_key:"other"};
  scheduler.start({Providers:[provider,other]},async()=>[]);
  (await lease()).settle(success);
  assert.equal((await scheduler.acquire(request({provider:other}))).status,429);
  scheduler.stop();
});

test("one unhealthy endpoint opens only after repeated errors and closes on a successful probe",async()=>{
  const {scheduler,request,lease,advance}=fixture([account("a")]);
  for(let i=0;i<3;i++) (await lease()).settle({status:502});
  assert.equal((await scheduler.acquire(request())).status,503);
  advance(15000);
  const probe=await lease();
  assert.equal((await scheduler.acquire(request())).status,503);
  probe.settle(success);
  assert.ok(scheduler.preview(request()).available);
});

test("disabled and wrong-origin OAuth references never get a transport slot",()=>{
  const {scheduler,provider,request}=fixture([{id:"a",authRef:"login"}]);
  assert.equal(scheduler.preview(request()).available,false);
  const source={...provider,id:"login",name:"Login",api_base_url:"https://api.kimi.com/coding/v1",
    api_key:"miwu-local-agent-login",credentials:undefined};
  const plugin={providerName:"Login",key:"miwu-local-agent-one-kimi-cli-oauth",kimiOauth:{key:"oauth/one"}};
  assert.throws(()=>scheduler.start({Providers:[source,provider],providerPlugins:[plugin]},async()=>[]),/matching endpoint/);
  assert.throws(()=>scheduler.start({Providers:[{...source,enabled:false},{...provider,api_base_url:source.api_base_url}],
    providerPlugins:[plugin]},async()=>[]),/enabled Kimi/);
});
