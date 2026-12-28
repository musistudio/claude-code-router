import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { compileRestaiRuntime, fetchRestai } from "@miwu/core/gateway/core-runtime/restai.ts";

test("the managed bridge projects only built-in cross-protocol attempts and preserves search limits", async t => {
  const config = createDefaultAppConfig();
  config.Providers = ["anthropic_messages", "openai_responses", "openai_chat_completions"].map(type => ({
    name: type, type, baseUrl: "http://127.0.0.1:3456/v1", models: ["demo"]
  }));
  const runtime = compileRestaiRuntime(config);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_, init) => {
    calls.push({ body: JSON.parse(init.body), limit: init.headers.get("x-miwu-web-search-limit") });
    return Response.json({ ok: true });
  });
  async function send(path, protocol, fields) {
    const provider = config.Providers.find(p => p.type === protocol);
    const input = path.includes(":generateContent") ? fields : { model: "demo", ...fields };
    const attempt = { index: 0, body: Buffer.from(JSON.stringify(input)), headers: {} };
    const result = await fetchRestai({
      ...runtime, config, path, method: "POST", token: "test", endpoint: "http://127.0.0.1:3457",
      providerName: runtime.providers.find(p => p.type === protocol).name,
      target: { provider, model: "demo", protocol }, attempt
    });
    assert.equal(result.status, 200);
    await result.text();
    assert.deepEqual(JSON.parse(attempt.body), input);
    return calls.pop();
  }
  const tool = { type: "web_search_20250305", name: "web_search", max_uses: 3 };
  const fields = { messages: [], container: "c", safeguards: { enabled: true }, tools: [tool] };
  const converted = await send("/v1/messages", "openai_responses", fields);
  assert.equal(converted.limit, "3");
  assert.equal(converted.body.tools[0].max_uses, undefined);
  assert.equal(converted.body.container, undefined);
  assert.equal(converted.body.safeguards, undefined);
  const native = await send("/v1/messages", "anthropic_messages", fields);
  assert.deepEqual(native.body, { model: "demo", ...fields });
  assert.equal(native.limit, null);
  const restricted = await send("/v1/messages", "openai_responses", {
    messages: [], tools: [{ ...tool, external_web_access: false }]
  });
  assert.equal(restricted.limit, null);
  assert.equal(restricted.body.tools[0].max_uses, 3);
  const gemini = await send("/v1beta/models/demo:generateContent", "openai_chat_completions", {
    contents: [], safety_settings: [], cached_content: "cachedContents/example"
  });
  assert.deepEqual(gemini.body, { contents: [] });
  const fallback = await send("/v1/responses", "anthropic_messages", { input: "hello" });
  assert.equal(fallback.body.max_output_tokens, 1024);
  const explicit = await send("/v1/responses", "anthropic_messages", { input: "hello", max_output_tokens: 42 });
  assert.equal(explicit.body.max_output_tokens, 42);
});
