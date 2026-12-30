import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { newApiKeyUsageAccountConfig } from "@miwu/core/providers/new-api.ts";
import { geminiProviderPreset } from "@miwu/core/providers/presets/gemini/index.ts";
import { minimaxChinaProviderPreset } from "@miwu/core/providers/presets/minimax/index.ts";
import { moonshotGlobalProviderPreset } from "@miwu/core/providers/presets/moonshot/index.ts";
import { qiniuAiProviderPreset } from "@miwu/core/providers/presets/qiniu-ai/index.ts";
import { xiaomiMimoProviderPreset } from "@miwu/core/providers/presets/xiaomi/index.ts";
import { ProviderConnectivityCheckDialog, localAgentProviderAlreadyImported, localAgentProviderPluginSuffixesForCandidate, uniqueProviderProbeProtocolRows } from "@miwu/ui/pages/home/components/providers.tsx";
import { ConnectProviderPanel } from "@miwu/ui/pages/home/components/quick-connect/connect-provider-sheet.tsx";
import { ProviderInspector } from "@miwu/ui/pages/home/components/inspector/provider-inspector.tsx";
import {
  applyProviderProbeResult,
  createProviderConfigFromDeepLink,
  createProviderAccountDraftFromConfig,
  createProviderCredentialDraft,
  createProviderDraft,
  createProviderDraftFromProvider,
  createProviderInstallLinkFromDraft,
  customProviderPresetId,
  FieldGroup,
  localAgentProviderIconUrls,
  providerCapabilitiesForProtocols,
  providerCapabilitiesForSave,
  providerCapabilityBaseUrlForProtocol,
  providerConnectivityApiKeyFromDraft,
  providerConnectivityProviderPlugins,
  providerDisplayIcon,
  providerAccountConnectorsTextWithNewApiUserBalanceTemplate,
  providerAutoFetchKnownModelsForSave,
  parseProviderAccountDraft,
  parseProviderExtraJsonDraft,
  providerBrowserConnectorFromDraft,
  providerGlobalBaseUrlForProbe,
  providerManualFieldsForSave,
  providerPresetIconUrls,
  providerProtocolOptions,
  providerProbeCandidates,
  providerProbeModelsForProtocol,
  providerDetectionTargets,
  mergeProviderProtocolProbe,
  savedProviderProtocolProbe,
  providerProtocolsReady,
  providerVerifiedCapabilitiesForSave,
  providerSelectableProtocolsFromProbe,
  removeLocalAgentProviderPluginsForProvider,
  setProviderPresets
} from "@miwu/ui/pages/home/shared/index.tsx";
import { installBrowserGlobals } from "../fixtures/index.ts";

installBrowserGlobals();

test("composite field groups do not label their nested controls", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      FieldGroup,
      { label: "Models" },
      React.createElement("input", { "aria-label": "Search models" }),
      React.createElement("button", { type: "button" }, "Model settings")
    )
  );

  assert.match(html, /^<div/);
  assert.doesNotMatch(html, /^<label/);
  assert.match(html, /Search models/);
  assert.match(html, /Model settings/);
});

test("Gemini probes the protocols its runtime can route", () => {
  setProviderPresets([geminiProviderPreset]);
  const draft = {
    ...createProviderDraft([]),
    presetId: "gemini"
  };

  const candidates = providerProbeCandidates(draft);

  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].protocols, ["gemini_generate_content", "gemini_interactions"]);
  assert.deepEqual(candidates[0].declaredProtocols, ["gemini_generate_content", "gemini_interactions"]);
});

test("multi-endpoint presets probe only each endpoint's declared protocols", () => {
  setProviderPresets([qiniuAiProviderPreset]);
  const draft = {
    ...createProviderDraft([]),
    presetId: "qiniu-ai"
  };

  const candidates = providerProbeCandidates(draft);

  assert.equal(candidates.length, qiniuAiProviderPreset.endpoints.length);
  assert.deepEqual(
    candidates.map((candidate) => [candidate.baseUrl, candidate.protocols]),
    qiniuAiProviderPreset.endpoints.map((endpoint) => [endpoint.baseUrl, endpoint.protocols])
  );
});

test("custom providers only run text inference during automatic detection", () => {
  const draft = {
    ...createProviderDraft([]),
    baseUrl: "https://gateway.example/v1"
  };

  const candidates = providerProbeCandidates(draft);

  assert.deepEqual(candidates[0].protocols, providerProtocolOptions.map(option => option.value));
});

test("provider save drops capabilities from the previous base URL", () => {
  const current = [{
    baseUrl: "https://new.example/v1",
    source: "detected" as const,
    type: "openai_chat_completions" as const
  }];
  const previous = [
    {
      baseUrl: "https://old.example/v1",
      source: "detected" as const,
      type: "openai_chat_completions" as const
    },
    {
      baseUrl: "https://old-media.example/v1",
      source: "detected" as const,
      type: "openai_image_generations" as const
    }
  ];

  assert.deepEqual(
    providerCapabilitiesForSave(current, previous, "https://old.example/v1", "https://new.example/v1"),
    current
  );
});

test("provider save keeps explicit secondary media origins when the base URL is unchanged", () => {
  const current = [{
    baseUrl: "https://chat.example/v1",
    source: "detected" as const,
    type: "openai_chat_completions" as const
  }];
  const media = [{
    baseUrl: "https://media.example/v1",
    source: "preset" as const,
    type: "openai_image_generations" as const
  }];

  assert.deepEqual(
    providerCapabilitiesForSave(current, media, "https://chat.example/v1/", "https://chat.example/v1"),
    [...current, ...media]
  );
});

