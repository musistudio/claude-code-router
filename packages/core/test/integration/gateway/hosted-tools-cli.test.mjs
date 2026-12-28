import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { toolHubClaudeCodeMcpConfig, directMcpServers } from "@miwu/core/mcp/toolhub-config.ts";
import { syncAntigravityTools } from "@miwu/core/agents/antigravity/mcp.ts";
import { hosted } from "./hosted-tools-fixture.mjs";

for (const client of ["agy", "claude", "codex"]) test(client + " can discover managed image tools on the local gateway", {
  skip: process.env.TEST_LOCAL_SEARCH_CLI !== "1", timeout: 40000
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), "miwu-mcp-" + client + "-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const names = [];
  const messages = [];
  const { config, media, url } = await hosted(t, body => {
    const tools = (body.tools ?? []).map(tool => tool.function?.name);
    names.push(...tools);
    messages.push(JSON.stringify(body.messages));
    if (tools.includes("tool_search") && names.filter(name => name === "tool_search").length === 1)
      return ["tool_search", { query: "generate_image" }];
    return [];
  }, c => {
    c.toolHub.enabled = false;
    c.toolHub.serverTools.mode = "auto";
    c.toolHub.serverTools.webFetch = true;
  });
  const key = "test-" + (client === "agy" ? "antigravity" : client === "claude" ? "claude-code" : client);
  const model = "mock/third";
  const env = {
    PATH: process.env.PATH, HOME: dir, TMPDIR: dir, CODEX_HOME: dir, CLAUDE_CONFIG_DIR: dir, GEMINI_CLI_HOME: dir,
    AGY_LLM_GATEWAY_URL: url, AGY_LLM_GATEWAY_API_KEY: key, AGY_LLM_GATEWAY_WIRE_PROTOCOL: "openai",
    AGY_LLM_GATEWAY_MODELS: model, AGY_LLM_GATEWAY_TIER_PRO: model, AGY_LLM_GATEWAY_TIER_FLASH: model, AGY_LLM_GATEWAY_TIER_FLASH_LITE: model,
    ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: key, TEST_TOKEN: key, ENABLE_TOOL_SEARCH: "false",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1"
  };
  const prompt = "List available tools for generating and editing images.";
  let args;
  if (client === "agy") {
    syncAntigravityTools(dir, config, key);
    args = ["--no-server", "--print-timeout", "15s", "--print", prompt];
  } else if (client === "claude") {
    const mcp = toolHubClaudeCodeMcpConfig(config, { resolver: { apiKey: key } });
    args = ["-p", prompt, "--model", model, "--strict-mcp-config", "--mcp-config", JSON.stringify(mcp),
      "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands", "--max-turns", "3"];
  } else {
    const server = directMcpServers(config, key).find(s => s.name === "miwu-tools");
    writeFileSync(join(dir, "config.toml"), `model_provider="mock"
model="mock/third"
[model_providers.mock]
name="mock"
base_url="${url}/v1"
wire_api="responses"
env_key="TEST_TOKEN"
request_max_retries=0
stream_max_retries=0
[mcp_servers.miwu-tools]
url="${server.url}"
http_headers={Authorization="Bearer ${key}"}
`);
    args = ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", prompt];
  }
  const child = spawn(client, args, { env, cwd: dir, stdio: ["ignore", "pipe", "pipe"], timeout: 25000 });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => output += chunk);
  const [status] = await once(child, "close");
  const trace = JSON.stringify(names) + output.slice(-650);
  assert.equal(status, 0, trace);
  if (client === "agy") {
    assert.ok(names.includes("call_mcp_tool"), trace);
    const catalog = messages.join("").split("# miwu-tools").at(1)?.split("</mcp_servers>")[0];
    for (const tool of ["generate_image", "edit_image", "read_url_content", "lab__lookup"])
      assert.ok(catalog?.includes(tool), tool + " " + trace);
  } else {
    for (const tool of ["generate_image", "edit_image"])
      assert.ok(names.some(name => name?.includes(tool)), tool + " " + trace);
  }
  assert.equal(media.length, 0);
});
