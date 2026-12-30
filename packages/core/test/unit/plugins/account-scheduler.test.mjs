import assert from "node:assert/strict";
import { test } from "node:test";
import { AccountScheduler } from "@miwu/core/plugins/built-ins/account-scheduler/index.ts";
import { scheduledLogins } from "@miwu/core/contracts/account-pools.ts";
import { createPageRegistry } from "@miwu/core/plugins/pages.ts";
import { classify } from "@miwu/core/plugins/built-ins/account-scheduler/outcome.ts";
import { codexPoolId, codexAccountBase, configuredScheduler, parseSchedulerConfig } from "@miwu/core/contracts/account-scheduler.ts";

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

test("managed logins have independent concurrency and usage caps without affecting API keys", async t => {
  const a = "00000000-0000-0000-0000-000000000001", b = "00000000-0000-0000-0000-000000000002";
  for (const invalid of [{bad: {}}, {[a]: {hardUsagePercent: 101}}, {[a]: {maxInFlightPerAccount: 0}},
    {[a]: {maxInFlightPerAccount: 1.5}}, {[a]: {strategy: "usage"}}])
    assert.throws(() => parseSchedulerConfig({accountLimits: invalid}));
  const settings = parseSchedulerConfig({
    defaultPolicy: {queueWaitMs: 0},
    accountPolicy: {strategy: "priority", maxInFlightPerAccount: 3, hardUsagePercent: 90},
    accountLimits: {[a]: {maxInFlightPerAccount: 1, hardUsagePercent: 60}}
  });
  const scheduler = new AccountScheduler(settings);
  const provider = {id: codexPoolId, name: "Logins", type: "openai_responses", api_base_url: codexAccountBase,
    credentials: [a,b].map((id,i) => ({id: "slot-" + i, authRef: "codex:" + id, name: "Login " + i}))};
  const other = {id: "other", name: "Other", credentials: [account("api")]};
  scheduler.start({Providers: [provider, other]}, async () => []);
  t.after(() => scheduler.stop());
  assert.deepEqual(scheduler.policy(other), settings.defaultPolicy);
  const plugin = {id: "account-scheduler", config: settings};
  const pages = createPageRegistry(plugin, [plugin], {state: "running", accounts: scheduledLogins([provider, other]),
    readScheduler: () => scheduler.accountStatus()});
  const request = () => ({provider, name: "Logins", protocol: provider.type, model: "one", body: {}, headers: {},
    budget: scheduler.begin(), usage: {totalTokens: 1}});
  const reading = (slot, used) => ({provider: provider.name, credentialId: "slot-" + slot, status: "ok",
    updatedAt: new Date().toISOString(), meters: [{window: "weekly", used, limit: 100}]});
  scheduler.updateSnapshots([reading(0, 12), reading(1, 61)]);
  const first = await scheduler.acquire(request());
  assert.equal(first.id, "slot-0");
  first.markSent();
  assert.equal(scheduler.preview(request()).credentialId, "slot-1");
  assert.deepEqual(scheduler.accountStatus().activity.get(a), {inFlight: 1, sent: 1, usage: 12});
  first.settle(success);
  assert.equal(scheduler.preview(request()).credentialId, "slot-0");
  scheduler.updateSnapshots([reading(0, 60)]);
  assert.equal(scheduler.preview(request()).credentialId, "slot-1");
  const held = [];
  for (let i = 0; i < 3; i++) held.push(await scheduler.acquire(request()));
  assert.ok(held.every(l => l.id === "slot-1"));
  assert.equal(scheduler.preview(request()).available, false);
  for (const lease of held) lease.settle({status: 499});
  assert.deepEqual(scheduler.accountStatus().activity.get(b), {inFlight: 0, sent: 0, usage: 61});
  scheduler.updateSnapshots([reading(1, 90)]);
  assert.equal(scheduler.preview(request()).available, false);
  assert.equal(scheduler.accountStatus().recent.length, 1);
  const page = pages.snapshot()[0].page;
  assert.deepEqual(page.blocks[0].items.map(item => item.value), [2, 0, 1]);
  const [logins, recent] = page.blocks[1].items;
  assert.deepEqual(logins.blocks[0].rows.map(({account, concurrent, used, cap, state, sent}) =>
    [account, concurrent, used, cap, state, sent]), [
    ["Login 0", "0 / 1", 60, 60, "capped", 1], ["Login 1", "0 / 3", 90, 90, "capped", 0]
  ]);
  assert.deepEqual(recent.blocks[0].rows.map(r => r.account), ["Login 0"]);
  assert.doesNotMatch(JSON.stringify(page), /00000000-|test-api|Other|miwu-codex-accounts/);
});