test("#1765 saving and reopening a manual provider does not resurrect unchecked protocols", () => {
  const baseUrl = "https://llmgw.company.test/Minimax";
  const selected = [{ baseUrl, source: "preset" as const, type: "openai_chat_completions" as const }];
  const previous = [
    ...selected,
    { baseUrl, source: "detected" as const, type: "anthropic_messages" as const }
  ];
  for (const mode of ["manual", "auto"] as const) {
    const capabilities = providerCapabilitiesForSave(selected, previous, baseUrl, baseUrl);
    assert.deepEqual(capabilities, selected);
    const draft = createProviderDraftFromProvider({
      api_base_url: baseUrl, capabilities, models: ["DeepSeek-V4-Flash"], name: "company",
      protocolDetectionMode: mode, type: "openai_chat_completions"
    });
    assert.deepEqual(draft.selectedProtocols, ["openai_chat_completions"]);
    assert.equal(draft.protocolDetectionMode, mode);
  }
});

test("provider save keeps hand-written fields the dialog cannot edit", () => {
  const existing = {
    api_base_url: "https://example.test/v1",
    api_key: "sk-old",
    billing: { currency: "USD" },
    extraBody: { default: { reasoning_effort: "high" } },
    extraHeaders: { "x-tenant": "acme" },
    forwardThinkingParameters: true,
    models: ["model-a"],
    name: "example",
    provider: "openai",
    transformer: { use: ["openrouter"] },
    type: "openai_chat_completions"
  };

  // extraBody and extraHeaders are absent on purpose: the Advanced settings
  // section edits them, so they round-trip through the draft instead.
  assert.deepEqual(providerManualFieldsForSave(existing), {
    billing: existing.billing,
    forwardThinkingParameters: true,
    provider: existing.provider,
    transformer: existing.transformer
  });
});

test("provider draft round-trips the advanced JSON boxes", () => {
  const provider = {
    api_base_url: "https://example.test/v1",
    // Preserve the raw provider configuration with "default" and model-name keys.
    extraBody: { default: { reasoning_effort: "low" }, "model-a": { reasoning_effort: "high" } },
    extraHeaders: { "x-tenant": "acme" },
    models: ["model-a"],
    name: "example"
  };

  const draft = createProviderDraftFromProvider(provider);

  assert.deepEqual(parseProviderExtraJsonDraft(draft.extraBodyText, "extraBody"), provider.extraBody);
  assert.deepEqual(parseProviderExtraJsonDraft(draft.extraHeadersText, "extraHeaders"), provider.extraHeaders);
});

test("provider draft leaves the advanced JSON boxes empty when unset", () => {
  const draft = createProviderDraftFromProvider({ models: ["model-a"], name: "example" });

  assert.equal(draft.extraBodyText, "");
  assert.equal(draft.extraHeadersText, "");
  assert.equal(parseProviderExtraJsonDraft(draft.extraBodyText, "extraBody"), undefined);
  assert.equal(parseProviderExtraJsonDraft(draft.extraHeadersText, "extraHeaders"), undefined);
});

test("advanced JSON boxes reject malformed input instead of saving it", () => {
  assert.equal(
    parseProviderExtraJsonDraft("{ not json", "extraBody"),
    "Extra request body JSON is invalid."
  );
  assert.equal(
    parseProviderExtraJsonDraft("[1, 2]", "extraBody"),
    "Extra request body must be a JSON object."
  );
  assert.equal(
    parseProviderExtraJsonDraft("\"x-tenant\"", "extraHeaders"),
    "Extra request headers must be a JSON object."
  );
  assert.equal(parseProviderExtraJsonDraft("   \n  ", "extraBody"), undefined);
});

test("provider save drops legacy credential aliases so the edited values win", () => {
  const existing = {
    apiKey: "sk-legacy",
    apikey: "sk-legacy",
    baseUrl: "https://legacy.test/v1",
    baseurl: "https://legacy.test/v1",
    models: ["model-a"],
    name: "example"
  };

  const preserved = providerManualFieldsForSave(existing) as Record<string, unknown>;

  for (const alias of ["apiKey", "apikey", "baseUrl", "baseurl"]) {
    assert.equal(alias in preserved, false, `${alias} must not survive a dialog save`);
  }
});

test("provider save does not invent keys the provider never had", () => {
  assert.deepEqual(providerManualFieldsForSave(undefined), {});
  assert.deepEqual(
    providerManualFieldsForSave({ models: ["model-a"], name: "example" }),
    {}
  );
});

test("provider probe result drops unavailable selected protocols", () => {
  const draft = {
    ...createProviderDraft([]),
    baseUrl: "https://generativelanguage.googleapis.com",
    protocol: "gemini_generate_content",
    selectedProtocols: providerProtocolOptions.map((option) => option.value)
  };

  const next = applyProviderProbeResult(draft, {
    capabilities: [],
    detectedProtocol: "gemini_generate_content",
    models: [],
    normalizedBaseUrl: draft.baseUrl,
    protocols: providerProtocolOptions.map((option) => ({
      endpoint: draft.baseUrl,
      message: "HTTP 404",
      protocol: option.value,
      status: 404,
      supported: false
    }))
  });

  assert.deepEqual(next.selectedProtocols, []);
});

test("provider probe result keeps only supported selected protocols", () => {
  const draft = {
    ...createProviderDraft([]),
    baseUrl: "https://generativelanguage.googleapis.com",
    protocol: "gemini_generate_content",
    selectedProtocols: providerProtocolOptions.map((option) => option.value)
  };

  const next = applyProviderProbeResult(draft, {
    capabilities: [],
    detectedProtocol: "gemini_generate_content",
    models: [],
    normalizedBaseUrl: draft.baseUrl,
    protocols: providerProtocolOptions.map((option) => ({
      endpoint: draft.baseUrl,
      message: option.value === "gemini_generate_content" ? "HTTP 400: contents is not specified" : "HTTP 404",
      protocol: option.value,
      status: option.value === "gemini_generate_content" ? 400 : 404,
      supported: option.value === "gemini_generate_content"
    }))
  });

  assert.deepEqual(next.selectedProtocols, ["gemini_generate_content"]);
});

