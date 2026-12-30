import { resolveProviderModelSelector } from "@miwu/core/routing/provider-references";
export { resolveProviderModelSelector };
import {
  effectiveProviderModelForwardThinkingParameters,
  effectiveProviderModelSupportsDeferredTools,
  type AppConfig,
  type GatewayProviderCapability,
  type GatewayProviderConfig,
  type GatewayProviderProtocol,
  type ProfileConfig,
  type ProviderModelMetadata,
  type RoutingLogEntry,
  type RouterRule,
  type VirtualModelProfileConfig
} from "@miwu/core/contracts/app";
import type { ProviderPreset } from "@miwu/core/providers/presets/types";
import { normalizeProviderBaseUrl } from "@miwu/core/providers/url";
import { providerProtocolBase } from "@miwu/core/providers/endpoints";
import { getProviderPresets } from "./external";
import {
  decodeProviderRecipeLink,
  encodeProviderRecipeLink,
  parseCurlProviderCommand,
  parseUniversalProviderInput,
  type QuickProviderImportResult
} from "@miwu/core/providers/quick-import";
import {
  applyRegistryDefaultsToProvider,
  lookupProviderModelCapabilityProfile,
  type ProviderModelCapabilityProfile
} from "@miwu/core/providers/capability-registry";
import { isPlainRecord, normalizeProviderModelSelector } from "./common";
import { providerProtocolOptions } from "./options";
import { providerBaseUrl, routerRuleRewritesFromRule, uniqueProviderProtocols } from "./providers";

export {
  applyRegistryDefaultsToProvider,
  decodeProviderRecipeLink,
  encodeProviderRecipeLink,
  lookupProviderModelCapabilityProfile,
  parseCurlProviderCommand,
  parseUniversalProviderInput,
  type ProviderModelCapabilityProfile,
  type QuickProviderImportResult
};

export type QuickProviderParsedInput = QuickProviderImportResult;

export function parseQuickProviderInput(
  rawText: string,
  presets: ProviderPreset[]
): QuickProviderParsedInput | undefined {
  return parseUniversalProviderInput(rawText, presets);
}

export function readProviderDefaultExtraBody(extraBody: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(extraBody)) {
    return undefined;
  }
  const value = extraBody.default;
  return isPlainRecord(value) && Object.keys(value).length > 0 ? value : undefined;
}

export function readProviderModelExtraBody(extraBody: unknown, model: string): Record<string, unknown> | undefined {
  if (!isPlainRecord(extraBody)) {
    return undefined;
  }
  const value = extraBody[model];
  return isPlainRecord(value) && Object.keys(value).length > 0 ? value : undefined;
}

export function writeProviderModelExtraBody(
  extraBody: unknown,
  model: string,
  nextValue: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  const base = isPlainRecord(extraBody) ? { ...extraBody } : {};
  if (nextValue && Object.keys(nextValue).length > 0) {
    base[model] = nextValue;
  } else {
    delete base[model];
  }
  return Object.keys(base).length > 0 ? base : undefined;
}

export function providerModelEffectiveProtocols(
  provider: GatewayProviderConfig,
  model: string
): { isModelScoped: boolean; protocols: GatewayProviderProtocol[] } {
  const allowed = new Set<string>(providerProtocolOptions.map((option) => option.value));
  const capabilities = (provider.capabilities ?? []).filter((cap) => allowed.has(cap.type));
  const scoped = capabilities.filter((cap) => Array.isArray(cap.models) && cap.models.includes(model));
  if (scoped.length > 0) {
    return {
      isModelScoped: true,
      protocols: uniqueProviderProtocols(scoped.map((cap) => cap.type))
    };
  }
  const providerWide = capabilities.filter((cap) => !Array.isArray(cap.models));
  if (providerWide.length > 0) {
    return {
      isModelScoped: false,
      protocols: uniqueProviderProtocols(providerWide.map((cap) => cap.type))
    };
  }
  const fallback = provider.type && allowed.has(provider.type)
    ? [provider.type as GatewayProviderProtocol]
    : ["openai_chat_completions" as GatewayProviderProtocol];
  return {
    isModelScoped: false,
    protocols: fallback
  };
}

