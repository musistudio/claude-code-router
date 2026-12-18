import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadAppConfig } from "@ccr/core/config/config.ts";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import { replacePersistedApiKeys, replacePersistedAppConfig } from "@ccr/core/config/config-repository.ts";
import { CONFIGDIR } from "@ccr/core/config/constants.ts";
import { applyProfileConfig, cleanupGeneratedBinBackups, recoverGlobalAgentProfile, resolveGrokSourceHome, resolveKimiSourceHome, restoreInactiveGlobalProfileConfigs, restoreGlobalProfileConfigsOnExit } from "@ccr/core/profiles/service.ts";

test("Grok profile source home follows profile and process environment overrides", () => {
  const previous = {
    GROK_CONFIG_DIR: process.env.GROK_CONFIG_DIR,
    GROK_HOME: process.env.GROK_HOME,
    GROK_STORAGE_DIR: process.env.GROK_STORAGE_DIR
  };
  try {
    process.env.GROK_HOME = "/tmp/process-grok-home";
    process.env.GROK_STORAGE_DIR = "/tmp/process-grok-storage";
    process.env.GROK_CONFIG_DIR = "/tmp/process-grok-config";
    assert.equal(resolveGrokSourceHome({ env: {} }), path.resolve("/tmp/process-grok-home"));
    assert.equal(resolveGrokSourceHome({ env: { GROK_HOME: "/tmp/profile-grok-home" } }), path.resolve("/tmp/profile-grok-home"));
    assert.equal(resolveGrokSourceHome({ env: { GROK_STORAGE_DIR: "/tmp/profile-grok-storage" } }), path.resolve("/tmp/profile-grok-storage"));
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
});

test("Kimi profile source home follows profile and process environment overrides", () => {
  const previous = process.env.KIMI_CODE_HOME;
  try {
    process.env.KIMI_CODE_HOME = "/tmp/process-kimi-home";
    assert.equal(resolveKimiSourceHome({ env: {} }), path.resolve("/tmp/process-kimi-home"));
    assert.equal(resolveKimiSourceHome({ env: { KIMI_CODE_HOME: "/tmp/profile-kimi-home" } }), path.resolve("/tmp/profile-kimi-home"));
    assert.equal(resolveKimiSourceHome({ env: { CCR_KIMI_SOURCE_HOME: "/tmp/profile-kimi-source" } }), path.resolve("/tmp/profile-kimi-source"));
  } finally {
    if (previous === undefined) {
      delete process.env.KIMI_CODE_HOME;
    } else {
      process.env.KIMI_CODE_HOME = previous;
    }
  }
});

test("profile service cleans stale generated bin backups only", () => {
  const configDir = mkdtempSync(path.join(os.tmpdir(), "ccr-generated-bin-cleanup-"));
  try {
    const binDir = path.join(configDir, "bin");
    mkdirSync(binDir, { recursive: true });
    const deletedFiles = [
      "ccr-claude-code-api-key-default.ccr-backup-2026-01-01T00-00-00-000Z",
      "ccr-claude-code-wif-token-default.ccr-backup-2026-01-01T00-00-00-000Z",
      "ccr-claude-code-wrapper-default.ccr-original",
      "ccr-codex-cli-stdio-default.ccr-original-missing",
      "ccr-codex-cli-middleware.js.ccr-backup-2026-01-01T00-00-00-000Z",
      "ccr-pi-wrapper-default.ccr-original",
      "toolhub-mcp.js.ccr-backup-2026-01-01T00-00-00-000Z"
    ];
    const keptFiles = [
      "custom-tool.ccr-backup-2026-01-01T00-00-00-000Z",
      "notes.txt"
    ];
    for (const file of [...deletedFiles, ...keptFiles]) {
      writeFileSync(path.join(binDir, file), "old");
    }

    assert.equal(cleanupGeneratedBinBackups(configDir), deletedFiles.length);
    for (const file of deletedFiles) {
      assert.equal(existsSync(path.join(binDir, file)), false);
    }
    for (const file of keptFiles) {
      assert.equal(existsSync(path.join(binDir, file)), true);
    }
  } finally {
    rmSync(configDir, { force: true, recursive: true });
  }
});

test("profile service preserves user statusLine when the active global Claude takeover marker is unchanged", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-claude-statusline-"));
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  try {
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(root, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(`${settingsFile}.ccr-original`, `${JSON.stringify({
      env: {
        USER_VALUE: "kept"
      },
      theme: "dark"
    }, null, 2)}\n`);
    writeFileSync(settingsFile, `${JSON.stringify({
      apiKeyHelper: "/tmp/ccr-claude-code-api-key-statusline-test",
      currentOnly: "kept",
      env: {
        ANTHROPIC_API_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:3456",
        CLAUDE_AGENT_API_BASE_URL: "http://127.0.0.1:3456",
        USER_VALUE: "kept"
      },
      statusLine: {
        command: "ccstatusline",
        type: "command"
      }
    }, null, 2)}\n`);

    const profile = {
      agent: "claude-code",
      enabled: true,
      env: {
        CCR_CLAUDE_CODE_AUTH_MODE: "wif"
      },
      id: "default-claude-code",
      model: "Provider/model",
      name: "Claude Code",
      scope: "global",
      settingsFile,
      smallFastModel: "",
      surface: "auto"
    };
    mkdirSync(path.dirname(takeoverFile), { recursive: true });
    writeFileSync(takeoverFile, `${JSON.stringify({
      profiles: [{
        agent: "claude-code",
        id: profile.id,
        name: profile.name,
        settingsFile
      }],
      version: 1
    }, null, 2)}\n`);

    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-statusline-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profile.id}`,
      key: "ccr-profile-statusline-test",
      name: "Profile: Claude Code"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [profile];

    const result = await applyProfileFixture(config);
    assert.equal(result.clients.some((client) => client.client === "claude-code" && client.ok), true);
    const current = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.deepEqual(current.statusLine, {
      command: "ccstatusline",
      type: "command"
    });
    assert.equal(current.apiKeyHelper, undefined);
    assert.equal(current.currentOnly, "kept");
    assert.equal(current.theme, undefined);
    assert.equal(current.env.USER_VALUE, "kept");
    assert.equal(current.env.ANTHROPIC_MODEL, "Provider/model");
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    rmSync(root, { force: true, recursive: true });
  }
});

test("profile service does not overwrite invalid global Claude settings JSON", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-claude-invalid-settings-"));
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  try {
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(root, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    const invalidContent = "{\n  \"statusLine\": {\n";
    writeFileSync(settingsFile, invalidContent);

    const profile = {
      agent: "claude-code",
      enabled: true,
      env: {},
      id: "invalid-claude-settings",
      model: "Provider/model",
      name: "Invalid Claude Settings",
      scope: "global",
      settingsFile,
      smallFastModel: "",
      surface: "auto"
    };
    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-invalid-settings-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profile.id}`,
      key: "ccr-profile-invalid-settings-test",
      name: "Profile: Invalid Claude Settings"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [profile];

    const result = await applyProfileFixture(config);
    const status = result.clients.find((client) => client.client === "claude-code");
    assert.equal(status?.ok, false);
    assert.match(status?.message ?? "", /not valid JSON/);
    assert.equal(readFileSync(settingsFile, "utf8"), invalidContent);
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    rmSync(root, { force: true, recursive: true });
  }
});

test("profile service honors the top-level profile disabled flag", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-claude-profile-disabled-"));
  try {
    const settingsFile = path.join(root, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, `${JSON.stringify({
      env: {
        USER_VALUE: "kept"
      },
      permissions: {
        allow: ["Bash(echo:*)"]
      }
    }, null, 2)}\n`);

    const profile = {
      agent: "claude-code",
      enabled: true,
      env: {},
      id: "top-level-disabled-claude-settings",
      model: "Provider/model",
      name: "Top Level Disabled Claude Settings",
      scope: "global",
      settingsFile,
      smallFastModel: "",
      surface: "auto"
    };
    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-disabled-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profile.id}`,
      key: "ccr-profile-disabled-test",
      name: "Profile: Top Level Disabled Claude Settings"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.enabled = false;
    config.profile.profiles = [profile];

    const result = await applyProfileFixture(config);
    const status = result.clients.find((client) => client.client === "claude-code");
    assert.equal(result.enabled, false);
    assert.equal(status?.enabled, false);
    assert.equal(status?.ok, true);
    const current = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(current.apiKeyHelper, undefined);
    assert.deepEqual(current.env, {
      USER_VALUE: "kept"
    });
    assert.deepEqual(current.permissions, {
      allow: ["Bash(echo:*)"]
    });
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(root, { force: true, recursive: true });
  }
});

test("profile service does not rewrite user Claude settings for stale legacy profile flags without profiles", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-stale-legacy-profile-home-"));
  const previousHome = process.env.HOME;
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  try {
    process.env.HOME = home;
    assert.equal(os.homedir(), home);
    const settingsFile = path.join(home, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    const originalSettings = `${JSON.stringify({
      env: {
        USER_VALUE: "original"
      },
      theme: "dark"
    }, null, 2)}\n`;
    const backupSettings = `${JSON.stringify({
      env: {
        USER_VALUE: "backup"
      },
      outputStyle: "backup"
    }, null, 2)}\n`;
    const userSettings = `${JSON.stringify({
      apiKeyHelper: "/home/user/.claude-code-router/bin/ccr-claude-code-api-key-claude-code",
      env: {
        ANTHROPIC_API_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:3456",
        CLAUDE_AGENT_API_BASE_URL: "http://127.0.0.1:3456",
        USER_VALUE: "kept"
      },
      model: "user-model",
      outputStyle: "concise",
      permissions: {
        allow: ["Bash(echo:*)"]
      }
    }, null, 2)}\n`;
    writeFileSync(`${settingsFile}.ccr-original`, originalSettings);
    writeFileSync(`${settingsFile}.ccr-backup-2026-07-28T16-26-39-119Z`, backupSettings);
    writeFileSync(settingsFile, userSettings);
    mkdirSync(path.dirname(takeoverFile), { recursive: true });
    writeFileSync(takeoverFile, `${JSON.stringify({
      profiles: [{
        agent: "claude-code",
        id: "default-claude-code",
        name: "Claude Code",
        settingsFile: "~/.claude/settings.json"
      }],
      version: 1
    }, null, 2)}\n`);
    const backupNames = readdirSync(path.dirname(settingsFile)).filter((name) => name.startsWith("settings.json.ccr-backup-")).sort();

    const staleLegacyConfig = createDefaultAppConfig();
    staleLegacyConfig.profile.enabled = true;
    staleLegacyConfig.profile.claudeCode.enabled = true;
    staleLegacyConfig.profile.claudeCode.settingsFile = "~/.claude/settings.json";
    staleLegacyConfig.profile.codex.enabled = true;
    staleLegacyConfig.profile.profiles = [];
    await replacePersistedAppConfig(staleLegacyConfig);

    const loadedConfig = await loadAppConfig();
    assert.equal(loadedConfig.profile.enabled, false);
    assert.equal(loadedConfig.profile.claudeCode.enabled, false);
    assert.equal(loadedConfig.profile.codex.enabled, false);
    assert.deepEqual(loadedConfig.profile.profiles, []);

    const result = await applyProfileFixture(loadedConfig);
    assert.equal(result.enabled, false);
    assert.equal(readFileSync(settingsFile, "utf8"), userSettings);
    assert.deepEqual(
      readdirSync(path.dirname(settingsFile)).filter((name) => name.startsWith("settings.json.ccr-backup-")).sort(),
      backupNames
    );
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    rmSync(home, { force: true, recursive: true });
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
  }
});

test("profile service does not rewrite Claude settings when only user-managed fields change", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-claude-user-fields-"));
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  try {
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(root, ".claude", "settings.json");
    const profile = {
      agent: "claude-code",
      enabled: true,
      env: {
        CCR_CLAUDE_CODE_AUTH_MODE: "wif"
      },
      id: "user-fields-claude-settings",
      model: "Provider/model",
      name: "User Fields Claude Settings",
      scope: "global",
      settingsFile,
      smallFastModel: "",
      surface: "auto"
    };
    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-user-fields-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profile.id}`,
      key: "ccr-profile-user-fields-test",
      name: "Profile: User Fields Claude Settings"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [profile];

    const initialResult = await applyProfileFixture(config);
    assert.equal(initialResult.clients.some((client) => client.client === "claude-code" && client.ok), true);
    const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    settings.apiKeyHelper = "/usr/local/bin/custom-claude-helper";
    settings.disableAllHooks = true;
    settings.statusLine = {
      command: "ccstatusline",
      type: "command"
    };
    const userEditedContent = JSON.stringify(settings);
    writeFileSync(settingsFile, userEditedContent);

    const secondResult = await applyProfileFixture(config);
    assert.equal(secondResult.clients.some((client) => client.client === "claude-code" && client.ok), true);
    assert.equal(readFileSync(settingsFile, "utf8"), userEditedContent);
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    rmSync(root, { force: true, recursive: true });
  }
});

