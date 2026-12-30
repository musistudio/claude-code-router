import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("first launch imports CCR settings and keys once without modifying CCR", async () => {
  const home = path.join(process.env.MIWU_INTERNAL_HOME_DIR, "ccr");
  process.env.MIWU_INTERNAL_HOME_DIR = home;
  process.env.MIWU_INTERNAL_APP_DATA_DIR = path.join(home, "app-data");
  process.env.MIWU_INTERNAL_USER_DATA_DIR = path.join(home, "user-data");
  const { APP_CONFIG_DB_FILE, CCR_CONFIG_DB_FILE } = await import("@miwu/core/config/constants.ts");
  const { createSqliteDatabase } = await import("@miwu/core/storage/sqlite-native.ts");
  const { ConfigRepository } = await import("@miwu/core/config/config-repository.ts");
  mkdirSync(path.dirname(CCR_CONFIG_DB_FILE), { recursive: true });
  const source = createSqliteDatabase(CCR_CONFIG_DB_FILE);
  source.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE app_config (key TEXT PRIMARY KEY, value_json TEXT, updated_at TEXT);
    CREATE TABLE api_keys (id, name, encrypted_key, encryption, created_at, expires_at, limits_json);
    INSERT INTO api_keys VALUES ('saved', '', 'test-key', 'plain', '2025-01-01', '', '');
    INSERT INTO app_config VALUES ('appearance.v1', '{}', '2025-01-01');
  `);
  const config = { Providers: [{ name: "old", models: ["m"] }], profile: { profiles: [{ env: { CCR_CODEX_GATEWAY_NATIVE: "1" } }] } };
  source.prepare("INSERT INTO app_config VALUES ('default', ?, '2025-01-01')").run(JSON.stringify(config));
  const repo = new ConfigRepository(APP_CONFIG_DB_FILE);
  const imported = await repo.readAppConfig();
  assert.deepEqual(imported.Providers, config.Providers);
  assert.equal(imported.profile.profiles[0].env.MIWU_CODEX_GATEWAY_NATIVE, "1");
  assert.deepEqual(await repo.readSetting("appearance.v1"), {});
  assert.equal((await repo.listApiKeys())[0].id, "saved");
  assert.equal(source.prepare("SELECT value_json FROM app_config WHERE key='default'").get().value_json, JSON.stringify(config));
  source.close();
  await repo.replaceAppConfig({ Providers: [] });
  await repo.replaceApiKeys([]);
  // Simulate a miwu installation predating the import marker.
  const existing = createSqliteDatabase(APP_CONFIG_DB_FILE);
  existing.exec("DELETE FROM config_schema_migrations WHERE id = 'ccr-config-v1'");
  existing.close();
  const reopened = new ConfigRepository(APP_CONFIG_DB_FILE);
  assert.deepEqual(await reopened.readAppConfig(), { Providers: [] });
  assert.deepEqual(await reopened.listApiKeys(), []);
});