export function modelResponsesTransport(provider: GatewayProviderConfig, model: string) {
  return provider.capabilities?.find(cap => cap.type === "openai_responses" && cap.models?.includes(model))
    ?.responsesTransport ?? provider.responsesTransport;
}

export function setProviderModelProtocols(
  provider: GatewayProviderConfig,
  model: string,
  protocols: GatewayProviderProtocol[],
  verified?: GatewayProviderCapability[],
  transport?: GatewayProviderConfig["responsesTransport"]
): GatewayProviderConfig {
  const normalizedProtocols = uniqueProviderProtocols(protocols);
  if (normalizedProtocols.length === 0) {
    return provider;
  }
  const allowed = new Set<string>(providerProtocolOptions.map((option) => option.value));
  const baseUrl = normalizeProviderBaseUrl(providerBaseUrl(provider)) || providerBaseUrl(provider);
  const existing = provider.capabilities ?? [];
  const otherModels = provider.models.filter((item) => item !== model);

  // Preserve non-chat capabilities (media etc.) untouched.
  const nonChatCapabilities = existing.filter((cap) => !allowed.has(cap.type));
  const existingChatCapabilities = existing.filter((cap) => allowed.has(cap.type));
  if (!existingChatCapabilities.length && otherModels.length) {
    // Legacy providers can have a default protocol without a capabilities array.
    const [type] = providerModelEffectiveProtocols(provider, model).protocols;
    existingChatCapabilities.push({ type, baseUrl: providerProtocolBase(getProviderPresets(), { baseUrl }, type), source: "preset" });
  }

  // If any capability is provider-wide (no models array), expand it to otherModels first
  // so locking this single model's protocols does not alter sibling models.
  const updatedChat: GatewayProviderCapability[] = [];
  for (const cap of existingChatCapabilities) {
    const capModels = Array.isArray(cap.models)
      ? cap.models.filter((item) => item !== model)
      : otherModels.filter(item => !existingChatCapabilities.some(other =>
          other.type === cap.type && other.models?.includes(item)));
    if (capModels.length > 0) {
      updatedChat.push({ ...cap, models: capModels });
    }
  }

  for (const protocol of normalizedProtocols) {
    const detected = verified?.find(cap => cap.type === protocol && (!cap.models || cap.models.includes(model)));
    const previous = existingChatCapabilities.find(cap => cap.type === protocol && cap.models?.includes(model))
      ?? existingChatCapabilities.find(cap => cap.type === protocol && !cap.models);
    const base = detected ?? previous ?? {
      baseUrl: providerProtocolBase(getProviderPresets(), { baseUrl }, protocol),
      source: "preset" as const,
      type: protocol
    };
    const selected = protocol === "openai_responses" && transport
      ? { ...base, responsesTransport: transport } : base;
    const existingForProtocol = updatedChat.find(cap => cap.type === protocol &&
      cap.responsesTransport === selected.responsesTransport &&
      cap.baseUrl === selected.baseUrl && cap.endpoint === selected.endpoint && cap.source === selected.source);
    if (existingForProtocol && Array.isArray(existingForProtocol.models)) {
      if (!existingForProtocol.models.includes(model)) {
        existingForProtocol.models = [...existingForProtocol.models, model];
      }
      continue;
    }
    updatedChat.push({ ...selected, models: [model] });
  }

  return {
    ...provider,
    capabilities: [...updatedChat, ...nonChatCapabilities],
    type: otherModels.length && provider.type ? provider.type : normalizedProtocols[0]
  };
}

export function clearProviderModelProtocolOverride(
  provider: GatewayProviderConfig,
  model: string
): GatewayProviderConfig {
  const existing = provider.capabilities ?? [];
  const isChat = (cap: GatewayProviderCapability) => providerProtocolOptions.some(option => option.value === cap.type);
  const hasScoped = existing.some(cap => isChat(cap) && cap.models?.includes(model));
  if (!hasScoped) {
    return provider;
  }
  const baseUrl = normalizeProviderBaseUrl(providerBaseUrl(provider)) || providerBaseUrl(provider);
  const fallbackType = providerProtocolOptions.some((o) => o.value === provider.type)
    ? (provider.type as GatewayProviderProtocol)
    : "openai_chat_completions";
  const capabilities = existing
    .map(cap => isChat(cap) && cap.models ? { ...cap, models: cap.models.filter(item => item !== model) } : cap)
    .filter(cap => !isChat(cap) || !cap.models || cap.models.length > 0);
  if (!capabilities.some(cap => isChat(cap) && !cap.models)) {
    const fallback = { type: fallbackType, baseUrl: providerProtocolBase(getProviderPresets(), { baseUrl }, fallbackType), source: "preset" as const };
    if (capabilities.some(isChat)) {
      // A provider-wide default would also change models that have independent routes.
      return setProviderModelProtocols(provider, model, [fallbackType], [fallback]);
    }
    capabilities.push(fallback);
  }
  return { ...provider, capabilities };
}

