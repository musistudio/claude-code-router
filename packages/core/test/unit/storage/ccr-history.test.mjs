import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createSqliteDatabase } from "@miwu/core/storage/sqlite-native.ts";
import { importCcrHistory } from "@miwu/core/storage/ccr-history.ts";

test("previously imported CCR settings get history once, including committed WAL data", async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-ccr-history-"));
  const from = path.join(root, ".claude-code-router"), to = path.join(root, ".miwu");
  const old = process.platform === "win32" ? from : path.join(from, "app-data");
  const data = path.join(to, "app-data");
  for (const dir of [old, data, path.join(from, "profiles"), path.join(to, "profiles")]) mkdirSync(dir, { recursive: true });
  const open = file => {
    const db = createSqliteDatabase(file);
    t.after(() => db.close());
    return db;
  };
  const config = open(path.join(to, "config.sqlite"));
  config.exec(`CREATE TABLE config_schema_migrations(id TEXT PRIMARY KEY, applied_at TEXT);
    CREATE TABLE app_config(key TEXT PRIMARY KEY,value_json TEXT,updated_at TEXT);
    INSERT INTO config_schema_migrations VALUES('ccr-config-v1','');`);
  const auth = path.join(from, "gateway-auth", "a.json");
  mkdirSync(path.dirname(auth));
  writeFileSync(auth, "{}");
  config.prepare("INSERT INTO app_config VALUES('default',?,'')").run(JSON.stringify({ MIWU_CODEX_GATEWAY_AUTH_FILE: auth }));
  const usage = open(path.join(old, "usage.sqlite"));
  usage.exec("PRAGMA journal_mode=WAL; CREATE TABLE usage_events(id INTEGER PRIMARY KEY); INSERT INTO usage_events VALUES(12)");
  const dest = open(path.join(data, "usage.sqlite"));
  dest.exec("CREATE TABLE usage_events(id INTEGER PRIMARY KEY)");
  const logs = open(path.join(old, "request-logs.sqlite"));
  logs.exec("PRAGMA journal_mode=WAL; CREATE TABLE request_logs(id INTEGER PRIMARY KEY); INSERT INTO request_logs VALUES(24)");
  const profile = open(path.join(from, "profiles", "state_5.sqlite"));
  profile.exec("CREATE TABLE threads(rollout_path TEXT)");
  profile.prepare("INSERT INTO threads VALUES(?)").run(path.join(from, "profiles", "session"));
  writeFileSync(path.join(from, "profiles", "session"), "old");
  writeFileSync(path.join(to, "profiles", "session"), "new");
  const plugin = path.join(old, "Partitions", "ccr-plugin-app-example");
  mkdirSync(path.join(plugin, "IndexedDB"), { recursive: true });
  writeFileSync(path.join(plugin, "IndexedDB", "test"), "document");
  writeFileSync(path.join(plugin, "Cookies"), "private");
  const skill = path.join(from, "profiles", "agent", "skills");
  mkdirSync(skill, { recursive: true });
  writeFileSync(path.join(skill, "example"), "skill");
  if (process.platform !== "win32") {
    symlinkSync("example", path.join(skill, "alias"));
    symlinkSync(auth, path.join(skill, "external"));
  }
  const run = () => importCcrHistory(config, from, to, data);
  await run();
  const migratedPlugin = path.join(data, "Partitions", "miwu-plugin-app-example");
  assert.equal(readFileSync(path.join(migratedPlugin, "IndexedDB", "test"), "utf8"), "document");
  assert.equal(existsSync(path.join(migratedPlugin, "Cookies")), false);
  if (process.platform !== "win32") {
    const skills = path.join(to, "profiles", "agent", "skills");
    assert.equal(readFileSync(path.join(skills, "alias"), "utf8"), "skill");
    assert.equal(existsSync(path.join(skills, "external")), false);
  }
  assert.equal(dest.prepare("SELECT id FROM usage_events").get().id, 12);
  assert.equal(open(path.join(data, "request-logs.sqlite")).prepare("SELECT id FROM request_logs").get().id, 24);
  assert.equal(open(path.join(to, "profiles", "state_5.sqlite")).prepare("SELECT rollout_path FROM threads").get().rollout_path, path.join(to, "profiles", "session"));
  assert.equal(readFileSync(path.join(to, "profiles", "session"), "utf8"), "new");
  const migrated = JSON.parse(config.prepare("SELECT value_json FROM app_config").get().value_json);
  assert.equal(migrated.MIWU_CODEX_GATEWAY_AUTH_FILE, path.join(to, "gateway-auth", "a.json"));
  assert.ok(existsSync(migrated.MIWU_CODEX_GATEWAY_AUTH_FILE));
  config.exec("DELETE FROM config_schema_migrations WHERE id='ccr-history-v1'");
  dest.exec("INSERT INTO usage_events VALUES(13)");
  await run();
  assert.equal(dest.prepare("SELECT count(*) n FROM usage_events").get().n, 2);
  dest.exec("DELETE FROM usage_events");
  await run();
  assert.equal(dest.prepare("SELECT count(*) n FROM usage_events").get().n, 0);
  assert.equal(usage.prepare("SELECT count(*) n FROM usage_events").get().n, 1);
  t.after(() => rmSync(root, { force: true, recursive: true }));
});
