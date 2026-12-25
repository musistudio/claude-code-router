import assert from "node:assert/strict";
import test from "node:test";
import {
  createVirtualModelDraft,
  createVirtualModelDraftFromProfile,
  isBuiltInFusionToolName,
  selectedFusionToolNamesFromProfile,
  validateVirtualModelDraft,
  virtualModelProfileFromDraft,
  virtualModelProfilesUseMediaTools,
  virtualModelToolSummary,
  withMountedTool
} from "@ccr/ui/pages/home/shared/virtual-models.ts";
import { BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME, BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME } from "@ccr/core/contracts/app.ts";
import { fusionToolOptions } from "@ccr/ui/pages/home/shared/options.ts";
import { buildRouteSources, computePipelineSankeyLayout, detachModelTools, setToolRouteModel, toolRouteBindings } from "@ccr/ui/pages/home/shared/route-map.ts";
import { appConfigFixture } from "../fixtures/index.ts";

test("Fusion draft saves multiple selected tools into one profile", () => {
  const config = appConfigFixture();
  const draft = createVirtualModelDraft(config);
  draft.exactAliasesText = "fusion-plus";
  draft.fixedModel = "provider/base-model";
  draft.visionModel = "provider/vision-model";
  draft.toolsText = "vision_understand, web_search, lookup_customer";
  draft.customMcpServer = {
    ...draft.customMcpServer,
    command: "node",
    name: "customer-tools"
  };

  assert.equal(validateVirtualModelDraft(draft), "");

  const profile = virtualModelProfileFromDraft(draft, [], undefined);

  assert.deepEqual(profile.tools.map((tool) => tool.name), [
    "vision_understand_fusion_plus",
    "fusion_plus_web_search",
    "lookup_customer"
  ]);
  assert.equal(profile.execution.matchMultimodal, true);
  assert.equal(profile.execution.matchWebSearch, true);
  assert.equal("maxToolCalls" in profile.execution, false);
  assert.equal("maxTurns" in profile.execution, false);
  assert.equal(profile.execution.clientToolsPolicy, "allow");
  assert.equal(profile.execution.streamMode, "optimistic");
  assert.equal(metadataString(profile.metadata, "fusionVision", "toolName"), "vision_understand_fusion_plus");
  assert.equal(metadataString(profile.metadata, "fusionWebSearch", "toolName"), "fusion_plus_web_search");
  assert.equal(metadataString(profile.metadata, "fusionTool", "mcpServerName"), "customer-tools");
});

test("Fusion default editing keeps client tools allowed", () => {
  const config = appConfigFixture();
  const draft = createVirtualModelDraft(config);
  draft.exactAliasesText = "fusion-default-tools";
  draft.fixedModel = "provider/base-model";
  draft.visionModel = "provider/vision-model";

  const profile = virtualModelProfileFromDraft(draft, [], undefined);
  profile.execution.clientToolsPolicy = "deny";

  const editDraft = createVirtualModelDraftFromProfile(profile, config);
  assert.equal(editDraft.clientToolsPolicy, "allow");

  const savedProfile = virtualModelProfileFromDraft(editDraft, [], undefined);
  assert.equal(savedProfile.execution.clientToolsPolicy, "allow");
});

test("Fusion vision fallback and retry settings round trip through profile metadata", () => {
  const config = appConfigFixture();
  const draft = createVirtualModelDraft(config);
  draft.exactAliasesText = "fusion-vision-fallback";
  draft.fixedModel = "provider/base-model";
  draft.visionModel = "provider/vision-primary";
  draft.visionFallbackModels = ["provider/vision-backup", "provider/vision-backup"];
  draft.visionRetryCount = "2";

  const profile = virtualModelProfileFromDraft(draft, [], undefined);

  assert.equal(metadataString(profile.metadata, "fusionVision", "modelSelector"), "provider/vision-primary");
  assert.deepEqual(metadataStringArray(profile.metadata, "fusionVision", "fallbackModels"), ["provider/vision-backup"]);
  assert.equal(metadataNumber(profile.metadata, "fusionVision", "retryCount"), 2);

  const editDraft = createVirtualModelDraftFromProfile(profile, config);
  assert.equal(editDraft.visionModel, "provider/vision-primary");
  assert.deepEqual(editDraft.visionFallbackModels, ["provider/vision-backup"]);
  assert.equal(editDraft.visionRetryCount, "2");
});

