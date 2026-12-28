import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { UsageQueryClient } from "@miwu/core/usage/query-client.ts";
import { UsageStore } from "@miwu/core/usage/store.ts";
import { RequestLogStore } from "@miwu/core/observability/request-log-store.ts";
import { createSqliteDatabase } from "@miwu/core/storage/sqlite-native.ts";

const workerFile = [
  path.resolve(__dirname, "../../../runtime/query-worker.js"),
  path.resolve(__dirname, "../../runtime/query-worker.js")
].find(existsSync);
assert.ok(workerFile, "compiled usage query worker must exist");

function setup(t, options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-usage-worker-"));
  const dbFile = path.join(dir, "usage.sqlite");
  const requestLogDbFile = path.join(dir, "logs.sqlite");
  const queries = new UsageQueryClient({ dbFile, requestLogDbFile, workerFile, ...options });
  t.after(async () => {
    await queries.close();
    rmSync(dir, { force: true, recursive: true });
  });
  return { queries, writer: new UsageStore(dbFile), dbFile, requestLogDbFile };
}

const event = {
  client: "desktop", costUsd: 0, durationMs: 10, method: "POST", model: "model",
  path: "/v1/messages", provider: "alpha", statusCode: 200, usage: { totalTokens: 20 }
};

test("idle usage workers release the connection and never reuse a retired snapshot", { timeout: 10_000 }, async (t) => {
  const { writer, queries } = setup(t, { idleTimeoutMs: 25 });
  assert.equal(queries.worker, undefined);
  await writer.record({ ...event, requestId: "before-idle" });
  const first = await queries.pollStats("7d", {});
  const worker = queries.worker;
  worker.ref();
  await once(worker, "exit");
  assert.equal(queries.worker, undefined);
  await writer.record({ ...event, requestId: "after-idle" });
  const [next, reset, after] = await Promise.all([
    queries.pollStats("7d", {}, first.revision), queries.resetStatistics(), queries.getStats("7d")
  ]);
  assert.notEqual(next.revision, first.revision);
  assert.equal(next.snapshot.totals.requestCount, 2);
  assert.equal(reset.deletedEvents, 2);
  assert.equal(after.totals.requestCount, 0);
});

test("large chart eviction preserves conditional polls, full reads and tray totals", async (t) => {
  const { dbFile, writer } = setup(t);
  const store = new UsageStore(dbFile, { cacheStats: true });
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 4, 12, 10, 30) });
  await writer.record({ ...event, requestId: "first" });
  const database = createSqliteDatabase(dbFile);
  try {
    database.prepare(`
      WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM ids WHERE n < 4200)
      INSERT INTO usage_events(created_at, request_id, method, path, model, provider, total_tokens)
      SELECT ?, 'event' || n, 'POST', '/v1/messages', 'model' || n, 'alpha', 1 FROM ids
    `).run(new Date().toISOString());
  } finally {
    database.close();
  }
  const first = await store.pollStats("7d", {});
  assert.equal(first.snapshot.routeSeries.length, 4201);
  await store.getStats("30d");
  assert.equal(Array.from(store.cache.snapshots.values()).filter(entry => entry.snapshot).length, 1);
  assert.ok(!("snapshot" in await store.pollStats("7d", {}, first.revision)));
  assert.deepEqual(await store.getStats("7d"), first.snapshot);
  t.mock.timers.tick(100_000);
  assert.equal((await store.getMeterSince(new Date(0))).totalTokens, 4220);
  assert.ok(Array.from(store.cache.snapshots.values()).every(entry => !entry.snapshot));
  assert.ok(!("snapshot" in await store.pollStats("7d", {}, first.revision)));
  assert.equal((await store.getStats("7d")).totals.totalTokens, 4220);
});

