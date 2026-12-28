import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("malformed legacy JSON blocks initialization until repaired without persisting defaults", async () => {
  const testRoot = path.join(
    process.env.MIWU_INTERNAL_HOME_DIR,
    `legacy-json-preservation-${process.pid}`
  );
  process.env.MIWU_INTERNAL_HOME_DIR = path.join(testRoot, "home");
  process.env.MIWU_INTERNAL_APP_DATA_DIR = path.join(testRoot, "app-data");
  process.env.MIWU_INTERNAL_USER_DATA_DIR = path.join(testRoot, "user-data");

  const {
    APP_CONFIG_DB_FILE,
    LEGACY_ACTIVE_CONFIG_FILE
  } = await import("@miwu/core/config/constants.ts");
  mkdirSync(path.dirname(LEGACY_ACTIVE_CONFIG_FILE), { recursive: true });
  const malformedConfig = "{\n  \"PORT\": 9999,\n";
  writeFileSync(LEGACY_ACTIVE_CONFIG_FILE, malformedConfig, "utf8");

  const { loadAppConfig } = await import("@miwu/core/config/config.ts");
  const { loadPersistedAppConfig, loadPersistedApiKeys } = await import("@miwu/core/config/config-repository.ts");
  await assert.rejects(loadAppConfig(), (error) => {
    assert.match(error.message, /Invalid configuration JSON/);
    assert.ok(error.message.includes(LEGACY_ACTIVE_CONFIG_FILE));
    return true;
  });

  assert.equal(await loadPersistedAppConfig(), undefined);
  assert.deepEqual(await loadPersistedApiKeys(), []);
  assert.equal(existsSync(APP_CONFIG_DB_FILE), true);
  assert.equal(existsSync(LEGACY_ACTIVE_CONFIG_FILE), true);
  assert.equal(readFileSync(LEGACY_ACTIVE_CONFIG_FILE, "utf8"), malformedConfig);
  writeFileSync(LEGACY_ACTIVE_CONFIG_FILE, JSON.stringify({ PORT: 4567 }));
  assert.equal((await loadAppConfig()).PORT, 4567);
});
