import type { AppConfig, ProviderModelPricing } from "@miwu/core/contracts/app";
import { modelRegistryForConfig } from "@miwu/core/routing/model-registry";

type ModelPricingSource = "litellm" | "models.dev" | "openrouter";
type UsagePricingSource = ModelPricingSource | "custom";
const billingDimensions = ["input", "output", "cacheRead", "cacheWrite"] as const;
type BillingTier = { upToTokens?: number; perMillionUsd: number };
type BillingTiers = Partial<Record<typeof billingDimensions[number], BillingTier[]>>;
type UsagePricing = ProviderModelPricing & { tiers?: BillingTiers };

export type UsageCostInput = {
  cacheReadTokens?: number;
  cacheWrite1hTokens?: number;
  cacheWrite5mTokens?: number;
  cacheWriteTokens?: number;
  inputTokens?: number;
  model?: string;
  outputTokens?: number;
  pricing?: UsagePricing;
  provider?: string;
};

export type UsageCostEstimate = {
  amountUsd: number;
  model: string;
  source: UsagePricingSource;
};

type ModelPrice = {
  cacheReadUsdPerToken?: number;
  cacheWrite1hUsdPerToken?: number;
  cacheWrite5mUsdPerToken?: number;
  cacheWriteUsdPerToken?: number;
  inputUsdPerToken: number;
  model: string;
  outputUsdPerToken: number;
  provider?: string;
  source: UsagePricingSource;
};

type PriceCatalog = {
  index: PriceIndex;
  loadedAt: number;
};

type PriceIndex = Map<ModelPricingSource, Map<string, ModelPrice>>;

const catalogTtlMs = 24 * 60 * 60 * 1000;
const fetchTimeoutMs = 5000;
const liteLlmPricesUrl = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const modelsDevPricesUrl = "https://models.dev/api.json";
const openRouterModelsUrl = "https://openrouter.ai/api/v1/models";

let catalog: PriceCatalog | undefined;
let catalogPromise: Promise<PriceCatalog> | undefined;

export async function estimateUsageCostUsd(input: UsageCostInput): Promise<UsageCostEstimate | undefined> {
  if (!hasBillableUsage(input)) {
    return undefined;
  }
  const model = input.model?.trim();
  if (!model || model === "unknown") {
    return undefined;
  }

  const customEstimate = estimateUsageCostFromCustomPricing(input, model);
  if (customEstimate) {
    return customEstimate;
  }

  const prices = await getPriceCatalog();
  return estimateUsageCostFromIndex(input, prices.index, model);
}

/**
 * Loads the remote catalog without holding a caller's database transaction.
 * Callers that own a write transaction can then use the cache-only estimator.
 */
export async function preloadUsagePriceCatalog(options: { forceRefresh?: boolean } = {}): Promise<void> {
  if (options.forceRefresh) {
    catalog = undefined;
    catalogPromise = undefined;
  }
  await getPriceCatalog();
}

export function usagePriceCatalogNeedsRefresh(): boolean {
  return !catalog || Date.now() - catalog.loadedAt >= catalogTtlMs;
}

/** Never performs I/O. Returns undefined when no fresh catalog is loaded. */
export function estimateUsageCostUsdFromLoadedCatalog(
  input: UsageCostInput
): UsageCostEstimate | undefined {
  if (!hasBillableUsage(input)) {
    return undefined;
  }
  const model = input.model?.trim();
  if (!model || model === "unknown") {
    return undefined;
  }
  const customEstimate = estimateUsageCostFromCustomPricing(input, model);
  if (customEstimate) {
    return customEstimate;
  }
  if (usagePriceCatalogNeedsRefresh() || !catalog) {
    return undefined;
  }
  return estimateUsageCostFromIndex(input, catalog.index, model);
}

export function normalizeBillingTiers(value: unknown): BillingTiers | undefined {
  if (!isRecord(value)) return undefined;
  const result: BillingTiers = {};
  for (const key of billingDimensions) {
    const rows = value[key];
    if (!Array.isArray(rows)) continue;
    const tiers: BillingTier[] = [];
    for (const row of rows) {
      if (!isRecord(row)) continue;
      const rate = readNumber(row.perMillionUsd);
      const limit = readNumber(row.upToTokens);
      if (rate === undefined || (row.upToTokens !== undefined && (!limit || limit < 1))) continue;
      tiers.push({ perMillionUsd: rate, upToTokens: limit === undefined ? undefined : Math.trunc(limit) });
    }
    if (tiers.length) result[key] = tiers.sort((a, b) => (a.upToTokens ?? Infinity) - (b.upToTokens ?? Infinity));
  }
  return Object.keys(result).length ? result : undefined;
}

