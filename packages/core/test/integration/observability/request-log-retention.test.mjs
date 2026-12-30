import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequestLogRuntime, RequestLogStore } from "@ccr/core/observability/request-log-store.ts";
import { createBetterSqliteDatabase } from "@ccr/core/storage/sqlite-native.ts";

const workerFile = [
  path.resolve(__dirname, "../../../runtime/request-log-worker.js"),
  path.resolve(__dirname, "../../runtime/request-log-worker.js")
].find(existsSync);
assert.ok(workerFile, "compiled request-log-worker.js must exist");

test("request log retention defaults to keeping only the current local day", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-default-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  try {
    await seedRecords(dbFile, ["today", "yesterday", "older"]);
    backdateRecords(dbFile, [
      ["today", localDayAt(0)],
      ["yesterday", localDayAt(-1)],
      ["older", localDayAt(-2)]
    ]);

    const store = new RequestLogStore(dbFile);
    try {
      assert.deepEqual(retainedIds(await store.list({ pageSize: 25 })), ["today"]);
    } finally {
      await store.close();
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("request log retention keeps the configured number of previous local days", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-days-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  try {
    await seedRecords(dbFile, ["today", "day-1", "day-2", "day-3"]);
    backdateRecords(dbFile, [
      ["today", localDayAt(0)],
      ["day-1", localDayAt(-1)],
      ["day-2", localDayAt(-2)],
      ["day-3", localDayAt(-3)]
    ]);

    const store = new RequestLogStore(dbFile, undefined, 2);
    try {
      assert.deepEqual(
        retainedIds(await store.list({ pageSize: 25 })),
        ["day-1", "day-2", "today"]
      );
    } finally {
      await store.close();
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("request log retention keeps rows at the exact cutoff and deletes one millisecond earlier", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-cutoff-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  try {
    await seedRecords(dbFile, ["at-cutoff", "before-cutoff"]);
    const cutoff = localMidnight();
    cutoff.setDate(cutoff.getDate() - 2);
    backdateRecords(dbFile, [
      ["at-cutoff", cutoff],
      ["before-cutoff", new Date(cutoff.getTime() - 1)]
    ]);

    const store = new RequestLogStore(dbFile, undefined, 2);
    try {
      assert.deepEqual(retainedIds(await store.list({ pageSize: 25 })), ["at-cutoff"]);
    } finally {
      await store.close();
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("request log retention deletes sidecar body files with expired rows only", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-bodies-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  const bodyText = (character) => character.repeat(200 * 1024);
  try {
    const seed = new RequestLogStore(dbFile);
    try {
      await seed.record({ ...createRecord("expired"), responseBodyText: bodyText("e") });
      await seed.record({ ...createRecord("retained"), responseBodyText: bodyText("r") });
    } finally {
      await seed.close();
    }

    const database = createBetterSqliteDatabase(dbFile);
    let refs;
    try {
      refs = database.prepare("SELECT request_id, response_body_ref FROM request_logs").all();
    } finally {
      database.close();
    }
    const paths = new Map(refs.map((row) => [
      row.request_id,
      path.join(dir, "request-log-bodies", row.response_body_ref.slice(0, 2), row.response_body_ref)
    ]));
    assert.equal(paths.size, 2);
    for (const filePath of paths.values()) assert.equal(existsSync(filePath), true);
    backdateRecords(dbFile, [
      ["expired", localDayAt(-3)],
      ["retained", localDayAt(-1)]
    ]);

    const store = new RequestLogStore(dbFile, undefined, 2);
    try {
      await store.initialize();
      assert.equal(existsSync(paths.get("expired")), false);
      assert.equal(existsSync(paths.get("retained")), true);
      assert.deepEqual(retainedIds(await store.list({ pageSize: 25 })), ["retained"]);
    } finally {
      await store.close();
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("reducing request log retention prunes on the next operation in the same local day", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-reduce-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  try {
    await seedRecords(dbFile, ["today", "day-1", "day-2", "day-3"]);
    backdateRecords(dbFile, [
      ["today", localDayAt(0)],
      ["day-1", localDayAt(-1)],
      ["day-2", localDayAt(-2)],
      ["day-3", localDayAt(-3)]
    ]);

    const store = new RequestLogStore(dbFile, undefined, 2);
    try {
      assert.deepEqual(
        retainedIds(await store.list({ pageSize: 25 })),
        ["day-1", "day-2", "today"]
      );
      store.setRetentionDays(0);
      assert.deepEqual(retainedIds(await store.list({ pageSize: 25 })), ["today"]);
    } finally {
      await store.close();
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("unknown request log retention deletes no rows and still prunes raw trace events", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-unknown-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  try {
    await seedRecords(dbFile, ["today", "day-1", "day-3"]);
    backdateRecords(dbFile, [
      ["today", localDayAt(0)],
      ["day-1", localDayAt(-1)],
      ["day-3", localDayAt(-3)]
    ]);
    const database = createBetterSqliteDatabase(dbFile);
    try {
      database.prepare(`
        INSERT INTO request_log_raw_trace_events (bundle_id, request_id, processed_at)
        VALUES ('old-bundle', 'old-request', 0)
      `).run();
    } finally {
      database.close();
    }

    const store = new RequestLogStore(dbFile, undefined, null);
    try {
      assert.deepEqual(
        retainedIds(await store.list({ pageSize: 25 })),
        ["day-1", "day-3", "today"]
      );
      const check = createBetterSqliteDatabase(dbFile);
      try {
        const count = check.prepare("SELECT COUNT(*) AS total FROM request_log_raw_trace_events").get();
        assert.equal(Number(count.total), 0);
      } finally {
        check.close();
      }
      store.setRetentionDays(0);
      assert.deepEqual(retainedIds(await store.list({ pageSize: 25 })), ["today"]);
    } finally {
      await store.close();
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("RequestLogRuntime starts both workers with the configured retention and keeps old rows", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-runtime-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  const runtime = createRequestLogRuntime({
    batchMaxItems: 10,
    batchMaxWaitMs: 1,
    dbFile,
    retentionDays: 2,
    workerFile
  });
  try {
    await seedRecords(dbFile, ["today", "day-1", "day-2", "day-3"]);
    backdateRecords(dbFile, [
      ["today", localDayAt(0)],
      ["day-1", localDayAt(-1)],
      ["day-2", localDayAt(-2)],
      ["day-3", localDayAt(-3)]
    ]);

    assert.deepEqual(
      retainedIds(await runtime.list({ pageSize: 25 })),
      ["day-1", "day-2", "today"]
    );
    assert.equal((await runtime.flush({ timeoutMs: 10_000 })).timedOut, false);
    assert.deepEqual(
      retainedIds(await runtime.list({ pageSize: 25 })),
      ["day-1", "day-2", "today"]
    );
  } finally {
    await runtime.close({ timeoutMs: 5_000 });
    rmSync(dir, { force: true, recursive: true });
  }
});

test("RequestLogRuntime with unknown retention keeps old rows until configured", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-runtime-unknown-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  const runtime = createRequestLogRuntime({
    batchMaxItems: 10,
    batchMaxWaitMs: 1,
    dbFile,
    retentionDays: null,
    workerFile
  });
  try {
    await seedRecords(dbFile, ["today", "day-1", "day-3"]);
    backdateRecords(dbFile, [
      ["today", localDayAt(0)],
      ["day-1", localDayAt(-1)],
      ["day-3", localDayAt(-3)]
    ]);

    assert.deepEqual(
      retainedIds(await runtime.list({ pageSize: 25 })),
      ["day-1", "day-3", "today"]
    );
    runtime.setRetentionDays(0);
    assert.deepEqual(retainedIds(await runtime.list({ pageSize: 25 })), ["today"]);
  } finally {
    await runtime.close({ timeoutMs: 5_000 });
    rmSync(dir, { force: true, recursive: true });
  }
});

test("RequestLogRuntime setRetentionDays before any use does not start a worker", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ccr-request-log-retention-no-worker-"));
  const dbFile = path.join(dir, "request-logs.sqlite");
  const startedFile = `${dbFile}.worker-started`;
  const fixture = path.join(dir, "worker.cjs");
  writeFileSync(fixture, `
    const { appendFileSync } = require("node:fs");
    const { parentPort, workerData } = require("node:worker_threads");
    appendFileSync(workerData.dbFile + ".worker-started", workerData.mode + "\\n");
    parentPort?.postMessage({ type: "ready" });
    parentPort?.on("message", (message) => {
      if (message.type === "request") {
        parentPort.postMessage({ requestId: message.requestId, type: "response", result: true });
        if (message.method === "shutdown") parentPort.close();
      } else if (message.type === "batch") {
        parentPort.postMessage({ batchId: message.batchId, type: "ack" });
      }
    });
  `);
  const runtime = createRequestLogRuntime({ dbFile, retentionDays: null, workerFile: fixture });
  try {
    runtime.setRetentionDays(2);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(existsSync(startedFile), false);
  } finally {
    await runtime.close({ timeoutMs: 1_000 });
    try {
      assert.equal(existsSync(startedFile), false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

async function seedRecords(dbFile, requestIds) {
  const store = new RequestLogStore(dbFile);
  try {
    for (const requestId of requestIds) {
      await store.record(createRecord(requestId));
    }
  } finally {
    await store.close();
  }
}

function backdateRecords(dbFile, updates) {
  const database = createBetterSqliteDatabase(dbFile);
  try {
    const update = database.prepare("UPDATE request_logs SET created_at = ? WHERE request_id = ?");
    for (const [requestId, date] of updates) {
      update.run(date.toISOString(), requestId);
    }
  } finally {
    database.close();
  }
}

function retainedIds(page) {
  return page.items.map((item) => item.requestId).sort();
}

function localDayAt(offsetDays) {
  const date = localMidnight();
  date.setDate(date.getDate() + offsetDays);
  date.setHours(12);
  return date;
}

function localMidnight() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function createRecord(requestId) {
  const now = new Date().toISOString();
  return {
    completedAt: now,
    durationMs: 10,
    method: "POST",
    model: "worker-model",
    path: "/v1/messages",
    providerName: "worker-provider",
    requestBody: Buffer.from(JSON.stringify({ model: "worker-model", stream: true })),
    requestHeaders: { "content-type": "application/json" },
    requestId,
    responseBodyText: "{}",
    responseHeaders: { "content-type": "application/json" },
    startedAt: now,
    statusCode: 200,
    url: "http://127.0.0.1:3456/v1/messages"
  };
}
