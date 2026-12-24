import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { UsageStore } from "./store";

type QueryMethod = "getStats" | "getTotalsSince" | "resetStatistics";
type Result<M extends QueryMethod> = Awaited<ReturnType<UsageStore[M]>>;
export type UsageQuery = {
  [M in QueryMethod]: { id: number; method: M; args: Parameters<UsageStore[M]> }
}[QueryMethod];
type Reply = { id: number; result: Result<QueryMethod> } | { id: number; error: string };

type Options = { dbFile: string; requestLogDbFile?: string; workerFile?: string };

// One lazy worker keeps the SQLite connection warm and serializes resets with
// dashboard, tray and account reads. Never replay a reset after a worker exit.
export class UsageQueryClient implements Pick<UsageStore, QueryMethod> {
  private worker?: Worker;
  private nextId = 0;
  private readonly pending = new Map<number, (reply: Reply) => void>();

  constructor(private readonly options: Options) {}

  getStats(...args: Parameters<UsageStore["getStats"]>) {
    return this.request("getStats", args);
  }

  getTotalsSince(...args: Parameters<UsageStore["getTotalsSince"]>) {
    return this.request("getTotalsSince", args);
  }

  resetStatistics() {
    return this.request("resetStatistics", []);
  }

  async close(): Promise<void> {
    await this.worker?.terminate();
  }

  private request<M extends QueryMethod>(method: M, args: Parameters<UsageStore[M]>): Promise<Result<M>> {
    return new Promise((resolve, reject) => {
      const worker = this.worker ??= this.start();
      const id = ++this.nextId;
      worker.postMessage({ id, method, args });
      this.pending.set(id, (reply) => {
        if ("error" in reply) reject(new Error(reply.error));
        else resolve(reply.result as Result<M>);
      });
      worker.ref();
    });
  }

  private start(): Worker {
    const { dbFile, requestLogDbFile, workerFile } = this.options;
    const worker = new Worker(workerFile ?? join(__dirname, "query-worker.js"), {
      workerData: { dbFile, requestLogDbFile }
    });
    const fail = (error: Error) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      for (const [id, respond] of this.pending) respond({ id, error: error.message });
      this.pending.clear();
    };
    worker.on("message", (reply: Reply) => {
      if (this.worker !== worker) return;
      this.pending.get(reply.id)?.(reply);
      this.pending.delete(reply.id);
      if (!this.pending.size) worker.unref();
    });
    worker.once("error", fail);
    worker.once("exit", (code) => fail(new Error(`Usage query worker exited (${code})`)));
    worker.unref();
    return worker;
  }
}
