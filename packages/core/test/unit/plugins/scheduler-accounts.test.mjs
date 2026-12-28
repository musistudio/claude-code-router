import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { reserveLogin } from "@miwu/core/accounts/state.ts";
import { manageSchedulerAccounts } from "@miwu/core/plugins/built-ins/account-scheduler/accounts.ts";
import { home, readFile, saveFile } from "@miwu/core/plugins/built-ins/account-scheduler/account-home.ts";
import { claudeStatus, selectClaude } from "@miwu/core/plugins/built-ins/account-scheduler/claude-account.ts";
import { readCodexQuota, resolveCodex } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account.ts";
import { classifyResponse, Meter } from "@miwu/core/plugins/built-ins/account-scheduler/outcome.ts";
import { AccountScheduler } from "@miwu/core/plugins/built-ins/account-scheduler/index.ts";
import { codexAccountBase, parseSchedulerConfig } from "@miwu/core/contracts/account-scheduler.ts";
import { getProviderAccountSnapshots } from "@miwu/core/providers/account-service.ts";
import { portable } from "@miwu/core/cloud/snapshot.ts";

test("Codex reset timestamps apply to HTTP and late streaming rate-limit events", async () => {
  const now = Date.now();
  const reset = Math.floor(now / 1000) + 60;
  const result = await classifyResponse(Response.json({error:{type:"usage_limit_reached",resets_at:reset}},{status:429}),now);
  assert.equal(result.until,reset*1000);
  const relative = await classifyResponse(Response.json({error:{type:"usage_limit_reached",resets_in_seconds:75}},{status:429}),now);
  assert.equal(relative.until,now+75000);
  const meter = new Meter(true);
  meter.read(Buffer.from('data: {"type":"response.failed","response":{"error":{"code":"usage_limit_reached","resets_at":'+reset+'}}}\n'));
  const end = meter.finish(200);
  assert.equal(end.status,429);
  assert.equal(end.failure.until,reset*1000);
});

