import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import {
  droidWrapperFilename,
  isDroidManagedSettingsContent,
  resolveDroidSettingsFile,
  restoreDroidOwnedSettings,
  writeDroidProfileConfig
} from "@ccr/core/agents/droid/profile-config.ts";

function testConfig() {
  const config = createDefaultAppConfig();
  config.gateway.host = "0.0.0.0";
  config.gateway.port = 3459;
  config.Providers = [
    {
      api_key: "sk-test",
      baseUrl: "https://api.example.test/v1",
      models: ["alpha", "beta", "gamma"],
      name: "Example",
      type: "openai_chat_completions"
    }
  ];
  config.preferredProvider = "Example";
  return config;
}

function testProfile(overrides = {}) {
  return {
    agent: "droid",
    enabled: true,
    env: {},
    id: "droid-main",
    model: "Example/alpha",
    name: "Droid Main",
    scope: "ccr",
    surface: "cli",
    ...overrides
  };
}

test("Droid profile config writes CCR-owned settings for all allowed models", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-profile-"));
  try {
    const config = testConfig();
    const profile = testProfile();
    const result = writeDroidProfileConfig(root, config, profile, "ccr-profile-token", "Example/alpha");
    const payload = JSON.parse(readFileSync(result.file, "utf8"));

    assert.equal(result.changed, true);
    assert.equal(result.model, "Example/alpha");
    assert.match(result.modelId, /^custom:ccr-droid-main-/);
    assert.equal(result.file, path.join(root, "profiles", "droid-main", "droid", "settings.json"));
    assert.equal(payload.model, result.modelId);
    assert.deepEqual(
      payload.customModels.map((entry) => entry.model),
      ["Example/alpha", "Example/beta", "Example/gamma"]
    );
    const ids = payload.customModels.map((entry) => entry.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const entry of payload.customModels) {
      assert.match(entry.id, /^custom:ccr-droid-main-/);
      assert.equal(entry.displayName, entry.model);
      assert.equal(entry.baseUrl, "http://127.0.0.1:3459");
      assert.equal(entry.provider, "anthropic");
      assert.equal(entry.authMode, "bearer");
      assert.equal(entry.apiKey, "ccr-profile-token");
    }
    assert.equal(payload.customModels.find((entry) => entry.model === "Example/alpha")?.id, result.modelId);

    if (process.platform !== "win32") {
      assert.equal(statSync(result.file).mode & 0o777, 0o600);
      assert.equal(statSync(path.dirname(result.file)).mode & 0o777, 0o700);
    }

    const unchanged = writeDroidProfileConfig(root, config, profile, "ccr-profile-token", "Example/alpha");
    assert.equal(unchanged.changed, false);
    const rotated = writeDroidProfileConfig(root, config, profile, "ccr-profile-token-2", "Example/alpha");
    assert.equal(rotated.changed, true);
    assert.equal(JSON.parse(readFileSync(result.file, "utf8")).customModels[0].apiKey, "ccr-profile-token-2");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("Droid profile config trims models by the allowed model list and writes model limits", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-profile-allowlist-"));
  try {
    const config = testConfig();
    config.Providers[0].modelMetadata = {
      alpha: { contextWindow: 200_000, maxOutputTokens: 16_384 }
    };
    const profile = testProfile({ availableModels: ["Example/beta"] });
    const result = writeDroidProfileConfig(root, config, profile, "ccr-profile-token", "Example/alpha");
    const payload = JSON.parse(readFileSync(result.file, "utf8"));
    const alpha = payload.customModels.find((entry) => entry.model === "Example/alpha");
    const beta = payload.customModels.find((entry) => entry.model === "Example/beta");

    assert.deepEqual(payload.customModels.map((entry) => entry.model), ["Example/alpha", "Example/beta"]);
    assert.equal(alpha.maxContextLimit, 200_000);
    assert.equal(alpha.maxOutputTokens, 16_384);
    assert.equal("maxContextLimit" in beta, false);
    assert.equal("maxOutputTokens" in beta, false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("Droid global settings merge with user data and restore only CCR-owned entries", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-global-"));
  try {
    const config = testConfig();
    const file = path.join(root, ".factory", "settings.json");
    mkdirSync(path.dirname(file), { recursive: true });
    const original = `${JSON.stringify({
      logoAnimation: "off",
      model: "user-model",
      remoteAccessEnabled: true,
      trustedFolders: {
        "/Users/test": { trustedAt: "2026-01-01T00:00:00.000Z" }
      },
      customModels: [
        {
          id: "custom:user-model",
          model: "user-model",
          displayName: "User model",
          baseUrl: "https://user.example",
          provider: "anthropic",
          authMode: "bearer",
          apiKey: "user-key"
        }
      ]
    }, null, 2)}\n`;
    writeFileSync(file, original);
    if (process.platform !== "win32") {
      chmodSync(file, 0o644);
    }
    const profile = testProfile({
      configFile: file,
      id: "droid-global",
      name: "Droid Global",
      scope: "global"
    });

    const result = writeDroidProfileConfig(root, config, profile, "ccr-profile-token", "Example/alpha");
    const merged = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(result.changed, true);
    assert.equal(merged.logoAnimation, "off");
    assert.equal(merged.remoteAccessEnabled, true);
    assert.deepEqual(merged.trustedFolders, { "/Users/test": { trustedAt: "2026-01-01T00:00:00.000Z" } });
    assert.equal(merged.customModels[0].id, "custom:user-model");
    assert.equal(merged.customModels.filter((entry) => entry.id.startsWith("custom:ccr-")).length, 3);
    assert.equal(merged.model, result.modelId);
    assert.equal(readFileSync(`${file}.ccr-original`, "utf8"), original);
    assert.ok(result.backupFile && existsSync(result.backupFile));
    assert.equal(isDroidManagedSettingsContent(original), false);
    assert.equal(isDroidManagedSettingsContent(readFileSync(file, "utf8")), true);
    if (process.platform !== "win32") {
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.equal(statSync(`${file}.ccr-original`).mode & 0o777, 0o600);
      assert.equal(statSync(result.backupFile).mode & 0o777, 0o600);
    }

    merged.logoAnimation = "on";
    merged.trustedFolders["/Users/test/project"] = { trustedAt: "2026-01-02T00:00:00.000Z" };
    merged.customModels.splice(1, 0, { id: "custom:user-model-2", model: "user-model-2" });
    writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`);

    const second = writeDroidProfileConfig(root, config, profile, "ccr-profile-token-2", "Example/alpha");
    const updated = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(second.changed, true);
    assert.ok(second.backupFile && existsSync(second.backupFile));
    assert.equal(updated.customModels.filter((entry) => entry.id.startsWith("custom:ccr-")).length, 3);
    assert.equal(updated.customModels.filter((entry) => entry.id.startsWith("custom:ccr-")).every((entry) => entry.apiKey === "ccr-profile-token-2"), true);
    assert.equal(updated.customModels.some((entry) => entry.id === "custom:user-model"), true);
    assert.equal(updated.customModels.some((entry) => entry.id === "custom:user-model-2"), true);
    assert.equal(updated.trustedFolders["/Users/test/project"].trustedAt, "2026-01-02T00:00:00.000Z");
    assert.equal(updated.logoAnimation, "on");
    assert.equal(readFileSync(`${file}.ccr-original`, "utf8"), original);

    const restored = JSON.parse(restoreDroidOwnedSettings(readFileSync(file, "utf8"), original));
    assert.equal(restored.model, "user-model");
    assert.equal(restored.logoAnimation, "on");
    assert.equal(restored.trustedFolders["/Users/test/project"].trustedAt, "2026-01-02T00:00:00.000Z");
    assert.equal(restored.customModels.some((entry) => entry.id.startsWith("custom:ccr-")), false);
    assert.deepEqual(restored.customModels.map((entry) => entry.id), ["custom:user-model", "custom:user-model-2"]);

    const restoredFromEmpty = restoreDroidOwnedSettings(
      `${JSON.stringify({ customModels: [{ id: "custom:ccr-droid-x", model: "Example/alpha" }], model: "custom:ccr-droid-x" })}\n`,
      "{}\n"
    );
    assert.deepEqual(JSON.parse(restoredFromEmpty), {});
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("Droid global settings refuse to overwrite invalid JSON", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-invalid-"));
  try {
    const file = path.join(root, "settings.json");
    const invalid = "{\n  \"customModels\": [\n";
    writeFileSync(file, invalid);
    const profile = testProfile({ configFile: file, scope: "global" });
    assert.throws(
      () => writeDroidProfileConfig(root, testConfig(), profile, "ccr-profile-token", "Example/alpha"),
      /not valid JSON/
    );
    assert.equal(readFileSync(file, "utf8"), invalid);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("Droid settings and wrapper paths follow profile scope", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-paths-"));
  const previousHome = process.env.HOME;
  try {
    process.env.HOME = root;
    assert.equal(
      resolveDroidSettingsFile(root, testProfile({ id: "My Profile", scope: "ccr" })),
      path.join(root, "profiles", "my-profile", "droid", "settings.json")
    );
    assert.equal(
      resolveDroidSettingsFile(root, testProfile({ configFile: undefined, scope: "global" })),
      path.join(root, ".factory", "settings.json")
    );
    assert.equal(
      droidWrapperFilename(testProfile({ id: "My Profile" })),
      process.platform === "win32" ? "ccr-droid-wrapper-my-profile.cmd" : "ccr-droid-wrapper-my-profile"
    );
  } finally {
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    rmSync(root, { force: true, recursive: true });
  }
});
