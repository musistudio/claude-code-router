import assert from "node:assert/strict";
import test from "node:test";
import https from "node:https";
import dns from "node:dns";
import { Readable } from "node:stream";
import { syncBuiltinESMExports } from "node:module";
import { extractPage, findInPage, publicAddress, readableUrl, readPublicPage } from "@miwu/core/gateway/features/server-tool-page.ts";
import { prepareServerTools } from "@miwu/core/gateway/features/server-tools.ts";
import { ServerToolWeb, webPolicy } from "@miwu/core/gateway/features/server-tool-web.ts";
import { buildCodexModelCatalog } from "@miwu/core/agents/codex/model-catalog.ts";

const page = "https://news.example.org/";
const webSearch = { provider: "browser" };
const config = { toolHub: { serverTools: { mode: "auto", webFetch: true, webSearch } } };
const target = { protocol: "openai_chat_completions", provider: { name: "mock" } };
const signal = AbortSignal.timeout(10000);
const setup = (tools, web, cfg = config) => prepareServerTools(cfg, "openai_responses", target,
  { tools, input: "Read this page " + page }, web, "user");

test("the built-in reader parses HTML, keeps paragraph boundaries and ignores page chrome and scripts", () => {
  const html = '<title>News &amp; Notes</title><header>menu</header><main><p>Big <em>release</em> today.</p>' +
    '<script>alert(1)</script><style>body {}</style><template>hide</template><section hidden>hide</section>' +
    '<p aria-hidden="true">hidden</p><p style="display: none">hidden</p><nav>nav</nav>' +
    '<aside>ads</aside><p>二 &lt; 三&nbsp;👍</p></main><footer>ad</footer>';
  assert.deepEqual(extractPage(html, true, "site"),
    { title: "News & Notes", content: "Big release today.\n二 < 三 👍" });
  assert.equal(extractPage("<main></main><p>fallback", true, "site").content, "fallback");
  assert.equal(extractPage("a < b\n\nc", false, "site").content, "a < b\n\nc");
  assert.equal(findInPage("A[B] a[b] aCb", "a[b]").length, 2);
  assert.equal(findInPage("aaa".repeat(1000), "a").length, 10);
});

test("public reader rejects local, reserved, alternate numeric addresses and credential-bearing URLs", async () => {
  for (const address of ["::", "::1", "::ffff:7f00:1", "::ffff:8.8.8.8", "fe80::1", "fc00::1", "2001:db8::1",
    "2002:7f00:1::", "64:ff9b::a00:1", "127.0.0.1", "0.0.0.0", "10.1.2.3", "169.254.169.254",
    "100.100.100.200", "192.168.0.1", "172.31.255.255", "198.18.15.1", "240.0.0.1", "not-an-ip"])
    assert.equal(publicAddress(address), false, address);
  for (const address of ["8.8.8.8", "2606:4700:4700::1111"]) assert.equal(publicAddress(address), true);
  for (const address of ["http://localhost", "http://local.lan", "http://test.local.", "http://metadata.google.internal",
    "https://example.org:8080/", "https://127.1", "http://0x7f000001", "http://[::1]", "http://admin@example.com/",
    "https://example.org/?access_token=test", "https://example.org/?X-Amz-Signature=test", "file:///tmp/p"]) {
    const url = new URL(address);
    assert.equal(readableUrl(url), false, address);
    await assert.rejects(readPublicPage(url, () => true, signal), /not allowed/);
  }
  await assert.rejects(readPublicPage(new URL(page), () => false, signal), /not allowed/);
  await assert.rejects(readPublicPage(new URL(page), () => true, AbortSignal.abort()), { name: "AbortError" });
});

test("reading without Tavily is request-scoped and find_in_page can match beyond the preview", async () => {
  const web = new ServerToolWeb();
  let count = 0;
  web.readPage = async url => {
    count++;
    assert.equal(url.href, page);
    return extractPage("<article>" + "a".repeat(18000) + "Test+1</article>", true, "site");
  };
  const plan = setup([{ type: "web_search" }], web);
  const run = async (name, args) => JSON.parse(await plan.handlers.get("miwu_" + name).run(args, signal));
  const preview = await run("web_fetch", { url: page });
  assert.equal(preview.results[0].content.length, 16000);
  const matches = (await run("find_in_page", { url: page, pattern: "test+1" })).results[0].matches;
  assert.equal(matches[0].offset, 18000);
  assert.ok(matches[0].text.endsWith("Test+1"));
  assert.equal((await run("find_in_page", { url: "https://other.example.org", pattern: "test" })).error, "url_not_allowed");
  assert.equal((await run("find_in_page", { url: page, pattern: " " })).error, "invalid_tool_input");
  assert.equal(count, 1);
  const second = setup([{ type: "web_search" }], web);
  await second.handlers.get("miwu_find_in_page").run({ url: page, pattern: "other" }, signal);
  assert.equal(count, 2);
});

