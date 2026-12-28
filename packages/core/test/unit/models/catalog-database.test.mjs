import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findModelCatalogEntry } from "@ccr/core/gateway/model-catalog.ts";
import { catalogDigest, openCatalogDatabase } from "@ccr/core/models/catalog-database.ts";
import { discardModelCatalogIndex, installModelCatalogIndex, modelCatalogDatabase } from "@ccr/core/models/catalog-file.ts";
import { buildCatalogDatabase } from "@ccr/core/models/catalog-index-worker.ts";
import { getCatalogProviderId, getProviderCatalogModels } from "@ccr/core/providers/model-catalog.ts";
import { createSqliteDatabase } from "@ccr/core/storage/sqlite-native.ts";

function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), "ccr-catalog-"));
  const source = join(folder, "models.json");
  const index = join(folder, "models.sqlite");
  const previous = process.env.CCR_MODEL_CATALOG_PATH;
  process.env.CCR_MODEL_CATALOG_PATH = source;
  t.after(() => {
    discardModelCatalogIndex();
    if (previous === undefined) delete process.env.CCR_MODEL_CATALOG_PATH;
    else process.env.CCR_MODEL_CATALOG_PATH = previous;
    rmSync(folder, { recursive: true, force: true });
  });
  const model = (provider, name) => ({
    aliases: [provider + "/" + name + "-alt"],
    id: provider + "/" + name, model: name, providers: [provider],
    displayName: "测试 " + name, limits: { contextTokens: 12345 },
    modalities: { input: ["text"], output: ["text"] },
    sourceRecords: [{ provider, model: name, providerName: provider, providerApi: "https://" + provider + ".example/v1" }]
  });
  const payload = { schemaVersion: 2, models: [model("one", "shared"), model("two", "shared"), model("one", "unique")] };
  writeFileSync(source, "\uFEFF" + JSON.stringify(payload, null, 2));
  buildCatalogDatabase(source, index);
  installModelCatalogIndex({
    open: (file, origin) => openCatalogDatabase([index], catalogDigest(file), origin),
    refresh: () => assert.fail("local catalog overrides must stay offline")
  });
  return { source, index, payload };
}

test("desktop lookups preserve aliases, ambiguous short names, provider details and legacy CDN fingerprints", t => {
  const { source, payload } = fixture(t);
  writeFileSync(source, JSON.stringify(payload));
  assert.ok(modelCatalogDatabase());
  assert.equal(findModelCatalogEntry("SHARED"), undefined);
  assert.equal(findModelCatalogEntry("one/SHARED")?.id, "one/shared");
  assert.equal(findModelCatalogEntry("unknown/unique_alt")?.limits.contextTokens, 12345);
  assert.equal(getCatalogProviderId({ baseUrl: "https://one.example/v1" }), "one");
  const result = getProviderCatalogModels({ providerIds: ["one"] });
  assert.equal(result.loadedFrom, source);
  assert.deepEqual(result.models, ["shared", "unique"]);
  assert.equal(result.modelDisplayNames.unique, "测试 unique");
});

test("exact aliases use the last record while repeated short names stay ambiguous across records", t => {
  const { source, index, payload } = fixture(t);
  for (const entry of payload.models) entry.aliases.push("alias/common");
  payload.models[2].aliases.push("alt/UNIQUE");
  writeFileSync(source, JSON.stringify(payload));
  buildCatalogDatabase(source, index);
  assert.ok(modelCatalogDatabase());
  assert.equal(findModelCatalogEntry("alias/common")?.id, "one/unique");
  assert.equal(findModelCatalogEntry("unknown/common"), undefined);
  assert.equal(findModelCatalogEntry("unknown/unique")?.id, "one/unique");
});

test("the desktop index rejects changed source bytes and leaves the last good database on validation failure", t => {
  const { source, index } = fixture(t);
  const digest = catalogDigest(index);
  writeFileSync(source, readFileSync(source, "utf8").replaceAll("unique", "new-id"));
  assert.equal(modelCatalogDatabase(), undefined);
  assert.equal(findModelCatalogEntry("unique"), undefined);
  assert.equal(findModelCatalogEntry("new-id")?.id, "one/new-id");
  writeFileSync(source, '{"schemaVersion":2,"models":[{}]}');
  assert.throws(() => buildCatalogDatabase(source, index), /Invalid model catalog/);
  assert.equal(catalogDigest(index), digest);
});

for (const table of ["models", "providers"]) {
  test("unreadable " + table + " page falls back to JSON for both consumers", t => {
    const { index } = fixture(t);
    const db = createSqliteDatabase(index);
    db.exec("UPDATE " + table + " SET body = 'bad-json'");
    db.close();
    assert.ok(modelCatalogDatabase());
    assert.equal(findModelCatalogEntry("unique")?.id, "one/unique");
    assert.deepEqual(getProviderCatalogModels({ providerIds: ["two"] }).models, ["shared"]);
    assert.equal(modelCatalogDatabase(), undefined);
    assert.equal(findModelCatalogEntry("two/shared")?.limits.contextTokens, 12345);
  });
}
