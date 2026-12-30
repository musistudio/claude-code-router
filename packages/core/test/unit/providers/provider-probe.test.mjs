import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  newApiKeyUsageFallbackMessageForTest,
  newApiKeyUsageMetersForTest,
  newApiUserSelfMetersForTest
} from "@miwu/core/providers/account-service.ts";
import { detectedProviderFromHeaders, newApiKeyUsageAccountConfig, newApiUserSelfConnectorConfig } from "@miwu/core/providers/new-api.ts";
import {
  checkGatewayProviderConnectivity,
  probeGatewayProvider,
  probeGatewayProviderCandidates
} from "@miwu/core/providers/probe.ts";

test("#1778 Gemini probe does not present an AI Studio API key as an OAuth bearer token", async (t) => {
  const previousFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), headers: new Headers(init.headers) });
    return new Response(JSON.stringify({ error: { message: "Missing contents" } }), { status: 400 });
  };
  t.after(() => { globalThis.fetch = previousFetch; });
  await probeGatewayProvider({ baseUrl: "https://generativelanguage.googleapis.com", apiKey: "AIza-test-key", forceRefresh: true, mode: "protocols", models: ["gemini-test"], protocols: ["gemini_generate_content"] });
  assert.ok(requests.length > 0);
  for (const request of requests) {
    assert.equal(request.headers.get("authorization"), null);
    assert.equal(request.headers.get("x-goog-api-key"), "AIza-test-key");
  }
});

function mockProbeFetch(t, fetch) {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
}

const probeBase = "http://127.0.0.1:49130/v1";
const chat = "openai_chat_completions";
const responses = "openai_responses";

test("catalog discovery only sends GETs, even when refreshing configured models", async t => {
  const requests = [];
  mockProbeFetch(t, async (url, init) => {
    requests.push([init.method, new URL(url).pathname]);
    return Response.json({ data: [{ id: "available" }] });
  });
  const candidate = { baseUrl: probeBase, source: "preset", protocols: [chat], declaredProtocols: [chat] };
  const { probe } = await probeGatewayProviderCandidates({ candidates: [candidate], mode: "models", forceRefresh: true });
  assert.deepEqual(probe.models, ["available"]);
  assert.deepEqual(probe.protocols, []);
  assert.deepEqual(probe.capabilities, []);
  assert.equal(probe.detectedProtocol, undefined);
  await probeGatewayProvider({ baseUrl: probeBase, mode: "models", models: ["existing"], forceRefresh: true });
  const empty = await probeGatewayProvider({ baseUrl: probeBase, mode: "protocols", forceRefresh: true });
  assert.deepEqual(empty.protocols, []);
  assert.equal(empty.detectedProtocol, undefined);
  assert.deepEqual(requests, [["GET", "/v1/models"], ["GET", "/v1/models"]]);
});

test("Responses discovery reads Codex model slugs and reports the preferred endpoint rejection", async t => {
  let denied = true;
  mockProbeFetch(t, async url => {
    if (!denied) return Response.json({ models: [{ slug: "codex-test", display_name: "Test" }] });
    if (new URL(url).pathname !== "/v1/models") return new Response("", { status: 404 });
    return Response.json({ error: { message: "Missing originator: private-key" } }, { status: 403 });
  });
  const request = { candidates: [{ baseUrl: probeBase, protocols: [responses], source: "custom" }],
    apiKey: "private-key", mode: "models", forceRefresh: true };
  const failure = await probeGatewayProviderCandidates(request);
  assert.equal(failure.probe.modelDiscoveryError, "GET /v1/models · HTTP 403 · Missing originator: [redacted]");
  denied = false;
  const success = await probeGatewayProviderCandidates(request);
  assert.deepEqual(success.probe.models, ["codex-test"]);
  assert.equal(success.probe.modelDiscoveryError, undefined);
});

test("cached probe results defer capabilities until serialization and keep the public shape", async t => {
  let requests = 0;
  mockProbeFetch(t, async () => {
    requests++;
    return Response.json({ data: [{ id: "available" }] });
  });
  const request = { baseUrl: "https://integrate.api.nvidia.com/v1", mode: "models", protocols: [chat] };
  const first = await probeGatewayProvider({ ...request, forceRefresh: true });
  assert.equal("catalogUrls" in first, false);
  assert.equal(typeof Object.getOwnPropertyDescriptor(first, "catalogModelMetadata").get, "function");
  const snapshot = structuredClone(first);
  const second = await probeGatewayProvider(request);
  assert.equal(requests, 1);
  assert.equal(snapshot.catalogModelMetadata["qwen/qwen2.5-coder-32b-instruct"].contextWindow, 131072);
  assert.deepEqual(structuredClone(second), snapshot);
  assert.notEqual(first.catalogModelMetadata, second.catalogModelMetadata);
});

test("inference rejects auth errors, validation, rate limits, bad responses and preset fallbacks", async t => {
  for (const [status, body] of [
    [400, { message: "input required" }], [401, {}], [403, {}], [404, {}],
    [422, {}], [429, {}], [500, {}], [200, "<html>Welcome</html>"], [200, { id: "ok" }],
    [200, { error: { message: "invalid key" }, choices: [{ message: {} }] }],
    [200, { object: "response", output: [] }]
  ]) {
    mockProbeFetch(t, async () => typeof body === "string" ? new Response(body) : Response.json(body, { status }));
    const request = { candidates: [{ baseUrl: probeBase, source: "preset", protocols: [chat], declaredProtocols: [chat] }],
      models: ["real-model"], forceRefresh: true };
    const { probe } = await probeGatewayProviderCandidates(request);
    assert.equal(probe.detectedProtocol, undefined);
    assert.deepEqual(probe.capabilities, []);
    const report = await checkGatewayProviderConnectivity(request);
    assert.equal(report.passed.length, 0);
    assert.equal(report.failed.length, 1);
  }
});

