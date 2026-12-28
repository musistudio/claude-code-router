import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("recipe CLI previews, explains, persists and reverses the documented examples", () => {
  const home = mkdtempSync(path.join(process.env.CCR_INTERNAL_HOME_DIR, "recipe-cli-"));
  const dir = path.join(home, ".claude-code-router");
  mkdirSync(dir);
  writeFileSync(path.join(dir, "config.json"), JSON.stringify({
    Providers: [{ name: "Local", models: ["one"], type: "openai_chat_completions", api_base_url: "https://example.org/v1" }]
  }));
  function run(args, input) {
    const result = spawnSync(process.execPath, [".test-dist/cli/runtime/cli.js", ...args], {
      input, encoding: "utf8", timeout: 15000,
      env: { ...process.env, HOME: home, CCR_INTERNAL_HOME_DIR: home,
        CCR_INTERNAL_USER_DATA_DIR: path.join(home, "user"), CCR_INTERNAL_APP_DATA_DIR: path.join(home, "app") }
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  assert.equal(run(["routing", "explain", "--history-id", "42"]).history.reason, "missing_or_incomplete_body");
  const file = "examples/recipes/coding.json";
  const bind = ["--bind", "primary=Local/one"];
  const plan = run(["config", "diff", file, ...bind]);
  const result = run(["routing", "explain", "-", "--recipe", file, ...bind], '{"model":"coding-demo","messages":[]}');
  assert.equal(result.model, "Local/one");
  assert.equal(result.reason, "rule:coding-alias");
  for (const endpoint of ["/v1/responses", "/v1/chat/completions", "/v1beta/models/coding-demo:generateContent", "/v1beta/interactions"]) {
    const result = run(["routing", "explain", "-", "--recipe", file, "--path", endpoint, ...bind],
      endpoint.includes("generateContent") ? '{"contents":[]}' : '{"model":"coding-demo"}');
    assert.equal(result.path, endpoint);
    assert.equal(result.model, "Local/one");
  }
  const change = run(["recipe", "apply", file, ...bind, "--token", plan.token]);
  assert.equal(run(["capabilities"]).undo, change.revision);
  const portable = run(["recipe", "export", "routing", "coding-alias"]);
  assert.equal(portable.inputs.model1.type, "model");
  assert.equal(run(["config", "rollback", "--token", change.revision]).restored, true);
  const composite = "examples/recipes/codex-review.json";
  const preview = run(["recipe", "preview", composite, ...bind]);
  const applied = run(["recipe", "apply", composite, ...bind, "--token", preview.token]);
  const after = run(["capabilities"]);
  assert.ok(after.profiles.includes("codex-review"));
  assert.ok(after.models.includes("Fusion/review"));
  assert.equal(after.undo, applied.revision);
  run(["config", "rollback", "--token", applied.revision]);
  const restored = run(["capabilities"]);
  assert.ok(!restored.profiles.includes("codex-review"));
  assert.deepEqual(restored.routing, []);
  assert.equal(restored.undo, undefined);
});
