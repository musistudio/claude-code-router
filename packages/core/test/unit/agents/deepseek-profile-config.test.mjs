import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writeDeepSeekGatewayConfig } from "@ccr/core/agents/deepseek/profile-config.ts";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";

test("DeepSeek Harness profile config writes a native dsh patch overlay", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-deepseek-profile-"));
  try {
    const config = createDefaultAppConfig();
    config.gateway.host = "0.0.0.0";
    config.gateway.port = 3459;
    config.Providers = [
      {
        api_key: "sk-test",
        baseUrl: "https://api.example.test/v1",
        modelMetadata: {
          "alpha": {
            contextWindow: 200000,
            maxOutputTokens: 12000
          }
        },
        models: ["alpha", "beta"],
        name: "Example",
        type: "openai_chat_completions"
      }
    ];
    const profile = {
      agent: "deepseek",
      availableModels: ["Example/alpha", "Example/beta"],
      enabled: true,
      env: {},
      id: "deepseek-main",
      model: "Example/alpha",
      name: "DeepSeek Main",
      scope: "ccr",
      surface: "cli"
    };
    const profileHome = path.join(root, "profiles", "deepseek-main", "deepseek");

    const result = writeDeepSeekGatewayConfig(root, config, profile, "Example/alpha");
    assert.equal(result.changed, true);
    assert.equal(result.model, "Example/alpha");
    assert.equal(result.providerId, "claude-code-router");
    assert.equal(result.profileHome, profileHome);
    assert.equal(result.file, path.join(profileHome, "ccr-deepseek.patch.yml"));
    assert.equal(result.configFile, result.file);

    const content = readFileSync(result.file, "utf8");
    assert.match(content, /- id: agent-default-model/);
    assert.match(content, /provider: "claude-code-router"/);
    assert.match(content, /model: "Example\/alpha"/);
    assert.match(content, /- id: llm-pi-ai/);
    assert.match(content, /api: "openai-completions"/);
    assert.match(content, /apiKeyEnv: "CCR_DEEPSEEK_API_KEY"/);
    assert.match(content, /baseURL: "http:\/\/127\.0\.0\.1:3459\/v1"/);
    assert.match(content, /"x-ccr-client": "deepseek"/);
    assert.match(content, /"x-ccr-profile": "deepseek-main"/);
    assert.match(content, /- id: "Example\/alpha"[\s\S]*?contextWindow: 200000[\s\S]*?maxTokens: 12000/);
    assert.match(content, /- id: "Example\/beta"/);
    assert.equal(content.includes("sk-test"), false);

    const unrelatedFile = path.join(profileHome, "profiles", "web", "cordis.patch.yml");
    const credentialsFile = path.join(profileHome, ".credentials.yaml");
    mkdirSync(path.dirname(unrelatedFile), { recursive: true });
    writeFileSync(unrelatedFile, "- id: custom\n  config: { value: keep }\n");
    writeFileSync(credentialsFile, "version: 1\nrefs:\n  USER_SECRET: keep-me\n");
    const second = writeDeepSeekGatewayConfig(root, config, profile, "Example/alpha");
    assert.equal(second.changed, false);
    assert.match(readFileSync(unrelatedFile, "utf8"), /keep/);
    assert.match(readFileSync(credentialsFile, "utf8"), /keep-me/);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("DeepSeek Harness agent aliases normalize to a CCR-only CLI profile", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ccr-deepseek-config-"));
  const previous = {
    CCR_INTERNAL_APP_DATA_DIR: process.env.CCR_INTERNAL_APP_DATA_DIR,
    CCR_INTERNAL_HOME_DIR: process.env.CCR_INTERNAL_HOME_DIR,
    CCR_INTERNAL_USER_DATA_DIR: process.env.CCR_INTERNAL_USER_DATA_DIR
  };
  process.env.CCR_INTERNAL_HOME_DIR = path.join(dir, "home");
  process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(dir, "app-data");
  process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(dir, "user-data");
  try {
    const { loadAppConfig } = await import("@ccr/core/config/config.ts");
    const { replacePersistedAppConfig } = await import("@ccr/core/config/config-repository.ts");
    const config = createDefaultAppConfig();
    config.profile.profiles = [{
      agent: "dsh",
      enabled: true,
      env: { USER_VALUE: "kept" },
      id: "dsh-work",
      model: "Provider/model",
      name: "DeepSeek Work",
      scope: "global",
      surface: "app"
    }];
    await replacePersistedAppConfig(config);
    const loaded = await loadAppConfig();
    const profile = loaded.profile.profiles.find((item) => item.id === "dsh-work");
    assert.ok(profile);
    assert.equal(profile.agent, "deepseek");
    assert.equal(profile.name, "DeepSeek Work");
    assert.equal(profile.scope, "ccr");
    assert.equal(profile.surface, "cli");
    assert.deepEqual(profile.env, { USER_VALUE: "kept" });
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { force: true, recursive: true });
  }
});

test("DeepSeek Harness profile home is isolated under the CCR profile directory", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-deepseek-isolated-"));
  try {
    const config = createDefaultAppConfig();
    config.Providers = [{ models: ["model"], name: "Provider" }];
    const profile = {
      agent: "deepseek",
      enabled: true,
      id: "isolated profile",
      model: "Provider/model",
      name: "Isolated",
      scope: "ccr",
      surface: "cli"
    };
    const result = writeDeepSeekGatewayConfig(root, config, profile, "Provider/model");
    assert.equal(result.profileHome, path.join(root, "profiles", "isolated-profile", "deepseek"));
    assert.equal(existsSync(result.file), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
