import assert from "node:assert/strict";
import test from "node:test";
import { buildDesktopManagedInferenceModels, createDesktopManagedBootstrapResponse, previewDesktopManagedBootstrap } from "@ccr/core/agents/claude-app/managed-bootstrap.ts";
import { resolveClaudeAppGatewayRouteModel } from "@ccr/core/agents/claude-app/gateway-routes.ts";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import { createClaudeCliBootstrapResponse, createGatewayModelsResponse } from "@ccr/core/gateway/features/model-discovery.ts";
import { profileApiKeyId } from "@ccr/core/profiles/api-key.ts";

function fixture() {
  const config = createDefaultAppConfig();
  const profile = {
    ...config.profile.profiles[0],
    agent: "claude-code", availableModels: ["Provider/long"], enabled: true,
    id: "desktop-example", model: "Provider/custom", name: "Desktop", surface: "app"
  };
  const apiKey = { id: profileApiKeyId(profile), key: "desktop-profile-key", createdAt: new Date(0).toISOString() };
  config.APIKEY = "global-key";
  config.APIKEYS = [apiKey];
  config.profile = { ...config.profile, enabled: true, profiles: [profile] };
  config.Providers = [{
    name: "Provider", api_key: "upstream-provider-key", type: "openai_chat_completions",
    models: ["hidden", "long", "custom"],
    modelMetadata: {
      custom: { contextWindow: 922_000, contextWindowPinned: true, desktopBehavesAs: "claude-sonnet-5", desktopMaxEffort: "xhigh" },
      long: { contextWindow: 1_048_576, contextWindowPinned: true }
    }
  }];
  return { config, profile, apiKey };
}

const endpoint = "https://gateway.example.test";

test("managed bootstrap emits the profile default first, filters models and preserves routing IDs", () => {
  const { config, profile, apiKey } = fixture();
  const result = createDesktopManagedBootstrapResponse(config, apiKey, `${endpoint}/`);
  assert.equal(result.status, 200);
  const { body } = result;
  assert.equal(body.inferenceGatewayBaseUrl, endpoint);
  assert.equal(body.inferenceGatewayApiKey, apiKey.key);
  assert.equal(body.inferenceGatewayAuthScheme, "bearer");
  assert.doesNotMatch(JSON.stringify(body), /global-key|upstream-provider-key|Provider\/hidden/);
  assert.deepEqual(body.inferenceModels.map(({ labelOverride }) => labelOverride), ["Provider/Custom Model", "Provider/Long"]);
  const [custom, long] = body.inferenceModels;
  assert.equal(custom.behavesAs, "claude-sonnet-5");
  assert.equal(custom.maxEffort, "xhigh");
  assert.equal(custom.supports1m, undefined);
  const invalidLongDefault = buildDesktopManagedInferenceModels(config, { ...profile, model: "Provider/custom[1m]" });
  assert.equal(invalidLongDefault[0].supports1m, undefined);
  assert.equal(invalidLongDefault[0].prefer1m, undefined);
  assert.equal(invalidLongDefault[0].name.includes("[1m]"), false);
  assert.equal(long.supports1m, true);
  assert.equal(long.prefer1m, true);
  assert.equal(resolveClaudeAppGatewayRouteModel(custom.name, config), "Provider/custom");
  assert.equal(resolveClaudeAppGatewayRouteModel(`${long.name}[1m]`, config), "Provider/long");
  const longDefault = buildDesktopManagedInferenceModels(config, {
    ...profile, model: "Provider/long[1m]", availableModels: ["Provider/long", "Provider/custom"]
  });
  assert.equal(longDefault[0].prefer1m, true);
  assert.equal(longDefault.filter((model) => resolveClaudeAppGatewayRouteModel(model.name, config) === "Provider/long").length, 1);
});

test("managed bootstrap requires an HTTPS URL and an enabled Desktop-capable profile key", () => {
  const { config, profile, apiKey } = fixture();
  for (const url of ["", "http://gateway.example.test", "https://name:secret@gateway.example.test", `${endpoint}?key=secret`, `${endpoint}#fragment`]) {
    assert.equal(createDesktopManagedBootstrapResponse(config, apiKey, url).status, 404);
  }
  assert.equal(createDesktopManagedBootstrapResponse(config, undefined, endpoint).status, 401);
  assert.equal(createDesktopManagedBootstrapResponse(config, { ...apiKey, id: "global" }, endpoint).status, 403);
  for (const change of [{ enabled: false }, { agent: "codex" }, { surface: "cli" }]) {
    config.profile.profiles = [{ ...profile, ...change }];
    assert.equal(createDesktopManagedBootstrapResponse(config, apiKey, endpoint).status, 403);
  }
});