test("image and video generation are generic Fusion tools with independent model bindings", () => {
  const config = appConfigFixture();
  const draft = createVirtualModelDraft(config);
  draft.exactAliasesText = "fusion-media";
  draft.fixedModel = "provider/base-model";
  draft.imageGenerationModel = "Media Provider/grok-imagine-image-quality";
  draft.imageGenerationFallbackModels = ["Media Provider/grok-imagine-image-backup", "Media Provider/grok-imagine-image-backup"];
  draft.imageGenerationRetryCount = "2";
  draft.videoGenerationModel = "Media Provider/grok-imagine-video";
  draft.videoGenerationFallbackModels = ["Media Provider/grok-imagine-video-backup"];
  draft.videoGenerationRetryCount = "1";
  draft.toolsText = `${BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME}, ${BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME}`;

  assert.deepEqual(fusionToolOptions.slice(-2).map((option) => option.value), [BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME, BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME]);
  assert.equal(isBuiltInFusionToolName(BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME), true);
  assert.equal(isBuiltInFusionToolName(BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME), true);
  assert.equal(validateVirtualModelDraft(draft), "");

  const profile = virtualModelProfileFromDraft(draft, [], undefined);
  assert.deepEqual(profile.tools.map((tool) => tool.name), [
    "image_generate_fusion_media",
    "image_edit_fusion_media",
    "video_generate_fusion_media",
    "media_job_get_fusion_media",
    "media_job_cancel_fusion_media"
  ]);
  assert.equal(profile.execution.matchMultimodal, false);
  assert.equal(profile.execution.matchWebSearch, false);
  assert.equal(profile.metadata?.fusionTool, undefined);
  assert.equal(metadataString(profile.metadata, "fusionMedia", "imageModelSelector"), "Media Provider/grok-imagine-image-quality");
  assert.deepEqual(metadataStringArray(profile.metadata, "fusionMedia", "imageFallbackModelSelectors"), ["Media Provider/grok-imagine-image-backup"]);
  assert.equal(metadataNumber(profile.metadata, "fusionMedia", "imageRetryCount"), 2);
  assert.equal(metadataString(profile.metadata, "fusionMedia", "videoModelSelector"), "Media Provider/grok-imagine-video");
  assert.deepEqual(metadataStringArray(profile.metadata, "fusionMedia", "videoFallbackModelSelectors"), ["Media Provider/grok-imagine-video-backup"]);
  assert.equal(metadataNumber(profile.metadata, "fusionMedia", "videoRetryCount"), 1);
  const editDraft = createVirtualModelDraftFromProfile(profile, config);
  assert.equal(editDraft.toolsText, `${BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME}, ${BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME}`);
  assert.equal(editDraft.imageGenerationModel, "Media Provider/grok-imagine-image-quality");
  assert.deepEqual(editDraft.imageGenerationFallbackModels, ["Media Provider/grok-imagine-image-backup"]);
  assert.equal(editDraft.imageGenerationRetryCount, "2");
  assert.equal(editDraft.videoGenerationModel, "Media Provider/grok-imagine-video");
  assert.deepEqual(editDraft.videoGenerationFallbackModels, ["Media Provider/grok-imagine-video-backup"]);
  assert.equal(editDraft.videoGenerationRetryCount, "1");
  assert.equal(virtualModelProfilesUseMediaTools([profile]), true);
  assert.equal(virtualModelToolSummary(profile), "Image generation (Media Provider/grok-imagine-image-quality), Video generation (Media Provider/grok-imagine-video)");
  assert.deepEqual(selectedFusionToolNamesFromProfile(editDraft.tools, profile), [BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME, BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME]);
});

test("an imported Grok Agent supplies default API media models", () => {
  const config = appConfigFixture();
  config.Providers = [{
    apiKey: "ccr-local-agent-login",
    baseUrl: "https://cli-chat-proxy.grok.com/v1",
    models: ["grok-4.5"],
    name: "Imported Grok"
  }];
  const draft = createVirtualModelDraft(config);
  assert.equal(draft.imageGenerationModel, "Imported Grok/grok-imagine-image-quality");
  assert.equal(draft.videoGenerationModel, "Imported Grok/grok-imagine-video");
});

function metadataString(metadata: Record<string, unknown> | undefined, key: string, field: string): string | undefined {
  const value = metadata?.[key];
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const fieldValue = (value as Record<string, unknown>)[field];
  return typeof fieldValue === "string" ? fieldValue : undefined;
}

function metadataStringArray(metadata: Record<string, unknown> | undefined, key: string, field: string): string[] | undefined {
  const value = metadata?.[key];
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const fieldValue = (value as Record<string, unknown>)[field];
  return Array.isArray(fieldValue) ? fieldValue.filter((item): item is string => typeof item === "string") : undefined;
}

function metadataNumber(metadata: Record<string, unknown> | undefined, key: string, field: string): number | undefined {
  const value = metadata?.[key];
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const fieldValue = (value as Record<string, unknown>)[field];
  return typeof fieldValue === "number" ? fieldValue : undefined;
}