test("provider draft restores manual protocol detection mode", () => {
  const draft = createProviderDraftFromProvider({
    api_base_url: "https://local.example/v1",
    autoFetchModels: true,
    autoFetchKnownModels: ["custom-model", "excluded-model"],
    capabilities: [{
      baseUrl: "https://local.example/v1",
      source: "preset",
      type: "openai_chat_completions"
    }],
    models: ["custom-model"],
    name: "Local OpenAI",
    protocolDetectionMode: "manual",
    type: "openai_chat_completions"
  });

  assert.equal(draft.protocolDetectionMode, "manual");
  assert.equal(draft.autoFetchModels, true);
  assert.deepEqual(draft.autoFetchKnownModels, ["custom-model", "excluded-model"]);
  assert.deepEqual(draft.selectedProtocols, ["openai_chat_completions"]);
});

test("provider auto fetch known model baseline preserves excluded and removed models", () => {
  assert.deepEqual(providerAutoFetchKnownModelsForSave({
    currentModels: ["alpha"],
    detectedModels: ["alpha", "beta"],
    existingProvider: undefined,
    nextBaseUrl: "https://api.provider.test/v1"
  }), ["alpha", "beta"]);

  assert.deepEqual(providerAutoFetchKnownModelsForSave({
    currentModels: ["alpha", "gamma"],
    detectedModels: ["alpha", "beta", "gamma"],
    existingProvider: {
      api_base_url: "https://api.provider.test/v1",
      autoFetchKnownModels: ["alpha", "beta"],
      models: ["alpha", "beta"],
      name: "Provider"
    },
    nextBaseUrl: "https://api.provider.test/v1"
  }), ["alpha", "beta", "gamma"]);

  assert.deepEqual(providerAutoFetchKnownModelsForSave({
    currentModels: ["alpha", "beta"],
    detectedModels: ["alpha", "beta"],
    existingProvider: undefined,
    nextBaseUrl: "https://api.provider.test/v1"
  }), ["alpha", "beta"]);

  assert.equal(providerAutoFetchKnownModelsForSave({
    currentModels: ["alpha", "beta"],
    existingProvider: undefined,
    nextBaseUrl: "https://api.provider.test/v1"
  }), undefined);
});

test("catalog refresh preserves manual protocols and edits keep verified model scopes", () => {
  const baseUrl = "https://local.example/v1";
  const capabilities = [
    { type: "openai_responses" as const, baseUrl, models: ["alpha", "beta"] },
    { type: "openai_chat_completions" as const, baseUrl, models: ["beta"] }
  ];
  const provider = { name: "test", api_base_url: baseUrl, models: ["alpha", "beta"], capabilities };
  const draft = createProviderDraftFromProvider(provider);
  const refreshed = applyProviderProbeResult({ ...draft, protocolDetectionMode: "manual" }, {
    models: ["alpha", "gamma"], normalizedBaseUrl: baseUrl, protocols: []
  });
  assert.deepEqual(refreshed.selectedProtocols, draft.selectedProtocols);
  assert.equal(providerProtocolsReady(draft, ["alpha"], undefined, provider), true);
  assert.equal(providerProtocolsReady(draft, ["alpha", "new"], undefined, provider), false);
  assert.equal(providerProtocolsReady({ ...draft, apiKey: "changed" }, ["alpha"], undefined, provider), false);
  assert.deepEqual(providerVerifiedCapabilitiesForSave(["alpha"], capabilities, capabilities),
    [{ type: "openai_responses", baseUrl, models: ["alpha"] }]);
});

test("adding models skips saved successes and leaves previous failures for an explicit retry", () => {
  const baseUrl = "https://example.test";
  const saved = savedProviderProtocolProbe(createProviderDraftFromProvider({
    name: "Example", api_base_url: baseUrl, models: ["one", "two"],
    capabilities: [{ type: "anthropic_messages", baseUrl, endpoint: baseUrl + "/messages", models: ["one", "two"] }]
  }));
  const failure = {
    models: [], normalizedBaseUrl: baseUrl, capabilities: [],
    protocols: [{ model: "three", protocol: "anthropic_messages" as const, baseUrl, endpoint: baseUrl + "/messages",
      message: "HTTP 429", supported: false }]
  };
  const partial = mergeProviderProtocolProbe(saved, failure, ["three"]);
  assert.deepEqual(providerDetectionTargets(["one", "two", "three", "four"], partial).targets, ["four"]);
  assert.deepEqual(providerDetectionTargets(["two", "three"], partial).targets, ["three"]);
  assert.deepEqual(providerDetectionTargets(["two", "one"], partial).targets, []);
  assert.deepEqual(partial?.capabilities, saved?.capabilities);
  const success = {
    models: [], normalizedBaseUrl: baseUrl,
    capabilities: [{ type: "anthropic_messages" as const, baseUrl, endpoint: baseUrl + "/v1/messages", models: ["three"] }],
    protocols: [{ ...failure.protocols[0], endpoint: baseUrl + "/v1/messages", supported: true, message: "HTTP 200" }]
  };
  const merged = mergeProviderProtocolProbe(partial, success, ["three"]);
  assert.deepEqual(merged?.protocolModels, { anthropic_messages: ["one", "two", "three"] });
  assert.deepEqual(merged?.capabilities, [...saved!.capabilities!, ...success.capabilities]);
  assert.equal(merged?.protocols.filter(row => row.model === "three").length, 1);
  assert.deepEqual(providerVerifiedCapabilitiesForSave(["one", "three"], merged!.capabilities!, []).map(item => item.models),
    [["one"], ["three"]]);
  const retested = mergeProviderProtocolProbe(merged, failure, ["three"]);
  assert.deepEqual(retested?.capabilities, saved?.capabilities);
  assert.deepEqual(providerDetectionTargets(["one", "two", "three"], retested).failed, ["three"]);
});

