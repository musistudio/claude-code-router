import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

test("observability request log retention config parses, clamps, and round-trips", async () => {
  const root = path.join(process.env.CCR_INTERNAL_HOME_DIR, `observability-retention-${process.pid}`);
  process.env.CCR_INTERNAL_HOME_DIR = path.join(root, "home");
  process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(root, "data");
  process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(root, "user");
  const {
    loadAppConfig,
    observabilityConfigFromRawForTest,
    saveAppConfig
  } = await import("@ccr/core/config/config.ts");

  assert.equal(
    observabilityConfigFromRawForTest({ requestLogRetentionDays: undefined })?.requestLogRetentionDays,
    undefined
  );
  assert.equal(observabilityConfigFromRawForTest({ requestLogRetentionDays: Number.NaN }), undefined);
  assert.equal(observabilityConfigFromRawForTest({ requestLogRetentionDays: Number.POSITIVE_INFINITY }), undefined);
  assert.equal(observabilityConfigFromRawForTest({ requestLogRetentionDays: "7" }), undefined);
  assert.equal(observabilityConfigFromRawForTest({ requestLogRetentionDays: -5 })?.requestLogRetentionDays, 0);
  assert.equal(observabilityConfigFromRawForTest({ requestLogRetentionDays: 12.9 })?.requestLogRetentionDays, 12);
  assert.equal(observabilityConfigFromRawForTest({ requestLogRetentionDays: 3651 })?.requestLogRetentionDays, 3650);
  assert.equal(observabilityConfigFromRawForTest({ requestLogRetentionDays: 30 })?.requestLogRetentionDays, 30);

  const config = await loadAppConfig();
  assert.equal(config.observability.requestLogRetentionDays, 0);
  const saved = await saveAppConfig({
    ...config,
    observability: { ...config.observability, requestLogRetentionDays: 30 }
  });
  assert.equal(saved.observability.requestLogRetentionDays, 30);
  assert.equal((await loadAppConfig()).observability.requestLogRetentionDays, 30);
});
