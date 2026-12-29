import assert from "node:assert/strict";
import test from "node:test";
import { normalizeProviderModelDisplayLabel as label } from "@ccr/core/models/display-label.ts";

test("built-in family and version labels are consistent regardless of upstream spelling", () => {
  for (const raw of ["gpt-6.2-sol", "GPT-6.2 Sol", "GPT 6.2 Sol", "GPT Sol 6.2", "OpenAI: GPT-6.2 Sol"]) {
    assert.equal(label(raw), "GPT Sol 6.2", raw);
  }
  assert.equal(label("GPT 6.2 Sol Healthcare"), "GPT Sol 6.2 Healthcare");
  assert.equal(label("gpt-5.6-sol (360)"), "GPT Sol 5.6 (360)");
  assert.equal(label("gpt_6.3_astra"), "GPT Astra 6.3");
  assert.equal(label("claude-opus-5-6"), "Claude Opus 5.6");
  assert.equal(label("Anthropic: Claude Haiku 4 5 20251001"), "Claude Haiku 4.5 20251001");
  assert.equal(label("gpt-image-2.6 (Codex)"), "GPT Image 2.6 (Codex)");
  assert.equal(label("claude-oai-6.2-astra"), "Claude Astra 6.2");
  assert.equal(label("GPT Solstice 6.2"), "GPT Solstice 6.2");
});

test("raw slugs get readable names while a user-supplied label can be preserved", () => {
  assert.equal(label("qwen4-35b-a3b", { humanize: true }), "Qwen4 35B A3B");
  assert.equal(label("gemini-4-helium", { humanize: true }), "Gemini 4 Helium");
  assert.equal(label("~glm-latest", { humanize: true }), "GLM Latest (Alias)");
  assert.equal(label("deepseek-v4-flash (Alias)", { humanize: true }), "DeepSeek V4 Flash (Alias)");
  assert.equal(label("~glm__latest (Preview)", { humanize: true }), "GLM Latest (Preview)");
  assert.equal(label("glm__latest!", { humanize: true }), "glm__latest!");
  assert.equal(label("my-internal-label"), "my-internal-label");
});
