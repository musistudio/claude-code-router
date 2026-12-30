import { readFolderQuota } from "@miwu/core/accounts/account-folder.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { home, saveFile } from "@miwu/core/accounts/account-home.ts";
import { manageSchedulerAccounts } from "@miwu/core/accounts/manager.ts";
import { directSelection, reserveLogin } from "@miwu/core/accounts/state.ts";
import { codexIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account.ts";

test("switching Codex auth preserves native settings, history and direct defaults", { skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR }, async t => {
  const id = randomUUID();
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-auth-"));
  const source = home(id, true);
  const oldEnv = process.env;
  process.env = { HOME: oldEnv.HOME, CODEX_HOME: dir, PATH: oldEnv.PATH };
  t.after(() => {
    process.env = oldEnv;
    for (const file of [dir, source]) rmSync(file, { recursive: true, force: true });
  });
  const jwt = "test." + Buffer.from(JSON.stringify({ sub: "fixture" })).toString("base64url") + ".test";
  const auth = { auth_mode: "chatgpt", tokens: { account_id: "fixture", access_token: jwt, refresh_token: "fixture-secret" } };
  saveFile(id, "auth.json", auth);
  saveFile(id, "account.json", { label: "test", vendor: "codex", subject: codexIdentity(id).subject });
  const original = directSelection();
  const target = path.join(dir, "auth.json");
  const config = path.join(dir, "config.toml");
  const history = path.join(dir, "history.jsonl");
  const request = { action: "switch-auth", vendor: "codex", id, confirm: true };
  const call = (params = {}) => manageSchedulerAccounts({ ...request, ...params }, () => assert.fail("gateway config accessed"));
  writeFileSync(target, '{"old":true}');
  writeFileSync(history, "session");
  writeFileSync(config, 'cli_auth_credentials_store="keyring"');
  await assert.rejects(call(), /route_conflict/);
  writeFileSync(config, 'model="keep"');
  await assert.rejects(call({ confirm: false }), /confirmation_required/);
  await assert.rejects(call({ vendor: "claude-code" }), /account_missing/);
  const busy = reserveLogin(id, "native");
  try { await assert.rejects(call(), /account_busy/); } finally { busy.release(); }
  assert.equal(readFileSync(target, "utf8"), '{"old":true}');
  const result = await call();
  assert.doesNotMatch(JSON.stringify(result), /fixture-secret|access_token|refresh_token/);
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), auth);
  await call();
  assert.equal(readFileSync(target + ".miwu-previous", "utf8"), '{"old":true}');
  assert.equal(readFileSync(history, "utf8"), "session");
  assert.equal(readFileSync(config, "utf8"), 'model="keep"');
  assert.deepEqual(directSelection(), original);
  const rotated = { ...auth, last_refresh: "2026-05-01T12:00:00Z", tokens: { ...auth.tokens, refresh_token: "rotated" } };
  writeFileSync(target, JSON.stringify(rotated), { mode: 0o600 });
  await call();
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), rotated);
  saveFile(id, "auth.json", { tokens: { ...auth.tokens, account_id: "other" } });
  await assert.rejects(call(), /reauth/);
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), rotated);
  saveFile(id, "auth.json", auth);
  if (process.platform !== "win32") {
    assert.equal(statSync(target).mode & 0o777, 0o600);
    assert.equal(statSync(target + ".miwu-previous").mode & 0o777, 0o600);
    rmSync(target);
    symlinkSync(history, target);
    await assert.rejects(call(), /unsafe_auth_path/);
    assert.equal(readFileSync(history, "utf8"), "session");
  }
  process.env.CODEX_HOME = source;
  await assert.rejects(call(), /use_account_manager/);
});