test("incremental detection limits legacy provider-wide defaults to the original models", () => {
  const baseUrl = "https://example.test/v1";
  for (const capabilities of [[], [{ type: "openai_chat_completions" as const, baseUrl }]]) {
    const draft = createProviderDraftFromProvider({
      name: "Example", api_base_url: baseUrl, type: "openai_chat_completions", models: ["old"], capabilities
    });
    const previous = savedProviderProtocolProbe(draft);
    assert.deepEqual(previous?.capabilities, capabilities);
    assert.deepEqual(providerDetectionTargets(["old", "new"], previous).targets, ["new"]);
    const merged = mergeProviderProtocolProbe(previous, {
      normalizedBaseUrl: baseUrl, models: [],
      protocols: [{ model: "new", protocol: "openai_responses", baseUrl, endpoint: baseUrl + "/responses",
        supported: true, message: "HTTP 200" }],
      capabilities: [{ type: "openai_responses", baseUrl, models: ["new"] }]
    }, ["new"]);
    assert.deepEqual(merged?.capabilities?.map(item => [item.type, item.models]), [
      ["openai_chat_completions", ["old"]], ["openai_responses", ["new"]]
    ]);
    assert.equal(providerProtocolsReady(draft, ["new", "old"], merged), true);
  }
});

test("connectivity check confirmation warns about spending provider credits", () => {
  const html = renderToStaticMarkup(
    React.createElement(ProviderConnectivityCheckDialog, {
      connectivityLoading: false,
      models: ["example-model", "example-model-mini"],
      onCheck: async () => ({ failed: [], passed: [], results: [] }),
      onClose: () => undefined
    })
  );

  assert.match(html, /This check sends real model requests with your provider API key and may consume account balance\./);
  assert.match(html, /Models to check/);
  assert.match(html, /example-model-mini/);
  assert.match(html, /Start check/);
});

test("provider connectivity API key follows selected credential mode", () => {
  const draft = {
    ...createProviderDraft([]),
    apiKey: "sk-single",
    credentials: [{
      ...createProviderCredentialDraft(0),
      apiKey: "sk-pool",
      name: "Pool key"
    }]
  };

  assert.equal(providerConnectivityApiKeyFromDraft(draft), "sk-single");
  assert.equal(providerConnectivityApiKeyFromDraft({ ...draft, credentialMode: "pool" }), "sk-pool");
});

test("provider connectivity includes saved Codex OAuth plugins while editing", () => {
  const provider = {
    api_base_url: "https://chatgpt.com/backend-api/codex",
    api_key: "miwu-local-agent-login",
    id: "codex-api",
    models: ["gpt-5.5"],
    name: "Codex API",
    type: "openai_responses" as const
  };
  const draft = {
    ...createProviderDraftFromProvider(provider),
    name: "Renamed Codex API"
  };
  const displayPlugin = {
    codexOauth: { refreshToken: "refresh-display" },
    key: "miwu-local-agent-codex-api-codex-oauth",
    providerName: "Codex API"
  };
  const runtimePlugin = {
    codexOauth: { refreshToken: "refresh-runtime" },
    key: "miwu-local-agent-codex-api-codex-oauth-internal",
    providerName: "codex-api::openai_responses"
  };
  const disabledRuntimePlugin = {
    codexOauth: { refreshToken: "refresh-disabled" },
    enabled: false,
    key: "miwu-local-agent-codex-api-codex-oauth-disabled",
    providerName: "codex-api::openai_responses"
  };
  const otherPlugin = {
    codexOauth: { refreshToken: "refresh-other" },
    key: "miwu-local-agent-other-codex-oauth",
    providerName: "Other Codex API"
  };

  assert.deepEqual(
    providerConnectivityProviderPlugins(draft, [displayPlugin, runtimePlugin, disabledRuntimePlugin, otherPlugin], provider),
    [displayPlugin, runtimePlugin]
  );
  assert.deepEqual(
    providerConnectivityProviderPlugins({ ...draft, providerPlugins: [otherPlugin] }, [displayPlugin, runtimePlugin], provider),
    [otherPlugin]
  );
  assert.deepEqual(
    removeLocalAgentProviderPluginsForProvider([displayPlugin, runtimePlugin, otherPlugin], provider),
    [otherPlugin]
  );

  const legacyProvider = { ...provider, api_key: "ccr-local-agent-login" };
  const legacyPlugins = [displayPlugin, runtimePlugin].map(plugin => ({
    ...plugin, key: plugin.key.replace(/^miwu-/, "ccr-")
  }));
  const manual = { key: "custom-codex-oauth", providerName: provider.name };
  const mixed = [...legacyPlugins, manual, otherPlugin];
  assert.deepEqual(
    providerConnectivityProviderPlugins(createProviderDraftFromProvider(legacyProvider), mixed, legacyProvider),
    legacyPlugins
  );
  assert.deepEqual(removeLocalAgentProviderPluginsForProvider(mixed, legacyProvider), [manual, otherPlugin]);

  const poolProvider = {
    ...provider,
    api_key: "",
    credentials: [{
      api_key: "miwu-local-agent-login",
      enabled: true,
      id: "login",
      name: "Login"
    }]
  };
  const poolDraft = createProviderDraftFromProvider(poolProvider);
  assert.equal(poolDraft.credentialMode, "pool");
  assert.deepEqual(
    providerConnectivityProviderPlugins(poolDraft, [displayPlugin, runtimePlugin, otherPlugin], poolProvider),
    [displayPlugin, runtimePlugin]
  );
});

