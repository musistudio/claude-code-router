import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { CatalogDatabase, createCatalogTables, type CatalogUpdates } from "@miwu/core/models/catalog-database";
import { catalogPartsChanged } from "@miwu/core/models/catalog-file";
import {
  bucketCount, maxDecodedBytes, maxManifestBytes, maxPartBytes, modelBucket, sha256,
  type CatalogManifest, type ModelPart, type Part, type ProviderPart
} from "@miwu/core/models/catalog-shards";
import { createSqliteDatabase, runSqliteTransaction, type DatabaseSync } from "@miwu/core/storage/sqlite-native";

const decompress = promisify(gunzip);
const digest = /^[a-f0-9]{64}$/;

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid catalog shard data");
}

function parseManifest(text: string): CatalogManifest {
  const index: CatalogManifest = JSON.parse(text);
  check(index.version === 1 && digest.test(index.pack) && digest.test(index.source));
  check(Array.isArray(index.providers) && Number.isSafeInteger(index.bytes));
  const keys = new Set(Array.from({ length: bucketCount }, (_, i) => "m" + i));
  for (const p of index.providers) {
    check(typeof p.provider === "string" && p.provider && !keys.has("p" + p.provider));
    check(Number.isSafeInteger(p.modelCount) && p.modelCount > 0 &&
      Array.isArray(p.tokens) && p.tokens.every(t => typeof t === "string") &&
      Array.isArray(p.apiUrlKeys) && p.apiUrlKeys.every(u =>
        typeof u.host === "string" && typeof u.protocol === "string" && typeof u.pathname === "string"));
    keys.add("p" + p.provider);
  }
  check(Object.keys(index.parts).length === keys.size);
  let offset = 0;
  for (const key of keys) {
    const part = index.parts[key];
    check(part.offset === offset && Number.isSafeInteger(part.size) && part.size > 0 &&
      part.size <= maxPartBytes && digest.test(part.hash));
    offset += part.size;
  }
  check(offset === index.bytes);
  return index;
}

// Never let an ignored Range request or a compressed error page buffer a full catalog.
async function readBounded(response: Response, limit: number): Promise<Buffer> {
  check(response.body);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, total);
      total += value.byteLength;
      check(total <= limit);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// The overlay uses the desktop's normal queries. Replacing an entire bucket
// also removes deleted aliases and short names that have become ambiguous.
function replaceModels(db: DatabaseSync, key: string, rows: ModelPart) {
  check(Array.isArray(rows));
  db.prepare("DELETE FROM selectors WHERE model IN (SELECT rowid FROM models WHERE part = ?)").run(key);
  db.prepare("DELETE FROM models WHERE part = ?").run(key);
  const model = db.prepare("INSERT INTO models (body, sources, part) VALUES (?, ?, ?)");
  const selector = db.prepare("INSERT INTO selectors VALUES (?, ?)");
  for (const row of rows) {
    check(typeof row.body === "string" && typeof JSON.parse(row.body)?.id === "string");
    check(row.sources === null || (typeof row.sources === "string" && Array.isArray(JSON.parse(row.sources))));
    check(Array.isArray(row.keys) && row.keys.length);
    const id = model.run(row.body, row.sources, key).lastInsertRowid;
    for (const k of row.keys) {
      check(typeof k === "string" && /^[es]./.test(k) && modelBucket(k.slice(1)) === key);
      selector.run(k, id);
    }
  }
}

function replaceProvider(db: DatabaseSync, index: CatalogManifest, name: string, data: ProviderPart) {
  const summary = index.providers.find(item => item.provider === name);
  const list = JSON.parse(data.body);
  check(summary && Array.isArray(list.models) && list.models.length === summary.modelCount &&
    list.models.every((m: unknown) => typeof m === "string") && list.modelDisplayNames && list.modelMetadata);
  const names = new Set(list.models);
  check(names.size === list.models.length && Array.isArray(data.capabilities));
  db.prepare("INSERT OR REPLACE INTO providers VALUES (?, ?, ?)").run(name, JSON.stringify(summary), data.body);
  db.prepare("DELETE FROM capabilities WHERE provider = ?").run(name);
  const insert = db.prepare("INSERT INTO capabilities VALUES (?, ?, ?)");
  for (const row of data.capabilities) {
    check(names.has(row.model) && typeof row.body === "string");
    const value = JSON.parse(row.body);
    check(value && typeof value === "object" && !Array.isArray(value));
    insert.run(name, row.model, row.body);
  }
}

export class DesktopCatalogParts implements CatalogUpdates {
  private index?: CatalogManifest;
  private etag?: string;
  private db?: DatabaseSync;
  private overlay?: CatalogDatabase;
  private unchanged = new Set<string>();
  private installed = new Map<string, string>();
  private interest = new Set<string>();
  private pending = new Set<string>();
  private active = new Map<string, Promise<void>>();
  private retryAt = new Map<string, number>();
  private controller = new AbortController();

  constructor(private base: CatalogDatabase, private url: string, private path: string) {
    if (existsSync(path)) this.open();
  }