test("protocol failures preserve the endpoint, status and sanitized upstream reason", async t => {
  const request = {
    candidates: [{ baseUrl: probeBase, protocols: [chat], source: "custom" }],
    models: ["one"], apiKey: "secret-key", extraHeaders: { "X-Tenant": "private-tenant" }, forceRefresh: true
  };
  for (const [reply, status, expected] of [
    [() => Response.json({ error: { message: "Invalid secret-key for private-tenant" } }, { status: 403 }), 403,
      "HTTP 403: Invalid [redacted] for [redacted]"],
    [() => new Response("Please retry later", { status: 429 }), 429, "HTTP 429: Please retry later"],
    [() => Response.json({ detail: "Model disabled" }, { status: 400 }), 400, "HTTP 400: Model disabled"],
    [() => { throw new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") }); }, undefined, "ECONNREFUSED"]
  ]) {
    mockProbeFetch(t, reply);
    const { failed } = await checkGatewayProviderConnectivity(request);
    const row = failed[0].protocols[0];
    assert.equal(row.endpoint, probeBase + "/chat/completions");
    assert.equal(row.status, status);
    assert.equal(row.message, expected);
  }
});

test("each selected model sends the matching inference payload for each chat protocol", async t => {
  const calls = [];
  mockProbeFetch(t, async (url, init) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body);
    calls.push({ body, path, method: init.method, tenant: new Headers(init.headers).get("x-tenant") });
    if (path.endsWith("/chat/completions") && body.model === "alpha") return Response.json({ choices: [{ message: { content: "ok" } }] });
    if (path.endsWith("/responses") && body.model === "beta") return Response.json({ object: "response", output: [] });
    if (path.endsWith("/messages") && body.model === "alpha") return Response.json({ type: "message", content: [] });
    if (path.endsWith("/interactions") && body.model === "beta") return Response.json({ id: "it", outputs: [] });
    if (path.endsWith("/models/beta:generateContent")) return Response.json({ candidates: [{ content: {} }] });
    return Response.json({ error: { message: "unsupported" } }, { status: 400 });
  });
  const protocols = [chat, responses, "anthropic_messages", "gemini_generate_content", "gemini_interactions", "openai_image_generations"];
  const request = { candidates: [{ baseUrl: probeBase, source: "custom", protocols }],
    extraHeaders: { "x-tenant": "tenant" }, extraBody: { models: { alpha: { vendor: "yes" } } },
    models: ["alpha", "beta", "alpha", "failed"], forceRefresh: true };
  const report = await checkGatewayProviderConnectivity(request);
  assert.deepEqual(report.passed.map(r => r.model), ["alpha", "beta"]);
  assert.deepEqual(report.failed.map(r => r.model), ["failed"]);
  assert.deepEqual(report.probe.protocolModels, {
    [chat]: ["alpha"], [responses]: ["beta"], anthropic_messages: ["alpha"],
    gemini_generate_content: ["beta"], gemini_interactions: ["beta"]
  });
  assert.equal(calls.length, 15);
  assert.ok(calls.every(({ body, path, method, tenant }) => method === "POST" && tenant === "tenant" &&
    (body.model ? (body.input === "ping" || body.messages?.[0].content === "ping") :
      path.endsWith(":generateContent") && body.contents[0].parts[0].text === "ping")));
  assert.ok(calls.filter(c => c.body.model === "alpha").every(c => c.body.vendor === "yes"));
  assert.ok(calls.every(c => !c.path.includes("generations") && !("models" in c.body)));
  const { probe } = await probeGatewayProviderCandidates({ ...request, mode: "protocols" });
  assert.deepEqual(probe.protocolModels, report.probe.protocolModels);
  assert.deepEqual(probe.capabilities, report.probe.capabilities);
});

test("Chat retries a rejected token limit only when the upstream requests max_completion_tokens", async t => {
  const bodies = [];
  mockProbeFetch(t, async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return body.max_completion_tokens
      ? Response.json({ choices: [{ message: { content: "ok" } }] })
      : Response.json({ error: { message: "Unsupported parameter max_tokens, use max_completion_tokens instead" } }, { status: 400 });
  });
  const result = await probeGatewayProvider({ baseUrl: probeBase, protocols: [chat], models: ["alpha"], forceRefresh: true });
  assert.equal(result.detectedProtocol, chat);
  assert.deepEqual(bodies.map(b => [b.max_tokens, b.max_completion_tokens]), [[16, undefined], [undefined, 16]]);
});

test("a completed Responses payload is not evidence of Gemini Interactions support", async t => {
  mockProbeFetch(t, async () => Response.json({ id: "resp", status: "completed", object: "response", output: [] }));
  const result = await probeGatewayProvider({ baseUrl: probeBase, protocols: ["gemini_interactions"], models: ["alpha"], forceRefresh: true });
  assert.equal(result.detectedProtocol, undefined);
});