test("profile service applies and removes profile Claude settings", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-claude-profile-settings-"));
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  const profileId = "custom-claude-settings";
  try {
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(root, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, `${JSON.stringify({
      env: {
        USER_VALUE: "kept"
      },
      permissions: {
        allow: ["Bash(echo:*)"],
        defaultMode: "ask"
      },
      theme: "dark"
    }, null, 2)}\n`);

    const profile = {
      agent: "claude-code",
      claudeSettings: {
        includeCoAuthoredBy: false,
        permissions: {
          defaultMode: "acceptEdits"
        }
      },
      enabled: true,
      env: {
        CCR_CLAUDE_CODE_AUTH_MODE: "wif",
        CLAUDE_CODE_MAX_RETRIES: "3"
      },
      id: profileId,
      model: "Provider/model",
      name: "Custom Claude Settings",
      scope: "global",
      settingsFile,
      smallFastModel: "",
      surface: "auto"
    };
    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-claude-settings-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profile.id}`,
      key: "ccr-profile-claude-settings-test",
      name: "Profile: Custom Claude Settings"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [profile];

    const firstResult = await applyProfileFixture(config);
    assert.equal(firstResult.clients.some((client) => client.client === "claude-code" && client.ok), true);
    const firstSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(firstSettings.includeCoAuthoredBy, false);
    assert.equal(firstSettings.permissions.defaultMode, "acceptEdits");
    assert.deepEqual(firstSettings.permissions.allow, ["Bash(echo:*)"]);
    assert.equal(firstSettings.theme, "dark");
    assert.equal(firstSettings.env.USER_VALUE, "kept");
    assert.equal(firstSettings.env.CLAUDE_CODE_MAX_RETRIES, "3");

    config.profile.profiles = [{
      ...profile,
      claudeSettings: {},
      env: {
        CCR_CLAUDE_CODE_AUTH_MODE: "wif"
      }
    }];
    const secondResult = await applyProfileFixture(config);
    assert.equal(secondResult.clients.some((client) => client.client === "claude-code" && client.ok), true);
    const secondSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(secondSettings.includeCoAuthoredBy, undefined);
    assert.equal(secondSettings.permissions.defaultMode, undefined);
    assert.deepEqual(secondSettings.permissions.allow, ["Bash(echo:*)"]);
    assert.equal(secondSettings.env.CLAUDE_CODE_MAX_RETRIES, undefined);
    assert.equal(secondSettings.env.USER_VALUE, "kept");
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    rmSync(root, { force: true, recursive: true });
  }
});

test("profile service can exclude ZCode from automatic synchronization", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-zcode-auto-sync-"));
  try {
    const configFile = path.join(root, ".zcode", "cli", "config.json");
    const original = `${JSON.stringify({
      model: { main: "builtin:zai/glm-5" },
      provider: { "builtin:zai": { name: "Z.AI" } }
    }, null, 2)}\n`;
    mkdirSync(path.dirname(configFile), { recursive: true });
    writeFileSync(configFile, original);

    const config = createDefaultAppConfig();
    config.profile.profiles = [
      {
        agent: "zcode",
        cliMiddleware: true,
        codexCliPath: "",
        codexHome: "",
        configFile,
        configFormat: "separate_profile_files",
        enabled: true,
        env: {},
        id: "zcode",
        model: "Provider/model",
        name: "ZCode",
        providerId: "claude-code-router",
        providerName: "Claude Code Router",
        scope: "global",
        showAllSessions: false,
        surface: "app"
      }
    ];

    const result = await applyProfileFixture(config, { excludeAgents: ["zcode"] });

    assert.equal(result.enabled, false);
    assert.deepEqual(result.clients, []);
    assert.equal(readFileSync(configFile, "utf8"), original);
    assert.equal(existsSync(path.join(root, ".zcode", "v2", "config.json")), false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("profile service overwrites generated bin files without creating backups", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "generated-bin-test";
  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  const wifTokenExtension = process.platform === "win32" ? ".txt" : "";
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { recursive: true });
  const legacyApiKeyHelperFile = path.join(binDir, `ccr-claude-code-api-key-${profileId}${commandExtension}`);
  const generatedFiles = [
    path.join(binDir, `ccr-claude-code-wif-token-${profileId}${wifTokenExtension}`),
    path.join(binDir, `ccr-claude-code-wrapper-${profileId}${commandExtension}`),
    path.join(binDir, "ccr-codex-cli-middleware.js"),
    path.join(binDir, "toolhub-mcp.js")
  ];
  const staleClaudeCodeGeneratedFiles = [
    path.join(binDir, `ccr-claude-code-wif-token-stale-claude-code${wifTokenExtension}`),
    path.join(binDir, `ccr-claude-code-wrapper-stale-claude-code${commandExtension}`)
  ];
  writeFileSync(legacyApiKeyHelperFile, "old generated content\n");
  writeFileSync(`${legacyApiKeyHelperFile}.ccr-backup-2026-01-01T00-00-00-000Z`, "old backup\n");
  writeFileSync(`${legacyApiKeyHelperFile}.ccr-original`, "old original\n");
  for (const file of generatedFiles) {
    writeFileSync(file, "old generated content\n");
    writeFileSync(`${file}.ccr-backup-2026-01-01T00-00-00-000Z`, "old backup\n");
    writeFileSync(`${file}.ccr-original`, "old original\n");
  }
  for (const file of staleClaudeCodeGeneratedFiles) {
    writeFileSync(file, "stale generated content\n");
  }

  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      modelMetadata: {
        model: {
          contextWindow: 258400
        },
        long: {
          contextWindow: 1_000_000
        }
      },
      models: ["model", "long"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.toolHub = {
    ...config.toolHub,
    enabled: true,
    llm: {
      ...config.toolHub.llm,
      apiKey: "resolver-key",
      baseUrl: "https://example.test/v1",
      model: "model"
    },
    mcpServers: [
      {
        command: "node",
        name: "backend",
        transport: "stdio"
      }
    ]
  };
  config.contextArchive = {
    ...config.contextArchive,
    enabled: true
  };
  config.APIKEY = "ccr-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-profile-test",
      name: "Profile: Generated Bin Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "claude-code",
      enabled: true,
      env: {
        ANTHROPIC_API_KEY: "profile-api-key",
        ANTHROPIC_AUTH_TOKEN: "profile-auth-token",
        CCR_CLAUDE_CODE_AUTH_MODE: "wif",
        CLAUDE_CODE_USE_GATEWAY: "1"
      },
      fableModel: "Provider/fable",
      haikuModel: "Provider/haiku",
      id: profileId,
      model: "Provider/long",
      name: "Generated Bin Test",
      opusModel: "Provider/opus",
      scope: "ccr",
      settingsFile: "~/.claude/settings.json",
      sonnetModel: "Provider/sonnet",
      smallFastModel: "",
      surface: "auto"
    }
  ];
  const claudeProfileDir = path.join(CONFIGDIR, "profiles", profileId, "claude");
  mkdirSync(claudeProfileDir, { recursive: true });
  writeFileSync(path.join(claudeProfileDir, ".claude.json"), `${JSON.stringify({ firstStartTime: "2026-01-01T00:00:00.000Z" }, null, 2)}\n`);

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].ok, true);
  assert.equal(existsSync(legacyApiKeyHelperFile), false);
  for (const file of generatedFiles) {
    assert.notEqual(readFileSync(file, "utf8"), "old generated content\n");
  }
  for (const file of staleClaudeCodeGeneratedFiles) {
    assert.equal(existsSync(file), false);
  }
  const wifTokenFile = path.join(binDir, `ccr-claude-code-wif-token-${profileId}${wifTokenExtension}`);
  assert.equal(readFileSync(wifTokenFile, "utf8"), "ccr-profile-test\n");
  const wrapperContent = readFileSync(path.join(binDir, `ccr-claude-code-wrapper-${profileId}${commandExtension}`), "utf8");
  assert.equal(wrapperContent.includes("profile-api-key"), false);
  assert.equal(wrapperContent.includes("profile-auth-token"), false);
  assert.equal(wrapperContent.includes("CCR_REMOTE_SYNC_API_KEY_HELPER"), false);
  assert.equal(wrapperContent.includes("CCR_REMOTE_SYNC_API_KEY_FILE"), true);
  assert.equal(wrapperContent.includes("ANTHROPIC_FEDERATION_RULE_ID"), true);
  assert.equal(wrapperContent.includes("ANTHROPIC_IDENTITY_TOKEN_FILE"), true);
  assert.equal(wrapperContent.includes("CLAUDE_CODE_USE_GATEWAY=1"), false);
  if (process.platform === "win32") {
    assert.match(wrapperContent, /CLAUDE_CODE_USE_GATEWAY="?/);
  } else {
    assert.match(wrapperContent, /unset CLAUDE_CODE_USE_GATEWAY/);
  }
  const toolHubMcpConfigFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "toolhub-mcp.json");
  const toolHubMcpConfig = JSON.parse(readFileSync(toolHubMcpConfigFile, "utf8"));
  const toolHubMcpServerEnv = toolHubMcpConfig.mcpServers["ccr-toolhub"].env;
  const contextArchiveMcpServer = toolHubMcpConfig.mcpServers["ccr-context-archive"];
  assert.equal(toolHubMcpServerEnv.TOOLHUB_OPENAI_API_KEY, "ccr-profile-test");
  assert.equal(toolHubMcpServerEnv.TOOLHUB_OPENAI_BASE_URL, `http://127.0.0.1:${config.gateway.port}/v1`);
  assert.equal(toolHubMcpServerEnv.TOOLHUB_OPENAI_MODEL, "Provider/model");
  assert.equal(contextArchiveMcpServer, undefined);
  const settingsFile = path.join(claudeProfileDir, "settings.json");
  const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.equal(settings.apiKeyHelper, undefined);
  assert.equal(settings.env.ANTHROPIC_FEDERATION_RULE_ID, "ccr-local");
  assert.equal(settings.env.ANTHROPIC_ORGANIZATION_ID, "ccr-local");
  assert.equal(settings.env.ANTHROPIC_IDENTITY_TOKEN_FILE, wifTokenFile);
  assert.equal(settings.env.NO_PROXY, "127.0.0.1,localhost,::1");
  assert.equal(settings.env.no_proxy, "127.0.0.1,localhost,::1");
  assert.equal(settings.env.CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT, "1");
  assert.equal(settings.env.ANTHROPIC_MODEL, "Provider/long[1m]");
  assert.equal(settings.env.CCR_CLAUDE_CODE_MODEL, "Provider/long[1m]");
  assert.equal(settings.env.CODEXL_CLAUDE_CODE_MODEL, "Provider/long[1m]");
  assert.equal(settings.env.ANTHROPIC_DEFAULT_FABLE_MODEL, "Provider/fable");
  assert.equal(settings.env.ANTHROPIC_DEFAULT_OPUS_MODEL, "Provider/opus");
  assert.equal(settings.env.ANTHROPIC_DEFAULT_SONNET_MODEL, "Provider/sonnet");
  assert.equal(settings.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, "Provider/haiku");
  assert.equal(settings.env.ANTHROPIC_SMALL_FAST_MODEL, undefined);
  assert.equal(settings.env.CLAUDE_CODE_USE_GATEWAY, undefined);
  assert.equal(settings.env.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(settings.env.ANTHROPIC_API_KEY, undefined);
  assert.match(wrapperContent, /NO_PROXY.*127\.0\.0\.1,localhost,::1/);
  assert.match(wrapperContent, /CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT.*1/);
  assert.equal(settings.modelOverrides, undefined);
  const claudeGlobalConfig = JSON.parse(readFileSync(path.join(claudeProfileDir, ".claude.json"), "utf8"));
  assert.equal(claudeGlobalConfig.firstStartTime, "2026-01-01T00:00:00.000Z");
  assert.equal(claudeGlobalConfig.autoCompactWindowsCache["Provider/model"], 258400);
  assert.equal(claudeGlobalConfig.autoCompactWindowsCache["provider/model"], 258400);
  assert.equal(claudeGlobalConfig.autoCompactWindowsCache["Provider/long"], 1_000_000);
  assert.equal(claudeGlobalConfig.autoCompactWindowsCache["Provider/long[1m]"], 1_000_000);
  assert.equal(claudeGlobalConfig.modelOverrides, undefined);
  const backupEntries = readdirSync(binDir).filter((entry) =>
    (
      entry.startsWith(`ccr-claude-code-api-key-${profileId}`) ||
      entry.startsWith(`ccr-claude-code-wif-token-${profileId}`) ||
      entry.startsWith(`ccr-claude-code-wrapper-${profileId}`) ||
      entry.startsWith("ccr-codex-cli-middleware.js") ||
      entry.startsWith("toolhub-mcp.js")
    ) && entry.includes(".ccr-")
  );
  assert.deepEqual(backupEntries, []);
});

