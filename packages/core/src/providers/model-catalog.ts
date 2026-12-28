import type {
  ProviderCatalogModelsRequest,
  ProviderCatalogModelsResult,
  ProviderModelMetadata,
  ProviderModelPricing
} from "@miwu/core/contracts/app";
import { providerUrlWithDefaultScheme } from "@miwu/core/providers/url";
import { discardModelCatalogIndex, loadModelCatalogPayload, modelCatalogRevision, modelCatalogDatabase, scheduleModelCatalogRefresh } from "@miwu/core/models/catalog-file";
import { findProviderPreset, findProviderPresetByBaseUrl } from "@miwu/core/providers/presets/index";

export type CatalogProviderSummary = {
  apiUrlKeys: ProviderUrlKey[];
  modelCount: number;
  provider: string;
  providerName?: string;
  tokens: string[];
};

export type CatalogProviderDetails = {
  modelDisplayNames: Record<string, string>;
  modelMetadata: Record<string, ProviderModelMetadata>;
  models: string[];
};

type CatalogIndex = {
  loadedFrom?: string;
  providers: CatalogProviderSummary[];
  metadata: (provider: string, model: string) => ProviderModelMetadata | undefined;
  details: (provider: string) => CatalogProviderDetails | undefined;
};

type MutableCatalogProviderEntry = {
  provider: string;
  providerName?: string;
  apiUrls: Set<string>;
  modelSet: Set<string>;
  tokens: Set<string>;
};

type CatalogMatch = {
  entry: CatalogProviderSummary;
  matchedBy: NonNullable<ProviderCatalogModelsResult["matchedBy"]>;
  score: number;
};

const presetCatalogProviderIds: Record<string, string[]> = {
  anthropic: ["anthropic"],
  bailian: ["alibaba-cn"],
  deepseek: ["deepseek"],
  gemini: ["google"],
  "kimi-coding": ["kimi-for-coding"],
  mistral: ["mistral"],
  moonshot: ["moonshotai-cn"],
  "moonshot-global": ["moonshotai"],
  nvidia: ["nvidia"],
  openai: ["openai"],
  openrouter: ["openrouter"],
  siliconflow: ["siliconflow-cn"],
  "zai-global-coding": ["zai-coding-plan"],
  "zai-global-general": ["zai"],
  "zhipu-cn-coding": ["zhipuai-coding-plan"],
  "zhipu-cn-general": ["zhipuai"]
};

type CatalogProviderModelOverride = ProviderCatalogModelsResult & {
  metadataModelAliases?: Record<string, string>;
};

const presetCatalogModelOverrides: Record<string, CatalogProviderModelOverride> = {
  "kimi-coding": {
    modelDisplayNames: {
      "kimi-for-coding": "K2.7 Code"
    },
    models: ["kimi-for-coding"],
    provider: "kimi-for-coding",
    providerName: "Kimi Code"
  }
};

let catalogRevision = -1;
let catalogIndex: CatalogIndex | undefined;
type CatalogSelection = { match?: CatalogMatch; override?: CatalogProviderModelOverride };
const catalogResultCache = new Map<string, CatalogSelection>();
const CATALOG_RESULT_CACHE_LIMIT = 512;

function selectProvider(index: CatalogIndex, request: ProviderCatalogModelsRequest): CatalogSelection {
  const key = JSON.stringify([request.providerPresetId, request.baseUrl, request.name, request.providerIds]);
  const cached = catalogResultCache.get(key);
  if (cached) {
    return cached;
  }
  const override = providerCatalogModelOverride(request);
  const result = override ? { override } : { match: findBestCatalogProviderMatch(index.providers, request) };
  if (key.length > 2048) return result;
  if (catalogResultCache.size >= CATALOG_RESULT_CACHE_LIMIT) {
    catalogResultCache.delete(catalogResultCache.keys().next().value!);
  }
  catalogResultCache.set(key, result);
  return result;
}

// Routing only needs the provider ID. Avoid loading every model, price and
// capability of a large aggregator just to qualify one selector.
export function getCatalogProviderId(request: ProviderCatalogModelsRequest): string | undefined {
  const { override, match } = selectProvider(loadCatalogIndex(), request);
  return override?.provider ?? match?.entry.provider;
}