test("editing a mounted tool leaves imported model settings and secondary aliases intact", () => {
  const config = appConfigFixture();
  const draft = createVirtualModelDraft(config);
  draft.fixedModel = "p/base";
  draft.visionModel = "p/vision";
  const original = virtualModelProfileFromDraft(draft, [], undefined);
  original.key = "legacy";
  original.displayName = "Custom name";
  original.match.exactAliases = ["main", "Fusion-2"];
  original.instructions = { append: "custom instructions" };
  original.execution.clientToolsPolicy = "deny";
  original.execution.streamMode = "buffered";
  original.tools[0].visibility = "client";
  original.metadata!.extra = "keep";
  Object.assign(original.metadata!.fusionVision as object, { timeoutMs: 1200 });
  config.virtualModelProfiles = [original];
  assert.equal(createVirtualModelDraft(config).key, "fusion-3");
  const edited = withMountedTool(createVirtualModelDraftFromProfile(original, config), "web_search", false);
  const saved = virtualModelProfileFromDraft(edited, [original], 0);
  assert.equal(saved.displayName, original.displayName);
  assert.deepEqual(saved.match, original.match);
  assert.deepEqual(saved.instructions, original.instructions);
  assert.deepEqual(saved.execution, { ...original.execution, matchWebSearch: true });
  assert.equal(saved.metadata!.extra, "keep");
  assert.equal((saved.metadata!.fusionVision as { timeoutMs: number }).timeoutMs, 1200);
  assert.deepEqual(saved.tools[0], original.tools[0]);
  assert.equal(saved.tools.length, 2);

  const fork = virtualModelProfileFromDraft(edited, [original], 0, true);
  assert.notEqual(fork.id, original.id);
  assert.deepEqual(fork.match.exactAliases, ["fusion-3"]);
  assert.deepEqual(fork.instructions, original.instructions);
  assert.deepEqual(fork.execution, saved.execution);
  assert.equal(fork.tools[0].visibility, "client");
  assert.notEqual(fork.tools[0].name, original.tools[0].name);
  assert.deepEqual(original.match.exactAliases, ["main", "Fusion-2"]);
  assert.equal(original.tools.length, 1);
});

test("detaching a tool restores model selectors in hidden rules, fallback chains and explicit available models", () => {
  const config = appConfigFixture();
  const base = "p/family/base";
  config.Providers = [{ name: "p", models: ["family/base"] }];
  const draft = createVirtualModelDraft(config);
  draft.fixedModel = base;
  draft.exactAliasesText = "search, second-name";
  const vm = virtualModelProfileFromDraft(withMountedTool(draft, "web_search", true), [], undefined);
  const alias = "Fusion/search";
  config.virtualModelProfiles = [vm];
  config.profile.profiles = [{
    id: "test", agent: "claude-code", name: "Test", enabled: true, model: base, availableModels: [base, alias],
    routing: { enabled: false, enhancedRoute: false, rules: [{
      enabled: false, name: "Later", id: "later", type: "model-prefix", pattern: alias, target: alias,
      rewrite: { key: "request.body.model", value: "Fusion/second-name" },
      rewrites: [{ key: "request.body.model", value: alias }, { key: "request.body.instructions", value: alias }],
      fallback: { mode: "model-chain", models: [alias], retryCount: 1 }
    }] }
  }];
  config.Router.fallback = { mode: "model-chain", models: [base], retryCount: 1 };
  setToolRouteModel(config, base, alias, ["gateway:default:fallback:0"]);
  assert.deepEqual(config.Router.fallback.models, [alias]);
  const layout = computePipelineSankeyLayout(buildRouteSources(config, key => key), undefined, false, undefined, config.Providers, "", undefined, [vm]);
  assert.equal(layout.providerNodes.length, 1);
  assert.deepEqual(layout.modelNodes.map(node => node.target.key), [base, alias]);
  assert.equal(layout.modelNodes[1].target.model, "family/base");
  const refs = toolRouteBindings(config, base, 0);
  assert.equal(refs.filter(row => row.route.inactive).length, 2);
  detachModelTools(config, 0, ["gateway:default:fallback:0"]);
  assert.deepEqual(config.Router.fallback.models, [base]);
  assert.equal(config.virtualModelProfiles?.length, 1);
  const sources = buildRouteSources(config, key => key);
  const compact = computePipelineSankeyLayout(sources, undefined, false, undefined, config.Providers, "", undefined, [vm]);
  assert.equal(compact.savedModelCount, 1);
  assert.deepEqual(compact.modelNodes.map(node => node.target.key), [base]);
  assert.equal(config.profile.profiles[0].routing!.rules[0].fallback!.models[0], alias);
  detachModelTools(config, 0);
  assert.deepEqual(config.virtualModelProfiles, []);
  assert.deepEqual(config.Router.fallback.models, [base]);
  const agent = config.profile.profiles[0];
  assert.deepEqual(agent.availableModels, [base]);
  const rule = agent.routing!.rules[0];
  assert.equal(rule.pattern, alias);
  assert.equal(rule.target, base);
  assert.equal(rule.rewrite!.value, base);
  assert.deepEqual(rule.rewrites!.map(change => change.value), [base, alias]);
  assert.deepEqual(rule.fallback!.models, [base]);
});