export function hasProviderModelCustomizations(provider: GatewayProviderConfig, model: string): boolean {
  const metadata = provider.modelMetadata?.[model];
  const hasMeta = Boolean(metadata && Object.keys(metadata).length > 0);
  const hasExtra = Boolean(readProviderModelExtraBody(provider.extraBody, model));
  const hasDisplayName = Boolean(provider.modelDisplayNames?.[model]?.trim());
  const hasDescription = Boolean(provider.modelDescriptions?.[model]?.trim());
  const { isModelScoped } = providerModelEffectiveProtocols(provider, model);
  return hasMeta || hasExtra || hasDisplayName || hasDescription || isModelScoped;
}

export type OpenSourceModelTemplate = {
  description: string;
  extraBody?: Record<string, unknown>;
  id: string;
  label: string;
  metadata: Partial<ProviderModelMetadata>;
  protocols?: GatewayProviderProtocol[];
};

export const openSourceModelTemplates: OpenSourceModelTemplate[] = [
  {
    id: "strict-openai-compat",
    label: "Strict OpenAI compatible",
    description: "Disable defer_loading and thinking forwarding, lock to OpenAI Chat Completions.",
    metadata: {
      forwardThinkingParameters: false,
      supportsDeferredTools: false
    },
    protocols: ["openai_chat_completions"]
  },
  {
    id: "open-reasoning-thinking",
    label: "Open-source reasoning (thinking)",
    description: "Forward thinking/reasoning parameters, enable Low/Medium/High reasoning levels, disable defer_loading.",
    metadata: {
      forwardThinkingParameters: true,
      supportedReasoningLevels: [
        { description: "Low", effort: "low" },
        { description: "Medium", effort: "medium" },
        { description: "High", effort: "high" }
      ],
      supportsDeferredTools: false,
      supportsReasoningSummaries: true
    }
  },
  {
    id: "coding-128k",
    label: "128K coding model",
    description: "Pin 128K context window, 16K max output, disable image input and defer_loading.",
    metadata: {
      capabilities: { imageInput: false },
      contextWindow: 128000,
      contextWindowPinned: true,
      maxContextWindow: 128000,
      maxOutputTokens: 16384,
      supportsDeferredTools: false
    }
  }
];

export function applyOpenSourceModelTemplate(
  provider: GatewayProviderConfig,
  model: string,
  template: OpenSourceModelTemplate
): GatewayProviderConfig {
  const currentMeta = provider.modelMetadata?.[model] ?? {};
  const nextMeta: ProviderModelMetadata = {
    ...currentMeta,
    ...template.metadata,
    ...(template.metadata.capabilities
      ? { capabilities: { ...(currentMeta.capabilities ?? {}), ...template.metadata.capabilities } }
      : {})
  };
  let nextProvider: GatewayProviderConfig = {
    ...provider,
    modelMetadata: {
      ...(provider.modelMetadata ?? {}),
      [model]: nextMeta
    },
    ...(template.extraBody
      ? {
        extraBody: writeProviderModelExtraBody(provider.extraBody, model, {
          ...(readProviderModelExtraBody(provider.extraBody, model) ?? {}),
          ...template.extraBody
        })
      }
      : {})
  };
  if (template.protocols?.length) {
    nextProvider = setProviderModelProtocols(nextProvider, model, template.protocols);
  }
  return nextProvider;
}