export function providerModelPricingForUsage(
  config: Pick<AppConfig, "Providers"> | undefined,
  providerName: string | undefined,
  modelName: string | undefined,
  protocol?: string,
  globalBilling?: unknown
): UsagePricing | undefined {
  const normalizedProvider = providerName?.trim().toLowerCase();
  let normalizedModel = modelName?.trim().toLowerCase();
  if (!config || !normalizedProvider || !normalizedModel) {
    return undefined;
  }
  const provider = modelRegistryForConfig(config).findProvider(normalizedProvider);
  if (!provider) {
    return undefined;
  }
  normalizedModel = unwrapRoutedModelName(normalizedModel);
  const selectorPrefix = `${normalizedProvider}/`;
  if (normalizedModel.startsWith(selectorPrefix)) {
    normalizedModel = normalizedModel.slice(selectorPrefix.length);
  }
  const metadata = Object.entries(provider.modelMetadata ?? {})
    .find(([candidate]) => candidate.trim().toLowerCase() === normalizedModel)?.[1];
  if (metadata?.pricing) return metadata.pricing;
  const billing = isRecord(provider.billing) ? provider.billing : {};
  if (billing.enabled === false) return undefined;
  const family = (protocol || provider.type || "").split("_")[0];
  const globalRates = isRecord(globalBilling) && isRecord(globalBilling.rates) ? globalBilling.rates[family] : undefined;
  const prefix = family.toUpperCase();
  const env = ["OPENAI", "ANTHROPIC", "GEMINI"].includes(prefix) ? {
    inputPerMillionUsd: process.env[prefix + "_INPUT_PRICE_PER_1M"],
    outputPerMillionUsd: process.env[prefix + "_OUTPUT_PRICE_PER_1M"],
    cacheReadPerMillionUsd: process.env[prefix + "_CACHE_READ_PRICE_PER_1M"],
    cacheWritePerMillionUsd: process.env[prefix + "_CACHE_WRITE_PRICE_PER_1M"]
  } : undefined;
  const byModel = isRecord(billing.byModel) ? billing.byModel : {};
  const named = (values: Record<string, unknown>) =>
    Object.entries(values).find(([key]) => key.toLowerCase() === normalizedModel)?.[1];
  const rates = [named(byModel), named(billing), billing.default, billing, globalRates, env].find(value => isRecord(value) &&
    (billingDimensions.some(name => readNumber(value[name + "PerMillionUsd"]) !== undefined) || normalizeBillingTiers(value.tiers)));
  if (!isRecord(rates)) return undefined;
  return {
    inputUsdPerMillionTokens: readNumber(rates.inputPerMillionUsd) ?? 0,
    outputUsdPerMillionTokens: readNumber(rates.outputPerMillionUsd) ?? 0,
    cacheReadUsdPerMillionTokens: readNumber(rates.cacheReadPerMillionUsd) ?? 0,
    cacheWriteUsdPerMillionTokens: readNumber(rates.cacheWritePerMillionUsd) ?? 0,
    tiers: normalizeBillingTiers(rates.tiers)
  };
}

function unwrapRoutedModelName(model: string): string {
  // Usage and request logs can hand us a route selector
  // ("<providerId>::<protocol>/<model>") rather than a plain model name.
  const routeSeparator = model.indexOf("::");
  if (routeSeparator < 0) {
    return model;
  }
  const modelStart = model.indexOf("/", routeSeparator);
  if (modelStart > 0 && modelStart < model.length - 1) {
    return model.slice(modelStart + 1);
  }
  return model;
}

