import assert from "node:assert/strict";
import test from "node:test";
import { parseProvidersForTest } from "@ccr/core/config/config.ts";
import { openCodeGoProviderPreset } from "@ccr/core/providers/presets/opencode-go/index.ts";
import { toCoreGatewayProviders } from "@ccr/core/providers/runtime-topology.ts";
import { createGatewayPlugin } from "@ccr/core/gateway/core-runtime/upstream-header-sanitizer.ts";

test("#1780 provider headers aliases reach the compiled upstream configuration", () => {
  for (const field of ["headers", "extra_headers", "extraHeaders"]) {
    const [provider] = parseProvidersForTest([{ name: "opencode-go", models: ["omen-alpha"], api_base_url: "https://opencode.ai/zen/go/v1", [field]: { "x-opencode-session": "explicit-session" } }]);
    assert.equal(toCoreGatewayProviders(provider)[0].extraHeaders["x-opencode-session"], "explicit-session");
  }
  const [provider] = parseProvidersForTest([{ name: "go", models: ["model"], headers: { "x-opencode-session": "old" }, extraHeaders: { "x-opencode-session": "current" } }]);
  assert.equal(provider.extraHeaders["x-opencode-session"], "current");
});

test("#1754/#1780 official opencode-go requests forward Claude session headers", () => {
  const [hook] = createGatewayPlugin().providerHooks;
  const upstreamRequest = { body: {}, headers: { authorization: "Bearer provider-key" }, url: "https://opencode.ai/zen/go/v1/chat/completions" };
  const codeSession = hook.transformRequest({
    request: {
      id: "request-1",
      headers: {
        "X-Claude-Code-Session-ID": "claude-code-session",
        "x-claude-session-id": "legacy-session"
      }
    },
    upstreamRequest
  }).value;
  assert.equal(codeSession.headers["x-opencode-session"], "claude-code-session");

  const legacySession = hook.transformRequest({
    request: { id: "request-2", headers: { "X-Claude-Session-ID": "legacy-session" } },
    upstreamRequest
  }).value;
  assert.equal(legacySession.headers["x-opencode-session"], "legacy-session");
  assert.equal(upstreamRequest.headers["x-opencode-session"], undefined);

  const blankPrimary = hook.transformRequest({
    request: { id: "request-3", headers: { "x-claude-code-session-id": "  ", "x-claude-session-id": "legacy-from-blank" } },
    upstreamRequest
  }).value;
  assert.equal(blankPrimary.headers["x-opencode-session"], "legacy-from-blank");

  const arrayHeader = hook.transformRequest({
    request: { id: "request-4", headers: { "x-claude-code-session-id": ["", "array-session"] } },
    upstreamRequest
  }).value;
  assert.equal(arrayHeader.headers["x-opencode-session"], "array-session");
});

test("#1780 official opencode-go requests use a stable fallback without overriding configured headers", () => {
  const [hook] = createGatewayPlugin().providerHooks;
  const upstreamRequest = { body: {}, headers: { authorization: "Bearer provider-key" }, url: "https://opencode.ai/zen/go/v1/chat/completions" };

  const first = hook.transformRequest({
    request: { body: { metadata: { user_id: "conversation-1" } }, headers: {}, id: "request-1" },
    upstreamRequest
  }).value;
  assert.match(first.headers["x-opencode-session"], /^ses_[0-9a-f]{32}$/);
  const second = hook.transformRequest({
    request: { body: { metadata: { user_id: "conversation-1" } }, headers: {}, id: "request-2" },
    upstreamRequest
  }).value;
  assert.equal(second.headers["x-opencode-session"], first.headers["x-opencode-session"]);

  const sessionFor = (user_id, id) => hook.transformRequest({
    request: { body: { metadata: { user_id } }, id },
    upstreamRequest
  }).value.headers["x-opencode-session"];
  for (const value of ["bad\nvalue", "会话-1", "a".repeat(400), undefined]) {
    assert.match(sessionFor(value), /^ses_[0-9a-f]{32}$/);
  }
  assert.equal(sessionFor('{"session_id":"abc","device_id":"1"}'), sessionFor("user_2_session_abc"));
  assert.notEqual(sessionFor("conversation-2"), first.headers["x-opencode-session"]);
  assert.equal(sessionFor(undefined, "retry"), sessionFor(undefined, "retry"));
  assert.notEqual(sessionFor(), sessionFor());

  const explicit = hook.transformRequest({
    request: { headers: { "x-claude-code-session-id": "claude-session" }, id: "request-6" },
    upstreamRequest: { ...upstreamRequest, headers: { "X-OpenCode-Session": "configured" } }
  }).value;
  assert.equal(explicit.headers["x-opencode-session"], "configured");
  assert.equal(upstreamRequest.headers["x-opencode-session"], undefined);

  const blankConfigured = hook.transformRequest({
    request: { headers: { "x-claude-code-session-id": "claude-session" }, id: "request-7" },
    upstreamRequest: { ...upstreamRequest, headers: { "X-OpenCode-Session": "   " } }
  }).value;
  assert.equal(blankConfigured.headers["x-opencode-session"], "claude-session");
});

