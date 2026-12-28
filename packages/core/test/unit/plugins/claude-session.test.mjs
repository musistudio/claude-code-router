import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { USAGE_DB_FILE } from "@miwu/core/config/constants.ts";
import { startRestai, stopRestai } from "../../integration/gateway/restai-fixture.mjs";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { applyScheduler, migrateClaudePool } from "@miwu/core/contracts/account-pools.ts";
import { claudeStatus, recordWindows } from "@miwu/core/plugins/built-ins/account-scheduler/claude-account.ts";
import { home, saveFile } from "@miwu/core/plugins/built-ins/account-scheduler/account-home.ts";
import { digest } from "@miwu/core/plugins/built-ins/account-scheduler/strategies.ts";
import { Logins } from "@miwu/core/plugins/built-ins/account-scheduler/auth.ts";
import { parseSchedulerConfig } from "@miwu/core/contracts/account-scheduler.ts";

const fake = String.raw`#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
const dir = process.env.CLAUDE_CONFIG_DIR;
const label = JSON.parse(fs.readFileSync(path.join(dir,"account.json"))).label;
const send = data => console.log(JSON.stringify(data));
if (args[0] === "auth") {
  send({loggedIn:true,authMethod:"claude.ai",email:label+"@example.test",configDirectory:dir});
  process.exit(0);
}
if (process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_BASE_URL || process.env.ANTHROPIC_API_KEY ||
    !args.includes("--print") || args[args.indexOf("--tools")+1]!=="" || !args.includes("--strict-mcp-config") ||
    !args.includes("--no-session-persistence") || args.includes("--dangerously-skip-permissions")) process.exit(9);
const mode = fs.readFileSync(path.join(__dirname,"mode"),"utf8");
const prompt = JSON.parse(fs.readFileSync(0,"utf8")).message.content;
const file = args.includes("--resume") && args[args.indexOf("--resume")+1];
const history = file ? fs.readFileSync(file,"utf8").trim().split("\n").map(l=>JSON.parse(l).message) : [];
const tools = args.includes("--mcp-config") ? JSON.parse(fs.readFileSync("tools.json")) : [];
fs.appendFileSync(path.join(__dirname,"calls"),JSON.stringify({history,prompt,label,tools,cwd:process.cwd()})+"\n");
const ev = event => send({type:"stream_event",event});
ev({type:"message_start",message:{type:"message",role:"assistant",id:"msg_"+label,content:[],usage:{input_tokens:4}}});
const tool = mode==="tool";
ev({type:"content_block_start",index:0,content_block:tool?
  {type:"tool_use",name:"mcp__miwu__"+tools[0].name,id:"toolu_1",input:{}}:{type:"text",text:""}});
if (mode==="hang") { setInterval(()=>{},1000); return; }
if (mode==="partial") ev({type:"content_block_delta",index:0,delta:{type:"text_delta",text:"shown"}});
if (mode==="unauthorized" && label==="a") {
  send({type:"result",subtype:"success",is_error:true,api_error_status:401});
} else if (mode==="ordinary") {
  send({type:"result",subtype:"success",is_error:true,api_error_status:403,result:"quoted 429 rate limit"});
} else if (mode==="all" || label==="a" && mode!=="tool" && mode!=="success") {
  send({type:"rate_limit_event",rate_limit_info:{status:"rejected",rateLimitType:"five_hour",resetsAt:Math.floor(Date.now()/1000)+1800}});
  send({type:"assistant",error:"rate_limit",message:{content:[{type:"text",text:"limit"}]}});
  send({type:"result",subtype:"success",is_error:true,api_error_status:mode==="all"?0:429});
} else {
  send({type:"rate_limit_event",rate_limit_info:{status:"allowed",rateLimitType:"five_hour",utilization:0.2}});
  ev({type:"content_block_delta",index:0,delta:tool?{type:"input_json_delta",partial_json:'{"path":"hello"}'}:{type:"text_delta",text:"answer"}});
  ev({type:"content_block_stop",index:0});
  ev({type:"message_delta",delta:{stop_reason:tool?"tool_use":"end_turn"},usage:{output_tokens:2}});
  ev({type:"message_stop"});
  send({type:"result",subtype:tool?"error_max_turns":"success",is_error:tool});
  if(tool) process.exitCode=1;
}
`;

