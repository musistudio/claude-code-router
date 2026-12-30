import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  effectiveProviderModelForwardThinkingParameters,
  effectiveProviderModelSupportsDeferredTools,
  type GatewayProviderConfig,
  type RequestLogEntry
} from "@miwu/core/contracts/app";
import { createProviderDeepLinkRequest } from "@miwu/core/contracts/deep-link";
import {
  applyRegistryDefaultsToProvider,
  lookupProviderModelCapabilityProfile
} from "@miwu/core/providers/capability-registry";
import { scanExternalToolProviders } from "@miwu/core/providers/local-discovery";
import { createPkceChallenge } from "@miwu/core/providers/openrouter-oauth";
import { providerPresets } from "@miwu/core/providers/presets/index";
import {
  decodeProviderRecipeLink,
  encodeProviderRecipeLink,
  parseCurlProviderCommand
} from "@miwu/core/providers/quick-import";
import { ProviderSankeyCanvas } from "@miwu/ui/pages/home/components/provider-sankey.tsx";
import { ProviderPipelineWorkspace } from "@miwu/ui/pages/home/components/provider-pipeline.tsx";
import {
  buildProviderFromQuickConnect,
  ConnectProviderPanel,
  inferProtocolFromUrl,
  parseBulkModelIds
} from "@miwu/ui/pages/home/components/quick-connect/connect-provider-sheet.tsx";
import { AppI18nContext, appCopy } from "@miwu/ui/pages/home/shared/i18n.tsx";
import {
  applyModelDiagnosticFix,
  applyOpenSourceModelTemplate,
  buildPipelineBindingGraph,
  buildRouteSources,
  replaceRuleModel,
  computePipelineSankeyLayout,
  copyProviderModelProfile,
  extractModelDiagnosticsFromLogs,
  hasProviderModelCustomizations,
  openSourceModelTemplates,
  parseQuickProviderInput,
  modelResponsesTransport,
  providerModelEffectiveProtocols,
  readProviderDefaultExtraBody,
  readProviderModelExtraBody,
  resolveProviderModelSelector,
  setProviderModelProtocols,
  setProviderPresets,
  writeProviderModelExtraBody
} from "@miwu/ui/pages/home/shared/index.tsx";
import { appConfigFixture, installBrowserGlobals } from "../fixtures/index.ts";

installBrowserGlobals();
setProviderPresets(providerPresets);

test("model-level compatibility overrides take precedence over provider defaults", () => {
  const provider: GatewayProviderConfig = {
    api_base_url: "https://relay.example.com/v1",
    api_key: "sk-test",
    forwardThinkingParameters: false,
    modelMetadata: {
      "deepseek-r1": {
        forwardThinkingParameters: true,
        supportsDeferredTools: false
      },
      "claude-sonnet-4": {
        supportsDeferredTools: true
      }
    },
    models: ["deepseek-r1", "claude-sonnet-4", "qwen3-coder"],
    name: "Relay",
    supportsDeferredTools: false
  };

  assert.equal(effectiveProviderModelSupportsDeferredTools(provider, "deepseek-r1"), false);
  assert.equal(effectiveProviderModelSupportsDeferredTools(provider, "claude-sonnet-4"), true);
  assert.equal(effectiveProviderModelSupportsDeferredTools(provider, "qwen3-coder"), false);

  assert.equal(effectiveProviderModelForwardThinkingParameters(provider, "deepseek-r1"), true);
  assert.equal(effectiveProviderModelForwardThinkingParameters(provider, "qwen3-coder"), false);
});