export function getProviderCatalogModelMetadata(
  request: ProviderCatalogModelsRequest,
  model: string
): ProviderModelMetadata | undefined {
  const index = loadCatalogIndex();
  const { override, match } = selectProvider(index, request);
  if (override) {
    if (!override.provider || !override.models.includes(model)) return undefined;
    return index.metadata(override.provider, override.metadataModelAliases?.[model] ?? model);
  }
  return match && index.metadata(match.entry.provider, model);
}

export function getProviderCatalogModels(request: ProviderCatalogModelsRequest): ProviderCatalogModelsResult {
  const index = loadCatalogIndex();
  const { override: modelOverride, match } = selectProvider(index, request);
  if (modelOverride) {
    const { metadataModelAliases, ...result } = modelOverride;
    return {
      loadedFrom: index.loadedFrom,
      ...result,
      modelMetadata: catalogOverrideModelMetadata(index, modelOverride, metadataModelAliases)
    };
  }

  const details = match && index.details(match.entry.provider);
  if (!match || !details) {
    return {
      loadedFrom: index.loadedFrom,
      models: []
    };
  }

  return {
    loadedFrom: index.loadedFrom,
    matchedBy: match.matchedBy,
    modelDisplayNames: nonEmptyRecord(details.modelDisplayNames),
    get modelMetadata() { return nonEmptyRecord(details.modelMetadata); },
    models: details.models,
    provider: match.entry.provider,
    providerName: match.entry.providerName
  };
}

function providerCatalogModelOverride(request: ProviderCatalogModelsRequest): CatalogProviderModelOverride | undefined {
  const providerPresetId = request.providerPresetId?.trim() || "";
  const providerPresetOverride = presetCatalogModelOverrides[providerPresetId];
  if (providerPresetOverride) {
    return {
      matchedBy: "provider-id",
      metadataModelAliases: providerPresetOverride.metadataModelAliases,
      modelDisplayNames: providerPresetOverride.modelDisplayNames,
      models: providerPresetOverride.models,
      provider: providerPresetOverride.provider,
      providerName: providerPresetOverride.providerName
    };
  }

  const baseUrlPresetId = request.baseUrl ? findProviderPresetByBaseUrl(request.baseUrl)?.id ?? "" : "";
  const baseUrlOverride = presetCatalogModelOverrides[baseUrlPresetId];
  if (baseUrlOverride) {
    return {
      matchedBy: "base-url",
      metadataModelAliases: baseUrlOverride.metadataModelAliases,
      modelDisplayNames: baseUrlOverride.modelDisplayNames,
      models: baseUrlOverride.models,
      provider: baseUrlOverride.provider,
      providerName: baseUrlOverride.providerName
    };
  }

  return undefined;
}

function catalogOverrideModelMetadata(
  index: CatalogIndex,
  override: CatalogProviderModelOverride,
  aliases: Record<string, string> | undefined
): Record<string, ProviderModelMetadata> | undefined {
  if (!override.provider) {
    return undefined;
  }
  const result: Record<string, ProviderModelMetadata> = {};
  for (const model of override.models) {
    const metadata = index.metadata(override.provider, aliases?.[model] ?? model);
    if (metadata) {
      result[model] = metadata;
    }
  }
  return nonEmptyRecord(result);
}

function loadCatalogIndex(): CatalogIndex {
  scheduleModelCatalogRefresh();
  const currentRevision = modelCatalogRevision();
  if (catalogRevision !== currentRevision) {
    catalogRevision = currentRevision;
    catalogIndex = undefined;
    catalogResultCache.clear();
  }
  if (catalogIndex) {
    return catalogIndex;
  }

  try {
    const database = modelCatalogDatabase();
    if (database) {
      catalogIndex = {
        loadedFrom: database.loadedFrom,
        providers: database.providers,
        metadata(provider, model) {
          try {
            return database.providerMetadata(provider, model);
          } catch {
            discardModelCatalogIndex();
            return loadCatalogIndex().metadata(provider, model);
          }
        },
        details(provider) {
          try {
            return database.providerDetails(provider, () => {
              // A retained result may outlive its revision. Never discard the
              // replacement index when an old statement has already closed.
              if (currentRevision === modelCatalogRevision()) discardModelCatalogIndex();
              return loadCatalogIndex().details(provider);
            });
          } catch {
            discardModelCatalogIndex();
            return loadCatalogIndex().details(provider);
          }
        }
      };
      return catalogIndex;
    }
    const loaded = loadModelCatalogPayload();
    if (loaded) {
      catalogIndex = buildProviderCatalogIndex(loaded.payload, loaded.loadedFrom);
      return catalogIndex;
    }
  } catch (error) {
    console.warn("Failed to load provider model catalog:", error);
  }

  catalogIndex = {
    providers: [],
    metadata: () => undefined,
    details: () => undefined
  };
  return catalogIndex;
}