function estimateUsageCostFromCustomPricing(
  input: UsageCostInput,
  model: string
): UsageCostEstimate | undefined {
  const pricing = input.pricing;
  const inputUsdPerToken = divideByMillion(pricing?.inputUsdPerMillionTokens);
  const outputUsdPerToken = divideByMillion(pricing?.outputUsdPerMillionTokens);
  if (inputUsdPerToken === undefined || outputUsdPerToken === undefined) {
    return undefined;
  }
  const price: ModelPrice = {
    cacheReadUsdPerToken: divideByMillion(pricing?.cacheReadUsdPerMillionTokens),
    cacheWrite1hUsdPerToken: divideByMillion(pricing?.cacheWrite1hUsdPerMillionTokens),
    cacheWrite5mUsdPerToken: divideByMillion(
      pricing?.cacheWrite5mUsdPerMillionTokens ?? pricing?.cacheWriteUsdPerMillionTokens
    ),
    cacheWriteUsdPerToken: divideByMillion(pricing?.cacheWriteUsdPerMillionTokens),
    inputUsdPerToken,
    model,
    outputUsdPerToken,
    provider: input.provider,
    source: "custom"
  };
  return estimateUsageCostFromPrice(input, price);
}

function estimateUsageCostFromIndex(
  input: UsageCostInput,
  index: PriceIndex,
  model: string
): UsageCostEstimate | undefined {
  const price = findModelPrice(index, model, input.provider);
  if (!price) {
    return undefined;
  }

  return estimateUsageCostFromPrice(input, price);
}

function tieredCharge(tokens: number, basePerToken: number, tiers?: BillingTier[]): number {
  let cost = 0;
  let charged = 0;
  for (const tier of tiers ?? []) {
    const upper = Math.min(tier.upToTokens ?? tokens, tokens);
    if (upper <= charged) continue;
    cost += (upper - charged) * tier.perMillionUsd / 1_000_000;
    charged = upper;
    if (charged === tokens) break;
  }
  return cost + (tokens - charged) * basePerToken;
}

function estimateUsageCostFromPrice(input: UsageCostInput, price: ModelPrice): UsageCostEstimate | undefined {
  const inputTokens = normalizeCount(input.inputTokens);
  const outputTokens = normalizeCount(input.outputTokens);
  const cacheReadTokens = normalizeCount(input.cacheReadTokens);
  const cacheWrite5mTokens = normalizeCount(input.cacheWrite5mTokens);
  const cacheWrite1hTokens = normalizeCount(input.cacheWrite1hTokens);
  const classifiedCacheWriteTokens = cacheWrite5mTokens + cacheWrite1hTokens;
  const cacheWriteTokens = Math.max(normalizeCount(input.cacheWriteTokens), classifiedCacheWriteTokens);
  const unclassifiedCacheWriteTokens = Math.max(0, cacheWriteTokens - classifiedCacheWriteTokens);
  const cacheWrite5mUsdPerToken = price.cacheWrite5mUsdPerToken ?? price.cacheWriteUsdPerToken ?? price.inputUsdPerToken;
  const cacheWrite1hUsdPerToken = price.cacheWrite1hUsdPerToken ?? cacheWrite5mUsdPerToken;
  const tiers = price.source === "custom" ? input.pricing?.tiers : undefined;
  const writeCost = tiers?.cacheWrite
    ? tieredCharge(cacheWriteTokens, cacheWrite5mUsdPerToken, tiers.cacheWrite)
    : (cacheWrite5mTokens + unclassifiedCacheWriteTokens) * cacheWrite5mUsdPerToken + cacheWrite1hTokens * cacheWrite1hUsdPerToken;
  const amountUsd = tieredCharge(inputTokens, price.inputUsdPerToken, tiers?.input) +
    tieredCharge(outputTokens, price.outputUsdPerToken, tiers?.output) +
    tieredCharge(cacheReadTokens, price.cacheReadUsdPerToken ?? price.inputUsdPerToken, tiers?.cacheRead) +
    writeCost;

  if (!Number.isFinite(amountUsd) || amountUsd < 0 || (amountUsd === 0 && price.source !== "custom")) {
    return undefined;
  }

  return {
    amountUsd,
    model: price.model,
    source: price.source
  };
}

function hasBillableUsage(input: UsageCostInput): boolean {
  return normalizeCount(input.inputTokens) +
    normalizeCount(input.outputTokens) +
    normalizeCount(input.cacheReadTokens) +
    normalizeCount(input.cacheWriteTokens) +
    normalizeCount(input.cacheWrite5mTokens) +
    normalizeCount(input.cacheWrite1hTokens) > 0;
}

