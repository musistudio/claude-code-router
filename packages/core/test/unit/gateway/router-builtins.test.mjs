import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeCodeRouterPlugin } from "@ccr/core/gateway/claude-code-router-plugin.ts";
import { fetchUpstreamWithFallback } from "@ccr/core/gateway/upstream/executor.ts";
import { RequestRouteTraceRecorder } from "@ccr/core/observability/route-trace.ts";
import { profileApiKeyId } from "@ccr/core/profiles/api-key.ts";
import {
  createClaudeCodeModelsResponseForTest,
  fallbackRetryDelayAfterNetworkErrorForTest,
  fallbackRetryDelayAfterStatusForTest,
  prepareGatewayUpstreamAttemptForTest
} from "@ccr/core/gateway/service.ts";

function createRouterPlugin(options = {}) {
  const agent = options.agent ?? "claude-code";
  const profiles = options.profiles ?? [
    {
      agent,
      enabled: options.profileEnabled ?? true,
      id: `${agent}-profile`,
      model: options.profileModel ?? "",
      name: agent,
      scope: "global"
    }
  ];
  const plugin = new ClaudeCodeRouterPlugin({
    CUSTOM_ROUTER_PATH: options.customRouterPath ?? "",
    Providers: options.providers ?? [
      {
        modelDescriptions: options.modelDescriptions,
        modelDisplayNames: options.modelDisplayNames,
        models: ["claude-sonnet", "claude-opus", "claude-haiku", "gpt-5-codex"],
        name: "Provider",
        type: "anthropic_messages"
      }
    ],
    Router: {
      fallback: options.routerFallback ?? { mode: "off", models: [], retryCount: 1 },
      rules: options.routerRules ?? []
    },
    profile: {
      enabled: options.profileRuntimeEnabled ?? true,
      profiles
    },
    toolHub: options.toolHub,
    virtualModelProfiles: options.virtualModelProfiles ?? []
  }, {
    scriptRuntime: options.scriptRuntime
  });
  return {
    routeRequest(input) {
      if (options.authenticatedProfileId !== null && input.headers["x-auth-api-key-id"] === undefined) {
        const authenticatedProfileId = options.authenticatedProfileId ?? profiles[0]?.id;
        if (authenticatedProfileId) {
          input.headers["x-auth-api-key-id"] = `profile:${authenticatedProfileId}`;
        }
      }
      return plugin.routeRequest(input);
    }
  };
}

function claudeCodeCompactSupported(config, apiKey) {
  const response = createClaudeCodeModelsResponseForTest(config, apiKey);
  return response.data[0]?.capabilities?.context_management?.compact_20260112?.supported;
}

test("Claude Code model discovery exposes compact only when context archive MCP is enabled", () => {
  const baseConfig = {
    Providers: [
      {
        models: ["custom-claude-compatible"],
        name: "Provider",
        type: "anthropic_messages"
      }
    ],
    contextArchive: {
      enabled: false,
      mcpEnabled: true
    }
  };

  assert.equal(claudeCodeCompactSupported(baseConfig), false);
  assert.equal(claudeCodeCompactSupported({
    ...baseConfig,
    contextArchive: {
      enabled: true,
      mcpEnabled: false
    }
  }), false);
  assert.equal(claudeCodeCompactSupported({
    ...baseConfig,
    contextArchive: {
      enabled: true,
      mcpEnabled: true
    }
  }), true);

  const profileConfig = {
    ...baseConfig,
    contextArchive: {
      enabled: true,
      mcpEnabled: true
    },
    profile: {
      enabled: true,
      profiles: [
        {
          agent: "claude-code",
          enabled: true,
          id: "plain-profile",
          name: "Plain Profile"
        }
      ]
    }
  };
  assert.equal(claudeCodeCompactSupported(profileConfig, { id: "profile:plain-profile" }), false);
});

test("fallback retry delay backs off retryable HTTP statuses", () => {
  assert.equal(fallbackRetryDelayAfterStatusForTest({ statusCode: 503 }), 1000);
  assert.equal(fallbackRetryDelayAfterStatusForTest({ failedAttemptIndex: 1, statusCode: 408 }), 2000);
  assert.equal(fallbackRetryDelayAfterStatusForTest({ retryAfter: "3", statusCode: 429 }), 3000);
  assert.equal(fallbackRetryDelayAfterStatusForTest({ retryAfter: "0", statusCode: 429 }), 1000);
});

test("fallback retry delay backs off network errors", () => {
  assert.equal(fallbackRetryDelayAfterNetworkErrorForTest(), 1000);
  assert.equal(fallbackRetryDelayAfterNetworkErrorForTest(2), 4000);
});

