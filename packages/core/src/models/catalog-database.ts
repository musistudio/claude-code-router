import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { ProviderModelMetadata } from "@miwu/core/contracts/app";
import type { ModelCatalogEntry } from "@miwu/core/gateway/model-catalog";
import type { CatalogProviderDetails, CatalogProviderSummary } from "@miwu/core/providers/model-catalog";
import { createSqliteDatabase, type DatabaseSync, type StatementSync } from "@miwu/core/storage/sqlite-native";

// Bump when the on-disk representation or either catalog projection changes.
export const catalogIndexVersion = 2;
export const catalogIndexName = `models-v${catalogIndexVersion}.sqlite`;

export function createCatalogTables(db: DatabaseSync): void {
  db.exec(`
    PRAGMA user_version = ${catalogIndexVersion};
    CREATE TABLE fingerprints (digest TEXT PRIMARY KEY) WITHOUT ROWID;
    CREATE TABLE selectors (key TEXT PRIMARY KEY, model INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE models (body TEXT NOT NULL, sources TEXT);
    CREATE TABLE providers (name TEXT UNIQUE NOT NULL, summary TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE capabilities (provider TEXT NOT NULL, model TEXT NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY(provider, model));
  `);
}

export function bundledCatalogDirectory(): string {
  return join(__dirname, "..").replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
}

export function catalogDigest(file: string): string {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(256 * 1024);
  const fd = openSync(file, "r");
  try {
    for (;;) {
      const bytes = readSync(fd, chunk, 0, chunk.length, null);
      if (bytes === 0) return hash.digest("hex");
      hash.update(chunk.subarray(0, bytes));
    }
  } finally {
    closeSync(fd);
  }
}

export function catalogIndexMatches(database: DatabaseSync, digest: string): boolean {
  return !!database.prepare("SELECT 1 FROM fingerprints WHERE digest = ?").get(digest);
}

// No write access to the installed application is required. A matching source
// digest is mandatory even for a local override with the same name and size.
export function openCatalogDatabase(files: string[], digest: string, loadedFrom: string): CatalogDatabase | undefined {
  for (const file of files) {
    if (!existsSync(file)) continue;
    let database: DatabaseSync | undefined;
    try {
      database = createSqliteDatabase(file, { readOnly: true });
      database.exec("PRAGMA trusted_schema=OFF; PRAGMA cache_size=-512");
      if (catalogIndexMatches(database, digest)) return new CatalogDatabase(database, loadedFrom, digest);
    } catch {
      // A stale or incomplete derived file must never disable the JSON source.
    }
    database?.close();
  }
  return undefined;
}