test("parseQuickProviderInput detects env exports, JSON snippets, and official API key prefixes", () => {
  const envParsed = parseQuickProviderInput(
    'export ANTHROPIC_BASE_URL="https://relay.example.com/anthropic"\nexport ANTHROPIC_AUTH_TOKEN="sk-relay-1234567890"',
    providerPresets
  );
  assert.ok(envParsed);
  assert.equal(envParsed.baseUrl, "https://relay.example.com/anthropic");
  assert.equal(envParsed.apiKey, "sk-relay-1234567890");
  assert.equal(envParsed.protocol, "anthropic_messages");

  const openRouterKey = parseQuickProviderInput("sk-or-v1-abcdef1234567890abcdef1234567890", providerPresets);
  assert.ok(openRouterKey);
  assert.equal(openRouterKey.matchedPreset?.id, "openrouter");
  assert.equal(openRouterKey.source, "api-key");

  const jsonParsed = parseQuickProviderInput(
    '{"name":"MyRelay","baseUrl":"https://api.myrelay.dev/v1","apiKey":"sk-custom-999999999"}',
    providerPresets
  );
  assert.ok(jsonParsed);
  assert.equal(jsonParsed.name, "MyRelay");
  assert.equal(jsonParsed.baseUrl, "https://api.myrelay.dev/v1");
  assert.equal(jsonParsed.apiKey, "sk-custom-999999999");
});

test("model-scoped extraBody and per-model protocol overrides preserve sibling models", () => {
  const extra = { default: { temperature: 0.2 }, "qwen3-coder": { top_p: 0.9 } };
  assert.deepEqual(readProviderDefaultExtraBody(extra), { temperature: 0.2 });
  assert.equal(readProviderModelExtraBody(extra, "deepseek-r1"), undefined);

  const updatedExtra = writeProviderModelExtraBody(extra, "deepseek-r1", { reasoning_effort: "high" });
  assert.deepEqual(readProviderModelExtraBody(updatedExtra, "deepseek-r1"), { reasoning_effort: "high" });
  assert.deepEqual(readProviderModelExtraBody(updatedExtra, "qwen3-coder"), { top_p: 0.9 });
  assert.deepEqual(readProviderDefaultExtraBody(updatedExtra), { temperature: 0.2 });

  const provider: GatewayProviderConfig = {
    api_base_url: "https://relay.example.com/v1",
    api_key: "sk-test",
    capabilities: [{ baseUrl: "https://relay.example.com/v1", source: "preset", type: "openai_responses" }],
    models: ["deepseek-r1", "gpt-5"],
    name: "Relay",
    type: "openai_responses"
  };

  const scoped = setProviderModelProtocols(provider, "deepseek-r1", ["openai_chat_completions"]);
  assert.deepEqual(providerModelEffectiveProtocols(scoped, "deepseek-r1").protocols, ["openai_chat_completions"]);
  assert.deepEqual(providerModelEffectiveProtocols(scoped, "gpt-5").protocols, ["openai_responses"]);
  assert.equal(hasProviderModelCustomizations(scoped, "deepseek-r1"), true);
});

test("manual Codex WS selection is scoped to the edited model", () => {
  const provider: GatewayProviderConfig = {
    name: "Relay", api_base_url: "https://relay.example.com/v1", type: "openai_responses",
    models: ["one", "two"], responsesTransport: "http"
  };
  const updated = setProviderModelProtocols(provider, "one", ["openai_responses"], undefined, "websocket");
  assert.equal(modelResponsesTransport(updated, "one"), "websocket");
  assert.equal(modelResponsesTransport(updated, "two"), "http");
});

test("single-model checks retain the exact operation URL, siblings and media", () => {
  const api = "https://open.bigmodel.cn/api";
  const provider: GatewayProviderConfig = {
    api_base_url: api + "/paas/v4", name: "GLM", models: ["a", "b"], type: "openai_chat_completions",
    capabilities: [{ type: "openai_image_generations", baseUrl: api + "/images", models: ["b"] }]
  };
  const type = "anthropic_messages";
  const verified = { type: "anthropic_messages" as const, source: "detected" as const,
    models: ["b"], baseUrl: api + "/tenant", endpoint: api + "/tenant/messages" };
  const next = setProviderModelProtocols(provider, "b", [type], [verified]);
  assert.deepEqual(next.capabilities, [
    { type: "openai_chat_completions", models: ["a"], baseUrl: provider.api_base_url, source: "preset" },
    verified, provider.capabilities![0]
  ]);
  const manual = setProviderModelProtocols(next, "a", [type]);
  assert.deepEqual(manual.capabilities, [
    verified, { type, models: ["a"], baseUrl: api + "/anthropic", source: "preset" }, provider.capabilities![0]
  ]);
});

