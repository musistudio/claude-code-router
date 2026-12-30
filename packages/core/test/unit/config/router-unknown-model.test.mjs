import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("Router.unknownModel survives config load and invalid values are dropped", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ccr-router-unknown-model-"));
  const previousHome = process.env.CCR_INTERNAL_HOME_DIR;
  const previousData = process.env.CCR_INTERNAL_APP_DATA_DIR;
  const previousUserData = process.env.CCR_INTERNAL_USER_DATA_DIR;
  process.env.CCR_INTERNAL_HOME_DIR = dir;
  process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(dir, "app-data");
  process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(dir, "user-data");
  try {
    const { loadAppConfig, saveAppConfig } = await import("@ccr/core/config/config.ts");
    const { createDefaultAppConfig } = await import("@ccr/core/config/default-config.ts");
    const config = createDefaultAppConfig();
    config.Router.unknownModel = "error";
    const saved = await saveAppConfig(config);
    assert.equal(saved.Router.unknownModel, "error");
    assert.equal((await loadAppConfig()).Router.unknownModel, "error");

    await saveAppConfig({
      ...saved,
      Router: { ...saved.Router, unknownModel: "sometimes" }
    });
    const loaded = await loadAppConfig();
    assert.equal(Object.hasOwn(loaded.Router, "unknownModel"), false);
    assert.equal(loaded.Router.unknownModel, undefined);
  } finally {
    if (previousHome === undefined) delete process.env.CCR_INTERNAL_HOME_DIR; else process.env.CCR_INTERNAL_HOME_DIR = previousHome;
    if (previousData === undefined) delete process.env.CCR_INTERNAL_APP_DATA_DIR; else process.env.CCR_INTERNAL_APP_DATA_DIR = previousData;
    if (previousUserData === undefined) delete process.env.CCR_INTERNAL_USER_DATA_DIR; else process.env.CCR_INTERNAL_USER_DATA_DIR = previousUserData;
    rmSync(dir, { recursive: true, force: true });
  }
});
