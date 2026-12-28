import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readCatalogModels } from "@miwu/core/models/catalog-stream.ts";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "catalog-stream-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "models.json");
}

test("the streaming reader handles nested arrays, escapes, a BOM and split UTF-8 records", t => {
  const file = fixture(t);
  const head = '\uFEFF{"sources":[{"models":[{"id":"nested"}]}],"mo\\u0064els": [';
  const tail = '],"schemaVersion":2,"summary":{"models":42}}';
  const first = { id: "one", sourceRecords: [{ metadata: { label: 'quote" and slash\\ and braces }],{"' } }] };
  const last = { id: "last", other: [["\\", "图", "]"]], long: "模型".repeat(50_000) };
  const body = JSON.stringify(first) + ",\n" + JSON.stringify(last);
  for (const token of ['\\' + '"', "},\n", "图", "模型", "]}"]) {
    const index = body.indexOf(token);
    assert.notEqual(index, -1);
    const offset = Buffer.byteLength(head + body.slice(0, index)) + 1;
    const models = [];
    writeFileSync(file, head + " ".repeat(65536 - offset) + body + tail);
    readCatalogModels(file, model => models.push(model));
    assert.deepEqual(models, [first, last]);
  }
});

test("incomplete and malformed catalogs cannot publish an index even after valid records", t => {
  const file = fixture(t);
  const item = '{"id":"valid"}';
  for (const input of [
    'null', '{}', '{"schemaVersion":2,"models":[]}',
    '{"schemaVersion":1,"models":[' + item + ']}',
    '{"schemaVersion":2,"models":[' + item + '],"models":null}',
    '{"schemaVersion":2,"models":[' + item + '],"schemaVersion":1}',
    '{"models":[' + item + '],"schemaVersion":2} trailing',
    '{"schemaVersion":2,"models":[' + item,
    ...["," + item, item + ",", item + item, item + ",null", item + ",{}", '{"id":1}', '[{}]', '{"id":"bad\\q"}']
      .map(value => '{"schemaVersion":2,"models":[' + value + ']}')
  ]) {
    writeFileSync(file, input);
    assert.throws(() => readCatalogModels(file, () => {}), undefined, input);
  }
  const emitted = [];
  writeFileSync(file, '{"schemaVersion":2,"models":[' + item + ',{"id":"truncated');
  assert.throws(() => readCatalogModels(file, value => emitted.push(value.id)));
  assert.deepEqual(emitted, ["valid"]);
});