test("provider probe keeps catalog model defaults separate from user overrides", () => {
  const draft = {
    ...createProviderDraft([]),
    baseUrl: "https://api.example.com/v1",
    modelMetadata: {
      "model-a": { contextWindow: 64000 }
    }
  };

  const next = applyProviderProbeResult(draft, {
    catalogModelMetadata: {
      "model-a": {
        capabilities: { imageInput: true },
        contextWindow: 128000,
        pricing: { inputUsdPerMillionTokens: 2, outputUsdPerMillionTokens: 8 }
      }
    },
    models: [],
    normalizedBaseUrl: draft.baseUrl,
    protocols: []
  });

  assert.equal(next.modelMetadata?.["model-a"]?.contextWindow, 64000);
  assert.equal(next.modelMetadata?.["model-a"]?.pricing, undefined);
  assert.equal(next.catalogModelMetadata?.["model-a"]?.contextWindow, 128000);
  assert.equal(next.catalogModelMetadata?.["model-a"]?.capabilities?.imageInput, true);
});

test("provider protocol details keep failed endpoint rows unavailable", () => {
  const rows = uniqueProviderProbeProtocolRows([
    {
      baseUrl: "https://api.example.com",
      endpoint: "https://api.example.com/chat/completions",
      message: "HTTP 404",
      protocol: "openai_chat_completions" as const,
      status: 404,
      supported: false
    },
    {
      baseUrl: "https://api.example.com/v1",
      endpoint: "https://api.example.com/v1/chat/completions",
      message: "HTTP 400: model is required",
      protocol: "openai_chat_completions" as const,
      status: 400,
      supported: true
    }
  ]);

  assert.deepEqual(rows.map((item) => item.endpoint), [
    "https://api.example.com/chat/completions",
    "https://api.example.com/v1/chat/completions"
  ]);
  assert.deepEqual(rows.map((item) => item.supported), [false, true]);
});

test("provider probe result applies detected New API key quota account connector", () => {
  const draft = {
    ...createProviderDraft([]),
    accountEnabled: false,
    baseUrl: "https://gateway.example/v1",
    protocol: "openai_chat_completions"
  };
  const account = newApiKeyUsageAccountConfig("https://gateway.example/v1");

  const next = applyProviderProbeResult(draft, {
    account,
    detectedProvider: "new-api",
    detectedProtocol: "openai_chat_completions",
    models: [],
    normalizedBaseUrl: draft.baseUrl,
    protocols: [
      {
        detectedProvider: "new-api",
        endpoint: "https://gateway.example/v1/chat/completions",
        message: "HTTP 401",
        protocol: "openai_chat_completions",
        status: 401,
        supported: true
      }
    ]
  });

  assert.equal(next.accountEnabled, true);
  assert.equal(next.accountMode, "raw");
  const connectors = JSON.parse(next.accountConnectorsText);
  assert.equal(connectors.length, 1);
  assert.equal(connectors[0].endpoint, "https://gateway.example/api/usage/token/");
  assert.equal(connectors[0].parser, "new-api-key-usage");
  assert.equal(connectors[0].mapping.meters[0].id, "new_api_key_quota");
  assert.equal(connectors[0].mapping.meters[0].kind, "quota");
  assert.equal(connectors[0].mapping.meters[0].remaining, "$.data.total_available");
});

test("browser account draft creates webcontent-json connector", () => {
  const draft = {
    ...createProviderDraft([]),
    accountEnabled: true,
    accountMode: "browser" as const,
    accountRefreshIntervalMs: "300000",
    usageBalanceRemainingPath: "$.balance.remaining",
    usageBrowserCredentials: "omit" as const,
    usageBrowserHeaderTemplates: [
      {
        id: "header-template-auth",
        key: "authorization",
        value: "Bearer ${localStorage.accessToken}"
      }
    ],
    usageBrowserLoginUrl: "https://vendor.example.com/login",
    usageBrowserRequestOrigin: "https://vendor.example.com",
    usageBrowserTimeoutMs: "12000",
    usageRequestUrl: "https://api.vendor.example.com/account"
  };

  const connector = providerBrowserConnectorFromDraft(draft);
  assert.notEqual(typeof connector, "string");
  if (typeof connector === "string") {
    return;
  }
  assert.equal(connector.type, "webcontent-json");
  assert.equal(connector.browser?.credentials, "omit");
  assert.equal(connector.browser?.headerTemplates?.authorization, "Bearer ${localStorage.accessToken}");
  assert.equal(connector.browser?.loginUrl, "https://vendor.example.com/login");
  assert.equal(connector.browser?.requestOrigin, "https://vendor.example.com");
  assert.equal(connector.browser?.partition, "built-in-browser");
  assert.equal(connector.browser?.timeoutMs, 12000);
  assert.equal(connector.mapping.meters[0].remaining, "$.balance.remaining");

  const account = parseProviderAccountDraft(draft);
  assert.notEqual(typeof account, "string");
  if (!account || typeof account === "string") {
    assert.fail("Expected browser account config.");
  }
  assert.equal(account?.connectors?.[0]?.type, "webcontent-json");
});