test("profile service refreshes CCR-managed global Claude gateway env for generated profiles", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-generated-claude-global-env-"));
  const previousHome = process.env.HOME;
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  try {
    process.env.HOME = home;
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(home, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, `${JSON.stringify({
      alwaysThinkingEnabled: true,
      env: {
        ANTHROPIC_API_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_FEDERATION_RULE_ID: "ccr-local",
        ANTHROPIC_ORGANIZATION_ID: "ccr-local",
        CLAUDE_AGENT_API_BASE_URL: "http://127.0.0.1:3456",
        USER_VALUE: "kept"
      }
    }, null, 2)}\n`);

    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-generated-global-env-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: "profile:generated-global-env-test",
      key: "ccr-generated-global-env-test",
      name: "Profile: Generated Global Env Test"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [{
      agent: "claude-code",
      enabled: true,
      env: {
        CCR_CLAUDE_CODE_AUTH_MODE: "wif"
      },
      id: "generated-global-env-test",
      model: "Provider/model",
      name: "Generated Global Env Test",
      scope: "ccr",
      settingsFile: "~/.claude/settings.json",
      smallFastModel: "",
      surface: "auto"
    }];

    const result = await applyProfileFixture(config);
    assert.equal(result.clients.some((client) => client.client === "claude-code" && client.ok), true);
    const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(settings.alwaysThinkingEnabled, true);
    assert.equal(settings.env.USER_VALUE, "kept");
    assert.equal(settings.env.ANTHROPIC_BASE_URL, "http://127.0.0.1:3456");
    assert.equal(settings.env.ANTHROPIC_API_BASE_URL, "http://127.0.0.1:3456");
    assert.equal(settings.env.CLAUDE_AGENT_API_BASE_URL, "http://127.0.0.1:3456");
    assert.equal(settings.env.NO_PROXY, "127.0.0.1,localhost,::1");
    assert.equal(settings.env.no_proxy, "127.0.0.1,localhost,::1");
    assert.equal(settings.env.CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT, "1");
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    rmSync(home, { force: true, recursive: true });
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
  }
});

test("#1779 profile service defaults to apiKeyHelper even on Claude Code 2.1.235", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-claude-auth-mode-"));
  const profileId = "old-claude-code";
  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  const wifTokenExtension = process.platform === "win32" ? ".txt" : "";
  try {
    const binDir = path.join(CONFIGDIR, "bin");
    const fakeClaude = path.join(root, process.platform === "win32" ? "claude.cmd" : "claude");
    mkdirSync(binDir, { recursive: true });
    writeFileSync(fakeClaude, process.platform === "win32"
      ? "@echo off\r\necho 2.1.235\r\n"
      : "#!/bin/sh\nprintf '%s\\n' '2.1.235'\n");
    chmodSync(fakeClaude, 0o700);

    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-old-auto-token";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-old-auto-token",
      name: "Profile: Old Claude Code"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [{
      agent: "claude-code",
      enabled: true,
      env: {
        CCR_CLAUDE_CODE_BIN: fakeClaude
      },
      id: profileId,
      model: "Provider/model",
      name: "Old Claude Code",
      scope: "ccr",
      settingsFile: "~/.claude/settings.json",
      smallFastModel: "",
      surface: "auto"
    }];

    const result = await applyProfileFixture(config);
    assert.equal(result.clients.length, 1);
    assert.equal(result.clients[0].ok, true);

    const helperFile = path.join(binDir, `ccr-claude-code-api-key-${profileId}${commandExtension}`);
    const tokenFile = path.join(binDir, `ccr-claude-code-wif-token-${profileId}${wifTokenExtension}`);
    const settingsFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "settings.json");
    const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(settings.apiKeyHelper, process.platform === "win32" ? `"${helperFile}"` : helperFile);
    assert.equal(settings.env.ANTHROPIC_IDENTITY_TOKEN_FILE, undefined);
    assert.equal(settings.env.ANTHROPIC_FEDERATION_RULE_ID, undefined);
    assert.equal(settings.env.CCR_CLAUDE_CODE_AUTH_MODE, undefined);
    assert.equal(readFileSync(tokenFile, "utf8"), "ccr-old-auto-token\n");
    assert.match(readFileSync(helperFile, "utf8"), /ccr-old-auto-token/);
    if (process.platform !== "win32") {
      const helper = spawnSync(helperFile, [], { encoding: "utf8" });
      assert.equal(helper.status, 0);
      assert.equal(helper.stdout.trim(), "ccr-old-auto-token");
    }

    const wrapperContent = readFileSync(path.join(binDir, `ccr-claude-code-wrapper-${profileId}${commandExtension}`), "utf8");
    assert.equal(wrapperContent.includes("ANTHROPIC_IDENTITY_TOKEN_FILE"), false);
    assert.equal(wrapperContent.includes("CCR_REMOTE_SYNC_API_KEY_FILE"), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("#1798 profile service removes boolean autoMode when apiKeyHelper manages authentication", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "claude-auto-mode-api-key-helper";
  const config = createDefaultAppConfig();
  config.APIKEY = "ccr-auto-mode-api-key-helper-test";
  config.APIKEYS = [{
    createdAt: "2026-01-01T00:00:00.000Z",
    id: `profile:${profileId}`,
    key: "ccr-auto-mode-api-key-helper-test",
    name: "Profile: Claude Auto Mode API Key Helper Test"
  }];
  config.Providers = [{
    api_base_url: "https://example.test/v1",
    api_key: "provider-key",
    models: ["model"],
    name: "Provider"
  }];
  config.profile.profiles = [{
    agent: "claude-code",
    claudeSettings: {
      autoCompactEnabled: true,
      autoMemoryEnabled: true,
      autoMode: true
    },
    enabled: true,
    env: {},
    id: profileId,
    model: "Provider/model",
    name: "Claude Auto Mode API Key Helper",
    scope: "ccr",
    settingsFile: "~/.claude/settings.json",
    smallFastModel: "",
    surface: "auto"
  }];

  await applyProfileFixture(config);
  const settingsFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "settings.json");
  const firstSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.equal(firstSettings.autoMode, undefined, "persisted boolean autoMode must not override helper auth");
  assert.equal(firstSettings.autoMemoryEnabled, true);
  assert.equal(firstSettings.autoCompactEnabled, true);
  assert.match(firstSettings.apiKeyHelper, /ccr-claude-code-api-key-/);

  writeFileSync(settingsFile, `${JSON.stringify({ ...firstSettings, autoMode: true }, null, 2)}\n`);
  await applyProfileFixture(config);
  const secondSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.equal(secondSettings.autoMode, undefined, "a session-written boolean autoMode must be removed on the next apply");
  assert.match(secondSettings.apiKeyHelper, /ccr-claude-code-api-key-/);

  config.profile.profiles[0].claudeSettings.autoMode = { classifyAllShell: true };
  await applyProfileFixture(config);
  const structuredSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.deepEqual(structuredSettings.autoMode, { classifyAllShell: true });
});

