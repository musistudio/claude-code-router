import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { parseSseEvents } from "@miwu/core/gateway/features/hosted-web-search/sse.ts";
import { webFixture, page, antigravityProfile } from "./server-tools-fixture.mjs";

const codex = { type: "web_search", filters: { allowed_domains: ["example.org"] } };
const query = "project release";
const image = "https://img.example.org/1.png";
const headers = { "content-type": "application/json", authorization: "Bearer test-agy",
  "x-miwu-profile": "agy", "x-miwu-client": "antigravity" };
const text = "You are a search engine bot. You will be given a query from a user. You MUST perform a web search.";
const user = { role: "user", content: query + " site:example.org" };

test("search_web only handles authenticated Antigravity follow-ups and never invents search evidence", async t => {
  const { url, calls, searches } = await webFixture(t, () => [], false, false, antigravityProfile);
  const ask = (messages, key = "test-agy") => fetch(url + "/v1/chat/completions", { method: "POST",
    headers: { ...headers, authorization: "Bearer " + key }, body: JSON.stringify({ model: "mock/third", messages }) });
  const system = { role: "system", content: [{ text, type: "text" }] };
  assert.match(await (await ask([system, user], "test-miwu")).text(), /done/);
  assert.match(await (await ask([user])).text(), /done/);
  assert.equal(searches.length, 0);
  const result = await (await ask([system, user])).json();
  assert.match(result.choices[0].message.content, /news-42/);
  assert.doesNotMatch(result.choices[0].message.content, /unrelated|test-search-secret/);
  assert.equal(searches[0].query, user.content);
  const photos = await (await ask([system, { ...user, content: "images: " + user.content }])).json();
  assert.match(photos.choices[0].message.content, /Photo 42/);
  assert.doesNotMatch(photos.choices[0].message.content, /news-42|bad.test/);
  assert.equal(searches[1].include_images, true);
  assert.equal(searches[1].query, user.content);
  const failed = await ask([system, { role: "user", content: "error" }]);
  assert.equal(failed.status, 502, await failed.text());
  assert.equal(calls.length, 2);
});

test("Antigravity GenAI returns both image and text grounding with a domain filter", async t => {
  const { url, calls, searches } = await webFixture(t, () => [], false, false, antigravityProfile);
  const response = await fetch(url + "/v1beta/models/third:generateContent", { method: "POST", headers,
    body: JSON.stringify({ systemInstruction: { role: "user", parts: [{ text }] },
      contents: [{ role: "user", parts: [{ text: user.content }] }],
      tools: [{ googleSearch: { enhancedContent: { imageSearch: { maxResultCount: 1 } } } }] }) });
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.equal(calls.length, 0);
  assert.equal(searches.length, 2);
  assert.equal(searches.find(s => s.include_images).max_results, 1);
  const metadata = data.candidates[0].groundingMetadata;
  assert.equal(metadata.groundingChunks[0].web.uri, page);
  assert.equal(metadata.groundingChunks[1].image.imageUri, image);
  assert.deepEqual(metadata.imageSearchQueries, [query]);
  assert.doesNotMatch(JSON.stringify(data), /notexample|bad.test|Unsafe|Repeat/);
});

test("Gemini searchTypes returns actual image chunks without claiming a text search", async t => {
  const { url, calls } = await webFixture(t, (_, n) => n === 1 ? ["miwu_image_search", { query }] : []);
  const response = await fetch(url + "/v1beta/models/third:generateContent", { method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-miwu" },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: query }] }],
      tools: [{ googleSearch: { searchTypes: { imageSearch: {} } } }] }) });
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.deepEqual(calls[0].tools.map(tool => tool.function.name), ["miwu_image_search"]);
  const metadata = data.candidates[0].groundingMetadata;
  assert.deepEqual(metadata.webSearchQueries, []);
  assert.equal(metadata.groundingChunks[0].image.imageUri, image);
  assert.equal(metadata.groundingChunks[0].image.sourceUri, page);
});

for (const stream of [false, true]) {
  test("Codex includes filtered image results and preserves its public tool protocol, stream " + stream, async t => {
    const { calls, post, searches } = await webFixture(t, (_, n) => n === 1 ? ["miwu_image_search", { query }] : []);
    const result = await post("responses", { stream, input: "Photos", include: ["web_search_call.results"],
      tools: [{ ...codex, search_content_types: ["text", "image"], image_settings: { max_results: 2, caption: true } }] });
    assert.deepEqual(calls[0].tools.map(t => t.function.name), ["miwu_web_search", "miwu_image_search"]);
    assert.equal(searches[0].include_image_descriptions, true);
    assert.equal(searches[0].max_results, 2);
    assert.match(JSON.stringify(calls[1].messages), /Photo 42/);
    assert.doesNotMatch(JSON.stringify([calls, result]), /Unrelated|Unsafe|Repeat|test-search-secret/);
    const events = stream && parseSseEvents(result).map(e => e.data);
    const output = stream ? events.find(e => e.type === "response.completed").response.output : result.output;
    assert.equal(output[0].action.type, "search");
    assert.deepEqual(output[0].results, [{ type: "image_result", caption: "Photo 42", source_website_url: page, image_url: image }]);
    if (stream) assert.deepEqual(events.find(e => e.type === "response.output_item.done").item, output[0]);
  });

  test("Codex find_in_page reuses the open page, including literal no-match, stream " + stream, async t => {
    const find = pattern => ["miwu_find_in_page", { url: page, pattern }];
    const { calls, post, searches } = await webFixture(t, (_, n) =>
      [["miwu_web_fetch", { url: page }], find("PAGE"), find(".*")][n - 1] ?? [], true);
    const result = await post("responses", { stream, input: "read " + page, tools: [codex] });
    assert.equal(searches.length, 1);
    assert.deepEqual(searches[0].urls, [page]);
    assert.match(calls[2].messages.at(-1).content, /"offset":0/);
    assert.match(calls[3].messages.at(-1).content, /"matches":\[\]/);
    const events = stream && parseSseEvents(result).map(e => e.data);
    const output = stream ? events.find(e => e.type === "response.completed").response.output : result.output;
    assert.deepEqual(output.slice(0, 3).map(item => item.action), [{ type: "open_page", url: page },
      { type: "find_in_page", url: page, pattern: "PAGE" }, { type: "find_in_page", url: page, pattern: ".*" }]);
  });
}

test("Brave image search uses its image endpoint and carries the thumbnail without fetching it", async t => {
  let requested;
  const server = createServer((req, res) => {
    requested = { url: req.url, key: req.headers["x-subscription-token"] };
    res.end(JSON.stringify({ results: [{ url: page, title: "Photo", properties: { url: image }, thumbnail: { src: image + "?small" } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { post } = await webFixture(t, (_, n) => n === 1 ? ["miwu_image_search", { query }] : [], false, false, config => {
    config.toolHub.serverTools.webSearch = { provider: "brave", env: { BRAVE_SEARCH_API_KEY: "test",
      BRAVE_IMAGE_SEARCH_ENDPOINT: "http://127.0.0.1:" + server.address().port + "/images" } };
  });
  const response = await post("responses", { input: "photos", include: ["web_search_call.results"],
    tools: [{ ...codex, search_content_types: ["image"] }] });
  assert.equal(requested.key, "test");
  assert.match(requested.url, /safesearch=strict/);
  assert.equal(response.output[0].results[0].thumbnail_url, image + "?small");
});