test("upstream preparation includes transport header normalization changes", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"ok":true}', {
    headers: { "content-type": "application/json" },
    status: 200
  });
  try {
    const traceRecorder = new RequestRouteTraceRecorder(Date.now());
    traceRecorder.captureIngress();
    await fetchUpstreamWithFallback({
      body: Buffer.from('{"model":"unconfigured"}'),
      config: {
        Providers: [],
        Router: { fallback: { mode: "off", models: [], retryCount: 0 }, rules: [] },
        virtualModelProfiles: []
      },
      coreAuthToken: "core-token",
      fallback: { mode: "off", models: [], retryCount: 0 },
      headers: {},
      method: "POST",
      path: "/v1/messages",
      preparationChanges: [{
        before: "128",
        operation: "remove",
        path: "/headers/content-length",
        scope: "headers"
      }],
      routedModel: "unconfigured",
      trace: traceRecorder,
      upstreamUrl: "http://127.0.0.1:3456/v1/messages"
    });

    const trace = traceRecorder.finish();
    assert.equal(trace.hops.some((hop) => hop.name === "gateway.content-length-normalization"), false);
    const preparation = trace.hops.find((hop) => hop.name === "upstream.attempt.prepare");
    assert.deepEqual(preparation?.changes, [{
      before: "128",
      operation: "remove",
      path: "/headers/content-length",
      scope: "headers"
    }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function createIssue1480UserConfig() {
  return {
    APIKEY: "gateway-key",
    CUSTOM_ROUTER_PATH: "",
    Providers: [
      {
        api_base_url: "https://nebulacoder.example/v1/chat/completions",
        api_key: "nebulacoder-key",
        modelDescriptions: {
          "nebulacoder-v8.0": "Code reading model.",
          "nebulacoder-cot-v8.0": "Code reading reasoning model."
        },
        models: ["nebulacoder-v8.0", "nebulacoder-cot-v8.0"],
        name: "NebulaCoder"
      },
      {
        api_base_url: "https://coclaw.example/v1/chat/completions",
        api_key: "coclaw-key",
        modelDescriptions: {
          "Qwen3-235B-A22B": "Background task model."
        },
        models: ["Qwen3-235B-A22B"],
        name: "CoClaw"
      },
      {
        api_base_url: "https://opencode.ai/zen/go/v1/chat/completions",
        api_key: "opencode-key",
        capabilities: [
          { baseUrl: "https://opencode.ai/zen/go/v1/chat/completions", type: "openai_chat_completions" }
        ],
        modelDescriptions: {
          "glm-5.1": "Previous generation flagship model.",
          "glm-5.2": "Flagship model.",
          "deepseek-v4-flash": "Default route model.",
          "deepseek-v4-pro": "Thinking route model.",
          "kimi-k2.6": "Claude Code profile model.",
          "kimi-k2.7": "Fast model.",
          "mimo-v2.5": "Lightweight model.",
          "mimo-v2.5-pro": "Enhanced lightweight model."
        },
        models: [
          "glm-5.2",
          "glm-5.1",
          "kimi-k2.7",
          "kimi-k2.6",
          "deepseek-v4-pro",
          "deepseek-v4-flash",
          "mimo-v2.5",
          "mimo-v2.5-pro"
        ],
        name: "OpenCode"
      },
      {
        api_base_url: "https://reasoning.example/v1/chat/completions",
        api_key: "reasoning-key",
        modelDescriptions: {
          "sap-glm-2-2": "Reasoning model."
        },
        models: ["sap-glm-2-2"],
        name: "Reasoning"
      }
    ],
    Router: {
      fallback: { mode: "retry", models: [], retryCount: 1 },
      rules: [
        {
          condition: {
            left: "request.url",
            operator: "contains",
            right: "/v1"
          },
          enabled: true,
          id: "rule-default",
          name: "Default route",
          rewrites: [
            { key: "request.header.x-target-provider", operation: "set", value: "OpenCode" },
            { key: "request.body.model", operation: "set", value: "deepseek-v4-flash" }
          ],
          type: "condition"
        },
        {
          condition: {
            left: "request.header.anthropic-background",
            operator: "==",
            right: "true"
          },
          enabled: true,
          id: "rule-background",
          name: "Background tasks",
          rewrites: [
            { key: "request.header.x-target-provider", operation: "set", value: "CoClaw" },
            { key: "request.body.model", operation: "set", value: "Qwen3-235B-A22B" }
          ],
          type: "condition"
        },
        {
          condition: {
            left: "request.header.anthropic-thinking",
            operator: "==",
            right: "true"
          },
          enabled: true,
          id: "rule-thinking",
          name: "Thinking/reasoning tasks",
          rewrites: [
            { key: "request.header.x-target-provider", operation: "set", value: "OpenCode" },
            { key: "request.body.model", operation: "set", value: "deepseek-v4-pro" }
          ],
          type: "condition"
        }
      ]
    },
    gateway: {
      coreHost: "0.0.0.0",
      corePort: 3457,
      enabled: true,
      host: "0.0.0.0",
      port: 3456
    },
    profile: {
      enabled: true,
      profiles: [
        {
          agent: "claude-code",
          enabled: true,
          id: "claude-code-main",
          model: "kimi-k2.6",
          name: "Claude Code",
          scope: "global"
        }
      ]
    },
    providerPlugins: [
      {
        enabled: true,
        key: "opencode",
        opencode: { enabled: true },
        provider: "openai"
      }
    ],
    virtualModelProfiles: [
      {
        description: "Automatically search the web using Tavily",
        displayName: "Fusion Tavily",
        enabled: true,
        execution: {
          clientToolsPolicy: "allow",
          matchWebSearch: true,
          maxToolCalls: 10,
          maxTurns: 20,
          mode: "tool_loop",
          streamMode: "optimistic"
        },
        id: "fusion-tavily-web-search",
        key: "fusion-tavily",
        match: {
          exactAliases: [],
          prefixes: [],
          suffixes: []
        },
        materialization: {
          enabled: true,
          includeInGatewayModels: true
        },
        metadata: {
          fusionVision: {
            apiKey: "opencode-key",
            baseUrl: "https://opencode.ai/zen/go/v1",
            model: "kimi-k2.6",
            toolName: "vision_understand"
          },
          fusionWebSearch: {
            env: {
              TAVILY_API_KEY: "tavily-key"
            },
            provider: "tavily",
            resultCount: 5,
            toolName: "web_search"
          }
        },
        tools: []
      }
    ]
  };
}

function createIssue1480RouterConfig() {
  const config = createIssue1480UserConfig();
  return {
    ...config,
    Providers: config.Providers.map((provider) => ({
      ...provider,
      credentials: [{ apiKey: provider.api_key, id: `${provider.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-main` }]
    }))
  };
}

test("gateway-owned route bodies avoid cloning and preserve the requested model", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const body = {
    messages: [],
    model: "claude-default"
  };
  const traceRecorder = new RequestRouteTraceRecorder(Date.now());
  traceRecorder.captureIngress();
  const result = await plugin.routeRequest({
    body,
    bodyOwnership: "owned",
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    trace: traceRecorder,
    url: "/v1/messages"
  });

  assert.equal(result.body, body);
  assert.equal(body.model, "claude-default");
  const hops = traceRecorder.finish().hops;
  assert.equal(hops.some((hop) => hop.name === "customer.rewrite:set:request.body.model"), false);
  assert.equal(hops.some((hop) => hop.name === "router.model-selection"), false);
  assert.ok(hops.some((hop) => hop.name === "builtins.default-route"));
});

test("customer route modules use customer-prefixed trace names", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-customer-router-trace-"));
  try {
    const customRouterPath = path.join(dir, "router.cjs");
    writeFileSync(customRouterPath, 'module.exports = () => "Provider/claude-opus";\n');
    const plugin = createRouterPlugin({ authenticatedProfileId: null, customRouterPath });
    const traceRecorder = new RequestRouteTraceRecorder(Date.now());
    traceRecorder.captureIngress();

    const result = await plugin.routeRequest({
      body: { messages: [], model: "claude-default" },
      headers: {},
      method: "POST",
      trace: traceRecorder,
      url: "/v1/messages"
    });

    assert.equal(result.decision.source, "custom");
    const names = traceRecorder.finish().hops.map((hop) => hop.name);
    assert.ok(names.includes("customer.custom-router"));
    assert.ok(names.includes("customer.custom-router-decision"));
    assert.equal(names.includes("custom-router"), false);
    assert.equal(names.includes("router.policy"), false);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("borrowed route bodies remain isolated from router mutations", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const body = {
    messages: [],
    model: "claude-default"
  };
  const result = await plugin.routeRequest({
    body,
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.notEqual(result.body, body);
  assert.equal(result.body.model, "claude-default");
  assert.equal(body.model, "claude-default");
});

test("profile routing rules match only the authenticated profile API key", async () => {
  const plugin = createRouterPlugin({
    authenticatedProfileId: null,
    profiles: [
      {
        agent: "claude-code",
        enabled: true,
        id: "profile-a",
        model: "Provider/claude-sonnet",
        name: "Profile A",
        routing: {
          enabled: true,
          rules: [{
            condition: { left: "request.header.x-task", operator: "==", right: "heavy" },
            enabled: true,
            id: "heavy",
            name: "Heavy",
            rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/claude-opus" }],
            type: "condition"
          }]
        },
        scope: "ccr"
      },
      {
        agent: "claude-code",
        enabled: true,
        id: "profile-b",
        model: "Provider/claude-haiku",
        name: "Profile B",
        scope: "ccr"
      }
    ]
  });

  const matched = await plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {
      "user-agent": "claude-code/1.0",
      "x-auth-api-key-id": "profile:profile-a",
      "x-task": "heavy"
    },
    method: "POST",
    url: "/v1/messages"
  });
  const unmatched = await plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {
      "user-agent": "claude-code/1.0",
      "x-auth-api-key-id": "profile:profile-b",
      "x-task": "heavy"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(matched.body.model, "Provider/claude-opus");
  assert.equal(matched.decision.reason, "profile:profile-a:rule:heavy");
  assert.equal(matched.decision.source, "profile");
  assert.equal(unmatched.body.model, "claude-default");
  assert.equal(unmatched.decision.reason, "default");
});

test("profile routing keeps identical conditions isolated by independent profile API keys", async () => {
  const profileA = {
    agent: "claude-code",
    enabled: true,
    id: "profile-a",
    model: "Provider/claude-sonnet",
    name: "Profile A",
    routing: {
      enabled: true,
      rules: [{
        condition: { left: "request.header.x-task", operator: "==", right: "heavy" },
        enabled: true,
        id: "heavy-a",
        name: "Heavy A",
        rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/claude-opus" }],
        type: "condition"
      }]
    },
    scope: "ccr"
  };
  const profileB = {
    agent: "claude-code",
    enabled: true,
    id: "profile-b",
    model: "Provider/claude-haiku",
    name: "Profile B",
    routing: {
      enabled: true,
      rules: [{
        condition: { left: "request.header.x-task", operator: "==", right: "heavy" },
        enabled: true,
        id: "heavy-b",
        name: "Heavy B",
        rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/claude-haiku" }],
        type: "condition"
      }]
    },
    scope: "ccr"
  };
  const plugin = createRouterPlugin({
    authenticatedProfileId: null,
    profiles: [profileA, profileB]
  });
  const routeForProfile = (profile) => plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {
      "user-agent": "claude-code/1.0",
      "x-auth-api-key-id": profileApiKeyId(profile),
      "x-task": "heavy"
    },
    method: "POST",
    url: "/v1/messages"
  });

  const resultA = await routeForProfile(profileA);
  const resultB = await routeForProfile(profileB);
  const anonymous = await plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {
      "user-agent": "claude-code/1.0",
      "x-task": "heavy"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(resultA.body.model, "Provider/claude-opus");
  assert.equal(resultA.decision.reason, "profile:profile-a:rule:heavy-a");
  assert.equal(resultA.decision.ruleId, "heavy-a");
  assert.equal(resultA.decision.ruleName, "Heavy A");
  assert.equal(resultA.decision.source, "profile");
  assert.equal(resultB.body.model, "Provider/claude-haiku");
  assert.equal(resultB.decision.reason, "profile:profile-b:rule:heavy-b");
  assert.equal(resultB.decision.ruleId, "heavy-b");
  assert.equal(resultB.decision.ruleName, "Heavy B");
  assert.equal(resultB.decision.source, "profile");
  assert.equal(anonymous.body.model, "claude-default");
  assert.equal(anonymous.decision.reason, "default");
  assert.equal(anonymous.decision.source, "default");
});

test("profile routing uses the global fallback for authenticated profile traffic", async () => {
  const globalFallback = { mode: "retry", models: [], retryCount: 3 };
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerFallback: globalFallback,
    profiles: [{
      agent: "claude-code",
      enabled: true,
      id: "profile-a",
      model: "Provider/claude-sonnet",
      name: "Profile A",
      routing: {
        enabled: true,
        rules: []
      },
      scope: "ccr"
    }]
  });
  const result = await plugin.routeRequest({
    body: { messages: [], model: "Provider/claude-sonnet" },
    headers: {},
    method: "POST",
    url: "/v1/messages"
  });

  assert.deepEqual(result.decision.fallback, globalFallback);
});

test("router rules can match the authenticated profile id through request.auth", async () => {
  const plugin = createRouterPlugin({
    authenticatedProfileId: "profile-a",
    profiles: [{
      agent: "claude-code",
      enabled: true,
      id: "profile-a",
      model: "Provider/claude-sonnet",
      name: "Profile A",
      scope: "ccr"
    }],
    routerRules: [{
      condition: { left: "request.auth.profileId", operator: "==", right: "profile-a" },
      enabled: true,
      id: "profile-auth",
      name: "Profile auth",
      rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/claude-opus" }],
      type: "condition"
    }]
  });
  const result = await plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {},
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/claude-opus");
  assert.equal(result.decision.reason, "rule:profile-auth");
});

test("router auth profile id uses the configured profile id instead of the API key slug", async () => {
  const profile = {
    agent: "claude-code",
    enabled: true,
    id: "Claude Work/Profile",
    model: "Provider/claude-sonnet",
    name: "Claude Work",
    scope: "ccr"
  };
  const plugin = createRouterPlugin({
    authenticatedProfileId: null,
    profiles: [profile],
    routerRules: [{
      condition: { left: "request.auth.profileId", operator: "==", right: "Claude Work/Profile" },
      enabled: true,
      id: "profile-auth-raw-id",
      name: "Profile auth raw id",
      rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/claude-opus" }],
      type: "condition"
    }]
  });

  const result = await plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {
      "x-auth-api-key-id": profileApiKeyId(profile)
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(profileApiKeyId(profile), "profile:Claude-Work-Profile");
  assert.equal(result.body.model, "Provider/claude-opus");
  assert.equal(result.decision.reason, "rule:profile-auth-raw-id");
});

test("route scripts receive the configured profile id instead of the API key slug", async () => {
  const profile = {
    agent: "claude-code",
    enabled: true,
    id: "Claude Work/Profile",
    model: "Provider/claude-sonnet",
    name: "Claude Work",
    scope: "ccr"
  };
  let input;
  const plugin = createRouterPlugin({
    authenticatedProfileId: null,
    profiles: [profile],
    routerRules: [{
      enabled: true,
      id: "profile-script-auth",
      name: "Profile script auth",
      script: {
        apiVersion: 1,
        file: "/tmp/profile-script-auth.js",
        language: "javascript",
        timeoutMs: 1000
      },
      type: "script"
    }],
    scriptRuntime: {
      execute: async (_ruleId, _script, context) => {
        input = context;
        return { durationMs: 1, status: "ok", value: false };
      }
    }
  });

  await plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {
      "x-auth-api-key-id": profileApiKeyId(profile)
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(input.apiKeyId, "profile:Claude-Work-Profile");
  assert.equal(input.profileId, "Claude Work/Profile");
});

test("Codex preserves the requested model when the authenticated profile does not match", async () => {
  const plugin = createRouterPlugin({
    agent: "codex",
    authenticatedProfileId: "missing-profile",
    profileModel: "Provider/gpt-5-codex"
  });
  const result = await plugin.routeRequest({
    body: {
      model: "Provider/gpt-5-codex"
    },
    headers: {
      "user-agent": "Codex Desktop/0.144.0"
    },
    method: "POST",
    url: "/v1/responses"
  });

  assert.equal(result.body.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.reason, "default");
});

test("Grok internal title requests use the authenticated profile model", async () => {
  const plugin = createRouterPlugin({
    agent: "grok",
    profileModel: "Provider/claude-sonnet"
  });
  const result = await plugin.routeRequest({
    body: {
      model: "grok-build"
    },
    headers: {
      "user-agent": "grok/0.2.99"
    },
    method: "POST",
    url: "/v1/responses"
  });

  assert.equal(result.body.model, "Provider/claude-sonnet");
  assert.equal(result.decision.model, "Provider/claude-sonnet");
  assert.equal(result.decision.reason, "builtin:grok-internal");
});

test("Grok internal title requests use the gateway default when the profile model is unset", async () => {
  const plugin = createRouterPlugin({
    agent: "grok",
    profileModel: ""
  });
  const result = await plugin.routeRequest({
    body: {
      model: "grok-build"
    },
    headers: {
      "user-agent": "grok/0.2.99"
    },
    method: "POST",
    url: "/v1/responses"
  });

  assert.equal(result.body.model, "Provider/claude-sonnet");
  assert.equal(result.decision.reason, "builtin:grok-internal");
});

test("Grok explicit model selection routes chat requests through a Responses provider", async () => {
  const config = {
    CUSTOM_ROUTER_PATH: "",
    Providers: [{
      api_base_url: "https://cli-chat-proxy.grok.com/v1",
      api_key: "ccr-local-agent-login",
      capabilities: [{
        baseUrl: "https://cli-chat-proxy.grok.com/v1",
        type: "openai_responses"
      }],
      models: ["grok-4.5"],
      name: "Grok CLI API",
      type: "openai_responses"
    }],
    Router: {
      fallback: { mode: "off", models: [], retryCount: 1 },
      rules: []
    },
    profile: {
      enabled: true,
      profiles: [{
        agent: "grok",
        enabled: true,
        id: "grok-cli",
        model: "Grok CLI API/grok-4.5",
        name: "Grok CLI",
        scope: "ccr"
      }]
    },
    virtualModelProfiles: []
  };
  const attempt = prepareGatewayUpstreamAttemptForTest({
    body: {
      messages: [{ content: "OK", role: "user" }],
      model: "Grok CLI API/grok-4.5"
    },
    config,
    headers: {},
    method: "POST",
    path: "/v1/chat/completions",
    routedModel: "Grok CLI API/grok-4.5"
  });

  assert.equal(attempt.body.model, "grok-4.5");
  assert.match(attempt.headers["x-target-provider"], /^provider-grok-cli-api-[a-f0-9]{10}::openai_responses$/);
});

test("Claude Code routing does not inject Claude Code native tool search", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    toolHub: {
      enabled: true,
      llm: {
        apiKey: "resolver-key",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4.1-mini"
      },
      maxTools: 5,
      requestTimeoutMs: 60000
    }
  });
  const headers = {
    "anthropic-beta": "oauth-2025-04-20",
    "user-agent": "claude-code/1.0"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        { name: "Bash", input_schema: { type: "object" } },
        { name: "Read", input_schema: { type: "object" } },
        { name: "WebFetch", input_schema: { type: "object" } },
        { name: "LookupCustomer", input_schema: { type: "object" } }
      ]
    },
    headers,
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.tools.some((tool) => String(tool.name || "").startsWith("tool_search_")), false);
  assert.deepEqual(result.body.tools.map((tool) => tool.name), ["Bash", "Read", "WebFetch", "LookupCustomer"]);
  assert.equal(result.body.tools.find((tool) => tool.name === "Bash").defer_loading, undefined);
  assert.equal(result.body.tools.find((tool) => tool.name === "Read").defer_loading, undefined);
  assert.equal(result.body.tools.find((tool) => tool.name === "WebFetch").defer_loading, undefined);
  assert.equal(result.body.tools.find((tool) => tool.name === "LookupCustomer").defer_loading, undefined);
  assert.equal(result.body.system, undefined);
  assert.equal(headers["anthropic-beta"], "oauth-2025-04-20");
});

