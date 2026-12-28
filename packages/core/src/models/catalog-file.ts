import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, resolve as pathResolve } from "node:path";
import { resolveRuntimeDataDir } from "@ccr/core/runtime/app-paths";
import type { CatalogDatabase } from "./catalog-database";

export const DEFAULT_MODEL_CATALOG_URL = "https://models.ccrdesk.top/models.json";
const refreshIntervalMs = 60 * 60 * 1000;
let revision = 0;
let refreshStarted = false;
let lastAttempt = 0;
let pendingRefresh: Promise<void> | undefined;
let remoteCatalog: LoadedModelCatalogPayload | undefined;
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

export function modelCatalogRevision(): number {
  return revision;
}

export function modelCatalogCachePath(): string {
  return pathResolve(resolveRuntimeDataDir(), "cache", "models.json");
}

function hasLocalOverride(): boolean {
  return Boolean(process.env.CCR_MODEL_CATALOG_PATH?.trim() || process.env.CCR_MODELS_JSON_PATH?.trim());
}

function catalogOrigin(file: string): string {
  return !hasLocalOverride() && cachedUrl ? cachedUrl : file;
}

/** Download once at startup and at most hourly thereafter. Local overrides stay offline. */
export function refreshModelCatalog(): Promise<void> {
  refreshStarted = true;
  if (hasLocalOverride()) return Promise.resolve();
  if (pendingRefresh) return pendingRefresh;
  if (Date.now() - lastAttempt < refreshIntervalMs) return Promise.resolve();
  lastAttempt = Date.now();
  pendingRefresh = downloadModelCatalog().finally(() => { pendingRefresh = undefined; });
  return pendingRefresh;
}

async function downloadModelCatalog(): Promise<void> {
  const url = process.env.CCR_MODEL_CATALOG_URL?.trim() || DEFAULT_MODEL_CATALOG_URL;
  try {
    const file = modelCatalogCachePath();
    if (desktopIndex) {
      const refreshed = await desktopIndex.refresh(url, file);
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
    const response = await fetch(url, {
      headers: { accept: "application/json", "cache-control": "no-cache" },
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload: unknown = await response.json();
    if (!isModelCatalogPayload(payload)) throw new Error("Invalid model catalog (expected schemaVersion 2 and non-empty model records)");
    remoteCatalog = { loadedFrom: url, payload };
    revision += 1;
    const temporaryFile = `${file}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(temporaryFile, JSON.stringify(payload), "utf8");
      await rename(temporaryFile, file);
    } finally {
      await rm(temporaryFile, { force: true });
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
  if (!hasLocalOverride() && remoteCatalog) return remoteCatalog;
  const candidate = resolveModelCatalogPath();
  if (!candidate) return undefined;
  const stat = statSync(candidate, { bigint: true });
  const key = `${candidate}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  if (localCatalog?.key === key) return localCatalog.loaded;
  const loaded = { loadedFrom: catalogOrigin(candidate), payload: JSON.parse(readFileSync(candidate, "utf8").replace(/^\uFEFF/, "")) as unknown };
  if (!localCatalog) queueMicrotask(() => { localCatalog = undefined; });
  localCatalog = { key, loaded };
  return loaded;
}

export function resolveModelCatalogPath(): string | undefined {
  return modelCatalogPathCandidates().find((candidate) => existsSync(candidate));
}

export function modelCatalogPathCandidates(): string[] {
  return uniqueStrings([
    process.env.CCR_MODEL_CATALOG_PATH?.trim() || "",
    process.env.CCR_MODELS_JSON_PATH?.trim() || "",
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
