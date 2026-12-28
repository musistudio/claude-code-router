import assert from "node:assert/strict";
import test from "node:test";
import { parseSseEvents } from "@miwu/core/gateway/features/hosted-web-search/sse.ts";
import { webFixture, page } from "./server-tools-fixture.mjs";

const messages = [{ role: "user", content: "What is new?" }];
const claude = { type: "web_search_20260209", name: "web_search", max_uses: 1, allowed_domains: ["example.org"] };
const codex = { type: "web_search", external_web_access: true, filters: { allowed_domains: ["example.org"] } };
const search = ["miwu_web_search", { query: "project release" }];
const names = req => (req.tools ?? []).map(t => t.function.name);

for (const stream of [false, true]) {
  test("Claude hosted search with domain filtering and max_uses, stream " + stream, async t => {
    const { calls, post, searches } = await webFixture(t, (_, n) => n === 1 ? search : []);
    const result = await post("messages", { messages, max_tokens: 100, stream, tools: [claude], tool_choice: { type: "tool", name: "web_search" } });
    assert.deepEqual(names(calls[0]), ["miwu_web_search"]);
    assert.match(JSON.stringify(calls[0].tool_choice), /miwu_web_search/);
    assert.deepEqual(names(calls[1]), []);
    assert.match(JSON.stringify(calls[1].messages), /news-42/);
    assert.doesNotMatch(JSON.stringify([calls, result]), /unrelated|unsafe|test-search-secret/);
    assert.equal(searches.length, 1);
    assert.match(searches[0].query, /site:example.org/);
    const events = stream && parseSseEvents(result).map(e => e.data).filter(Boolean);
    const blocks = stream ? events.filter(e => e.type === "content_block_start").map(e => e.content_block) : result.content;
    assert.deepEqual(blocks.map(b => b.type), ["server_tool_use", "web_search_tool_result", "text"]);
    assert.equal(blocks[1].content[0].url, page);
    assert.equal(blocks[0].id, blocks[1].tool_use_id);
    assert.equal((stream ? events.find(e => e.type === "message_delta") : result).usage.server_tool_use.web_search_requests, 1);
    if (stream) assert.deepEqual(events.filter(e => e.type === "content_block_start").map(e => e.index), [0, 1, 2]);
  });

  test("Codex search actions survive a Chat provider, stream " + stream, async t => {
    const { calls, post, searches } = await webFixture(t, (_, n) => n === 1 ? search : []);
    const result = await post("responses", { input: "what is new?", stream, tools: [codex], include: ["web_search_call.action.sources"] });
    assert.deepEqual(names(calls[0]), ["miwu_web_search"]);
    assert.equal(searches.length, 1);
    assert.match(JSON.stringify(calls[1].messages), /news-42/);
    assert.doesNotMatch(JSON.stringify([calls, result]), /unrelated|unsafe|test-search-secret/);
    const events = stream && parseSseEvents(result).map(e => e.data).filter(Boolean);
    const output = stream ? events.find(e => e.type === "response.completed").response.output : result.output;
    assert.equal(output[0].type, "web_search_call");
    assert.deepEqual(output[0].action.sources, [{ type: "url", url: page }]);
    assert.equal(output[1].type, "message");
    if (stream) {
      assert.deepEqual(events.filter(e => e.type === "response.output_item.done").map(e => e.output_index), [0, 1]);
      assert.deepEqual(events.map(e => e.sequence_number), events.map((_, i) => i));
    }
  });
}

test("Claude can retrieve a search result but cannot fetch a model-invented URL", async t => {
  const { calls, post, searches } = await webFixture(t, (_, n) => [search, ["miwu_web_fetch", { url: "https://invented.example.org/" }],
    ["miwu_web_fetch", { url: page }]][n - 1] ?? [], true);
  const result = await post("messages", { messages, max_tokens: 200, tools: [claude, { type: "web_fetch_20250910", name: "web_fetch" }] });
  assert.equal(searches.length, 2);
  assert.deepEqual(searches[1].urls, [page]);
  assert.match(JSON.stringify(calls[3].messages), /page-873/);
  assert.equal(result.content[3].content.error_code, "url_not_allowed");
  assert.equal(result.content[5].content.content.source.data, "page-873");
  assert.equal(result.usage.server_tool_use.web_fetch_requests, 2);
});

test("cache-only never performs live searches, cache hits use prior live results", async t => {
  const { calls, post, searches } = await webFixture(t, (_, n) => n % 2 ? search : []);
  for (const live of [false, true, false]) {
    const result = await post("responses", { input: "what is new?", tools: [{ ...codex, external_web_access: live }] });
    assert.equal(result.output[0].status, calls.length === 2 ? "failed" : "completed");
  }
  assert.equal(searches.length, 1);
  assert.match(JSON.stringify(calls[1].messages), /cache_miss/);
  assert.match(JSON.stringify(calls[5].messages), /news-42/);
});

