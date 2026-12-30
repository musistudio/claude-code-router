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
      builtInRules: {
        "claude-code": { enabled: options.claudeCodeRuleEnabled ?? true },
        codex: { enabled: options.codexRuleEnabled ?? true }
      },
      fallback: options.routerFallback ?? { mode: "off", models: [], retryCount: 1 },
      rules: options.routerRules ?? [],
      ...(options.unknownModel ? { unknownModel: options.unknownModel } : {})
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
          managedCompact: false,
          name: "Plain Profile"
        },
        {
          agent: "claude-code",
          enabled: true,
          id: "managed-profile",
          managedCompact: true,
          name: "Managed Profile"
        }
      ]
    }
  };
  assert.equal(claudeCodeCompactSupported(profileConfig, { id: "profile:plain-profile" }), false);
  assert.equal(claudeCodeCompactSupported(profileConfig, { id: "profile:managed-profile" }), true);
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

test("built-in Claude Code route matches user-agent case-insensitively", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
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

  assert.equal(result.body.model, "Provider/claude-sonnet");
  assert.equal(result.decision.model, "Provider/claude-sonnet");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("gateway-owned route bodies avoid cloning and built-in model rewrites stay single-pass", async () => {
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
  assert.equal(body.model, "Provider/claude-sonnet");
  const hops = traceRecorder.finish().hops;
  assert.equal(hops.some((hop) => hop.name === "customer.rewrite:set:request.body.model"), false);
  assert.equal(hops.some((hop) => hop.name === "router.model-selection"), false);
  assert.equal(hops.some((hop) => hop.name === "agent-enricher.claude-code"), false);
  assert.equal(hops.some((hop) => hop.name === "builtins.claude-code-request-enrichment"), false);
  assert.equal(hops.some((hop) => hop.name === "enrichment.claude-code-request"), false);
  const routeDecision = hops.find((hop) => hop.name === "builtins.builtin-agent-claude-code");
  assert.equal(routeDecision?.decision?.policyId, "builtin-agent-claude-code");
  assert.deepEqual(routeDecision?.changes, [{
    after: "Provider/claude-sonnet",
    before: "claude-default",
    operation: "replace",
    path: "/body/model",
    scope: "body"
  }]);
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
  assert.equal(result.body.model, "Provider/claude-sonnet");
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
          enhancedRoute: true,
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
  assert.equal(unmatched.body.model, "Provider/claude-haiku");
  assert.equal(unmatched.decision.reason, "builtin:claude-code");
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
      enhancedRoute: true,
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
      enhancedRoute: true,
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
  assert.equal(resultA.decision.source, "profile");
  assert.equal(resultB.body.model, "Provider/claude-haiku");
  assert.equal(resultB.decision.reason, "profile:profile-b:rule:heavy-b");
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
        enhancedRoute: true,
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

test("profile enhanced route switch disables the built-in Claude Code route when private rules are disabled", async () => {
  const plugin = createRouterPlugin({
    profiles: [{
      agent: "claude-code",
      enabled: true,
      id: "profile-a",
      model: "Provider/claude-sonnet",
      name: "Profile A",
      routing: {
        enabled: false,
        enhancedRoute: false,
        rules: []
      },
      scope: "ccr"
    }]
  });
  const result = await plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "claude-default");
  assert.equal(result.decision.reason, "default");
  assert.equal(result.decision.source, "default");
});

test("profile enhanced route switch disables the built-in Claude Code route when private rules are enabled", async () => {
  const plugin = createRouterPlugin({
    profiles: [{
      agent: "claude-code",
      enabled: true,
      id: "profile-a",
      model: "Provider/claude-sonnet",
      name: "Profile A",
      routing: {
        enabled: true,
        enhancedRoute: false,
        rules: []
      },
      scope: "ccr"
    }]
  });
  const result = await plugin.routeRequest({
    body: { messages: [], model: "claude-default" },
    headers: {
      "user-agent": "claude-code/1.0"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "claude-default");
  assert.equal(result.decision.reason, "default");
  assert.equal(result.decision.source, "default");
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

test("built-in Codex route uses the authenticated profile instead of the first Codex profile", async () => {
  const plugin = createRouterPlugin({
    agent: "codex",
    authenticatedProfileId: "bs-2",
    profiles: [
      {
        agent: "codex",
        enabled: true,
        id: "codex",
        model: "Codex API/gpt-5.6-sol",
        name: "Codex",
        scope: "ccr"
      },
      {
        agent: "codex",
        enabled: true,
        id: "bs-2",
        model: "uuroute/gpt-5.5",
        name: "bs",
        scope: "ccr"
      }
    ],
    providers: [
      {
        models: ["gpt-5.6-sol"],
        name: "Codex API",
        type: "openai_responses"
      },
      {
        models: ["gpt-5.5"],
        name: "uuroute",
        type: "openai_responses"
      }
    ]
  });
  const result = await plugin.routeRequest({
    body: {
      model: "gpt-5"
    },
    headers: {
      "user-agent": "Codex Desktop/0.144.0"
    },
    method: "POST",
    url: "/v1/responses"
  });

  assert.equal(result.body.model, "uuroute/gpt-5.5");
  assert.equal(result.decision.model, "uuroute/gpt-5.5");
  assert.equal(result.decision.reason, "builtin:codex");
});

test("profile enhanced route switch disables the built-in Codex route", async () => {
  const plugin = createRouterPlugin({
    agent: "codex",
    authenticatedProfileId: "codex",
    profiles: [{
      agent: "codex",
      enabled: true,
      id: "codex",
      model: "Provider/gpt-5-codex",
      name: "Codex",
      routing: {
        enabled: false,
        enhancedRoute: false,
        rules: []
      },
      scope: "ccr"
    }]
  });
  const result = await plugin.routeRequest({
    body: {
      model: "gpt-5"
    },
    headers: {
      "user-agent": "Codex Desktop/0.144.0"
    },
    method: "POST",
    url: "/v1/responses"
  });

  assert.equal(result.body.model, "gpt-5");
  assert.equal(result.decision.reason, "default");
});

test("built-in Codex route preserves the requested model when the authenticated profile does not match", async () => {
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
      builtInRules: {
        "claude-code": { enabled: true },
        codex: { enabled: true }
      },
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

test("built-in Claude Code route does not inject Claude Code native tool search", async () => {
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

test("built-in Claude Code route injects ToolHub resolver instructions when ToolHub MCP is available", async () => {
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

  assert.match(result.body.system.at(-1).text, /CCR ToolHub tool resolution is enabled/);
  assert.match(result.body.system.at(-1).text, /ToolHub search\/resolution tool is mcp__ccr-toolhub__tool_hub_resolve/);
  assert.match(result.body.system.at(-1).text, /call this actual tool, do not merely mention its name in text/);
  assert.match(result.body.system.at(-1).text, /MUST call the ToolHub search\/resolution tool mcp__ccr-toolhub__tool_hub_resolve before answering/);
  assert.match(result.body.system.at(-1).text, /external services.*business APIs.*orders.*coupons.*stores.*accounts/);
  assert.match(result.body.system.at(-1).text, /Only skip the ToolHub search\/resolution tool when the request is clearly local/);
  assert.match(result.body.system.at(-1).text, /call the ToolHub invocation tool mcp__ccr-toolhub__tool_hub_invoke/);
  assert.match(result.body.system.at(-1).text, /executionPlanJs.*Promise\.all/);
});

test("built-in Claude Code route does not inject ToolHub instructions without the resolve tool", async () => {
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

test("router rules override the built-in Claude Code profile route", async () => {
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
      builtInRules: {
        "claude-code": { enabled: false },
        codex: { enabled: false }
      },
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

test("router rules can add headers after the built-in Claude Code profile route", async () => {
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
  assert.equal(result.body.model, "Provider/claude-sonnet");
  assert.equal(result.decision.model, "Provider/claude-sonnet");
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

test("issue 1480 raw user config reproduces the old failure precondition when Router rules are skipped", async () => {
  const config = createIssue1480UserConfig();
  const plugin = new ClaudeCodeRouterPlugin({
    ...config,
    Router: {
      ...config.Router,
      rules: []
    }
  });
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

  assert.equal(headers["x-target-provider"], undefined);
  assert.equal(result.body.model, "kimi-k2.6");
  assert.equal(result.decision.model, "kimi-k2.6");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("issue 1480 raw user config ignores an unreplaced Provider/model subagent placeholder", async () => {
  const config = createIssue1480UserConfig();
  const plugin = new ClaudeCodeRouterPlugin(config);
  const headers = {
    "x-auth-api-key-id": "profile:claude-code-main",
    "user-agent": "claude-cli/2.1.187 (external, cli)"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-sonnet-4-6",
      system: "Use <CCR-SUBAGENT-MODEL>provider/model</CCR-SUBAGENT-MODEL> for this subagent.",
      tools: []
    },
    headers,
    method: "POST",
    url: "/v1/messages?beta=true"
  });

  assert.equal(headers["x-target-provider"], "OpenCode");
  assert.equal(result.body.model, "deepseek-v4-flash");
  assert.equal(result.body.system, "Use  for this subagent.");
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

test("explicit virtual gateway models override the built-in Claude Code profile route", async () => {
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

test("Claude Code encoded model selections override the built-in profile route", async () => {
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

test("non-model router rewrites preserve normalized explicit models outside built-in agents", async () => {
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

test("built-in Codex route stays inactive when profile model is unset", async () => {
  const plugin = createRouterPlugin({
    agent: "codex"
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "gpt-5"
    },
    headers: {
      "user-agent": "openai-codex test"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "gpt-5");
  assert.equal(result.decision.reason, "default");
});

test("global built-in agent preference no longer disables the profile-level built-in route", async () => {
  const plugin = createRouterPlugin({
    claudeCodeRuleEnabled: false,
    profileModel: "Provider/claude-sonnet"
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default"
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/claude-sonnet");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code route injects subagent model instructions into Agent and Task tools", async () => {
  const plugin = createRouterPlugin({
    modelDescriptions: {
      "claude-sonnet": "Balanced coding model for everyday implementation.",
      "gpt-5-codex": "Use for long refactors and repository-scale reasoning."
    },
    modelDisplayNames: {
      "claude-sonnet": "Claude Sonnet"
    },
    profileModel: "Provider/claude-sonnet"
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        {
          description: "Start a subagent.",
          input_schema: {
            properties: {
              prompt: { description: "Task prompt.", type: "string" }
            },
            type: "object"
          },
          name: "Agent"
        },
        {
          description: "Start a task.",
          input_schema: {
            properties: {
              prompt: { description: "Task prompt.", type: "string" }
            },
            type: "object"
          },
          name: "Task"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  for (const tool of result.body.tools) {
    assert.match(tool.description, /<CCR-SUBAGENT-MODEL>Provider\/model<\/CCR-SUBAGENT-MODEL>/);
    assert.match(tool.description, /MUST start/);
    assert.match(tool.description, /Provider\/claude-sonnet \(Claude Sonnet\): Balanced coding model/);
    assert.match(tool.description, /Provider\/gpt-5-codex: Use for long refactors/);
    assert.match(tool.input_schema.properties.prompt.description, /MUST start with <CCR-SUBAGENT-MODEL>Provider\/model<\/CCR-SUBAGENT-MODEL>/);
    assert.match(tool.input_schema.properties.prompt.description, /Provider\/claude-sonnet \(Claude Sonnet\): Balanced coding model/);
    assert.match(tool.input_schema.properties.prompt.description, /Provider\/gpt-5-codex: Use for long refactors/);
    assert.doesNotMatch(tool.input_schema.properties.prompt.description, /optionally include/);
  }
});

test("built-in Claude Code route publishes and accepts client-visible subagent model IDs", async () => {
  const plugin = createRouterPlugin({
    modelDescriptions: {
      "gpt-5-codex": "Use for long refactors and repository-scale reasoning."
    },
    profileModel: "Provider/claude-sonnet"
  });
  const described = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        {
          description: "Start a subagent.",
          input_schema: {
            properties: {
              model: { type: "string" },
              prompt: { description: "Task prompt.", type: "string" }
            },
            type: "object"
          },
          name: "Agent"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  const description = described.body.tools[0].description;
  const routeMatch = /- (anthropic\/claude-ccr-h[0-9a-f]+) -> Provider\/gpt-5-codex: Use for long refactors/.exec(description);
  assert.ok(routeMatch);
  const clientModel = routeMatch[1];
  assert.match(description, /client model -> CCR target/);
  assert.match(description, /tool model field accepts exact strings, set it to the same client model ID/i);

  const routed = await plugin.routeRequest({
    body: {
      messages: [],
      model: clientModel,
      system: `Use <CCR-SUBAGENT-MODEL>${clientModel}</CCR-SUBAGENT-MODEL> for this subagent.`
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(routed.body.model, "Provider/gpt-5-codex");
  assert.equal(routed.body.system, "Use  for this subagent.");
  assert.equal(routed.decision.model, "Provider/gpt-5-codex");
  assert.equal(routed.decision.reason, "builtin:claude-code-subagent");
});

test("built-in Claude Code route injects subagent model descriptions in stable order", async () => {
  const providersA = [
    {
      modelDescriptions: {
        "z-model": "Zeta model.",
        "a-model": "Alpha model."
      },
      models: ["z-model", "a-model"],
      name: "Zeta",
      type: "anthropic_messages"
    },
    {
      modelDescriptions: {
        "z-model": "Z model.",
        "a-model": "A model."
      },
      models: ["z-model", "a-model"],
      name: "Alpha",
      type: "anthropic_messages"
    }
  ];
  const providersB = [
    {
      modelDescriptions: {
        "a-model": "A model.",
        "z-model": "Z model."
      },
      models: ["a-model", "z-model"],
      name: "Alpha",
      type: "anthropic_messages"
    },
    {
      modelDescriptions: {
        "a-model": "Alpha model.",
        "z-model": "Zeta model."
      },
      models: ["a-model", "z-model"],
      name: "Zeta",
      type: "anthropic_messages"
    }
  ];
  const routeRequest = (plugin) => plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        {
          description: "Start a subagent.",
          input_schema: {
            properties: {
              prompt: { description: "Task prompt.", type: "string" }
            },
            type: "object"
          },
          name: "Agent"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  const pluginA = createRouterPlugin({ profileModel: "Alpha/a-model", providers: providersA });
  const pluginB = createRouterPlugin({ profileModel: "Alpha/a-model", providers: providersB });
  const [resultA, resultB] = await Promise.all([routeRequest(pluginA), routeRequest(pluginB)]);
  const description = resultA.body.tools[0].description;

  assert.equal(description, resultB.body.tools[0].description);
  assert.ok(description.indexOf("-> Alpha/a-model: A model.") < description.indexOf("-> Alpha/z-model: Z model."));
  assert.ok(description.indexOf("-> Alpha/z-model: Z model.") < description.indexOf("-> Zeta/a-model: Alpha model."));
  assert.ok(description.indexOf("-> Zeta/a-model: Alpha model.") < description.indexOf("-> Zeta/z-model: Zeta model."));
});

test("built-in Claude Code route injects workflow subagent model instructions into the Workflow tool", async () => {
  const plugin = createRouterPlugin({
    modelDescriptions: {
      "claude-sonnet": "Balanced coding model for everyday implementation.",
      "gpt-5-codex": "Use for long refactors and repository-scale reasoning."
    },
    profileModel: "Provider/claude-sonnet"
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        {
          description: "Run a workflow.",
          input_schema: {
            properties: {
              script: { description: "Workflow script.", type: "string" }
            },
            type: "object"
          },
          name: "Workflow"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  const tool = result.body.tools[0];
  assert.match(tool.description, /CCR workflow subagent routing is enabled/);
  assert.match(tool.description, /Agent\/Task subagents/);
  assert.match(tool.description, /each spawned agent prompt MUST start with <CCR-SUBAGENT-MODEL>Provider\/model<\/CCR-SUBAGENT-MODEL>/);
  assert.match(tool.description, /Provider\/claude-sonnet: Balanced coding model/);
  assert.match(tool.description, /Provider\/gpt-5-codex: Use for long refactors/);
  assert.equal(tool.input_schema.properties.script.description, "Workflow script.");
});

test("built-in Claude Code route injects subagent model instructions into function-style Agent tools", async () => {
  const plugin = createRouterPlugin({
    modelDescriptions: {
      "claude-sonnet": "Balanced coding model for everyday implementation."
    },
    profileModel: "Provider/claude-sonnet"
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        {
          function: {
            description: "Start a subagent.",
            name: "Agent",
            parameters: {
              properties: {
                prompt: { description: "Task prompt.", type: "string" }
              },
              type: "object"
            }
          },
          type: "function"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  const tool = result.body.tools[0];
  assert.match(tool.function.description, /<CCR-SUBAGENT-MODEL>Provider\/model<\/CCR-SUBAGENT-MODEL>/);
  assert.match(tool.function.parameters.properties.prompt.description, /MUST start with <CCR-SUBAGENT-MODEL>Provider\/model<\/CCR-SUBAGENT-MODEL>/);
});

test("built-in Claude Code route skips subagent instruction injection when no model has a description", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        {
          description: "Start a subagent.",
          input_schema: {
            properties: {
              prompt: { description: "Task prompt.", type: "string" }
            },
            type: "object"
          },
          name: "Agent"
        },
        {
          description: "Run a workflow.",
          input_schema: {
            properties: {
              script: { description: "Workflow script.", type: "string" }
            },
            type: "object"
          },
          name: "Workflow"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  const agentTool = result.body.tools[0];
  const workflowTool = result.body.tools[1];
  assert.equal(agentTool.description, "Start a subagent.");
  assert.equal(agentTool.input_schema.properties.prompt.description, "Task prompt.");
  assert.equal(workflowTool.description, "Run a workflow.");
  assert.equal(workflowTool.input_schema.properties.script.description, "Workflow script.");
});

test("disabled profile enhanced route does not inject Agent tool instructions", async () => {
  const plugin = createRouterPlugin({
    profiles: [{
      agent: "claude-code",
      enabled: true,
      id: "claude-code-profile",
      model: "Provider/claude-sonnet",
      name: "Claude Code",
      routing: {
        enabled: false,
        enhancedRoute: false,
        rules: []
      },
      scope: "global"
    }]
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      tools: [
        {
          description: "Start a subagent.",
          input_schema: {
            properties: {
              prompt: { description: "Task prompt.", type: "string" }
            },
            type: "object"
          },
          name: "Task"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  const tool = result.body.tools[0];
  assert.equal(tool.description, "Start a subagent.");
  assert.equal(tool.input_schema.properties.prompt.description, "Task prompt.");
});

function createClaudeCodeSubagentEnvPlugin(options = {}) {
  const subagentModel = Object.hasOwn(options, "subagentModel")
    ? options.subagentModel
    : "DeepSeek,deepseek-v4-flash";
  return createRouterPlugin({
    customRouterPath: options.customRouterPath,
    profiles: [
      {
        agent: "claude-code",
        enabled: true,
        env: subagentModel === undefined ? {} : { CLAUDE_CODE_SUBAGENT_MODEL: subagentModel },
        id: "claude-code-profile",
        model: options.profileModel ?? "Codex API/gpt-5.6-sol",
        name: "Claude Code",
        scope: "global"
      }
    ],
    providers: options.providers ?? [
      {
        models: ["gpt-5.6-sol"],
        name: "Codex API",
        type: "openai_responses"
      },
      {
        models: ["deepseek-v4-flash", "deepseek-v4-pro"],
        name: "DeepSeek",
        type: "openai_chat_completions"
      }
    ],
    routerRules: options.routerRules,
    unknownModel: options.unknownModel
  });
}

function claudeCodeBillingSystem(isSubagent = true) {
  return [
    {
      text: `x-anthropic-billing-header: cc_version=2.1.207; cc_entrypoint=cli; cc_is_subagent=${isSubagent};`,
      type: "text"
    }
  ];
}

test("built-in Claude Code subagent route honors the authenticated profile subagent model", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const traceRecorder = new RequestRouteTraceRecorder(Date.now());
  traceRecorder.captureIngress();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek,deepseek-v4-flash",
      system: claudeCodeBillingSystem()
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    trace: traceRecorder,
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "DeepSeek/deepseek-v4-flash");
  assert.equal("system" in result.body, false);
  assert.equal(result.decision.model, "DeepSeek/deepseek-v4-flash");
  assert.equal(result.decision.reason, "builtin:claude-code-subagent-env");
  assert.equal(result.decision.source, "subagent");
  const routeDecision = traceRecorder.finish().hops.find((hop) =>
    hop.name === "builtins.builtin-agent-claude-code-subagent-env"
  );
  assert.equal(routeDecision?.decision?.policyId, "builtin-agent-claude-code-subagent-env");
  assert.deepEqual(routeDecision?.changes, [{
    after: "DeepSeek/deepseek-v4-flash",
    before: "DeepSeek,deepseek-v4-flash",
    operation: "replace",
    path: "/body/model",
    scope: "body"
  }]);
});

test("built-in Claude Code main route does not trust the configured subagent body model", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash"
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Codex API/gpt-5.6-sol");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("ordinary Claude Code explicit selections still override the built-in profile route", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-pro"
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "DeepSeek/deepseek-v4-pro");
  assert.equal(result.decision.reason, "default");
});

test("built-in Claude Code subagent env route requires a true billing marker", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash",
      system: claudeCodeBillingSystem(false)
    },
    headers: {
      "user-agent": "Claude Code",
      "x-claude-code-agent-id": "agent-123"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Codex API/gpt-5.6-sol");
  assert.equal("system" in result.body, false);
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code subagent env route does not trust agent-id without billing metadata", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash"
    },
    headers: {
      "user-agent": "Claude Code",
      "x-claude-code-agent-id": "agent-123"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Codex API/gpt-5.6-sol");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code subagent env route requires the request and profile models to agree", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-pro",
      system: claudeCodeBillingSystem()
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Codex API/gpt-5.6-sol");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code subagent env route ignores an unconfigured profile model", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin({ subagentModel: "Missing/missing-model" });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "Missing/missing-model",
      system: claudeCodeBillingSystem()
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Codex API/gpt-5.6-sol");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code subagent model tag stays ahead of the profile subagent env", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash",
      system: [
        ...claudeCodeBillingSystem(),
        {
          text: "<CCR-SUBAGENT-MODEL>DeepSeek/deepseek-v4-pro</CCR-SUBAGENT-MODEL>",
          type: "text"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "DeepSeek/deepseek-v4-pro");
  assert.equal(result.decision.reason, "builtin:claude-code-subagent");
});

test("router rules stay ahead of the Claude Code profile subagent env", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin({
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        id: "subagent-override",
        name: "Subagent override",
        rewrites: [
          { key: "request.body.model", operation: "set", value: "DeepSeek/deepseek-v4-pro" }
        ],
        type: "condition"
      }
    ]
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash",
      system: claudeCodeBillingSystem()
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "DeepSeek/deepseek-v4-pro");
  assert.equal(result.decision.reason, "rule:subagent-override");
});

test("non-model router rules preserve the Claude Code profile subagent env model", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin({
    routerRules: [
      {
        condition: {
          left: "request.url",
          operator: "contains",
          right: "/v1"
        },
        enabled: true,
        id: "subagent-header",
        name: "Subagent header",
        rewrites: [
          { key: "request.header.x-subagent-route", operation: "set", value: "matched" }
        ],
        type: "condition"
      }
    ]
  });
  const headers = {
    "user-agent": "Claude Code"
  };
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash",
      system: claudeCodeBillingSystem()
    },
    headers,
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(headers["x-subagent-route"], "matched");
  assert.equal(result.body.model, "DeepSeek/deepseek-v4-flash");
  assert.equal(result.decision.reason, "rule:subagent-header");
});

test("built-in Claude Code subagent env route uses the authenticated profile only", async () => {
  const profiles = [
    {
      agent: "claude-code",
      enabled: true,
      env: { CLAUDE_CODE_SUBAGENT_MODEL: "DeepSeek/deepseek-v4-pro" },
      id: "profile-a",
      model: "Codex API/gpt-5.6-sol",
      name: "Claude Code A",
      scope: "global"
    },
    {
      agent: "claude-code",
      enabled: true,
      env: { CLAUDE_CODE_SUBAGENT_MODEL: "DeepSeek/deepseek-v4-flash" },
      id: "profile-b",
      model: "Codex API/gpt-5.6-sol",
      name: "Claude Code B",
      scope: "global"
    }
  ];
  const plugin = createRouterPlugin({
    authenticatedProfileId: "profile-b",
    profiles,
    providers: [
      {
        models: ["gpt-5.6-sol"],
        name: "Codex API",
        type: "openai_responses"
      },
      {
        models: ["deepseek-v4-flash", "deepseek-v4-pro"],
        name: "DeepSeek",
        type: "openai_chat_completions"
      }
    ]
  });
  const selected = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash",
      system: claudeCodeBillingSystem()
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });
  const rejected = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-pro",
      system: claudeCodeBillingSystem()
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(selected.body.model, "DeepSeek/deepseek-v4-flash");
  assert.equal(selected.decision.reason, "builtin:claude-code-subagent-env");
  assert.equal(rejected.body.model, "Codex API/gpt-5.6-sol");
  assert.equal(rejected.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code subagent env route accepts legacy JSON billing metadata", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash",
      system: [
        {
          text: "x-anthropic-billing-header: {\"cc_is_subagent\":true}",
          type: "text"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "DeepSeek/deepseek-v4-flash");
  assert.equal(result.decision.reason, "builtin:claude-code-subagent-env");
});

test("built-in Claude Code subagent env route accepts client-visible discovery model IDs", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const encodedModel = Buffer.from("DeepSeek/deepseek-v4-flash", "utf8").toString("hex");
  const clientModel = `anthropic/claude-ccr-h${encodedModel}`;
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: clientModel,
      system: claudeCodeBillingSystem()
    },
    headers: {
      "user-agent": "claude-cli/2.1.207 (external, cli)"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "DeepSeek/deepseek-v4-flash");
  assert.equal(result.decision.reason, "builtin:claude-code-subagent-env");
});

test("built-in Claude Code subagent env route rejects ambiguous billing metadata", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash",
      system: [
        {
          text: "x-anthropic-billing-header: cc_is_subagent=true; cc_is_subagent=false;",
          type: "text"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Codex API/gpt-5.6-sol");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code subagent env route ignores billing metadata outside the first system block", async () => {
  const plugin = createClaudeCodeSubagentEnvPlugin();
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "DeepSeek/deepseek-v4-flash",
      system: [
        { text: "Normal system instruction.", type: "text" },
        ...claudeCodeBillingSystem()
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Codex API/gpt-5.6-sol");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("custom router stays ahead of the Claude Code profile subagent env", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-subagent-env-custom-router-"));
  try {
    const customRouterPath = path.join(dir, "router.cjs");
    writeFileSync(customRouterPath, 'module.exports = () => "DeepSeek/deepseek-v4-pro";\n');
    const plugin = createClaudeCodeSubagentEnvPlugin({ customRouterPath });
    const result = await plugin.routeRequest({
      body: {
        messages: [],
        model: "DeepSeek/deepseek-v4-flash",
        system: claudeCodeBillingSystem()
      },
      headers: {
        "user-agent": "Claude Code"
      },
      method: "POST",
      url: "/v1/messages"
    });

    assert.equal(result.body.model, "DeepSeek/deepseek-v4-pro");
    assert.equal(result.decision.reason, "custom-router");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("built-in Claude Code subagent route uses model tag from system", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: "Use <CCR-SUBAGENT-MODEL>Provider/claude-opus</CCR-SUBAGENT-MODEL> for this subagent."
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/claude-opus");
  assert.equal(result.body.system, "Use  for this subagent.");
  assert.equal(result.decision.model, "Provider/claude-opus");
  assert.equal(result.decision.reason, "builtin:claude-code-subagent");
});

test("built-in Claude Code subagent route ignores the Provider/model placeholder", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: "Use <CCR-SUBAGENT-MODEL>Provider/model</CCR-SUBAGENT-MODEL> for this subagent."
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/claude-sonnet");
  assert.equal(result.body.system, "Use  for this subagent.");
  assert.equal(result.decision.model, "Provider/claude-sonnet");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code route removes the first billing system block before subagent tag extraction", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: [
        {
          text: "x-anthropic-billing-header: {\"cc_is_subagent\":true}",
          type: "text"
        },
        {
          text: "Use <CCR-SUBAGENT-MODEL>Provider/claude-opus</CCR-SUBAGENT-MODEL> for this subagent.",
          type: "text"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/claude-opus");
  assert.deepEqual(result.body.system, [
    {
      text: "Use  for this subagent.",
      type: "text"
    }
  ]);
  assert.equal(result.decision.reason, "builtin:claude-code-subagent");
});

test("built-in Claude Code route keeps a string billing system prompt unchanged", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: "x-anthropic-billing-header: {\"cc_is_subagent\":true}"
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.system, "x-anthropic-billing-header: {\"cc_is_subagent\":true}");
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("built-in Claude Code route removes only the first billing system array item", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: [
        {
          text: "x-anthropic-billing-header: {\"cc_is_subagent\":true}",
          type: "text"
        }
      ]
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal("system" in result.body, false);
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("non-Claude-Code routes keep billing system prompts unchanged", async () => {
  const plugin = createRouterPlugin({
    agent: "codex",
    profileModel: "Provider/gpt-5-codex"
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "gpt-5",
      system: "x-anthropic-billing-header: {\"cc_is_subagent\":true}"
    },
    headers: {
      "user-agent": "openai-codex test"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.system, "x-anthropic-billing-header: {\"cc_is_subagent\":true}");
  assert.equal(result.decision.reason, "builtin:codex");
});

test("built-in Claude Code subagent route scans only the first two messages for tags", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const result = await plugin.routeRequest({
    body: {
      messages: [
        { content: "first", role: "user" },
        {
          content: [
            {
              text: "second <CCR-SUBAGENT-MODEL>Provider/claude-haiku</CCR-SUBAGENT-MODEL>",
              type: "text"
            }
          ],
          role: "user"
        },
        { content: "third <CCR-SUBAGENT-MODEL>Provider/claude-opus</CCR-SUBAGENT-MODEL>", role: "user" }
      ],
      model: "claude-default"
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/claude-haiku");
  assert.equal(result.body.messages[1].content[0].text, "second ");
  assert.match(result.body.messages[2].content, /Provider\/claude-opus/);
  assert.equal(result.decision.reason, "builtin:claude-code-subagent");
});

test("built-in Claude Code subagent route ignores tags outside the first two messages", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const result = await plugin.routeRequest({
    body: {
      messages: [
        { content: "first", role: "user" },
        { content: "assistant response", role: "assistant" },
        { content: "third <CCR-SUBAGENT-MODEL>Provider/claude-opus</CCR-SUBAGENT-MODEL>", role: "user" }
      ],
      model: "claude-default"
    },
    headers: {
      "user-agent": "Claude Code"
    },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/claude-sonnet");
  assert.match(result.body.messages[2].content, /Provider\/claude-opus/);
  assert.equal(result.decision.reason, "builtin:claude-code");
});

test("Router.unknownModel defaults to fallback behavior for unknown client models and subagent tags", async () => {
  const plugin = createRouterPlugin({ profileModel: "Provider/claude-sonnet" });
  const client = await plugin.routeRequest({
    body: { messages: [], model: "Provider/typo" },
    headers: { "user-agent": "Claude Code" },
    method: "POST",
    url: "/v1/messages"
  });
  assert.equal(client.body.model, "Provider/claude-sonnet");
  assert.equal(client.decision.reason, "builtin:claude-code");
  assert.equal(client.decision.rejection, undefined);

  const tag = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: "Use <CCR-SUBAGENT-MODEL>Provider/typo</CCR-SUBAGENT-MODEL> for this subagent."
    },
    headers: { "user-agent": "Claude Code" },
    method: "POST",
    url: "/v1/messages"
  });
  assert.equal(tag.body.model, "Provider/claude-sonnet");
  assert.equal(tag.decision.reason, "builtin:claude-code");
  assert.equal(tag.decision.rejection, undefined);
});

test("Router.unknownModel=error rejects provider-qualified client models", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    unknownModel: "error"
  });

  for (const model of ["Provider,typo", "Provider/typo"]) {
    const result = await plugin.routeRequest({
      body: { messages: [], model },
      headers: { "user-agent": "Claude Code" },
      method: "POST",
      url: "/v1/messages"
    });
    const message = `Model "${model}" is not configured in CCR.`;
    assert.equal(result.body.model, model);
    assert.equal(result.decision.reason, "default");
    assert.deepEqual(result.decision.rejection, {
      code: "model_not_configured",
      message,
      model
    });
    assert.deepEqual(result.decision.diagnostics.find((item) => item.code === "client-model-not-configured"), {
      code: "client-model-not-configured",
      message,
      model,
      source: "default"
    });
  }
});

test("Router.unknownModel=error rejects unresolved subagent tags", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    unknownModel: "error"
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: "Use <CCR-SUBAGENT-MODEL>Provider/typo</CCR-SUBAGENT-MODEL> for this subagent."
    },
    headers: { "user-agent": "Claude Code" },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "claude-default");
  assert.equal(result.decision.reason, "builtin:claude-code-subagent");
  assert.equal(result.decision.source, "subagent");
  assert.deepEqual(result.decision.rejection, {
    code: "model_not_configured",
    message: 'Subagent model "Provider/typo" is not configured in CCR.',
    model: "Provider/typo"
  });
  assert.deepEqual(result.decision.diagnostics.find((item) => item.code === "subagent-model-not-configured"), {
    code: "subagent-model-not-configured",
    message: 'Subagent model "Provider/typo" is not configured in CCR.',
    model: "Provider/typo",
    source: "subagent"
  });
});

test("Router.unknownModel=error includes the decoded model for an unresolved encoded tag alias", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    unknownModel: "error"
  });
  const alias = `anthropic/claude-ccr-h${Buffer.from("Provider/ghost", "utf8").toString("hex")}`;
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: `Use <CCR-SUBAGENT-MODEL>${alias}</CCR-SUBAGENT-MODEL> for this subagent.`
    },
    headers: { "user-agent": "Claude Code" },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(
    result.decision.rejection?.message,
    `Subagent model "${alias}" (decoded: "Provider/ghost") is not configured in CCR.`
  );
  assert.equal(result.body.model, "claude-default");
});

test("Router.unknownModel=error rejects unresolved subagent tags even when a model-setting rule matches", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerRules: [{
      condition: { left: "request.url", operator: "contains", right: "/v1" },
      enabled: true,
      id: "rescue",
      name: "Rescue",
      rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/claude-opus" }],
      type: "condition"
    }],
    unknownModel: "error"
  });
  const result = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: "Use <CCR-SUBAGENT-MODEL>Provider/typo</CCR-SUBAGENT-MODEL> for this subagent."
    },
    headers: { "user-agent": "Claude Code" },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "claude-default");
  assert.equal(result.decision.reason, "builtin:claude-code-subagent");
  assert.equal(result.decision.rejection?.code, "model_not_configured");
});

test("Router.unknownModel=error lets a model-setting rule rescue an unknown client model", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerRules: [{
      condition: { left: "request.url", operator: "contains", right: "/v1" },
      enabled: true,
      id: "rescue",
      name: "Rescue",
      rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/claude-opus" }],
      type: "condition"
    }],
    unknownModel: "error"
  });
  const result = await plugin.routeRequest({
    body: { messages: [], model: "Provider/typo" },
    headers: { "user-agent": "Claude Code" },
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/claude-opus");
  assert.equal(result.decision.reason, "rule:rescue");
  assert.equal(result.decision.rejection, undefined);
  assert.equal(result.decision.diagnostics.some((item) => item.code === "client-model-not-configured"), false);
});

test("Router.unknownModel=error does not let a header-only rule rescue an unknown client model", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    routerRules: [{
      condition: { left: "request.url", operator: "contains", right: "/v1" },
      enabled: true,
      id: "header-only",
      name: "Header only",
      rewrites: [{ key: "request.header.x-only-rule", operation: "set", value: "matched" }],
      type: "condition"
    }],
    unknownModel: "error"
  });
  const headers = { "user-agent": "Claude Code" };
  const result = await plugin.routeRequest({
    body: { messages: [], model: "Provider/typo" },
    headers,
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "Provider/typo");
  assert.equal(result.decision.reason, "default");
  assert.equal(result.decision.rejection?.message, 'Model "Provider/typo" is not configured in CCR.');
  assert.equal(headers["x-only-rule"], undefined);
});

test("Router.unknownModel=error lets a configured custom router win for unknown client models and tags", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-unknown-model-custom-"));
  try {
    const customRouterPath = path.join(dir, "router.cjs");
    writeFileSync(customRouterPath, 'module.exports = () => "Provider/claude-opus";\n');
    const plugin = createRouterPlugin({
      customRouterPath,
      profileModel: "Provider/claude-sonnet",
      unknownModel: "error"
    });
    const client = await plugin.routeRequest({
      body: { messages: [], model: "Provider/typo" },
      headers: { "user-agent": "Claude Code" },
      method: "POST",
      url: "/v1/messages"
    });
    assert.equal(client.body.model, "Provider/claude-opus");
    assert.equal(client.decision.reason, "custom-router");
    assert.equal(client.decision.rejection, undefined);

    const tag = await plugin.routeRequest({
      body: {
        messages: [],
        model: "claude-default",
        system: "Use <CCR-SUBAGENT-MODEL>Provider/typo</CCR-SUBAGENT-MODEL> for this subagent."
      },
      headers: { "user-agent": "Claude Code" },
      method: "POST",
      url: "/v1/messages"
    });
    assert.equal(tag.body.model, "Provider/claude-opus");
    assert.equal(tag.decision.reason, "custom-router");
    assert.equal(tag.decision.rejection, undefined);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("Router.unknownModel=error does not reject bare names, missing models, or the placeholder tag", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    unknownModel: "error"
  });
  const bare = await plugin.routeRequest({
    body: { messages: [], model: "claude-sonnet-4-5" },
    headers: {},
    method: "POST",
    url: "/v1/messages"
  });
  assert.equal(bare.body.model, "claude-sonnet-4-5");
  assert.equal(bare.decision.rejection, undefined);

  const missing = await plugin.routeRequest({
    body: { messages: [] },
    headers: {},
    method: "POST",
    url: "/v1/messages"
  });
  assert.equal(missing.body.model, undefined);
  assert.equal(missing.decision.rejection, undefined);

  const placeholder = await plugin.routeRequest({
    body: {
      messages: [],
      model: "claude-default",
      system: "Use <CCR-SUBAGENT-MODEL>Provider/model</CCR-SUBAGENT-MODEL> for this subagent."
    },
    headers: { "user-agent": "Claude Code" },
    method: "POST",
    url: "/v1/messages"
  });
  assert.equal(placeholder.decision.rejection, undefined);
  assert.equal(placeholder.decision.reason, "builtin:claude-code");
});

test("Router.unknownModel=error does not reject valid models, encoded aliases, or [1m] models", async () => {
  const plugin = createRouterPlugin({
    profileModel: "Provider/claude-sonnet",
    providers: [{
      models: ["claude-sonnet", "claude-opus"],
      name: "Provider",
      type: "anthropic_messages"
    }],
    unknownModel: "error"
  });
  const model = await plugin.routeRequest({
    body: { messages: [], model: "Provider/claude-opus" },
    headers: {},
    method: "POST",
    url: "/v1/messages"
  });
  assert.equal(model.body.model, "Provider/claude-opus");
  assert.equal(model.decision.rejection, undefined);

  const alias = `anthropic/claude-ccr-h${Buffer.from("Provider/claude-opus", "utf8").toString("hex")}`;
  const encoded = await plugin.routeRequest({
    body: { messages: [], model: alias },
    headers: {},
    method: "POST",
    url: "/v1/messages"
  });
  assert.equal(encoded.body.model, "Provider/claude-opus");
  assert.equal(encoded.decision.rejection, undefined);

  const oneMillion = await plugin.routeRequest({
    body: { messages: [], model: "Provider/claude-opus[1m]" },
    headers: {},
    method: "POST",
    url: "/v1/messages"
  });
  assert.equal(oneMillion.decision.rejection, undefined);
  assert.equal(oneMillion.decision.diagnostics.some((item) => item.code === "client-model-not-configured"), false);
});

test("Router.unknownModel=error does not reject a slash model id disambiguated by protocol", async () => {
  const plugin = createRouterPlugin({
    agent: "codex",
    profileModel: "",
    providers: [
      {
        capabilities: [{ baseUrl: "https://anthropic.example", type: "anthropic_messages" }],
        models: ["shared/model"],
        name: "Anthropic",
        type: "anthropic_messages"
      },
      {
        capabilities: [{ baseUrl: "https://openai.example", type: "openai_responses" }],
        models: ["shared/model"],
        name: "OpenAI",
        type: "openai_responses"
      }
    ],
    unknownModel: "error"
  });
  const result = await plugin.routeRequest({
    body: { messages: [], model: "shared/model" },
    headers: {},
    method: "POST",
    url: "/v1/messages"
  });

  assert.equal(result.body.model, "shared/model");
  assert.equal(result.decision.rejection, undefined);
  assert.equal(result.decision.diagnostics.some((item) => item.code === "client-model-not-configured"), false);
});

test("Router.unknownModel=error rejects unknown client models for a Codex profile too", async () => {
  const plugin = createRouterPlugin({
    agent: "codex",
    profileModel: "Provider/gpt-5-codex",
    unknownModel: "error"
  });
  const result = await plugin.routeRequest({
    body: { messages: [], model: "Provider/typo" },
    headers: { "user-agent": "Codex Desktop/0.144.0" },
    method: "POST",
    url: "/v1/responses"
  });

  assert.equal(result.body.model, "Provider/typo");
  assert.equal(result.decision.rejection?.message, 'Model "Provider/typo" is not configured in CCR.');
  assert.equal(result.decision.diagnostics.some((item) =>
    item.code === "client-model-not-configured" && item.source === "default"
  ), true);
});

test("Router.unknownModel=error runs configured models that default routing would replace", async () => {
  const capability = (type) => [{ baseUrl: "https://provider.example", type }];
  const options = {
    profileModel: "Provider/claude-sonnet",
    providers: [
      { models: ["claude-sonnet", "claude-opus"], name: "Provider", type: "anthropic_messages" },
      { capabilities: capability("anthropic_messages"), models: ["shared/model"], name: "First", type: "anthropic_messages" },
      { capabilities: capability("openai_responses"), models: ["shared/model"], name: "Second", type: "openai_responses" }
    ]
  };
  const strict = createRouterPlugin({ ...options, unknownModel: "error" });
  const fallback = createRouterPlugin(options);
  const tagged = (model) => ({
    messages: [],
    model: "claude-default",
    system: `<CCR-SUBAGENT-MODEL>${model}</CCR-SUBAGENT-MODEL>`
  });

  for (const { body, expected } of [
    { body: tagged("claude-opus[1m]"), expected: "Provider/claude-opus" },
    { body: tagged("shared/model"), expected: "shared/model" },
    { body: { messages: [], model: "shared/model" }, expected: "shared/model" }
  ]) {
    const input = () => ({
      body: structuredClone(body),
      headers: { "user-agent": "Claude Code" },
      method: "POST",
      url: "/v1/messages?beta=true"
    });
    const result = await strict.routeRequest(input());
    assert.equal(result.decision.rejection, undefined);
    assert.equal(result.body.model, expected);
    assert.equal((await fallback.routeRequest(input())).body.model, "Provider/claude-sonnet");
  }
});