  private open() {
    if (this.db) return this.db;
    mkdirSync(dirname(this.path), { recursive: true });
    const db = createSqliteDatabase(this.path, { timeout: 100 });
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA cache_size=-512");
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='manifest'").get()) {
        runSqliteTransaction(db, () => {
          createCatalogTables(db);
          db.exec(`
            ALTER TABLE models ADD COLUMN part TEXT NOT NULL;
            CREATE INDEX model_part ON models(part);
            CREATE INDEX selector_model ON selectors(model);
            CREATE TABLE installed (key TEXT PRIMARY KEY, hash TEXT NOT NULL) WITHOUT ROWID;
            CREATE TABLE manifest (id INTEGER PRIMARY KEY, body TEXT NOT NULL, etag TEXT);
          `);
        });
      }
      const saved = db.prepare("SELECT body,etag FROM manifest WHERE id=1").get();
      if (saved) {
        this.index = parseManifest(String(saved.body));
        if (typeof saved.etag === "string") this.etag = saved.etag;
        for (const row of db.prepare("SELECT key,hash FROM installed").iterate()) {
          this.installed.set(String(row.key), String(row.hash));
        }
      }
      this.overlay = new CatalogDatabase(db, this.url, this.base.digest);
      this.db = db;
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  get providers() {
    return this.index?.providers;
  }

  model(key: string) { return this.select(modelBucket(key)); }
  provider(name: string) { return this.select("p" + name); }

  // An explicit request for a brand-new provider has no local list to show.
  // Prioritize its queued fetch, sharing work with any ongoing background read.
  async waitForProvider(name: string) {
    const key = "p" + name;
    if (this.pending.has(key)) this.pending = new Set([key, ...this.pending]);
    while (this.pending.has(key) && this.active.size) await Promise.race(this.active.values());
    await this.active.get(key);
  }

  private select(key: string) {
    if (this.controller.signal.aborted) return;
    this.interest.add(key);
    const index = this.index;
    const part = index?.parts[key];
    if (!index || !part || index.source === this.base.digest) return;
    const installed = this.installed.get(key);
    if (installed === part.hash) return this.overlay;
    if (this.unchanged.has(key)) return;
    if (this.base.partHash(key) === part.hash) {
      this.unchanged.add(key);
      return;
    }
    if (!this.active.has(key) && (this.retryAt.get(key) ?? 0) <= Date.now()) {
      this.pending.add(key);
      this.pump();
    }
    return installed ? this.overlay : undefined;
  }

  async refresh(): Promise<boolean> {
    const response = await fetch(this.url, {
      headers: { accept: "application/json", "cache-control": "no-cache",
        ...(this.etag && { "if-none-match": this.etag }) },
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(10_000)])
    });
    if (response.status === 304 && this.index) return true;
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      return !!this.index;
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error(`Catalog manifest HTTP ${response.status}`);
    }
    const body = (await readBounded(response, maxManifestBytes)).toString("utf8");
    const next = parseManifest(body);
    const etag = response.headers.get("etag");
    const changed = this.index?.pack !== next.pack || this.index.source !== next.source;
    this.controller.signal.throwIfAborted();
    this.open().prepare("INSERT OR REPLACE INTO manifest VALUES (1, ?, ?)").run(body, etag);
    this.index = next;
    this.etag = etag ?? undefined;
    if (changed) {
      this.unchanged.clear();
      this.retryAt.clear();
      this.pending.clear();
      catalogPartsChanged(this.base);
      const used = this.interest;
      this.interest = new Set();
      for (const key of used) this.select(key);
      this.interest.clear();
    }
    return true;
  }

  private pump() {
    const index = this.index;
    if (!index || this.controller.signal.aborted) return;
    while (this.active.size < 2 && this.pending.size) {
      const key = this.pending.values().next().value!;
      this.pending.delete(key);
      const task = this.download(index, key, index.parts[key]).catch(() => {
        // A transient network or validation error leaves the old shard usable.
        this.retryAt.set(key, Date.now() + 60_000);
      }).finally(() => {
        this.active.delete(key);
        if (index.pack !== this.index?.pack) {
          this.retryAt.delete(key);
          this.select(key);
        }
        this.pump();
      });
      this.active.set(key, task);
    }
  }

  private async download(index: CatalogManifest, key: string, part: Part) {
    const end = part.offset + part.size - 1;
    const response = await fetch(new URL(index.pack + ".pack", this.url).href, {
      headers: { range: `bytes=${part.offset}-${end}`, "accept-encoding": "identity" },
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(10_000)])
    });
    if (response.status !== 206 || response.headers.get("content-range") !== `bytes ${part.offset}-${end}/${index.bytes}`) {
      await response.body?.cancel();
      throw new Error("Catalog CDN did not return the requested range");
    }
    const bytes = await readBounded(response, part.size);
    check(bytes.length === part.size && sha256(bytes) === part.hash);
    const decoded = await decompress(bytes, { maxOutputLength: maxDecodedBytes });
    if (this.controller.signal.aborted || this.index?.pack !== index.pack) return;
    const payload = JSON.parse(decoded.toString("utf8"));
    const db = this.open();
    runSqliteTransaction(db, () => {
      if (key.startsWith("m")) replaceModels(db, key, payload);
      else replaceProvider(db, index, key.slice(1), payload);
      db.prepare("INSERT OR REPLACE INTO installed VALUES (?, ?)").run(key, part.hash);
    });
    this.retryAt.delete(key);
    this.installed.set(key, part.hash);
    this.overlay!.clearCaches();
    catalogPartsChanged(this.base);
  }

  close() {
    this.controller.abort();
    this.pending.clear();
    this.overlay?.close();
  }
}
