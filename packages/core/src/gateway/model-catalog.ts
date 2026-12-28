import { discardModelCatalogIndex, loadModelCatalogPayload, modelCatalogDatabase, modelCatalogRevision, scheduleModelCatalogRefresh } from "@miwu/core/models/catalog-file";
import type { GatewayProviderConfig } from "@miwu/core/contracts/app";
import { getCatalogProviderId } from "@miwu/core/providers/model-catalog";

const claudeCodeDefaultContextTokens = 200_000;
let catalogRevision = -1;
let modelCatalogIndex: ModelCatalogIndex | undefined;

export type ModelCatalogCapabilities = Record<string, unknown>;

type ModelCatalogLimits = {
  contextTokens?: number;
  inputTokens?: number;
  maxTokens?: number;
  outputTokens?: number;
  supports1MContext?: boolean;
};

type ModelCatalogModalities = {
  input?: string[];
  output?: string[];
};

export type ModelCatalogReasoningEffortConfig = {
  defaultEffort: string;
  efforts: string[];
  supportsReasoning: boolean;
};

type ModelCatalogSourceRecord = {
  metadata?: Record<string, unknown>;
  provider?: string;
  providerName?: string;
};

export type ModelCatalogEntry = {
  aliases: string[];
  capabilities?: ModelCatalogCapabilities;
  displayName?: string;
  family?: string;
  id: string;
  limits?: ModelCatalogLimits;
  metadata?: Record<string, unknown>;
  modalities?: ModelCatalogModalities;
  model?: string;
  providers?: string[];
  sourceRecords?: ModelCatalogSourceRecord[];
};

type ModelCatalogIndex = {
  byKey: Pick<Map<string, ModelCatalogEntry>, "get">;
  byModelKey: Pick<Map<string, ModelCatalogEntry>, "get">;
};

export function findModelCatalogEntry(model: string): ModelCatalogEntry | undefined {
  const index = loadModelCatalogIndex();
  const candidates = modelCatalogLookupKeys(model);
  for (const key of candidates) {
    const entry = index.byKey.get(key);
    if (entry) {
      return entry;
    }
  }

  for (const key of candidates) {
    const modelKey = modelCatalogLastSegmentKey(key);
    if (!modelKey) {
      continue;
    }
    const entry = index.byModelKey.get(modelKey);
    if (entry) {
      return entry;
    }
  }

  return fallbackModelCatalogEntry(candidates[0] ?? "");
}

export function findProviderModelCatalogEntry(
  provider: Pick<GatewayProviderConfig, "api_base_url" | "baseUrl" | "baseurl" | "name"> | undefined,
  model: string | undefined,
  fallbackSelectors: string[] = []
): ModelCatalogEntry | undefined {
  const modelName = model?.trim();
  if (!modelName) {
    return firstModelCatalogEntry(fallbackSelectors);
  }

  const providerName = provider?.name?.trim() ?? "";
  const catalogProvider = provider
    ? getCatalogProviderId({ baseUrl: providerBaseUrl(provider), name: provider.name })
    : undefined;
  const selectors = uniqueStrings([
    catalogProvider ? `${catalogProvider}/${modelName}` : "",
    providerName ? `${providerName}/${modelName}` : "",
    ...fallbackSelectors,
    modelName
  ]);
  return firstModelCatalogEntry(selectors);
}

function firstModelCatalogEntry(selectors: string[]): ModelCatalogEntry | undefined {
  for (const selector of selectors) {
    const entry = findModelCatalogEntry(selector);
    if (entry) return entry;
  }
  return undefined;
}

function fallbackModelCatalogEntry(normalized: string): ModelCatalogEntry | undefined {
  const modelName = modelCatalogLastSegmentKey(normalized);
  if (!/^gpt-5\.6(?:-(?:sol|terra|luna)(?:-\d{4}-\d{2}-\d{2})?)?$/.test(modelName)) {
    return undefined;
  }

  return {
    aliases: uniqueStrings([modelName, `openai/${modelName}`]),
    capabilities: {
      functionCalling: true,
      imageInput: true,
      lowReasoningEffort: true,
      maxReasoningEffort: true,
      noneReasoningEffort: true,
      parallelFunctionCalling: true,
      reasoning: true,
      responseSchema: true,
      structuredOutput: true,
      supports1MContext: true,
      toolCalling: true,
      ultraReasoningEffort: !/^gpt-5\.6-luna(?:-|$)/.test(modelName),
      vision: true,
      webSearch: true,
      xhighReasoningEffort: true
    },
    displayName: gpt56DisplayName(modelName),
    family: "gpt",
    id: `openai/${modelName}`,
    limits: {
      contextTokens: 1_050_000,
      inputTokens: 1_050_000,
      maxTokens: 128_000,
      outputTokens: 128_000,
      supports1MContext: true
    },
    modalities: {
      input: ["image", "text"],
      output: ["text"]
    },
    model: modelName,
    providers: ["openai"]
  };
}

