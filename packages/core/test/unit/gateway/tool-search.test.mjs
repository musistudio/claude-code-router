import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { prepareToolSearch } from "@miwu/core/gateway/features/tool-search.ts";
import { RestaiHistory } from "@miwu/core/gateway/core-runtime/restai-history.ts";
import { rankTools } from "@miwu/core/mcp/tool-search.ts";

const config = createDefaultAppConfig();
config.toolHub.enabled = true;
const messages = "anthropic_messages";
const responses = "openai_responses";
const chat = "openai_chat_completions";
const fn = { type: "function", name: "lookup", parameters: { type: "object" } };
const search = { type: "tool_search", execution: "client" };

test("automatic respects native support, forced gateway translates and MCP/disabled leave discovery alone", () => {
  const body = { tools: [search], input: "find issues" };
  const original = structuredClone(body);
  const cfg = structuredClone(config);
  assert.equal(prepareToolSearch(cfg, responses, responses, true, body), undefined);
  assert.equal(prepareToolSearch(cfg, responses, responses, false, body).body.tools[0].type, "function");
  assert.equal(prepareToolSearch(cfg, responses, chat, true, body).body.tools[0].name, "tool_search");
  cfg.toolHub.searchMode = "gateway";
  assert.equal(prepareToolSearch(cfg, responses, responses, true, body).body.tools[0].type, "function");
  for (const mode of ["native", "mcp"]) {
    cfg.toolHub.searchMode = mode;
    assert.equal(prepareToolSearch(cfg, responses, chat, false, body), undefined);
  }
  cfg.toolHub.searchMode = "auto";
  cfg.toolHub.enabled = false;
  assert.equal(prepareToolSearch(cfg, responses, chat, false, body), undefined);
  assert.deepEqual(body, original);
});

test("gateway discovery hides only managed deferred tools and never imports a server's secrets", () => {
  const cfg = structuredClone(config);
  cfg.agent.mcpServers = [{ name: "tickets", mode: "deferred", apiKey: "never-send" }, { name: "git", mode: "direct" }];
  const request = { tools: ["Bash", "mcp__git__diff", "mcp__tickets__lookup", "mcp__tickets__delete", "miwu_tool_search"]
    .map(name => ({ name, input_schema: { type: "object", properties: { defer_loading: { type: "string" } } } })) };
  const plan = prepareToolSearch(cfg, messages, chat, false, request);
  assert.deepEqual(plan.body.tools.map(t => t.name), ["Bash", "mcp__git__diff", "miwu_tool_search", "miwu_tool_search_2"]);
  assert.deepEqual(JSON.parse(plan.local.resolve({ query: "select:mcp__tickets__lookup" })).loaded, ["mcp__tickets__lookup"]);
  assert.equal(plan.body.tools.at(-1).input_schema.properties.defer_loading.type, "string");
  assert.doesNotMatch(JSON.stringify(plan.body), /never-send|tickets__delete/);
  assert.equal(prepareToolSearch(cfg, messages, chat, false, request).body.tools.length, 4);
});

test("namespace aliases survive history replay, name collisions and owner isolation", () => {
  const tools = [search, { ...fn, name: "tool_search" }];
  const found = { type: "tool_search_output", call_id: "tc", tools: ["a", "b"].map(name => ({ type: "namespace", name, tools: [fn] })) };
  const plan = prepareToolSearch(config, responses, chat, false, { tools, input: [found] });
  const names = plan.body.tools.map(t => t.name);
  assert.equal(new Set(names).size, 4);
  assert.ok(names.includes("tool_search_2"));
  const call = { type: "function_call", name: names[2], arguments: "{}", call_id: "q" };
  plan.restore({ output: [call] });
  assert.equal(call.namespace, "a");
  const replay = prepareToolSearch(config, responses, chat, false, { tools, input: [found, call] });
  assert.equal(replay.body.input.at(-1).name, names[2]);
  assert.equal(replay.body.input.at(-1).namespace, undefined);
  const history = new RestaiHistory();
  history.remember("alice", {}, { input: [found] }, { id: "resp", output: [] }, false, plan.discovered);
  assert.equal(history.discoveredTools("alice", "resp").length, 2);
  assert.deepEqual(history.discoveredTools("bob", "resp"), []);
  history.deleted("alice", "resp");
  assert.deepEqual(history.discoveredTools("alice", "resp"), []);
});

test("BM25 ranks camelCase, Chinese bigrams and exact names without inspecting arguments", () => {
  const docs = [{ names: ["readTicket"], description: "查询工单" }, { names: ["readMail"], description: "查询邮件" }];
  for (const q of ["read ticket", "工单", "select:readTicket"]) assert.equal(rankTools(docs, q, x => x)[0].tool, docs[0]);
  assert.deepEqual(rankTools(docs, "unrelated", x => x), []);
});
