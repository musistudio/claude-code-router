import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { privateClientHomes, profileScopeSupport } from "@miwu/core/contracts/agent-catalog.ts";
import { privateClientLaunch } from "@miwu/core/agents/catalog/managed/private.ts";
import { applyManagedClient } from "@miwu/core/agents/catalog/managed/index.ts";
import { catalogProfileDir } from "@miwu/core/agents/catalog/profile-config.ts";

const config = { gateway: { host: "127.0.0.1", port: 4433 }, Providers: [] };
function fixture(t, agent) {
  const dir = mkdtempSync(join(tmpdir(), "miwu-private-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shared = join(dir, "global");
  mkdirSync(shared);
  writeFileSync(join(shared, "settings.json"), "unchanged");
  const profile = { agent, id: agent, model: "demo/one", scope: "miwu", enabled: true };
  const home = catalogProfileDir(dir, profile);
  const data = join(home, "data");
  mkdirSync(data, { recursive: true });
  const apply = () => applyManagedClient(dir, config, profile, agent, "test-key");
  return { profile, shared, data, home, apply };
}
function write(file, payload) {
  mkdirSync(dirname(file), {recursive:true});
  writeFileSync(file, JSON.stringify(payload));
}
for (const [agent, key] of Object.entries(privateClientHomes)) {
  if (agent === "air" && process.platform === "win32") continue;
  if (["cindy", "nowledge-mem", "aionui", "cherrystudio"].includes(agent) && process.platform !== "darwin") continue;
  if (process.platform === "win32" && ["openpencil", "nextai-translator"].includes(agent)) continue;
  test(agent + " shares a private path between installer and child", async t => {
    const { profile, home, shared, data, apply } = fixture(t, agent);
    const previous = process.env[key];
    process.env[key] = shared;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
    assert.equal(profileScopeSupport(agent).miwu, true);
    const {env, cwd, args} = privateClientLaunch(agent, home);
    assert.equal(env[key], agent === "dsh-desktop" ? join(data, "harness") : data);
    if (agent === "astrbot") assert.equal(cwd, data);
    if (agent === "pi-roam") assert.deepEqual(args, ["server", "--dir", data]);
    if (agent === "air-ide" || agent === "copilot-jetbrains") {
      assert.ok(env.JAVA_TOOL_OPTIONS.includes("-Duser.home=" + data.replaceAll("\\", "/")));
      assert.ok(env.JAVA_TOOL_OPTIONS.includes("-Didea.system.path="));
    }
    if (agent === "hanako") write(join(data, "agents", "default", "config.yaml"), {});
    if (agent === "wox") {
      const db = new DatabaseSync(join(data, "wox.db"));
      db.exec("CREATE TABLE wox_settings(key PRIMARY KEY, value)");
      db.close();
      mkdirSync(env.WOX_TEST_DATA_DIR);
      writeFileSync(join(env.WOX_TEST_DATA_DIR, ".userdata.location"), shared);
    }
    if (agent === "pi-desktop") {
      const db = new DatabaseSync(join(data, "pi.sqlite"));
      db.exec("CREATE TABLE providers(id PRIMARY KEY,name,vendor_key,type,protocol,enabled,base_url,auth_kind,secret_ref,api_style,default_model_id,config_json,created_at,updated_at,owner_plugin_id); CREATE TABLE secrets_meta(secret_ref PRIMARY KEY,owner_kind,owner_id,kind,backend,updated_at)");
      db.close();
      mkdirSync(join(data, "secrets"));
      writeFileSync(join(data, "secrets", ".machine-key"), Buffer.alloc(32));
    }
    if (agent === "copilot-app") {
      const db = new DatabaseSync(join(data, "data.db"));
      db.exec("CREATE TABLE model_providers(id PRIMARY KEY, name, type, account_id, settings_json); CREATE TABLE provider_models(id PRIMARY KEY,provider_id,model_id,display_name,max_prompt_tokens,max_output_tokens,supported_reasoning_efforts,supports_vision)");
      db.close();
    }
    if (agent === "newmax" || agent === "infinitary") {
      const db = new DatabaseSync(join(data, agent === "newmax" ? "newmax.db" : "firstmate.db"));
      db.exec("CREATE TABLE settings(key PRIMARY KEY, value)");
      db.close();
    }
    const result = await apply();
    assert.equal(profile.scope, "miwu");
    if (["avibe", "shelley", "kun"].includes(agent)) assert.equal(result.ok, false, "a missing private service must not fall back to the shared hub");
    else {
      assert.equal(result.ok, true, result.message);
      const path = relative(home, result.path);
      assert.ok(!path.startsWith("..") && !isAbsolute(path));
      assert.ok(existsSync(result.path));
      if (agent === "wox") assert.equal(result.path, join(env.WOX_TEST_USER_DIR, "wox.db"));
      if (agent === "orca") assert.equal(result.path, join(env.CLAUDE_CONFIG_DIR, "settings.json"));
      if (agent === "nextai-translator") assert.match(result.path, /xyz\.yetone\.apps\.openai-translator/);
      if (agent === "astrbot") assert.ok(existsSync(join(data, ".astrbot")));
    }
    assert.deepEqual(readdirSync(shared), ["settings.json"]);
    assert.equal(readFileSync(join(shared, "settings.json"), "utf8"), "unchanged");
  });
}
test("a private workspace reference cannot redirect writes into global settings", async t => {
  const { shared, data, apply } = fixture(t, "qwenpaw");
  write(join(data, "config.json"), {agents:{profiles:{default:{workspace_dir:shared}}}});
  assert.equal((await apply()).launchBlocked, true);
  assert.equal(existsSync(join(shared,"agent.json")), false);
});
test("an intermediate symlink cannot redirect private writes", {skip:process.platform==="win32"}, async t => {
  const { shared, data, apply } = fixture(t, "t3code");
  symlinkSync(shared, join(data, "userdata"));
  assert.equal((await apply()).launchBlocked, true);
  assert.equal(readFileSync(join(shared, "settings.json"), "utf8"), "unchanged");
});

test("an unsupported explicit private scope never becomes a global write", async t => {
  const { catalogScope } = await import("@miwu/core/contracts/agent-catalog.ts");
  for (const agent of ["raycast"]) {
    assert.deepEqual(profileScopeSupport(agent), { miwu: false, global: true }, agent);
    assert.equal(catalogScope(agent, "miwu"), "miwu");
    const { apply, shared } = fixture(t, agent);
    assert.equal((await apply()).ok, false, agent);
    assert.deepEqual(readdirSync(shared), ["settings.json"]);
  }
  for (const agent of ["antigravity", "claude-science"]) {
    assert.deepEqual(profileScopeSupport(agent), { miwu: true, global: true });
    assert.equal(catalogScope(agent, "global"), "global");
    assert.equal(catalogScope(agent), "miwu");
  }
  for (const agent of ["claude-design"]) {
    assert.deepEqual(profileScopeSupport(agent), { miwu: true, global: false }, agent);
    assert.equal(catalogScope(agent, "global"), "miwu");
  }
});

test("an isolated database cannot be redirected to a shared database", { skip: process.platform === "win32" }, async t => {
  const { shared, data, apply } = fixture(t, "newmax");
  symlinkSync(join(shared, "settings.json"), join(data, "newmax.db"));
  assert.equal((await apply()).launchBlocked, true);
  assert.equal(readFileSync(join(shared, "settings.json"), "utf8"), "unchanged");
});

test("platform restrictions follow the gateway host and explicit private scopes never become global", async () => {
  const { agentCatalog, catalogScope, setAgentHostPlatform } = await import("@miwu/core/contracts/agent-catalog.ts");
  try {
    for (const platform of ["linux", "darwin", "win32"]) {
      setAgentHostPlatform(platform);
      assert.equal(profileScopeSupport("dim").global, platform !== "win32");
      assert.equal(profileScopeSupport("air").miwu, platform !== "win32");
      for (const id of ["cindy", "aionui", "cherrystudio", "nowledge-mem"]) {
        assert.equal(profileScopeSupport(id).miwu, platform === "darwin");
      }
      for (const agent of ["nextai-translator", "openpencil"]) {
        assert.equal(profileScopeSupport(agent).miwu, platform !== "win32");
      }
      for (const agent of Object.keys(agentCatalog)) assert.equal(catalogScope(agent, "miwu"), "miwu");
    }
  } finally {
    setAgentHostPlatform(process.platform);
  }
});

test("macOS private imports reject redirected databases and legacy migration paths", { skip: process.platform !== "darwin" }, async t => {
  const { importDatabase, checkPrivateMacClient } = await import("@miwu/core/agents/catalog/managed/mac-private.ts");
  for (const agent of ["aionui", "cherrystudio", "cindy"]) {
    const { data, shared, apply, home } = fixture(t, agent);
    const { args, env } = privateClientLaunch(agent, home);
    assert.deepEqual(args, ["--user-data-dir=" + data]);
    assert.equal(env.TMPDIR, join(home, "tmp"));
    assert.equal((await apply()).awaitingApproval, true);
    if (agent === "aionui") assert.ok(existsSync(join(data, "config", ".miwu-profile")));
    if (agent === "cindy") {
      const exe = join(data, "Contents", "MacOS", "Cindy");
      const plist = join(data, "Contents", "Info.plist");
      write(plist, { CFBundleIdentifier: "com.xd.cindy" });
      await assert.rejects(checkPrivateMacClient(agent, exe), /Cindy Global/);
      write(plist, { CFBundleIdentifier: "com.xd.cindycn" });
      await checkPrivateMacClient(agent, exe);
    }
    const db = importDatabase(agent, data);
    mkdirSync(dirname(db), { recursive: true });
    symlinkSync(join(shared, "settings.json"), db + "-wal");
    assert.equal((await apply()).launchBlocked, true);
    assert.equal(readFileSync(join(shared, "settings.json"), "utf8"), "unchanged");
  }
  const { data, shared, apply } = fixture(t, "cherrystudio");
  write(join(data, ".cherrystudio", "boot-config.json"), { "app.user_data_path": shared });
  assert.equal((await apply()).launchBlocked, true);
});
