import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const runtime = path.resolve(".test-dist/cli/runtime/cli.js");
const client = String.raw`#!/usr/bin/env node
const fs=require("node:fs"), path=require("node:path");
const args=process.argv.slice(2);
const codex=path.basename(process.argv[1])==="codex";
const dir=codex ? process.env.CODEX_HOME : process.env.CLAUDE_CONFIG_DIR;
const out=x=>console.log(JSON.stringify(x));
if (args.includes("status")) {
  if (!fs.existsSync(path.join(dir,"fixture"))) process.exit(1);
  if (!codex) out({authMethod:"claude.ai",loggedIn:true,configDirectory:dir,email:fs.readFileSync(path.join(dir,"fixture"),"utf8")});
} else if (args.includes("login")) {
  const user=process.env.USER;
  fs.writeFileSync(path.join(dir,"fixture"),user);
  if(codex) {
    const jwt="fake."+Buffer.from(JSON.stringify({email:user,sub:user,exp:4102444800})).toString("base64url")+".dummy";
    fs.writeFileSync(path.join(dir,"auth.json"),JSON.stringify({tokens:{account_id:"workspace",id_token:jwt,access_token:jwt}}));
  } else fs.writeFileSync(path.join(dir,".credentials.json"),JSON.stringify({claudeAiOauth:{accessToken:"fixture"}}));
} else if (args[0]==="app-server") {
  if(!process.env.WORKSPACES)process.exit(1);
  const session=(selected)=>({activeSessionId:"private-session",sessions:[
    {isActive:true,sessionId:"private-session",selectedWorkspaceAccountId:selected,workspaces:[
      {accountId:"first",isDeactivated:false,name:"Personal"},
      {accountId:"team",isDeactivated:false,name:"Office"},
      {accountId:"sso",isDeactivated:false,canAccessWithSession:false}
    ]},{isActive:false,sessionId:"another-login",workspaces:[{accountId:"private-team"}]}
  ]});
  require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
    const {id,method,params}=JSON.parse(line);
    if(method==="initialize"&&params.capabilities.experimentalApi) out({id,result:{codexHome:dir}});
    else if(method==="initialized") return;
    else if(method==="accountSession/list") out({id,result:session("first")});
    else if(method==="accountSession/switch"&&params.sessionId==="private-session"&&params.allowBrowserLogin===false) {
      fs.writeFileSync(path.join(dir,"switched"),params.accountId);
      out({id,result:session(process.env.WORKSPACES==="stale"?"first":params.accountId)});
    } else out({id,error:{}});
  });
}
else {
  out({dir:dir&&path.basename(dir),args,cwd:process.cwd()});
  if(args.includes("fail")) process.exit(12);
}
`;

