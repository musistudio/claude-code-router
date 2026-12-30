import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { compileRestaiRuntime } from "@miwu/core/gateway/core-runtime/restai.ts";

test("RestAI compiles scoped endpoints and sockets independently for each credential and configuration", () => {
  const type = "openai_responses";
  const provider = {
    name: "Relay",
    models: ["b", "a", "b", "unused"],
    credentials: [
      { id: "backup", apiKey: "second", priority: 2 },
      { id: "main", apiKey: "first", priority: 1 }
    ],
    capabilities: [
      { type, baseUrl: "https://one.test/v1", models: ["a"] },
      { type, baseUrl: "https://two.test/v1", models: ["b"] }
    ]
  };
  const config = { ...createDefaultAppConfig(), Providers: [provider] };
  const runtime = compileRestaiRuntime(config);
  const sockets = runtime.routes.filter(route => route.client_protocol === "openai-responses-ws");
  const expected = [["b", "wss://two.test/v1/responses"], ["a", "wss://one.test/v1/responses"]];
  assert.deepEqual(sockets.map(route => [route.upstream_model, route.upstream_url]), [...expected, ...expected]);
  assert.deepEqual(runtime.providers.map(item => item.apikey), ["first", "second"]);
  assert.deepEqual(provider.credentials.map(item => item.id), ["backup", "main"]);
  runtime.providers[0].models.pop();
  assert.deepEqual(runtime.providers[1].models, ["b", "a", "b"]);
  assert.deepEqual(provider.models, ["b", "a", "b", "unused"]);
  sockets[0].upstream_url = "changed";
  assert.equal(sockets[2].upstream_url, expected[0][1]);

  provider.capabilities[1].baseUrl = "https://three.test/v1";
  provider.credentials[0].enabled = false;
  const updated = compileRestaiRuntime(config);
  assert.equal(updated.providers.length, 1);
  assert.equal(updated.routes.find(route => route.upstream_model === "b").upstream_url, "wss://three.test/v1/responses");
  assert.equal(sockets[2].upstream_url, expected[0][1]);
});

test("model-specific Responses transports keep HTTP and Codex WS routes separate", () => {
  const type = "openai_responses";
  const provider = { name: "Relay", models: ["one", "two"], api_key: "test", responsesTransport: "http",
    capabilities: [
      { type, baseUrl: "https://one.test/v1", models: ["one"], responsesTransport: "websocket" },
      { type, baseUrl: "https://two.test/v1", models: ["two"] }
    ] };
  const { routes } = compileRestaiRuntime({ ...createDefaultAppConfig(), Providers: [provider] });
  assert.deepEqual([...new Set(routes.map(route => route.upstream_url))].sort(),
    ["https://two.test/v1/responses", "wss://one.test/v1/responses"]);
});

test("RestAI accepts configuration when Media Tools need MIWU HTTP routes", () => {
  const config = createDefaultAppConfig();
  config.mediaTools.enabled = true;

  assert.doesNotThrow(() => compileRestaiRuntime(config));
});

test("RestAI accepts configuration when browser automation MCP needs Electron routing", () => {
  const config = createDefaultAppConfig();
  config.toolHub.enabled = true;
  config.toolHub.browserAutomation = true;

  assert.doesNotThrow(() => compileRestaiRuntime(config));
});

test("RestAI accepts routing when global router fallback can retry", () => {
  const config = createDefaultAppConfig();
  config.Router.fallback = { mode: "retry", models: [], retryCount: 1 };

  config.Providers = [{ name: "Provider", baseUrl: "http://127.0.0.1:3456/v1", type: "openai_chat_completions", models: ["beta"] }];
  assert.ok(compileRestaiRuntime(config).routes.length);
});

test("RestAI accepts routing when global router fallback has a model chain", () => {
  const config = createDefaultAppConfig();
  config.Router.fallback = { mode: "model-chain", models: ["Provider/beta"], retryCount: 0 };

  config.Providers = [{ name: "Provider", baseUrl: "http://127.0.0.1:3456/v1", type: "openai_chat_completions", models: ["beta"] }];
  assert.ok(compileRestaiRuntime(config).routes.length);
});

test("RestAI accepts routing when a router rule has fallback", () => {
  const config = createDefaultAppConfig();
  config.Router.rules = [{
    condition: { left: "request.url", operator: "contains", right: "/v1/messages" },
    enabled: true,
    fallback: { mode: "retry", models: [], retryCount: 1 },
    id: "retry-messages",
    name: "Retry messages",
    type: "condition"
  }];

  config.Providers = [{ name: "Provider", baseUrl: "http://127.0.0.1:3456/v1", type: "openai_chat_completions", models: ["beta"] }];
  assert.ok(compileRestaiRuntime(config).routes.length);
});

test("RestAI accepts routing when a profile route has fallback", () => {
  const config = createDefaultAppConfig();
  config.profile.profiles = config.profile.profiles.map((profile) => profile.id === "default-claude-code"
    ? {
        ...profile,
        routing: {
          enabled: true,
          rules: [{
            condition: { left: "request.url", operator: "contains", right: "/v1/messages" },
            enabled: true,
            fallback: { mode: "model-chain", models: ["Provider/beta"], retryCount: 0 },
            id: "profile-fallback",
            name: "Profile fallback",
            type: "condition"
          }]
        }
      }
    : profile);

  config.Providers = [{ name: "Provider", baseUrl: "http://127.0.0.1:3456/v1", type: "openai_chat_completions", models: ["beta"] }];
  assert.ok(compileRestaiRuntime(config).routes.length);
});

test("RestAI allows no-op retry fallback", () => {
  const config = createDefaultAppConfig();
  config.Router.fallback = { mode: "retry", models: [], retryCount: 0 };

  config.Providers = [{ name: "Provider", baseUrl: "http://127.0.0.1:3456/v1", type: "openai_chat_completions", models: ["beta"] }];
  assert.ok(compileRestaiRuntime(config).routes.length);
});