function gpt56DisplayName(modelName: string): string {
  const tier = modelName.match(/^gpt-5\.6-(sol|terra|luna)/)?.[1] ?? "sol";
  return `GPT-5.6 ${tier.slice(0, 1).toUpperCase()}${tier.slice(1)}`;
}

export function modelCatalogMaxInputTokens(entry: ModelCatalogEntry | undefined): number {
  return Math.max(
    0,
    entry?.limits?.contextTokens ?? 0,
    entry?.limits?.inputTokens ?? 0
  );
}

export function claudeCodeEffectiveMaxInputTokens(entry: ModelCatalogEntry | undefined, oneMillionContext: boolean): number {
  const maxInputTokens = modelCatalogMaxInputTokens(entry);
  if (oneMillionContext) {
    return maxInputTokens || 1_000_000;
  }
  return maxInputTokens > 0 ? Math.min(maxInputTokens, claudeCodeDefaultContextTokens) : 0;
}

export function modelCatalogMaxOutputTokens(entry: ModelCatalogEntry | undefined): number {
  return Math.max(
    0,
    entry?.limits?.outputTokens ?? 0,
    entry?.limits?.maxTokens ?? 0
  );
}

export function readCatalogCapability(capabilities: ModelCatalogCapabilities, key: string): boolean {
  return capabilities[key] === true;
}

export function modelCatalogReasoningEffortConfig(entry: ModelCatalogEntry | undefined, providerName = ""): ModelCatalogReasoningEffortConfig {
  if (!entry) {
    return { defaultEffort: "", efforts: [], supportsReasoning: false };
  }

  const records = sourceRecordsForProvider(entry.sourceRecords ?? [], providerName);
  const metadataValues = [
    entry.metadata,
    ...records.map((record) => record.metadata)
  ].filter(isRecord);

  let defaultEffort = "";
  let supportsReasoning = false;
  const efforts: string[] = [];
  for (const metadata of metadataValues) {
    const config = reasoningConfigFromMetadata(metadata);
    if (config.supportsReasoning) {
      supportsReasoning = true;
    }
    if (!defaultEffort && config.defaultEffort) {
      defaultEffort = config.defaultEffort;
    }
    for (const effort of config.efforts) {
      if (!efforts.includes(effort)) {
        efforts.push(effort);
      }
    }
  }

  return { defaultEffort, efforts, supportsReasoning };
}

function loadModelCatalogIndex(): ModelCatalogIndex {
  scheduleModelCatalogRefresh();
  const currentRevision = modelCatalogRevision();
  if (catalogRevision !== currentRevision) {
    catalogRevision = currentRevision;
    modelCatalogIndex = undefined;
  }
  if (modelCatalogIndex) {
    return modelCatalogIndex;
  }

  try {
    const database = modelCatalogDatabase();
    if (database) {
      const lookup = (key: string, short: boolean) => {
        try {
          return database.lookup(key, short, parseIndexedModel);
        } catch {
          discardModelCatalogIndex();
          const fallback = loadModelCatalogIndex();
          return (short ? fallback.byModelKey : fallback.byKey).get(key);
        }
      };
      modelCatalogIndex = {
        byKey: { get: key => lookup(key, false) },
        byModelKey: { get: key => lookup(key, true) }
      };
      return modelCatalogIndex;
    }
    const loaded = loadModelCatalogPayload();
    if (loaded) {
      modelCatalogIndex = buildModelCatalogIndex(loaded.payload);
      return modelCatalogIndex;
    }
  } catch (error) {
    console.warn("Failed to load model catalog:", error);
  }

  modelCatalogIndex = {
    byKey: new Map(),
    byModelKey: new Map()
  };
  return modelCatalogIndex;
}