test("#1780 explicit client opencode-session outranks other session sources", () => {
  const [hook] = createGatewayPlugin().providerHooks;
  const upstreamRequest = { body: {}, headers: { authorization: "Bearer provider-key" }, url: "https://opencode.ai/zen/go/v1/chat/completions" };

  const explicitOverMetadata = hook.transformRequest({
    request: { body: { metadata: { user_id: "conversation-1" } }, headers: { "x-opencode-session": "client-session" }, id: "request-1" },
    upstreamRequest
  }).value;
  assert.equal(explicitOverMetadata.headers["x-opencode-session"], "client-session");

  const clientOverConfigured = hook.transformRequest({
    request: { headers: { "X-OpenCode-Session": "client-session" } },
    upstreamRequest: { ...upstreamRequest, headers: { "x-opencode-session": "configured" } }
  }).value;
  assert.equal(clientOverConfigured.headers["x-opencode-session"], "client-session");

  const blankProviderKeepsClientSession = hook.transformRequest({
    request: {
      body: { metadata: { user_id: "conversation-1" } },
      headers: { "x-claude-code-session-id": "claude-session", "x-opencode-session": "client-session" },
      id: "request-2"
    },
    upstreamRequest: { ...upstreamRequest, headers: { ...upstreamRequest.headers, "X-OpenCode-Session": "   " } }
  }).value;
  assert.equal(blankProviderKeepsClientSession.headers["x-opencode-session"], "client-session");
});

test("OpenCode Go session injection is scoped to the official Go endpoint", () => {
  const [hook] = createGatewayPlugin().providerHooks;
  const request = { id: "request-1", headers: { "x-claude-code-session-id": "claude-session" } };
  const upstreamRequest = { body: {}, headers: { authorization: "Bearer provider-key" }, url: "https://opencode.ai/zen/go/v1/chat/completions" };
  for (const url of [
    "https://opencode.ai/zen/v1/chat/completions",
    "https://other.test/zen/go/v1/chat/completions",
    "https://opencode.ai/inference/gopher/openai/v1/responses",
    "https://opencode.ai/inference/openai/v1/responses",
    "https://opencode.ai/zen/gofake/chat/completions",
    "https://sub.opencode.ai/zen/go/v1/chat/completions",
    "https://opencode.ai.example.com/zen/go/v1/chat/completions",
    "http://opencode.ai/zen/go/v1/chat/completions",
    "https://opencode.ai:8443/zen/go/v1/chat/completions"
  ]) {
    assert.equal(hook.transformRequest({ request, upstreamRequest: { ...upstreamRequest, url } }).value.headers["x-opencode-session"], undefined);
  }

  for (const url of [
    "https://opencode.ai/zen/go",
    "https://opencode.ai/zen/go/chat/completions",
    "https://opencode.ai/zen/go/openai/v1/responses",
    "https://opencode.ai/zen/go/anthropic/v1/messages",
    "https://opencode.ai/inference/go",
    "https://opencode.ai/zen/go/v1",
    "https://opencode.ai/zen/go/v1/",
    "https://opencode.ai/zen/go/v1/messages",
    "https://opencode.ai/zen/go/v1/responses",
    "https://opencode.ai/zen/go/v1/chat/completions",
    "https://opencode.ai/zen/go/v1/chat/completions?stream=true",
    "https://opencode.ai:443/zen/go/v1/chat/completions"
  ]) {
    assert.equal(hook.transformRequest({ request, upstreamRequest: { ...upstreamRequest, url } }).value.headers["x-opencode-session"], "claude-session");
  }

  const clientSession = hook.transformRequest({
    request: { ...request, headers: { "x-opencode-session": "client-session" } },
    upstreamRequest
  }).value;
  assert.equal(clientSession.headers["x-opencode-session"], "client-session");
});