/** Snapshot price metadata for an explicit export, never the device credential or endpoint. */
export async function networkModelPricing(config: AppConfig, provider: string, model: string, protocol: string) {
  const rates = providerModelPricingForUsage(config, provider, model, protocol);
  if (rates) return { source: "device", rates };
  const catalog = await getPriceCatalog();
  const price = findModelPrice(catalog.index, model, provider);
  if (!price) return;
  return { source: price.source, rates: {
    inputUsdPerMillionTokens: price.inputUsdPerToken * 1e6,
    outputUsdPerMillionTokens: price.outputUsdPerToken * 1e6,
    cacheReadUsdPerMillionTokens: price.cacheReadUsdPerToken === undefined ? undefined : price.cacheReadUsdPerToken * 1e6,
    cacheWriteUsdPerMillionTokens: price.cacheWriteUsdPerToken === undefined ? undefined : price.cacheWriteUsdPerToken * 1e6
  } as UsagePricing };
}

async function getPriceCatalog(): Promise<PriceCatalog> {
  if (catalog && Date.now() - catalog.loadedAt < catalogTtlMs) {
    return catalog;
  }

  catalogPromise ??= loadPriceCatalog();
  try {
    catalog = await catalogPromise;
    return catalog;
  } finally {
    catalogPromise = undefined;
  }
}

async function loadPriceCatalog(): Promise<PriceCatalog> {
  const results = await Promise.allSettled([
    fetchLiteLlmPrices(),
    fetchModelsDevPrices(),
    fetchOpenRouterPrices()
  ]);
  const prices = results.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  return {
    index: buildPriceIndex(prices),
    loadedAt: Date.now()
  };
}

async function fetchLiteLlmPrices(): Promise<ModelPrice[]> {
  const payload = await fetchJson(liteLlmPricesUrl);
  if (!isRecord(payload)) {
    return [];
  }

  return Object.entries(payload)
    .map(([model, value]) => {
      if (model === "sample_spec" || !isRecord(value)) {
        return undefined;
      }
      const inputUsdPerToken = firstNumber(value, [
        "input_cost_per_token",
        "prompt_cost_per_token"
      ]);
      const outputUsdPerToken = firstNumber(value, [
        "output_cost_per_token",
        "completion_cost_per_token",
        "output_cost_per_reasoning_token"
      ]);
      return priceFromTokenCosts({
        cacheReadUsdPerToken: firstNumber(value, [
          "cache_read_input_token_cost",
          "input_cache_read_cost_per_token",
          "cache_read_cost_per_token"
        ]),
        cacheWriteUsdPerToken: firstNumber(value, [
          "cache_creation_input_token_cost",
          "input_cache_write_cost_per_token",
          "cache_write_cost_per_token"
        ]),
        cacheWrite1hUsdPerToken: firstNumber(value, [
          "cache_creation_input_token_cost_above_1hr",
          "input_cache_write_1h"
        ]),
        inputUsdPerToken,
        model,
        outputUsdPerToken,
        provider: readString(value.litellm_provider),
        source: "litellm"
      });
    })
    .filter((price): price is ModelPrice => Boolean(price));
}

async function fetchModelsDevPrices(): Promise<ModelPrice[]> {
  const payload = await fetchJson(modelsDevPricesUrl);
  if (!isRecord(payload)) {
    return [];
  }

  const prices: ModelPrice[] = [];
  for (const [providerId, provider] of Object.entries(payload)) {
    if (!isRecord(provider) || !isRecord(provider.models)) {
      continue;
    }
    for (const [modelKey, model] of Object.entries(provider.models)) {
      if (!isRecord(model) || !isRecord(model.cost)) {
        continue;
      }
      const cost = model.cost;
      const price = priceFromMillionTokenCosts({
        cacheReadUsdPerMillionTokens: readNumber(cost.cache_read),
        cacheWriteUsdPerMillionTokens: readNumber(cost.cache_write),
        cacheWrite1hUsdPerMillionTokens: readNumber(cost.cache_write_1h),
        cacheWrite5mUsdPerMillionTokens: readNumber(cost.cache_write_5m) ?? readNumber(cost.cache_write),
        inputUsdPerMillionTokens: readNumber(cost.input),
        model: readString(model.id) || modelKey,
        outputUsdPerMillionTokens: readNumber(cost.output),
        provider: providerId,
        source: "models.dev"
      });
      if (price) {
        prices.push(price);
      }
    }
  }
  return prices;
}