test("desktop account folder lists native files, rechecks changes and only writes after confirmation", { skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR }, async t => {
  const pool = mkdtempSync(path.join(tmpdir(), "miwu-pool-"));
  const system = mkdtempSync(path.join(tmpdir(), "miwu-client-"));
  const oldEnv = process.env;
  process.env = { HOME: oldEnv.HOME, CODEX_HOME: system, PATH: oldEnv.PATH };
  t.after(() => {
    process.env = oldEnv;
    for (const dir of [pool, system]) rmSync(dir, { recursive: true, force: true });
  });
  let picked = pool;
  const desktop = { command: "miwu", launch: async () => {}, pickAccountFolder: async () => picked };
  const config = () => assert.fail("unexpected config read");
  const call = async (action, extra = {}) => (await manageSchedulerAccounts({ action, vendor: "codex", ...extra }, config, desktop)).folder;
  const first = path.join(pool, "account1.json");
  const second = path.join(pool, "account2.json");
  const target = path.join(system, "auth.json");
  const jwt = "fake." + Buffer.from(JSON.stringify({ sub: "fixture", "https://api.openai.com/profile": { email: "user@example.test" } })).toString("base64url") + ".test";
  const auth = JSON.stringify({ tokens: { account_id: "test", access_token: jwt, refresh_token: "sensitive" } });
  writeFileSync(first, auth);
  writeFileSync(second, '{"OPENAI_API_KEY":"example-secret"}');
  writeFileSync(path.join(pool, "invalid.json"), "{");
  writeFileSync(path.join(pool, "settings.json"), '{"model":"ignore"}');
  writeFileSync(path.join(pool, "notes.txt"), auth);
  if (process.platform !== "win32") symlinkSync(first, path.join(pool, "link.json"));
  writeFileSync(target, '{"old":true}');
  await assert.rejects(manageSchedulerAccounts({ action: "pool-pick", vendor: "codex" }, config), /desktop_required/);
  const folder = await call("pool-pick");
  assert.deepEqual(folder.files.map(f => f.name), ["account1.json", "account2.json"]);
  assert.equal(folder.skipped, 2);
  assert.doesNotMatch(JSON.stringify(folder), /sensitive|example-secret|access_token/);
  picked = undefined;
  assert.deepEqual(await call("pool-pick"), folder);
  assert.deepEqual(await call("pool-list"), folder);
  const id = folder.files[0].id;
  assert.equal(folder.files[0].email, "user@example.test");
  assert.equal(folder.files[1].apiKeyOnly, true);
  assert.ok(folder.files.every(file => !file.current));
  const request = { action: "pool-quota", vendor: "codex", name: "account1.json", id };
  let sent;
  const quota = await readFolderQuota(request, async (url, options) => {
    sent = { url, options };
    return Response.json({ rate_limit: {
      primary_window: { used_percent: 12, limit_window_seconds: 18000, reset_at: 2000000000 },
      secondary_window: { used_percent: 100, limit_window_seconds: 604800, reset_at: 2000000040 }
    }});
  });
  assert.equal(sent.url, "https://chatgpt.com/backend-api/wham/usage");
  assert.equal(sent.options.headers["ChatGPT-Account-Id"], "test");
  assert.equal(sent.options.headers.Authorization, "Bearer " + jwt);
  assert.equal(sent.options.redirect, "error");
  assert.deepEqual(quota.meters.map(m => [m.window, m.remaining, m.resetAt]), [
    ["5h", 88, new Date(2000000000000).toISOString()], ["weekly", 0, new Date(2000000040000).toISOString()]
  ]);
  assert.equal((await readFolderQuota(request, async () => new Response(null, {status: 401}))).state, "reauth");
  assert.equal((await readFolderQuota(request, async () => Response.json({}))).state, "unavailable");
  assert.equal((await readFolderQuota({ ...request, ...folder.files[1] }, async () => assert.fail())).state, "unsupported");
  await assert.rejects(readFolderQuota({ ...request, name: "../account1.json" }), /pool_changed/);
  await assert.rejects(call("pool-switch", { id }), /confirmation_required/);
  await assert.rejects(call("pool-switch", { id: "../account1.json", confirm: true }), /pool_changed/);
  assert.equal(readFileSync(target, "utf8"), '{"old":true}');
  const enroll = { ...request, action: "import-account", confirm: true };
  const defaults = directSelection();
  await assert.rejects(manageSchedulerAccounts(enroll, config), /desktop_required/);
  await assert.rejects(call("import-account", { ...enroll, confirm: false }), /confirmation_required/);
  await assert.rejects(call("import-account", { ...enroll, name: "../account1.json" }), /pool_changed/);
  await assert.rejects(call("import-account", { ...enroll, ...folder.files[1] }), /subscription_required/);
  const imported = await manageSchedulerAccounts(enroll, config, desktop);
  assert.equal(imported.imported.existing, false);
  const saved = imported.imported.id;
  const copy = home(saved);
  t.after(() => rmSync(copy, {recursive: true, force: true}));
  assert.equal(imported.accounts.find(a => a.id === saved).label, "user@example.test");
  assert.deepEqual(JSON.parse(readFileSync(path.join(copy, "auth.json"), "utf8")), JSON.parse(auth));
  assert.doesNotMatch(JSON.stringify(imported), /sensitive|example-secret|access_token|refresh_token/);
  saveFile(saved, "auth.json", { ...JSON.parse(auth), last_refresh: "refreshed" });
  assert.deepEqual((await manageSchedulerAccounts(enroll, config, desktop)).imported, {id: saved, existing: true});
  assert.equal(JSON.parse(readFileSync(path.join(copy, "auth.json"), "utf8")).last_refresh, "refreshed");
  writeFileSync(first, auth + " ");
  await assert.rejects(manageSchedulerAccounts(enroll, config, desktop), /pool_changed/);
  writeFileSync(first, auth);
  assert.equal(readFileSync(target, "utf8"), '{"old":true}');
  assert.equal(existsSync(target + ".miwu-previous"), false);
  assert.deepEqual(directSelection(), defaults);
  const switched = await call("pool-switch", { id, confirm: true });
  assert.deepEqual(switched.files.map(f => f.current), [true, false]);
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), JSON.parse(auth));
  assert.equal(readFileSync(first, "utf8"), auth);
  writeFileSync(second, '{"OPENAI_API_KEY":"different"}');
  await assert.rejects(call("pool-switch", { id: folder.files[1].id, confirm: true }), /pool_changed/);
  const updated = await call("pool-list");
  const next = await call("pool-switch", { id: updated.files[1].id, confirm: true });
  assert.deepEqual(next.files.map(f => f.current), [false, true]);
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), { OPENAI_API_KEY: "different" });
  picked = system;
  await assert.rejects(call("pool-pick"), /pool_system_directory/);
  await call("pool-clear");
  assert.equal(await call("pool-list"), undefined);
  assert.equal(readFileSync(first, "utf8"), auth);
});