test("native selection, isolated launch, conflicts and reversible shell integration work offline", {skip:process.platform==="win32", timeout:60000}, t => {
  const dir=mkdtempSync(path.join(tmpdir(),"miwu native "));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cwd=path.join(dir,"project");
  mkdirSync(cwd);
  const env={HOME:dir,MIWU_INTERNAL_HOME_DIR:dir,MIWU_INTERNAL_USER_DATA_DIR:dir,PATH:[dir,path.dirname(process.execPath),"/usr/bin","/bin"].join(":"),USER:"fixture",SHELL:"/bin/zsh",ZDOTDIR:dir};
  for (const name of ["claude","codex"]) writeFileSync(path.join(dir,name),client,{mode:0o700});
  const execute=(exe,args,expected=0,delta={})=>{
    const r=spawnSync(exe,args,{env:{...env,...delta},cwd,encoding:"utf8",timeout:10000});
    assert.equal(r.status,expected,JSON.stringify({args,stderr:r.stderr,stdout:r.stdout,error:r.error}));
    return r.stdout.trim();
  };
  const cli=(args,...options)=>execute(process.execPath,[runtime,"account",...args],...options);
  const a=cli(["add","claude","work"],0,{USER:"a"});
  const b=cli(["add","claude","personal"],0,{USER:"b"});
  const c=cli(["add","codex","dev"],0,{USER:"c"});
  const list=()=>JSON.parse(cli(["list","--json"]));
  assert.equal(list().accounts.length,3);
  assert.deepEqual(list().defaults,{});
  assert.doesNotMatch(JSON.stringify(list()),/access_token|dummy|auth.json/);
  cli(["use","claude",a]);
  cli(["use","codex",c]);
  cli(["use","codex",a],1);
  assert.equal(list().defaults.codex,c);
  const run=(...args)=>JSON.parse(cli(["run",...args]));
  assert.equal(run("claude").dir,a);
  assert.equal(run("codex").dir,c);
  assert.deepEqual(run("claude","--account",b,"--","--help","two words","$HOME").args,["--help","two words","$HOME"]);
  assert.equal(run("claude","--account",b).dir,b);
  assert.equal(run("claude").dir,a);
  assert.equal(path.basename(run("codex").cwd),"project");
  assert.ok(run("codex").args.includes('cli_auth_credentials_store="file"'));
  cli(["run","claude","--","fail"],12);
  cli(["run","claude","--","--settings","{}"],1);
  cli(["run","codex","--","--remote","ws://invalid.test"],1);
  cli(["run","codex","--","-c",'model_provider="other"'],1);
  cli(["run","claude"],1,{ANTHROPIC_AUTH_TOKEN:"synthetic-secret"});
  const project=path.join(cwd,".codex");
  mkdirSync(project);
  writeFileSync(path.join(project,"config.toml"),'model_provider="other"');
  cli(["run","codex"],1);
  writeFileSync(path.join(project,"config.toml"),'[profiles.not_active]\nmodel_provider="other"');
  assert.equal(run("codex").dir,c);
  cli(["run","codex","--","-p","not_active"],1);
  assert.equal(run("codex","--","-C",".").dir,c);
  const system=path.join(dir,"system");
  mkdirSync(system);
  const delta={CODEX_HOME:system,WORKSPACES:"test"};
  const items=cli(["workspaces","codex"],0,delta);
  assert.doesNotMatch(items,/private-session|private-team/);
  assert.equal(JSON.parse(items)[0].selected,true);
  cli(["workspace","codex","sso","--confirm"],1,delta);
  cli(["workspace","codex","private-team","--confirm"],1,delta);
  cli(["workspace","codex","team"],1,delta);
  assert.ok(!existsSync(path.join(system,"switched")));
  cli(["workspace","codex","team","--confirm"],1,{...delta,WORKSPACES:"stale"});
  cli(["workspace","codex","team","--confirm"],0,delta);
  assert.equal(readFileSync(path.join(system,"switched"),"utf8"),"team");
  assert.equal(list().defaults.codex,c);
  cli(["login","codex"],1,delta);
  assert.ok(!existsSync(path.join(system,"auth.json")));
  cli(["switch-auth","codex",c],1,delta);
  assert.equal(existsSync(path.join(system,"auth.json")),false);
  const switched=cli(["switch-auth","codex",c,"--confirm"],0,delta);
  assert.doesNotMatch(switched,/access_token|dummy/);
  assert.equal(JSON.parse(readFileSync(path.join(system,"auth.json"),"utf8")).tokens.account_id,"workspace");
  assert.deepEqual(list().defaults,{codex:c,"claude-code":a});
  const claudeDir=path.join(dir,"claude-system");
  cli(["switch-auth","claude",a,"--confirm"],process.platform==="darwin"?1:0,{CLAUDE_CONFIG_DIR:claudeDir});
  assert.equal(existsSync(path.join(claudeDir,".credentials.json")),process.platform!=="darwin");
  cli(["login","codex","--confirm"],1,{CODEX_HOME:path.join(dir,"account-scheduler",c)});
  cli(["login","codex","--confirm"],0,delta);
  assert.ok(existsSync(path.join(system,"auth.json")));
  const marker="export ORIGINAL=yes\n";
  for(const shell of ["zsh","bash"]){
    const exe="/bin/"+shell;
    if(!existsSync(exe))continue;
    const file=path.join(dir,"."+shell+"rc");
    writeFileSync(file,marker);
    cli(["shell","install",shell]);
    assert.equal(readFileSync(file,"utf8"),marker);
    cli(["shell","install",shell,"--confirm"]);
    cli(["shell","install",shell,"--confirm"]);
    assert.equal(readFileSync(file,"utf8").split(">>> MIWU native accounts >>>").length,2);
    const output=execute(exe,["-ic",'claude "test one" && codex --version']);
    const lines=output.split("\n").map(l=>JSON.parse(l));
    assert.deepEqual(lines.map(l=>l.dir),[a,c]);
    assert.deepEqual(lines[0].args,["test one"]);
    cli(["shell","remove",shell,"--confirm"]);
    assert.equal(readFileSync(file,"utf8"),marker);
    const conflict="alias claude='existing'\n";
    writeFileSync(file,conflict);
    cli(["shell","install",shell,"--confirm"],1);
    assert.equal(readFileSync(file,"utf8"),conflict);
  }
  writeFileSync(path.join(dir,"account-scheduler",a,"fixture"),"changed");
  cli(["run","claude"],1);
  cli(["reset","claude"]);
  assert.equal(run("claude").dir,undefined);
  assert.equal(list().defaults.codex,c);
  assert.equal(existsSync(path.join(dir,".claude","settings.json")),false);
  assert.equal(existsSync(path.join(dir,".codex","config.toml")),false);
  assert.equal(existsSync(path.join(dir,"service.json")),false);
});
