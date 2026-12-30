import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildTokenOutline, sessionLabels } from "@miwu/core/observability/session-outline.ts";
import { withLocalSessionTitles } from "@miwu/core/observability/session-titles.ts";

const usage = { provider: "local", model: "test", promptTokens: 137318, createdAt: "2026-01-01" };

test("Responses outline classifies instructions and compaction and reconciles tool output", () => {
  const payload = {
    instructions: "Be helpful", tools: [{ type: "function", name: "Read" }], reasoning: { effort: "high" },
    input: [
      { role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions" }] },
      { role: "developer", content: "<skills_instructions>review</skills_instructions>" },
      { role: "user", content: "分析代码" },
      { type: "reasoning", content: [{ type: "reasoning_text", text: "plan" }] },
      { role: "assistant", content: [{ type: "output_text", text: "Inspecting files" }] },
      { type: "compaction", encrypted_content: "opaque" },
      ...["Read", "Bash", "Read"].flatMap((name, i) => [
        { type: "function_call", call_id: "id" + i, name, arguments: "{}" },
        { type: "function_call_output", call_id: "id" + i, output: "line".repeat(1 + i) }
      ])
    ]
  };
  assert.equal(sessionLabels(payload).prompt, "分析代码");
  const outline = buildTokenOutline(payload, usage);
  assert.equal(outline.effort, "high");
  assert.ok(Object.values(outline.tokens).every(n => n > 0));
  assert.equal(Object.values(outline.tokens).reduce((a, b) => a + b), usage.promptTokens);
  assert.equal(outline.tools.reduce((n, tool) => n + tool.tokens, 0), outline.tokens.results);
  assert.deepEqual(outline.tools.map(t => [t.name, t.count]), [["Read", 2], ["Bash", 1]]);
  assert.equal(buildTokenOutline({ ...payload, previous_response_id: "prior" }, usage), undefined);
  assert.equal(buildTokenOutline(payload, { ...usage, promptTokens: 0 }).estimatedTotal, true);
});

test("local titles match agent and session, tolerate partial lines and preserve fallback labels", () => {
  const dir = mkdtempSync(join(tmpdir(), "miwu-titles-"));
  const { CODEX_HOME, CLAUDE_CONFIG_DIR } = process.env;
  try {
    process.env.CODEX_HOME = process.env.CLAUDE_CONFIG_DIR = dir;
    writeFileSync(join(dir, "session_index.jsonl"), '{"id":"abc","thread_name":"old"}\n{"id":"abc","thread_name":"new"}\n{');
    mkdirSync(join(dir, "projects", "project"), { recursive: true });
    writeFileSync(join(dir, "projects", "project", "abc.jsonl"), '{"sessionId":"abc","customTitle":"Claude title"}');
    const sessions = ["claude-code", "codex", "unknown"].map(agent => ({ agent, id: "abc", title: "fallback" }));
    const result = withLocalSessionTitles({ sessions, selectedSession: { session: sessions[0] } });
    assert.deepEqual(result.sessions.map(row => row.title), ["Claude title", "new", "fallback"]);
    assert.equal(result.selectedSession.session.title, "Claude title");
    assert.equal(sessions[0].title, "fallback");
  } finally {
    if (CODEX_HOME === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = CODEX_HOME;
    if (CLAUDE_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = CLAUDE_CONFIG_DIR;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Claude thinking, reply, and skill invocation occupy distinct categories", () => {
  const { tokens, tools } = buildTokenOutline({ messages: [
    { role: "assistant", content: [
      { type: "thinking", thinking: "plan" },
      { type: "text", text: "answer" },
      { type: "tool_use", name: "Skill", id: "s", input: { skill: "review" } }
    ] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "s", content: "review instructions" }] }
  ] }, usage);
  assert.deepEqual(Object.keys(tokens).filter(key => tokens[key]), ["skills", "assistant", "reasoning", "calls"]);
  assert.deepEqual(tools, []);
  assert.equal(tokens.skills + tokens.assistant + tokens.reasoning + tokens.calls, usage.promptTokens);
});

test("Chat Completions separates reasoning and SKILL.md reads without counting a null reply", () => {
  const { tokens, tools } = buildTokenOutline({ messages: [
    { role: "assistant", reasoning_content: "plan", content: null, tool_calls: [
      { type: "function", id: "s", function: { name: "Read", arguments: JSON.stringify({ file_path: "/skills/demo/SKILL.md" }) } },
      { type: "function", id: "r", function: { name: "Read", arguments: JSON.stringify({ file_path: "/README.md" }) } }
    ] },
    { role: "tool", tool_call_id: "s", content: "skill instructions" },
    { role: "tool", tool_call_id: "r", content: "project overview" }
  ] }, usage);
  assert.equal(tokens.assistant, 0);
  assert.ok(tokens.reasoning && tokens.calls && tokens.skills);
  assert.deepEqual(tools, [{ name: "Read", count: 1, tokens: tokens.results }]);
});

test("mixed skill and thinking tags leave surrounding instructions and reply intact", () => {
  const { tokens } = buildTokenOutline({ messages: [
    { role: "developer", content: "<skills_instructions>test</skills_instructions>more" },
    { role: "assistant", content: "<think>some reasoning</think>done" }
  ] }, { ...usage, promptTokens: 0 });
  assert.equal(tokens.instructions, 1);
  assert.equal(tokens.assistant, 1);
  assert.ok(tokens.skills && tokens.reasoning);
  assert.equal(sessionLabels({ input: [{ role: "user", content: "<skill>setup</skill>" }] }).prompt, undefined);
});

test("Gemini thought and function parts stay separate from text", () => {
  const { tokens } = buildTokenOutline({ contents: [
    { role: "model", parts: [{ thought: true, text: "plan" }, { functionCall: { name: "Read", args: {} } }] },
    { role: "user", parts: [{ functionResponse: { name: "Read", response: { ok: true } } }] }
  ] }, usage);
  assert.equal(tokens.assistant, 0);
  assert.ok(tokens.reasoning && tokens.calls && tokens.results);
});