for (const [type, baseurl, path, name = "custom"] of [
  ["openai_responses", "https://opencode.ai/inference/go/openai/v1", "/responses"],
  ["openai_chat_completions", "https://opencode.ai/inference/go/openai/v1", "/chat/completions"],
  ["anthropic_messages", "https://opencode.ai/inference/go/anthropic", "/v1/messages"],
  ["openai_responses", openCodeGoProviderPreset.endpoints[0].baseUrl, "/responses", openCodeGoProviderPreset.id]
]) {
  test(`${name} sessions survive all outbound hooks for ${type}`, () => {
    const { providerHooks } = createGatewayPlugin();
    const run = headers => providerHooks.reduce((upstreamRequest, hook) => hook.transformRequest({
      request: { headers, body: { messages: [{ role: "user", content: "hi" }] } },
      targetProviderConfig: { type, baseurl, name },
      upstreamRequest
    }).value, {
      body: {}, url: baseurl + path,
      headers: { Authorization: "Bearer test", "x-opencode-org-id": "org" }
    }).headers;
    const anonymous = run({});
    assert.match(anonymous["x-opencode-session"], /^ses_[0-9a-f]{32}$/);
    assert.equal(anonymous.authorization, "Bearer test");
    assert.equal(anonymous["x-opencode-org-id"], "org");
    const claude = { "x-claude-code-session-id": "claude" };
    assert.equal(run(claude)["x-opencode-session"], "claude");
    assert.equal(run({ ...claude, "X-OpenCode-Session": "explicit" })["x-opencode-session"], "explicit");
  });
}

test("client OpenCode session is not forwarded to unrelated providers", () => {
  const [hook] = createGatewayPlugin().providerHooks;
  const result = hook.transformRequest({
    request: { headers: { "X-OpenCode-Session": "private" } },
    upstreamRequest: { body: {}, headers: {}, url: "https://other.test/inference/go/openai/v1/responses" }
  });
  assert.equal(result.value.headers["x-opencode-session"], undefined);
});

test("#1791 DeepSeek-native cache usage normalization is scoped to official OpenCode Go Chat", () => {
  const [hook] = createGatewayPlugin().providerHooks;
  const payload = {
    usage: {
      prompt_cache_hit_tokens: 800,
      prompt_tokens_details: {}
    }
  };

  const official = hook.transformResponse({
    targetProviderConfig: { baseurl: "https://opencode.ai/zen/go/v1" },
    upstreamPayload: payload,
    upstreamRequest: { body: {}, headers: {}, url: "http://127.0.0.1/zen/go/v1/chat/completions" }
  }).value;
  assert.equal(official.usage.prompt_tokens_details.cached_tokens, 800);

  const unrelated = hook.transformResponse({
    targetProviderConfig: { baseurl: "https://other.test/v1" },
    upstreamPayload: payload,
    upstreamRequest: { body: {}, headers: {}, url: "https://other.test/v1/chat/completions" }
  }).value;
  assert.equal(unrelated, payload);
  assert.deepEqual(unrelated.usage.prompt_tokens_details, {});
});