async function fetchOpenRouterPrices(): Promise<ModelPrice[]> {
  const payload = await fetchJson(openRouterModelsUrl);
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    return [];
  }

  return payload.data
    .map((model) => {
      if (!isRecord(model) || !isRecord(model.pricing)) {
        return undefined;
      }
      const pricing = model.pricing;
      return priceFromTokenCosts({
        cacheReadUsdPerToken: readNumber(pricing.input_cache_read),
        cacheWriteUsdPerToken: readNumber(pricing.input_cache_write),
        cacheWrite1hUsdPerToken: readNumber(pricing.input_cache_write_1h),
        cacheWrite5mUsdPerToken: readNumber(pricing.input_cache_write),
        inputUsdPerToken: readNumber(pricing.prompt),
        model: readString(model.id) || readString(model.canonical_slug),
        outputUsdPerToken: readNumber(pricing.completion),
        provider: "openrouter",
        source: "openrouter"
      });
    })
    .filter((price): price is ModelPrice => Boolean(price));
}

function priceFromMillionTokenCosts(input: {
  cacheReadUsdPerMillionTokens?: number;
  cacheWrite1hUsdPerMillionTokens?: number;
  cacheWrite5mUsdPerMillionTokens?: number;
  cacheWriteUsdPerMillionTokens?: number;
  inputUsdPerMillionTokens?: number;
  model: string;
  outputUsdPerMillionTokens?: number;
  provider?: string;
  source: UsagePricingSource;
}): ModelPrice | undefined {
  return priceFromTokenCosts({
    cacheReadUsdPerToken: divideByMillion(input.cacheReadUsdPerMillionTokens),
    cacheWrite1hUsdPerToken: divideByMillion(input.cacheWrite1hUsdPerMillionTokens),
    cacheWrite5mUsdPerToken: divideByMillion(
      input.cacheWrite5mUsdPerMillionTokens ?? input.cacheWriteUsdPerMillionTokens
    ),
    cacheWriteUsdPerToken: divideByMillion(input.cacheWriteUsdPerMillionTokens),
    inputUsdPerToken: divideByMillion(input.inputUsdPerMillionTokens),
    model: input.model,
    outputUsdPerToken: divideByMillion(input.outputUsdPerMillionTokens),
    provider: input.provider,
    source: input.source
  });
}

function priceFromTokenCosts(input: {
  cacheReadUsdPerToken?: number;
  cacheWrite1hUsdPerToken?: number;
  cacheWrite5mUsdPerToken?: number;
  cacheWriteUsdPerToken?: number;
  inputUsdPerToken?: number;
  model?: string;
  outputUsdPerToken?: number;
  provider?: string;
  source: UsagePricingSource;
}): ModelPrice | undefined {
  const model = input.model?.trim();
  const inputUsdPerToken = normalizePrice(input.inputUsdPerToken);
  const outputUsdPerToken = normalizePrice(input.outputUsdPerToken);
  if (!model || inputUsdPerToken === undefined || outputUsdPerToken === undefined) {
    return undefined;
  }

  return {
    cacheReadUsdPerToken: normalizePrice(input.cacheReadUsdPerToken),
    cacheWrite1hUsdPerToken: normalizePrice(input.cacheWrite1hUsdPerToken),
    cacheWrite5mUsdPerToken: normalizePrice(input.cacheWrite5mUsdPerToken ?? input.cacheWriteUsdPerToken),
    cacheWriteUsdPerToken: normalizePrice(input.cacheWriteUsdPerToken),
    inputUsdPerToken,
    model,
    outputUsdPerToken,
    provider: input.provider?.trim() || undefined,
    source: input.source
  };
}

