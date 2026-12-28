import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fixture } from "./tool-search-fixture.mjs";

// Opt in with TEST_LOCAL_SEARCH_CLI=1 on machines with both clients installed.
// No account, existing user settings or external inference endpoint is needed.
const server = `
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const { id, method, params } = JSON.parse(line);
  if (id == null) return;
  let result = {};
  if (method === "initialize") {
    result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "issues", version: "1" } };
  } else if (method === "tools/list") {
    result.tools = Array.from({length: 32}, (_, i) => ({
      name: i ? "unused_" + i : "lookup_ticket", description: i ? "unused tool" : "lookup a ticket",
      annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {} }
    }));
  } else if (method === "tools/call" && params.name === "lookup_ticket") {
    result.content = [{ type: "text", text: "ticket-42" }];
  }
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
});
`;

for (const client of ["claude", "codex"]) {
  test(client + " discovers and runs the original MCP tool through a Chat provider", {
    skip: process.env.TEST_LOCAL_SEARCH_CLI !== "1", timeout: 40000
  }, async t => {
    const dir = mkdtempSync(join(tmpdir(), "miwu-search-" + client + "-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const script = join(dir, "mcp.cjs");
    writeFileSync(script, server);
    const backend = { command: process.execPath, args: [script] };
    const turns = [];
    const { url } = await fixture(t, body => {
      const names = (body.tools ?? []).map(tool => tool.function?.name);
      if (!names.length) return [];
      turns.push({ names, result: JSON.stringify(body.messages).includes("ticket-42") });
      if (turns.length === 1) {
        return [names.find(name => ["ToolSearch", "tool_search", "miwu_tool_search"].includes(name)), { query: "lookup_ticket" }];
      }
      return turns.length === 2 ? [names.find(name => name?.includes("lookup_ticket")), {}] : [];
    }, [{ ...backend, name: "issues", mode: "deferred", transport: "stdio" }]);

    const env = {
      PATH: process.env.PATH, HOME: dir, CODEX_HOME: dir, CLAUDE_CONFIG_DIR: dir,
      ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: "test-miwu", TEST_TOKEN: "test-miwu",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", ENABLE_TOOL_SEARCH: "true"
    };
    writeFileSync(join(dir, "config.toml"), `model_provider="mock"
model="gpt-5.4"
[model_providers.mock]
name="mock"
base_url="${url}/v1"
wire_api="responses"
env_key="TEST_TOKEN"
request_max_retries=0
stream_max_retries=0
[mcp_servers.issues]
command=${JSON.stringify(process.execPath)}
args=${JSON.stringify([script])}
cwd=${JSON.stringify(dir)}
`);
    const prompt = "Look up a ticket with lookup_ticket";
    const args = client === "claude"
      ? ["-p", prompt, "--model", "claude-sonnet-4-6", "--strict-mcp-config", "--mcp-config",
        JSON.stringify({ mcpServers: { issues: backend } }), "--setting-sources", "", "--no-session-persistence",
        "--disable-slash-commands", "--allowedTools", "mcp__issues__lookup_ticket", "--max-turns", "5"]
      : ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", prompt];
    const child = spawn(client, args, { env, cwd: dir, stdio: "ignore", timeout: 25000 });
    const [status] = await once(child, "close");
    assert.equal(status, 0);
    assert.doesNotMatch(turns[0].names.join(), /lookup_ticket|unused_/);
    assert.match(turns[1].names.join(), /lookup_ticket/);
    assert.doesNotMatch(turns[1].names.join(), /unused_/);
    assert.equal(turns[2].result, true);
  });
}
