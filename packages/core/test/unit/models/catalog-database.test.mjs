import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findModelCatalogEntry } from "@miwu/core/gateway/model-catalog.ts";
import { catalogDigest, openCatalogDatabase } from "@miwu/core/models/catalog-database.ts";
import { discardModelCatalogIndex, installModelCatalogIndex, modelCatalogDatabase } from "@miwu/core/models/catalog-file.ts";
import { buildCatalogDatabase } from "@miwu/core/models/catalog-index-worker.ts";
import { getCatalogProviderId, getProviderCatalogModelMetadata, getProviderCatalogModels } from "@miwu/core/providers/model-catalog.ts";
import { createSqliteDatabase } from "@miwu/core/storage/sqlite-native.ts";

function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), "miwu-catalog-"));
  const source = join(folder, "models.json");
  const index = join(folder, "models.sqlite");
  const previous = process.env.MIWU_MODEL_CATALOG_PATH;
  process.env.MIWU_MODEL_CATALOG_PATH = source;
  t.after(() => {
    discardModelCatalogIndex();
    if (previous === undefined) delete process.env.MIWU_MODEL_CATALOG_PATH;
    else process.env.MIWU_MODEL_CATALOG_PATH = previous;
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

test("a name list and one model never deserialize other capabilities", t => {
  const { index } = fixture(t);
  const db = createSqliteDatabase(index);
  db.exec("UPDATE capabilities SET body = 'bad-json' WHERE provider = 'one' AND model = 'shared'");
  db.close();
  const provider = { providerIds: ["one"] };
  const database = modelCatalogDatabase();
  assert.ok(database);
  const list = getProviderCatalogModels(provider);
  assert.deepEqual(list.models, ["shared", "unique"]);
  assert.equal(getProviderCatalogModelMetadata(provider, "unique").contextWindow, 12345);
  assert.equal(getProviderCatalogModelMetadata(provider, "absent"), undefined);
  assert.equal(getProviderCatalogModelMetadata({ providerIds: ["two"] }, "shared").contextWindow, 12345);
  assert.equal(modelCatalogDatabase(), database);
  // Only an explicit full export touches the broken row, then JSON fallback
  // supplies the same public result without partial rows.
  assert.equal(structuredClone(list).modelMetadata.shared.contextWindow, 12345);
  assert.equal(modelCatalogDatabase(), undefined);
});

test("per-model and bulk reads preserve distinct prices, reasoning and provider limits", t => {
  const { source, index, payload } = fixture(t);
  for (const [i, item] of payload.models.entries()) {
    item.limits = { contextTokens: 40000 + i, outputTokens: 2000 + i };
    item.capabilities = { imageInput: true, reasoning: true, webSearch: false };
    const record = item.sourceRecords[0];
    record.metadata = { reasoningOptions: [{ type: "effort", values: ["low", i ? "max" : "high"] }] };
    item.pricing = { offers: [{ provider: record.provider, model: record.model, per1MTokens: { input: i + 1 } }] };
  }
  writeFileSync(source, JSON.stringify(payload));
  buildCatalogDatabase(source, index);
  for (const [i, name] of ["one", "two"].entries()) {
    const query = { providerIds: [name] };
    const metadata = getProviderCatalogModelMetadata(query, "shared");
    assert.equal(metadata.contextWindow, 40000 + i);
    assert.equal(metadata.maxOutputTokens, 2000 + i);
    assert.equal(metadata.pricing.inputUsdPerMillionTokens, i + 1);
    assert.deepEqual(metadata.capabilities, { imageInput: true, webSearch: false });
    assert.deepEqual(metadata.supportedReasoningLevels.map(item => item.effort), ["low", i ? "max" : "high"]);
    const list = getProviderCatalogModels(query);
    assert.deepEqual(structuredClone(list).modelMetadata.shared, metadata);
    assert.deepEqual(JSON.parse(JSON.stringify(list)).modelMetadata.shared, metadata);
  }
  assert.ok(modelCatalogDatabase());
});

test("previous desktop indexes support individual lookups while offline", t => {
  const { index } = fixture(t);
  const db = createSqliteDatabase(index);
  db.exec(`
    UPDATE providers SET body = json_set(body, '$.modelMetadata',
      (SELECT json_group_object(model, json(body)) FROM capabilities WHERE provider = providers.name));
    DROP TABLE capabilities;
    PRAGMA user_version = 0;
  `);
  db.close();
  const request = { providerIds: ["one"] };
  assert.equal(getProviderCatalogModelMetadata(request, "shared").contextWindow, 12345);
  assert.equal(getProviderCatalogModels(request).modelMetadata.unique.contextWindow, 12345);
  assert.ok(modelCatalogDatabase());
});