test("manual quick connect keeps new probe-only protocols opt-in", () => {
  const baseUrl = "https://open.bigmodel.cn/api/paas/v4";
  const draft = { baseUrl, apiKey: "fixture", presetId: "zhipu-cn-general", name: "GLM", icon: "",
    catalogModels: ["test"], selectedModels: ["test"] };
  assert.deepEqual(buildProviderFromQuickConnect({ ...draft, protocols: ["openai_chat_completions"] }, [])
    .result?.provider.capabilities, [{ type: "openai_chat_completions", baseUrl, source: "preset" }]);
  const manual = buildProviderFromQuickConnect({ ...draft, protocols: ["anthropic_messages", "openai_responses"] }, []);
  assert.deepEqual(Object.fromEntries(manual.result!.provider.capabilities!.map(cap => [cap.type, cap.baseUrl])), {
    anthropic_messages: "https://open.bigmodel.cn/api/anthropic",
    openai_responses: "https://open.bigmodel.cn/api/v1"
  });
});

test("open-source templates and cross-provider profile copying work cleanly", () => {
  const siliconFlow: GatewayProviderConfig = {
    api_base_url: "https://api.siliconflow.cn/v1",
    api_key: "sk-sf",
    models: ["deepseek-r1"],
    name: "SiliconFlow",
    type: "openai_chat_completions"
  };
  const tuned = applyOpenSourceModelTemplate(siliconFlow, "deepseek-r1", openSourceModelTemplates[2]);
  assert.equal(tuned.modelMetadata?.["deepseek-r1"]?.contextWindow, 128000);
  assert.equal(tuned.modelMetadata?.["deepseek-r1"]?.supportsDeferredTools, false);
  assert.equal(tuned.modelMetadata?.["deepseek-r1"]?.capabilities?.imageInput, false);

  const bailian: GatewayProviderConfig = {
    api_base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    api_key: "sk-bl",
    models: ["deepseek-r1"],
    name: "Bailian",
    type: "openai_chat_completions"
  };
  const copied = copyProviderModelProfile(tuned, "deepseek-r1", bailian, "deepseek-r1");
  assert.equal(copied.modelMetadata?.["deepseek-r1"]?.contextWindow, 128000);
  assert.equal(copied.modelMetadata?.["deepseek-r1"]?.supportsDeferredTools, false);
});

test("extractModelDiagnosticsFromLogs identifies defer_loading errors and applies 1-click fix", () => {
  const provider: GatewayProviderConfig = {
    api_base_url: "https://relay.example.com/v1",
    api_key: "sk-test",
    models: ["deepseek-r1"],
    name: "SiliconFlow",
    type: "openai_chat_completions"
  };
  const log = {
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    client: "claude-code",
    createdAt: "2026-12-24T10:00:00Z",
    credentialChain: [],
    credentialSaturated: false,
    durationMs: 120,
    error: "400 Bad Request: unknown field defer_loading on tool definition",
    id: 1,
    inputTokens: 0,
    isStream: false,
    method: "POST",
    model: "deepseek-r1",
    ok: false,
    outputTokens: 0,
    path: "/v1/messages",
    provider: "SiliconFlow",
    reasoningTokens: 0,
    requestBody: { truncated: false },
    requestHeaders: {},
    requestId: "req-1",
    retryAttempts: [],
    routeAttemptCount: 1,
    routeHopCount: 1,
    routeTraceTruncated: false
  } as unknown as RequestLogEntry;

  assert.equal(extractModelDiagnosticsFromLogs([{ ...log, ok: true }, log], [provider]).size, 0);
  assert.equal(extractModelDiagnosticsFromLogs([{ ...log, path: "/v1/responses", error: "404 Unknown model" }],
    [{ ...provider, type: "openai_responses" }]).size, 0);
  const diagnostics = extractModelDiagnosticsFromLogs([log], [provider]);
  const diag = diagnostics.get("SiliconFlow/deepseek-r1");
  assert.ok(diag);
  assert.equal(diag.kind, "defer_loading_unsupported");

  const fixed = applyModelDiagnosticFix(provider, diag);
  assert.equal(effectiveProviderModelSupportsDeferredTools(fixed, "deepseek-r1"), false);
});