test("Codex profile launcher bypasses middleware for Browser and Computer Use helpers", { skip: process.platform === "win32" || !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-browser-helper-bypass-"));
  const profileId = "browser-helper-bypass-test";
  try {
    const fakeCodex = path.join(root, "real-codex");
    writeFileSync(fakeCodex, [
      "#!/bin/sh",
      "printf '%s|%s|%s|cli_path=%s\\n' \"$1\" \"$2\" \"$3\" \"${CODEX_CLI_PATH:-}\"",
      ""
    ].join("\n"));
    chmodSync(fakeCodex, 0o700);

    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-browser-helper-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: config.APIKEY,
      name: "Profile: Browser Helper Bypass"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [{
      agent: "codex",
      cliMiddleware: true,
      codexCliPath: fakeCodex,
      codexHome: "",
      configFile: "",
      configFormat: "separate_profile_files",
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/model",
      name: "Browser Helper Bypass",
      providerId: "claude-code-router",
      providerName: "Claude Code Router",
      scope: "ccr",
      showAllSessions: false,
      surface: "app"
    }];

    const applied = await applyProfileFixture(config);
    assert.equal(applied.clients[0].ok, true);
    const launcher = path.join(CONFIGDIR, "bin", `ccr-codex-cli-stdio-${profileId}`);
    const content = readFileSync(launcher, "utf8");
    assert.ok(content.includes("CCR_BUNDLED_CODEX_CLI_PATH"));
    assert.ok(content.includes("app-server' ] && [ \"${2:-}\" = '--listen'"));

    const result = spawnSync(launcher, ["app-server", "--listen", "stdio://"], {
      encoding: "utf8",
      env: {
        ...process.env,
        CCR_BUNDLED_CODEX_CLI_PATH: "",
        CCR_REAL_CODEX_CLI_PATH: "",
        CODEXL_BUNDLED_CODEX_CLI_PATH: "",
        CODEXL_REAL_CODEX_CLI_PATH: "",
        CODEX_CLI_PATH: launcher
      }
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "app-server|--listen|stdio://|cli_path=\n");

    const sandboxResult = spawnSync(launcher, ["sandbox"], {
      encoding: "utf8",
      env: {
        ...process.env,
        CCR_BUNDLED_CODEX_CLI_PATH: "",
        CCR_REAL_CODEX_CLI_PATH: "",
        CODEXL_BUNDLED_CODEX_CLI_PATH: "",
        CODEXL_REAL_CODEX_CLI_PATH: "",
        CODEX_CLI_PATH: launcher
      }
    });
    assert.equal(sandboxResult.status, 0, sandboxResult.stderr);
    assert.equal(sandboxResult.stdout, "sandbox|||cli_path=\n");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("Codex native image generation preserves the gateway URL, provider ID and model", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "codex-native-image-test";
  const config = createDefaultAppConfig();
  config.Providers = [{ api_base_url: "https://example.test/v1", models: ["gpt-6.2-sol"], name: "uuroute" }];
  config.APIKEYS = [{
    createdAt: "2026-01-01T00:00:00.000Z",
    id: `profile:${profileId}`,
    key: "ccr-native-image-test",
    name: "Profile: Codex Native Image Test"
  }];
  config.profile.profiles = [{
    agent: "codex",
    codexNativeImageGeneration: true,
    codexNativeImageModel: "Image provider/custom-image",
    enabled: true,
    id: profileId,
    model: "uuroute/gpt-6.2-sol",
    name: "Codex Native Image Test",
    providerId: "test-router",
    providerName: "Custom Router Name",
    scope: "ccr"
  }];
  await replacePersistedAppConfig(config);
  const loaded = await loadAppConfig();
  assert.equal(loaded.profile.profiles[0].codexNativeImageGeneration, true);
  assert.equal(loaded.profile.profiles[0].codexNativeImageModel, "Image provider/custom-image");

  const configFile = path.join(CONFIGDIR, "profiles", profileId, "codex", "config.toml");
  const enabled = await applyProfileFixture({ ...loaded, APIKEYS: config.APIKEYS });
  assert.equal(enabled.clients[0].ok, true);
  const contents = readFileSync(configFile, "utf8");
  assert.match(contents, /model_provider = "test-router"/);
  assert.match(contents, /model = "uuroute\/gpt-6\.2-sol"/);
  assert.match(contents, /\[model_providers\.test-router\]\nname = "Custom Router Name"/);
  assert.ok(contents.includes(`base_url = "http://127.0.0.1:${loaded.gateway.port}/v1"`));
  assert.match(contents, /experimental_bearer_token = "ccr-native-image-test"/);
  assert.match(contents, /http_headers = \{ x-openai-actor-authorization = "ccr-native-image-generation" \}/);
  const launcher = path.join(CONFIGDIR, "bin", `ccr-codex-cli-stdio-${profileId}${process.platform === "win32" ? ".cmd" : ""}`);
  assert.match(readFileSync(launcher, "utf8"), /CCR_CODEX_NATIVE_IMAGE_GENERATION='?1/);

  writeFileSync(configFile, contents.replace(/http_headers = .*\n/, "") + '\n[model_providers."test-router".http_headers]\nx-test = "keep"\n');
  await applyProfileFixture({ ...loaded, APIKEYS: config.APIKEYS });
  const withCustomHeaders = readFileSync(configFile, "utf8");
  assert.match(withCustomHeaders, /http_headers\]\nx-openai-actor-authorization = "ccr-native-image-generation"\nx-test = "keep"/);
  assert.doesNotMatch(withCustomHeaders, /http_headers = \{/);

  loaded.profile.profiles[0].codexNativeImageGeneration = false;
  const disabled = await applyProfileFixture({ ...loaded, APIKEYS: config.APIKEYS });
  assert.equal(disabled.clients[0].ok, true);
  const disabledContents = readFileSync(configFile, "utf8");
  assert.match(disabledContents, /http_headers\]\nx-test = "keep"/);
  assert.doesNotMatch(disabledContents, /ccr-native-image-generation/);
  assert.match(readFileSync(launcher, "utf8"), /CCR_CODEX_NATIVE_IMAGE_GENERATION='?0/);
});

test("profile service injects ToolHub MCP into Codex config", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "codex-toolhub-test";
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.toolHub = {
    ...config.toolHub,
    enabled: true,
    llm: {
      ...config.toolHub.llm,
      apiKey: "resolver-key",
      baseUrl: "https://example.test/v1",
      model: "model"
    },
    mcpServers: [
      {
        command: "node",
        name: "backend",
        transport: "stdio"
      }
    ]
  };
  config.APIKEY = "ccr-codex-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-codex-profile-test",
      name: "Profile: Codex ToolHub Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "codex",
      cliMiddleware: false,
      codexCliPath: "",
      codexHome: "",
      configFile: "",
      configFormat: "legacy",
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/model",
      name: "Codex ToolHub Test",
      providerId: "claude-code-router",
      providerName: "Claude Code Router",
      scope: "ccr",
      showAllSessions: false,
      surface: "auto"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].ok, true);

  const configFile = path.join(CONFIGDIR, "profiles", profileId, "codex", "config.toml");
  const content = readFileSync(configFile, "utf8");
  assert.match(content, /# BEGIN CCR managed ToolHub MCP/);
  assert.match(content, /# CCR configured model = "Provider\/model"/);
  assert.match(content, /\[mcp_servers\.ccr-toolhub\]/);
  assert.equal(content.includes(`command = ${JSON.stringify(process.execPath)}`), true);
  assert.equal(content.includes(`args = [${JSON.stringify(path.join(CONFIGDIR, "bin", "toolhub-mcp.js"))}]`), true);
  assert.match(content, /\[mcp_servers\.ccr-toolhub\.env\]/);
  assert.match(content, /TOOLHUB_OPENAI_API_KEY = "ccr-codex-profile-test"/);
  assert.match(content, new RegExp(`TOOLHUB_OPENAI_BASE_URL = "http://127\\.0\\.0\\.1:${config.gateway.port}/v1"`));
  assert.match(content, /TOOLHUB_OPENAI_MODEL = "Provider\/model"/);

  const separateProfileFile = path.join(path.dirname(configFile), "claude-code-router.config.toml");
  const initialSeparateProfile = readFileSync(separateProfileFile, "utf8");
  assert.equal(initialSeparateProfile.includes("model_reasoning_effort"), false);

  const codexEditedConfig = content
    .replace(
      'model = "Provider/model"',
      'model = "User/selected-in-codex"\nmodel_reasoning_effort = "max"'
    )
    .replace(
      "# END CCR managed ToolHub MCP",
      [
        "[desktop]",
        'followUpQueueMode = "steer"',
        "",
        '[plugins."browser@openai-bundled"]',
        "enabled = false",
        "",
        "[features]",
        "js_repl = true",
        "# END CCR managed ToolHub MCP"
      ].join("\n")
    );
  writeFileSync(configFile, codexEditedConfig);
  writeFileSync(
    separateProfileFile,
    initialSeparateProfile
      .replace('model = "Provider/model"', 'model = "User/selected-in-cli"')
      .replace(/\s*$/, [
        "",
        'model_reasoning_effort = "ultra"',
        "",
        '[mcp_servers.ccr-toolhub.tools."tool_hub.resolve"]',
        'approval_mode = "approve"',
        ""
      ].join("\n"))
  );

  await applyProfileFixture(config);

  const preservedConfig = readFileSync(configFile, "utf8");
  assert.match(preservedConfig, /model = "User\/selected-in-codex"/);
  assert.match(preservedConfig, /model_reasoning_effort = "max"/);
  assert.match(preservedConfig, /\[desktop\]\nfollowUpQueueMode = "steer"/);
  assert.match(preservedConfig, /\[plugins\."browser@openai-bundled"\]\nenabled = false/);
  assert.match(preservedConfig, /\[features\]\njs_repl = true/);
  assert.equal((preservedConfig.match(/\[mcp_servers\.ccr-toolhub\]/g) ?? []).length, 1);
  assert.equal((preservedConfig.match(/# BEGIN CCR managed ToolHub MCP/g) ?? []).length, 1);

  const preservedSeparateProfile = readFileSync(separateProfileFile, "utf8");
  assert.match(preservedSeparateProfile, /model = "User\/selected-in-cli"/);
  assert.match(preservedSeparateProfile, /model_reasoning_effort = "ultra"/);
  assert.equal(preservedSeparateProfile.includes("[mcp_servers.ccr-toolhub"), false);

  config.Providers[0].models.push("model-2");
  config.profile.profiles[0].model = "Provider/model-2";
  await applyProfileFixture(config);

  const explicitlyUpdatedConfig = readFileSync(configFile, "utf8");
  assert.match(explicitlyUpdatedConfig, /model = "Provider\/model-2"/);
  assert.match(explicitlyUpdatedConfig, /model_reasoning_effort = "max"/);
  assert.match(explicitlyUpdatedConfig, /\[desktop\]\nfollowUpQueueMode = "steer"/);
  const explicitlyUpdatedSeparateProfile = readFileSync(separateProfileFile, "utf8");
  assert.match(explicitlyUpdatedSeparateProfile, /model = "Provider\/model-2"/);
  assert.match(explicitlyUpdatedSeparateProfile, /model_reasoning_effort = "ultra"/);
});

test("profile service injects Context Archive MCP for managed Claude Code profile", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "managed-compact-claude";
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.contextArchive = {
    ...config.contextArchive,
    enabled: false
  };
  config.APIKEY = "ccr-managed-claude-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-managed-claude-profile-test",
      name: "Profile: Managed Compact Claude"
    }
  ];
  config.profile.profiles = [
    {
      agent: "claude-code",
      enabled: true,
      env: {},
      id: profileId,
      managedCompact: true,
      model: "Provider/model",
      name: "Managed Compact Claude",
      scope: "ccr",
      settingsFile: "~/.claude/settings.json",
      smallFastModel: "",
      surface: "auto"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].ok, true);
  const mcpConfigFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "toolhub-mcp.json");
  const mcpConfig = JSON.parse(readFileSync(mcpConfigFile, "utf8"));
  assert.deepEqual(Object.keys(mcpConfig.mcpServers), ["ccr-context-archive"]);
  assert.equal(mcpConfig.mcpServers["ccr-context-archive"].type, "http");
  assert.equal(mcpConfig.mcpServers["ccr-context-archive"].url, `http://127.0.0.1:${config.gateway.port}/__ccr/context-archive/mcp`);
  assert.equal(mcpConfig.mcpServers["ccr-context-archive"].headers.Authorization, "Bearer ccr-managed-claude-profile-test");
});

test("profile service injects Context Archive MCP for managed Codex profile", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "managed-compact-codex";
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.contextArchive = {
    ...config.contextArchive,
    enabled: false
  };
  config.APIKEY = "ccr-managed-codex-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-managed-codex-profile-test",
      name: "Profile: Managed Compact Codex"
    }
  ];
  config.profile.profiles = [
    {
      agent: "codex",
      cliMiddleware: false,
      codexCliPath: "",
      codexHome: "",
      configFile: "",
      configFormat: "legacy",
      enabled: true,
      env: {},
      id: profileId,
      managedCompact: true,
      model: "Provider/model",
      name: "Managed Compact Codex",
      providerId: "claude-code-router",
      providerName: "Claude Code Router",
      scope: "ccr",
      showAllSessions: false,
      surface: "auto"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].ok, true);

  const configFile = path.join(CONFIGDIR, "profiles", profileId, "codex", "config.toml");
  const content = readFileSync(configFile, "utf8");
  assert.doesNotMatch(content, /# BEGIN CCR managed ToolHub MCP/);
  assert.match(content, /# BEGIN CCR managed Context Archive MCP/);
  assert.match(content, /\[mcp_servers\.ccr-context-archive\]/);
  assert.match(content, new RegExp(`url = "http://127\\.0\\.0\\.1:${config.gateway.port}/__ccr/context-archive/mcp"`));
  assert.match(content, /http_headers = \{ Authorization = "Bearer ccr-managed-codex-profile-test" \}/);
  assert.match(content, /startup_timeout_sec = 10/);
  assert.match(content, /tool_timeout_sec = 60/);
});

test("profile service injects Context Archive MCP for managed Claude Code without ToolHub", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "context-archive-mcp-only";
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.contextArchive = {
    ...config.contextArchive,
    enabled: true
  };
  config.APIKEY = "ccr-context-archive-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-context-archive-profile-test",
      name: "Profile: Context Archive MCP Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "claude-code",
      enabled: true,
      env: {},
      id: profileId,
      managedCompact: true,
      model: "Provider/model",
      name: "Context Archive MCP Test",
      scope: "ccr",
      settingsFile: "~/.claude/settings.json",
      smallFastModel: "",
      surface: "auto"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].ok, true);
  const mcpConfigFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "toolhub-mcp.json");
  const mcpConfig = JSON.parse(readFileSync(mcpConfigFile, "utf8"));
  assert.deepEqual(Object.keys(mcpConfig.mcpServers), ["ccr-context-archive"]);
  assert.equal(mcpConfig.mcpServers["ccr-context-archive"].type, "http");
  assert.equal(mcpConfig.mcpServers["ccr-context-archive"].headers.Authorization, "Bearer ccr-context-archive-profile-test");
});