test("Claude Code routing leaves discovery decisions to Claude Code when ToolHub MCP is available", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    toolHub: {
      enabled: true,
      llm: {
        apiKey: "resolver-key",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4.1-mini"
      },
      maxTools: 5,
      requestTimeoutMs: 60000
    }
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        { name: "tool_hub.resolve", input_schema: { type: "object" } },
        { name: "mcp__ccr-toolhub__tool_hub_resolve", input_schema: { type: "object" } },
        { name: "mcp__ccr-toolhub__tool_hub_invoke", input_schema: { type: "object" } }
      ]
    },
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.system, undefined);
  assert.equal(result.body.tools.length, 3);
});

test("Claude Code routing does not inject ToolHub instructions without the resolve tool", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    toolHub: {
      enabled: true,
      llm: {
        apiKey: "resolver-key",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4.1-mini"
      },
      maxTools: 5,
      requestTimeoutMs: 60000
    }
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        { name: "Bash", input_schema: { type: "object" } },
        { name: "Read", input_schema: { type: "object" } }
      ]
    },
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.system, undefined);
});

test("router rules apply to Claude Code profile requests", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        id: "default",
        name: "Default",
        rewrites: [
          { key: "request.header.x-target-provider", operation: "set", value: "OverrideProvider" },
          { key: "request.body.model", operation: "set", value: "Provider/gpt-5-codex" }
        ],
        type: "condition"
      }
    ]
  });
  const headers = {
    "user-agent": "claude-code/1.0"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default"
    },
    headers,
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(headers["x-target-provider"], "OverrideProvider");
  assert.equal(result.body.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.reason, "rule:default");
});

