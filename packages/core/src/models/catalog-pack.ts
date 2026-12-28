import { createHash } from "node:crypto";
import { closeSync, openSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { DatabaseSync } from "@miwu/core/storage/sqlite-native";
import {
  bucketCount, maxDecodedBytes, maxManifestBytes, maxPartBytes, modelBucket, sha256,
  type CatalogManifest, type ModelPart, type ProviderPart
} from "./catalog-shards";

// Only run during packaging or publication. The same deterministic projections
// let a desktop installation skip even the first request for an unchanged shard.
export function buildCatalogPack(db: DatabaseSync, source: string, directory?: string): void {
  const index: CatalogManifest = { version: 1, source, pack: "", bytes: 0, parts: {}, providers: [] };
  const hash = createHash("sha256");
  db.exec("CREATE TABLE bundled_parts (key TEXT PRIMARY KEY, hash TEXT NOT NULL) WITHOUT ROWID");
  const record = db.prepare("INSERT INTO bundled_parts VALUES (?, ?)");
  const pack = directory && join(directory, "catalog.pack");
  const fd = pack ? openSync(pack, "wx") : undefined;
  function emit(key: string, data: ModelPart | ProviderPart) {
    const json = JSON.stringify(data);
    const bytes = gzipSync(json);
    // Normalize the gzip OS byte for reproducible hashes across build hosts.
    bytes[9] = 255;
    if (bytes.length > maxPartBytes || Buffer.byteLength(json) > maxDecodedBytes) throw new Error("Oversize catalog part " + key);
    const part = { offset: index.bytes, size: bytes.length, hash: sha256(bytes) };
    record.run(key, part.hash);
    index.parts[key] = part;
    index.bytes += part.size;
    hash.update(bytes);
    if (fd !== undefined) writeFileSync(fd, bytes);
  }

  try {
    const buckets = new Map<string, Map<number, string[]>>();
    for (let i = 0; i < bucketCount; i++) buckets.set("m" + i, new Map());
    for (const row of db.prepare("SELECT key, model FROM selectors ORDER BY key").iterate()) {
      const key = String(row.key);
      const bucket = buckets.get(modelBucket(key.slice(1)))!;
      const id = Number(row.model);
      const keys = bucket.get(id) ?? [];
      keys.push(key);
      bucket.set(id, keys);
    }
    const model = db.prepare("SELECT body, sources FROM models WHERE rowid = ?");
    for (const [part, bucket] of buckets) {
      const rows: ModelPart = [];
      for (const [id, keys] of bucket) {
        const row = model.get(id)!;
        rows.push({ keys, body: String(row.body), sources: row.sources === null ? null : String(row.sources) });
      }
      emit(part, rows);
    }
    const capabilities = db.prepare("SELECT model, body FROM capabilities WHERE provider = ? ORDER BY rowid");
    for (const row of db.prepare("SELECT name, summary, body FROM providers ORDER BY rowid").iterate()) {
      index.providers.push(JSON.parse(String(row.summary)));
      emit("p" + row.name, {
        body: String(row.body),
        capabilities: capabilities.all(row.name).map(item => ({ model: String(item.model), body: String(item.body) }))
      });
    }
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  if (pack && directory) {
    index.pack = hash.digest("hex");
    const json = JSON.stringify(index);
    if (Buffer.byteLength(json) > maxManifestBytes) throw new Error("Oversize catalog manifest");
    renameSync(pack, join(directory, index.pack + ".pack"));
    writeFileSync(join(directory, "index.json"), json);
  }
}