function findModelPrice(index: PriceIndex, model: string, provider: string | undefined): ModelPrice | undefined {
  const candidateKeys = modelCandidateKeys(model, provider);
  const providerIsOpenRouter = normalizeKey(provider).includes("openrouter");
  const sourcePriority: ModelPricingSource[] = providerIsOpenRouter
    ? ["openrouter", "models.dev", "litellm"]
    : ["models.dev", "litellm", "openrouter"];

  for (const source of sourcePriority) {
    const sourceIndex = index.get(source);
    if (!sourceIndex) continue;
    for (const key of candidateKeys) {
      const price = sourceIndex.get(key);
      if (price) {
        return price;
      }
    }
  }
  return undefined;
}

function buildPriceIndex(prices: ModelPrice[]): PriceIndex {
  const index: PriceIndex = new Map();
  for (const price of prices) {
    if (price.source === "custom") continue;
    let sourceIndex = index.get(price.source);
    if (!sourceIndex) {
      sourceIndex = new Map();
      index.set(price.source, sourceIndex);
    }
    for (const key of priceIndexKeys(price)) {
      if (!sourceIndex.has(key)) sourceIndex.set(key, price);
    }
  }
  return index;
}

function priceIndexKeys(price: ModelPrice): string[] {
  const keys = [
    normalizeKey(price.model),
    normalizeKey(lastPathSegment(price.model))
  ];
  if (price.provider) {
    keys.push(normalizeKey(`${price.provider}/${price.model}`));
    keys.push(normalizeKey(`${price.provider}/${lastPathSegment(price.model)}`));
  }
  return unique(keys.filter(Boolean));
}

function modelCandidateKeys(model: string, provider: string | undefined): string[] {
  const rawModel = model.trim();
  const rawProvider = provider?.trim() || "";
  const providerPrefixes = providerModelPrefixes(rawProvider);
  const values = [
    rawModel,
    lastPathSegment(rawModel),
    ...providerPrefixes.map((prefix) => `${prefix}/${rawModel}`),
    ...providerPrefixes.map((prefix) => `${prefix}/${lastPathSegment(rawModel)}`)
  ];
  return unique(values.map(normalizeKey).filter(Boolean));
}

function providerModelPrefixes(provider: string): string[] {
  const normalized = normalizeKey(provider);
  const prefixes = new Set<string>();
  const add = (value: string) => prefixes.add(value);

  if (normalized.includes("openai")) add("openai");
  if (normalized.includes("anthropic") || normalized.includes("claude")) add("anthropic");
  if (normalized.includes("gemini") || normalized.includes("google")) add("google");
  if (normalized.includes("deepseek")) add("deepseek");
  if (normalized.includes("moonshot") || normalized.includes("kimi")) add("moonshotai");
  if (normalized.includes("mistral")) add("mistral");
  if (normalized.includes("zhipu") || normalized.includes("bigmodel") || normalized.includes("glm")) add("zhipuai");
  if (normalized.includes("zai") || normalized.includes("z-ai") || normalized.includes("z.ai")) add("z-ai");
  if (normalized.includes("qwen")) add("qwen");
  if (normalized.includes("alibaba") || normalized.includes("bailian") || normalized.includes("dashscope")) add("alibaba");
  if (normalized.includes("siliconflow")) add("siliconflow");
  if (normalized.includes("openrouter")) add("openrouter");

  return Array.from(prefixes);
}

async function fetchJson(url: string): Promise<unknown> {
  // Read-only worker queries and custom prices need no proxy/config runtime.
  const { fetchWithSystemProxy } = await import("../proxy/system-proxy-fetch.js");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), fetchTimeoutMs);
  try {
    const response = await fetchWithSystemProxy(url, {
      headers: { accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json() as unknown;
  } finally {
    clearTimeout(timer);
  }
}

function firstNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = readNumber(record[key]);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

function readNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function normalizePrice(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function divideByMillion(value: number | undefined): number | undefined {
  return value === undefined ? undefined : value / 1_000_000;
}

function normalizeCount(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function normalizeKey(value: string | undefined): string {
  return value?.trim().toLowerCase().replace(/[\s:_]+/g, "-").replace(/-+/g, "-") ?? "";
}

function lastPathSegment(value: string): string {
  const trimmed = value.trim().replace(/^\/+|\/+$/g, "");
  return trimmed.split("/").filter(Boolean).at(-1) ?? trimmed;
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
