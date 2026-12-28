import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { home, saveFile } from "@miwu/core/accounts/account-home.ts";
import { checkConnection } from "@miwu/core/accounts/connection.ts";
import { manageSchedulerAccounts } from "@miwu/core/accounts/manager.ts";
import { directSelection, gatewayBusy, reserveLogin, saveSelection } from "@miwu/core/accounts/state.ts";

const isolated = { skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR };

test("a gateway and a native process cannot own the same login, even after a second window closes", isolated, () => {
  const id = randomUUID();
  const one = reserveLogin(id, "native");
  const two = reserveLogin(id, "native");
  try {
    assert.equal(gatewayBusy(id), true);
    assert.throws(() => reserveLogin(id, "gateway"), /account_busy/);
    two.release();
    assert.equal(gatewayBusy(id), true);
    assert.throws(() => reserveLogin(id, "edit"), /account_busy/);
    const exited = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
    assert.equal(exited.status, 0);
    one.attach(exited.pid);
    assert.equal(gatewayBusy(id), false);
    const gateway = reserveLogin(id, "gateway");
    try {
      assert.throws(() => reserveLogin(id, "native"), /account_busy/);
      reserveLogin(id, "gateway").release();
    } finally { gateway.release(); }
    reserveLogin(id, "edit").release();
  } finally { one.release(); two.release(); }
});

test("changes are versioned, typed by client, and guard the selected login against deletion", isolated, async t => {
  const id = randomUUID();
  const dir = home(id, true);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  saveFile(id, "account.json", { label: "fixture", subject: "1".repeat(64), vendor: "codex" });
  const initial = directSelection();
  assert.equal(initial.defaults.codex, undefined);
  const config = async () => ({ Providers: [], plugins: [] });
  assert.throws(() => saveSelection("claude-code", id, initial.revision), /account_missing/);
  const busy = reserveLogin(id, "edit");
  try { assert.throws(() => saveSelection("codex", id, initial.revision), /account_busy/); }
  finally { busy.release(); }
  const selected = saveSelection("codex", id, initial.revision);
  try {
    assert.equal(selected.defaults.codex, id);
    assert.throws(() => saveSelection("codex", null, initial.revision), /selection_changed/);
    await assert.rejects(manageSchedulerAccounts({ action: "logout", id }, config), /reset_first/);
    await assert.rejects(manageSchedulerAccounts({ action: "direct", id, vendor: "codex" }, config), /desktop_required/);
    let argv;
    await manageSchedulerAccounts({ action: "direct", id, vendor: "codex" }, config, {
      command: "miwu-app", launch: async args => { argv = args; }
    });
    assert.deepEqual(argv, ["account", "run", "codex", "--account", id]);
    assert.deepEqual(directSelection(), selected);
  } finally { saveSelection("codex", null, selected.revision); }
  const active = reserveLogin(id, "native");
  try {
    await assert.rejects(manageSchedulerAccounts({ action: "logout", id }, config), /account_busy/);
    await assert.rejects(manageSchedulerAccounts({ action: "login", id, vendor: "codex" }, config), /account_busy/);
  } finally { active.release(); }
});

test("route checks include selected profiles, -C targets and malformed settings without exposing values", t => {
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = path.join(dir, "project");
  const store = path.join(dir, "store");
  mkdirSync(path.join(project, ".codex"), { recursive: true });
  mkdirSync(store);
  const check = args => checkConnection("codex", undefined, args, dir, { CODEX_HOME: store }).conflicts;
  writeFileSync(path.join(project, ".codex", "config.toml"), 'openai_base_url="hidden"');
  writeFileSync(path.join(store, "config.toml"), '[profiles.inactive]\nmodel_provider="hidden"');
  writeFileSync(path.join(store, "test.config.toml"), 'model_provider="hidden"');
  assert.deepEqual(check([]), []);
  assert.deepEqual(check(["--profile=test"]), ["profile · model_provider"]);
  assert.deepEqual(check(["-p", "inactive"]), ["user · model_provider"]);
  assert.deepEqual(check(["-C", "project"]), ["project · openai_base_url"]);
  assert.deepEqual(check(["--config", 'model_providers.openai.base_url="hidden"']), ["args · model_providers.openai"]);
  assert.deepEqual(check(["-c", "model_reasoning_effort=high"]), []);
  assert.deepEqual(check(["-c", "model_provider=hidden"]), ["args · model_provider"]);
  assert.deepEqual(check(["--", "--remote"]), []);
  writeFileSync(path.join(store, "settings.json"), "{");
  const report = checkConnection("claude-code", undefined, [], dir, { CLAUDE_CONFIG_DIR: store, ANTHROPIC_AUTH_TOKEN: "hidden" });
  assert.deepEqual(report.conflicts, ["env · ANTHROPIC_AUTH_TOKEN", "user · unreadable_config"]);
  assert.doesNotMatch(JSON.stringify(report), /hidden/);
});