test("webcontent-json account config opens as browser draft", () => {
  const draft = createProviderAccountDraftFromConfig({
    connectors: [
      {
        browser: {
          credentials: "omit",
          headerTemplates: {
            authorization: "Bearer ${localStorage.accessToken}"
          },
          loginUrl: "https://vendor.example.com/login",
          requestOrigin: "https://vendor.example.com",
          timeoutMs: 15000
        },
        endpoint: "https://api.vendor.example.com/account",
        mapping: {
          meters: [
            {
              id: "balance",
              kind: "balance",
              label: "Balance",
              remaining: "$.balance.remaining",
              unit: "USD"
            }
          ],
          message: "$.message"
        },
        type: "webcontent-json"
      }
    ],
    enabled: true,
    refreshIntervalMs: 300000
  });

  assert.equal(draft.accountEnabled, true);
  assert.equal(draft.accountMode, "browser");
  assert.equal(draft.usageRequestUrl, "https://api.vendor.example.com/account");
  assert.equal(draft.usageBrowserCredentials, "omit");
  assert.equal(draft.usageBrowserHeaderTemplates[0]?.key, "authorization");
  assert.equal(draft.usageBrowserHeaderTemplates[0]?.value, "Bearer ${localStorage.accessToken}");
  assert.equal(draft.usageBrowserLoginUrl, "https://vendor.example.com/login");
  assert.equal(draft.usageBrowserRequestOrigin, "https://vendor.example.com");
  assert.equal(draft.usageBrowserTimeoutMs, "15000");
  assert.equal(draft.usageBalanceRemainingPath, "$.balance.remaining");
  assert.equal(draft.usageMessagePath, "$.message");
});

test("provider probe keeps anthropic prefix on the protocol capability", () => {
  const draft = {
    ...createProviderDraft([]),
    baseUrl: "https://gateway.example",
    protocol: "anthropic_messages",
    selectedProtocols: ["anthropic_messages"]
  };
  const anthropicCapability = {
    baseUrl: "https://gateway.example/anthropic",
    endpoint: "https://gateway.example/anthropic/v1/messages",
    source: "detected" as const,
    type: "anthropic_messages" as const
  };
  const probe = {
    capabilities: [anthropicCapability],
    detectedProtocol: "anthropic_messages" as const,
    models: [],
    normalizedBaseUrl: "https://gateway.example/anthropic",
    protocols: [
      {
        ...anthropicCapability,
        message: "HTTP 400: model is required",
        status: 400,
        supported: true
      }
    ]
  };

  const next = applyProviderProbeResult(draft, probe);

  assert.equal(next.baseUrl, "https://gateway.example");
  assert.equal(providerGlobalBaseUrlForProbe(draft.baseUrl, probe, ["anthropic_messages"]), "https://gateway.example");
  assert.equal(
    providerCapabilityBaseUrlForProtocol(draft.baseUrl, "anthropic_messages", probe),
    "https://gateway.example/anthropic"
  );
  assert.deepEqual(providerCapabilitiesForProtocols(draft.baseUrl, ["anthropic_messages"], probe), [anthropicCapability]);
});

test("provider capabilities prefer detected anthropic endpoint over preset root", () => {
  const probe = {
    capabilities: [
      {
        baseUrl: "https://gateway.example/anthropic",
        endpoint: "https://gateway.example/anthropic/v1/messages",
        source: "detected" as const,
        type: "anthropic_messages" as const
      }
    ],
    detectedProtocol: "anthropic_messages" as const,
    models: [],
    normalizedBaseUrl: "https://gateway.example/anthropic",
    protocols: []
  };

  const capabilities = providerCapabilitiesForProtocols(
    "https://gateway.example",
    ["anthropic_messages", "openai_chat_completions"],
    probe,
    [
      { baseUrl: "https://gateway.example", source: "preset" as const, type: "anthropic_messages" as const },
      { baseUrl: "https://gateway.example/v1", source: "preset" as const, type: "openai_chat_completions" as const }
    ]
  );

  assert.deepEqual(capabilities.map((capability) => [capability.type, capability.baseUrl]), [
    ["openai_chat_completions", "https://gateway.example/v1"],
    ["anthropic_messages", "https://gateway.example/anthropic"]
  ]);
  assert.equal(
    providerGlobalBaseUrlForProbe("https://gateway.example", probe, ["anthropic_messages", "openai_chat_completions"]),
    "https://gateway.example"
  );
});

test("provider global URL keeps Kimi Global OpenAI v1 when anthropic probe is detected", () => {
  const probe = {
    capabilities: [
      {
        baseUrl: "https://api.moonshot.ai/anthropic",
        endpoint: "https://api.moonshot.ai/anthropic/v1/messages",
        source: "detected" as const,
        type: "anthropic_messages" as const
      }
    ],
    detectedProtocol: "anthropic_messages" as const,
    models: [],
    normalizedBaseUrl: "https://api.moonshot.ai/anthropic",
    protocols: []
  };

  assert.equal(
    providerGlobalBaseUrlForProbe("https://api.moonshot.ai/v1", probe, ["openai_chat_completions"]),
    "https://api.moonshot.ai/v1"
  );
  assert.deepEqual(
    providerCapabilitiesForProtocols("https://api.moonshot.ai/v1", ["openai_chat_completions"], probe)
      .map((capability) => [capability.type, capability.baseUrl]),
    [["openai_chat_completions", "https://api.moonshot.ai/v1"]]
  );
});

test("provider global URL always follows the typed endpoint instead of probe endpoint", () => {
  const probe = {
    capabilities: [
      {
        baseUrl: "https://gateway.example/v1",
        endpoint: "https://gateway.example/v1/chat/completions",
        source: "detected" as const,
        type: "openai_chat_completions" as const
      },
      {
        baseUrl: "https://gateway.example/anthropic",
        endpoint: "https://gateway.example/anthropic/v1/messages",
        source: "detected" as const,
        type: "anthropic_messages" as const
      }
    ],
    detectedProtocol: "openai_chat_completions" as const,
    models: [],
    normalizedBaseUrl: "https://gateway.example/v1",
    protocols: []
  };

  assert.equal(
    providerGlobalBaseUrlForProbe("https://gateway.example", probe, ["openai_chat_completions", "anthropic_messages"]),
    "https://gateway.example"
  );
});