test("managed groups restrict unbound requests, respect group order and never retry outside the group", async t => {
  const [a, b, c] = [1, 2, 3].map(n => "00000000-0000-0000-0000-00000000000" + n);
  const work = { vendor: "codex", name: "Work", members: [c, b], strategy: "priority", active: true };
  const other = { ...work, name: "Personal", members: [a], active: false };
  for (const invalid of [{ members: [] }, { members: [b,b] }, { members: ["key"] }, { name: " " },
    { strategy: "random" }, { vendor: "gateway" }, { profiles: ["p"] }])
    assert.throws(() => parseSchedulerConfig({ accountGroups: [{ ...work, ...invalid }] }), /accountGroups/);
  assert.throws(() => parseSchedulerConfig({ accountGroups: [work, { ...other, active: true }] }), /accountGroups.active/);
  assert.throws(() => parseSchedulerConfig({ accountGroups: [work, { ...other, name: " work " }] }), /accountGroups.name/);
  const settings = parseSchedulerConfig({ accountGroups: [work, other], accountPolicy: { strategy: "usage" },
    accountLimits: { [c]: { maxInFlightPerAccount: 1 }, [b]: { hardUsagePercent: 75 } }, defaultPolicy: {queueWaitMs: 0} });
  const scheduler = new AccountScheduler(settings);
  const provider = { id: codexPoolId, name: "Managed", type: "openai_responses", api_base_url: codexAccountBase,
    credentials: [a,b,c].map((id,i) => ({id: "key-" + i, authRef: "codex:" + id, name: "Login " + i})) };
  scheduler.start({ Providers: [provider] }, async () => []);
  t.after(() => scheduler.stop());
  const request = () => ({provider, name: "Managed", protocol: provider.type, model: "one", headers: {}, body: {},
    budget: scheduler.begin(), usage: {totalTokens: 1}});
  assert.equal(scheduler.preview(request()).strategy, "priority");
  const first = await scheduler.acquire(request());
  assert.equal(first.id, "key-2");
  first.markSent();
  assert.equal(scheduler.preview(request()).credentialId, "key-1");
  scheduler.updateSnapshots([{provider: "Managed", credentialId: "key-1", updatedAt: new Date().toISOString(),
    status: "ok", meters: [{window: "weekly", used: 75, limit: 100}]}]);
  assert.equal(scheduler.preview(request()).available, false);
  first.settle(success);
  const attempts = [];
  await scheduler.dispatch(request(), async lease => {
    attempts.push(lease.id);
    lease.markSent();
    return Response.json({error: {message: "quota exceeded"}}, { status: 429 });
  });
  assert.deepEqual(attempts, ["key-2"]);
  assert.equal(scheduler.preview(request()).available, false);
  const plugin = { id: "account-scheduler", config: settings };
  const page = createPageRegistry(plugin, [plugin], {accounts: scheduledLogins([provider])}).snapshot()[0].page;
  assert.equal(page.blocks[0].items[0].value, 2);
  assert.deepEqual(page.blocks[1].items[0].blocks[0].rows.map(row => row.group), ["—", "Work", "Work"]);
});

test("scheduler status counts sent decisions once and only exposes display fields", async () => {
  const { scheduler, request, lease } = fixture([account("a", { label: "Work" })], { affinity: "session" });
  const input = request({ headers: { session_id: "private-session", authorization: "private-key" }, body: { input: "private-text" } });
  scheduler.preview(input);
  (await scheduler.acquire(input)).settle({ status: 499 });
  assert.equal(scheduler.status().decisions, 0);
  const sent = await lease(input);
  sent.markSent();
  assert.equal(scheduler.status().inFlight, 1);
  sent.settle(success);
  (await lease(input)).settle(success);
  const status = scheduler.status();
  assert.equal(status.decisions, 2);
  assert.equal(status.kept, 1);
  assert.deepEqual(status.recent.map(r => [r.credential, r.kept]), [["Work", true], ["Work", false]]);
  assert.doesNotMatch(JSON.stringify(status), /private-|test-a/);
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
  assert.equal(scheduler.status().queued, 100);
  held.settle(success);
  held2.settle(success);
  await Promise.all(runs);
  const status = scheduler.status();
  assert.deepEqual([status.queued, status.inFlight, status.decisions, status.recent.length], [0, 0, 102, 30]);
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

test("earliest reset refreshes provider quotas and compares exact times within the same period", async t => {
  const {scheduler, provider, request, lease} = fixture([account("a"), account("b"), account("c"), account("reserve", {priority:2})],
    {}, {providers:{lab:{strategy:"earliest-reset", hardUsagePercent:99, affinity:"session"}}});
  const now = 120001;
  const at = seconds => new Date(now + seconds * 1000).toISOString();
  const reading = (credentialId, used, seconds, window = "weekly") => ({
    provider:"Lab", credentialId, status:"ok", updatedAt:at(0),
    meters:[{window, limit:100, used, resetAt:seconds === undefined ? undefined : at(seconds)}]
  });
  let refreshed;
  scheduler.start({Providers:[provider]}, async config => {
    refreshed = config.Providers;
    return [reading("a", 10, 86460), reading("b", 70, 86400), reading("c", 1, 60, "5h"), reading("reserve", 0, 30)];
  });
  t.after(() => scheduler.stop());
  await Promise.resolve();
  assert.deepEqual(refreshed, [provider]);
  const preview = () => scheduler.preview(request()).credentialId;
  assert.equal(preview(), "b"); // Same hour, earlier by one minute.
  const headers = {session_id:"current"};
  const first = await lease({headers});
  assert.equal(first.id, "b");
  first.settle(success);
  scheduler.updateSnapshots([reading("a", 98, 3600)]);
  assert.equal(preview(), "a"); // Still below the configured hard cap.
  assert.equal(scheduler.preview(request({headers})).credentialId, "b");
  scheduler.updateSnapshots([reading("a", 99, 3600)]);
  assert.equal(preview(), "b");
  scheduler.updateSnapshots([reading("a", 10, 86400)]);
  assert.equal(preview(), "a"); // Same weekly reset, more quota left.
  scheduler.updateSnapshots([reading("a", 10, undefined)]);
  assert.equal(preview(), "b");
  scheduler.updateSnapshots([reading("b", 70, undefined)]);
  assert.equal(preview(), "c"); // No known weekly reset, fall back to remaining quota.
  scheduler.updateSnapshots([{...reading("a", 0, 5), nextRefreshAt:at(-1)}, reading("b", 70, 600, "5h")]);
  assert.equal(preview(), "c"); // A stale week cannot displace fresh 5h readings.
  scheduler.updateSnapshots([reading("c", 1, -1, "5h")]);
  assert.equal(preview(), "b");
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