test("profile service writes a Grok CLI wrapper that points model discovery and inference to CCR", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "grok-gateway-test";
  const sourceGrokHome = path.join(process.env.CCR_INTERNAL_HOME_DIR, ".grok");
  mkdirSync(path.join(sourceGrokHome, "sessions"), { recursive: true });
  mkdirSync(path.join(sourceGrokHome, "skills"), { recursive: true });
  writeFileSync(path.join(sourceGrokHome, "auth.json"), "oauth credentials must not be shared");
  writeFileSync(path.join(sourceGrokHome, "config.toml"), "[ui]\ncompact_mode = false\n");
  const profileGrokHome = path.join(CONFIGDIR, "profiles", profileId, "grok");
  const profileGrokConfig = path.join(profileGrokHome, "config.toml");
  if (process.platform !== "win32") {
    mkdirSync(profileGrokHome, { recursive: true });
    symlinkSync(path.join(sourceGrokHome, "config.toml"), profileGrokConfig);
  }
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.APIKEY = "ccr-grok-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-grok-profile-test",
      name: "Profile: Grok Gateway Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "grok",
      enabled: true,
      env: {
        CCR_GROK_BIN: "/custom/bin/grok",
        GROK_HOME: sourceGrokHome,
        GROK_MODELS_BASE_URL: "https://ignored.example/v1",
        USER_VALUE: "kept"
      },
      id: profileId,
      model: "Provider/model",
      name: "Grok Gateway Test",
      scope: "ccr",
      surface: "cli"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].client, "grok");
  assert.equal(result.clients[0].ok, true);

  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  const wrapperFile = path.join(CONFIGDIR, "bin", `ccr-grok-cli-wrapper-${profileId}${commandExtension}`);
  const content = readFileSync(wrapperFile, "utf8");
  assert.match(content, new RegExp(`GROK_MODELS_BASE_URL.*http://127\\.0\\.0\\.1:${config.gateway.port}/v1`));
  assert.match(content, new RegExp(`GROK_MODELS_LIST_URL.*http://127\\.0\\.0\\.1:${config.gateway.port}/v1/models`));
  assert.match(content, /XAI_API_KEY.*ccr-grok-profile-test/);
  assert.match(content, /GROK_DEFAULT_MODEL.*Provider\/model/);
  assert.match(content, new RegExp(`GROK_HOME.*profiles.*${profileId}.*grok`));
  assert.match(content, /USER_VALUE.*kept/);
  assert.match(content, /NO_PROXY.*127\.0\.0\.1,localhost,::1/);
  assert.match(content, /\/custom\/bin\/grok/);
  assert.equal(content.includes("https://ignored.example/v1"), false);

  assert.equal(readFileSync(profileGrokConfig, "utf8"), "[ui]\ncompact_mode = false\n");
  assert.equal(lstatSync(profileGrokConfig).isSymbolicLink(), false);
  writeFileSync(profileGrokConfig, "[ui]\ncompact_mode = true\n");
  assert.equal(readFileSync(path.join(sourceGrokHome, "config.toml"), "utf8"), "[ui]\ncompact_mode = false\n");
  assert.equal(existsSync(path.join(profileGrokHome, "sessions")), true);
  assert.equal(existsSync(path.join(profileGrokHome, "skills")), true);
  assert.equal(existsSync(path.join(profileGrokHome, "auth.json")), false);
});

test("profile service writes a multi-model Kimi CLI home that points inference to CCR", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "kimi-gateway-test";
  const sourceKimiHome = path.join(process.env.CCR_INTERNAL_HOME_DIR, ".kimi-code");
  const sourceKimiConfig = path.join(sourceKimiHome, "config.toml");
  mkdirSync(path.join(sourceKimiHome, "sessions"), { recursive: true });
  mkdirSync(path.join(sourceKimiHome, "skills"), { recursive: true });
  writeFileSync(sourceKimiConfig, [
    'default_model = "original/model"',
    "telemetry = false",
    "",
    '[providers."original"]',
    'type = "openai"',
    'api_key = "original-key"',
    "",
    '[models."original/model"]',
    'provider = "original"',
    'model = "model"',
    "max_context_size = 8192",
    "",
    "[thinking]",
    "enabled = false",
    ""
  ].join("\n"));
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      modelDisplayNames: { fast: "Fast Model" },
      modelMetadata: {
        fast: {
          capabilities: { imageInput: true },
          defaultReasoningLevel: "high",
          supportedReasoningLevels: [
            { description: "Fast", effort: "low" },
            { description: "Thorough", effort: "high" }
          ]
        },
        model: { maxContextWindow: 200000 }
      },
      models: ["model", "fast", "gpt-5.6-sol", "gpt-5.5-pro", "legacy-extra"],
      name: "Provider"
    },
    {
      api_base_url: "https://generativelanguage.googleapis.com",
      api_key: "gemini-key",
      models: ["gemini-2.5-pro"],
      name: "Custom Gemini"
    },
    {
      api_base_url: "https://api.deepseek.com",
      api_key: "deepseek-key",
      modelMetadata: { "deepseek-v4-flash": { capabilities: { imageInput: false } } },
      models: ["deepseek-v4-flash"],
      name: "DeepSeek"
    },
    {
      api_base_url: "https://open.bigmodel.cn/api/coding/paas/v4",
      api_key: "zhipu-key",
      modelMetadata: { "glm-5.2": {
        capabilities: { imageInput: true },
        contextWindow: 1049000,
        supportsReasoningSummaries: true
      } },
      models: ["glm-5.2"],
      name: "Zhipu Coding"
    }
  ];
  config.preferredProvider = "Provider";
  config.virtualModelProfiles = [{
    baseModel: { fixedModel: "Provider/gpt-5.6-sol", mode: "fixed" },
    enabled: true,
    match: { exactAliases: ["catalog-context"], prefixes: [], suffixes: [] },
    materialization: { enabled: true, includeInGatewayModels: true }
  }];
  config.APIKEY = "ccr-kimi-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-kimi-profile-test",
      name: "Profile: Kimi Gateway Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "kimi",
      availableModels: ["Provider/model", "Provider/fast"],
      enabled: true,
      env: {
        CCR_KIMI_BIN: "/custom/bin/kimi",
        KIMI_MODEL_BASE_URL: "https://ignored.example/v1",
        USER_VALUE: "kept"
      },
      id: profileId,
      model: "Provider/model",
      name: "Kimi Gateway Test",
      scope: "ccr",
      surface: "cli"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].client, "kimi");
  assert.equal(result.clients[0].ok, true);

  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  const wrapperFile = path.join(CONFIGDIR, "bin", `ccr-kimi-cli-wrapper-${profileId}${commandExtension}`);
  const content = readFileSync(wrapperFile, "utf8");
  const profileKimiHome = path.join(CONFIGDIR, "profiles", profileId, "kimi");
  const profileConfigContent = readFileSync(path.join(profileKimiHome, "config.toml"), "utf8");
  assert.match(content, new RegExp(`KIMI_CODE_HOME.*profiles.*${profileId}.*kimi`));
  assert.match(content, /KIMI_MODEL_NAME/);
  assert.match(content, /USER_VALUE.*kept/);
  assert.match(content, /NO_PROXY.*127\.0\.0\.1,localhost,::1/);
  assert.match(content, /\/custom\/bin\/kimi/);
  assert.equal(content.includes("https://ignored.example/v1"), false);
  assert.match(profileConfigContent, /default_model = "Provider\/model"/);
  assert.match(profileConfigContent, /\[providers\."claude-code-router"\]/);
  assert.match(profileConfigContent, new RegExp(`base_url = "http://127\\.0\\.0\\.1:${config.gateway.port}/v1"`));
  assert.match(profileConfigContent, /api_key = "ccr-kimi-profile-test"/);
  assert.match(profileConfigContent, /\[models\."Provider\/model"\]/);
  assert.match(profileConfigContent, /\[models\."Provider\/fast"\]/);
  assert.equal(profileConfigContent.includes('[models."Provider/legacy-extra"]'), false);
  assert.match(profileConfigContent, /max_context_size = 200000/);
  assert.match(profileConfigContent, /\[models\."Provider\/model"\][\s\S]*?capabilities = \["tool_use"\]/);
  assert.match(profileConfigContent, /\[models\."Provider\/fast"\][\s\S]*?capabilities = \["tool_use", "image_in", "thinking"\]\nsupport_efforts = \["low", "high"\]\ndefault_effort = "high"/);
  assert.match(profileConfigContent, /display_name = "Provider \/ Fast Model"/);
  assert.match(profileConfigContent, /telemetry = false/);
  assert.match(profileConfigContent, /\[thinking\]/);
  assert.equal(profileConfigContent.includes("original-key"), false);
  assert.equal(readFileSync(sourceKimiConfig, "utf8").includes("original-key"), true);
  assert.equal(existsSync(path.join(profileKimiHome, "sessions")), true);
  assert.equal(existsSync(path.join(profileKimiHome, "skills")), true);

  delete config.profile.profiles[0].availableModels;
  config.profile.profiles[0].model = "";
  const legacyResult = await applyProfileFixture(config);
  assert.equal(legacyResult.clients[0].ok, true);
  const legacyProfileConfigContent = readFileSync(path.join(profileKimiHome, "config.toml"), "utf8");
  assert.match(legacyProfileConfigContent, /default_model = "Provider\/model"/);
  assert.match(legacyProfileConfigContent, /\[models\."Provider\/model"\]/);
  assert.match(legacyProfileConfigContent, /\[models\."Provider\/fast"\]/);
  assert.match(legacyProfileConfigContent, /\[models\."Provider\/gpt-5\.6-sol"\]\nprovider = "claude-code-router"\nmodel = "Provider\/gpt-5\.6-sol"\nmax_context_size = 1050000\ncapabilities = \["tool_use", "image_in", "thinking"\]/);
  assert.match(legacyProfileConfigContent, /\[models\."Provider\/gpt-5\.5-pro"\][\s\S]*?capabilities = \["tool_use", "image_in", "thinking"\]/);
  assert.match(legacyProfileConfigContent, /\[models\."Provider\/legacy-extra"\]/);
  assert.match(legacyProfileConfigContent, /\[models\."Custom Gemini\/gemini-2\.5-pro"\]\nprovider = "claude-code-router"\nmodel = "Custom Gemini\/gemini-2\.5-pro"\nmax_context_size = 1065535/);
  assert.match(legacyProfileConfigContent, /\[models\."DeepSeek\/deepseek-v4-flash"\]\nprovider = "claude-code-router"\nmodel = "DeepSeek\/deepseek-v4-flash"\nmax_context_size = 1050000\ncapabilities = \["tool_use", "thinking"\]/);
  assert.match(legacyProfileConfigContent, /\[models\."Zhipu Coding\/glm-5\.2"\]\nprovider = "claude-code-router"\nmodel = "Zhipu Coding\/glm-5\.2"\nmax_context_size = 1049000\ncapabilities = \["tool_use", "image_in", "thinking"\]/);
  assert.match(legacyProfileConfigContent, /\[models\."Fusion\/catalog-context"\]\nprovider = "claude-code-router"\nmodel = "Fusion\/catalog-context"\nmax_context_size = 1050000\ncapabilities = \["tool_use", "image_in", "thinking"\]/);
});

