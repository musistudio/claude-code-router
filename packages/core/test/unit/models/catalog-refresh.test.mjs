import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { loadModelCatalogPayload, refreshModelCatalog } from "@miwu/core/models/catalog-file.ts";

const launch = promisify(execFile);
const hour = 3_600_000;

async function child() {
  Date.now = () => Number(process.env.MIWU_TEST_CATALOG_TIME);
  await refreshModelCatalog();
  const payload = loadModelCatalogPayload()?.payload;
  assert.ok(payload?.models.length);
  console.log(JSON.stringify(payload.models[0].id));
}

if (process.env.MIWU_TEST_CATALOG_TIME) {
  child().catch(error => { console.error(error); process.exitCode = 1; });
} else test("separate CLI processes share catalog downloads, validators and offline retry deadlines", async t => {
  const home = mkdtempSync(join(tmpdir(), "miwu-refresh-"));
  const file = join(home, "cache", "models.json");
  const state = file + ".refresh.json";
  const requests = [];
  let mode = "initial";
  let time = Date.now();
  const catalog = id => ({ schemaVersion: 2, models: [{
    id, aliases: ["alias"], limits: { contextTokens: 131072 },
    sourceRecords: [{ provider: "demo", metadata: { reasoningOptions: [{ type: "effort", values: ["low", "high"] }] } }]
  }] });
  const server = createServer((req, res) => {
    requests.push(req.headers["if-none-match"]);
    setTimeout(() => {
      if (mode === "offline") return res.destroy();
      if (mode === "bad") return res.end('{"schemaVersion":2,"models":[]}');
      if (mode === "unchanged") return res.writeHead(304).end();
      if (mode === "replaced") {
        writeFileSync(file, JSON.stringify(catalog("other")));
        mode = "repaired";
        return res.writeHead(304).end();
      }
      res.setHeader("etag", 'W/"' + mode + '"');
      res.end(JSON.stringify(catalog(mode)));
    }, 120);
  });
  t.after(() => {
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const env = { ...process.env, MIWU_INTERNAL_USER_DATA_DIR: home,
    MIWU_MODEL_CATALOG_URL: `http://127.0.0.1:${server.address().port}/models.json?key=test-secret` };
  for (const key of ["NODE_TEST_CONTEXT", "MIWU_MODEL_CATALOG_PATH", "MIWU_MODELS_JSON_PATH"]) delete env[key];
  async function batch(expected, count = 1) {
    await Promise.all(Array.from({ length: count }, async () => {
      const { stdout } = await launch(process.execPath, [__filename], {
        env: { ...env, MIWU_TEST_CATALOG_TIME: String(time) }, timeout: 15000
      });
      assert.equal(JSON.parse(stdout), expected);
    }));
  }
  await batch("initial", 8);
  const original = statSync(file).mtimeMs;
  assert.deepEqual(JSON.parse(readFileSync(file)), catalog("initial"));
  assert.doesNotMatch(readFileSync(state, "utf8"), /test-secret/);
  time += hour - 1;
  await batch("initial", 3);
  assert.deepEqual(requests, [undefined]);
  mode = "unchanged";
  time++;
  await batch("initial", 5);
  assert.deepEqual(requests, [undefined, 'W/"initial"']);
  assert.equal(statSync(file).mtimeMs, original);
  time += hour;
  mode = "changed";
  await batch("changed");
  assert.equal(requests.at(-1), 'W/"initial"');
  time += hour;
  mode = "offline";
  await batch("changed", 4);
  assert.equal(requests.length, 4);
  time += 59_999;
  await batch("changed");
  assert.equal(requests.length, 4);
  mode = "bad";
  time++;
  await batch("changed");
  time += 119_999;
  await batch("changed");
  assert.equal(requests.length, 5);
  assert.deepEqual(JSON.parse(readFileSync(file)), catalog("changed"));
  mode = "replaced";
  time++;
  await batch("repaired");
  assert.deepEqual(requests.slice(-2), ['W/"changed"', undefined]);
  mode = "alternate";
  env.MIWU_MODEL_CATALOG_URL += "2";
  await batch("alternate");
  assert.equal(requests.at(-1), undefined);
  rmSync(file);
  mkdirSync(file + ".lock");
  const marker = join(file + ".lock", "abandoned");
  writeFileSync(marker, "");
  utimesSync(marker, 0, 0);
  mode = "restored";
  await batch("restored", 3);
  assert.equal(requests.at(-1), undefined);
  assert.equal(requests.length, 9);
});