test("desktop snapshots see gateway writes, separate filters and serialize resets", async (t) => {
  const { writer, queries } = setup(t);
  await writer.record({ ...event, requestId: "one" });
  const first = await queries.getStats("7d");
  assert.equal(first.totals.requestCount, 1);
  assert.equal(first.series.at(-1).totalTokens, 20);
  // Mutating the returned object cannot corrupt the worker's cached copy.
  first.totals.totalTokens = 0;
  assert.equal((await queries.getStats("7d")).totals.totalTokens, 20);
  await writer.record({ ...event, requestId: "two", provider: "beta", usage: { totalTokens: 5 } });
  assert.equal((await queries.getStats("7d")).totals.totalTokens, 25);
  assert.equal((await queries.getStats("7d", { provider: "beta" })).totals.totalTokens, 5);
  assert.equal((await queries.getStats("7d", { model: "beta" })).totals.totalTokens, 0);
  assert.equal((await queries.getTotalsSince(new Date(0))).totalTokens, 25);
  const [before, reset, after] = await Promise.all([
    queries.getStats("7d"), queries.resetStatistics(), queries.getStats("7d")
  ]);
  assert.equal(before.totals.requestCount, 2);
  assert.equal(reset.deletedEvents, 2);
  assert.equal(after.totals.requestCount, 0);
});

test("desktop meters count every attempt, include cache tokens and keep filters separate from full totals", async (t) => {
  const { writer, queries } = setup(t);
  const since = new Date(0);
  const all = { includeProxy: true };
  assert.deepEqual(await queries.getMeterSince(since, all), { requestCount: 0, totalTokens: 0, avgDurationMs: 0 });
  await writer.record({
    ...event, requestId: "retry", statusCode: 429, credentialId: "first",
    usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 4, totalTokens: 15 }
  });
  await writer.record({ ...event, requestId: "retry", durationMs: 15, credentialId: "second" });
  await writer.record({ ...event, provider: "proxy", durationMs: 5, requestId: "proxy" });
  assert.deepEqual(await queries.getMeterSince(since), { requestCount: 2, totalTokens: 41, avgDurationMs: 13 });
  assert.equal((await queries.getMeterSince(since, { provider: "alpha", credential: "first" })).totalTokens, 21);
  assert.deepEqual(await queries.getMeterSince(since, all), { requestCount: 3, totalTokens: 61, avgDurationMs: 10 });
  const totals = await queries.getTotalsSince(since, null, all);
  assert.equal(totals.recoveredRequestCount, 1);
  assert.equal(totals.clientRequestCount, 2);
  assert.deepEqual((await queries.getStats("7d", all)).totals, totals);
  assert.deepEqual(await queries.getMeterSince(since, all), { requestCount: 3, totalTokens: 61, avgDurationMs: 10 });
  await queries.resetStatistics();
  assert.equal((await queries.getMeterSince(since, all)).totalTokens, 0);
});

async function recordRequestLog(requestLogDbFile) {
  const logs = new RequestLogStore(requestLogDbFile);
  const createdAt = new Date(Date.now() - 60_000).toISOString();
  await logs.record({
    ...event, requestId: "from-log", providerName: "alpha",
    startedAt: createdAt, completedAt: createdAt,
    requestBody: Buffer.from('{"model":"model"}'), requestHeaders: { "content-type": "application/json" },
    responseBodyText: '{"model":"model","usage":{"input_tokens":15,"output_tokens":5}}',
    responseHeaders: new Headers({ "content-type": "application/json" }),
    url: "http://127.0.0.1:3456/v1/messages"
  });
  await logs.close();
}

test("desktop snapshots invalidate on log backfill and respect the reset boundary", async (t) => {
  const { queries, requestLogDbFile } = setup(t);
  assert.equal((await queries.getStats("7d")).totals.requestCount, 0);
  await recordRequestLog(requestLogDbFile);
  assert.equal((await queries.getStats("7d")).totals.totalTokens, 20);
  assert.equal((await queries.getStats("7d")).totals.requestCount, 1);
  await queries.resetStatistics();
  assert.equal((await queries.getStats("7d")).totals.requestCount, 0);
});