test("successful streaming Responses probes require a terminal event", async t => {
  let event = "response.failed";
  mockProbeFetch(t, async () => new Response('data: ' + JSON.stringify({ type: event, response: { id: "r", output: [] } }) + '\n\n',
    { headers: { "content-type": "text/event-stream" } }));
  const request = { baseUrl: probeBase, protocols: [responses], models: ["alpha"], forceRefresh: true };
  assert.equal((await probeGatewayProvider(request)).detectedProtocol, undefined);
  event = "response.completed";
  assert.equal((await probeGatewayProvider(request)).detectedProtocol, responses);
});

test("NVIDIA probe never requests or persists the Responses protocol", async (t) => {
  const previousFetch = globalThis.fetch;
  const paths = [];

  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    paths.push(url.pathname);
    return new Response(JSON.stringify({ error: { message: "Unauthorized" } }), {
      headers: { "content-type": "application/json" },
      status: 401
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const probe = await probeGatewayProvider({
    baseUrl: "https://integrate.api.nvidia.com/v1",
    forceRefresh: true,
    mode: "protocols",
    models: ["test"],
    protocols: ["openai_responses", "openai_chat_completions"]
  });

  assert.deepEqual(paths, ["/v1/chat/completions"]);
  assert.deepEqual(
    probe.protocols.map(({ protocol, status, supported }) => ({ protocol, status, supported })),
    [{ protocol: "openai_chat_completions", status: 401, supported: false }]
  );
  assert.deepEqual(probe.capabilities, []);
  assert.equal(probe.detectedProtocol, undefined);
  assert.equal(
    probe.catalogModelMetadata?.["qwen/qwen2.5-coder-32b-instruct"]?.contextWindow,
    131072
  );
});

test("candidate protocol probe carries the entered API key and Authorization fallback", async (t) => {
  const previousFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({
      authorization: headers.get("authorization"),
      pathname: url.pathname,
      protocol: url.pathname.includes("/messages")
        ? "anthropic"
        : url.pathname.includes(":generateContent")
          ? "gemini"
          : "openai",
      xApiKey: headers.get("x-api-key"),
      xGoogApiKey: headers.get("x-goog-api-key")
    });

    return new Response(JSON.stringify({ error: { message: "Unauthorized" } }), {
      headers: { "content-type": "application/json" },
      status: 401
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  await probeGatewayProviderCandidates({
    apiKey: "sk-probe-key",
    candidates: [{
      baseUrl: "http://127.0.0.1:49124",
      protocols: ["openai_chat_completions", "anthropic_messages", "gemini_generate_content"],
      source: "custom"
    }],
    forceRefresh: true,
    mode: "protocols",
    models: ["selected-model"],
    protocols: ["openai_chat_completions", "anthropic_messages", "gemini_generate_content"]
  });

  assert.deepEqual(
    calls.map((call) => call.protocol),
    ["openai", "anthropic", "gemini"]
  );
  assert.equal(calls[0]?.authorization, "Bearer sk-probe-key");
  assert.equal(calls[1]?.authorization, "Bearer sk-probe-key");
  assert.equal(calls[1]?.xApiKey, "sk-probe-key");
  assert.equal(calls[2]?.authorization, "Bearer sk-probe-key");
  assert.equal(calls[2]?.xGoogApiKey, "sk-probe-key");
});

test("model discovery carries Authorization fallback for protocol-specific API keys", async (t) => {
  const previousFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({
      authorization: headers.get("authorization"),
      key: url.searchParams.get("key"),
      pathname: url.pathname,
      xApiKey: headers.get("x-api-key"),
      xGoogApiKey: headers.get("x-goog-api-key")
    });

    return new Response(JSON.stringify({ data: [] }), {
      headers: { "content-type": "application/json" },
      status: 200
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  await probeGatewayProvider({
    apiKey: "Bearer sk-model-key",
    baseUrl: "http://127.0.0.1:49124",
    forceRefresh: true,
    mode: "models",
    protocols: ["openai_chat_completions", "anthropic_messages", "gemini_generate_content"]
  });

  const modelCalls = calls.filter((call) => call.pathname.endsWith("/models"));
  assert.equal(modelCalls.length >= 3, true);
  assert.equal(calls.every((call) => call.authorization === "Bearer sk-model-key"), true);
  assert.equal(modelCalls.some((call) => call.xApiKey === "sk-model-key"), true);
  assert.equal(
    modelCalls.some((call) => call.key === "sk-model-key" && call.xGoogApiKey === "sk-model-key"),
    true
  );
});

test("connectivity probe applies provider plugin auth for local agent imports", async (t) => {
  const previousFetch = globalThis.fetch;
  let called = false;

  globalThis.fetch = async (input, init) => {
    called = true;
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);

    assert.equal(url.origin, "http://127.0.0.1:49123");
    assert.equal(url.pathname, "/v1/chat/completions");
    assert.equal(url.searchParams.get("key"), "plugin-query-key");
    assert.equal(headers.get("authorization"), "Bearer plugin-token");
    assert.equal(headers.get("x-local-agent"), "opencode");

    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
      headers: { "content-type": "application/json" },
      status: 200
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const report = await checkGatewayProviderConnectivity({
    apiKey: "miwu-local-agent-login",
    candidates: [{
      baseUrl: "http://127.0.0.1:49123/v1",
      name: "Local Agent",
      protocols: ["openai_chat_completions"],
      source: "preset"
    }],
    forceRefresh: true,
    models: ["local-model"],
    providerPlugins: [{
      auth: {
        headers: {
          authorization: "Bearer plugin-token",
          "x-local-agent": "opencode"
        },
        query: {
          key: "plugin-query-key"
        },
        removeHeaders: ["authorization"]
      }
    }],
    protocols: ["openai_chat_completions"]
  });

  assert.equal(called, true);
  assert.equal(report.passed.length, 1);
  assert.equal(report.failed.length, 0);
  assert.equal(report.results[0]?.supported, true);
});

test("connectivity probe applies provider plugin request transforms", async (t) => {
  const previousFetch = globalThis.fetch;
  let called = false;

  globalThis.fetch = async (input, init) => {
    called = true;
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body ?? "{}"));

    assert.equal(url.origin, "http://127.0.0.1:49124");
    assert.equal(url.pathname, "/v1/responses");
    assert.equal(url.searchParams.get("probe_model"), "probe-model");
    assert.equal(headers.get("x-probe-model"), "probe-model");
    assert.equal(body.model, "probe-model");
    assert.equal(body.max_output_tokens, undefined);

    return new Response(JSON.stringify({ id: "ok", object: "response", output: [] }), {
      headers: { "content-type": "application/json" },
      status: 200
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const report = await checkGatewayProviderConnectivity({
    apiKey: "sk-test",
    candidates: [{
      baseUrl: "http://127.0.0.1:49124/v1",
      name: "Local Agent",
      protocols: ["openai_responses"],
      source: "custom"
    }],
    forceRefresh: true,
    models: ["probe-model"],
    providerPlugins: [{
      request: {
        bodyRemove: ["max_output_tokens"],
        headers: {
          "x-probe-model": "{{ model }}"
        },
        query: {
          probe_model: "{{ request.body.model }}"
        }
      }
    }],
    protocols: ["openai_responses"]
  });

  assert.equal(called, true);
  assert.equal(report.passed.length, 1);
  assert.equal(report.failed.length, 0);
});

test("connectivity probe refreshes Codex OAuth plugin auth", async (t) => {
  const previousFetch = globalThis.fetch;
  const accessToken = jwt({
    "https://api.openai.com/auth": {
      chatgpt_account_id: "acct-refreshed"
    },
    exp: Math.floor(Date.now() / 1000) + 3600,
    scope: "api.connectors.read api.connectors.invoke"
  });
  const calls = [];

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({
      authorization: headers.get("authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      chatgptAccountId: headers.get("chatgpt-account-id"),
      method: init?.method,
      pathname: url.pathname,
      url: url.toString()
    });

    if (url.toString() === "http://127.0.0.1:49122/oauth/token") {
      return new Response(JSON.stringify({
        access_token: accessToken,
        refresh_token: "refresh-next"
      }), {
        headers: { "content-type": "application/json" },
        status: 200
      });
    }

    if (url.origin === "http://127.0.0.1:49122" && url.pathname === "/codex/responses") {
      const ok =
        headers.get("authorization") === `Bearer ${accessToken}` &&
        headers.get("chatgpt-account-id") === "acct-refreshed";
      return new Response(JSON.stringify(ok ? { id: "ok", object: "response", output: [] } : { error: { message: "Unauthorized" } }), {
        headers: { "content-type": "application/json" },
        status: ok ? 200 : 401
      });
    }

    return new Response(JSON.stringify({ error: { message: "Unexpected request" } }), {
      headers: { "content-type": "application/json" },
      status: 404
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const report = await checkGatewayProviderConnectivity({
    apiKey: "miwu-local-agent-login",
    candidates: [{
      baseUrl: "http://127.0.0.1:49122/codex",
      name: "Codex API",
      protocols: ["openai_responses"],
      source: "custom"
    }],
    forceRefresh: true,
    models: ["gpt-5-codex"],
    providerPlugins: [{
      codexOauth: {
        refreshToken: "refresh-current",
        tokenEndpoint: "http://127.0.0.1:49122/oauth/token"
      },
      key: "miwu-local-agent-codex-api-codex-oauth",
      providerName: "Codex API"
    }],
    protocols: ["openai_responses"]
  });

  assert.equal(report.passed.length, 1);
  assert.equal(report.failed.length, 0);
  assert.deepEqual(calls.map((call) => call.pathname), ["/oauth/token", "/codex/responses"]);
  assert.deepEqual(calls[0]?.body, {
    client_id: "app_EMoamEEZ73f0CkXaXp7hrann",
    grant_type: "refresh_token",
    refresh_token: "refresh-current",
    scope: "openid profile email offline_access"
  });
  assert.equal(calls[1]?.authorization, `Bearer ${accessToken}`);
  assert.equal(calls[1]?.chatgptAccountId, "acct-refreshed");
});

test("connectivity probe applies Codex request defaults for OAuth plugins", async (t) => {
  const previousFetch = globalThis.fetch;
  const accessToken = jwt({
    "https://api.openai.com/auth": {
      chatgpt_account_id: "acct-codex-defaults"
    },
    exp: Math.floor(Date.now() / 1000) + 3600,
    scope: "api.connectors.read api.connectors.invoke"
  });
  let requestBody;

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    requestBody = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (url.toString() === "https://chatgpt.com/backend-api/codex/responses") {
      const ok =
        headers.get("authorization") === `Bearer ${accessToken}` &&
        headers.get("chatgpt-account-id") === "acct-codex-defaults" &&
        requestBody?.max_output_tokens === undefined;
      return new Response(JSON.stringify(ok ? { id: "ok", object: "response", output: [] } : { error: { message: "Bad request" } }), {
        headers: { "content-type": "application/json" },
        status: ok ? 200 : 400
      });
    }

    return new Response(JSON.stringify({ error: { message: "Unexpected request" } }), {
      headers: { "content-type": "application/json" },
      status: 404
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const report = await checkGatewayProviderConnectivity({
    apiKey: "miwu-local-agent-login",
    candidates: [{
      baseUrl: "https://chatgpt.com/backend-api/codex",
      name: "Codex API",
      protocols: ["openai_responses"],
      source: "custom"
    }],
    forceRefresh: true,
    models: ["gpt-5-codex"],
    providerPlugins: [{
      codexOauth: {
        accessToken
      },
      key: "miwu-local-agent-codex-api-codex-oauth",
      providerName: "Codex API"
    }],
    protocols: ["openai_responses"]
  });

  assert.equal(report.passed.length, 1);
  assert.equal(report.failed.length, 0);
  assert.equal(requestBody?.model, "gpt-5-codex");
  assert.equal(requestBody?.max_output_tokens, undefined);
});

test("connectivity probe prefers live Codex auth over saved OAuth plugin tokens", async (t) => {
  useTemporaryCodexHome(t, "miwu-codex-probe-live-over-plugin-");
  const previousFetch = globalThis.fetch;
  const savedToken = jwt({
    "https://api.openai.com/auth": {
      chatgpt_account_id: "acct-saved-plugin"
    },
    exp: Math.floor(Date.now() / 1000) + 3600,
    scope: "api.connectors.read api.connectors.invoke"
  });
  const liveToken = jwt({
    "https://api.openai.com/auth": {
      chatgpt_account_id: "acct-live-token"
    },
    exp: Math.floor(Date.now() / 1000) + 3600,
    scope: "api.connectors.read api.connectors.invoke"
  });
  const calls = [];

  fs.mkdirSync(path.join(process.env.MIWU_INTERNAL_HOME_DIR, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(process.env.MIWU_INTERNAL_HOME_DIR, ".codex", "auth.json"), JSON.stringify({
    tokens: {
      access_token: liveToken,
      account_id: "acct-live-file",
      refresh_token: "refresh-live"
    }
  }));

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({
      authorization: headers.get("authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      chatgptAccountId: headers.get("chatgpt-account-id"),
      pathname: url.pathname,
      url: url.toString()
    });

    if (url.toString() === "https://chatgpt.com/backend-api/codex/responses") {
      const ok =
        headers.get("authorization") === `Bearer ${liveToken}` &&
        headers.get("chatgpt-account-id") === "acct-live-file";
      return new Response(JSON.stringify(ok ? { id: "ok", object: "response", output: [] } : { error: { message: "Unauthorized" } }), {
        headers: { "content-type": "application/json" },
        status: ok ? 200 : 401
      });
    }

    return new Response(JSON.stringify({ error: { message: "Unexpected request" } }), {
      headers: { "content-type": "application/json" },
      status: 404
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const report = await checkGatewayProviderConnectivity({
    apiKey: "miwu-local-agent-login",
    candidates: [{
      baseUrl: "https://chatgpt.com/backend-api/codex",
      name: "Codex API",
      protocols: ["openai_responses"],
      source: "custom"
    }],
    forceRefresh: true,
    models: ["gpt-5-codex"],
    providerPlugins: [{
      codexOauth: {
        accessToken: savedToken,
        accountId: "acct-saved-plugin"
      },
      key: "miwu-local-agent-codex-api-codex-oauth",
      providerName: "Codex API"
    }],
    protocols: ["openai_responses"]
  });

  assert.equal(report.passed.length, 1);
  assert.equal(report.failed.length, 0);
  assert.deepEqual(calls.map((call) => call.pathname), ["/backend-api/codex/responses"]);
  assert.equal(calls[0]?.authorization, `Bearer ${liveToken}`);
  assert.equal(calls[0]?.chatgptAccountId, "acct-live-file");
  assert.equal(calls[0]?.body?.max_output_tokens, undefined);
});

test("connectivity probe shares concurrent Codex OAuth refreshes", async (t) => {
  const previousFetch = globalThis.fetch;
  const accessToken = jwt({
    "https://api.openai.com/auth": {
      chatgpt_account_id: "acct-shared-refresh"
    },
    exp: Math.floor(Date.now() / 1000) + 3600,
    scope: "api.connectors.read api.connectors.invoke"
  });
  let refreshCalls = 0;
  let responseCalls = 0;

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);

    if (url.toString() === "http://127.0.0.1:49125/oauth/token") {
      refreshCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response(JSON.stringify({
        access_token: accessToken,
        refresh_token: "refresh-shared-next"
      }), {
        headers: { "content-type": "application/json" },
        status: 200
      });
    }

    if (url.origin === "http://127.0.0.1:49125" && url.pathname === "/codex/responses") {
      responseCalls += 1;
      const ok =
        headers.get("authorization") === `Bearer ${accessToken}` &&
        headers.get("chatgpt-account-id") === "acct-shared-refresh";
      return new Response(JSON.stringify(ok ? { id: "ok", object: "response", output: [] } : { error: { message: "Unauthorized" } }), {
        headers: { "content-type": "application/json" },
        status: ok ? 200 : 401
      });
    }

    return new Response(JSON.stringify({ error: { message: "Unexpected request" } }), {
      headers: { "content-type": "application/json" },
      status: 404
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const report = await checkGatewayProviderConnectivity({
    apiKey: "miwu-local-agent-login",
    candidates: [{
      baseUrl: "http://127.0.0.1:49125/codex",
      name: "Codex API",
      protocols: ["openai_responses"],
      source: "custom"
    }],
    forceRefresh: true,
    models: ["gpt-5-a", "gpt-5-b"],
    providerPlugins: [{
      codexOauth: {
        refreshToken: "refresh-shared-current",
        tokenEndpoint: "http://127.0.0.1:49125/oauth/token"
      },
      key: "miwu-local-agent-codex-api-codex-oauth",
      providerName: "Codex API"
    }],
    protocols: ["openai_responses"]
  });

  assert.equal(refreshCalls, 1);
  assert.equal(responseCalls, 2);
  assert.equal(report.passed.length, 2);
  assert.equal(report.failed.length, 0);
});

test("connectivity probe recovers Codex OAuth auth when saved plugin is missing", async (t) => {
  useTemporaryCodexHome(t, "miwu-codex-probe-live-auth-");
  const previousFetch = globalThis.fetch;
  const accessToken = jwt({
    "https://api.openai.com/auth": {
      chatgpt_account_id: "acct-live-probe"
    },
    exp: Math.floor(Date.now() / 1000) + 3600,
    scope: "api.connectors.read api.connectors.invoke"
  });
  const calls = [];

  fs.mkdirSync(path.join(process.env.MIWU_INTERNAL_HOME_DIR, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(process.env.MIWU_INTERNAL_HOME_DIR, ".codex", "auth.json"), JSON.stringify({
    tokens: {
      refresh_token: "refresh-live"
    }
  }));

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({
      authorization: headers.get("authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      chatgptAccountId: headers.get("chatgpt-account-id"),
      pathname: url.pathname,
      url: url.toString()
    });

    if (url.toString() === "https://auth.openai.com/oauth/token") {
      return new Response(JSON.stringify({
        access_token: accessToken
      }), {
        headers: { "content-type": "application/json" },
        status: 200
      });
    }

    if (url.toString() === "https://chatgpt.com/backend-api/codex/responses") {
      const ok =
        headers.get("authorization") === `Bearer ${accessToken}` &&
        headers.get("chatgpt-account-id") === "acct-live-probe";
      return new Response(JSON.stringify(ok ? { id: "ok", object: "response", output: [] } : { error: { message: "Unauthorized" } }), {
        headers: { "content-type": "application/json" },
        status: ok ? 200 : 401
      });
    }

    return new Response(JSON.stringify({ error: { message: "Unexpected request" } }), {
      headers: { "content-type": "application/json" },
      status: 404
    });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });

  const report = await checkGatewayProviderConnectivity({
    apiKey: "miwu-local-agent-login",
    candidates: [{
      baseUrl: "https://chatgpt.com/backend-api/codex",
      name: "Codex API",
      protocols: ["openai_responses"],
      source: "custom"
    }],
    forceRefresh: true,
    models: ["gpt-5.5"],
    providerPlugins: [],
    protocols: ["openai_responses"]
  });

  assert.equal(report.passed.length, 1);
  assert.equal(report.failed.length, 0);
  assert.deepEqual(calls.map((call) => call.pathname), ["/oauth/token", "/backend-api/codex/responses"]);
  assert.equal(calls[0]?.body?.refresh_token, "refresh-live");
  assert.equal(calls[1]?.authorization, `Bearer ${accessToken}`);
  assert.equal(calls[1]?.chatgptAccountId, "acct-live-probe");
  assert.equal(calls[1]?.body?.max_output_tokens, undefined);
});

test("New API response headers enable key quota account connector", () => {
  assert.equal(detectedProviderFromHeaders({ "X-New-Api-Version": "0.8.0" }), "new-api");
  assert.equal(detectedProviderFromHeaders({ "x-oneapi-request-id": "req-1" }), "new-api");
  assert.equal(detectedProviderFromHeaders({ "content-type": "application/json" }), undefined);

  const account = newApiKeyUsageAccountConfig("https://gateway.example/v1");
  const connector = account.connectors?.[0];
  assert.equal(account.enabled, true);
  assert.equal(connector?.type, "http-json");
  assert.equal(connector?.endpoint, "https://gateway.example/api/usage/token/");
  assert.equal(connector?.parser, "new-api-key-usage");
  assert.equal(connector?.mapping.meters[0]?.kind, "quota");
  assert.equal(connector?.mapping.meters[0]?.remaining, "$.data.total_available");
  assert.equal(connector?.mapping.meters[0]?.limit, "$.data.total_granted");
  assert.equal(connector?.mapping.meters[0]?.used, "$.data.total_used");

  const userBalanceConnector = newApiUserSelfConnectorConfig("https://gateway.example/v1");
  assert.equal(userBalanceConnector.endpoint, "https://gateway.example/api/user/self");
  assert.equal(userBalanceConnector.parser, "new-api-user-self");
  assert.equal(userBalanceConnector.headers?.["New-Api-User"], "<user-id>");
});

test("New API key usage parser ignores keys without a dedicated quota", () => {
  const payload = {
    code: true,
    data: {
      name: "default",
      total_available: 0,
      total_granted: 0,
      total_used: 0,
      unlimited_quota: true
    },
    message: "ok"
  };

  assert.deepEqual(newApiKeyUsageMetersForTest(payload), []);
  assert.match(newApiKeyUsageFallbackMessageForTest(payload), /no dedicated quota/i);
});

test("New API user self parser returns user balance", () => {
  const payload = {
    data: {
      quota: 1250,
      used_quota: 250
    },
    message: "",
    success: true
  };

  assert.deepEqual(newApiUserSelfMetersForTest(payload), [{
    id: "new_api_user_balance",
    kind: "balance",
    label: "User balance",
    limit: 1500,
    remaining: 1250,
    source: "http-json",
    unit: "quota",
    used: 250
  }]);
});

test("OpenCode Go model discovery only returns models for the requested protocol", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "miwu-probe-opencode-"));
  const previousHome = process.env.MIWU_INTERNAL_HOME_DIR;
  const previousFetch = globalThis.fetch;
  process.env.MIWU_INTERNAL_HOME_DIR = home;
  fs.mkdirSync(path.join(home, ".cache", "opencode"), { recursive: true });
  fs.writeFileSync(path.join(home, ".cache", "opencode", "models.json"), JSON.stringify({
    "opencode-go": {
      api: "https://opencode.ai/zen/go/v1",
      models: {
        "go-chat": { name: "Go Chat", provider: { npm: "@ai-sdk/openai-compatible" } },
        "go-responses": { name: "Go Responses", provider: { npm: "@ai-sdk/openai" } },
        "stale-chat": { name: "Stale Chat", provider: { npm: "@ai-sdk/openai-compatible" } },
        "stale-responses": { name: "Stale Responses", provider: { npm: "@ai-sdk/openai" } }
      },
      name: "OpenCode Go",
      npm: "@ai-sdk/openai-compatible"
    }
  }));
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: [{ id: "go-chat" }, { id: "go-responses" }]
  }), { headers: { "content-type": "application/json" }, status: 200 });
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousHome === undefined) {
      delete process.env.MIWU_INTERNAL_HOME_DIR;
    } else {
      process.env.MIWU_INTERNAL_HOME_DIR = previousHome;
    }
    fs.rmSync(home, { force: true, recursive: true });
  });

  const probe = await probeGatewayProvider({
    baseUrl: "https://opencode.ai/zen/go/v1",
    forceRefresh: true,
    mode: "models",
    protocols: ["openai_responses", "openai_chat_completions"]
  });
  assert.deepEqual(probe.models, ["go-chat", "go-responses"]);
  assert.deepEqual(probe.protocolModels, {
    openai_chat_completions: ["go-chat"],
    openai_responses: ["go-responses"]
  });

  const normalizedProbe = await probeGatewayProvider({
    baseUrl: "https://opencode.ai/zen/go",
    forceRefresh: true,
    mode: "models",
    protocols: ["openai_responses"]
  });
  assert.deepEqual(normalizedProbe.models, ["go-responses"]);
});

test("OpenCode Go model discovery keeps live models when the local catalog has no protocol models", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "miwu-probe-opencode-empty-"));
  const previousHome = process.env.MIWU_INTERNAL_HOME_DIR;
  const previousFetch = globalThis.fetch;
  process.env.MIWU_INTERNAL_HOME_DIR = home;
  fs.mkdirSync(path.join(home, ".cache", "opencode"), { recursive: true });
  fs.writeFileSync(path.join(home, ".cache", "opencode", "models.json"), JSON.stringify({
    "opencode-go": {
      api: "https://opencode.ai/zen/go/v1",
      name: "OpenCode Go"
    }
  }));
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: [{ id: "go-new" }]
  }), { headers: { "content-type": "application/json" }, status: 200 });
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousHome === undefined) {
      delete process.env.MIWU_INTERNAL_HOME_DIR;
    } else {
      process.env.MIWU_INTERNAL_HOME_DIR = previousHome;
    }
    fs.rmSync(home, { force: true, recursive: true });
  });

  const probe = await probeGatewayProvider({
    baseUrl: "https://opencode.ai/zen/go/v1",
    forceRefresh: true,
    mode: "models",
    protocols: ["openai_chat_completions"]
  });
  assert.deepEqual(probe.models, ["go-new"]);
  assert.equal(probe.protocolModels, undefined);
});

