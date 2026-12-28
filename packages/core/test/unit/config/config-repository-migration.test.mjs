import assert from "node:assert/strict";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("unreadable legacy SQLite sources are preserved for a future migration retry", async () => {
  const testRoot = path.join(
    process.env.MIWU_INTERNAL_HOME_DIR,
    `config-repository-migration-${process.pid}`
  );
  process.env.MIWU_INTERNAL_HOME_DIR = path.join(testRoot, "home");
  process.env.MIWU_INTERNAL_APP_DATA_DIR = path.join(testRoot, "app-data");
  process.env.MIWU_INTERNAL_USER_DATA_DIR = path.join(testRoot, "user-data");

  const {
    APP_CONFIG_DB_FILE,
    LEGACY_API_KEYS_DB_FILE
  } = await import("@miwu/core/config/constants.ts");
  mkdirSync(path.dirname(LEGACY_API_KEYS_DB_FILE), { recursive: true });
  writeFileSync(LEGACY_API_KEYS_DB_FILE, "not a SQLite database");

  const {
    loadPersistedApiKeys
  } = await import("@miwu/core/config/config-repository.ts");
  await assert.rejects(loadPersistedApiKeys(), /Failed to read legacy API key database.*file is not a database/i);
  assert.equal(existsSync(LEGACY_API_KEYS_DB_FILE), true);

  const {
    createSqliteDatabase
  } = await import("@miwu/core/storage/sqlite-native.ts");
  const database = createSqliteDatabase(APP_CONFIG_DB_FILE, {
    readOnly: true
  });
  try {
    const migration = database.prepare(`
      SELECT id
      FROM config_schema_migrations
      WHERE id = 'unified-config-store-v1'
    `).get();
    const backup = database.prepare(`
      SELECT source_path
      FROM legacy_storage_backups
      WHERE source_path = ?
    `).get(path.resolve(LEGACY_API_KEYS_DB_FILE));
    assert.equal(migration, undefined);
    assert.equal(backup, undefined);
  } finally {
    database.close();
  }

  const repaired = createSqliteDatabase(`${LEGACY_API_KEYS_DB_FILE}.repaired`);
  try {
    repaired.exec(`
      CREATE TABLE api_keys (id, name, encrypted_key, encryption, created_at, expires_at, limits_json);
      INSERT INTO api_keys VALUES ('saved', '', 'test-key', 'plain', '2025-01-01', '', '');
    `);
  } finally {
    repaired.close();
  }
  renameSync(`${LEGACY_API_KEYS_DB_FILE}.repaired`, LEGACY_API_KEYS_DB_FILE);
  assert.deepEqual((await loadPersistedApiKeys()).map(({ id }) => id), ["saved"]);
  assert.equal(existsSync(LEGACY_API_KEYS_DB_FILE), false);
});
