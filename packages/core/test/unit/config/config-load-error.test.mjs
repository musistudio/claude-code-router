import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

// #2030: an unreadable store used to be indistinguishable from a fresh install,
// so the UI rendered an empty onboarding wizard over settings still on disk.
test("#2030 an unreadable stored configuration reports the failure instead of looking empty", async () => {
  const root = path.join(process.env.CCR_INTERNAL_HOME_DIR, `config-load-error-${process.pid}`);
  process.env.CCR_INTERNAL_HOME_DIR = path.join(root, "home");
  process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(root, "data");
  process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(root, "user");

  const { loadAppConfig } = await import("@ccr/core/config/config.ts");
  const { APP_CONFIG_DB_FILE } = await import("@ccr/core/config/constants.ts");
  const { createBetterSqliteDatabase } = await import("@ccr/core/storage/sqlite-native.ts");

  const healthy = await loadAppConfig();
  assert.equal(healthy.configLoadError, undefined, "a readable store must not report an error");

  // Corrupt the row directly: going through the repository API would store a
  // JSON string literal, which parses cleanly and is not the failure we mean.
  const database = createBetterSqliteDatabase(APP_CONFIG_DB_FILE);
  try {
    database.prepare("UPDATE app_config SET value_json = ? WHERE key = ?").run("{ not valid json", "default");
  } finally {
    database.close();
  }

  const broken = await loadAppConfig();
  assert.equal(typeof broken.configLoadError, "string");
  assert.ok(broken.configLoadError.length > 0, "the failure reason must reach the caller");
  assert.ok(Array.isArray(broken.Providers), "the shape must stay usable so callers do not crash");
});

test("#2030 the load-error marker is never persisted", async () => {
  const root = path.join(process.env.CCR_INTERNAL_HOME_DIR, `config-load-error-persist-${process.pid}`);
  process.env.CCR_INTERNAL_HOME_DIR = path.join(root, "home");
  process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(root, "data");
  process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(root, "user");

  const { loadAppConfig, saveAppConfig } = await import("@ccr/core/config/config.ts");
  const { loadPersistedAppConfig } = await import("@ccr/core/config/config-repository.ts");

  const config = await loadAppConfig();
  await saveAppConfig({ ...config, configLoadError: "synthetic failure" });

  const persisted = await loadPersistedAppConfig();
  assert.equal(persisted.configLoadError, undefined, "the marker is a runtime signal, not a setting");
  assert.equal((await loadAppConfig()).configLoadError, undefined, "a successful save clears the marker");
});

test("#2030 a corrupt stored configuration can still be overwritten", async () => {
  const root = path.join(process.env.CCR_INTERNAL_HOME_DIR, `config-load-error-recover-${process.pid}`);
  process.env.CCR_INTERNAL_HOME_DIR = path.join(root, "home");
  process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(root, "data");
  process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(root, "user");

  const { loadAppConfig, saveAppConfig } = await import("@ccr/core/config/config.ts");
  const { APP_CONFIG_DB_FILE } = await import("@ccr/core/config/constants.ts");
  const { createBetterSqliteDatabase } = await import("@ccr/core/storage/sqlite-native.ts");

  await loadAppConfig();
  const database = createBetterSqliteDatabase(APP_CONFIG_DB_FILE);
  try {
    database.prepare("UPDATE app_config SET value_json = ? WHERE key = ?").run("{ not valid json", "default");
  } finally {
    database.close();
  }

  const broken = await loadAppConfig();
  assert.equal(typeof broken.configLoadError, "string");

  // A save is the only way out of a corrupt store, so it must not throw.
  const recovered = await saveAppConfig({ ...broken, configLoadError: undefined });
  assert.equal(recovered.configLoadError, undefined);
  assert.equal((await loadAppConfig()).configLoadError, undefined);
});