test("ProviderPipelineWorkspace and ConnectProviderPanel render in Chinese without standalone list views", () => {
  const config = appConfigFixture();
  config.Providers = [
    {
      api_base_url: "https://api.siliconflow.cn/v1",
      api_key: "sk-sf",
      modelMetadata: {
        "deepseek-r1": { contextWindow: 65536, supportsDeferredTools: false }
      },
      models: ["deepseek-r1", "qwen3-coder"],
      name: "SiliconFlow",
      type: "openai_chat_completions"
    }
  ];
  config.profile.profiles = [
    {
      agent: "claude-code",
      enabled: true,
      id: "profile-1",
      model: "SiliconFlow/deepseek-r1",
      name: "Claude Code",
      scope: "miwu",
      surface: "cli"
    }
  ];

  const pipelineHtml = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <ProviderPipelineWorkspace
        accountSnapshots={[]}
        config={config}
        notify={() => undefined}
        onAddProfile={() => undefined}
        onAddProvider={() => undefined}
        onAddVirtualModel={() => undefined}
        onEditRule={() => undefined}
        onEditVirtualModel={() => undefined}
        onRemoveProvider={() => undefined}
        onSaveProfile={() => undefined}
        onSetProviderEnabled={() => undefined}
        onUpdateFallback={() => undefined}
        onUpdateProfile={() => undefined}
        onUpdateProvider={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  assert.doesNotMatch(pipelineHtml, /全局连线|供应商管理|Agent 管理|点击 Agent 聚焦|<footer/);
  assert.match(pipelineHtml, /aria-label="路由菜单"/);
  assert.match(pipelineHtml, /data-route-focus="global"/);
  assert.match(pipelineHtml, /data-drag-model="SiliconFlow\/deepseek-r1"/);
  assert.match(pipelineHtml, /data-agent-id="profile-1"/);
  assert.match(pipelineHtml, /data-route-role="model"/);
  assert.doesNotMatch(pipelineHtml, /qwen3-coder|data-library-model|data-route-role="(?:opusModel|codexNativeImageModel)"/);

  const connectHtml = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <ConnectProviderPanel onConnect={async () => true} providers={config.Providers} />
    </AppI18nContext.Provider>
  );
  assert.match(connectHtml, /cURL/);
  assert.match(connectHtml, /自定义 API 端点/);
  assert.doesNotMatch(connectHtml, /type="password"/);
});

test("manager import stays hidden until local configuration is detected", () => {
  const panel = () => renderToStaticMarkup(<ConnectProviderPanel onConnect={async () => true} providers={[]} />);
  const api = window.miwu!;
  assert.doesNotMatch(panel(), /CC Switch|Magpie/);
  try {
    api.previewProviderImport = async () => { throw Error("Unexpected scan"); };
    assert.doesNotMatch(panel(), /CC Switch|Magpie/);
    api.resolveProviderImport = async () => [];
    assert.doesNotMatch(panel(), /Import providers from|CC Switch|Magpie/);
  } finally {
    delete api.previewProviderImport;
    delete api.resolveProviderImport;
  }
});

