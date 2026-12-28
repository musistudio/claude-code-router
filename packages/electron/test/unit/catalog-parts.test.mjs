import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { findModelCatalogEntry } from "@miwu/core/gateway/model-catalog.ts";
import { catalogDigest, catalogIndexName } from "@miwu/core/models/catalog-database.ts";
import { buildCatalogDatabase } from "@miwu/core/models/catalog-index-worker.ts";
import { discardModelCatalogIndex, modelCatalogCachePath, modelCatalogDatabase, refreshModelCatalog } from "@miwu/core/models/catalog-file.ts";
import { getProviderCatalogModels, getProviderCatalogModelMetadata } from "@miwu/core/providers/model-catalog.ts";
import { getDesktopProviderCatalogModels, installDesktopModelCatalog } from "@miwu/electron/main/model-catalog.ts";

async function until(condition) {
  for (let i = 0; i < 150; i++) {
    if (condition()) return;
    await delay(10);
  }
  assert.fail("catalog update did not finish");
}

test("desktop fetches only used changed ranges and preserves installed data across failures and offline launches", async t => {
  const root = mkdtempSync(join(tmpdir(), "catalog-parts-"));
  const worker = join(__dirname, "../../runtime/catalog-index-worker.js");
  const endpoint = "https://example.invalid/catalog-v1/";
  const keys = ["MIWU_INTERNAL_USER_DATA_DIR", "MIWU_MODEL_CATALOG_URL", "MIWU_MODEL_CATALOG_INDEX_URL", "MIWU_MODEL_CATALOG_PATH", "MIWU_MODELS_JSON_PATH"];
  const old = keys.map(key => process.env[key]);
  const fetch = globalThis.fetch;
  const now = Date.now;
  let time = now();
  t.after(() => {
    discardModelCatalogIndex();
    keys.forEach((key, i) => { if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i]; });
    globalThis.fetch = fetch;
    Date.now = now;
    rmSync(root, { recursive: true, force: true });
  });
  Date.now = () => time;
  for (const key of keys) delete process.env[key];
  process.env.MIWU_INTERNAL_USER_DATA_DIR = root;
  process.env.MIWU_MODEL_CATALOG_URL = "https://example.invalid/models.json";
  const file = modelCatalogCachePath();
  mkdirSync(join(dirname(file), catalogIndexName + ".d"), { recursive: true });
  const model = (name, provider, tokens) => ({
    id: provider + "/" + name, model: name, providers: [provider], limits: { contextTokens: tokens },
    aliases: [provider + "/alias-" + name],
    sourceRecords: [{ provider, model: name, metadata: { reasoningOptions: [{ type: "effort", values: ["low", "max"] }] } }]
  });
  function payload(tokens) {
    return JSON.stringify({ schemaVersion: 2, models: [
      model("alpha", "vendor", tokens), model("unchanged", "constant", 100), model("unused", "other", tokens),
      ...(tokens >= 300 ? [model("added", "new-vendor", tokens)] : [])
    ] });
  }
  writeFileSync(file, payload(100));
  const cache = join(dirname(file), catalogIndexName + ".d", catalogDigest(file) + ".sqlite");
  buildCatalogDatabase(file, cache);
  function release(tokens) {
    const dir = join(root, String(tokens));
    mkdirSync(dir);
    const input = join(dir, "models.json");
    writeFileSync(input, payload(tokens));
    buildCatalogDatabase(input, join(dir, "index.sqlite"), undefined, dir);
    const index = JSON.parse(readFileSync(join(dir, "index.json")));
    return { index, bytes: readFileSync(join(dir, index.pack + ".pack")) };
  }
  let version = release(200);
  let failure;
  const requests = [];
  const validators = [];
  const unexpected = [];
  globalThis.fetch = async (url, { headers }) => {
    if (url === endpoint + "index.json") {
      validators.push(headers["if-none-match"]);
      const etag = '"' + version.index.pack + '"';
      if (headers["if-none-match"] === etag) return new Response(null, { status: 304 });
      return Response.json(version.index, { headers: { etag } });
    }
    if (url !== endpoint + version.index.pack + ".pack") unexpected.push(url);
    requests.push(headers.range);
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(headers.range).map(Number);
    const data = Buffer.from(version.bytes.subarray(a, b + 1));
    if (failure === "corrupt") data[0] ^= 1;
    if (failure === "ignored") return new Response(version.bytes);
    return new Response(data, { status: 206, headers: { "content-range": `bytes ${a}-${b}/${version.bytes.length}` } });
  };
  const refresh = async () => {
    time += 3600001;
    await refreshModelCatalog();
  };
  const lookup = () => findModelCatalogEntry("vendor/alpha")?.limits.contextTokens;
  const provider = { providerIds: ["vendor"] };
  const details = () => getProviderCatalogModelMetadata(provider, "alpha");
  installDesktopModelCatalog(worker);
  assert.equal(lookup(), 100);
  await refresh();
  await until(() => lookup() === 200);
  assert.equal(requests.length, 1);
  assert.equal(findModelCatalogEntry("unchanged").limits.contextTokens, 100);
  assert.deepEqual(getProviderCatalogModels({ providerIds: ["constant"] }).models, ["unchanged"]);
  assert.equal(requests.length, 1);
  for (let i = 0; i < 10; i++) assert.equal(details().contextWindow, 100);
  await until(() => details().contextWindow === 200);
  assert.equal(requests.length, 2);
  assert.deepEqual(details().supportedReasoningLevels.map(item => item.effort), ["low", "max"]);
  assert.deepEqual(structuredClone(getProviderCatalogModels(provider)).modelMetadata.alpha, details());
  await refresh();
  assert.equal(validators[1], '"' + version.index.pack + '"');
  assert.equal(requests.length, 2);

  version = release(300);
  failure = "corrupt";
  await refresh();
  await until(() => requests.length === 4);
  await delay(25);
  assert.equal(lookup(), 200);
  assert.equal(details().contextWindow, 200);
  failure = "ignored";
  time += 61000;
  assert.equal(lookup(), 200);
  await delay(25);
  assert.equal(lookup(), 200);
  failure = undefined;
  time += 61000;
  await until(() => lookup() === 300 && details().contextWindow === 300);
  assert.equal(findModelCatalogEntry("vendor/alias-alpha").limits.contextTokens, 100);
  await until(() => findModelCatalogEntry("vendor/alias-alpha").limits.contextTokens === 300);
  const added = { providerIds: ["new-vendor"] };
  assert.deepEqual(getProviderCatalogModels(added).models, []);
  assert.deepEqual((await getDesktopProviderCatalogModels(added)).models, ["added"]);
  assert.equal(getProviderCatalogModelMetadata(added, "added").contextWindow, 300);
  assert.equal(readFileSync(file, "utf8"), payload(100));
  assert.deepEqual(unexpected, []);

  globalThis.fetch = async () => { throw new Error("offline"); };
  installDesktopModelCatalog(worker);
  assert.ok(modelCatalogDatabase());
  assert.equal(lookup(), 300);
  assert.equal(details().contextWindow, 300);
  assert.equal(findModelCatalogEntry("other/unused").limits.contextTokens, 100);
  assert.deepEqual(getProviderCatalogModels(added).models, ["added"]);
  assert.equal(findModelCatalogEntry("vendor/alias-alpha").limits.contextTokens, 300);
});