const question = {model:"claude-sonnet-4-6",messages:[{role:"user",content:"original task"}]};
const withTool = { ...question, tools:[{name:"Read",description:"Read file",input_schema:{type:"object"}}] };
const opts = {skip:process.platform==="win32",timeout:20000};
async function fixture(t,mode) {
  const dir = mkdtempSync(path.join(tmpdir(),"miwu-native-"));
  writeFileSync(path.join(dir,"claude"),fake,{mode:0o700});
  const set = name => writeFileSync(path.join(dir,"mode"),name);
  set(mode);
  writeFileSync(path.join(dir,"calls"),"");
  const ids = ["a","b","c"].map(label=>{
    const id=randomUUID();
    home(id,true);
    saveFile(id,"account.json",{vendor:"claude-code",label,subject:digest("claude",undefined,label+"@example.test")});
    return id;
  });
  saveFile(ids[1],"launch.json",{time:Date.now()-1000});
  const env=process.env;
  process.env={...env,PATH:dir+path.delimiter+path.dirname(process.execPath),
    ANTHROPIC_API_KEY:"private",ANTHROPIC_BASE_URL:"http://invalid",ANTHROPIC_AUTH_TOKEN:"private"};
  t.after(async()=>{
    await stopRestai();
    process.env=env;
    for(const id of ids) rmSync(home(id),{recursive:true,force:true});
    rmSync(dir,{recursive:true,force:true});
  });
  const config=createDefaultAppConfig();
  const profile={id:"claude-test",name:"Claude Code",agent:"claude-code",enabled:true,scope:"global",
    env:{},model:"Claude-OAuth/"+question.model,smallFastModel:"",surface:"auto"};
  config.profile.enabled=true;
  config.profile.profiles=[profile,{...profile,id:"other-test",name:"Codex",agent:"codex"}];
  config.APIKEYS=config.profile.profiles.map(p=>({
    id:"profile:"+p.id,key:"key-"+p.id,name:"Profile: "+p.name,createdAt:new Date().toISOString()
  }));
  const settings=parseSchedulerConfig({mode:"enforce",maxUpstreamAttempts:mode==="budget"?1:4});
  applyScheduler(config,true,settings,{selected:ids.slice(0,mode==="pause"?1:2),models:[],
    accounts:ids.map((id,i)=>({id,vendor:"claude-code",label:String(i)}))});
  const url=await startRestai(config.Providers,config);
  const request=(body=question,path="/v1/messages?beta=true",headers={},signal)=>fetch(url+path,{
    method:"POST",signal,headers:{authorization:"Bearer key-claude-test","user-agent":"claude-cli/2.1.357 (external, cli)",
      "content-type":"application/json",...headers},body:JSON.stringify({...body,model:profile.model,max_tokens:256})});
  const calls=()=>readFileSync(path.join(dir,"calls"),"utf8").split("\n").filter(Boolean).map(s=>JSON.parse(s));
  return {config,request,calls,ids,set,url};
}