test("buildPipelineBindingGraph resolves slash-containing providers/models and only displays bound models", () => {
  const config = appConfigFixture();
  config.Providers = [
    {
      api_base_url: "https://openrouter.ai/api/v1",
      api_key: "sk-or",
      models: ["anthropic/claude-sonnet-4"],
      name: "OpenRouter",
      type: "openai_chat_completions"
    },
    {
      api_base_url: "https://uuroute.example/v1",
      api_key: "sk-uu",
      models: ["gpt-5.6-sol"],
      name: "uuroute",
      type: "openai_responses"
    },
    {
      api_base_url: "http://127.0.0.1:8000/v1",
      api_key: "sk-local",
      models: ["Qwen/Qwen3.8-Flash-Next"],
      name: "local/qwen-win",
      type: "openai_chat_completions"
    }
  ];
  config.profile.profiles = [
    {
      agent: "codex",
      enabled: true,
      id: "bs-1",
      model: "uuroute/gpt-5.6-sol",
      name: "BS",
      scope: "miwu",
      surface: "auto"
    },
    {
      agent: "claude-code",
      enabled: true,
      id: "cc-1",
      model: "local/qwen-win/Qwen/Qwen3.8-Flash-Next",
      name: "Claude Code",
      scope: "global",
      surface: "cli"
    }
  ];

  const resolvedSlash = resolveProviderModelSelector("local/qwen-win/Qwen/Qwen3.8-Flash-Next", config.Providers);
  assert.deepEqual(resolvedSlash, {
    model: "Qwen/Qwen3.8-Flash-Next",
    providerIndex: 2,
    providerName: "local/qwen-win"
  });

  const graph = buildPipelineBindingGraph(config);
  assert.equal(graph.agentsByProviderIndex.get(1)?.[0]?.profileName, "BS");
  assert.equal(graph.agentsByProviderIndex.get(2)?.[0]?.profileName, "Claude Code");
  assert.equal(graph.agentsByModelKey.get("uuroute/gpt-5.6-sol")?.[0]?.profileName, "BS");
  assert.equal(graph.agentsByModelKey.get("local/qwen-win/Qwen/Qwen3.8-Flash-Next")?.[0]?.profileName, "Claude Code");

  const sources = buildRouteSources(config, key => key);
  const layout = computePipelineSankeyLayout(sources);
  assert.equal(layout.sourceNodes.length, 2);
  assert.equal(layout.providerNodes.length, 2);
  assert.equal(layout.modelNodes.length, 2);
  assert.equal(layout.links.length, 2);
  const focus = computePipelineSankeyLayout(sources, "agent:cc-1");
  assert.equal(focus.providerNodes.length, 1);
  assert.deepEqual(focus.modelNodes.map(node => node.target.key), ["local/qwen-win/Qwen/Qwen3.8-Flash-Next"]);

  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <ProviderSankeyCanvas
        accountByProvider={new Map()}
        config={config}
        diagnosticsByKey={new Map()}
        onAddProfile={() => undefined}
        onAddProvider={() => undefined}
        onFocusAgent={() => undefined}
        onEditRule={() => undefined}
        onEditVirtualModel={() => undefined}
        onInspect={() => undefined}
        onOpenRules={() => undefined}
        onUpdateProfile={() => undefined}
        onUpdateFallback={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  assert.equal(html.match(/>全局<\/span>/g)?.length, 1);
  assert.doesNotMatch(html, /data-drop-provider="OpenRouter"/);
  assert.match(html, /其他供应商/);
  assert.doesNotMatch(html, /anthropic\/claude-sonnet-4|data-library-model/);
  assert.match(html, /<path [^>]*d="M /);
  assert.match(html, /data-sankey-node="agent"/);
  assert.match(html, /data-sankey-node="provider"/);
  assert.match(html, /data-sankey-node="model"/);
  assert.doesNotMatch(html, /data-sankey-node="tool"/);
  assert.match(html, /全部工具/);
  assert.doesNotMatch(html, /data-model-tool-wire|Grok 生图与生视频|Fusion 内置工具/);
  assert.match(html, /data-drop-model="uuroute\/gpt-5\.6-sol"/);
  assert.doesNotMatch(html, /显示 Fusion 流向|剪贴板监听|Show Fusion flows|Clipboard watch/);
});

test("shared models keep independent, localized primary and Opus route handles", () => {
  const config = appConfigFixture();
  config.Providers = [
    {
      api_base_url: "http://127.0.0.1:8000/v1",
      api_key: "sk-local",
      models: ["Qwen/Qwen3.8-Flash-Next"],
      name: "local",
      type: "anthropic_messages"
    }
  ];
  config.profile.profiles = [
    {
      agent: "claude-code",
      enabled: true,
      id: "cc-multi",
      model: "local/Qwen/Qwen3.8-Flash-Next",
      name: "Claude Code",
      opusModel: "local/Qwen/Qwen3.8-Flash-Next",
      scope: "miwu",
      surface: "cli"
    }
  ];

  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <ProviderSankeyCanvas
        accountByProvider={new Map()}
        config={config}
        diagnosticsByKey={new Map()}
        onAddProfile={() => undefined}
        onAddProvider={() => undefined}
        onFocusAgent={() => undefined}
        onEditRule={() => undefined}
        onEditVirtualModel={() => undefined}
        onInspect={() => undefined}
        onOpenRules={() => undefined}
        onUpdateProfile={() => undefined}
        onUpdateFallback={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /data-route-role="model"[^>]*主模型/);
  assert.match(html, /data-route-role="opusModel"[^>]*Opus/);
  assert.equal(html.match(/data-sankey-node="model"/g)?.length, 1);
  assert.equal(html.match(/data-sankey-node="provider"/g)?.length, 1);
});

test("all route and model endpoints share the center of their provider card", () => {
  const config = appConfigFixture();
  config.Providers = [{ name: "local", models: ["shared", "other"] }];
  config.profile.profiles = [{
    agent: "claude-code", id: "cc", name: "Claude Code", model: "local/shared", enabled: true,
    routing: { enabled: true, rules: Array.from({ length: 8 }, (_, i) => ({
      id: "rule-" + i, enabled: true, type: "model-prefix" as const, name: "Rule " + i, pattern: "prefix-" + i,
      rewrites: [{ key: "request.body.model", value: i === 7 ? "local/other" : "local/shared" }]
    })) }
  }];
  config.Router.rules = [];
  config.Router.fallback.mode = "off";
  const sources = buildRouteSources(config, key => key);
  const overview = computePipelineSankeyLayout(sources);
  assert.deepEqual(overview.routeRows.map(row => row.bindings.length), [1, 8]);
  assert.equal(overview.links.length, 9);
  const provider = overview.providerNodes[0];
  assert.ok(overview.links.every(link => link.targetY === provider.y));
  assert.ok(overview.modelNodes.every(node => node.providerY === provider.y));
  const focused = computePipelineSankeyLayout(sources, "agent:cc", false, overview.links.at(-1)!.route.id);
  assert.equal(focused.pages.length, 3);
  assert.deepEqual(focused.routeRows.map(row => row.bindings.length), [1, 1]);
  assert.equal(focused.modelNodes.length, 2);
});

test("routing map separates conditions and fallback targets without making unused models into bindings", () => {
  const config = appConfigFixture();
  config.Providers = [{ name: "Local", api_key: "test", api_base_url: "http://localhost/v1", type: "openai_chat_completions",
    models: ["a", "b", "c", "unused"] }];
  const rule = {
    id: "rule", name: "Long context", type: "condition" as const, enabled: true,
    condition: { left: "request.body.model", operator: "==" as const, right: "big" },
    rewrites: [{ key: "request.body.metadata", value: "keep" }, { key: "request.body.model", value: "Local/b" }],
    fallback: { mode: "model-chain" as const, models: ["Local/c"], retryCount: 2 }
  };
  config.profile.profiles = [{
    agent: "codex", enabled: true, id: "cc", model: "Local/a", name: "CC", scope: "miwu",
    availableModels: ["Local/unused"], codexNativeImageGeneration: false, codexNativeImageModel: "Local/unused",
    routing: { enabled: true, rules: [rule, { ...rule, id: "disabled", enabled: false, target: "Local/unused" }] }
  }];
  config.Router.fallback = { mode: "model-chain", models: ["Local/unused"], retryCount: 1 };
  const sources = buildRouteSources(config, key => key);
  const map = computePipelineSankeyLayout(sources, "agent:cc");
  assert.deepEqual(map.modelNodes.map(node => node.target.model), ["a", "b", "c"]);
  assert.equal(computePipelineSankeyLayout(sources).modelNodes.length, 4);
  const [, condition, fallback] = sources[0].routes;
  const changed = replaceRuleModel(rule, condition, "Local/a");
  assert.equal(changed.rewrites?.[0].value, "keep");
  assert.equal(changed.rewrites?.[1].value, "Local/a");
  assert.deepEqual(changed.fallback, rule.fallback);
  assert.deepEqual(replaceRuleModel(rule, fallback, "Local/b").fallback, { ...rule.fallback, models: ["Local/b"] });
  assert.deepEqual(replaceRuleModel(rule, condition, "").rewrites, rule.rewrites.slice(0, 1));
  assert.deepEqual(replaceRuleModel(rule, fallback, "").fallback, { mode: "off", models: [], retryCount: 2 });
  const single = { ...rule, rewrites: [rule.rewrites[1]] };
  assert.deepEqual(replaceRuleModel(single, { ...condition, rewriteIndex: 0 }, ""), { ...single, enabled: false });
  assert.equal(rule.rewrites[1].value, "Local/b");
});

test("parseCurlProviderCommand extracts URL, protocol, API key, model, extraHeaders, and extraBody", () => {
  const curlSnippet = `curl https://api.myrelay.dev/v1/messages \\
    -H "x-api-key: sk-ant-relay-99887766" \\
    -H "X-Custom-Tenant: acme" \\
    -H "content-type: application/json" \\
    -d '{"model":"deepseek-r1-local","thinking":{"type":"enabled","budget_tokens":4096},"temperature":0.2,"messages":[{"role":"user","content":"hi"}]}'`;

  const parsed = parseCurlProviderCommand(curlSnippet, providerPresets);
  assert.ok(parsed);
  assert.equal(parsed.source, "curl");
  assert.equal(parsed.baseUrl, "https://api.myrelay.dev");
  assert.equal(parsed.protocol, "anthropic_messages");
  assert.equal(parsed.apiKey, "sk-ant-relay-99887766");
  assert.deepEqual(parsed.models, ["deepseek-r1-local"]);
  assert.equal(parsed.extraHeaders?.["X-Custom-Tenant"], "acme");
  assert.equal(parsed.forwardThinkingParameters, true);
  assert.deepEqual(parsed.extraBody, {
    "deepseek-r1-local": { thinking: { budget_tokens: 4096, type: "enabled" } }
  });

  // Also works through universal parser
  const universal = parseQuickProviderInput(curlSnippet, providerPresets);
  assert.equal(universal?.source, "curl");
  assert.equal(universal?.apiKey, "sk-ant-relay-99887766");
});

test("shareable miwu://recipe links strip secrets and round-trip model tuning + deep link parsing", () => {
  const secretProvider: GatewayProviderConfig = {
    api_base_url: "https://api.siliconflow.cn/v1",
    api_key: "sk-super-secret-must-never-leak-123456",
    extraBody: { "deepseek-r1": { reasoning_effort: "high" } },
    extraHeaders: { "X-Team": "core" },
    forwardThinkingParameters: true,
    modelMetadata: {
      "deepseek-r1": {
        contextWindow: 65536,
        supportsDeferredTools: false
      }
    },
    models: ["deepseek-r1", "qwen3-coder"],
    name: "SiliconFlow",
    supportsDeferredTools: false,
    type: "openai_chat_completions"
  };

  const recipeUrl = encodeProviderRecipeLink(secretProvider, { model: "deepseek-r1" });
  assert.ok(recipeUrl.startsWith("miwu://recipe?payload="));
  assert.ok(!recipeUrl.includes("sk-super-secret"), "recipe link must never contain API key");

  const decoded = decodeProviderRecipeLink(recipeUrl);
  assert.ok(decoded);
  assert.equal(decoded.version, 1);
  assert.equal(decoded.baseUrl, "https://api.siliconflow.cn/v1");
  assert.deepEqual(decoded.models, ["deepseek-r1"]);
  assert.equal(decoded.modelMetadata?.["deepseek-r1"]?.contextWindow, 65536);
  assert.equal(decoded.modelMetadata?.["deepseek-r1"]?.supportsDeferredTools, false);
  assert.deepEqual(decoded.extraBody, { "deepseek-r1": { reasoning_effort: "high" } });

  const universalRecipe = parseQuickProviderInput(recipeUrl, providerPresets);
  assert.equal(universalRecipe?.source, "recipe");
  assert.equal(universalRecipe?.apiKey, undefined);

  const deepLink = createProviderDeepLinkRequest(recipeUrl);
  assert.ok(deepLink.provider);
  assert.equal(deepLink.provider.baseUrl, "https://api.siliconflow.cn/v1");
  assert.equal(deepLink.provider.apiKey, undefined);
  assert.deepEqual(deepLink.provider.models, ["deepseek-r1"]);
});

test("capability registry matches (provider host, open-source model) and preserves user overrides", () => {
  const profile = lookupProviderModelCapabilityProfile("https://api.siliconflow.cn/v1", "deepseek-ai/DeepSeek-R1");
  assert.ok(profile);
  assert.equal(profile.metadata.contextWindow, 65536);
  assert.equal(profile.metadata.supportsDeferredTools, false);

  const provider: GatewayProviderConfig = {
    api_base_url: "https://api.siliconflow.cn/v1",
    api_key: "sk-test",
    modelMetadata: {
      "deepseek-ai/DeepSeek-R1": {
        contextWindow: 131072
      }
    },
    models: ["deepseek-ai/DeepSeek-R1"],
    name: "SiliconFlow",
    type: "openai_chat_completions"
  };
  const enriched = applyRegistryDefaultsToProvider(provider);
  // Preserves explicit user contextWindow while filling missing supportsDeferredTools
  assert.equal(enriched.modelMetadata?.["deepseek-ai/DeepSeek-R1"]?.contextWindow, 131072);
  assert.equal(enriched.modelMetadata?.["deepseek-ai/DeepSeek-R1"]?.supportsDeferredTools, false);
});

test("explicit provider discovery and PKCE", () => {
  const discovered = scanExternalToolProviders({
    cwd: "/nonexistent-miwu-test-dir",
    env: {
      DEEPSEEK_API_KEY: "sk-ds-mock-key-1234567890",
      OPENROUTER_API_KEY: "sk-or-v1-mock-key-1234567890"
    },
    homeDir: "/nonexistent-miwu-test-dir"
  });
  assert.ok(discovered.some((c) => c.presetId === "deepseek"));
  assert.ok(discovered.some((c) => c.presetId === "openrouter"));

  const pkce = createPkceChallenge();
  assert.ok(pkce.codeVerifier.length >= 43);
  assert.ok(pkce.codeChallenge.length >= 40);
  assert.notEqual(pkce.codeVerifier, pkce.codeChallenge);
});

test("quick connect builder preserves tuning, infers protocols non-blockingly, and parses bulk model IDs", () => {
  assert.deepEqual(parseBulkModelIds("gpt-4o, deepseek-chat\nclaude-sonnet-4; gpt-4o"), [
    "gpt-4o",
    "deepseek-chat",
    "claude-sonnet-4"
  ]);
  assert.equal(inferProtocolFromUrl("https://api.relay.dev/v1/messages"), "anthropic_messages");
  assert.equal(inferProtocolFromUrl("https://generativelanguage.googleapis.com/v1beta/models"), "gemini_generate_content");
  assert.equal(inferProtocolFromUrl("https://api.relay.dev/v1"), "openai_chat_completions");

  const built = buildProviderFromQuickConnect({
    apiKey: "sk-test",
    baseUrl: "https://example.org/v1",
    catalogModels: ["test"],
    extraBody: { default: { temperature: 0 } },
    extraHeaders: { "x-tenant": "one" },
    forwardThinkingParameters: true,
    icon: "",
    name: "Local",
    presetId: "custom",
    protocols: ["openai_responses"],
    selectedModels: ["test"],
    supportsDeferredTools: false
  }, []);
  assert.ok(built.result);
  assert.equal(built.result.provider.api_key, "sk-test");
  assert.equal(built.result.provider.api_base_url, "https://example.org/v1");
  assert.equal(built.result.provider.forwardThinkingParameters, true);
  assert.equal(built.result.provider.supportsDeferredTools, false);
  assert.equal(built.result.provider.type, "openai_responses");
  assert.equal(built.result.provider.protocolDetectionMode, "manual");
  assert.deepEqual(built.result.provider.extraHeaders, { "x-tenant": "one" });
  assert.deepEqual(built.result.provider.extraBody, { default: { temperature: 0 } });
});