test("issue 1520 configured bare profile models do not bypass rule fallback", async () => {
  const plugin = createRouterPlugin({
    profileModel: "deepseek-v4-flash",
    providers: [
      {
        models: ["deepseek-v4-flash"],
        name: "OpenCode",
        type: "openai_chat_completions"
      },
      {
        models: ["Qwen3-235B-A22B"],
        name: "CoClaw",
        type: "openai_chat_completions"
      }
    ],
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        fallback: {
          mode: "model-chain",
          models: ["CoClaw/Qwen3-235B-A22B"],
          retryCount: 0
        },
        id: "issue-1520",
        name: "Issue 1520 default route",
        rewrites: [
          { key: "request.header.x-target-provider", operation: "set", value: "OpenCode" },
          { key: "request.body.model", operation: "set", value: "deepseek-v4-flash" }
        ],
        type: "condition"
      }
    ]
  });
  const headers = {
    "user-agent": "claude-code/1.0"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "deepseek-v4-flash"
    },
    headers,
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.decision.reason, "rule:issue-1520");
  assert.equal(result.decision.source, "rule");
  assert.deepEqual(result.decision.fallback, {
    mode: "model-chain",
    models: ["CoClaw/Qwen3-235B-A22B"],
    retryCount: 0
  });
  assert.equal(headers["x-target-provider"], "OpenCode");
});

