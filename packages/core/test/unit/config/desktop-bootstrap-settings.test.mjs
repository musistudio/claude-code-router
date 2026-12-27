import assert from "node:assert/strict";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import test from "node:test";

test("Desktop bootstrap options round-trip through application settings", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-bootstrap-settings-"));
  process.env.CCR_INTERNAL_HOME_DIR = path.join(root, "home");
  process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(root, "data");
  process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(root, "user");
  const { loadAppConfig, saveAppConfig } = await import("@ccr/core/config/config.ts");
  const config = await loadAppConfig();
  assert.equal(config.desktopBootstrap, undefined);
  const settings = { allowExtensions: true, requireSignedExtensions: false, defaultEffort: "medium", showEstimatedCost: false, policy: { allowedEgressHosts: ["*"] } };
  await saveAppConfig({ ...config, desktopBootstrap: settings });
  const saved = await loadAppConfig();
  assert.deepEqual(saved.desktopBootstrap, settings);
  await assert.rejects(saveAppConfig({ ...saved, desktopBootstrap: { policy: { inferenceGatewayApiKey: "invalid" } } }), /not an editable/);
  assert.deepEqual((await loadAppConfig()).desktopBootstrap, settings);
});
