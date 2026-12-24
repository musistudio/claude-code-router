import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import { compileRestaiRuntime } from "@ccr/core/gateway/core-runtime/restai.ts";

test("RestAI accepts configuration when Media Tools need CCR HTTP routes", () => {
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
          enhancedRoute: false,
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