function remember<K, V>(cache: Map<K, V>, key: K, value: V, limit: number): V {
  if (cache.size >= limit) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

export interface CatalogUpdates {
  readonly providers?: CatalogProviderSummary[];
  model(key: string): CatalogDatabase | undefined;
  provider(name: string): CatalogDatabase | undefined;
  close(): void;
}

export class CatalogDatabase {
  updates?: CatalogUpdates;
  private readonly summaries: CatalogProviderSummary[];
  private readonly bundledHash?: StatementSync;
  get providers(): CatalogProviderSummary[] {
    return this.updates?.providers ?? this.summaries;
  }

  partHash(key: string): string | undefined {
    return this.bundledHash?.get(key)?.hash as string | undefined;
  }
  private readonly selector: StatementSync;
  private readonly model: StatementSync;
  private readonly provider: StatementSync;
  private readonly selectors = new Map<string, number>();
  private readonly models = new Map<number, ModelCatalogEntry>();
  private readonly capability: StatementSync;
  private readonly allCapabilities?: StatementSync;
  private readonly metadata = new Map<string, ProviderModelMetadata | undefined>();

  constructor(private readonly database: DatabaseSync, readonly loadedFrom: string, readonly digest: string) {
    if (database.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='bundled_parts'").get()) {
      this.bundledHash = database.prepare("SELECT hash FROM bundled_parts WHERE key = ?");
    }
    this.summaries = database.prepare("SELECT summary FROM providers ORDER BY rowid").all()
      .map(row => JSON.parse(String(row.summary)) as CatalogProviderSummary);
    this.selector = database.prepare("SELECT model FROM selectors WHERE key = ?");
    this.provider = database.prepare("SELECT body FROM providers WHERE name = ?");
    const version = database.prepare("PRAGMA user_version").get()?.user_version;
    if (version === catalogIndexVersion) {
      this.model = database.prepare("SELECT body, sources FROM models WHERE rowid = ? AND (sources IS NULL OR json_valid(sources))");
      this.capability = database.prepare("SELECT body FROM capabilities WHERE provider = ? AND model = ?");
      this.allCapabilities = database.prepare("SELECT model, body FROM capabilities WHERE provider = ? ORDER BY rowid");
    } else {
      if (version !== 0) throw new Error("Unsupported model catalog index");
      // Older cached catalogs have one JSON object per provider. Extract just
      // one value inside SQLite until the next successful refresh.
      this.model = database.prepare("SELECT body FROM models WHERE rowid = ?");
      this.capability = database.prepare(`
        SELECT j.value AS body FROM providers p, json_each(p.body, '$.modelMetadata') j
        WHERE p.name = ? AND j.key = ?
      `);
    }
  }

  lookup(key: string, short: boolean, parse: (value: unknown, sources?: string) => ModelCatalogEntry | undefined): ModelCatalogEntry | undefined {
    const updated = this.updates?.model(key);
    if (updated) return updated.lookup(key, short, parse);
    const selector = (short ? "s" : "e") + key;
    let id = this.selectors.get(selector);
    if (id === undefined) {
      id = Number(this.selector.get(selector)?.model ?? 0);
      if (selector.length <= 512) remember(this.selectors, selector, id, 4096);
    }
    if (!id) return undefined;
    const cached = this.models.get(id);
    if (cached) return cached;
    const row = this.model.get(id);
    const entry = parse(JSON.parse(String(row?.body)), typeof row?.sources === "string" ? row.sources : undefined);
    if (!entry) throw new Error("Invalid catalog model");
    return remember(this.models, id, entry, 256);
  }

  providerMetadata(provider: string, model: string): ProviderModelMetadata | undefined {
    const updated = this.updates?.provider(provider);
    if (updated) return updated.providerMetadata(provider, model);
    const key = JSON.stringify([provider, model]);
    if (this.metadata.has(key)) return this.metadata.get(key);
    const row = this.capability.get(provider, model);
    const value: ProviderModelMetadata | undefined = row ? JSON.parse(String(row.body)) : undefined;
    if (key.length <= 1024) remember(this.metadata, key, value, 256);
    return value;
  }

  // A full list is an explicit import/UI operation. Never populate the
  // single-model cache with a list or retain the result after returning it.
  providerDetails(name: string, fallback?: () => CatalogProviderDetails | undefined): CatalogProviderDetails | undefined {
    const updated = this.updates?.provider(name);
    if (updated) return updated.providerDetails(name, fallback);
    const row = this.provider.get(name);
    if (!row && !this.summaries.some(item => item.provider === name)) return undefined;
    const details = JSON.parse(String(row?.body)) as CatalogProviderDetails;
    if (!Array.isArray(details?.models) || !details.modelMetadata || !details.modelDisplayNames) {
      throw new Error("Invalid catalog provider");
    }
    const all = this.allCapabilities;
    if (!all) return details;
    // Accessing just the names must not deserialize an entire provider. The
    // enumerable getter keeps the same structured-clone and JSON wire format.
    let loaded = false;
    return {
      modelDisplayNames: details.modelDisplayNames,
      get modelMetadata() {
        if (!loaded) {
          try {
            for (const item of all.iterate(name)) {
              details.modelMetadata[String(item.model)] = JSON.parse(String(item.body));
            }
          } catch (error) {
            if (!fallback) throw error;
            details.modelMetadata = fallback()?.modelMetadata ?? {};
          }
          loaded = true;
        }
        return details.modelMetadata;
      },
      models: details.models
    };
  }

  clearCaches(): void {
    this.metadata.clear();
    this.models.clear();
    this.selectors.clear();
  }

  close(): void {
    this.updates?.close();
    this.clearCaches();
    this.database.close();
  }
}