test("native gateway only commits the winning stream and sticks to its account",opts,async t=>{
  const f=await fixture(t,"normal");
  const res=await f.request({...question,stream:true});
  assert.equal(res.status,200);
  const text=await res.text();
  assert.doesNotMatch(text,/msg_a|rate_limit/);
  assert.match(text,/msg_b/);
  assert.equal(text.match(/event: message_start/g).length,1);
  assert.equal(text.match(/event: message_stop/g).length,1);
  const next=await (await f.request()).json();
  assert.deepEqual(next.content,[{type:"text",text:"answer"}]);
  assert.equal(next.usage.output_tokens,2);
  assert.deepEqual(f.calls().map(c=>c.label),["a","b","b"]);
  const status=claudeStatus(f.ids[0]);
  assert.equal(status.state,"limited");
  assert.equal(status.snapshot.meters[0].remaining,0);
  assert.ok(Date.parse(status.retryAt)>Date.now()+1500000);
  assert.equal(claudeStatus(f.ids[1]).snapshot.meters[0].remaining,80);
  await stopRestai();
  const db=new DatabaseSync(USAGE_DB_FILE,{readOnly:true});
  try {
    const attempts=db.prepare("SELECT * FROM usage_events WHERE credential_id IN (?, ?) ORDER BY id").all(...f.ids.slice(0,2));
    assert.deepEqual(attempts.map(r=>[r.provider,r.credential_id,r.status_code]),[
      ["Claude-OAuth",f.ids[0],429],["Claude-OAuth",f.ids[1],200],["Claude-OAuth",f.ids[1],200]
    ]);
    assert.equal(attempts[1].output_tokens,2);
    assert.equal(attempts[2].output_tokens,2);
  } finally { db.close(); }
});
test("tool execution stays in the native client and history survives a worker change",opts,async t=>{
  const f=await fixture(t,"tool");
  const answer=await (await f.request(withTool)).json();
  assert.deepEqual(answer.content,[{type:"tool_use",name:"Read",id:"toolu_1",input:{path:"hello"}}]);
  const result={type:"tool_result",tool_use_id:"toolu_1",content:"known output"};
  f.set("limit");
  const res=await f.request({...withTool,messages:[...question.messages,answer,{role:"user",content:[result]}]});
  assert.equal(res.status,200);
  await res.text();
  const calls=f.calls();
  assert.deepEqual(calls.map(c=>c.label),["a","a","b"]);
  for (const call of calls.slice(1)) {
    assert.equal(call.history[1].content[0].name,"mcp__miwu__Read");
    assert.deepEqual(call.history[2].content,[result]);
    assert.equal(JSON.stringify(call.history).split("original task").length,2);
    assert.doesNotMatch(call.prompt,/original task/);
  }
  assert.ok(calls.every(c=>!existsSync(c.cwd)));
});
test("streamed tool aliases are reversible even for long native names",opts,async t=>{
  const f=await fixture(t,"tool");
  const name="mcp__project__"+"a".repeat(72);
  const res=await f.request({...withTool,tools:[{...withTool.tools[0],name}],stream:true});
  assert.match(await res.text(),new RegExp(name));
  assert.ok(f.calls()[0].tools[0].name.length<=52);
});
for (const [mode,status,count] of [["ordinary",403,1],["pause",429,1],["all",429,2],["budget",429,1]]) {
  test("gateway respects attempt and selection boundaries on "+mode,opts,async t=>{
    const f=await fixture(t,mode);
    const res=await f.request();
    assert.equal(res.status,status);
    assert.equal(f.calls().length,count);
    assert.ok(!f.calls().some(c=>c.label==="c"));
    if (mode==="all") assert.ok(Number(res.headers.get("retry-after"))>0);
  });
}
test("an expired login is marked for reauthentication and the next eligible login takes over",opts,async t=>{
  const f=await fixture(t,"unauthorized");
  const res=await f.request();
  assert.equal(res.status,200);
  assert.equal(claudeStatus(f.ids[0]).state,"reauth");
  assert.deepEqual(f.calls().map(c=>c.label),["a","b"]);
});
test("a 429 after visible output stops the stream without replaying the request",opts,async t=>{
  const f=await fixture(t,"partial");
  const text=await (await f.request({...question,stream:true})).text();
  assert.match(text,/shown/);
  assert.match(text,/event: error/);
  assert.doesNotMatch(text,/event: message_stop/);
  assert.equal(f.calls().length,1);
});
test("standard gateway authentication, local peer and Messages client checks precede dispatch",opts,async t=>{
  const f=await fixture(t,"success");
  assert.match(f.url,/^http:\/\/127\.0\.0\.1:/);
  assert.ok([401,403].includes((await f.request(question,undefined,{authorization:"Bearer wrong"})).status));
  assert.equal((await f.request(question,undefined,{authorization:"Bearer key-other-test"})).status,403);
  assert.equal((await f.request(question,undefined,{origin:"https://invalid.test"})).status,403);
  assert.equal((await f.request(question,"/v1/responses")).status,403);
  assert.ok((await (await f.request(question,"/v1/messages/count_tokens")).json()).input_tokens>0);
  assert.equal((await f.request(question,undefined,{"user-agent":"unknown"})).status,403);
  assert.equal((await f.request({...question,messages:[...question.messages,
    {role:"assistant",content:[{type:"tool_use",id:"one",name:"Write"}]},
    {role:"user",content:"next"}]})).status,400);
  assert.equal((await f.request(question,undefined,{"x-forwarded-for":"192.0.2.3"})).status,403);
  assert.equal(f.calls().length,0);
});
test("cancelling the native foreground kills its worker and leaves MIWU running",opts,async t=>{
  const f=await fixture(t,"hang");
  const ctrl=new AbortController();
  const result=f.request(question,undefined,{},ctrl.signal).catch(()=>undefined);
  for(let n=0;n<100 && !f.calls().length;n++) await delay(30);
  assert.equal(f.calls().length,1);
  ctrl.abort();
  await result;
  const cwd=f.calls()[0].cwd;
  for(let n=0;n<100 && existsSync(cwd);n++) await delay(30);
  assert.equal(existsSync(cwd),false);
  f.set("success");
  assert.equal((await f.request()).status,200);
});
test("partial usage events preserve the other active window",opts,async t=>{
  const id=(await fixture(t,"success")).ids[0];
  const resetsAt=Math.floor(Date.now()/1000)+1200;
  recordWindows(id,{rateLimitType:"seven_day",resetsAt,utilization:0.25});
  recordWindows(id,{rateLimitType:"five_hour",resetsAt,unifiedWindows:{five_hour:{utilization:0.4}}});
  assert.deepEqual(claudeStatus(id).snapshot.meters.map(m=>m.remaining),[60,75]);
});
test("Claude logins cannot be copied into an HTTP provider or mixed with API keys",()=>{
  const cfg=createDefaultAppConfig();
  const id=randomUUID();
  cfg.plugins=[{id:"account-scheduler",config:{mode:"enforce",claudeAccounts:[id]}}];
  migrateClaudePool(cfg);
  const provider=cfg.Providers.at(-1);
  const configure=patch=>new Logins().configure({...cfg,Providers:[{...provider,...patch}]});
  assert.doesNotThrow(()=>configure({}));
  for (const patch of [{id:"other"},{type:"openai_responses"},{api_base_url:"https://invalid.test"},
    {api_key:"key"},{credentials:[{...provider.credentials[0],api_key:"key"}]},
    {capabilities:[{type:"anthropic_messages",baseUrl:"https://invalid.test"}]}])
    assert.throws(()=>configure(patch),/Claude OAuth/);
});

test("legacy selections migrate once and preserve the default provider and user choices",()=>{
  const cfg=createDefaultAppConfig();
  const id=randomUUID();
  cfg.Providers=[{id:"keep",name:"Claude-OAuth",models:["test"]}];
  cfg.plugins=[{id:"account-scheduler",config:{mode:"enforce",claudeGateway:true,claudeAccounts:[id]}}];
  assert.equal(migrateClaudePool(cfg),true);
  assert.equal(migrateClaudePool(cfg),false);
  assert.equal(cfg.Providers[0].id,"keep");
  assert.equal(cfg.Providers[1].name,"Claude-OAuth-2");
  assert.equal(cfg.Providers[1].credentials[0].authRef,"claude:"+id);
  assert.equal(cfg.plugins[0].config.claudeAccounts,undefined);
});
