import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { invalidClaudeAgentField } from "@miwu/core/agents/claude-code/subagents.ts";
import { AgentSpecificSettings } from "@miwu/ui/pages/home/components/inspector/agent-settings.tsx";
import { ClaudeConfigEditorContent, parseClaudeConfigInputValue, updateEnvRows } from "@miwu/ui/pages/home/components/profiles.tsx";
import { appCopy, AppI18nContext } from "@miwu/ui/pages/home/shared/i18n.tsx";
import { createProfileDraft, createProfileDraftFromProfile, normalizeUnknownProfileItem, profileConfigFromDraft } from "@miwu/ui/pages/home/shared/profiles.ts";
import { validateProfileEnvRows } from "@miwu/ui/pages/home/shared/virtual-models.ts";
import type { ProfileConfig } from "@miwu/core/contracts/app.ts";

test("advanced controls follow client, scope and entry mode", () => {
  function html(agent: ProfileConfig["agent"], scope: ProfileConfig["scope"] = "miwu", surface?: ProfileConfig["surface"]) {
    const draft = createProfileDraft(agent);
    return renderToStaticMarkup(<AgentSpecificSettings draft={{ ...draft, scope, surface: surface ?? draft.surface }}
      modelValues={["test/model"]} onChange={() => {}} onCommit={() => {}} />);
  }
  assert.match(html("claude-code", "global"), /Claude settings file/);
  assert.doesNotMatch(html("claude-code", "miwu", "app"), /CLI executable|Claude settings file/);
  assert.match(html("codex", "global", "auto"), /Configuration directory.*Provider ID.*CLI executable.*MIWU_CODEX_REMOTE_CLI_AUTH_FILE/);
  assert.doesNotMatch(html("codex", "miwu", "cli"), /Remote CLI auth file|Configuration file/);
  assert.match(html("opencode"), /Provider ID.*MIWU_OPENCODE_BIN.*OPENCODE_DB/);
  assert.match(html("kilo"), /Provider ID.*MIWU_KILO_BIN.*KILO_TELEMETRY_LEVEL/);
  assert.match(html("kimi"), /MIWU_KIMI_SOURCE_HOME.*KIMI_DISABLE_TELEMETRY.*KIMI_CODE_CUSTOM_HEADERS.*textarea/);
  assert.match(html("grok"), /GROK_HOME.*GROK_SANDBOX.*GROK_MEMORY/);
  assert.match(html("pi"), /MIWU_PI_BIN.*PI_OFFLINE.*PI_IMAGE_PROTOCOL/);
  assert.match(html("antigravity"), /MIWU_AGY_BIN.*AGY_LLM_GATEWAY_TIER_FLASH_LITE/);
  for (const agent of ["workbuddy", "zcode"] as const) assert.match(html(agent, "global"), /Configuration file.*Provider ID.*Provider name/);
  assert.equal(html("claude-design"), "");
});

test("agent-specific values survive persistence, including paths and explicit false", () => {
  for (const agent of ["codex", "workbuddy", "zcode"] as const) {
    const profile = normalizeUnknownProfileItem({ agent, appPath: "/app", codexCliPath: "/cli", codexHome: "/home",
      model: "test/one", configFile: "/file", providerName: "Provider", providerId: "custom", surface: "auto",
      env: { EXTRA: "1" } }, 0)!;
    const result = profileConfigFromDraft(createProfileDraftFromProfile(profile), [], profile);
    for (const key of ["appPath", "codexCliPath", "codexHome", "configFile", "providerName", "providerId", "env"] as const) {
      assert.deepEqual(result[key], profile[key]);
    }
    assert.equal(result.appPath, "/app");
    assert.equal(result.codexCliPath, "/cli");
    assert.equal(result.codexHome, "/home");
  }
  const agents = { audit: { description: "Review code", prompt: "", maxTurns: 4, omitClaudeMd: true, effort: "high" } };
  const settings = { attribution: false, permissions: { allow: ["Read"] }, custom: { enabled: false } };
  const draft = createProfileDraft("claude-code");
  const rows = updateEnvRows(draft.envRows, "CLAUDE_CODE_SUBAGENT_EFFORT", "high");
  const profile = profileConfigFromDraft({ ...draft, claudeAgents: agents, claudeSettingsText: JSON.stringify(settings), envRows: rows }, []);
  const restored = createProfileDraftFromProfile(normalizeUnknownProfileItem(profile, 0)!);
  assert.deepEqual(restored.claudeAgents, agents);
  assert.deepEqual(JSON.parse(restored.claudeSettingsText), settings);
  assert.equal(updateEnvRows(rows, "CLAUDE_CODE_SUBAGENT_EFFORT", "low").length, rows.length);
  assert.equal(updateEnvRows(rows, "CLAUDE_CODE_SUBAGENT_EFFORT", "").length, draft.envRows.length);
  assert.equal(validateProfileEnvRows([...rows, rows[0]]), false);
});

test("Claude form respects managed scopes and distinguishes booleans, unions and clearing", () => {
  const html = renderToStaticMarkup(<AppI18nContext.Provider value={appCopy.zh}>
    <ClaudeConfigEditorContent catalog={require("@/generated/claude-code-config-options.json")} draft={createProfileDraft("claude-code")} onSave={() => {}} onCancel={() => {}} error="" />
  </AppI18nContext.Provider>);
  assert.match(html, /设置项.*环境变量.*子代理/);
  assert.match(html, /托管配置只能由管理员设置/);
  assert.doesNotMatch(html, /aria-label="deniedModels"/);
  assert.match(html, /aria-label="hooks"/);
  function parse(valueKind: string, value: string) {
    return parseClaudeConfigInputValue({ key: "example", valueKind }, value);
  }
  assert.deepEqual(parse("boolean", "false"), { ok: true, value: false });
  assert.deepEqual(parse("boolean", ""), { ok: true, value: undefined });
  assert.deepEqual(parse("string", '""'), { ok: true, value: "" });
  assert.deepEqual(parse("object-or-false", "false"), { ok: true, value: false });
  assert.deepEqual(parse("string-or-array", '["org"]'), { ok: true, value: ["org"] });
  assert.equal(parse("object", "[]").ok, false);
  assert.equal(parse("string-or-array", "[true]").ok, false);
  assert.equal(parse("integer", "0.1").ok, false);
});

test("CLI-specific subagents validate names and return a field path without echoing input", () => {
  const base = { description: "Review changes", prompt: "", model: "inherit", tools: ["Read"], background: false };
  assert.equal(invalidClaudeAgentField({ reviewer: base }), undefined);
  assert.equal(invalidClaudeAgentField({ "-bad": base }), "-bad");
  assert.equal(invalidClaudeAgentField({ reviewer: { description: "missing prompt" } }), "reviewer.prompt");
  for (const [field, value] of Object.entries({ effort: "bad", color: "red", maxTurns: 0, autoCompactWindow: 500, hooks: [] })) {
    assert.equal(invalidClaudeAgentField({ reviewer: { ...base, [field]: value } }), "reviewer." + field);
  }
});