export function buildModelCatalogIndex(payload: unknown) {
  const byKey = new Map<string, ModelCatalogEntry>();
  const byModelKey = new Map<string, ModelCatalogEntry | undefined>();
  const models = isRecord(payload) && Array.isArray(payload.models) ? payload.models : [];
  const add = createModelCatalogIndexer(
    entry => entry,
    (key, entry) => byKey.set(key, entry),
    (key, entry) => {
      if (!byModelKey.has(key)) byModelKey.set(key, entry);
      else if (byModelKey.get(key) !== entry) byModelKey.set(key, undefined);
    }
  );
  for (const item of models) add(item);
  return { byKey, byModelKey };
}

// Every selector for one record shares its identity, whether an in-memory entry or a SQLite row ID.
export function createModelCatalogIndexer<T>(
  store: (entry: ModelCatalogEntry) => T,
  setExact: (key: string, value: T) => void,
  addShort: (key: string, value: T) => void
): (item: unknown) => void {
  return (item) => {
    const entry = parseModelCatalogEntry(item);
    if (!entry) return;
    const value = store(entry);

    // aliases already includes the canonical ID. Normalize each just once
    // for both exact and unambiguous short-name lookups.
    if (entry.model) {
      const short = normalizeModelCatalogToken(entry.model);
      if (short) addShort(short, value);
      for (const provider of entry.providers ?? []) {
        const key = normalizeModelCatalogKey(`${provider}/${entry.model}`);
        if (key) setExact(key, value);
      }
    }
    for (const alias of entry.aliases) {
      const key = normalizeModelCatalogKey(alias);
      if (!key) continue;
      setExact(key, value);
      const short = modelCatalogLastSegmentKey(key);
      if (short) addShort(short, value);
    }
  };
}

// Keep the selected model's source snapshot encoded until a consumer needs it.
// A retained entry must still work after the database is replaced on refresh.
function parseIndexedModel(value: unknown, sources?: string): ModelCatalogEntry | undefined {
  const entry = parseModelCatalogEntry(value);
  if (entry && sources) {
    let records: ModelCatalogSourceRecord[] | undefined;
    Object.defineProperty(entry, "sourceRecords", {
      enumerable: true,
      configurable: true,
      get() {
        if (sources) {
          records = parseModelCatalogSourceRecords(JSON.parse(sources));
          sources = undefined;
        }
        return records;
      },
      set(value: ModelCatalogSourceRecord[] | undefined) {
        records = value;
        sources = undefined;
      }
    });
  }
  return entry;
}

function parseModelCatalogEntry(value: unknown): ModelCatalogEntry | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const id = stringValue(value.id);
  if (!id) {
    return undefined;
  }
  const aliases = uniqueStrings([id, ...stringListValue(value.aliases)]);
  const limits = parseModelCatalogLimits(value.limits);
  const modalities = parseModelCatalogModalities(value.modalities);
  return {
    aliases,
    capabilities: isRecord(value.capabilities) ? value.capabilities : undefined,
    displayName: stringValue(value.displayName),
    family: stringValue(value.family),
    id,
    limits,
    metadata: isRecord(value.metadata) ? value.metadata : undefined,
    modalities,
    model: stringValue(value.model),
    providers: stringListValue(value.providers),
    sourceRecords: parseModelCatalogSourceRecords(value.sourceRecords)
  };
}

function parseModelCatalogSourceRecords(value: unknown): ModelCatalogSourceRecord[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const records = value.filter(isRecord).map((record) => ({
    metadata: isRecord(record.metadata) ? record.metadata : undefined,
    provider: stringValue(record.provider),
    providerName: stringValue(record.providerName)
  }));
  return records.length > 0 ? records : undefined;
}

function parseModelCatalogLimits(value: unknown): ModelCatalogLimits | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const limits: ModelCatalogLimits = {
    contextTokens: readCatalogPositiveInteger(value.contextTokens),
    inputTokens: readCatalogPositiveInteger(value.inputTokens),
    maxTokens: readCatalogPositiveInteger(value.maxTokens),
    outputTokens: readCatalogPositiveInteger(value.outputTokens),
    supports1MContext: typeof value.supports1MContext === "boolean" ? value.supports1MContext : undefined
  };
  return Object.values(limits).some((item) => item !== undefined) ? limits : undefined;
}

function parseModelCatalogModalities(value: unknown): ModelCatalogModalities | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const modalities: ModelCatalogModalities = {
    input: stringListValue(value.input),
    output: stringListValue(value.output)
  };
  return (modalities.input?.length || modalities.output?.length) ? modalities : undefined;
}