const fake = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const vendor = process.env.CODEX_HOME ? "codex" : "claude";
const dir = process.env.CODEX_HOME || process.env.CLAUDE_CONFIG_DIR;
if (fs.realpathSync(dir) !== fs.realpathSync(process.cwd()) || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.ANTHROPIC_BASE_URL) process.exit(10);
const user = fs.readFileSync(__dirname + "/user","utf8");
const jwt = claims => "fake." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".secret";
const send = data => console.log(JSON.stringify(data));
if (args.includes("login")) {
  if (user === "wait") setInterval(()=>{},1000);
  else if (vendor === "codex") {
    if (!args.includes('cli_auth_credentials_store="file"')) process.exit(20);
    fs.writeFileSync("auth.json", JSON.stringify({tokens: {access_token: jwt({exp:2000000000, sub:user}),
      account_id:"shared-workspace", refresh_token:"sensitive", id_token:jwt({sub:user,email:user+"@example.com"})}}));
  } else fs.writeFileSync("logged",user);
} else if (args.includes("status")) {
  send({loggedIn:true,configDirectory:dir,authMethod:"claude.ai",email:fs.readFileSync("logged","utf8")+"@example.com"});
} else if (args.includes("logout")) fs.unlinkSync("logged");
else if (args[0] === "app-server") {
  require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
    const {id,method,params} = JSON.parse(line);
    if (method === "initialized") return;
    if (method === "initialize") return send({id,result:{}});
    if (method === "account/read") {
      if (params.refreshToken) {
        const auth = JSON.parse(fs.readFileSync("auth.json"));
        fs.appendFileSync("refreshed","1");
        auth.tokens.access_token = jwt({exp:2100000000, count:fs.statSync("refreshed").size});
        auth.tokens.refresh_token += "-rotated";
        fs.writeFileSync("auth.json", JSON.stringify(auth));
      }
      return send({id,result:{account:{type:"chatgpt"}}});
    }
    if (method === "account/rateLimits/read") {
      const now = Math.floor(Date.now()/1000);
      const primary = {usedPercent:20,windowDurationMins:300,resetsAt:now+3600};
      const secondary = {usedPercent:43,windowDurationMins:10080,resetsAt:now+86400};
      fs.appendFileSync("queried","1");
      send({id,result:{rateLimitsByLimitId:{codex:{primary,secondary}}}});
    }
  });
} else process.exit(22);
`;

test("isolated official CLI sessions, refresh, quota, account failover and native Claude launch", {skip:process.platform==="win32"}, async t => {
  const dir = mkdtempSync(path.join(tmpdir(),"scheduler-clis-"));
  for (const name of ["codex","claude"]) writeFileSync(path.join(dir,name),fake,{mode:0o700});
  const env = process.env;
  process.env = {...env,PATH:dir + path.delimiter + path.dirname(process.execPath), OPENAI_API_KEY:"must-not-leak",
    ANTHROPIC_API_KEY:"must-not-leak",ANTHROPIC_BASE_URL:"http://localhost:1234"};
  const ids = new Set();
  t.after(()=>{
    process.env = env;
    for (const id of ids) rmSync(home(id),{recursive:true,force:true});
    rmSync(dir,{recursive:true,force:true});
  });
  const config = {Providers:[],Router:{rules:[]},plugins:[]};
  const call = (action,fields={}) => manageSchedulerAccounts({action,...fields},async()=>config);
  const login = async (vendor, user, fields={})=>{
    writeFileSync(path.join(dir,"user"),user);
    let result = await call("login",{vendor,...fields});
    for(let i=0;i<300 && result.login?.state==="pending";i++){await delay(20);result=await call("list");}
    assert.equal(result.login.state,"done",JSON.stringify(result.login));
    assert.doesNotMatch(JSON.stringify(result),/sensitive|\.secret|auth.json|refresh_token|access_token/);
    ids.add(result.login.id);
    return result.login.id;
  };
  writeFileSync(path.join(dir,"user"),"wait");
  const pending = await call("login",{vendor:"codex"});
  await assert.rejects(call("login",{vendor:"claude-code"}),/login_pending/);
  await call("cancel",{id:pending.login.id});
  for(let i=0;i<100 && (await call("list")).login;i++) await delay(20);
  assert.equal((await call("list")).login,undefined);
  const a = await login("codex","a");
  const b = await login("codex","b");
  assert.notEqual(a,b);
  assert.equal(await login("codex","b"),b);
  await Promise.all([readCodexQuota(a),readCodexQuota(b)]);
  assert.equal(statSync(path.join(home(a),"auth.json")).mode & 0o077,0);
  const old = readFile(a,"auth.json");
  old.tokens.access_token = "stub." + Buffer.from('{"exp":1}').toString("base64url") + ".secret";
  saveFile(a,"auth.json",old);
  const values = await Promise.all(Array.from({length:12},()=>resolveCodex(a)));
  assert.ok(values.every(v=>v.token===values[0].token && v.token!==old.tokens.access_token));
  assert.equal(readFileSync(path.join(home(a),"refreshed"),"utf8"),"1");
  assert.equal(readFile(a,"auth.json").tokens.refresh_token,"sensitive-rotated");
  assert.equal(readFile(b,"auth.json").tokens.refresh_token,"sensitive");
  const provider = {id:"pool", name:"Pool", type:"openai_responses", api_base_url:codexAccountBase,models:["gpt"],
    credentials:[a,b].map(id=>({id, authRef:"codex:"+id}))};
  config.Providers = [provider];
  assert.doesNotMatch(JSON.stringify(portable(config)),/codex:/);
  const snapshots = await getProviderAccountSnapshots(undefined,{},config);
  assert.deepEqual(snapshots.map(s=>s.credentialId),[a,b]);
  assert.deepEqual(snapshots[0].meters.map(m=>[m.window,m.remaining]),[["5h",80],["weekly",57]]);
  await assert.rejects(call("logout",{id:a}),/pause_first/);
  await assert.rejects(call("refresh",{id:"../fake"}));
  const scheduler = new AccountScheduler(parseSchedulerConfig({mode:"enforce"}));
  t.after(()=>scheduler.stop());
  scheduler.start(config,async()=>snapshots);
  const request = () => ({provider,name:"pool",protocol:provider.type,model:"gpt",body:{},headers:{},
    usage:{totalTokens:1},budget:scheduler.begin()});
  const direct = reserveLogin(a, "native");
  try {
    assert.equal(scheduler.preview(request()).credentialId, b);
    const alternative = await scheduler.acquire(request());
    try {
      assert.equal(alternative.id, b);
      assert.throws(() => reserveLogin(b, "native"), /account_busy/);
    } finally { alternative.settle({status:499}); }
  } finally { direct.release(); }
  assert.equal(scheduler.preview(request()).credentialId, a);
  const lease = await scheduler.acquire(request());
  await assert.rejects(lease.authorize("https://chatgpt.com.evil.invalid/backend-api/codex/responses",{}));
  lease.settle({status:499});
  const seen=[];
  const send = async l=>{
    const headers={"ChatGPT-Account-Id":"foreign","X-API-Key":"foreign"};
    const body={input:"hello",max_output_tokens:12};
    await l.authorize(codexAccountBase+"/responses",headers,body);
    assert.equal(headers["chatgpt-account-id"],"shared-workspace");
    assert.equal(headers.authorization,"Bearer "+readFile(l.id,"auth.json").tokens.access_token);
    assert.doesNotMatch(JSON.stringify(headers),/foreign/);
    assert.equal(body.max_output_tokens,undefined);
    assert.equal(body.store,false);
    l.markSent();
    seen.push(l.id);
    if(seen.length===1) return new Response("",{status:401});
    if(seen.length===2) return new Response("",{status:429,headers:{"Retry-After":"120"}});
    return new Response("ok");
  };
  assert.equal(await (await scheduler.dispatch(request(),send)).text(),"ok");
  assert.deepEqual(seen,[a,a,b]);
  assert.equal(scheduler.preview(request()).credentialId,b);
  assert.equal((await call("list")).accounts.find(entry=>entry.id===a).state,"limited");
  const other = new AccountScheduler(parseSchedulerConfig({mode:"enforce"}));
  other.start(config,async()=>[]);
  t.after(()=>other.stop());
  const tampered = readFile(a,"auth.json");
  tampered.tokens.account_id="another-tenant";
  saveFile(a,"auth.json",tampered);
  const plan=request();
  assert.equal(await (await other.dispatch(plan,send)).text(),"ok");
  assert.equal(plan.budget.used,1);
  assert.equal(seen.at(-1),b);
  await assert.rejects(resolveCodex(a));
  const c = await login("claude-code","c");
  const d = await login("claude-code","d");
  config.plugins=[{id:"account-scheduler",config:{mode:"enforce",claudeAccounts:[c,d]}}];
  const first = await selectClaude(config);
  const current = first.env.CLAUDE_CONFIG_DIR;
  const emit = data => execFileSync(process.execPath,[path.join(current,"quota.cjs")],{input:JSON.stringify(data)});
  emit({private:"sensitive",rate_limits:{five_hour:{used_percentage:38,resets_at:Math.floor(Date.now()/1000)+1200}}});
  assert.doesNotMatch(readFileSync(path.join(current,"limits.json"),"utf8"),/private|sensitive/);
  assert.equal(claudeStatus(path.basename(current)).snapshot.meters[0].remaining,62);
  emit({hook_event_name:"StopFailure",error:"rate_limit",last_assistant_message:"sensitive"});
  assert.equal(claudeStatus(path.basename(current)).state,"limited");
  assert.notEqual((await selectClaude(config)).env.CLAUDE_CONFIG_DIR,current);
  config.plugins[0].config.claudeAccounts=[path.basename(current)];
  await assert.rejects(selectClaude(config),/No eligible/);
  config.plugins=[];
  config.Providers=[];
  for (const id of ids) await call("logout",{id});
  assert.equal((await call("list")).accounts.filter(a=>ids.has(a.id)).length,0);
  await assert.rejects(resolveCodex(b));
});
