import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("tray skips an empty database and picks up the first usage event", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "miwu-tray-"));
  const previous = process.env.MIWU_INTERNAL_USER_DATA_DIR;
  process.env.MIWU_INTERNAL_USER_DATA_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.MIWU_INTERNAL_USER_DATA_DIR;
    else process.env.MIWU_INTERNAL_USER_DATA_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const { getTodayUsageTokenCount, pollUsageStats, usageStore } = await import("@miwu/core/usage/store.ts");
  assert.equal(await getTodayUsageTokenCount(), 0);
  const first = await pollUsageStats("today", {});
  assert.equal(first.snapshot.totals.totalTokens, 0);
  assert.ok(first.snapshot.series.length);
  assert.equal((await pollUsageStats("today", {}, first.revision)).snapshot, undefined);
  assert.equal((await pollUsageStats("7d", {}, first.revision)).snapshot.range, "7d");
  assert.equal(existsSync(join(dir, "usage.sqlite")), false);
  await usageStore.record({
    createdAt: new Date().toISOString(),
    durationMs: 40,
    method: "POST",
    model: "alpha",
    path: "/v1/messages",
    provider: "alpha",
    requestId: "first",
    statusCode: 200,
    usage: { inputTokens: 4, outputTokens: 3, totalTokens: 7 }
  });
  assert.equal(await getTodayUsageTokenCount(), 7);
  assert.equal((await pollUsageStats("today", {}, first.revision)).snapshot.totals.totalTokens, 7);
});
