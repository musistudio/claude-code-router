import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { UsageQueryClient } from "@ccr/core/usage/query-client.ts";
import { UsageStore } from "@ccr/core/usage/store.ts";
import { RequestLogStore } from "@ccr/core/observability/request-log-store.ts";

const workerFile = [
  path.resolve(__dirname, "../../../runtime/query-worker.js"),
  path.resolve(__dirname, "../../runtime/query-worker.js")
].find(existsSync);
assert.ok(workerFile, "compiled usage query worker must exist");

function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-usage-worker-"));
  const dbFile = path.join(dir, "usage.sqlite");
  const requestLogDbFile = path.join(dir, "logs.sqlite");
  const queries = new UsageQueryClient({ dbFile, requestLogDbFile, workerFile });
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

test("desktop snapshots invalidate on log backfill and respect the reset boundary", async (t) => {
  const { queries, requestLogDbFile } = setup(t);
  assert.equal((await queries.getStats("7d")).totals.requestCount, 0);
  const logs = new RequestLogStore(requestLogDbFile);
  const createdAt = new Date(Date.now() - 1000).toISOString();
  await logs.record({
    ...event, requestId: "from-log", providerName: "alpha",
    startedAt: createdAt, completedAt: createdAt,
    requestBody: Buffer.from('{"model":"model"}'), requestHeaders: { "content-type": "application/json" },
    responseBodyText: '{"model":"model","usage":{"input_tokens":15,"output_tokens":5}}',
    responseHeaders: new Headers({ "content-type": "application/json" }),
    url: "http://127.0.0.1:3456/v1/messages"
  });
  await logs.close();
  assert.equal((await queries.getStats("7d")).totals.totalTokens, 20);
  assert.equal((await queries.getStats("7d")).totals.requestCount, 1);
  await queries.resetStatistics();
  assert.equal((await queries.getStats("7d")).totals.requestCount, 0);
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
  t.mock.timers.tick(120000);
  assert.equal((await store.getStats("7d")).totals.requestCount, 1);
  assert.equal((await store.getStats("today")).series.at(-1).totalTokens, 20);
  t.mock.timers.tick(3600000);
  const later = await store.getStats("today");
  assert.equal(later.series.at(-1).totalTokens, 0);
  assert.equal(later.series.at(-2).totalTokens, 20);
});