test("OpenCode Zen model discovery keeps paid models when the probe supplies an API key", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "miwu-probe-opencode-paid-"));
  const previousHome = process.env.MIWU_INTERNAL_HOME_DIR;
  const previousFetch = globalThis.fetch;
  process.env.MIWU_INTERNAL_HOME_DIR = home;
  fs.mkdirSync(path.join(home, ".cache", "opencode"), { recursive: true });
  fs.writeFileSync(path.join(home, ".cache", "opencode", "models.json"), JSON.stringify({
    opencode: {
      api: "https://opencode.ai/zen/v1",
      models: {
        "free-model": { cost: { input: 0, output: 0 }, name: "Free Model", provider: { npm: "@ai-sdk/openai-compatible" } },
        "paid-model": { cost: { input: 3, output: 15 }, name: "Paid Model", provider: { npm: "@ai-sdk/openai-compatible" } }
      },
      name: "OpenCode Zen",
      npm: "@ai-sdk/openai-compatible"
    }
  }));
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: [{ id: "free-model" }, { id: "paid-model" }]
  }), { headers: { "content-type": "application/json" }, status: 200 });
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousHome === undefined) {
      delete process.env.MIWU_INTERNAL_HOME_DIR;
    } else {
      process.env.MIWU_INTERNAL_HOME_DIR = previousHome;
    }
    fs.rmSync(home, { force: true, recursive: true });
  });

  const probe = await probeGatewayProvider({
    apiKey: "paid-zen-key",
    baseUrl: "https://opencode.ai/zen/v1",
    forceRefresh: true,
    mode: "models",
    protocols: ["openai_chat_completions"]
  });
  assert.deepEqual(probe.models, ["free-model", "paid-model"]);
  assert.deepEqual(probe.protocolModels, {
    openai_chat_completions: ["free-model", "paid-model"]
  });
});