export function copyProviderModelProfile(
  sourceProvider: GatewayProviderConfig,
  sourceModel: string,
  targetProvider: GatewayProviderConfig,
  targetModel: string
): GatewayProviderConfig {
  const sourceMeta = sourceProvider.modelMetadata?.[sourceModel];
  const sourceExtra = readProviderModelExtraBody(sourceProvider.extraBody, sourceModel);
  const nextMetadata = { ...(targetProvider.modelMetadata ?? {}) };
  if (sourceMeta) {
    nextMetadata[targetModel] = JSON.parse(JSON.stringify(sourceMeta)) as ProviderModelMetadata;
  }
  return {
    ...targetProvider,
    ...(Object.keys(nextMetadata).length > 0 ? { modelMetadata: nextMetadata } : {}),
    ...(sourceExtra ? { extraBody: writeProviderModelExtraBody(targetProvider.extraBody, targetModel, { ...sourceExtra }) } : {})
  };
}

export type ModelDiagnosticKind =
  | "defer_loading_unsupported"
  | "responses_unsupported"
  | "thinking_param_rejected"
  | "context_window_exceeded"
  | "image_unsupported";

export type ModelDiagnostic = {
  actionLabel: string;
  createdAt: string;
  detail: string;
  kind: ModelDiagnosticKind;
  model: string;
  provider: string;
  summary: string;
};

export function extractModelDiagnosticsFromLogs(
  logs: RoutingLogEntry[],
  providers: GatewayProviderConfig[]
): Map<string, ModelDiagnostic> {
  const diagnostics = new Map<string, ModelDiagnostic>();
  const providerByName = new Map(providers.map((provider) => [provider.name, provider]));

  const seen = new Set<string>();
  for (const log of logs) {
    if (!log.provider || !log.model) continue;
    const key = [log.provider, log.model].join("/");
    if (seen.has(key)) continue;
    seen.add(key);
    if (log.ok || !log.error) continue;
    const provider = providerByName.get(log.provider);
    if (!provider) {
      continue;
    }
    const errorLower = log.error.toLowerCase();

    if (
      (errorLower.includes("defer_loading") || errorLower.includes("deferred")) &&
      effectiveProviderModelSupportsDeferredTools(provider, log.model)
    ) {
      diagnostics.set(key, {
        actionLabel: "Disable deferred tool loading",
        createdAt: log.createdAt,
        detail: log.error,
        kind: "defer_loading_unsupported",
        model: log.model,
        provider: log.provider,
        summary: "Upstream rejected defer_loading tool field"
      });
      continue;
    }

    if (
      (/\/responses\b|responses api/.test(errorLower)) &&
      /unsupported|not supported|unknown endpoint|cannot post|no route|unknown path/.test(errorLower) &&
      !/model[_ ]not[_ ]found/.test(errorLower) &&
      providerModelEffectiveProtocols(provider, log.model).protocols.includes("openai_responses")
    ) {
      diagnostics.set(key, {
        actionLabel: "Switch to OpenAI Chat",
        createdAt: log.createdAt,
        detail: log.error,
        kind: "responses_unsupported",
        model: log.model,
        provider: log.provider,
        summary: "Upstream does not support OpenAI Responses endpoint"
      });
      continue;
    }

    if (
      (errorLower.includes("thinking") || errorLower.includes("reasoning_split")) &&
      (errorLower.includes("unknown") || errorLower.includes("unrecognized") || errorLower.includes("not permitted") || errorLower.includes("unsupported")) &&
      effectiveProviderModelForwardThinkingParameters(provider, log.model)
    ) {
      diagnostics.set(key, {
        actionLabel: "Disable thinking parameter forwarding",
        createdAt: log.createdAt,
        detail: log.error,
        kind: "thinking_param_rejected",
        model: log.model,
        provider: log.provider,
        summary: "Upstream rejected vendor thinking parameters"
      });
      continue;
    }

    if (
      errorLower.includes("context_length_exceeded") ||
      errorLower.includes("maximum context length") ||
      errorLower.includes("prompt is too long")
    ) {
      diagnostics.set(key, {
        actionLabel: "Set 64K context window",
        createdAt: log.createdAt,
        detail: log.error,
        kind: "context_window_exceeded",
        model: log.model,
        provider: log.provider,
        summary: "Request exceeded upstream context window"
      });
      continue;
    }

    if (
      (errorLower.includes("image") || errorLower.includes("vision") || errorLower.includes("multimodal")) &&
      (errorLower.includes("not support") || errorLower.includes("unsupported") || errorLower.includes("cannot process")) &&
      provider.modelMetadata?.[log.model]?.capabilities?.imageInput !== false
    ) {
      diagnostics.set(key, {
        actionLabel: "Mark image input unsupported",
        createdAt: log.createdAt,
        detail: log.error,
        kind: "image_unsupported",
        model: log.model,
        provider: log.provider,
        summary: "Upstream model does not accept image input"
      });
    }
  }

  return diagnostics;
}