test("router rules with unconfigured model rewrites are ignored", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        id: "unknown-target",
        name: "Unknown target",
        rewrites: [
          { key: "request.header.x-target-provider", operation: "set", value: "Provider" },
          { key: "request.body.model", operation: "set", value: "not-configured" }
        ],
        type: "condition"
      },
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        id: "known-target",
        name: "Known target",
        rewrites: [
          { key: "request.body.model", operation: "set", value: "Provider/gpt-5-codex" }
        ],
        type: "condition"
      }
    ]
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default"
    },
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.reason, "rule:known-target");
});

test("router rules with unconfigured fallback models are ignored", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        fallback: { mode: "model-chain", models: ["Provider/not-configured"], retryCount: 0 },
        id: "unknown-fallback",
        name: "Unknown fallback",
        rewrites: [
          { key: "request.body.model", operation: "set", value: "Provider/gpt-5-codex" }
        ],
        type: "condition"
      },
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        id: "known-fallback",
        name: "Known fallback",
        rewrites: [
          { key: "request.body.model", operation: "set", value: "Provider/gpt-5-codex" }
        ],
        type: "condition"
      }
    ]
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default"
    },
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.reason, "rule:known-fallback");
});

test("router rules normalize legacy comma provider selectors before gateway provider routing", async () => {
  const config = {
    CUSTOM_ROUTER_PATH: "",
    Providers: [
      {
        capabilities: [
          {
            baseUrl: "https://provider.example/v1",
            type: "openai_chat_completions"
          }
        ],
        credentials: [{ apiKey: "provider-key", id: "provider-main" }],
        models: ["gpt-5-codex"],
        name: "Provider"
      }
    ],
    Router: {
      fallback: { mode: "off", models: [], retryCount: 1 },
      rules: [
        {
          condition: {
            left: "request.url",
            operator: "contains",
            right: "/v1"
          },
          enabled: true,
          id: "comma-selector",
          name: "Legacy comma selector",
          rewrites: [
            { key: "request.body.model", operation: "set", value: "Provider,gpt-5-codex" }
          ],
          type: "condition"
        }
      ]
    },
    profile: {
      enabled: false,
      profiles: []
    },
    virtualModelProfiles: []
  };
  const plugin = new ClaudeCodeRouterPlugin(config);
  const headers = {};
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default"
    },
    headers,
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.model, "Provider/gpt-5-codex");
  assert.equal(result.decision.reason, "rule:comma-selector");

  const upstreamAttempt = prepareGatewayUpstreamAttemptForTest({
    body: result.body,
    config,
    fallback: result.decision.fallback,
    headers,
    method: "POST",
    path: "/v1/messages",
    routedModel: result.decision.model
  });

  assert.equal(upstreamAttempt.logicalProvider, "Provider");
  assert.equal(upstreamAttempt.credentialProtocol, "openai_chat_completions");
  assert.equal(upstreamAttempt.body.model, "gpt-5-codex");
});