export function buildProviderCatalogIndex(payload: unknown, loadedFrom: string): CatalogIndex {
  const details = new Map<string, CatalogProviderDetails>();
  const builder = createProviderCatalogBuilder((provider, model, displayName, metadata) => {
    let entry = details.get(provider);
    if (!entry) {
      entry = createProviderCatalogDetails();
      details.set(provider, entry);
    }
    addProviderCatalogModel(entry, model, displayName, metadata);
  });
  const models = isRecord(payload) && Array.isArray(payload.models) ? payload.models : [];
  for (const item of models) builder.add(item);
  for (const entry of details.values()) finishProviderCatalogDetails(entry);
  return {
    loadedFrom,
    metadata: (provider, model) => details.get(provider)?.modelMetadata[model],
    details: provider => details.get(provider),
    providers: builder.summaries()
  };
}

export function createProviderCatalogDetails(): CatalogProviderDetails {
  return { modelDisplayNames: {}, modelMetadata: {}, models: [] };
}

export function addProviderCatalogModel(
  details: CatalogProviderDetails,
  model: string,
  displayName: string | undefined,
  metadata: ProviderModelMetadata | undefined
): void {
  details.models.push(model);
  if (displayName && displayName !== model) details.modelDisplayNames[model] = displayName;
  if (metadata) details.modelMetadata[model] = metadata;
}

export function finishProviderCatalogDetails(details: CatalogProviderDetails): CatalogProviderDetails {
  details.models = sortCatalogProviderModels(details.models);
  return details;
}

// Emit each provider/model pair once, in first-seen order. The desktop indexer
// can write it immediately without keeping the catalog's full metadata in memory.
export function createProviderCatalogBuilder(
  emit: (provider: string, model: string, displayName: string | undefined, metadata: ProviderModelMetadata | undefined) => void
) {
  const providers = new Map<string, MutableCatalogProviderEntry>();

  function add(item: unknown): void {
    if (!isRecord(item) || !Array.isArray(item.sourceRecords)) return;

    // Direct provider records precede aggregators for the same exact model ID.
    const sourceRecords = [...item.sourceRecords].sort((a, b) =>
      Number(isRecord(b) && b.source === b.provider) - Number(isRecord(a) && a.source === a.provider)
    );
    for (const sourceRecord of sourceRecords) {
      if (!isRecord(sourceRecord)) {
        continue;
      }
      if (!catalogModelCanRouteText(item, sourceRecord)) {
        continue;
      }
      const provider = stringValue(sourceRecord.provider);
      const model = providerModelName(sourceRecord, item);
      if (!provider || !model) {
        continue;
      }

      let entry = providers.get(provider);
      if (!entry) {
        entry = createMutableCatalogProviderEntry(provider);
        providers.set(provider, entry);
      }
      const providerName = stringValue(sourceRecord.providerName);
      const providerApi = stringValue(sourceRecord.providerApi);
      if (!entry.providerName && providerName) {
        entry.providerName = providerName;
      }
      addSetValue(entry.tokens, normalizeProviderToken(providerName));
      addSetValue(entry.apiUrls, providerApi);
      if (entry.modelSet.has(model)) continue;
      entry.modelSet.add(model);
      const displayName = stringValue(sourceRecord.displayName) || stringValue(item.displayName);
      const metadata = providerModelMetadataFromCatalog(item, sourceRecord, provider, model);
      emit(provider, model, displayName && displayName !== model ? displayName : undefined, metadata);
    }
  }

  function summaries(): CatalogProviderSummary[] {
    return Array.from(providers.values(), (entry) => {
      // A provider's endpoint is repeated across hundreds of model records.
      const apiUrlKeys: ProviderUrlKey[] = [];
      const tokens = new Set(entry.tokens);
      for (const url of entry.apiUrls) {
        addSetValue(tokens, normalizeProviderToken(providerApiHost(url)));
        const key = providerUrlKey(normalizeProviderUrl(url));
        if (key) apiUrlKeys.push(key);
      }
      return {
        apiUrlKeys,
        modelCount: entry.modelSet.size,
        provider: entry.provider,
        providerName: entry.providerName,
        tokens: Array.from(tokens)
      };
    });
  }

  return { add, summaries };
}