export function applyModelDiagnosticFix(
  provider: GatewayProviderConfig,
  diagnostic: ModelDiagnostic
): GatewayProviderConfig {
  const model = diagnostic.model;
  const currentMeta = provider.modelMetadata?.[model] ?? {};
  switch (diagnostic.kind) {
    case "defer_loading_unsupported":
      return {
        ...provider,
        modelMetadata: {
          ...(provider.modelMetadata ?? {}),
          [model]: { ...currentMeta, supportsDeferredTools: false }
        }
      };
    case "responses_unsupported":
      return setProviderModelProtocols(provider, model, ["openai_chat_completions"]);
    case "thinking_param_rejected":
      return {
        ...provider,
        modelMetadata: {
          ...(provider.modelMetadata ?? {}),
          [model]: { ...currentMeta, forwardThinkingParameters: false }
        }
      };
    case "context_window_exceeded":
      return {
        ...provider,
        modelMetadata: {
          ...(provider.modelMetadata ?? {}),
          [model]: {
            ...currentMeta,
            contextWindow: 65536,
            contextWindowPinned: true,
            maxContextWindow: 65536
          }
        }
      };
    case "image_unsupported":
      return {
        ...provider,
        modelMetadata: {
          ...(provider.modelMetadata ?? {}),
          [model]: {
            ...currentMeta,
            capabilities: { ...(currentMeta.capabilities ?? {}), imageInput: false }
          }
        }
      };
  }
}

export function shortProtocolBadgeLabel(protocol: GatewayProviderProtocol): string {
  switch (protocol) {
    case "openai_chat_completions":
      return "Chat";
    case "openai_responses":
      return "Resp";
    case "anthropic_messages":
      return "Anth";
    case "gemini_generate_content":
      return "Gem";
    case "gemini_interactions":
      return "Gem-I";
  }
}

export function formatContextWindowShort(tokens: number | undefined): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) {
    return "";
  }
  if (tokens >= 1_000_000) {
    const m = tokens % 1_048_576 === 0 ? tokens / 1_048_576 : tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    const k = tokens % 1_024 === 0 ? tokens / 1_024 : Math.round(tokens / 1_000);
    return `${k}K`;
  }
  return String(tokens);
}

export type AgentBindingRole =
  | "primary"
  | "opus"
  | "sonnet"
  | "haiku"
  | "fast"
  | "fable"
  | "image"
  | "rule"
  | "allowlist"
  | "fallback"
  | "fusion";

export type AgentModelBinding = {
  agent: ProfileConfig["agent"];
  model: string;
  profileIndex: number;
  profileName: string;
  providerIndex: number;
  providerName: string;
  rawSelector: string;
  role: AgentBindingRole;
  viaFusion?: string;
};

export type ProviderAgentUsageSummary = {
  agent: ProfileConfig["agent"];
  models: string[];
  profileIndex: number;
  profileName: string;
  roles: AgentBindingRole[];
};

export type PipelineBindingGraph = {
  agentsByModelKey: Map<string, AgentModelBinding[]>;
  agentsByProviderIndex: Map<number, ProviderAgentUsageSummary[]>;
  bindingsByProfileIndex: Map<number, AgentModelBinding[]>;
  globalFallbackBindings: Array<{ model: string; providerIndex: number; providerName: string; rawSelector: string }>;
};

