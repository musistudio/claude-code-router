import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { dirname, join } from "node:path";
import { catalogDigest, catalogIndexName, createCatalogTables } from "./catalog-database";
import { createModelCatalogIndexer } from "@miwu/core/gateway/model-catalog";
import {
  addProviderCatalogModel, createProviderCatalogBuilder, createProviderCatalogDetails, finishProviderCatalogDetails
} from "@miwu/core/providers/model-catalog";
import { createSqliteDatabase, runSqliteTransaction, type DatabaseSync } from "@miwu/core/storage/sqlite-native";
import { isModelCatalogPayload } from "./catalog-file";
import { buildCatalogPack } from "./catalog-pack";
import { readCatalogModels } from "./catalog-stream";

// Both paths write the same database format. Only the build tool needs to
// fingerprint the minified copy of the bundled JSON stored by older releases.
export function buildCatalogDatabase(input: string, output: string, digest = catalogDigest(input), packDirectory?: string): void {
  const temporary = `${output}.${randomUUID()}.tmp`;
  try {
    const db = createSqliteDatabase(temporary);
    try {
      db.exec("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-1024");
      runSqliteTransaction(db, () => {
        writeCatalog(db, input, digest);
        if (!parentPort) buildCatalogPack(db, digest, packDirectory);
      });
    } finally {
      db.close();
    }
    renameSync(temporary, output);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function writeCatalog(db: DatabaseSync, input: string, digest: string): void {
  createCatalogTables(db);
  const fingerprint = db.prepare("INSERT OR IGNORE INTO fingerprints VALUES (?)");
  fingerprint.run(digest);
  const model = db.prepare("INSERT INTO models VALUES (?, ?)");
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
  // Keep only names for sorting. Each provider's version of a model (including
  // its prices and reasoning options) is independently addressable on disk.
  const capability = db.prepare("INSERT INTO capabilities VALUES (?, ?, ?)");
  const lists = new Map<string, ReturnType<typeof createProviderCatalogDetails>>();
  const builder = createProviderCatalogBuilder((provider, name, displayName, metadata) => {
    let list = lists.get(provider);
    if (!list) {
      list = createProviderCatalogDetails();
      lists.set(provider, list);
    }
    addProviderCatalogModel(list, name, displayName, undefined);
    if (metadata) capability.run(provider, name, JSON.stringify(metadata));
  });

  const addModel = createModelCatalogIndexer(
    ({ sourceRecords, ...entry }) => model.run(
      JSON.stringify(entry), sourceRecords ? JSON.stringify(sourceRecords) : null
    ).lastInsertRowid,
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

  const provider = db.prepare("INSERT INTO providers VALUES (?, ?, ?)");
  for (const summary of builder.summaries()) {
    const list = finishProviderCatalogDetails(lists.get(summary.provider)!);
    provider.run(summary.provider, JSON.stringify(summary), JSON.stringify(list));
  }
}

if (parentPort && workerData?.catalogInput) {
  buildCatalogDatabase(workerData.catalogInput, workerData.catalogOutput, workerData.digest);
} else if (require.main === module && process.argv[2] === "--build") {
  const source = process.argv[3];
  const directory = process.argv[4];
  buildCatalogDatabase(source, join(directory || dirname(source), catalogIndexName), undefined, directory);
}