function createMutableCatalogProviderEntry(provider: string): MutableCatalogProviderEntry {
  return {
    apiUrls: new Set(),
    modelSet: new Set(),
    provider,
    tokens: new Set([normalizeProviderToken(provider)])
  };
}

function providerModelMetadataFromCatalog(
  modelEntry: Record<string, unknown>,
  sourceRecord: Record<string, unknown>,
  provider: string,
  model: string
): ProviderModelMetadata | undefined {
  const limits = isRecord(modelEntry.limits) ? modelEntry.limits : {};
  const sourceMetadata = isRecord(sourceRecord.metadata) ? sourceRecord.metadata : {};
  const topProvider = provider === "openrouter" && sourceRecord.source === "openrouter" && isRecord(sourceMetadata.topProvider)
    ? sourceMetadata.topProvider : {};
  const contextWindow = maxPositiveInteger(topProvider.context_length) ??
    maxPositiveInteger(limits.contextTokens, limits.inputTokens, limits.maxTokens);
  const maxOutputTokens = maxPositiveInteger(topProvider.max_completion_tokens) ??
    maxPositiveInteger(limits.outputTokens, limits.maxTokens);
  const capabilities = isRecord(modelEntry.capabilities) ? modelEntry.capabilities : {};
  const imageInput = booleanValue(capabilities.imageInput);
  const webSearch = booleanValue(capabilities.webSearch);
  const supportedReasoningLevels = catalogReasoningLevels(sourceRecord, capabilities);
  const supportsReasoningSummaries = booleanValue(capabilities.reasoning);
  const pricing = providerModelPricingFromCatalog(modelEntry, provider, model);
  const metadata: ProviderModelMetadata = {
    ...(imageInput !== undefined || webSearch !== undefined
      ? {
          capabilities: {
            ...(imageInput !== undefined ? { imageInput } : {}),
            ...(webSearch !== undefined ? { webSearch } : {})
          }
        }
      : {}),
    ...(contextWindow ? { contextWindow, maxContextWindow: contextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(pricing ? { pricing } : {}),
    ...(supportedReasoningLevels.length > 0 ? { supportedReasoningLevels } : {}),
    ...(supportsReasoningSummaries !== undefined ? { supportsReasoningSummaries } : {})
  };
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

function catalogReasoningLevels(
  sourceRecord: Record<string, unknown>,
  capabilities: Record<string, unknown>
): NonNullable<ProviderModelMetadata["supportedReasoningLevels"]> {
  const sourceMetadata = isRecord(sourceRecord.metadata) ? sourceRecord.metadata : {};
  const reasoningOptions = Array.isArray(sourceMetadata.reasoningOptions) ? sourceMetadata.reasoningOptions : [];
  const allowed = new Set(["low", "medium", "high", "xhigh", "max", "ultra"]);
  const efforts = uniqueStrings(reasoningOptions.flatMap((option) =>
    isRecord(option) && stringValue(option.type).toLowerCase() === "effort"
      ? stringListValue(option.values).map((effort) => effort.toLowerCase())
      : []
  )).filter((effort) => allowed.has(effort));
  const inferred = efforts.length > 0 ? efforts : [
    booleanValue(capabilities.lowReasoningEffort) ? "low" : "",
    booleanValue(capabilities.mediumReasoningEffort) ? "medium" : "",
    booleanValue(capabilities.highReasoningEffort) ? "high" : "",
    booleanValue(capabilities.xhighReasoningEffort) ? "xhigh" : "",
    booleanValue(capabilities.maxReasoningEffort) ? "max" : "",
    booleanValue(capabilities.ultraReasoningEffort) ? "ultra" : ""
  ].filter(Boolean);
  return inferred.map((effort) => ({ description: reasoningEffortDescription(effort), effort }));
}

function reasoningEffortDescription(effort: string): string {
  if (effort === "xhigh") return "Extra high";
  return effort.slice(0, 1).toUpperCase() + effort.slice(1);
}

function providerModelPricingFromCatalog(
  modelEntry: Record<string, unknown>,
  provider: string,
  model: string
): ProviderModelPricing | undefined {
  const pricing = isRecord(modelEntry.pricing) ? modelEntry.pricing : {};
  if (!Array.isArray(pricing.offers) || !pricing.offers.length) return undefined;
  const normalizedProvider = normalizeProviderToken(provider);
  const normalizedModel = normalizeModelToken(model);
  const matchingOffers = pricing.offers
    .filter((offer): offer is Record<string, unknown> =>
      isRecord(offer) && normalizeProviderToken(stringValue(offer.provider)) === normalizedProvider)
    .map((candidate, index) => ({
      candidate,
      index,
      modelMatch: normalizeModelToken(stringValue(candidate.model)) === normalizedModel,
      sourceRank: catalogPricingSourceRank(stringValue(candidate.source))
    }))
    .sort((left, right) =>
      Number(right.modelMatch) - Number(left.modelMatch) ||
      left.sourceRank - right.sourceRank ||
      left.index - right.index
    )
    .map(({ candidate }) => candidate);
  if (matchingOffers.length === 0) {
    return undefined;
  }
  const result: ProviderModelPricing = {};
  for (const offer of matchingOffers) {
    const candidate = providerModelPricingFromOffer(offer);
    for (const [field, value] of Object.entries(candidate) as Array<[keyof ProviderModelPricing, number]>) {
      if (result[field] === undefined) {
        result[field] = value;
      }
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function providerModelPricingFromOffer(offer: Record<string, unknown>): ProviderModelPricing {
  const per1MTokens = isRecord(offer.per1MTokens) ? offer.per1MTokens : {};
  const extra = isRecord(offer.extra) ? offer.extra : {};
  const sourceUnit = stringValue(offer.sourceUnit);
  const cacheWriteLegacy = nonNegativeNumber(per1MTokens.cacheWrite);
  const cacheWrite5m = nonNegativeNumber(per1MTokens.cacheWrite5m) ?? cacheWriteLegacy;
  const cacheWrite1h = nonNegativeNumber(per1MTokens.cacheWrite1h) ??
    catalogExtraCacheWrite1h(extra, sourceUnit);
  return {
    ...(nonNegativeNumber(per1MTokens.cacheRead) !== undefined
      ? { cacheReadUsdPerMillionTokens: nonNegativeNumber(per1MTokens.cacheRead) }
      : {}),
    ...(cacheWrite5m !== undefined ? { cacheWrite5mUsdPerMillionTokens: cacheWrite5m } : {}),
    ...(cacheWrite1h !== undefined ? { cacheWrite1hUsdPerMillionTokens: cacheWrite1h } : {}),
    ...(nonNegativeNumber(per1MTokens.input) !== undefined
      ? { inputUsdPerMillionTokens: nonNegativeNumber(per1MTokens.input) }
      : {}),
    ...(nonNegativeNumber(per1MTokens.output) !== undefined
      ? { outputUsdPerMillionTokens: nonNegativeNumber(per1MTokens.output) }
      : {})
  };
}

function catalogExtraCacheWrite1h(extra: Record<string, unknown>, sourceUnit: string): number | undefined {
  const value = nonNegativeNumber(extra.input_cache_write_1h) ??
    nonNegativeNumber(extra.cache_creation_input_token_cost_above_1hr);
  if (value === undefined) {
    return undefined;
  }
  return sourceUnit === "usd_per_1m_tokens" ? value : value * 1_000_000;
}

function catalogPricingSourceRank(source: string): number {
  if (source === "models.dev") return 0;
  if (source === "litellm") return 1;
  if (source === "openrouter") return 2;
  return 3;
}

function maxPositiveInteger(...values: unknown[]): number | undefined {
  const parsed = values
    .map((value) => nonNegativeNumber(value))
    .filter((value): value is number => value !== undefined && value > 0)
    .map((value) => Math.trunc(value));
  return parsed.length > 0 ? Math.max(...parsed) : undefined;
}

function normalizeModelToken(value: string): string {
  return value.trim().toLowerCase().replace(/^.*\//, "");
}

function nonEmptyRecord<T>(value: Record<string, T>): Record<string, T> | undefined {
  return Object.keys(value).length > 0 ? value : undefined;
}

function providerModelName(sourceRecord: Record<string, unknown>, modelEntry: Record<string, unknown>): string {
  return stringValue(sourceRecord.model) ||
    stringValue(sourceRecord.modelKey) ||
    stringValue(modelEntry.model) ||
    stringValue(modelEntry.id);
}

function sortCatalogProviderModels(models: string[]): string[] {
  return models
    .map((model, index) => ({ index, model, rank: catalogProviderModelRank(model) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((item) => item.model);
}

function catalogProviderModelRank(model: string): number {
  const normalized = model.toLowerCase();
  if (normalized.startsWith("ft:") || normalized.includes("/ft:")) {
    return 30;
  }
  if (normalized.includes("sonnet")) return 0;
  if (normalized.includes("gpt-5") || normalized.includes("gpt-4o") || normalized.includes("gpt-4.1")) return 0;
  if (/\bo[34]\b/.test(normalized) || /(^|[-_/])o[34]([-_/]|$)/.test(normalized)) return 1;
  if (normalized.includes("opus")) return 1;
  if (normalized.includes("gemini") && normalized.includes("pro")) return 1;
  if (normalized.includes("deepseek-chat") || normalized.includes("kimi-k2") || normalized.includes("qwen3") || normalized.includes("glm-4.5") || normalized.includes("mistral-large")) return 2;
  if (normalized.includes("haiku") || normalized.includes("flash")) return 3;
  if (normalized.includes("mini") || normalized.includes("lite")) return 4;
  return 10;
}

function catalogModelCanRouteText(modelEntry: Record<string, unknown>, sourceRecord: Record<string, unknown>): boolean {
  const mode = (stringValue(sourceRecord.mode) || stringValue(modelEntry.mode)).toLowerCase();
  if (/embedding|image|audio|speech|transcription|moderation|rerank/.test(mode)) {
    return false;
  }

  const modalities = isRecord(modelEntry.modalities) ? modelEntry.modalities : undefined;
  const output = stringListValue(modalities?.output).map((item) => item.toLowerCase());
  return output.length === 0 || output.includes("text");
}

function findBestCatalogProviderMatch(
  providers: CatalogProviderSummary[],
  request: ProviderCatalogModelsRequest
): CatalogMatch | undefined {
  const urlKeys = providerUrlLookupKeys(request.baseUrl);
  const explicitProviderTokens = explicitProviderLookupTokens(request);
  const nameTokens = providerNameLookupTokens(request);
  const matches = providers
    .map((entry) => catalogProviderMatch(entry, urlKeys, explicitProviderTokens, nameTokens))
    .filter((match): match is CatalogMatch => Boolean(match))
    .sort((left, right) =>
      left.score - right.score ||
      right.entry.modelCount - left.entry.modelCount ||
      left.entry.provider.localeCompare(right.entry.provider)
    );

  return matches[0];
}

function catalogProviderMatch(
  entry: CatalogProviderSummary,
  urlKeys: ProviderUrlKey[],
  explicitProviderTokens: string[],
  nameTokens: string[]
): CatalogMatch | undefined {
  const urlScore = catalogProviderUrlScore(entry, urlKeys);
  const explicitScore = catalogProviderTokenScore(entry, explicitProviderTokens);
  if (urlScore !== undefined) {
    return {
      entry,
      matchedBy: "base-url",
      score: urlScore + (urlScore >= 12 ? explicitScore ?? 8 : 0)
    };
  }

  if (explicitScore !== undefined) {
    return {
      entry,
      matchedBy: "provider-id",
      score: 20 + explicitScore
    };
  }

  const nameScore = catalogProviderTokenScore(entry, nameTokens);
  if (nameScore !== undefined) {
    return {
      entry,
      matchedBy: "provider-name",
      score: 40 + nameScore
    };
  }

  return undefined;
}

function explicitProviderLookupTokens(request: ProviderCatalogModelsRequest): string[] {
  const presetIds = uniqueStrings([
    request.providerPresetId?.trim() || "",
    request.baseUrl ? findProviderPresetByBaseUrl(request.baseUrl)?.id ?? "" : ""
  ]);
  const presetProviderIds = uniqueStrings(presetIds.flatMap((presetId) => presetCatalogProviderIds[presetId] ?? []));
  const presetTokens = presetProviderIds.length > 0 ? presetProviderIds : presetIds.flatMap((presetId) => {
    const preset = findProviderPreset(presetId);
    return [
      presetId,
      preset?.name ?? "",
      ...(preset?.aliases ?? [])
    ];
  });

  return uniqueStrings([
    ...(request.providerIds ?? []),
    ...presetTokens
  ].map(normalizeProviderToken));
}

function providerNameLookupTokens(request: ProviderCatalogModelsRequest): string[] {
  return uniqueStrings([
    request.name ?? "",
    request.baseUrl ? providerApiHost(request.baseUrl) : ""
  ].map(normalizeProviderToken));
}

function catalogProviderUrlScore(entry: CatalogProviderSummary, urlKeys: ProviderUrlKey[]): number | undefined {
  let bestScore: number | undefined;
  for (const apiKey of entry.apiUrlKeys) {
    for (const key of urlKeys) {
      const score = providerUrlMatchScore(apiKey, key);
      if (score === undefined) {
        continue;
      }
      bestScore = bestScore === undefined ? score : Math.min(bestScore, score);
    }
  }
  return bestScore;
}

function catalogProviderTokenScore(entry: CatalogProviderSummary, tokens: string[]): number | undefined {
  let bestScore: number | undefined;
  for (const token of tokens) {
    if (!token) {
      continue;
    }
    for (const entryToken of entry.tokens) {
      if (!entryToken) {
        continue;
      }
      const score = token === entryToken
        ? 0
        : token.length >= 4 && entryToken.includes(token)
          ? 8
          : entryToken.length >= 4 && token.includes(entryToken)
            ? 10
            : undefined;
      if (score === undefined) {
        continue;
      }
      bestScore = bestScore === undefined ? score : Math.min(bestScore, score);
    }
  }
  return bestScore;
}

type ProviderUrlKey = {
  host: string;
  pathname: string;
  protocol: string;
};

function providerUrlLookupKeys(value: string | undefined): ProviderUrlKey[] {
  const normalized = normalizeProviderUrl(value);
  const key = providerUrlKey(normalized);
  if (!key) {
    return [];
  }

  const rootKey = providerUrlRootKey(key);
  return rootKey.host !== key.host || rootKey.pathname !== key.pathname || rootKey.protocol !== key.protocol
    ? [key, rootKey]
    : [key];
}

function providerUrlKey(value: string): ProviderUrlKey | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const url = new URL(providerUrlWithDefaultScheme(value));
    url.username = "";
    url.password = "";
    url.hash = "";
    url.search = "";
    return {
      host: url.host.toLowerCase(),
      pathname: normalizeProviderPath(url.pathname),
      protocol: url.protocol.toLowerCase()
    };
  } catch {
    return undefined;
  }
}

function providerUrlRootKey(key: ProviderUrlKey): ProviderUrlKey {
  return {
    ...key,
    pathname: key.pathname.replace(/\/(v1|v1beta)$/i, "") || "/"
  };
}

function providerUrlMatchScore(left: ProviderUrlKey, right: ProviderUrlKey): number | undefined {
  if (left.protocol !== right.protocol || left.host !== right.host) {
    return undefined;
  }
  if (left.pathname === right.pathname) {
    return 0;
  }
  if (left.pathname === "/" || right.pathname === "/") {
    return 12;
  }
  if (right.pathname.startsWith(`${left.pathname}/`) || left.pathname.startsWith(`${right.pathname}/`)) {
    return 4;
  }
  return undefined;
}

function normalizeProviderUrl(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    return "";
  }
  try {
    const url = new URL(providerUrlWithDefaultScheme(trimmed));
    url.username = "";
    url.password = "";
    url.hash = "";
    url.search = "";
    url.pathname = normalizeProviderPath(url.pathname);
    return url.toString().replace(/\/$/, "");
  } catch {
    return trimmed.replace(/[?#].*$/, "").replace(/\/+$/, "");
  }
}

function normalizeProviderPath(value: string): string {
  const trimmed = value.replace(/\/+$/, "");
  return trimmed || "/";
}

function providerApiHost(value: string | undefined): string {
  const normalized = normalizeProviderUrl(value);
  if (!normalized) {
    return "";
  }
  try {
    const host = new URL(providerUrlWithDefaultScheme(normalized)).hostname;
    return host.replace(/^api\./i, "");
  } catch {
    return "";
  }
}

function normalizeProviderToken(value: string | undefined): string {
  return value?.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "") ?? "";
}

function addSetValue(values: Set<string>, value: string): void {
  if (value) {
    values.add(value);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim()
      ? Number(value)
      : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function stringListValue(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(stringValue).filter(Boolean)
    : [];
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}