test("router rules can add headers without replacing the client model", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        id: "target-provider",
        name: "Target provider",
        rewrites: [
          { key: "request.header.x-target-provider", operation: "set", value: "Provider" }
        ],
        type: "condition"
      }
    ]
  });
  const headers = {
    "user-agent": "Claude Code"
  };
  const traceRecorder = new RequestRouteTraceRecorder(Date.now());
  traceRecorder.captureIngress();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default"
    },
    headers,
    method: "POST",
    trace: traceRecorder,
    url: "/v1/messages"
  });

  assert.equal(headers["x-target-provider"], "Provider");
  assert.equal(result.body.model, "claude-default");
  assert.equal(result.decision.model, "claude-default");
  assert.equal(result.decision.reason, "rule:target-provider");
  const hops = traceRecorder.finish().hops;
  const rewriteHop = hops.find((hop) => hop.name === "customer.rewrite:set:request.header.x-target-provider");
  assert.ok(hops.some((hop) => hop.name === "customer.rule-decision"));
  assert.deepEqual(rewriteHop?.changes, [{
    after: "Provider",
    operation: "add",
    path: "/headers/x-target-provider",
    scope: "headers"
  }]);
});

test("router rules override explicit provider model requests", async () => {
  const ruleFallback = { mode: "model-chain", models: ["CoClaw/Qwen3-235B-A22B"], retryCount: 0 };
  const config = {
    CUSTOM_ROUTER_PATH: "",
    Providers: [
      {
        api_base_url: "https://opencode.example/v1/chat/completions",
        models: ["deepseek-v4-flash"],
        name: "OpenCode"
      },
      {
        api_base_url: "https://coclaw.example/v1/chat/completions",
        models: ["Qwen3-235B-A22B"],
        name: "CoClaw"
      }
    ],
    Router: {
      fallback: { mode: "retry", models: [], retryCount: 1 },
      rules: [
        {
          condition: {
            left: "request.header.anthropic-background",
            operator: "==",
            right: "true"
          },
          enabled: true,
          fallback: ruleFallback,
          id: "background",
          name: "Background tasks",
          rewrites: [
            { key: "request.header.x-target-provider", operation: "set", value: "CoClaw" },
            { key: "request.body.model", operation: "set", value: "Qwen3-235B-A22B" }
          ],
          type: "condition"
        }
      ]
    },
    profile: {
      enabled: false,
      profiles: []
    },
    virtualModelProfiles: []
  };
  const plugin = new ClaudeCodeRouterPlugin(config);
  const headers = {
    "anthropic-background": "true"
  };
  const traceRecorder = new RequestRouteTraceRecorder(Date.now());
  traceRecorder.captureIngress();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "OpenCode/deepseek-v4-flash"
    },
    headers,
    method: "POST",
    trace: traceRecorder,
    url: "/v1/messages"
  });

  assert.equal(headers["x-target-provider"], "CoClaw");
  assert.equal(result.body.model, "Qwen3-235B-A22B");
  assert.equal(result.decision.model, "Qwen3-235B-A22B");
  assert.equal(result.decision.reason, "rule:background");
  assert.deepEqual(result.decision.fallback, ruleFallback);
  const hops = traceRecorder.finish().hops;
  assert.equal(hops.some((hop) => hop.name === "customer.rewrite:set:request.body.model"), false);
  assert.equal(hops.some((hop) => hop.name === "router.model-selection"), false);
  const routeDecision = hops.find((hop) => hop.name === "customer.rule-decision");
  assert.deepEqual(routeDecision?.changes, [{
    after: "Qwen3-235B-A22B",
    before: "OpenCode/deepseek-v4-flash",
    operation: "replace",
    path: "/body/model",
    scope: "body"
  }]);
});

