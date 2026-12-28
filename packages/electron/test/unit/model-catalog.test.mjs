import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findModelCatalogEntry, modelCatalogReasoningEffortConfig } from "@miwu/core/gateway/model-catalog.ts";
import {
  discardModelCatalogIndex, modelCatalogCachePath, modelCatalogDatabase, modelCatalogRevision, refreshModelCatalog
} from "@miwu/core/models/catalog-file.ts";
import { getProviderCatalogModels, getProviderCatalogModelMetadata } from "@miwu/core/providers/model-catalog.ts";
import { installDesktopModelCatalog } from "@miwu/electron/main/model-catalog.ts";

test("desktop CDN refresh revalidates the actual file and publishes only complete indexes", async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-electron-catalog-"));
  const keys = ["MIWU_INTERNAL_USER_DATA_DIR", "MIWU_MODEL_CATALOG_URL", "MIWU_MODEL_CATALOG_PATH", "MIWU_MODELS_JSON_PATH"];
  const env = keys.map(key => process.env[key]);
  const now = Date.now;
  const fetch = globalThis.fetch;
  t.after(() => {
    discardModelCatalogIndex();
    keys.forEach((key, i) => { if (env[i] === undefined) delete process.env[key]; else process.env[key] = env[i]; });
    Date.now = now;
    globalThis.fetch = fetch;
    rmSync(root, { recursive: true, force: true });
  });
  delete process.env.MIWU_MODEL_CATALOG_PATH;
  delete process.env.MIWU_MODELS_JSON_PATH;
  process.env.MIWU_INTERNAL_USER_DATA_DIR = root;
  process.env.MIWU_MODEL_CATALOG_URL = "https://example.invalid/models";
  installDesktopModelCatalog(join(__dirname, "../../runtime/catalog-index-worker.js"));
  let time = now();
  Date.now = () => time;
  const file = modelCatalogCachePath();
  const requests = [];
  let id = "first";
  globalThis.fetch = async (_, { headers }) => {
    const etag = headers["if-none-match"];
    requests.push(etag);
    if (etag === '"' + id + '"') return new Response(null, { status: 304 });
    const body = JSON.stringify({ schemaVersion: 2, models: [{
      id, model: id, limits: { contextTokens: 555 },
      modalities: { input: ["text"], output: ["text"] },
      sourceRecords: [{ provider: "fixture", model: id, metadata: {
        reasoningOptions: [{ type: "effort", values: ["low", id === "first" ? "high" : "max"] }]
      } }]
    }] });
    return new Response(body, { headers: { etag: '"' + id + '"' } });
  };
  const refresh = async () => {
    time += 3_600_001;
    await Promise.all([refreshModelCatalog(), refreshModelCatalog()]);
  };
  await refresh();
  assert.ok(modelCatalogDatabase());
  assert.equal(findModelCatalogEntry("first")?.limits.contextTokens, 555);
  assert.equal(getProviderCatalogModels({ name: "fixture" }).loadedFrom, process.env.MIWU_MODEL_CATALOG_URL);
  const revision = modelCatalogRevision();
  await refresh();
  assert.equal(modelCatalogRevision(), revision);
  assert.deepEqual(requests, [undefined, '"first"']);

  writeFileSync(file, "overwritten");
  await refresh();
  assert.deepEqual(requests.slice(-2), ['"first"', undefined]);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).models[0].id, "first");
  const snapshot = findModelCatalogEntry("first");
  const provider = { name: "fixture" };
  assert.equal(getProviderCatalogModelMetadata(provider, "first").contextWindow, 555);
  id = "second";
  await refresh();
  assert.equal(findModelCatalogEntry("first"), undefined);
  assert.equal(getProviderCatalogModelMetadata(provider, "first"), undefined);
  assert.deepEqual(modelCatalogReasoningEffortConfig(snapshot, "fixture").efforts, ["low", "high"]);
  const current = findModelCatalogEntry("second");
  // The gateway normalizes max to xhigh. The provider and original records
  // expose the provider's spelling.
  assert.deepEqual(modelCatalogReasoningEffortConfig(current, "fixture").efforts, ["low", "xhigh"]);
  assert.deepEqual(current.sourceRecords[0].metadata.reasoningOptions[0].values, ["low", "max"]);
  assert.deepEqual(getProviderCatalogModelMetadata(provider, "second").supportedReasoningLevels.map(x => x.effort),
    ["low", "max"]);
  assert.deepEqual(structuredClone(getProviderCatalogModels(provider)).modelMetadata.second,
    getProviderCatalogModelMetadata(provider, "second"));
  assert.deepEqual(getProviderCatalogModels({ name: "fixture" }).models, ["second"]);
  const good = readFileSync(file, "utf8");
  const goodRevision = modelCatalogRevision();
  for (const body of [
    '{"schemaVersion":2,"models":[]}',
    '{"schemaVersion":2,"models":[{"id":"partial"},{"id":"truncated',
    '{"schemaVersion":1,"models":[{"id":"partial"}]}'
  ]) {
    globalThis.fetch = async () => new Response(body);
    await refresh();
    assert.equal(modelCatalogRevision(), goodRevision);
    assert.equal(readFileSync(file, "utf8"), good);
    assert.equal(findModelCatalogEntry("second")?.limits.contextTokens, 555);
    assert.equal(findModelCatalogEntry("partial"), undefined);
    assert.deepEqual(getProviderCatalogModels({ name: "fixture" }).models, ["second"]);
  }
});
