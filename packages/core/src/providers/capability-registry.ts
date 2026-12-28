import type {
  GatewayProviderConfig,
  GatewayProviderProtocol,
  ProviderModelMetadata
} from "@miwu/core/contracts/app";

export type ProviderModelCapabilityProfile = {
  id: string;
  metadata: ProviderModelMetadata;
  note: string;
  recommendedProtocol?: GatewayProviderProtocol;
};

type RegistryRule = {
  hostPattern: RegExp;
  id: string;
  metadata: ProviderModelMetadata;
  modelPattern: RegExp;
  note: string;
  recommendedProtocol?: GatewayProviderProtocol;
};

/**
 * Curated (provider host / preset, open-source model) capability registry.
 * Captures real-world deployment quirks across official & third-party hosts so
 * users don't have to rediscover context limits, defer_loading incompatibilities,
 * or thinking parameter requirements manually.
 */
const capabilityRegistryRules: RegistryRule[] = [
  {
    id: "deepseek-official-r1",
    hostPattern: /(^|\.)deepseek\.com$/i,
    modelPattern: /deepseek-reasoner|deepseek-r1/i,
    recommendedProtocol: "anthropic_messages",
    note: "DeepSeek official reasoner: 128K context, no image input, no defer_loading.",
    metadata: {
      capabilities: { imageInput: false, webSearch: false },
      contextWindow: 128000,
      contextWindowPinned: true,
      maxContextWindow: 128000,
      maxOutputTokens: 32768,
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
    id: "siliconflow-deepseek-r1",
    hostPattern: /siliconflow\.(cn|com)$/i,
    modelPattern: /deepseek.*r1|deepseek.*v3/i,
    recommendedProtocol: "openai_chat_completions",
    note: "SiliconFlow hosted DeepSeek: Chat Completions, 64K-128K context, disable defer_loading.",
    metadata: {
      capabilities: { imageInput: false, webSearch: false },
      contextWindow: 65536,
      contextWindowPinned: true,
      maxContextWindow: 65536,
      maxOutputTokens: 16384,
      supportsDeferredTools: false
    }
  },
  {
    id: "bailian-qwen-coder",
    hostPattern: /dashscope\.aliyuncs\.com|bailian/i,
    modelPattern: /qwen.*coder|qwen3/i,
    recommendedProtocol: "openai_chat_completions",
    note: "Alibaba Bailian Qwen: 128K context, forward thinking parameters, disable defer_loading.",
    metadata: {
      capabilities: { imageInput: false },
      contextWindow: 131072,
      contextWindowPinned: true,
      forwardThinkingParameters: true,
      maxContextWindow: 131072,
      maxOutputTokens: 16384,
      supportsDeferredTools: false
    }
  },
  {
    id: "zhipu-glm-coding",
    hostPattern: /bigmodel\.cn|z\.ai/i,
    modelPattern: /glm-4|glm-5/i,
    recommendedProtocol: "anthropic_messages",
    note: "Zhipu / Z.AI GLM Coding: 128K context, Anthropic compatible, disable defer_loading.",
    metadata: {
      contextWindow: 128000,
      contextWindowPinned: true,
      maxContextWindow: 128000,
      maxOutputTokens: 16384,
      supportsDeferredTools: false
    }
  },
  {
    id: "moonshot-kimi",
    hostPattern: /moonshot\.(cn|ai)|kimi\.com/i,
    modelPattern: /kimi-k2|kimi-for-coding|moonshot/i,
    recommendedProtocol: "anthropic_messages",
    note: "Moonshot / Kimi K2: 256K context, disable defer_loading.",
    metadata: {
      contextWindow: 262144,
      contextWindowPinned: true,
      maxContextWindow: 262144,
      maxOutputTokens: 32768,
      supportsDeferredTools: false
    }
  },
  {
    id: "minimax-m",
    hostPattern: /minimax\.(io|chat|com)/i,
    modelPattern: /minimax-m/i,
    recommendedProtocol: "anthropic_messages",
    note: "MiniMax M-series: 200K context, Anthropic Messages supported, disable defer_loading.",
    metadata: {
      contextWindow: 204800,
      contextWindowPinned: true,
      maxContextWindow: 204800,
      supportsDeferredTools: false
    }
  },
  {
    id: "local-vllm-ollama-opensource",
    hostPattern: /^(localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i,
    modelPattern: /qwen|deepseek|llama|glm|mistral|gemma|phi/i,
    recommendedProtocol: "openai_chat_completions",
    note: "Local open-source server (Ollama/LM Studio/vLLM): disable defer_loading for strict OpenAI compatibility.",
    metadata: {
      supportsDeferredTools: false
    }
  },
  {
    id: "ark-volces-thinking",
    hostPattern: /volces\.com|volcengine/i,
    modelPattern: /deepseek|doubao|seed/i,
    recommendedProtocol: "openai_chat_completions",
    note: "Volcengine Ark: requires forwarding vendor thinking parameter, disable defer_loading.",
    metadata: {
      forwardThinkingParameters: true,
      supportsDeferredTools: false
    }
  },
  {
    id: "openrouter-opensource",
    hostPattern: /openrouter\.ai$/i,
    modelPattern: /^(deepseek|qwen|meta-llama|z-ai|moonshotai|minimax)\//i,
    recommendedProtocol: "openai_chat_completions",
    note: "OpenRouter open-source routing: Chat Completions, disable defer_loading.",
    metadata: {
      supportsDeferredTools: false
    }
  }
];

function extractHost(baseUrl: string): string {
  try {
    return new URL(baseUrl.includes("://") ? baseUrl : `https://${baseUrl}`).hostname.toLowerCase();
  } catch {
    return baseUrl.trim().toLowerCase();
  }
}

export function lookupProviderModelCapabilityProfile(
  baseUrl: string,
  model: string
): ProviderModelCapabilityProfile | undefined {
  const host = extractHost(baseUrl);
  const trimmedModel = model.trim();
  if (!host || !trimmedModel) return undefined;

  for (const rule of capabilityRegistryRules) {
    if (rule.hostPattern.test(host) && rule.modelPattern.test(trimmedModel)) {
      return {
        id: rule.id,
        metadata: JSON.parse(JSON.stringify(rule.metadata)) as ProviderModelMetadata,
        note: rule.note,
        recommendedProtocol: rule.recommendedProtocol
      };
    }
  }
  return undefined;
}

export function applyRegistryDefaultsToProvider(provider: GatewayProviderConfig): GatewayProviderConfig {
  const baseUrl = provider.api_base_url || provider.baseUrl || provider.baseurl || "";
  if (!baseUrl || provider.models.length === 0) {
    return provider;
  }
  let changed = false;
  const nextMetadata: Record<string, ProviderModelMetadata> = { ...(provider.modelMetadata ?? {}) };

  for (const model of provider.models) {
    const profile = lookupProviderModelCapabilityProfile(baseUrl, model);
    if (!profile) continue;
    const existing = nextMetadata[model] ?? {};
    const merged: ProviderModelMetadata = {
      ...profile.metadata,
      ...existing,
      ...(profile.metadata.capabilities || existing.capabilities
        ? { capabilities: { ...(profile.metadata.capabilities ?? {}), ...(existing.capabilities ?? {}) } }
        : {})
    };
    nextMetadata[model] = merged;
    changed = true;
  }

  return changed ? { ...provider, modelMetadata: nextMetadata } : provider;
}
