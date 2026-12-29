import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("config discovery ignores JSON in unrelated app data directories", async () => {
  const testRoot = path.join(
    process.env.MIWU_INTERNAL_HOME_DIR,
    `legacy-json-selected-source-${process.pid}`
  );
  process.env.MIWU_INTERNAL_HOME_DIR = path.join(testRoot, "home");
  process.env.MIWU_INTERNAL_APP_DATA_DIR = path.join(testRoot, "app-data");
  process.env.MIWU_INTERNAL_USER_DATA_DIR = path.join(testRoot, "user-data");

  const otherConfig = path.join(testRoot, "app-data", "other-app", "config.json");
  const { LEGACY_ACTIVE_CONFIG_FILE } = await import("@miwu/core/config/constants.ts");
  mkdirSync(path.dirname(LEGACY_ACTIVE_CONFIG_FILE), { recursive: true });
  mkdirSync(path.dirname(otherConfig), { recursive: true });

  const malformedConfig = "{\n  \"PORT\": 9999,\n";
  writeFileSync(LEGACY_ACTIVE_CONFIG_FILE, malformedConfig, "utf8");
  writeFileSync(otherConfig, JSON.stringify({ PORT: 4567 }), "utf8");

  const { loadAppConfig } = await import("@miwu/core/config/config.ts");
  await assert.rejects(loadAppConfig(), /Invalid configuration JSON/);
  assert.equal(existsSync(LEGACY_ACTIVE_CONFIG_FILE), true);
  assert.equal(readFileSync(LEGACY_ACTIVE_CONFIG_FILE, "utf8"), malformedConfig);
  assert.equal(existsSync(otherConfig), true);
});