function resolveVirtualModelBaseSelectors(
  rawSelector: string,
  virtualModels: VirtualModelProfileConfig[]
): Array<{ fusionName: string; targetSelector: string }> {
  const normalized = normalizeProviderModelSelector(rawSelector);
  if (!normalized) return [];
  const lower = normalized.toLowerCase();
  const stripped = lower.startsWith("fusion/") ? normalized.slice("fusion/".length).trim() : normalized;
  const strippedLower = stripped.toLowerCase();

  const matches: Array<{ fusionName: string; targetSelector: string }> = [];
  for (const vm of virtualModels) {
    if (vm.enabled === false) continue;
    const aliases = [
      vm.key,
      vm.displayName,
      ...(vm.match?.exactAliases ?? [])
    ].filter((value): value is string => Boolean(value?.trim()));
    const hit = aliases.some((alias) => alias.trim().toLowerCase() === strippedLower || alias.trim().toLowerCase() === lower);
    if (!hit) continue;
    const fusionName = vm.displayName || vm.key;
    const fixed = vm.baseModel?.fixedModel?.trim();
    if (fixed) {
      matches.push({ fusionName, targetSelector: fixed });
    }
    const meta = isPlainRecord(vm.metadata) ? vm.metadata : undefined;
    const media = meta && isPlainRecord(meta.fusionMedia) ? meta.fusionMedia : undefined;
    const vision = meta && isPlainRecord(meta.fusionVision) ? meta.fusionVision : undefined;
    for (const candidate of [media?.imageModelSelector, media?.videoModelSelector, vision?.modelSelector]) {
      if (typeof candidate === "string" && candidate.trim()) {
        matches.push({ fusionName, targetSelector: candidate.trim() });
      }
    }
  }
  return matches;
}

function selectorsFromRules(rules: RouterRule[] | undefined): string[] {
  if (!rules?.length) return [];
  const selectors: string[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    for (const rewrite of routerRuleRewritesFromRule(rule)) {
      if (rewrite.key === "request.body.model" && rewrite.value?.trim()) {
        selectors.push(rewrite.value.trim());
      }
    }
    if (rule.fallback?.mode === "model-chain") {
      for (const fallbackModel of rule.fallback.models ?? []) {
        if (fallbackModel.trim()) selectors.push(fallbackModel.trim());
      }
    }
  }
  return selectors;
}

export function agentBindingRoleLabel(role: AgentBindingRole): string {
  switch (role) {
    case "primary":
      return "Primary";
    case "opus":
      return "Opus";
    case "sonnet":
      return "Sonnet";
    case "haiku":
      return "Haiku";
    case "fast":
      return "Fast";
    case "fable":
      return "Fable";
    case "image":
      return "Image";
    case "rule":
      return "Rule";
    case "allowlist":
      return "Allowed";
    case "fallback":
      return "Fallback";
    case "fusion":
      return "Fusion";
  }
}

