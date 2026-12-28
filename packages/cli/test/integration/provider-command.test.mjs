import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("add validates flags before writing and preserves explicit credentials and URL overrides", async () => {
  const home = mkdtempSync(path.join(process.env.MIWU_INTERNAL_HOME_DIR, "add-cli-"));
  Object.assign(process.env, { HOME: home, MIWU_INTERNAL_HOME_DIR: home,
    MIWU_INTERNAL_USER_DATA_DIR: path.join(home, "user"), MIWU_INTERNAL_APP_DATA_DIR: path.join(home, "app") });
  const { loadAppConfig } = await import("@miwu/core/config/config");
  const run = (args, input = "") => spawnSync(process.execPath, [".test-dist/cli/runtime/cli.js", ...args],
    { input, encoding: "utf8", env: process.env });
  const initial = await loadAppConfig();
  for (const args of [["--typo"], ["--key"], ["--url", "--key"], ["--for", "missing-agent"],
    ["--key", "one", "--key", "two"], ["--protocol", "unknown"], ["--url", "file:///example"]]) {
    const result = run(["add", "openai", ...args]);
    assert.notEqual(result.status, 0, args.join(" "));
    assert.equal((await loadAppConfig()).configRevision, initial.configRevision);
  }
  const result = run(["add", "openai", "--url", "https://router.example/v1", "--key", "sk-example", "--model", "one,two", "--for", "codex"]);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /sk-example/);
  const saved = await loadAppConfig();
  const provider = saved.Providers.at(-1);
  assert.equal(provider.api_base_url, "https://router.example/v1");
  assert.equal(provider.api_key, "sk-example");
  assert.deepEqual(provider.models, ["one", "two"]);
  assert.ok(saved.profile.profiles.some(p => p.agent === "codex" && p.model === provider.name + "/one"));
  const piped = run(["add", "--url", "https://other.example/v1", "--stdin"], "key-via-stdin\n");
  assert.equal(piped.status, 0, piped.stderr);
  assert.equal((await loadAppConfig()).Providers.at(-1).api_key, "key-via-stdin");
  const curl = run(["import-curl"], "curl https://third.example/v1/chat/completions -H 'Authorization: Bearer sk-curl' -d '{\"model\":\"one\"}'");
  assert.equal(curl.status, 0, curl.stderr);
  assert.equal((await loadAppConfig()).Providers.at(-1).api_key, "sk-curl");
});
