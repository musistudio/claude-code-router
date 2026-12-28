import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { ModelCatalogEntry } from "@ccr/core/gateway/model-catalog";
import type { CatalogProviderDetails, CatalogProviderSummary } from "@ccr/core/providers/model-catalog";
import { createSqliteDatabase, type DatabaseSync, type StatementSync } from "@ccr/core/storage/sqlite-native";

// Bump when the on-disk representation or either catalog projection changes.
export const catalogIndexName = "models-v1.sqlite";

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

export class CatalogDatabase {
  readonly providers: CatalogProviderSummary[];
  private readonly selector: StatementSync;
  private readonly model: StatementSync;
  private readonly provider: StatementSync;
  private readonly selectors = new Map<string, number>();
  private readonly models = new Map<number, ModelCatalogEntry>();
  private readonly details = new Map<string, CatalogProviderDetails>();

  constructor(private readonly database: DatabaseSync, readonly loadedFrom: string, readonly digest: string) {
    this.providers = database.prepare("SELECT summary FROM providers ORDER BY rowid").all()
      .map(row => JSON.parse(String(row.summary)) as CatalogProviderSummary);
    this.selector = database.prepare("SELECT model FROM selectors WHERE key = ?");
    this.model = database.prepare("SELECT body FROM models WHERE rowid = ?");
    this.provider = database.prepare("SELECT body FROM providers WHERE name = ?");
  }

  lookup(key: string, short: boolean, parse: (value: unknown) => ModelCatalogEntry | undefined): ModelCatalogEntry | undefined {
    const selector = (short ? "s" : "e") + key;
    let id = this.selectors.get(selector);
    if (id === undefined) {
      id = Number(this.selector.get(selector)?.model ?? 0);
      if (selector.length <= 512) remember(this.selectors, selector, id, 4096);
    }
    if (!id) return undefined;
    const cached = this.models.get(id);
    if (cached) return cached;
    const entry = parse(JSON.parse(String(this.model.get(id)?.body)));
    if (!entry) throw new Error("Invalid catalog model");
    return remember(this.models, id, entry, 256);
  }

  providerDetails(name: string): CatalogProviderDetails | undefined {
    const cached = this.details.get(name);
    if (cached) return cached;
    const row = this.provider.get(name);
    if (!row && !this.providers.some(item => item.provider === name)) return undefined;
    const details = JSON.parse(String(row?.body)) as CatalogProviderDetails;
    if (!Array.isArray(details?.models) || !details.modelMetadata || !details.modelDisplayNames) {
      throw new Error("Invalid catalog provider");
    }
    return remember(this.details, name, details, 6);
  }

  close(): void {
    this.database.close();
  }
}
