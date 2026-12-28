import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { prepareServerTools } from "@miwu/core/gateway/features/server-tools.ts";
import { ServerToolWeb, webPolicy } from "@miwu/core/gateway/features/server-tool-web.ts";
import { buildCodexModelCatalog } from "@miwu/core/agents/codex/model-catalog.ts";

const provider = { name: "mock", baseUrl: "https://mock.example/v1", models: ["third"], type: "openai_responses" };
const target = { protocol: provider.type, model: "third", provider };
const request = { input: "hello", tools: [{ type: "web_search_preview" }] };
const settings = { mode: "auto", webSearch: { provider: "browser" } };
const config = createDefaultAppConfig();
config.Providers = [provider];
config.toolHub.serverTools = settings;
const web = new ServerToolWeb();
const plan = (body, upstream = provider, cfg = config) =>
  prepareServerTools(cfg, target.protocol, { ...target, provider: upstream }, body, web, "key");

test("Server tools are opt-in, independent of MCP discovery, and respect native capabilities", () => {
  assert.equal(plan(request, provider, createDefaultAppConfig()), undefined);
  assert.equal(plan(request, { ...provider, api_base_url: "https://api.openai.com/v1", baseUrl: undefined }), undefined);
  const native = { ...provider, modelMetadata: { third: { capabilities: { webSearch: true } } } };
  assert.equal(plan(request, native), undefined);
  const forced = structuredClone(config);
  forced.toolHub.serverTools.mode = "gateway";
  assert.equal(plan(request, native, forced).body.tools[0].type, "function");
  const projected = plan(request);
  assert.equal(projected.body.tools[0].type, "function");
  const event = { response: { tools: projected.body.tools } };
  assert.ok(projected.transcript.restoreDeclarations(event));
  assert.deepEqual(event.response.tools, request.tools);
  assert.equal(request.tools[0].type, "web_search_preview");
  assert.equal(plan({ tools: [{ type: "function", name: "web_search" }] }), undefined);
  assert.equal(plan({ tools: [{ type: "web_search" }], tool_choice: "none" }).handlers.size, 0);
  assert.equal(plan({ tools: [...request.tools, { type: "function", name: "miwu_web_search" }] }).body.tools.at(-1).name, "miwu_web_search_2");
  assert.ok(buildCodexModelCatalog(config, "mock/third").models.find(m => m.slug === "mock/third").supports_search_tool);
});

test("Disallowed domains and caller restrictions cannot be relaxed by an upstream function", async () => {
  for (const decl of [{ allowed_domains: ["*"] }, { blocked_domains: "invalid" }, { allowed_callers: ["code_execution_20250825"] },
    { external_web_access: "false" }, { filters: { allowed_domains: ["allowed.test"], blocked_domains: ["denied.test"] } }]) {
    assert.throws(() => plan({ tools: [{ type: "web_search", ...decl }] }), /restrictions/);
  }
  assert.throws(() => plan({ tools: request.tools, safeguards: {} }), /safeguards/);
  assert.equal(webPolicy({ blocked_domains: ["example.net"] }).permits(new URL("https://abc.example.net./foo")), false);
  const backend = new ServerToolWeb();
  let count = 0;
  backend.browserSearch = async () => {
    count++;
    return { results: [{ title: "test", url: "https://public.example.net/page", snippet: "evidence" }] };
  };
  const exec = (owner, live) => backend.execute("web_search", { query: "release" }, settings,
    webPolicy({ external_web_access: live }), owner, new Set(), AbortSignal.timeout(1000));
  assert.equal((await exec("alice", true)).results[0].snippet, "evidence");
  assert.equal((await exec("bob", false)).error, "cache_miss");
  assert.equal((await exec("alice", false)).results.length, 1);
  assert.equal(count, 1);
});

test("replaying hosted search history never sends hosted blocks to an incompatible provider", () => {
  const history = { type: "web_search_call", action: { type: "search", query: "release" } };
  const request = { input: [history] };
  assert.equal(plan(request).body.input[0].role, "assistant");
  assert.equal(request.input[0], history);
  const messages = [{ role: "assistant", content: [{ type: "server_tool_use", name: "web_search", input: { query: "release" } },
    { type: "web_search_tool_result", content: [{ title: "evidence" }] }] }];
  const result = prepareServerTools(config, "anthropic_messages", target, { messages }, web, "key");
  assert.ok(result.body.messages[0].content.every(b => b.type === "text"));
  assert.equal(messages[0].content[0].type, "server_tool_use");
});

test("Codex annotates cited URLs only when present in both the evidence and the answer", async () => {
  const backend = new ServerToolWeb();
  const url = "https://public.example.net/page";
  backend.browserSearch = async () => ({ results: [{ title: "test", url, snippet: "evidence" }] });
  const plan = prepareServerTools(config, "openai_responses", target, request, backend, "key");
  await plan.handlers.get("miwu_web_search").run({ query: "release" }, AbortSignal.timeout(1000));
  const answer = { output: [{ type: "message", content: [{ type: "output_text", text: "Read [test](" + url + ")" }] }] };
  const part = plan.transcript.responseSnapshot(answer).output[1].content[0];
  assert.equal(part.annotations[0].url, url);
  assert.equal(part.text.slice(part.annotations[0].start_index, part.annotations[0].end_index), url);
  answer.output[0].content[0].text = url + "-other";
  assert.deepEqual(plan.transcript.responseSnapshot(answer).output[1].content[0].annotations, []);
});
