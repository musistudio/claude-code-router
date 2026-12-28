import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildCodexModelCatalog } from "@miwu/core/agents/codex/model-catalog.ts";
import { webFixture, page, antigravityProfile } from "./server-tools-fixture.mjs";

for (const client of ["claude", "codex"]) {
  test(client + " uses hosted web search through a function-only model", {
    skip: process.env.TEST_LOCAL_SEARCH_CLI !== "1", timeout: 40000
  }, async t => {
    const dir = mkdtempSync(join(tmpdir(), "miwu-web-" + client + "-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    let initiated = false;
    const { url, calls, searches } = await webFixture(t, (body, n) => {
      if (client === "codex") return [
        ["miwu_web_search", { query: "project release" }],
        ["miwu_image_search", { query: "release photo" }],
        ["miwu_find_in_page", { url: page, pattern: "873" }]
      ][n - 1] ?? [];
      const names = (body.tools ?? []).map(tool => tool.function?.name);
      if (JSON.stringify(body.messages).includes("news-42")) return [];
      if (names.includes("miwu_web_search")) return ["miwu_web_search", { query: "project release" }];
      if (names.includes("ToolSearch") && !names.includes("WebSearch") && !initiated)
        return ["ToolSearch", { query: "select:WebSearch" }];
      if (names.includes("WebSearch") && !initiated) {
        initiated = true;
        return ["WebSearch", { query: "project release" }];
      }
      return [];
    }, client === "codex");
    const env = {
      PATH: process.env.PATH, HOME: dir, CODEX_HOME: dir, CLAUDE_CONFIG_DIR: dir,
      ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: "test-miwu", TEST_TOKEN: "test-miwu",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1"
    };
    const catalog = buildCodexModelCatalog({ toolHub: { serverTools: { mode: "auto", webSearch: { provider: "tavily" } } },
      Providers: [{ name: "mock", type: "openai_chat_completions", models: ["third"], modelMetadata: {
        third: { capabilities: { imageInput: false } } } }] }, "mock/third");
    writeFileSync(join(dir, "catalog.json"), JSON.stringify(catalog));
    writeFileSync(join(dir, "config.toml"), `model_provider="mock"
model="mock/third"
model_catalog_json=${JSON.stringify(join(dir, "catalog.json"))}
web_search="live"
[model_providers.mock]
name="mock"
base_url="${url}/v1"
wire_api="responses"
env_key="TEST_TOKEN"
request_max_retries=0
stream_max_retries=0
`);
    const prompt = "Search the web for project release";
    const args = client === "claude"
      ? ["-p", prompt, "--model", "claude-sonnet-4-6", "--strict-mcp-config",
        "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands",
        "--allowedTools", "WebSearch", "--max-turns", "4"]
      : ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", prompt];
    const child = spawn(client, args, { env, cwd: dir, stdio: ["ignore", "pipe", "pipe"], timeout: 25000 });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => output += chunk);
    const [status] = await once(child, "close");
    const trace = JSON.stringify(calls.map(body => (body.tools ?? []).map(t => t.function?.name))) + " " + output.slice(-1000);
    assert.equal(status, 0, trace);
    assert.equal(searches.length, client === "codex" ? 3 : 1, trace);
    if (client === "codex") {
      assert.ok(calls[0].tools.some(t => t.function.name === "miwu_image_search"));
      assert.match(JSON.stringify(calls.at(-1).messages), /Photo 42/);
      assert.match(JSON.stringify(calls.at(-1).messages), /page-873/);
    }
    assert.ok(calls.some(body => JSON.stringify(body.messages).includes("news-42")), trace);
  });
}

test("Antigravity performs search_web via its authenticated search subrequest", {
  skip: process.env.TEST_LOCAL_SEARCH_CLI !== "1", timeout: 40000
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), "miwu-web-agy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { url, calls, searches } = await webFixture(t, (_, n) =>
    n <= 2 ? ["search_web", { query: n === 1 ? "project release" : "images: release photo", domain: "example.org" }] : [],
    false, false, antigravityProfile);
  const model = "mock/third";
  const env = { HOME: dir, TMPDIR: dir, PATH: process.env.PATH, AGY_LLM_GATEWAY_URL: url,
    AGY_LLM_GATEWAY_API_KEY: "test-agy", AGY_LLM_GATEWAY_WIRE_PROTOCOL: "openai",
    AGY_LLM_GATEWAY_HEADERS: JSON.stringify({ "x-miwu-client": "antigravity", "x-miwu-profile": "agy" }),
    AGY_LLM_GATEWAY_MODELS: model, AGY_LLM_GATEWAY_TIER_PRO: model, AGY_LLM_GATEWAY_TIER_FLASH: model,
    AGY_LLM_GATEWAY_TIER_FLASH_LITE: model };
  const child = spawn("agy", ["--no-server", "--print-timeout", "15s", "--print", "Search the web for project release"],
    { env, cwd: dir, stdio: ["ignore", "pipe", "pipe"], timeout: 25000 });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => output += chunk);
  const [status] = await once(child, "close");
  const trace = JSON.stringify({ count: calls.length, requests: searches.length, output: output.slice(-500) });
  assert.equal(status, 0, trace);
  assert.deepEqual(searches.map(item => item.query), ["project release site:example.org", "release photo site:example.org"], trace);
  assert.equal(searches[1].include_images, true);
  assert.equal(calls.length, 3);
  assert.match(JSON.stringify(calls[2].messages.filter(item => item.role === "tool")), /Photo 42/);
  assert.match(calls[0].tools.find(tool => tool.function.name === "search_web").function.description, /images:/);
  const result = calls[1].messages.find(item => item.role === "tool");
  assert.match(JSON.stringify(result), /news-42/);
  assert.doesNotMatch(JSON.stringify(result), /unrelated|test-search-secret/);
});