test("managed advice does not leak into model discovery or change the custom model's exact context metadata", () => {
  const { config, apiKey } = fixture();
  const result = createDesktopManagedBootstrapResponse(config, apiKey, endpoint);
  assert.equal(result.status, 200);
  const custom = result.body.inferenceModels[0];
  const models = createGatewayModelsResponse(config, { "user-agent": "claude-cli/2.1.0" }, apiKey);
  const advertised = models.data.find(({ id }) => id === custom.name);
  assert.equal(advertised.max_input_tokens, 922_000);
  assert.equal(advertised.behavesAs, undefined);
  assert.equal(advertised.maxEffort, undefined);
  const cli = createClaudeCliBootstrapResponse(config, apiKey);
  assert.equal(cli.auto_compact_windows[custom.name], 922_000);
  assert.equal(cli.inferenceModels, undefined);
});

test("featured models affect only the managed picker and the default effort is opt-in", () => {
  const { config, profile, apiKey } = fixture();
  config.Providers[0].models.push("image-only");
  profile.availableModels.push("Provider/image-only");
  const options = { defaultEffort: "medium", featuredModels: ["provider/long", "PROVIDER/LONG", "Provider/hidden"] };
  const { status, body } = createDesktopManagedBootstrapResponse(config, apiKey, endpoint, options);
  assert.equal(status, 200);
  assert.equal(body.defaultModelEffort, "medium");
  assert.deepEqual(body.inferenceModels.map((m) => m.labelOverride), ["Provider/Custom Model", "Provider/Long"]);
  const discovered = createGatewayModelsResponse(config, { "user-agent": "claude-cli/2.1.0" }, apiKey);
  assert.equal(discovered.data.length, 3);
  assert.equal(body.inferenceModels[0].maxEffort, "xhigh");
  assert.equal(createDesktopManagedBootstrapResponse(config, apiKey, endpoint, { defaultEffort: "ultra" }).body.defaultModelEffort, undefined);
});

test("Desktop estimated prices use scoped route IDs and explicit CCR USD rates only", () => {
  const { config, apiKey } = fixture();
  const custom = config.Providers[0].modelMetadata.custom;
  custom.pricing = {
    inputUsdPerMillionTokens: 2, outputUsdPerMillionTokens: 10,
    cacheReadUsdPerMillionTokens: 0.2, cacheWrite5mUsdPerMillionTokens: 0,
    cacheWrite1hUsdPerMillionTokens: 4
  };
  config.Providers[0].modelMetadata.hidden = { pricing: { inputUsdPerMillionTokens: 1, outputUsdPerMillionTokens: 2 } };
  config.Providers[0].modelMetadata.long.pricing = { inputUsdPerMillionTokens: 0 };
  const off = createDesktopManagedBootstrapResponse(config, apiKey, endpoint, {});
  assert.equal(off.body.inferenceModelPricingEnabled, undefined);
  const on = createDesktopManagedBootstrapResponse(config, apiKey, endpoint, { showEstimatedCost: true });
  assert.equal(on.body.inferenceModelPricingEnabled, true);
  assert.deepEqual(on.body.inferenceModelPricing, [{
    name: on.body.inferenceModels[0].name,
    inputPerMtok: 2, outputPerMtok: 10, cacheReadPerMtok: 0.2, cacheWritePerMtok: 0
  }]);
  custom.pricing = { inputUsdPerMillionTokens: 2, outputUsdPerMillionTokens: 10 };
  const noCacheRates = createDesktopManagedBootstrapResponse(config, apiKey, endpoint, { showEstimatedCost: true });
  assert.equal(noCacheRates.body.inferenceModelPricing[0].cacheReadPerMtok, 2);
  assert.equal(noCacheRates.body.inferenceModelPricing[0].cacheWritePerMtok, 2);
});

test("saved Desktop settings override environment defaults without changing inference credentials", () => {
  const { config, apiKey } = fixture();
  config.desktopBootstrap = { allowExtensions: true, requireSignedExtensions: true, defaultEffort: "low", showEstimatedCost: false };
  const result = createDesktopManagedBootstrapResponse(config, apiKey, endpoint, { defaultEffort: "medium", showEstimatedCost: true });
  assert.equal(result.status, 200);
  assert.equal(result.body.isDesktopExtensionEnabled, true);
  assert.equal(result.body.isDesktopExtensionSignatureRequired, true);
  assert.equal(result.body.defaultModelEffort, "low");
  assert.equal(result.body.inferenceModelPricingEnabled, false);
  assert.equal(result.body.inferenceModelPricing, undefined);
  assert.equal(result.body.inferenceGatewayApiKey, apiKey.key);
  assert.equal(result.body.inferenceModels.length, 2);
});