test("issue 1480 raw user config no longer reproduces the Claude Code profile routing failure", async () => {
  const config = createIssue1480UserConfig();
  const plugin = new ClaudeCodeRouterPlugin(config);
  const headers = {
    "user-agent": "claude-cli/2.1.187 (external, cli)"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-sonnet-4-6",
      tools: []
    },
    headers,
    method: "POST",
    url: "/v1/messages?beta=true"
  });

  assert.equal(headers["x-target-provider"], "OpenCode");
  assert.equal(result.body.model, "deepseek-v4-flash");
  assert.equal(result.decision.model, "deepseek-v4-flash");
  assert.equal(result.decision.reason, "rule:rule-default");
});

test("issue 1480 config routes Claude Code profile traffic through the user default OpenCode rule", async () => {
  const config = createIssue1480RouterConfig();
  const plugin = new ClaudeCodeRouterPlugin(config);
  const headers = {
    "x-auth-api-key-id": "profile:claude-code-main",
    "user-agent": "claude-cli/2.1.187 (external, cli)"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-sonnet-4-6",
      tools: []
    },
    headers,
    method: "POST",
    url: "/v1/messages?beta=true"
  });

  assert.equal(headers["x-target-provider"], "OpenCode");
  assert.equal(result.body.model, "deepseek-v4-flash");
  assert.equal(result.decision.model, "deepseek-v4-flash");
  assert.equal(result.decision.reason, "rule:rule-default");

  const upstreamAttempt = prepareGatewayUpstreamAttemptForTest({
    body: result.body,
    config,
    fallback: result.decision.fallback,
    headers,
    method: "POST",
    path: "/v1/messages",
    routedModel: result.decision.model
  });

  assert.equal(upstreamAttempt.logicalProvider, "OpenCode");
  assert.equal(upstreamAttempt.credentialProtocol, "openai_chat_completions");
  assert.equal(upstreamAttempt.body.model, "deepseek-v4-flash");
  assert.match(upstreamAttempt.headers["x-target-providers"], /^provider-opencode-[a-f0-9]{10}::openai_chat_completions::cred:opencode-main$/);
  assert.doesNotMatch(upstreamAttempt.headers["x-target-providers"], /nebulacoder/i);
});

test("OpenAI chat completion streaming attempts request upstream usage chunks", () => {
  const config = createIssue1480RouterConfig();
  const headers = {
    "x-target-provider": "OpenCode"
  };
  const upstreamAttempt = prepareGatewayUpstreamAttemptForTest({
    body: {
      messages: [],
      model: "deepseek-v4-flash",
      stream: true,
      stream_options: {
        extra_flag: "keep"
      }
    },
    config,
    headers,
    method: "POST",
    path: "/v1/messages",
    routedModel: "deepseek-v4-flash"
  });

  assert.equal(upstreamAttempt.credentialProtocol, "openai_chat_completions");
  assert.equal(upstreamAttempt.body.stream_options.include_usage, true);
  assert.equal(upstreamAttempt.body.stream_options.extra_flag, "keep");
});

test("explicit OpenAI chat provider selectors request upstream usage chunks without credential routing", () => {
  const config = {
    CUSTOM_ROUTER_PATH: "",
    Providers: [
      {
        api_base_url: "https://api.kimi.example/v1/chat/completions",
        capabilities: [
          { baseUrl: "https://api.kimi.example/v1/chat/completions", type: "openai_chat_completions" }
        ],
        models: ["kimi-for-coding"],
        name: "Kimi Code - Coding Plan"
      }
    ],
    Router: {
      fallback: { mode: "off", models: [], retryCount: 0 },
      rules: []
    },
    virtualModelProfiles: []
  };

  const upstreamAttempt = prepareGatewayUpstreamAttemptForTest({
    body: {
      messages: [],
      model: "Kimi Code - Coding Plan/kimi-for-coding",
      stream: true
    },
    config,
    headers: {},
    method: "POST",
    path: "/v1/messages",
    routedModel: "Kimi Code - Coding Plan/kimi-for-coding"
  });

  assert.equal(upstreamAttempt.credentialProtocol, undefined);
  assert.equal(upstreamAttempt.logicalProvider, undefined);
  assert.equal(upstreamAttempt.body.model, "kimi-for-coding");
  assert.equal(upstreamAttempt.body.stream_options.include_usage, true);
});

test("explicit provider selectors without capability routing strip provider prefix upstream", () => {
  const config = {
    CUSTOM_ROUTER_PATH: "",
    Providers: [
      {
        api_base_url: "https://nebulacoder.example/v1/chat/completions",
        models: ["nebulacoder-v8.0", "nebulacoder-cot-v8.0"],
        name: "NebulaCoder"
      }
    ],
    Router: {
      fallback: { mode: "off", models: [], retryCount: 0 },
      rules: []
    },
    virtualModelProfiles: []
  };

  const upstreamAttempt = prepareGatewayUpstreamAttemptForTest({
    body: {
      messages: [],
      model: "NebulaCoder/nebulacoder-cot-v8.0"
    },
    config,
    headers: {},
    method: "POST",
    path: "/v1/chat/completions",
    routedModel: "NebulaCoder/nebulacoder-cot-v8.0"
  });

  assert.equal(upstreamAttempt.body.model, "nebulacoder-cot-v8.0");
});

test("model-chain fallback model selectors must not keep stale target provider headers", () => {
  const config = {
    CUSTOM_ROUTER_PATH: "",
    Providers: [
      {
        api_base_url: "https://opencode.example/v1/chat/completions",
        models: ["deepseek-v4-flash"],
        name: "OpenCode"
      },
      {
        api_base_url: "https://coclaw.example/v1/chat/completions",
        models: ["Qwen3-235B-A22B"],
        name: "CoClaw"
      }
    ],
    Router: {
      fallback: { mode: "off", models: [], retryCount: 0 },
      rules: []
    },
    virtualModelProfiles: []
  };
  const upstreamAttempt = prepareGatewayUpstreamAttemptForTest({
    body: {
      messages: [],
      model: "Qwen3-235B-A22B"
    },
    config,
    headers: {
      "x-target-provider": "OpenCode"
    },
    method: "POST",
    path: "/v1/chat/completions",
    routedModel: "Qwen3-235B-A22B"
  });

  assert.notEqual(upstreamAttempt.headers["x-target-provider"], "OpenCode");
  assert.equal(upstreamAttempt.body.model, "Qwen3-235B-A22B");
});