test("profile service writes a Pi config and wrapper that points inference to CCR", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "pi-gateway-test";
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model", "fast"],
      name: "Provider",
      type: "openai_responses"
    }
  ];
  config.preferredProvider = "Provider";
  config.APIKEY = "ccr-pi-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-pi-profile-test",
      name: "Profile: Pi Gateway Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "pi",
      enabled: true,
      env: {
        CCR_PI_BIN: "/custom/bin/pi",
        PI_CODING_AGENT_DIR: "/ignored/pi",
        PI_CODING_AGENT_SESSION_DIR: "/ignored/pi/sessions",
        PI_SKIP_VERSION_CHECK: "0",
        USER_VALUE: "kept"
      },
      id: profileId,
      model: "Provider/model",
      name: "Pi Gateway Test",
      providerId: "ccr-pi",
      scope: "ccr",
      surface: "cli"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].client, "pi");
  assert.equal(result.clients[0].ok, true);

  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  const wrapperFile = path.join(CONFIGDIR, "bin", `ccr-pi-wrapper-${profileId}${commandExtension}`);
  const content = readFileSync(wrapperFile, "utf8");
  const profilePiHome = path.join(CONFIGDIR, "profiles", profileId, "pi");
  const profileConfigFile = path.join(profilePiHome, "models.json");
  const piConfig = JSON.parse(readFileSync(profileConfigFile, "utf8"));
  const provider = piConfig.providers["ccr-pi"];

  assert.match(content, new RegExp(`PI_CODING_AGENT_DIR.*profiles.*${profileId}.*pi`));
  assert.match(content, new RegExp(`PI_CODING_AGENT_SESSION_DIR.*profiles.*${profileId}.*pi.*sessions`));
  assert.match(content, /PI_SKIP_VERSION_CHECK.*0/);
  assert.match(content, /USER_VALUE.*kept/);
  assert.match(content, /NO_PROXY.*127\.0\.0\.1,localhost,::1/);
  assert.match(content, /\/custom\/bin\/pi/);
  assert.match(content, /--provider .*ccr-pi/);
  assert.match(content, /--model .*Provider\/model/);
  assert.equal(content.includes("/ignored/pi"), false);
  assert.equal(provider.api, "openai-responses");
  assert.equal(provider.baseUrl, `http://127.0.0.1:${config.gateway.port}/v1`);
  assert.equal(provider.apiKey, "ccr-pi-profile-test");
  assert.equal(provider.authHeader, true);
  assert.deepEqual(provider.headers, {
    "x-ccr-client": "pi",
    "x-ccr-profile": profileId
  });
  assert.ok(provider.models.some((model) => model.id === "Provider/model"));
  assert.ok(provider.models.some((model) => model.id === "Provider/fast"));
  assert.equal(existsSync(path.join(profilePiHome, "sessions")), true);
});

test("#1851 Windows Pi wrapper uses the argument-aware CLI runtime", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");
  const config = createDefaultAppConfig();
  config.Providers = [{ name: "Provider", models: ["model"], type: "openai_chat_completions", api_base_url: "https://example.test/v1" }];
  config.APIKEYS = [{ id: "profile:pi-dispatch", key: "test", name: "Pi" }];
  config.profile.profiles = [{ agent: "pi", enabled: true, env: {}, id: "pi-dispatch", model: "Provider/model", name: "Pi", scope: "ccr", surface: "cli" }];
  try {
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    const result = await applyProfileFixture(config);
    assert.equal(result.clients[0].ok, true);
    const content = readFileSync(path.join(CONFIGDIR, "bin", "ccr-pi-wrapper-pi-dispatch.cmd"), "utf8");
    assert.match(content, /CCR_PI_WRAPPER=1/);
    assert.match(content, /ccr-codex-cli-middleware\.js/);
    assert.doesNotMatch(content, /"pi" --provider .*%\*/);
  } finally { Object.defineProperty(process, "platform", originalPlatform); }
});

test("profile service writes an OpenCode CLI wrapper and shared CLI/App config", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "opencode-gateway-test";
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.APIKEY = "ccr-opencode-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-opencode-profile-test",
      name: "Profile: OpenCode Gateway Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "opencode",
      enabled: true,
      env: {
        CCR_OPENCODE_BIN: "/custom/bin/opencode",
        OPENCODE_CONFIG: "/ignored/opencode.json",
        USER_VALUE: "kept"
      },
      id: profileId,
      model: "Provider/model",
      name: "OpenCode Gateway Test",
      providerId: "claude-code-router",
      providerName: "Claude Code Router",
      scope: "ccr",
      surface: "auto"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].client, "opencode");
  assert.equal(result.clients[0].ok, true);

  const configFile = path.join(CONFIGDIR, "profiles", profileId, "opencode", "opencode.jsonc");
  const openCodeConfig = JSON.parse(readFileSync(configFile, "utf8"));
  assert.equal(openCodeConfig.model, "claude-code-router/Provider/model");
  assert.equal(openCodeConfig.small_model, openCodeConfig.model);
  assert.equal(openCodeConfig.provider["claude-code-router"].options.apiKey, "ccr-opencode-profile-test");
  assert.equal(openCodeConfig.provider["claude-code-router"].options.baseURL, `http://127.0.0.1:${config.gateway.port}/v1`);

  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  const wrapperFile = path.join(CONFIGDIR, "bin", `ccr-opencode-wrapper-${profileId}${commandExtension}`);
  const wrapper = readFileSync(wrapperFile, "utf8");
  assert.match(wrapper, /OPENCODE_CONFIG/);
  assert.match(wrapper, /OPENCODE_CONFIG_CONTENT/);
  assert.match(wrapper, /USER_VALUE.*kept/);
  assert.match(wrapper, /custom[\\/]bin[\\/]opencode/);
  assert.equal(wrapper.includes("/ignored/opencode.json"), false);
});

test("profile service removes disabled and deleted OpenCode wrappers and API keys", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "opencode-cleanup-test";
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.APIKEY = "general-key";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: "general-key",
      key: "general-key",
      name: "General key"
    },
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "opencode-profile-key",
      name: "Profile: OpenCode Cleanup Test"
    }
  ];
  const profile = {
    agent: "opencode",
    enabled: true,
    env: {},
    id: profileId,
    model: "Provider/model",
    name: "OpenCode Cleanup Test",
    providerId: "claude-code-router",
    providerName: "Claude Code Router",
    scope: "ccr",
    surface: "auto"
  };
  config.profile.profiles = [profile];
  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  const wrapperFile = path.join(CONFIGDIR, "bin", `ccr-opencode-wrapper-${profileId}${commandExtension}`);

  await applyProfileFixture(config);
  assert.equal(existsSync(wrapperFile), true);

  profile.enabled = false;
  await applyProfileFixture(config);
  assert.equal(existsSync(wrapperFile), false);
  assert.deepEqual(config.APIKEYS.map((apiKey) => apiKey.id), ["general-key"]);

  profile.enabled = true;
  await applyProfileFixture(config);
  assert.equal(existsSync(wrapperFile), true);
  assert.ok(config.APIKEYS.some((apiKey) => apiKey.id === `profile:${profileId}`));

  config.profile.profiles = [];
  await applyProfileFixture(config);
  assert.equal(existsSync(wrapperFile), false);
  assert.deepEqual(config.APIKEYS.map((apiKey) => apiKey.id), ["general-key"]);
});

test("profile service clears stale Claude Code ToolHub artifacts when no gateway models are available", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "stale-toolhub-no-models";
  const settingsFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "settings.json");
  const toolHubMcpConfigFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "toolhub-mcp.json");
  const staleSettingsFile = path.join(CONFIGDIR, "profiles", "old-claude-code", "claude", "settings.json");
  const staleToolHubMcpConfigFile = path.join(CONFIGDIR, "profiles", "old-claude-code", "claude", "toolhub-mcp.json");
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  mkdirSync(path.dirname(toolHubMcpConfigFile), { recursive: true });
  mkdirSync(path.dirname(staleSettingsFile), { recursive: true });
  writeFileSync(settingsFile, `${JSON.stringify({
    env: {
      CCR_CLAUDE_CODE_MCP_CONFIG: toolHubMcpConfigFile,
      CODEXL_CLAUDE_CODE_MCP_CONFIG: toolHubMcpConfigFile,
      ENABLE_TOOL_SEARCH: "true",
      USER_VALUE: "kept"
    },
    theme: "dark"
  }, null, 2)}\n`);
  writeFileSync(toolHubMcpConfigFile, `${JSON.stringify({
    mcpServers: {
      "ccr-toolhub": {
        args: [path.join(CONFIGDIR, "bin", "toolhub-mcp.js")],
        command: "node",
        env: {
          TOOLHUB_OPENAI_BASE_URL: "https://api.deepseek.com",
          TOOLHUB_OPENAI_MODEL: "deepseek-v4-flash"
        }
      }
    }
  }, null, 2)}\n`);
  writeFileSync(staleSettingsFile, `${JSON.stringify({
    env: {
      CCR_CLAUDE_CODE_MCP_CONFIG: staleToolHubMcpConfigFile,
      ENABLE_TOOL_SEARCH: "true",
      USER_VALUE: "old-kept"
    }
  }, null, 2)}\n`);
  writeFileSync(staleToolHubMcpConfigFile, "{}\n");

  const config = createDefaultAppConfig();
  config.Providers = [];
  config.virtualModelProfiles = [];
  config.profile.profiles = [
    {
      agent: "claude-code",
      enabled: true,
      env: {},
      id: profileId,
      model: "",
      name: "Claude Code",
      scope: "ccr",
      settingsFile,
      smallFastModel: "",
      surface: "auto"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].ok, false);
  assert.equal(existsSync(toolHubMcpConfigFile), false);
  assert.equal(existsSync(staleToolHubMcpConfigFile), false);
  const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.deepEqual(settings.env, {
    ENABLE_TOOL_SEARCH: "true",
    USER_VALUE: "kept"
  });
  const staleSettings = JSON.parse(readFileSync(staleSettingsFile, "utf8"));
  assert.deepEqual(staleSettings.env, {
    ENABLE_TOOL_SEARCH: "true",
    USER_VALUE: "old-kept"
  });
});