test("managed capabilities are scoped to bootstrap and keep sub-1M routes out of long context", () => {
  const { config, apiKey } = fixture();
  config.desktopBootstrap = {
    allowSkipApprovals: true, scanUserSkills: true, allowProjects: true, projectCoordinator: true,
    allowBrowser: true, allowArtifacts: true, allowArtifactDevices: true, prefer1m: true,
    allowImport: true, automaticThirdPartyImport: true, allowExport: true, officialPluginMarketplace: true
  };
  const { body, status } = createDesktopManagedBootstrapResponse(config, apiKey, endpoint);
  assert.equal(status, 200);
  for (const key of ["skipApprovalsEnabled", "skillScanningEnabled", "projectsEnabled", "projectCoordinatorEnabled", "builtinBrowserEnabled", "artifactsEnabled", "artifactsDeviceAccessEnabled", "modelPrefer1mContext"]) assert.equal(body[key], true, key);
  assert.equal(body.disableBypassPermissionsMode, false);
  assert.equal(body.builtinBrowserDefaultDomainPolicy, "allow");
  assert.equal(body.allowedEgressHosts, undefined);
  assert.deepEqual(body.allowedPluginMarketplaces, [{ source: "github", repo: "anthropics/claude-plugins-official", expectedName: "claude-plugins-official", credentialKind: "anonymous", installationPreference: "available" }]);
  assert.deepEqual(body.claudeAiImport, { enabled: true, automatic3pImport: true, exportEnabled: true });
  assert.equal(body.inferenceModels[0].supports1m, undefined);
  assert.equal(body.inferenceModels[1].prefer1m, true);
});

test("managed bootstrap checks the physical context window for Fusion defaults", () => {
  const { config, profile } = fixture();
  for (const [model, supports1m] of [["custom", undefined], ["long", true]]) {
    config.virtualModelProfiles = [{
      baseModel: { fixedModel: `Provider/${model}`, mode: "fixed" },
      displayName: "Alias",
      enabled: true,
      id: "alias",
      key: "alias",
      match: { exactAliases: ["alias"], prefixes: [], suffixes: [] },
      materialization: { enabled: true, includeInGatewayModels: true },
      tools: []
    }];
    const [entry] = buildDesktopManagedInferenceModels(config, { ...profile, model: "Fusion/alias[1m]" });
    assert.equal(resolveClaudeAppGatewayRouteModel(entry.name, config), "Fusion/alias");
    assert.equal(entry.supports1m, supports1m);
    assert.equal(entry.prefer1m, supports1m);
  }
});

test("advanced policy overrides options but cannot change generated routing, and preview omits secrets", (t) => {
  const { config, apiKey, profile } = fixture();
  const old = process.env.CCR_DESKTOP_BOOTSTRAP_GATEWAY_URL;
  process.env.CCR_DESKTOP_BOOTSTRAP_GATEWAY_URL = endpoint;
  t.after(() => { if (old === undefined) delete process.env.CCR_DESKTOP_BOOTSTRAP_GATEWAY_URL; else process.env.CCR_DESKTOP_BOOTSTRAP_GATEWAY_URL = old; });
  config.desktopBootstrap = { prefer1m: false, policy: { allowedEgressHosts: ["*"], modelPrefer1mContext: true,
    inferenceGatewayBaseUrl: "https://untrusted.example", inferenceModels: [], inferenceGatewayApiKey: "untrusted-key",
    otlpHeaders: { Authorization: "user-secret" } } };
  const { body } = createDesktopManagedBootstrapResponse(config, apiKey, endpoint);
  assert.equal(body.modelPrefer1mContext, true);
  assert.equal(body.inferenceGatewayBaseUrl, endpoint);
  assert.equal(body.inferenceGatewayApiKey, apiKey.key);
  assert.equal(body.inferenceModels.length, 2);
  assert.deepEqual(body.allowedEgressHosts, ["*"]);
  const preview = previewDesktopManagedBootstrap(config, profile.id);
  assert.equal(preview.inferenceGatewayApiKey, "[redacted]");
  assert.equal(preview.otlpHeaders, "[redacted]");
  assert.doesNotMatch(JSON.stringify(preview), /desktop-profile-key|global-key|upstream-provider-key|user-secret/);
  assert.deepEqual(preview.inferenceModels, body.inferenceModels);
});

test("Desktop exposes profile-specific Claude tiers and can start at the managed effort default", () => {
  const { config, profile, apiKey } = fixture();
  profile.opusModel = "Provider/custom";
  profile.sonnetModel = "Provider/long[1m]";
  profile.haikuModel = "Provider/hidden";
  profile.env = { CCR_DESKTOP_START_WITH_DEFAULT_MODEL: "1" };
  const { body, status } = createDesktopManagedBootstrapResponse(config, apiKey, endpoint, { defaultEffort: "medium" });
  assert.equal(status, 200);
  assert.equal(body.defaultModelEffort, "medium");
  assert.equal(body.alwaysStartWithDefaultModel, true);
  assert.deepEqual(body.inferenceModels.map(m => [m.anthropicFamilyTier, m.isFamilyDefault]), [["opus", true], ["sonnet", true]]);
  profile.sonnetModel = body.inferenceModels[1].name;
  assert.equal(buildDesktopManagedInferenceModels(config, profile)[1].anthropicFamilyTier, "sonnet");
  profile.fableModel = body.inferenceModels[0].name;
  const shared = buildDesktopManagedInferenceModels(config, profile);
  assert.equal(shared[0].anthropicFamilyTier, undefined);
  assert.equal(shared[1].anthropicFamilyTier, "sonnet");
});