test("Claude built-in fetch works with Tavily search and needs no extraction service", async () => {
  const web = new ServerToolWeb();
  web.readPage = async () => ({ content: "sample data", title: "Example" });
  const cfg = { toolHub: { serverTools: { mode: "gateway", webSearch: { provider: "tavily" }, webFetch: true, pageReader: "builtin" } } };
  const plan = prepareServerTools(cfg, "anthropic_messages", target, { messages: [{ role: "user", content: page }],
    tools: [{ type: "web_fetch_20250910", name: "web_fetch", max_content_tokens: 1 }] }, web, "user");
  await plan.handlers.get("miwu_web_fetch").run({ url: page }, signal);
  const result = JSON.parse(plan.transcript.render('{"content":[]}', false));
  assert.equal(result.content[1].content.content.source.data, "samp");
});

test("cache-only requests never fetch pages or images and never use text hits for images", async () => {
  const web = new ServerToolWeb();
  let count = 0;
  web.browserSearch = async ({ toolName }) => {
    count++;
    return { results: [{ title: "Source", url: page, imageUrl: toolName === "image_search" ? page + "photo.jpg" : undefined }] };
  };
  const offline = setup([{ type: "web_search", external_web_access: false, search_content_types: ["image", "text"] }], web);
  assert.deepEqual([...offline.handlers.keys()], ["miwu_web_search", "miwu_image_search"]);
  const live = setup([{ type: "web_search", search_content_types: ["image", "text"] }], web);
  const ask = async (plan, name) => JSON.parse(await plan.handlers.get(name).run({ query: "same" }, signal));
  await ask(live, "miwu_web_search");
  assert.equal((await ask(offline, "miwu_image_search")).error, "cache_miss");
  await ask(live, "miwu_image_search");
  assert.equal((await ask(offline, "miwu_image_search")).results[0].imageUrl, page + "photo.jpg");
  assert.equal(count, 2);
  const forbidden = await web.execute("find_in_page", { url: page, pattern: "q" }, config.toolHub.serverTools,
    webPolicy({ external_web_access: false }), "key", new Set([page]), signal);
  assert.equal(forbidden.error, "url_not_allowed");
});

test("image capabilities follow the configured provider and unsupported restrictions fail closed", () => {
  const model = { name: "mock", type: "openai_chat_completions", models: ["third"],
    modelMetadata: { third: { capabilities: { imageInput: true } } } };
  const cfg = structuredClone(config);
  const catalog = () => buildCodexModelCatalog({ ...cfg, Providers: [model] }, "mock/third").models.find(m => m.slug === "mock/third");
  assert.equal(catalog().web_search_tool_type, "text_and_image");
  cfg.toolHub.serverTools.webSearch.provider = "exa";
  assert.equal(catalog().web_search_tool_type, "text");
  const web = new ServerToolWeb();
  assert.throws(() => setup([{ type: "web_search", search_content_types: ["image"] }], web, cfg), /does not support/);
  assert.throws(() => setup([{ type: "web_search", search_content_types: ["video"] }], web), /Unsupported/);
  assert.throws(() => prepareServerTools(config, "gemini_generate_content", target,
    { tools: [{ googleSearch: { enhancedContent: { imageSearch: { maxResultCount: 0 } } } }] }, web, "user"), /Invalid/);
  assert.throws(() => prepareServerTools(config, "gemini_generate_content", target,
    { tools: [{ googleSearch: { unsupported: {} } }] }, web, "user"), /Unsupported/);
});

test("the reader checks DNS for every redirect and rejects mixed answers, oversized pages and binary data", async t => {
  let response;
  const hosts = [];
  const lookup = t.mock.method(dns, "lookup", (host, options, callback) => {
    hosts.push(host);
    assert.equal(options.all, true);
    const publicIP = { address: "8.8.8.8", family: 4 };
    callback(null, host === "private.example.org" ? [publicIP, { address: "::1", family: 6 }] : [publicIP]);
  });
  const get = t.mock.method(https, "get", (url, options, resolve) => {
    const stream = Readable.from([Buffer.from(response.body || "")]);
    Object.assign(stream, response);
    queueMicrotask(() => options.lookup(url.hostname, {}, (err, address) => {
      if (err) return stream.destroy(err);
      assert.equal(address, "8.8.8.8");
      assert.equal(options.agent, false);
      assert.equal(options.headers.cookie, undefined);
      assert.equal(options.headers.authorization, undefined);
      resolve(stream);
    }));
    return stream;
  });
  syncBuiltinESMExports();
  t.after(() => { get.mock.restore(); lookup.mock.restore(); syncBuiltinESMExports(); });
  const read = () => readPublicPage(new URL(page), url => url.hostname.endsWith(".example.org"), signal);
  response = { statusCode: 302, headers: { location: "https://private.example.org" } };
  await assert.rejects(read(), /Address not allowed/);
  assert.deepEqual(hosts, ["news.example.org", "private.example.org"]);
  response.headers.location = "https://other.test";
  await assert.rejects(read(), /URL not allowed/);
  response.headers.location = "http://news.example.org/";
  await assert.rejects(read(), /Insecure redirect/);
  response = { statusCode: 200, headers: { "content-type": "image/png" } };
  await assert.rejects(read(), /Unsupported/);
  response.headers = { "content-type": "text/html", "content-length": "3000000" };
  await assert.rejects(read(), /Unsupported/);
  response = { statusCode: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: "<p>公开正文</p>" };
  assert.equal((await read()).content, "公开正文");
});
