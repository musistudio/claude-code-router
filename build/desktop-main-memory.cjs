// Loaded only by benchmark-desktop in diagnostic mode, before the application.
const { basename } = require("node:path");
const { getHeapStatistics } = require("node:v8");
const threads = require("node:worker_threads");
const active = new Map();
const mib = bytes => Math.round(bytes / 1048576 * 1000) / 1000;
const heaps = stats => ({
  heapMiB: mib(stats.used_heap_size), heapCapacityMiB: mib(stats.total_heap_size),
  externalMiB: mib(stats.external_memory), mallocMiB: mib(stats.malloced_memory)
});

threads.Worker = class extends threads.Worker {
  constructor(file, options) {
    super(file, options);
    const name = options?.eval ? "eval" : basename(file instanceof URL ? file.pathname : file);
    active.set(this, { name, mode: options?.workerData?.mode });
    this.once("exit", () => active.delete(this));
  }
};

function stage() {
  return { rssMiB: mib(process.memoryUsage.rss()), ...heaps(getHeapStatistics()) };
}

async function capture() {
  const memory = stage();
  const info = await process.getProcessMemoryInfo();
  const workers = [];
  for (const [worker, details] of active) {
    const stats = await worker.getHeapStatistics?.().catch(() => undefined);
    workers.push({ ...details, ...(stats && heaps(stats)) });
  }
  if (process.platform === "darwin" && process.env.BENCH_VMMAP === "1") {
    const exec = require("node:util").promisify(require("node:child_process").execFile);
    const { stdout } = await exec("/usr/bin/vmmap", ["-summary", String(process.pid)], {timeout: 15000});
    const readMiB = (pattern) => {
      const match = stdout.match(pattern);
      if (!match) throw Error("Unrecognized vmmap footprint");
      return Number(match[1]) * ({ K: 1 / 1024, M: 1, G: 1024 })[match[2]];
    };
    memory.footprintMiB = readMiB(/Physical footprint:\s*([\d.]+)([KMG])/);
    memory.peakFootprintMiB = readMiB(/Physical footprint \(peak\):\s*([\d.]+)([KMG])/);
  }
  return { ...memory, privateMiB: mib(info.private * 1024), sharedMiB: mib(info.shared * 1024), workers };
}

// Connect to this isolate only, without opening an inspector port.
async function collectMainHeap() {
  const { Session } = require("node:inspector");
  const session = new Session();
  session.connect();
  try {
    await new Promise((resolve, reject) => session.post("HeapProfiler.collectGarbage", err =>
      err ? reject(err) : resolve()));
    return stage();
  } finally {
    session.disconnect();
  }
}

module.exports = { stage, capture, collectMainHeap };