test("profile service restores managed global Claude settings when only CCR-scoped Claude profiles are active", () => {
  const previousHome = process.env.HOME;
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-profile-home-"));
  process.env.HOME = home;
  try {
    const settingsFile = path.join(home, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    const originalSettings = {
      env: {
        USER_VALUE: "kept"
      },
      theme: "dark"
    };
    writeFileSync(`${settingsFile}.ccr-backup-2026-01-01T00-00-00-000Z`, `${JSON.stringify(originalSettings, null, 2)}\n`);
    writeFileSync(settingsFile, `${JSON.stringify({
      apiKeyHelper: "/tmp/ccr-claude-code-api-key-claude-code",
      env: {
        ANTHROPIC_API_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_MODEL: "Fusion/GLM-5.2V",
        CLAUDE_AGENT_API_BASE_URL: "http://127.0.0.1:3456"
      }
    }, null, 2)}\n`);

    const statuses = restoreInactiveGlobalProfileConfigs([
      {
        agent: "claude-code",
        enabled: true,
        env: { CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1" },
        id: "claude-code-2",
        model: "Fusion/kimisearch",
        name: "Claude Code",
        scope: "ccr",
        settingsFile: "~/.claude/settings.json",
        smallFastModel: "",
        surface: "auto"
      }
    ]);

    const restored = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(statuses.length, 1);
    assert.equal(statuses[0].client, "claude-code");
    assert.equal(statuses[0].ok, true);
    assert.equal(restored.env.USER_VALUE, "kept");
    assert.equal(restored.env.ANTHROPIC_MODEL, undefined);
    assert.equal(restored.env.CCR_CLAUDE_CODE_MODEL, undefined);
    assert.equal(restored.env.CODEXL_CLAUDE_CODE_MODEL, undefined);
  } finally {
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    rmSync(home, { force: true, recursive: true });
  }
});

test("profile service keeps managed global Claude settings when a global Claude profile is active", () => {
  const previousHome = process.env.HOME;
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-profile-home-"));
  process.env.HOME = home;
  try {
    const settingsFile = path.join(home, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, `${JSON.stringify({
      apiKeyHelper: "/tmp/ccr-claude-code-api-key-claude-code",
      env: {
        ANTHROPIC_API_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_MODEL: "Fusion/GLM-5.2V",
        CLAUDE_AGENT_API_BASE_URL: "http://127.0.0.1:3456"
      }
    }, null, 2)}\n`);

    const statuses = restoreInactiveGlobalProfileConfigs([
      {
        agent: "claude-code",
        enabled: true,
        env: {},
        id: "claude-code",
        model: "Fusion/GLM-5.2V",
        name: "Claude Code",
        scope: "global",
        settingsFile: "~/.claude/settings.json",
        smallFastModel: "",
        surface: "auto"
      }
    ]);

    const current = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(statuses.length, 0);
    assert.equal(current.env.ANTHROPIC_MODEL, "Fusion/GLM-5.2V");
  } finally {
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    rmSync(home, { force: true, recursive: true });
  }
});

test("profile service restores global agent configs on exit", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-global-profile-exit-"));
  try {
    const claudeFile = path.join(root, "claude", "settings.json");
    const codexFile = path.join(root, "codex", "config.toml");
    const openCodeFile = path.join(root, "opencode", "opencode.jsonc");
    const zcodeFile = path.join(root, "zcode", "cli", "config.json");
    const zcodeRoot = path.dirname(path.dirname(zcodeFile));
    const zcodeV2File = path.join(zcodeRoot, "v2", "config.json");
    const zcodeCacheFile = path.join(zcodeRoot, "v2", "bots-model-cache.v2.json");
    const files = [claudeFile, codexFile, openCodeFile, zcodeFile, zcodeV2File, zcodeCacheFile];
    const originals = new Map(files.map((file, index) => [file, `original-${index}\n`]));
    const latestSnapshots = new Map(files.map((file, index) => [file, `latest-${index}\n`]));

    for (const [file, original] of originals) {
      mkdirSync(path.dirname(file), { recursive: true });
      if (file === zcodeCacheFile) {
        writeFileSync(`${file}.ccr-original-missing`, "");
      } else {
        writeFileSync(`${file}.ccr-original`, original);
      }
      writeFileSync(`${file}.ccr-backup-2026-07-11T00-00-00-000Z`, latestSnapshots.get(file));
    }
    writeFileSync(claudeFile, `${JSON.stringify({
      apiKeyHelper: "ccr-claude-code-api-key-test",
      env: {
        ANTHROPIC_API_BASE_URL: "http://127.0.0.1:3456",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:3456",
        CLAUDE_AGENT_API_BASE_URL: "http://127.0.0.1:3456"
      }
    })}\n`);
    writeFileSync(codexFile, "# BEGIN CCR managed profile\nmodel = \"test\"\n# END CCR managed profile\n");
    writeFileSync(openCodeFile, `${JSON.stringify({
      model: "claude-code-router/test",
      provider: {
        "claude-code-router": {
          options: { headers: { "x-ccr-client": "opencode" } }
        }
      }
    })}\n`);
    for (const file of [zcodeFile, zcodeV2File]) {
      writeFileSync(file, `${JSON.stringify({ provider: { "claude-code-router": {} } })}\n`);
    }
    writeFileSync(zcodeCacheFile, `${JSON.stringify({ providers: [{ id: "claude-code-router" }] })}\n`);

    const statuses = restoreGlobalProfileConfigsOnExit([
      {
        agent: "claude-code", enabled: true, env: {}, id: "claude", model: "test", name: "Claude",
        scope: "global", settingsFile: claudeFile, smallFastModel: "", surface: "cli"
      },
      {
        agent: "codex", configFile: codexFile, enabled: true, env: {}, id: "codex", model: "test", name: "Codex",
        providerId: "claude-code-router", scope: "global", surface: "cli"
      },
      {
        agent: "opencode", configFile: openCodeFile, enabled: true, env: {}, id: "opencode", model: "test", name: "OpenCode",
        providerId: "claude-code-router", scope: "global", surface: "auto"
      },
      {
        agent: "zcode", configFile: zcodeFile, enabled: true, env: {}, id: "zcode", model: "test", name: "ZCode",
        providerId: "claude-code-router", scope: "global", surface: "app"
      }
    ], { manageMarker: false });

    assert.equal(statuses.length, 4);
    assert.equal(statuses.every((status) => status.ok), true);
    for (const [file, latest] of latestSnapshots) {
      assert.equal(readFileSync(file, "utf8"), latest);
    }

    writeFileSync(codexFile, "# BEGIN CCR managed profile\nmodel = \"test\"\n# END CCR managed profile\n");
    writeFileSync(openCodeFile, `${JSON.stringify({
      provider: { "claude-code-router": { options: { headers: { "x-ccr-client": "opencode" } } } }
    })}\n`);
    for (const file of [zcodeFile, zcodeV2File]) {
      writeFileSync(file, `${JSON.stringify({ provider: { "claude-code-router": {} } })}\n`);
    }
    writeFileSync(zcodeCacheFile, `${JSON.stringify({ providers: [{ id: "claude-code-router" }] })}\n`);
    const inactiveStatuses = restoreInactiveGlobalProfileConfigs([
      {
        agent: "codex", configFile: codexFile, enabled: false, env: {}, id: "codex", model: "test", name: "Codex",
        providerId: "claude-code-router", scope: "ccr", surface: "cli"
      },
      {
        agent: "opencode", configFile: openCodeFile, enabled: false, env: {}, id: "opencode", model: "test", name: "OpenCode",
        providerId: "claude-code-router", scope: "global", surface: "auto"
      },
      {
        agent: "zcode", configFile: zcodeFile, enabled: false, env: {}, id: "zcode", model: "test", name: "ZCode",
        providerId: "claude-code-router", scope: "ccr", surface: "app"
      }
    ]);
    assert.equal(inactiveStatuses.filter((status) => status.client === "codex").length, 1);
    assert.equal(inactiveStatuses.filter((status) => status.client === "opencode").length, 1);
    assert.equal(inactiveStatuses.filter((status) => status.client === "zcode").length, 3);
    for (const [file, latest] of latestSnapshots) {
      if (file !== claudeFile) {
        assert.equal(readFileSync(file, "utf8"), latest);
      }
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("profile service invalidates Claude gateway model discovery cache only when the discovery payload changes", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "claude-model-discovery-cache";
  const settingsFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "settings.json");
  const gatewayCacheFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "cache", "gateway-models.json");
  const fingerprintFile = path.join(CONFIGDIR, "claude-model-discovery-fingerprint.json");
  rmSync(fingerprintFile, { force: true });

  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["alpha", "beta"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.APIKEY = "ccr-claude-model-discovery-cache-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-claude-model-discovery-cache-test",
      name: "Profile: Claude Model Discovery Cache Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "claude-code",
      availableModels: ["Provider/alpha"],
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/alpha",
      name: "Claude Code",
      scope: "ccr",
      settingsFile,
      smallFastModel: "",
      surface: "cli"
    }
  ];

  mkdirSync(path.dirname(gatewayCacheFile), { recursive: true });
  writeFileSync(gatewayCacheFile, `{"baseUrl":"http://127.0.0.1:${config.gateway.port}","fetchedAt":1,"models":[]}`);

  await applyProfileFixture(config);
  assert.equal(existsSync(gatewayCacheFile), false);

  writeFileSync(gatewayCacheFile, "{}");
  await applyProfileFixture(config);
  assert.equal(existsSync(gatewayCacheFile), true, "unchanged allowlist must not invalidate the cache");

  config.Providers[0].modelMetadata = { alpha: { contextWindow: 400000 } };
  await applyProfileFixture(config);
  assert.equal(existsSync(gatewayCacheFile), false, "model metadata change must invalidate the cache even with an unchanged allowlist");

  writeFileSync(gatewayCacheFile, "{}");
  config.profile.profiles[0].availableModels = ["Provider/alpha", "Provider/beta"];
  await applyProfileFixture(config);
  assert.equal(existsSync(gatewayCacheFile), false, "allowlist change must invalidate the cache");

  rmSync(fingerprintFile, { force: true });
});

test("profile service reports a failed model discovery cache invalidation without aborting the remaining profiles", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "claude-model-discovery-cache-failure";
  const followingProfileId = "codex-after-claude-failure";
  const settingsFile = path.join(CONFIGDIR, "profiles", profileId, "claude", "settings.json");
  const codexConfigFile = path.join(CONFIGDIR, "profiles", followingProfileId, "codex", "config.toml");
  const fingerprintFile = path.join(CONFIGDIR, "claude-model-discovery-fingerprint.json");
  rmSync(fingerprintFile, { force: true, recursive: true });
  mkdirSync(fingerprintFile, { recursive: true });

  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["alpha"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.APIKEY = "ccr-claude-model-discovery-cache-failure-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-claude-model-discovery-cache-failure-test",
      name: "Profile: Claude Model Discovery Cache Failure Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "claude-code",
      availableModels: ["Provider/alpha"],
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/alpha",
      name: "Claude Code",
      scope: "ccr",
      settingsFile,
      smallFastModel: "",
      surface: "cli"
    },
    {
      agent: "codex",
      availableModels: ["Provider/alpha"],
      configFile: codexConfigFile,
      enabled: true,
      env: {},
      id: followingProfileId,
      model: "Provider/alpha",
      name: "Codex",
      scope: "ccr",
      smallFastModel: "",
      surface: "cli"
    }
  ];

  try {
    const result = await applyProfileFixture(config);
    const claudeStatus = result.clients.find((client) => client.client === "claude-code");
    assert.equal(claudeStatus?.ok, false, "a failed cache invalidation must be reported as a contained Claude Code error");
    assert.ok(result.clients.some((client) => client.client === "codex"), "profiles after the failing one must still be applied");
  } finally {
    rmSync(fingerprintFile, { force: true, recursive: true });
  }
});

