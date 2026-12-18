import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

test("disabling stream error detection survives saving and reloading the router config", async () => {
  const root = path.join(process.env.CCR_INTERNAL_HOME_DIR, `config-stream-fallback-${process.pid}`);
  process.env.CCR_INTERNAL_HOME_DIR = path.join(root, "home");
  process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(root, "data");
  process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(root, "user");
  const { loadAppConfig, saveAppConfig } = await import("@ccr/core/config/config.ts");

  const config = await loadAppConfig();
  config.Router.fallback.detectStreamErrors = false;

  const saved = await saveAppConfig(config);
  assert.equal(saved.Router.fallback.detectStreamErrors, false);
});
