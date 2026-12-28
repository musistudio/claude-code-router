import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { dirname, join } from "node:path";
import { catalogDigest, catalogIndexName } from "./catalog-database";
import { createModelCatalogIndexer } from "@ccr/core/gateway/model-catalog";
import {
  addProviderCatalogModel, createProviderCatalogBuilder, createProviderCatalogDetails, finishProviderCatalogDetails
} from "@ccr/core/providers/model-catalog";
import { createSqliteDatabase, runSqliteTransaction, type DatabaseSync } from "@ccr/core/storage/sqlite-native";
import { isModelCatalogPayload } from "./catalog-file";
import { readCatalogModels } from "./catalog-stream";

// Both paths write the same database format. Only the build tool needs to
// fingerprint the minified copy of the bundled JSON stored by older releases.
export function buildCatalogDatabase(input: string, output: string, digest = catalogDigest(input)): void {
  const temporary = `${output}.${randomUUID()}.tmp`;
  try {
    const db = createSqliteDatabase(temporary);
    try {
      db.exec("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-1024; PRAGMA temp_store=FILE");
      runSqliteTransaction(db, () => writeCatalog(db, input, digest));
    } finally {
      db.close();
    }
    renameSync(temporary, output);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function writeCatalog(db: DatabaseSync, input: string, digest: string): void {
  db.exec(`
    CREATE TABLE fingerprints (digest TEXT PRIMARY KEY) WITHOUT ROWID;
    CREATE TABLE selectors (key TEXT PRIMARY KEY, model INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE models (body TEXT NOT NULL);
    CREATE TABLE providers (name TEXT UNIQUE NOT NULL, summary TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TEMP TABLE listings (provider TEXT, seq INTEGER, model TEXT, displayName TEXT, metadata TEXT,
      PRIMARY KEY(provider, seq)) WITHOUT ROWID;
    PRAGMA temp.cache_size=-512;
  `);
  const fingerprint = db.prepare("INSERT OR IGNORE INTO fingerprints VALUES (?)");
  fingerprint.run(digest);
  const model = db.prepare("INSERT INTO models VALUES (?)");
  // Exact aliases use the last matching record. A short name shared by
  // different records stays ambiguous even if it occurs a third time.
  const exact = db.prepare(`
    INSERT INTO selectors VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET model = excluded.model WHERE model <> excluded.model
  `);
  const short = db.prepare(`
    INSERT INTO selectors VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET model = 0 WHERE model <> excluded.model AND model <> 0
  `);
  const listing = db.prepare("INSERT INTO listings VALUES (?, ?, ?, ?, ?)");
  let seq = 0;
  const builder = createProviderCatalogBuilder((provider, name, displayName, metadata) => {
    listing.run(provider, seq++, name, displayName ?? null, metadata ? JSON.stringify(metadata) : null);
  });

  const addModel = createModelCatalogIndexer(
    entry => model.run(JSON.stringify(entry)).lastInsertRowid,
    (key, id) => exact.run("e" + key, id),
    (key, id) => short.run("s" + key, id)
  );
  function add(item: unknown) {
    addModel(item);
    builder.add(item);
  }

  if (parentPort) {
    readCatalogModels(input, add);
  } else {
    const payload = JSON.parse(readFileSync(input, "utf8").replace(/^\uFEFF/, ""));
    if (!isModelCatalogPayload(payload)) throw new Error("Invalid model catalog");
    fingerprint.run(createHash("sha256").update(JSON.stringify(payload)).digest("hex"));
    for (const item of payload.models) add(item);
  }
  db.exec("DELETE FROM selectors WHERE model = 0");

  // Group on disk, keeping at most one provider's result in JS. A provider
  // query can still fetch its sorted list with one statement, as before.
  const rows = db.prepare("SELECT model, displayName, metadata FROM listings WHERE provider = ? ORDER BY seq");
  const provider = db.prepare("INSERT INTO providers VALUES (?, ?, ?)");
  for (const summary of builder.summaries()) {
    const details = createProviderCatalogDetails();
    for (const row of rows.iterate(summary.provider)) {
      addProviderCatalogModel(details, String(row.model), row.displayName === null ? undefined : String(row.displayName),
        row.metadata === null ? undefined : JSON.parse(String(row.metadata)));
    }
    provider.run(summary.provider, JSON.stringify(summary), JSON.stringify(finishProviderCatalogDetails(details)));
  }
}

if (parentPort && workerData?.catalogInput) {
  buildCatalogDatabase(workerData.catalogInput, workerData.catalogOutput, workerData.digest);
} else if (require.main === module && process.argv[2] === "--build") {
  const source = process.argv[3];
  buildCatalogDatabase(source, join(dirname(source), catalogIndexName));
}