test("Kimi Global preset keeps OpenAI Chat when probe detects anthropic fallback", () => {
  setProviderPresets([moonshotGlobalProviderPreset]);
  const draft = {
    ...createProviderDraft([]),
    baseUrl: "https://api.moonshot.ai/v1",
    presetId: "moonshot-global",
    protocol: "openai_chat_completions",
    selectedProtocols: ["openai_chat_completions"]
  };
  const probe = {
    capabilities: [
      {
        baseUrl: "https://api.moonshot.ai/anthropic",
        endpoint: "https://api.moonshot.ai/anthropic/v1/messages",
        source: "detected" as const,
        type: "anthropic_messages" as const
      },
      {
        baseUrl: "https://api.moonshot.ai/v1",
        source: "preset" as const,
        type: "openai_chat_completions" as const
      }
    ],
    detectedProtocol: "anthropic_messages" as const,
    models: [],
    normalizedBaseUrl: "https://api.moonshot.ai/anthropic",
    protocols: [
      {
        endpoint: "https://api.moonshot.ai/anthropic/v1/messages",
        message: "HTTP 400: model is required",
        protocol: "anthropic_messages" as const,
        status: 400,
        supported: true
      }
    ]
  };

  const next = applyProviderProbeResult(draft, probe);

  assert.equal(next.baseUrl, "https://api.moonshot.ai/v1");
  assert.equal(next.protocol, "openai_chat_completions");
  assert.deepEqual(next.selectedProtocols, ["openai_chat_completions", "anthropic_messages"]);
  assert.deepEqual(providerSelectableProtocolsFromProbe(probe), ["openai_chat_completions", "anthropic_messages"]);

  const installLink = createProviderInstallLinkFromDraft({
    ...next,
    modelsText: "kimi-k2.7-code",
    name: "Kimi API (Global)"
  }, probe);
  const payload = providerInstallLinkPayload(installLink);
  assert.equal(payload.protocol, "openai_chat_completions");
  assert.equal(payload.baseUrl, "https://api.moonshot.ai/v1");
});

test("Kimi Global deep link explicit OpenAI protocol wins over anthropic probe", () => {
  const probe = {
    capabilities: [
      {
        baseUrl: "https://api.moonshot.ai/anthropic",
        endpoint: "https://api.moonshot.ai/anthropic/v1/messages",
        source: "detected" as const,
        type: "anthropic_messages" as const
      }
    ],
    detectedProtocol: "anthropic_messages" as const,
    models: [],
    normalizedBaseUrl: "https://api.moonshot.ai/anthropic",
    protocols: []
  };

  const provider = createProviderConfigFromDeepLink({
    baseUrl: "https://api.moonshot.ai/v1",
    models: ["kimi-k2.7-code"],
    name: "Kimi API (Global)",
    protocol: "openai_chat_completions"
  }, [], probe);

  assert.equal(provider.type, "openai_chat_completions");
  assert.equal(provider.api_base_url, "https://api.moonshot.ai/v1");
  assert.deepEqual(provider.capabilities?.map((capability) => [capability.type, capability.baseUrl]), [
    ["openai_chat_completions", "https://api.moonshot.ai/v1"]
  ]);
});

test("provider deep link config saves anthropic probe prefix as capability URL", () => {
  const probe = {
    capabilities: [
      {
        baseUrl: "https://gateway.example/anthropic",
        endpoint: "https://gateway.example/anthropic/v1/messages",
        source: "detected" as const,
        type: "anthropic_messages" as const
      }
    ],
    detectedProtocol: "anthropic_messages" as const,
    models: [],
    normalizedBaseUrl: "https://gateway.example/anthropic",
    protocols: []
  };

  const provider = createProviderConfigFromDeepLink({
    baseUrl: "https://gateway.example",
    models: ["claude-test"],
    name: "Gateway",
    protocol: "anthropic_messages"
  }, [], probe);

  assert.equal(provider.api_base_url, "https://gateway.example");
  assert.deepEqual(provider.capabilities?.map((capability) => [capability.type, capability.baseUrl]), [
    ["anthropic_messages", "https://gateway.example/anthropic"]
  ]);
});

test("provider display icon prefers custom icons and falls back to preset icons", () => {
  setProviderPresets([geminiProviderPreset, minimaxChinaProviderPreset, xiaomiMimoProviderPreset]);

  assert.equal(
    providerDisplayIcon({
      api_base_url: "https://custom.example/v1",
      icon: "https://custom.example/icon.png",
      models: [],
      name: "Custom Provider",
      type: "openai_chat_completions"
    }),
    "https://custom.example/icon.png"
  );
  assert.equal(
    providerDisplayIcon({
      api_base_url: "https://generativelanguage.googleapis.com",
      models: [],
      name: "Google Gemini",
      type: "gemini_generate_content"
    }),
    providerPresetIconUrls.gemini
  );
  assert.equal(
    providerDisplayIcon({
      api_base_url: "https://api.minimaxi.com/v1",
      models: [],
      name: "MiniMax (China)",
      type: "openai_chat_completions"
    }),
    providerPresetIconUrls["minimax-cn"]
  );
  assert.equal(
    providerDisplayIcon({
      api_base_url: "https://api.xiaomimimo.com/v1",
      models: [],
      name: "Xiaomi MiMo",
      type: "openai_responses"
    }),
    providerPresetIconUrls.xiaomi
  );
  assert.equal(providerPresetIconUrls["xiaomi-token-plan-cn"], providerPresetIconUrls.xiaomi);
  assert.equal(providerPresetIconUrls["xiaomi-token-plan-sgp"], providerPresetIconUrls.xiaomi);
  assert.equal(providerPresetIconUrls["xiaomi-token-plan-ams"], providerPresetIconUrls.xiaomi);
  assert.equal(
    providerDisplayIcon({
      api_base_url: "https://cli-chat-proxy.grok.com/v1",
      api_key: "miwu-local-agent-login",
      icon: "/assets/grok-old.svg",
      models: [],
      name: "Grok CLI API",
      type: "openai_responses"
    }),
    localAgentProviderIconUrls.grok
  );
});