test("gateway sanitizes OpenAI chat requests and preserves native Responses parameters", () => {
  const config = {
    CUSTOM_ROUTER_PATH: "",
    Providers: [
      {
        api_base_url: "https://openai-compatible.example/v1",
        capabilities: [
          { baseUrl: "https://openai-compatible.example/v1", type: "openai_chat_completions" },
          { baseUrl: "https://openai-compatible.example/v1", type: "openai_responses" }
        ],
        credentials: [{ apiKey: "provider-key", id: "provider-main" }],
        models: ["gpt-compatible"],
        name: "OpenAI Compatible"
      }
    ],
    Router: {
      fallback: { mode: "off", models: [], retryCount: 0 },
      rules: []
    },
    virtualModelProfiles: []
  };
  const cases = [
    {
      body: { messages: [], model: "gpt-compatible", reasoning: { effort: "medium" }, reasoning_split: true, thinking: { type: "enabled" } },
      path: "/v1/chat/completions"
    },
    {
      body: { input: "hello", model: "gpt-compatible", reasoning: { effort: "medium" }, reasoning_split: true, thinking: { type: "enabled" } },
      path: "/v1/responses"
    }
  ];

  for (const item of cases) {
    const upstreamAttempt = prepareGatewayUpstreamAttemptForTest({
      body: item.body,
      config,
      headers: {
        "x-target-provider": "OpenAI Compatible"
      },
      method: "POST",
      path: item.path,
      routedModel: "gpt-compatible"
    });

    const nativeResponses = item.path === "/v1/responses";
    assert.deepEqual(upstreamAttempt.body.thinking, nativeResponses ? item.body.thinking : undefined);
    assert.equal(upstreamAttempt.body.reasoning_split, nativeResponses ? item.body.reasoning_split : undefined);
    assert.deepEqual(upstreamAttempt.body.reasoning, { effort: "medium" });
  }
});

test("explicit virtual gateway models apply to Claude Code profile requests", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    virtualModelProfiles: [
      {
        displayName: "Kimisearch",
        enabled: true,
        id: "fusion-search",
        key: "kimisearch",
        match: { exactAliases: ["kimisearch"], prefixes: [], suffixes: [] },
        materialization: { enabled: true, includeInGatewayModels: true }
      }
    ]
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "Fusion/kimisearch"
    },
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Fusion/kimisearch");
  assert.equal(result.decision.model, "Fusion/kimisearch");
  assert.equal(result.decision.reason, "default");
});

test("Claude Code encoded model selections are resolved for profile requests", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const selectedModel = "Provider/claude-opus";
  const encodedModel = `anthropic/claude-ccr-h${Buffer.from(selectedModel, "utf8").toString("hex")}`;
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: encodedModel
    },
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, selectedModel);
  assert.equal(result.decision.model, selectedModel);
  assert.equal(result.decision.reason, "default");
});

test("non-model router rewrites preserve the explicit Claude Code model selection", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1/messages"
        },
        enabled: true,
        id: "add-client-header",
        name: "Add client header",
        rewrites: [
          { key: "request.header.x-client-route", operation: "set", value: "claude-code" }
        ],
        type: "condition"
      }
    ]
  });
  const headers = {
    "user-agent": "claude-code/1.0"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "Provider/claude-opus"
    },
    headers,
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(headers["x-client-route"], "claude-code");
  assert.equal(result.body.model, "Provider/claude-opus");
  assert.equal(result.decision.model, "Provider/claude-opus");
  assert.equal(result.decision.reason, "rule:add-client-header");
});

test("non-model router rewrites preserve normalized explicit models for other clients", async () => {
  const plugin = createRouterPlugin({
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1/messages"
        },
        enabled: true,
        id: "add-generic-header",
        name: "Add generic header",
        rewrites: [
          { key: "request.header.x-client-route", operation: "set", value: "generic" }
        ],
        type: "condition"
      }
    ]
  });
  const headers = {
    "user-agent": "generic-client/1.0"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "Provider,claude-opus"
    },
    headers,
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(headers["x-client-route"], "generic");
  assert.equal(result.body.model, "Provider/claude-opus");
  assert.equal(result.decision.model, "Provider/claude-opus");
  assert.equal(result.decision.reason, "rule:add-generic-header");
});

test("Claude Code preserves client prompts, billing metadata and tool schemas", async () => {
  const plugin = createRouterPlugin({
    modelDescriptions: { "claude-sonnet": "Coding tasks" },
    profileModel: "Provider/claude-sonnet"
  });
  const body = {
    messages: [{ role: "user", content: "Read the repository" }],
    model: "claude-default",
    system: [{ type: "text", text: "x-anthropic-billing-header: cc_is_subagent=true;" }],
    tools: ["Task", "Agent", "Workflow"].map(name => ({
      name,
      description: "Start a subagent.",
      input_schema: { type: "object", properties: { prompt: { description: "Task prompt.", type: "string" } } }
    }))
  };
  const result = await plugin.routeRequest({
    body,
    headers: { "user-agent": "Claude Code" },
    method: "POST",
    url: "/v1/messages"
  });
  assert.deepEqual(result.body, body);
  assert.equal(result.decision.reason, "default");
});

test("an authenticated Codex profile preserves a different client model", async () => {
  const plugin = createRouterPlugin({ agent: "codex", profileModel: "Provider/gpt-5-codex" });
  const result = await plugin.routeRequest({
    body: { model: "Provider/claude-opus" },
    headers: { "user-agent": "Codex Desktop" },
    method: "POST",
    url: "/v1/responses"
  });
  assert.equal(result.body.model, "Provider/claude-opus");
  assert.equal(result.decision.reason, "default");
});