function modelCatalogLookupKeys(value: string): string[] {
  const raw = String(value || "").trim();
  const normalized = normalizeModelCatalogKey(raw);
  const withoutClaudePrefix = raw.toLowerCase().startsWith("claude-") && raw.includes("/")
    ? normalizeModelCatalogKey(raw.replace(/^claude-/i, ""))
    : "";
  return withoutClaudePrefix && withoutClaudePrefix !== normalized
    ? [normalized, withoutClaudePrefix]
    : [normalized];
}

function providerBaseUrl(provider: Pick<GatewayProviderConfig, "api_base_url" | "baseUrl" | "baseurl">): string {
  return provider.baseurl || provider.baseUrl || provider.api_base_url || "";
}

function normalizeModelCatalogKey(value: string): string {
  return String(value || "")
    .trim()
    .split("/")
    .map(normalizeModelCatalogToken)
    .filter(Boolean)
    .join("/");
}

function normalizeModelCatalogToken(value: string): string {
  return String(value || "")
    .trim()
    .replace(/^hf:/i, "")
    .replace(/^@/, "")
    .replace(/[_\s]+/g, "-")
    .replace(/-+/g, "-")
    .toLowerCase();
}

function modelCatalogLastSegmentKey(value: string): string {
  return value.slice(value.lastIndexOf("/") + 1);
}

function sourceRecordsForProvider(records: ModelCatalogSourceRecord[], providerName: string): ModelCatalogSourceRecord[] {
  const normalizedProviderName = normalizeModelCatalogToken(providerName);
  if (!normalizedProviderName) {
    return [];
  }
  return records.filter((record) => {
    const provider = normalizeModelCatalogToken(record.provider ?? "");
    const displayName = normalizeModelCatalogToken(record.providerName ?? "");
    return [provider, displayName].some((value) =>
      value &&
      (
        value === normalizedProviderName ||
        value.includes(normalizedProviderName) ||
        normalizedProviderName.includes(value)
      )
    );
  });
}

function reasoningConfigFromMetadata(metadata: Record<string, unknown>): ModelCatalogReasoningEffortConfig {
  const efforts: string[] = [];
  let defaultEffort = "";
  let supportsReasoning = false;

  const reasoning = isRecord(metadata.reasoning) ? metadata.reasoning : undefined;
  if (reasoning) {
    supportsReasoning = true;
    for (const effort of normalizeReasoningEfforts(reasoning.supported_efforts)) {
      if (!efforts.includes(effort)) {
        efforts.push(effort);
      }
    }
    defaultEffort = normalizeReasoningEffort(reasoning.default_effort);
  }

  const options = Array.isArray(metadata.reasoningOptions) ? metadata.reasoningOptions : [];
  for (const option of options) {
    if (!isRecord(option)) {
      continue;
    }
    const type = stringValue(option.type)?.toLowerCase();
    if (type === "toggle" || type === "budget_tokens") {
      supportsReasoning = true;
    }
    if (type !== "effort") {
      continue;
    }
    supportsReasoning = true;
    for (const effort of normalizeReasoningEfforts(option.values)) {
      if (!efforts.includes(effort)) {
        efforts.push(effort);
      }
    }
  }

  return { defaultEffort, efforts, supportsReasoning };
}

function normalizeReasoningEfforts(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const efforts: string[] = [];
  for (const item of value) {
    const effort = normalizeReasoningEffort(item);
    if (effort && !efforts.includes(effort)) {
      efforts.push(effort);
    }
  }
  return efforts;
}

function normalizeReasoningEffort(value: unknown): string {
  const normalized = stringValue(value)?.toLowerCase().replace(/[_\s-]+/g, "") ?? "";
  if (!normalized || normalized === "default") return "";
  if (normalized === "none" || normalized === "off" || normalized === "disabled") return "none";
  if (normalized === "minimal") return "minimal";
  if (normalized === "low") return "low";
  if (normalized === "medium") return "medium";
  if (normalized === "high") return "high";
  if (normalized === "xhigh" || normalized === "extrahigh" || normalized === "max") return "xhigh";
  return "";
}

function readCatalogPositiveInteger(value: unknown): number | undefined {
  const parsed = numberValue(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const strings: string[] = [];
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    strings.push(trimmed);
  }
  return strings;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function stringListValue(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => stringValue(item)).filter((item): item is string => Boolean(item)) : [];
}

function numberValue(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
