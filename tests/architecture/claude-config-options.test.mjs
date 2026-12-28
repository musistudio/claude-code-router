import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

test("Claude catalogs support compact tables, localized headings, nested types and removed entries", async () => {
  const { buildClaudeCodeConfigOptions } = await import(pathToFileURL(path.resolve("scripts/generate-claude-code-config-options.mjs")).href);
  const envEn = [
    "## Variables", "| Variable | Purpose |", "| :- | :- |",
    "| `MY_ENV` | Set to `1` for `one|two` |", "| `OLD_ENV` | Removed in v2.1.1 |",
    "## Other", "| Variable | Purpose |", "| --- | --- |", "| `UNRELATED` | Ignore |"
  ].join("\n");
  const settingsEn = [
    "### `hooks`", "Run a hook", "", "* **Type**: object containing an array of Boolean flags",
    "### `permissions.defaultMode`", "Default permission", "", '* **Type**: string, one of `"plan"` or `"default"`',
    "### `env`", "Set environment", "### `removed`", "> [!WARNING]", ">", "> Removed in v2.1.2",
    "## Global config settings", "### `globalOnly`", "Do not include"
  ].join("\n");
  const result = buildClaudeCodeConfigOptions({
    envEn, settingsEn,
    envZh: envEn.replace("Variables", "变量").replace("Variable", "变量").replace("Purpose", "用途").replace("Set to", "设置为"),
    settingsZh: settingsEn.replace("Run a hook", "执行钩子").replace("Global config settings", "全局配置设置")
  });
  assert.deepEqual(result.env.map(item => item.key), ["MY_ENV"]);
  assert.equal(result.env[0].description.zh, "设置为 1 for one|two");
  assert.equal(result.env[0].valueKind, "boolean-string");
  assert.deepEqual(result.settings.map(item => item.key), ["hooks", "permissions.defaultMode"]);
  assert.equal(result.settings[0].valueKind, "object");
  assert.equal(result.settings[0].description.zh, "执行钩子");
  assert.deepEqual(result.settings[1].path, ["permissions", "defaultMode"]);
  assert.deepEqual(result.settings[1].enumValues, ["plan", "default"]);
});

test("the offline Claude catalog includes current bilingual setting types and environment keys", () => {
  const catalog = JSON.parse(readFileSync("packages/ui/src/generated/claude-code-config-options.json", "utf8"));
  for (const items of [catalog.settings, catalog.env]) {
    assert.equal(new Set(items.map(item => item.key)).size, items.length);
    assert.ok(items.every(item => item.description.zh && item.description.en));
  }
  const settings = new Map(catalog.settings.map(item => [item.key, item]));
  assert.match(settings.get("hooks").description.zh, /[\u4e00-\u9fff]/);
  for (const key of ["hooks", "statusLine", "autoMode", "permissions", "modelSettings"]) {
    assert.equal(settings.get(key).valueKind, "object");
  }
  assert.equal(settings.get("attribution").valueKind, "object-or-false");
  assert.deepEqual(settings.get("permissions.disableBypassPermissionsMode").enumValues, ["disable"]);
  assert.deepEqual(settings.get("sandbox.filesystem.ask").path, ["sandbox", "filesystem", "ask"]);
  assert.match(settings.get("deniedModels").scope, /^Managed/);
  assert.ok(!settings.has("env") && !settings.has("taskOutputMaxChars"));
  const env = new Map(catalog.env.map(item => [item.key, item]));
  assert.equal(env.get("CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS").valueKind, "number-string");
  assert.equal(env.get("CLAUDE_CODE_SUBAGENT_MODEL_FORCE").valueKind, "boolean-string");
  assert.deepEqual(env.get("CLAUDE_CODE_SUBAGENT_EFFORT").enumValues, ["low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(env.get("CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL").enumValues, ["5m", "1h"]);
  assert.equal(env.get("DEBUG").example, "1");
  assert.ok(env.has("CLAUDE_CODE_SUBAGENT_EFFORT") && !env.has("CLAUDE_CODE_MAX_SUBAGENTS_PER_SESSION"));
});
