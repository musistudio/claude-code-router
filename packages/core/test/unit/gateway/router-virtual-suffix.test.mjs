import assert from "node:assert/strict";
import test from "node:test";
import { ClaudeCodeRouterPlugin } from "@ccr/core/gateway/claude-code-router-plugin.ts";
import { prepareClaudeAppDiscoveredModelRequest } from "@ccr/core/gateway/features/model-discovery.ts";

function createIssue1693Config() {
  return {
    CUSTOM_ROUTER_PATH: "",
    Providers: [
      {
        models: ["claude-fable-5", "claude-fable-5[1m]"],
        name: "Provider",
        type: "anthropic_messages"
      }
    ],
    Router: {
      fallback: { mode: "off", models: [], retryCount: 1 },
      rules: []
    },
    profile: {
      enabled: true,
      profiles: [
        {
          agent: "claude-code",
          enabled: true,
          env: {},
          id: "claude-code-profile",
          model: "Provider/claude-fable-5[1m]",
          name: "Claude Code",
          scope: "global"
        }
      ]
    },
    virtualModelProfiles: []
  };
}

function routeIssue1693Request(config, body) {
  const plugin = new ClaudeCodeRouterPlugin(config);
  return plugin.routeRequest({
    body,
    headers: {
      "user-agent": "claude-cli/2.1.233 (external, cli)",
      "x-auth-api-key-id": "profile:claude-code-profile"
    },
    method: "POST",
    url: "/v1/messages"
  });
}

test("issue 1693 parent-session client models keep the ingress [1m] normalization", async () => {
  const config = createIssue1693Config();

  // Ingress rewrite (pipeline phase) normalizes the client-supplied suffixed id
  // the same way the parent session experiences it.
  const ingress = prepareClaudeAppDiscoveredModelRequest(
    config,
    "POST",
    "/v1/messages",
    Buffer.from(JSON.stringify({ messages: [], model: "Provider/claude-fable-5[1m]" }))
  );
  assert.equal(ingress?.routedModel, "Provider/claude-fable-5");

  const result = await routeIssue1693Request(config, {
    messages: [],
    model: ingress.routedModel
  });

  assert.equal(result.body.model, "Provider/claude-fable-5");
  assert.doesNotMatch(result.body.model, /\[1m\]$/);
});
