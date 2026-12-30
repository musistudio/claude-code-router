import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { UsagePollGate, usageRevision } from "@miwu/core/usage/source-revision.ts";

test("tray revision tracks external SQLite changes, WAL rotation and local midnight", async t => {
  const dir = await mkdtemp(join(tmpdir(), "miwu-usage-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = [join(dir, "usage"), join(dir, "logs")];
  const read = (day = 1) => usageRevision(files, new Date(2026, 0, day, 12));
  const empty = await read();
  assert.ok(empty);
  assert.equal(await read(), empty);
  await writeFile(files[0], "database");
  const before = await read();
  assert.notEqual(before, empty);
  await writeFile(files[1] + "-wal", "new transaction");
  assert.notEqual(await read(), before);
  await rm(files[1] + "-wal");
  assert.equal(await read(), before);
  assert.notEqual(await read(2), before);
});

test("foreground polls sleep only for unchanged files, filters, hour and rolling window", () => {
  const gate = new UsagePollGate();
  const time = new Date("2026-12-30T01:00:00Z");
  const since = "2026-12-29T01:00:00.000Z";
  const oldest = "2026-12-29T01:01:00.000Z";
  gate.remember("24h", "files", "r1", time, since, oldest);
  const later = new Date(time.getTime() + 60_000);
  assert.equal(gate.unchanged("24h", "files", "r1", later, oldest), true);
  assert.equal(gate.unchanged("24h", "files", "r1", later, "2026-12-29T01:01:00.001Z"), false);
  assert.equal(gate.unchanged("24h", "changed", "r1", later, since), false);
  assert.equal(gate.unchanged("24h", undefined, "r1", later, since), false);
  assert.equal(gate.unchanged("24h", "files", undefined, later, since), false);
  assert.equal(gate.unchanged("other", "files", "r1", later, since), false);
  assert.equal(gate.unchanged("24h", "files", "r1", new Date(+time + 300000), since), false);
  gate.remember("24h", "files", "r1", time, since, undefined);
  assert.equal(gate.unchanged("24h", "files", "r1", later, since), false);
});