test("profile service writes a Droid CLI settings file and wrapper that points inference to CCR", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const profileId = "droid-gateway-test";
  const config = createDefaultAppConfig();
  config.Providers = [
    {
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model", "fast", "extra"],
      name: "Provider"
    }
  ];
  config.preferredProvider = "Provider";
  config.APIKEY = "ccr-droid-profile-test";
  config.APIKEYS = [
    {
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-droid-profile-test",
      name: "Profile: Droid Gateway Test"
    }
  ];
  config.profile.profiles = [
    {
      agent: "droid",
      availableModels: ["Provider/fast"],
      enabled: true,
      env: {
        CCR_DROID_BIN: "/custom/bin/droid",
        CCR_PROFILE_SURFACE: "app",
        USER_VALUE: "kept"
      },
      id: profileId,
      model: "Provider/model",
      name: "Droid Gateway Test",
      scope: "ccr",
      surface: "cli"
    }
  ];

  const result = await applyProfileFixture(config);
  assert.equal(result.clients.length, 1);
  assert.equal(result.clients[0].client, "droid");
  assert.equal(result.clients[0].ok, true);

  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  const settingsFile = path.join(CONFIGDIR, "profiles", profileId, "droid", "settings.json");
  const wrapperFile = path.join(CONFIGDIR, "bin", `ccr-droid-wrapper-${profileId}${commandExtension}`);
  assert.equal(result.clients[0].path, settingsFile);
  const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.match(settings.model, /^custom:ccr-/);
  assert.deepEqual(settings.customModels.map((entry) => entry.model), ["Provider/model", "Provider/fast"]);
  const entry = settings.customModels[0];
  assert.equal(entry.id, settings.model);
  assert.equal(entry.baseUrl, `http://127.0.0.1:${config.gateway.port}`);
  assert.equal(entry.provider, "anthropic");
  assert.equal(entry.authMode, "bearer");
  assert.equal(entry.apiKey, "ccr-droid-profile-test");
  if (process.platform !== "win32") {
    assert.equal(statSync(settingsFile).mode & 0o777, 0o600);
    assert.equal(statSync(path.dirname(settingsFile)).mode & 0o777, 0o700);
  }

  const wrapper = readFileSync(wrapperFile, "utf8");
  assert.match(wrapper, /USER_VALUE.*kept/);
  assert.match(wrapper, /NO_PROXY.*127\.0\.0\.1,localhost,::1/);
  assert.match(wrapper, /CCR_PROFILE_SURFACE=cli/);
  assert.match(wrapper, /--settings .*profiles.*droid-gateway-test.*droid.*settings\.json/);
  assert.equal(wrapper.includes("CCR_PROFILE_SURFACE=app"), false);
  if (process.platform !== "win32") {
    assert.match(wrapper, /export CCR_DROID_BIN=.*\/custom\/bin\/droid/);
    assert.match(wrapper, /exec "\$\{CCR_DROID_BIN:-droid\}"/);
    assert.match(wrapper, /"\$@"/);
  }

  const second = await applyProfileFixture(config);
  assert.equal(second.clients[0].ok, true);
  assert.match(second.clients[0].message, /already matches CCR/);
});

test("profile service merges Droid system-default settings and restores only CCR entries on disable and removal", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const previousHome = process.env.HOME;
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-home-"));
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  const profileId = "droid-global-test";
  try {
    process.env.HOME = home;
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(home, ".factory", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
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
    writeFileSync(settingsFile, original);

    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-droid-global-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-profile-droid-global-test",
      name: "Profile: Droid Global Test"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.preferredProvider = "Provider";
    const profile = {
      agent: "droid",
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/model",
      name: "Droid Global Test",
      scope: "global",
      surface: "cli"
    };
    config.profile.profiles = [profile];

    const result = await applyProfileFixture(config);
    const status = result.clients.find((client) => client.client === "droid");
    assert.equal(status?.ok, true);
    assert.equal(status?.path, settingsFile);
    const merged = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(merged.logoAnimation, "off");
    assert.equal(merged.remoteAccessEnabled, true);
    assert.equal(merged.customModels[0].id, "custom:user-model");
    assert.equal(merged.customModels.some((entry) => entry.id.startsWith("custom:ccr-")), true);
    assert.match(merged.model, /^custom:ccr-/);
    assert.equal(readFileSync(`${settingsFile}.ccr-original`, "utf8"), original);

    merged.trustedFolders["/Users/test/project"] = { trustedAt: "2026-01-02T00:00:00.000Z" };
    merged.customModels.splice(1, 0, { id: "custom:user-2", model: "user-model-2" });
    writeFileSync(settingsFile, `${JSON.stringify(merged, null, 2)}\n`);

    config.profile.profiles = [{ ...profile, enabled: false }];
    const disabled = await applyProfileFixture(config);
    assert.equal(disabled.clients.some((client) => client.client === "droid" && client.ok), true);
    const restored = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(restored.model, "user-model");
    assert.equal(restored.trustedFolders["/Users/test/project"].trustedAt, "2026-01-02T00:00:00.000Z");
    assert.equal(restored.customModels.some((entry) => entry.id.startsWith("custom:ccr-")), false);
    assert.deepEqual(restored.customModels.map((entry) => entry.id), ["custom:user-model", "custom:user-2"]);

    writeFileSync(settingsFile, original);
    rmSync(`${settingsFile}.ccr-original`, { force: true });
    for (const entry of readdirSync(path.dirname(settingsFile)).filter((name) => name.startsWith("settings.json.ccr-backup-"))) {
      rmSync(path.join(path.dirname(settingsFile), entry), { force: true });
    }
    config.profile.profiles = [profile];
    await applyProfileFixture(config);
    assert.match(JSON.parse(readFileSync(settingsFile, "utf8")).model, /^custom:ccr-/);
    config.profile.profiles = [];
    const removed = await applyProfileFixture(config);
    assert.equal(removed.clients.some((client) => client.client === "droid" && client.ok), true);
    const afterRemoval = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(afterRemoval.model, "user-model");
    assert.equal(afterRemoval.customModels.some((entry) => entry.id.startsWith("custom:ccr-")), false);
    assert.equal(afterRemoval.customModels[0].id, "custom:user-model");
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    rmSync(home, { force: true, recursive: true });
  }
});

test("profile service deletes a Droid system-default settings file that CCR created when the last profile is removed", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const previousHome = process.env.HOME;
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-created-home-"));
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  const profileId = "droid-created-test";
  try {
    process.env.HOME = home;
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(home, ".factory", "settings.json");
    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-droid-created-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-profile-droid-created-test",
      name: "Profile: Droid Created Test"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.preferredProvider = "Provider";
    config.profile.profiles = [{
      agent: "droid",
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/model",
      name: "Droid Created Test",
      scope: "global",
      surface: "cli"
    }];

    await applyProfileFixture(config);
    assert.equal(existsSync(settingsFile), true);
    assert.equal(existsSync(`${settingsFile}.ccr-original-missing`), true);

    config.profile.profiles = [];
    await applyProfileFixture(config);
    assert.equal(existsSync(settingsFile), false);
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    rmSync(home, { force: true, recursive: true });
  }
});

test("profile service does not overwrite invalid global Droid settings JSON", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const previousHome = process.env.HOME;
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-invalid-home-"));
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  const profileId = "droid-invalid-settings";
  try {
    process.env.HOME = home;
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(home, ".factory", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    const invalidContent = "{\n  \"customModels\": [\n";
    writeFileSync(settingsFile, invalidContent);

    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-droid-invalid-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-profile-droid-invalid-test",
      name: "Profile: Droid Invalid Settings"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [{
      agent: "droid",
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/model",
      name: "Droid Invalid Settings",
      scope: "global",
      surface: "cli"
    }];

    const result = await applyProfileFixture(config);
    const status = result.clients.find((client) => client.client === "droid");
    assert.equal(status?.ok, false);
    assert.match(status?.message ?? "", /not valid JSON/);
    assert.equal(readFileSync(settingsFile, "utf8"), invalidContent);
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    rmSync(home, { force: true, recursive: true });
  }
});

test("profile service recovers a Droid system-default profile without losing user edits", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const previousHome = process.env.HOME;
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-droid-recover-home-"));
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  const profileId = "droid-recover-test";
  try {
    process.env.HOME = home;
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(home, ".factory", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    const original = `${JSON.stringify({
      logoAnimation: "off",
      model: "user-model",
      customModels: [{ id: "custom:user-model", model: "user-model" }]
    }, null, 2)}\n`;
    writeFileSync(settingsFile, original);

    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-droid-recover-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-profile-droid-recover-test",
      name: "Profile: Droid Recover Test"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.preferredProvider = "Provider";
    config.profile.profiles = [{
      agent: "droid",
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/model",
      name: "Droid Recover Test",
      scope: "global",
      surface: "cli"
    }];
    await replacePersistedAppConfig(config);
    await applyProfileFixture(config);

    const merged = JSON.parse(readFileSync(settingsFile, "utf8"));
    merged.trustedFolders = { "/Users/test/project": { trustedAt: "2026-01-02T00:00:00.000Z" } };
    merged.customModels.splice(1, 0, { id: "custom:user-2", model: "user-model-2" });
    writeFileSync(settingsFile, `${JSON.stringify(merged, null, 2)}\n`);

    const recovered = await recoverGlobalAgentProfile(profileId);
    assert.equal(recovered.status.ok, true);
    assert.equal(recovered.status.client, "droid");
    assert.equal(recovered.config.profile.profiles.find((profile) => profile.id === profileId)?.enabled, false);
    const restored = JSON.parse(readFileSync(settingsFile, "utf8"));
    assert.equal(restored.model, "user-model");
    assert.equal(restored.trustedFolders["/Users/test/project"].trustedAt, "2026-01-02T00:00:00.000Z");
    assert.equal(restored.customModels.some((entry) => entry.id.startsWith("custom:ccr-")), false);
    assert.deepEqual(restored.customModels.map((entry) => entry.id), ["custom:user-model", "custom:user-2"]);
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    rmSync(home, { force: true, recursive: true });
  }
});

// Profile application reads credentials from their authoritative store. Persist
// each fixture explicitly; config snapshots are no longer credential updates.
async function applyProfileFixture(config, options) {
  await replacePersistedApiKeys(config.APIKEYS ?? []);
  return applyProfileConfig(config, options);
}

test("profile service keeps a default ~/.claude profile on Claude Code's own global config file", { skip: !process.env.CCR_INTERNAL_HOME_DIR }, async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-claude-default-home-"));
  const previousHome = process.env.HOME;
  const takeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
  const profileId = "default-home-claude-code";
  const commandExtension = process.platform === "win32" ? ".cmd" : "";
  try {
    process.env.HOME = home;
    assert.equal(os.homedir(), home);
    rmSync(takeoverFile, { force: true });
    const settingsFile = path.join(home, ".claude", "settings.json");
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, "{}\n");
    writeFileSync(path.join(home, ".claude.json"), `${JSON.stringify({ hasCompletedOnboarding: true }, null, 2)}\n`);

    const config = createDefaultAppConfig();
    config.APIKEY = "ccr-profile-default-home-test";
    config.APIKEYS = [{
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `profile:${profileId}`,
      key: "ccr-profile-default-home-test",
      name: "Profile: Claude Code"
    }];
    config.Providers = [{
      api_base_url: "https://example.test/v1",
      api_key: "provider-key",
      models: ["model"],
      name: "Provider"
    }];
    config.profile.profiles = [{
      agent: "claude-code",
      enabled: true,
      env: {},
      id: profileId,
      model: "Provider/model",
      name: "Claude Code",
      scope: "global",
      settingsFile: "~/.claude/settings.json",
      smallFastModel: "",
      surface: "auto"
    }];

    const result = await applyProfileFixture(config);
    assert.equal(result.clients.some((client) => client.client === "claude-code" && client.ok), true);

    const wrapperContent = readFileSync(path.join(CONFIGDIR, "bin", `ccr-claude-code-wrapper-${profileId}${commandExtension}`), "utf8");
    if (process.platform === "win32") {
      assert.match(wrapperContent, /^set CLAUDE_CONFIG_DIR=\r?$/m);
    } else {
      assert.match(wrapperContent, /^unset CLAUDE_CONFIG_DIR$/m);
      assert.doesNotMatch(wrapperContent, /export CLAUDE_CONFIG_DIR=/);
    }

    const globalConfig = JSON.parse(readFileSync(path.join(home, ".claude.json"), "utf8"));
    assert.equal(globalConfig.hasCompletedOnboarding, true);
    assert.equal(typeof globalConfig.autoCompactWindowsCache, "object");
    assert.equal(existsSync(path.join(home, ".claude", ".claude.json")), false);
  } finally {
    restoreGlobalProfileConfigsOnExit([], { manageMarker: true });
    rmSync(takeoverFile, { force: true });
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    rmSync(home, { force: true, recursive: true });
  }
});