test("cached backfills recheck wider windows and commits to either database", async (t) => {
  const { queries, dbFile, requestLogDbFile } = setup(t);
  await recordRequestLog(requestLogDbFile);
  const all = new Date(0);
  assert.equal((await queries.getMeterSince(new Date())).totalTokens, 0);
  assert.equal((await queries.getMeterSince(all)).totalTokens, 20);
  assert.equal((await queries.getMeterSince(all)).totalTokens, 20);
  const source = createSqliteDatabase(requestLogDbFile);
  const usage = createSqliteDatabase(dbFile);
  try {
    // A previously scanned record changes without the log count increasing.
    source.exec("UPDATE request_logs SET request_id = 'new', total_tokens = 40");
    assert.equal((await queries.getMeterSince(all)).totalTokens, 60);
    assert.equal((await queries.getMeterSince(all)).totalTokens, 60);
    usage.exec("DELETE FROM usage_events WHERE request_id = 'new'");
    assert.equal((await queries.getMeterSince(all)).totalTokens, 60);
  } finally {
    source.close();
    usage.close();
  }
});

test("cached rolling ranges expire without writes and bucket by local calendar", async (t) => {
  const { dbFile } = setup(t);
  const store = new UsageStore(dbFile, { cacheStats: true });
  const now = new Date(2026, 4, 12, 10, 30);
  t.mock.timers.enable({ apis: ["Date"], now });
  const expiring = new Date(now);
  expiring.setDate(expiring.getDate() - 7);
  expiring.setMinutes(expiring.getMinutes() + 1);
  await store.record({ ...event, requestId: "old", createdAt: expiring.toISOString() });
  await store.record({ ...event, requestId: "current", createdAt: now.toISOString() });
  assert.equal((await store.getStats("7d")).totals.requestCount, 2);
  assert.equal((await store.getMeterSince(expiring)).requestCount, 2);
  t.mock.timers.tick(120000);
  const rolling = await store.getStats("7d");
  assert.equal(rolling.totals.requestCount, 1);
  assert.equal((await store.getMeterSince(new Date(expiring.getTime() + 1))).requestCount, 1);
  assert.equal((await store.getStats("today")).series.at(-1).totalTokens, 20);
  t.mock.timers.tick(3600000);
  const later = await store.getStats("today");
  assert.equal(later.series.at(-1).totalTokens, 0);
  assert.equal(later.series.at(-2).totalTokens, 20);
});

test("conditional polls omit unchanged data only for the same live worker snapshot", async (t) => {
  const { writer, queries } = setup(t);
  await writer.record({ ...event, requestId: "poll-one" });
  const first = await queries.pollStats("7d", {});
  assert.ok(first.revision);
  assert.equal(first.snapshot.totals.requestCount, 1);
  const same = await queries.pollStats("7d", {}, first.revision);
  assert.equal(same.revision, first.revision);
  assert.ok(same.generatedAt >= first.generatedAt);
  assert.ok(!("snapshot" in same));
  const other = await queries.pollStats("7d", { provider: "beta" }, first.revision);
  assert.notEqual(other.revision, first.revision);
  assert.equal(other.snapshot.totals.requestCount, 0);
  assert.equal((await queries.pollStats("30d", {}, first.revision)).snapshot.range, "30d");
  await writer.record({ ...event, requestId: "poll-two" });
  const changed = await queries.pollStats("7d", {}, first.revision);
  assert.notEqual(changed.revision, first.revision);
  assert.equal(changed.snapshot.totals.requestCount, 2);
  await queries.close();
  const restarted = await queries.pollStats("7d", {}, changed.revision);
  assert.notEqual(restarted.revision, changed.revision);
  assert.equal(restarted.snapshot.totals.requestCount, 2);
  await queries.resetStatistics();
  assert.equal((await queries.pollStats("7d", {}, restarted.revision)).snapshot.totals.requestCount, 0);
});