test("automatic switching uses the strongest limiting window and respects manual changes", { skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR }, async t => {
  const { checkAutoSwitch, configureAutoSwitch, autoStatus } = await import("@miwu/core/accounts/auto-switch.ts");
  const system = mkdtempSync(path.join(tmpdir(), "miwu-auto-client-"));
  const pool = mkdtempSync(path.join(tmpdir(), "miwu-auto-pool-"));
  const oldEnv = process.env;
  process.env = { HOME: oldEnv.HOME, CODEX_HOME: system, PATH: oldEnv.PATH };
  const desktop = { command: "fixture", launch: async () => {}, pickAccountFolder: async () => pool };
  const call = (action, extra = {}) => manageSchedulerAccounts({ action, vendor: "codex", ...extra }, () => assert.fail(), desktop);
  t.after(async () => {
    configureAutoSwitch("codex", false, { strategy: "quota", threshold: 0 });
    await call("pool-clear");
    process.env = oldEnv;
    for (const dir of [pool, system]) rmSync(dir, { recursive: true, force: true });
  });
  const target = path.join(system, "auth.json");
  const token = "fake." + Buffer.from(JSON.stringify({ sub: "member" })).toString("base64url") + ".test";
  const auth = id => JSON.stringify({tokens:{account_id:id,access_token:token}});
  for (const id of ["current","high","best","empty","broken"]) writeFileSync(path.join(pool,id+".json"),auth(id));
  writeFileSync(target, auth("current"));
  await call("pool-pick");
  const calls = [];
  const quotas = {current:[80,0], high:[90,10], best:[60,50], empty:[0,100]};
  const usage = async (_, options) => {
    const id = options.headers["ChatGPT-Account-Id"];
    calls.push(id);
    if (!quotas[id]) return new Response(null, { status: 401 });
    const [a,b] = quotas[id];
    return Response.json({rate_limit:{primary_window:{used_percent:100-a},secondary_window:{used_percent:100-b}}});
  };
  const check = () => checkAutoSwitch("codex", usage);
  assert.equal(await check(), "idle");
  assert.equal(calls.length, 0);
  await call("auto-switch", {enabled:true});
  assert.equal(autoStatus("codex").enabled, true);
  assert.deepEqual(autoStatus("codex").policy, { strategy: "quota", threshold: 0 });
  assert.equal(await checkAutoSwitch("codex", async () => new Response(null,{status:429})), "unknown");
  assert.equal(readFileSync(target,"utf8"), auth("current"));
  // A terminal can appear after the exhaustion check but before committing a switch.
  const { systemSessions } = await import("@miwu/core/accounts/auth-only.ts");
  const sessions = systemSessions("codex", system);
  let late;
  try {
    const result = await checkAutoSwitch("codex", async (...args) => {
      if (args[1].headers["ChatGPT-Account-Id"] === "best") late = sessions.enter(true);
      return usage(...args);
    });
    assert.equal(result, "waiting");
    assert.equal(sessions.changing(), false);
    assert.equal(readFileSync(target,"utf8"), auth("current"));
    assert.equal(existsSync(target+".miwu-previous"), false);
    assert.equal(await check(), "waiting");
  } finally { late?.release(); }
  // The quota may have reset while the session was running. Never blindly
  // apply an earlier decision once the last reader has left.
  quotas.current = [80,20];
  assert.equal(await check(), "available");
  assert.equal(readFileSync(target,"utf8"), auth("current"));
  quotas.current = [80,0];
  assert.equal(await check(), "switched");
  assert.equal(JSON.parse(readFileSync(target,"utf8")).tokens.account_id,"best");
  assert.equal(readFileSync(target+".miwu-previous","utf8"),auth("current"));
  calls.length = 0;
  assert.equal(await check(), "available");
  assert.deepEqual(calls, ["best"]);
  writeFileSync(target,auth("outside"));
  assert.equal(await check(),"outside");
  writeFileSync(target,auth("current"));
  quotas.high = [0,0];
  quotas.best = [0,30];
  assert.equal(await check(), "empty");
  assert.equal(readFileSync(target,"utf8"),auth("current"));
  quotas.best = [80,90];
  await checkAutoSwitch("codex", async (...args) => {
    if (args[1].headers["ChatGPT-Account-Id"] === "best") writeFileSync(target, auth("manual"));
    return usage(...args);
  });
  assert.equal(readFileSync(target,"utf8"),auth("manual"));
  writeFileSync(target,auth("current"));
  await checkAutoSwitch("codex", async (...args) => {
    if (args[1].headers["ChatGPT-Account-Id"] === "best") configureAutoSwitch("codex",false);
    return usage(...args);
  });
  assert.equal(readFileSync(target,"utf8"),auth("current"));
  assert.equal(autoStatus("codex").enabled,false);

  const policy = { strategy: "round-robin", threshold: 10 };
  await call("auto-switch", { enabled: true, policy });
  for (const bad of [null, {}, { ...policy, strategy: "weighted" }, { ...policy, systemLogin: 1 },
    ...[-1, 1.2, 100, "5"].map(threshold => ({ ...policy, threshold }))]) {
    await assert.rejects(call("auto-switch", { enabled: true, policy: bad }), /invalid_switch_policy/);
  }
  assert.deepEqual((await call("auto-status")).auto.policy, policy);
  assert.deepEqual(autoStatus("claude-code").policy, { strategy: "quota", threshold: 0 });
  quotas.current = [80, 10];
  quotas.empty = [95, 10]; // Reaching the threshold disqualifies a replacement too.
  quotas.high = [40, 25];
  assert.equal(await check(), "switched");
  assert.equal(JSON.parse(readFileSync(target, "utf8")).tokens.account_id, "high");
  quotas.high = [5, 90];
  assert.equal(await check(), "switched");
  assert.equal(JSON.parse(readFileSync(target, "utf8")).tokens.account_id, "best");
  writeFileSync(target, auth("current"));
  const earliest = { strategy: "earliest-reset", threshold: 10 };
  await checkAutoSwitch("codex", async (...args) => {
    if (args[1].headers["ChatGPT-Account-Id"] === "best") configureAutoSwitch("codex", true, earliest);
    return usage(...args);
  });
  assert.equal(readFileSync(target, "utf8"), auth("current"));
  const now = Math.floor(Date.now() / 1000);
  const periods = { high: [20, 1], best: [90, 5], empty: [100, undefined], current: [10, 2] };
  const checkPeriods = () => checkAutoSwitch("codex", async (_, options) => {
    const id = options.headers["ChatGPT-Account-Id"];
    if (!periods[id]) return new Response(null, { status: 401 });
    const [remaining, days] = periods[id];
    const week = { used_percent: 100 - remaining, limit_window_seconds: 604800, reset_at: days && now + days * 86400 };
    const short = { used_percent: 0, limit_window_seconds: 18000, reset_at: now + 60 };
    return Response.json({ rate_limit: id === "high" ? { primary_window: week } : { primary_window: short, secondary_window: week } });
  });
  for (const [days, expected] of [[1, "high"], [5, "best"], [-1, "best"]]) {
    periods.high[1] = days;
    assert.equal(await checkPeriods(), "switched");
    assert.equal(JSON.parse(readFileSync(target, "utf8")).tokens.account_id, expected);
    writeFileSync(target, auth("current"));
  }
  periods.high[1] = periods.best[1] = undefined;
  assert.equal(await checkPeriods(), "switched");
  assert.equal(JSON.parse(readFileSync(target, "utf8")).tokens.account_id, "empty");
  await call("auto-switch", { enabled: true, policy: { ...earliest, systemLogin: true } });
  assert.equal(autoStatus("codex").policy.systemLogin, true);
  await call("auto-switch", { enabled: false });
  await call("auto-switch", { enabled: true });
  assert.deepEqual(autoStatus("codex").policy, earliest);
});
