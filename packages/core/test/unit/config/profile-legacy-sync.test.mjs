import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

test("saving profiles synchronizes legacy profile enabled flags", async () => {
  const testRoot = path.join(
    process.env.MIWU_INTERNAL_HOME_DIR,
    `profile-legacy-sync-${process.pid}`
  );
  process.env.MIWU_INTERNAL_HOME_DIR = path.join(testRoot, "home");
  process.env.MIWU_INTERNAL_APP_DATA_DIR = path.join(testRoot, "app-data");
  process.env.MIWU_INTERNAL_USER_DATA_DIR = path.join(testRoot, "user-data");

  const { createDefaultAppConfig } = await import("@miwu/core/config/default-config.ts");
  const { loadPersistedAppConfig, replacePersistedAppConfig } = await import("@miwu/core/config/config-repository.ts");
  const { loadAppConfig, saveAppConfig } = await import("@miwu/core/config/config.ts");

  const config = createDefaultAppConfig();
  // Only an explicitly global Codex profile should set the legacy flag.
  config.profile.profiles = config.profile.profiles.filter((profile) => profile.agent !== "claude-code")
    .map(profile => ({ ...profile, scope: "global" }));

  const savedWithoutClaude = await saveAppConfig(config);
  assert.equal(savedWithoutClaude.profile.enabled, true);
  assert.equal(savedWithoutClaude.profile.claudeCode.enabled, false);
  assert.equal(savedWithoutClaude.profile.codex.enabled, true);

  const rawWithoutClaude = await loadPersistedAppConfig();
  assert.equal(rawWithoutClaude.profile.claudeCode.enabled, false);
  assert.equal(rawWithoutClaude.profile.codex.enabled, true);

  const topLevelDisabledConfig = createDefaultAppConfig();
  topLevelDisabledConfig.configRevision = savedWithoutClaude.configRevision;
  topLevelDisabledConfig.profile.enabled = false;
  const savedTopLevelDisabled = await saveAppConfig(topLevelDisabledConfig);
  assert.equal(savedTopLevelDisabled.profile.enabled, false);
  assert.equal(savedTopLevelDisabled.profile.claudeCode.enabled, false);
  assert.equal(savedTopLevelDisabled.profile.codex.enabled, false);
  assert.equal(savedTopLevelDisabled.profile.profiles.some((profile) => profile.enabled), true);

  const rawTopLevelDisabled = await loadPersistedAppConfig();
  assert.equal(rawTopLevelDisabled.profile.enabled, false);
  assert.equal(rawTopLevelDisabled.profile.claudeCode.enabled, false);
  assert.equal(rawTopLevelDisabled.profile.codex.enabled, false);

  savedWithoutClaude.profile.profiles = [];
  savedWithoutClaude.configRevision = savedTopLevelDisabled.configRevision;
  const savedWithoutProfiles = await saveAppConfig(savedWithoutClaude);
  assert.equal(savedWithoutProfiles.profile.enabled, false);
  assert.equal(savedWithoutProfiles.profile.claudeCode.enabled, false);
  assert.equal(savedWithoutProfiles.profile.codex.enabled, false);

  const rawWithoutProfiles = await loadPersistedAppConfig();
  assert.equal(rawWithoutProfiles.profile.enabled, false);
  assert.equal(rawWithoutProfiles.profile.claudeCode.enabled, false);
  assert.equal(rawWithoutProfiles.profile.codex.enabled, false);

  const staleLegacyConfig = createDefaultAppConfig();
  staleLegacyConfig.profile.enabled = true;
  staleLegacyConfig.profile.claudeCode.enabled = true;
  staleLegacyConfig.profile.codex.enabled = true;
  staleLegacyConfig.profile.profiles = [];
  await replacePersistedAppConfig(staleLegacyConfig);

  const loadedStaleLegacyConfig = await loadAppConfig();
  assert.equal(loadedStaleLegacyConfig.profile.enabled, false);
  assert.equal(loadedStaleLegacyConfig.profile.claudeCode.enabled, false);
  assert.equal(loadedStaleLegacyConfig.profile.codex.enabled, false);
  assert.deepEqual(loadedStaleLegacyConfig.profile.profiles, []);

  const legacyBooleanConfig = createDefaultAppConfig();
  legacyBooleanConfig.profile.profiles.find(profile => profile.agent === "codex").scope = "global";
  legacyBooleanConfig.profile.codex.showAllSessions = true;
  legacyBooleanConfig.profile.profiles = legacyBooleanConfig.profile.profiles.map((profile) => {
    const profileWithoutOptionalBooleans = { ...profile };
    delete profileWithoutOptionalBooleans.showAllSessions;
    return profileWithoutOptionalBooleans;
  });
  await replacePersistedAppConfig(legacyBooleanConfig);

  const loadedLegacyBooleanConfig = await loadAppConfig();
  assert.equal(loadedLegacyBooleanConfig.profile.codex.showAllSessions, true);

  // Before the profiles array, omitting enabled meant that a configured client was active.
  await replacePersistedAppConfig({ profile: {
    enabled: true, claudeCode: { model: "legacy/model" }, codex: { enabled: false }
  } });
  const legacy = await loadAppConfig();
  assert.deepEqual(legacy.profile.profiles.map(({ agent, enabled, scope }) => [agent, enabled, scope]), [
    ["claude-code", true, "global"], ["codex", false, "global"]
  ]);
});