test("New API user balance template adds configurable user self connector", () => {
  const account = newApiKeyUsageAccountConfig("https://gateway.example/v1");
  const text = providerAccountConnectorsTextWithNewApiUserBalanceTemplate(
    JSON.stringify(account.connectors ?? [], null, 2),
    "https://gateway.example/v1",
    "42"
  );
  const connectors = JSON.parse(text);

  assert.equal(connectors.length, 2);
  assert.equal(connectors[0].parser, "new-api-key-usage");
  assert.equal(connectors[1].endpoint, "https://gateway.example/api/user/self");
  assert.equal(connectors[1].parser, "new-api-user-self");
  assert.equal(connectors[1].headers.Authorization, "Bearer <new-api-access-token>");
  assert.equal(connectors[1].headers["New-Api-User"], "42");
  assert.equal(connectors[1].mapping.meters[0].id, "new_api_user_balance");
});

test("Zen and Go candidates use distinct local agent plugin suffixes", () => {
  const zenCandidate = {
    id: "opencode-api-anthropic-messages",
    importable: true,
    kind: "opencode",
    models: ["shared-model"],
    name: "OpenCode Zen (Anthropic)",
    protocol: "anthropic_messages",
    status: "available"
  };
  const goCandidate = {
    ...zenCandidate,
    id: "opencode-go-api-anthropic-messages",
    name: "OpenCode Go (Anthropic)"
  };

  assert.deepEqual(localAgentProviderPluginSuffixesForCandidate(zenCandidate), [
    "-opencode-anthropic-messages-api-key",
    "-opencode-anthropic-messages-api-key-internal"
  ]);
  assert.deepEqual(localAgentProviderPluginSuffixesForCandidate(goCandidate), [
    "-opencode-go-anthropic-messages-api-key",
    "-opencode-go-anthropic-messages-api-key-internal"
  ]);

  const zenProvider = {
    api_key: "miwu-local-agent-login",
    models: ["shared-model"],
    name: "OpenCode Zen (Anthropic)"
  };
  const zenPlugin = {
    key: "miwu-local-agent-opencode-zen-anthropic-opencode-anthropic-messages-api-key",
    providerName: "OpenCode Zen (Anthropic)"
  };
  assert.equal(localAgentProviderAlreadyImported(zenCandidate, [zenProvider], [zenPlugin]), true);
  assert.equal(localAgentProviderAlreadyImported(goCandidate, [zenProvider], [zenPlugin]), false);
  const legacyProvider = { ...zenProvider, name: "Legacy", id: "legacy", type: "anthropic_messages", api_key: "ccr-local-agent-login" };
  const legacyPlugin = {
    key: "ccr-local-agent-legacy-opencode-anthropic-messages-api-key-internal",
    providerName: "legacy::anthropic_messages"
  };
  assert.equal(localAgentProviderAlreadyImported(zenCandidate, [legacyProvider], [legacyPlugin]), true);
  assert.equal(localAgentProviderAlreadyImported(goCandidate, [legacyProvider], [legacyPlugin]), false);
});

test("provider probe models prefer the protocol-scoped list", () => {
  const probe = {
    models: ["chat-model", "responses-model"],
    normalizedBaseUrl: "https://opencode.ai/zen/go",
    protocolModels: {
      openai_chat_completions: ["chat-model"],
      openai_responses: ["responses-model"]
    },
    protocols: []
  };
  assert.deepEqual(providerProbeModelsForProtocol(probe, "openai_responses"), ["responses-model"]);
  assert.deepEqual(providerProbeModelsForProtocol(probe, "anthropic_messages"), ["chat-model", "responses-model"]);
  assert.deepEqual(providerProbeModelsForProtocol({ ...probe, protocolModels: undefined }, "openai_responses"), ["chat-model", "responses-model"]);
  assert.deepEqual(providerProbeModelsForProtocol(undefined, "openai_responses"), []);
});

function providerInstallLinkPayload(link) {
  const url = new URL(link);
  const payload = url.searchParams.get("payload");
  assert.ok(payload);
  const padded = payload.padEnd(Math.ceil(payload.length / 4) * 4, "=").replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}


test("ConnectProviderPanel renders unified omnibox, category pills, and preset gallery", () => {
  setProviderPresets([geminiProviderPreset, minimaxChinaProviderPreset, moonshotGlobalProviderPreset]);
  const html = renderToStaticMarkup(
    React.createElement(ConnectProviderPanel, {
      onConnect: async () => true,
      providers: []
    })
  );
  assert.match(html, /Search providers or paste API key, cURL, JSON, URL/);
  assert.match(html, /Custom API endpoint/);
  assert.match(html, /Gemini/);
  assert.doesNotMatch(html, /Choose how this provider authenticates model requests/);
});

test("ProviderInspector renders tabbed Models, Connection, Usage, and Advanced views with inline actions", () => {
  const provider = {
    api_base_url: "https://custom.example/v1",
    api_key: "sk-custom",
    icon: "https://custom.example/icon.png",
    models: ["custom-model"],
    name: "Custom Provider",
    type: "openai_chat_completions" as const
  };
  const html = renderToStaticMarkup(
    React.createElement(ProviderInspector, {
      allProviders: [provider],
      diagnosticsByKey: new Map(),
      notify: () => undefined,
      onClose: () => undefined,
      onRemove: () => undefined,
      onSelectModel: () => undefined,
      onSetEnabled: () => undefined,
      onUpdateProvider: () => undefined,
      provider
    })
  );
  assert.match(html, /Custom Provider/);
  assert.match(html, /Models \(1\)/);
  assert.match(html, /Connection/);
  assert.match(html, /Usage/);
  assert.match(html, /Advanced/);
  assert.match(html, /custom-model/);
  assert.match(html, /src="https:\/\/custom\.example\/icon\.png"/);
});