export function buildPipelineBindingGraph(config: AppConfig): PipelineBindingGraph {
  const providers = config.Providers;
  const profiles = config.profile.profiles;
  const virtualModels = config.virtualModelProfiles ?? [];
  const bindingsByProfileIndex = new Map<number, AgentModelBinding[]>();
  const agentsByProviderIndex = new Map<number, ProviderAgentUsageSummary[]>();
  const agentsByModelKey = new Map<string, AgentModelBinding[]>();

  profiles.forEach((profile, profileIndex) => {
    const profileName = profile.name?.trim() || profile.agent;
    const rawItems: Array<{ role: AgentBindingRole; selector: string }> = [];
    const pushRaw = (role: AgentBindingRole, selector: string | undefined) => {
      const trimmed = selector?.trim();
      if (trimmed) rawItems.push({ role, selector: trimmed });
    };

    pushRaw("primary", profile.model);
    pushRaw("opus", profile.opusModel);
    pushRaw("sonnet", profile.sonnetModel);
    pushRaw("haiku", profile.haikuModel);
    pushRaw("fast", profile.smallFastModel);
    pushRaw("fable", profile.fableModel);
    pushRaw("image", profile.codexNativeImageModel);

    if (profile.routing?.enabled !== false) {
      for (const selector of selectorsFromRules(profile.routing?.rules)) {
        pushRaw("rule", selector);
      }
    }
    for (const allowed of profile.availableModels ?? []) {
      pushRaw("allowlist", allowed);
    }

    const seen = new Set<string>();
    const resolvedBindings: AgentModelBinding[] = [];

    const addResolved = (
      resolved: { model: string; providerIndex: number; providerName: string },
      role: AgentBindingRole,
      rawSelector: string,
      viaFusion?: string
    ) => {
      const dedupeKey = `${resolved.providerIndex}::${resolved.model}::${role}::${viaFusion ?? ""}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      const binding: AgentModelBinding = {
        agent: profile.agent,
        model: resolved.model,
        profileIndex,
        profileName,
        providerIndex: resolved.providerIndex,
        providerName: resolved.providerName,
        rawSelector,
        role,
        ...(viaFusion ? { viaFusion } : {})
      };
      resolvedBindings.push(binding);

      const modelKey = `${resolved.providerName}/${resolved.model}`;
      const modelList = agentsByModelKey.get(modelKey) ?? [];
      modelList.push(binding);
      agentsByModelKey.set(modelKey, modelList);

      const providerList = agentsByProviderIndex.get(resolved.providerIndex) ?? [];
      let summary = providerList.find((item) => item.profileIndex === profileIndex);
      if (!summary) {
        summary = {
          agent: profile.agent,
          models: [],
          profileIndex,
          profileName,
          roles: []
        };
        providerList.push(summary);
        agentsByProviderIndex.set(resolved.providerIndex, providerList);
      }
      if (!summary.models.includes(resolved.model)) {
        summary.models.push(resolved.model);
      }
      if (!summary.roles.includes(role)) {
        summary.roles.push(role);
      }
    };

    for (const item of rawItems) {
      const direct = resolveProviderModelSelector(item.selector, providers);
      if (direct) {
        addResolved(direct, item.role, item.selector);
        continue;
      }
      const fusionTargets = resolveVirtualModelBaseSelectors(item.selector, virtualModels);
      for (const target of fusionTargets) {
        const resolvedBase = resolveProviderModelSelector(target.targetSelector, providers);
        if (resolvedBase) {
          addResolved(resolvedBase, item.role === "primary" ? "primary" : "fusion", item.selector, target.fusionName);
        }
      }
    }

    bindingsByProfileIndex.set(profileIndex, resolvedBindings);
  });

  const globalFallbackBindings: PipelineBindingGraph["globalFallbackBindings"] = [];
  if (config.Router.fallback?.mode === "model-chain") {
    for (const selector of config.Router.fallback.models ?? []) {
      const resolved = resolveProviderModelSelector(selector, providers);
      if (resolved) {
        globalFallbackBindings.push({ ...resolved, rawSelector: selector });
      }
    }
  }

  return {
    agentsByModelKey,
    agentsByProviderIndex,
    bindingsByProfileIndex,
    globalFallbackBindings
  };
}

export function buildDisconnectProfilePatch(
  profile: ProfileConfig,
  providers: GatewayProviderConfig[],
  options: { model?: string; providerIndex?: number } = {}
): Partial<ProfileConfig> | undefined {
  const matchesTarget = (selector: string | undefined): boolean => {
    const trimmed = selector?.trim();
    if (!trimmed) return false;
    if (options.providerIndex === undefined) return true;
    const resolved = resolveProviderModelSelector(trimmed, providers);
    if (!resolved || resolved.providerIndex !== options.providerIndex) return false;
    if (options.model !== undefined && resolved.model !== options.model) return false;
    return true;
  };

  const patch: Partial<ProfileConfig> = {};
  let changed = false;

  // When disconnecting an Agent broadly (no specific provider/model), clear primary model first;
  // if primary model is already empty, clear remaining direct bindings so drag-to-disconnect always succeeds.
  if (options.providerIndex === undefined && profile.model?.trim()) {
    patch.model = "";
    return patch;
  }

  const slotKeys = [
    "model",
    "opusModel",
    "sonnetModel",
    "haikuModel",
    "smallFastModel",
    "fableModel",
    "codexNativeImageModel"
  ] as const;

  for (const key of slotKeys) {
    if (matchesTarget(profile[key])) {
      patch[key] = "";
      changed = true;
    }
  }

  if (Array.isArray(profile.availableModels) && profile.availableModels.length > 0) {
    const remaining = profile.availableModels.filter((selector) => !matchesTarget(selector));
    if (remaining.length !== profile.availableModels.length) {
      patch.availableModels = remaining;
      changed = true;
    }
  }

  return changed ? patch : undefined;
}
