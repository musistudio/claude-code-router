import { existsSync, readFileSync } from "node:fs";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve as pathResolve } from "node:path";
import { resolveRuntimeDataDir } from "@ccr/core/runtime/app-paths";

export const DEFAULT_MODEL_CATALOG_URL = "https://models.ccrdesk.top/models.json";
const refreshIntervalMs = 60 * 60 * 1000;
let revision = 0;
let refreshStarted = false;
let lastAttempt = 0;
let pendingRefresh: Promise<void> | undefined;
let remoteCatalog: LoadedModelCatalogPayload | undefined;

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

/** Reuse a recent catalog from the same source and refresh at most hourly. */
export function refreshModelCatalog(): Promise<void> {
  refreshStarted = true;
  if (hasLocalOverride()) return Promise.resolve();
  if (pendingRefresh) return pendingRefresh;
  if (Date.now() - lastAttempt < refreshIntervalMs) return Promise.resolve();
  const url = process.env.CCR_MODEL_CATALOG_URL?.trim() || DEFAULT_MODEL_CATALOG_URL;
  const sourceHash = createHash("sha256").update(url).digest("hex");
  pendingRefresh = refreshFromCacheOrDownload(url, sourceHash).finally(() => { pendingRefresh = undefined; });
  return pendingRefresh;
}

async function refreshFromCacheOrDownload(url: string, sourceHash: string): Promise<void> {
  const file = modelCatalogCachePath();
  const now = Date.now();
  try {
    const handle = await open(file, "r");
    try {
      const { mtimeMs } = await handle.stat();
      const age = now - mtimeMs;
      if (age >= 0 && age < refreshIntervalMs) {
        const cached = parseCatalog(await handle.readFile("utf8"));
        if (cached.sourceHash === sourceHash && isModelCatalogPayload(cached.payload)) {
          lastAttempt = mtimeMs;
          remoteCatalog = { loadedFrom: file, payload: cached.payload };
          revision += 1;
          return;
        }
      }
    } finally {
      await handle.close();
    }
  } catch {
    // A missing, unreadable, or corrupt cache should not prevent a download.
  }
  lastAttempt = now;
  await downloadModelCatalog(url, sourceHash, file);
}

async function downloadModelCatalog(url: string, sourceHash: string, file: string): Promise<void> {
  try {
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
      // Keep the source fingerprint atomic with the catalog without storing a potentially private URL.
      await writeFile(temporaryFile, JSON.stringify({ ...payload, _ccrCacheSourceSha256: sourceHash }), "utf8");
      await rename(temporaryFile, file);
    } finally {
      await rm(temporaryFile, { force: true });
    }
  } catch (error) {
    console.warn(`[models] CDN refresh failed; using available local catalog: ${error instanceof Error ? error.message : String(error)}`);
  }
}

type ModelCatalogPayload = { schemaVersion: 2; models: Array<{ id: string }> };
type CachedModelCatalog = ModelCatalogPayload & { _ccrCacheSourceSha256?: string };

function parseCatalog(text: string): { payload: unknown; sourceHash?: string } {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || !("_ccrCacheSourceSha256" in value)) return { payload: value };
  const { _ccrCacheSourceSha256: sourceHash, ...payload } = value as CachedModelCatalog;
  return { payload, sourceHash };
}

function isModelCatalogPayload(value: unknown): value is ModelCatalogPayload {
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

export function loadModelCatalogPayload(): LoadedModelCatalogPayload | undefined {
  if (!hasLocalOverride() && remoteCatalog) return remoteCatalog;
  const candidate = resolveModelCatalogPath();
  return candidate
    ? {
        loadedFrom: candidate,
        payload: parseCatalog(readFileSync(candidate, "utf8")).payload
      }
    : undefined;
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