function jwt(payload) {
  return [
    base64url({ alg: "none", typ: "JWT" }),
    base64url(payload),
    ""
  ].join(".");
}

function base64url(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function useTemporaryCodexHome(t, prefix) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const previousHome = process.env.MIWU_INTERNAL_HOME_DIR;
  process.env.MIWU_INTERNAL_HOME_DIR = home;
  t.after(() => {
    if (previousHome === undefined) {
      delete process.env.MIWU_INTERNAL_HOME_DIR;
    } else {
      process.env.MIWU_INTERNAL_HOME_DIR = previousHome;
    }
  });
  return home;
}


test("#1941 a model-only Codex token passes inference probing without connector authorization", async (t) => {
  const accessToken = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, scope: "openid profile email offline_access" });
  const previousFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input); urls.push(url);
    assert.ok(!url.includes("/oauth/"), "model inference must not force connector reauthorization");
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${accessToken}`);
    return new Response(JSON.stringify({ id: "model-only-ok", output: [] }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = previousFetch; });
  const report = await checkGatewayProviderConnectivity({ apiKey: "miwu-local-agent-login", forceRefresh: true,
    candidates: [{ baseUrl: "http://127.0.0.1:49131/codex", name: "Model Only Codex", protocols: ["openai_responses"], source: "custom" }],
    models: ["gpt-5-codex"], protocols: ["openai_responses"],
    providerPlugins: [{ key: "miwu-local-agent-model-only-codex-oauth", providerName: "Model Only Codex",
      codexOauth: { accessToken, refreshToken: "unused", tokenEndpoint: "http://127.0.0.1:49131/oauth/token", required: true } }] });
  assert.equal(report.failed.length, 0);
  assert.equal(report.passed.length, 1);
  assert.equal(urls.length, 1);
});

test("Codex WS and HTTP Responses are verified independently per model", async t => {
  const { createServer } = await import("node:http");
  const { WebSocketServer } = await import("ws");
  const server = createServer((req, res) => {
    res.writeHead(403).end();
  });
  const sockets = new WebSocketServer({ noServer: true });
  let upgrades = 0;
  server.on("upgrade", (req, socket, head) => {
    upgrades++;
    if (req.headers["x-test"] === "reject") {
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 11\r\n\r\nWS disabled");
      return;
    }
    assert.equal(req.url, "/v1/responses");
    assert.equal(req.headers.authorization, "Bearer test-key");
    assert.equal(req.headers["x-test"], "custom");
    assert.equal(req.headers["user-agent"], "codex_cli_rs/1.2.3");
    assert.equal(req.headers.originator, "codex_cli_rs");
    assert.match(req.headers["openai-beta"], /responses_websockets/);
    sockets.handleUpgrade(req, socket, head, ws => {
      ws.once("message", data => {
        const frame = JSON.parse(data.toString());
        assert.equal(frame.type, "response.create");
        assert.equal(frame.stream, true);
        assert.equal(frame.input, "ping");
        ws.send(JSON.stringify({ type: "response.created" }));
        if (frame.model === "closed") return ws.close();
        ws.send(JSON.stringify(frame.model === "ws-only"
          ? { type: "response.completed", response: { id: "resp", output: [] } }
          : { type: "error", error: { message: "WS rejected" } }));
      });
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { sockets.close(); server.close(); });
  mockProbeFetch(t, async (_, init) => JSON.parse(init.body).model === "http-only"
    ? Response.json({ object: "response", output: [] }) : new Response("", { status: 403 }));
  const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
  const request = {
    candidates: [{ baseUrl, protocols: [responses], source: "custom" }],
    apiKey: "test-key", extraHeaders: { "X-Test": "custom", "User-Agent": "codex_cli_rs/1.2.3", originator: "codex_cli_rs" }, models: ["http-only", "ws-only", "closed"]
  };
  await checkGatewayProviderConnectivity(request);
  assert.equal(upgrades, 0);
  const { probe, passed, failed } = await checkGatewayProviderConnectivity({ ...request, checkCodexWs: true });
  assert.deepEqual(passed.map(row => row.model), ["http-only", "ws-only"]);
  assert.deepEqual(failed.map(row => row.model), ["closed"]);
  assert.deepEqual(probe.capabilities.map(cap => [cap.responsesTransport, cap.models]), [
    ["http", ["http-only"]], ["websocket", ["ws-only"]]
  ]);
  assert.equal(upgrades, 3);
  assert.deepEqual(probe.protocols.map(row => [row.model, row.supported, row.codexWs.supported]), [
    ["http-only", true, false], ["ws-only", false, true], ["closed", false, false]
  ]);
  assert.equal(probe.protocols[0].codexWs.message, "WS rejected");
  assert.deepEqual(probe.protocolModels, { [responses]: ["http-only"] });
  const rejected = await checkGatewayProviderConnectivity({
    ...request, checkCodexWs: true, models: ["http-only"], extraHeaders: { "X-Test": "reject" }
  });
  assert.equal(rejected.probe.protocols[0].supported, true);
  assert.equal(rejected.probe.protocols[0].codexWs.status, 403);
  assert.equal(rejected.probe.protocols[0].codexWs.message, "WS disabled");
  assert.equal(rejected.probe.protocols[0].codexWs.supported, false);
});
