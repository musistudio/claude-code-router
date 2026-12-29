import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve as pathResolve } from "node:path";
import { resolveRuntimeDataDir } from "@miwu/core/runtime/app-paths";
import { refreshCatalogFile, refreshIntervalMs } from "./catalog-refresh";
import type { CatalogDatabase } from "./catalog-database";

export const DEFAULT_MODEL_CATALOG_URL = "https://models.miwudesk.top/models.json";
let revision = 0;
let refreshStarted = false;
let nextAttempt = 0;
let lastUrl: string | undefined;
let pendingRefresh: Promise<void> | undefined;
let cachedFingerprint: string | undefined;
let cachedUrl: string | undefined;
let desktopIndex: {
  open: (source: string, loadedFrom: string) => CatalogDatabase | undefined;
  refresh: (url: string, file: string) => Promise<CatalogDatabase>;
} | undefined;
let database: CatalogDatabase | null | undefined;

export function installModelCatalogIndex(index: NonNullable<typeof desktopIndex>): void {
  database?.close();
  database = undefined;
  desktopIndex = index;
  revision += 1;
}

// A derived index can become unusable after opening (for example, a disk
// error in a page that was not read at startup). Retry from JSON once.
export function discardModelCatalogIndex(): void {
  if (!database) return;
  database.close();
  database = null;
  revision += 1;
}

export function modelCatalogDatabase(): CatalogDatabase | undefined {
  if (!desktopIndex) return undefined;
  if (database === undefined) {
    database = null;
    const source = resolveModelCatalogPath();
    if (source) {
      try {
        database = desktopIndex.open(source, catalogOrigin(source)) ?? null;
      } catch {
        // The regular JSON reader also supports packed files and overrides.
      }
    }
  }
  return database ?? undefined;
}

export function scheduleModelCatalogRefresh(): void {
  if (refreshStarted) void refreshModelCatalog();
}

export function catalogPartsChanged(owner: CatalogDatabase): void {
  if (database === owner) revision += 1;
}

export function modelCatalogRevision(): number {
  return revision;
}

export function modelCatalogCachePath(): string {
  return pathResolve(resolveRuntimeDataDir(), "cache", "models.json");
}

function hasLocalOverride(): boolean {
  return Boolean(process.env.MIWU_MODEL_CATALOG_PATH?.trim() || process.env.MIWU_MODELS_JSON_PATH?.trim());
}

function catalogOrigin(file: string): string {
  return !hasLocalOverride() && cachedUrl ? cachedUrl : file;
}

/** CLI processes share freshness on disk. Desktop manages its own shard validators. */
export function refreshModelCatalog(): Promise<void> {
  refreshStarted = true;
  if (hasLocalOverride()) return Promise.resolve();
  if (pendingRefresh) return pendingRefresh;
  const url = process.env.MIWU_MODEL_CATALOG_URL?.trim() || DEFAULT_MODEL_CATALOG_URL;
  if (lastUrl === url && Date.now() < nextAttempt) return Promise.resolve();
  lastUrl = url;
  nextAttempt = Date.now() + refreshIntervalMs;
  pendingRefresh = downloadModelCatalog(url).finally(() => { pendingRefresh = undefined; });
  return pendingRefresh;
}

async function downloadModelCatalog(url: string): Promise<void> {
  try {
    const file = modelCatalogCachePath();
    if (desktopIndex) {
      const refreshed = await desktopIndex.refresh(url, file);
      if (database === refreshed) return;
      if (database?.digest === refreshed.digest && database.loadedFrom === url) {
        refreshed.close();
        return;
      }
      cachedUrl = url;
      database?.close();
      database = refreshed;
      revision += 1;
      return;
    }
    const { current, next } = await refreshCatalogFile(file, url, isModelCatalogPayload);
    nextAttempt = next;
    if (current !== cachedFingerprint) {
      cachedFingerprint = current;
      cachedUrl = current ? url : undefined;
      revision += 1;
    }
  } catch (error) {
    console.warn(`[models] CDN refresh failed; using available local catalog: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function isModelCatalogPayload(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const catalog = value as { schemaVersion?: unknown; models?: unknown };
  return catalog.schemaVersion === 2 && Array.isArray(catalog.models) && catalog.models.length > 0 &&
    catalog.models.every((model: unknown) => Boolean(model && typeof model === "object" &&
      typeof (model as { id?: unknown }).id === "string"));
}

export type LoadedModelCatalogPayload = {
  loadedFrom: string;
  payload: unknown;
};

// The provider and gateway indexes are usually built together. Release the raw
// local payload as soon as synchronous setup finishes, keeping only the indexes.
let localCatalog: { key: string; loaded: LoadedModelCatalogPayload } | undefined;

export function loadModelCatalogPayload(): LoadedModelCatalogPayload | undefined {
  const cache = !hasLocalOverride() && modelCatalogCachePath();
  for (const candidate of modelCatalogPathCandidates()) {
    const stat = statSync(candidate, { bigint: true, throwIfNoEntry: false });
    if (!stat) continue;
    const key = `${candidate}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    if (localCatalog?.key === key) return localCatalog.loaded;
    let payload: unknown;
    try {
      payload = JSON.parse(readFileSync(candidate, "utf8").replace(/^\uFEFF/, ""));
      if (candidate === cache && !isModelCatalogPayload(payload)) continue;
    } catch (error) {
      // A damaged shared cache must not hide the bundled offline catalog.
      if (candidate === cache) continue;
      throw error;
    }
    const loaded = { loadedFrom: candidate === cache ? catalogOrigin(candidate) : candidate, payload };
    if (!localCatalog) queueMicrotask(() => { localCatalog = undefined; });
    localCatalog = { key, loaded };
    return loaded;
  }
  return undefined;
}

export function resolveModelCatalogPath(): string | undefined {
  return modelCatalogPathCandidates().find((candidate) => existsSync(candidate));
}

export function modelCatalogPathCandidates(): string[] {
  return uniqueStrings([
    process.env.MIWU_MODEL_CATALOG_PATH?.trim() || "",
    process.env.MIWU_MODELS_JSON_PATH?.trim() || "",
    modelCatalogCachePath(),
    pathResolve(process.cwd(), "models.json"),
    pathResolve(process.cwd(), "packages", "core", "models.json"),
    pathResolve(process.cwd(), "packages", "cli", "models.json"),
    pathResolve(__dirname, "..", "models.json"),
    pathResolve(__dirname, "..", "assets", "models.json"),
    pathResolve(__dirname, "..", "..", "models.json"),
    pathResolve(__dirname, "..", "..", "..", "models.json")
  ]);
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
