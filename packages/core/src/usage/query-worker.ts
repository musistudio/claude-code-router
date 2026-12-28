import { parentPort, workerData } from "node:worker_threads";
import type { UsageQuery } from "./query-client";
import { UsageStore } from "./store";

const store = new UsageStore(workerData.dbFile, {
  requestLogDbFile: workerData.requestLogDbFile,
  cacheStats: true
});

async function query(request: UsageQuery) {
  switch (request.method) {
    case "getStats": return store.getStats(...request.args);
    case "pollStats": return store.pollStats(...request.args);
    case "getTotalsSince": return store.getTotalsSince(...request.args);
    case "getMeterSince": return store.getMeterSince(...request.args);
    case "resetStatistics": return store.resetStatistics();
  }
}

let queue = Promise.resolve();
parentPort!.on("message", (request: UsageQuery) => {
  queue = queue.then(async () => {
    try {
      parentPort!.postMessage({ id: request.id, result: await query(request) });
    } catch (error) {
      parentPort!.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
    }
  });
});