test("tool discovery, web search and client execution share a single request", async t => {
  const { calls, post, searches } = await webFixture(t, (_, n) => [["miwu_tool_search", { query: "lookup_ticket" }], search,
    ["lookup_ticket", {}]][n - 1] ?? [], false, true);
  const result = await post("messages", { messages, max_tokens: 300, tools: [claude,
    { name: "lookup_ticket", input_schema: { type: "object", properties: {} }, defer_loading: true }] });
  assert.equal(searches.length, 1);
  assert.deepEqual(names(calls[2]).sort(), ["lookup_ticket", "miwu_tool_search"]);
  assert.equal(result.content.at(-1).name, "lookup_ticket");
  assert.equal(result.stop_reason, "tool_use");
});

test("do not prefetch or take over client WebSearch; backend failures are explicit", async t => {
  const { calls, post, searches } = await webFixture(t, (_, n) => n === 1 ? ["WebSearch", { query: "client" }]
    : n === 2 ? ["miwu_web_search", { query: "error" }] : []);
  const client = await post("messages", { messages, max_tokens: 200, tools: [
    { name: "WebSearch", input_schema: { type: "object", properties: {} } }, claude] });
  assert.equal(client.content[0].name, "WebSearch");
  assert.equal(searches.length, 0);
  const result = await post("messages", { messages, max_tokens: 200, tools: [{ ...claude, allowed_domains: undefined }] });
  assert.match(JSON.stringify(calls[2].messages), /unavailable/);
  assert.equal(result.content[1].content.type, "web_search_tool_result_error");
  assert.equal(searches.length, 1);
});

test("Responses history keeps the public search action and no internal calls", async t => {
  const { calls, post, searches } = await webFixture(t, (_, n) => n === 1 ? search : []);
  const result = await post("responses", { input: "news", tools: [codex], store: true });
  await post("responses", { input: "summarize", previous_response_id: result.id });
  assert.equal(searches.length, 1);
  assert.match(JSON.stringify(calls[2].messages), /news.example.org/);
  assert.doesNotMatch(JSON.stringify(calls[2].messages), /miwu_web|web_search_call/);
});

test("Codex can open a returned page within its overall server tool limit", async t => {
  const { calls, post, searches } = await webFixture(t, (_, n) => [search, ["miwu_web_fetch", { url: page }]][n - 1] ?? [], true);
  const result = await post("responses", { input: "read", tools: [codex], max_tool_calls: 2 });
  assert.deepEqual(result.output.slice(0, 2).map(item => item.action.type), ["search", "open_page"]);
  assert.deepEqual(names(calls[2]), []);
  assert.match(JSON.stringify(calls[2].messages), /page-873/);
  assert.equal(searches.length, 2);
});

for (const stream of [true, false]) {
  test("Chat web search options work with a function-only Chat backend, stream " + stream, async t => {
    const { calls, post, searches } = await webFixture(t, (_, n) => n === 1 ? search : []);
    const result = await post("chat/completions", { messages, stream, web_search_options: { search_context_size: "low" } });
    assert.equal(calls[0].web_search_options, undefined);
    assert.deepEqual(names(calls[0]), ["miwu_web_search"]);
    assert.equal(searches.length, 1);
    assert.match(JSON.stringify(calls[1].messages), /news-42/);
    assert.doesNotMatch(JSON.stringify(result), /miwu_web_search/);
    assert.match(JSON.stringify(result), /done/);
  });

  test("Gemini Google Search returns source grounding through Chat, stream " + stream, async t => {
    const { calls, url, searches } = await webFixture(t, (_, n) => n === 1 ? search : []);
    const endpoint = stream ? "streamGenerateContent?alt=sse" : "generateContent";
    const response = await fetch(url + "/v1beta/models/third:" + endpoint, {
      method: "POST", headers: { authorization: "Bearer test-miwu", "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "what is new?" }] }], tools: [{ googleSearch: {} }] })
    });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    assert.deepEqual(names(calls[0]), ["miwu_web_search"]);
    assert.equal(searches.length, 1, text);
    assert.match(JSON.stringify(calls[1].messages), /news-42/);
    const values = stream ? parseSseEvents(text).map(e => e.data) : [JSON.parse(text)];
    const metadata = values.flatMap(value => value?.candidates ?? []).find(item => item.groundingMetadata)?.groundingMetadata;
    assert.equal(metadata?.groundingChunks[0].web.uri, page, text);
    assert.doesNotMatch(text, /miwu_web_search/);
  });
}
