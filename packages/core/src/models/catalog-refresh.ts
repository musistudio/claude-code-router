import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const refreshIntervalMs = 60 * 60 * 1000;
const lockLifetimeMs = 60_000;
type State = {
  endpoint: string;
  fingerprint?: string;
  etag?: string;
  checked: number;
  failures: number;
};

function retryDelay(failures: number): number {
  return failures ? Math.min(refreshIntervalMs, 60_000 * 2 ** (failures - 1)) : refreshIntervalMs;
}

// Desktop and older CLIs can replace the same file independently. Only reuse
// validators for the exact file we published, without reading it on startup.
async function fingerprint(file: string): Promise<string | undefined> {
  const s = await stat(file, { bigint: true }).catch(() => undefined);
  return s?.isFile() && s.size > 0 ? [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":") : undefined;
}

async function readState(path: string, endpoint: string, current?: string): Promise<State | undefined> {
  try {
    const s: State = JSON.parse(await readFile(path, "utf8"));
    if (s.endpoint === endpoint && s.fingerprint === current && (current || s.failures) &&
        Number.isSafeInteger(s.checked) && s.checked <= Date.now() &&
        Number.isSafeInteger(s.failures) && s.failures >= 0 && s.failures <= 7 &&
        (s.etag === undefined || (typeof s.etag === "string" && !/[\r\n]/.test(s.etag)))) return s;
  } catch {
    // Missing or damaged metadata never prevents a refresh.
  }
  return undefined;
}

async function publish(path: string, data: string): Promise<void> {
  const tmp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(tmp, data, { flag: "wx", mode: 0o600 });
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
}

// A unique marker prevents an expired owner from deleting a successor's lock.
// Never recursively remove the directory: rmdir fails if a new marker exists.
async function acquire(dir: string): Promise<(() => Promise<void>) | undefined> {
  const owner = join(dir, `${process.pid}-${randomUUID()}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await mkdir(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const [marker] = await readdir(dir).catch(() => []);
      const path = marker ? join(dir, marker) : dir;
      const info = await stat(path).catch(() => undefined);
      if (info && new Date().getTime() - info.mtimeMs < lockLifetimeMs) {
        const pid = Number(marker?.split("-")[0]);
        if (Number.isSafeInteger(pid) && pid > 0) {
          try {
            process.kill(pid, 0);
            return;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") return;
          }
        } else {
          return;
        }
      }
      if (marker) await rm(path, { force: true });
      await rmdir(dir).catch(() => {});
      continue;
    }
    await writeFile(owner, "", { flag: "wx" });
    return async () => {
      await rm(owner, { force: true });
      await rmdir(dir).catch(() => {});
    };
  }
}

async function update(file: string, endpoint: string, url: string, previous: State | undefined, valid: (value: unknown) => boolean): Promise<State> {
  const request = (etag?: string) => fetch(url, {
    headers: { accept: "application/json", ...(etag && { "if-none-match": etag }) },
    signal: AbortSignal.timeout(10_000)
  });
  const etag = previous?.fingerprint && previous.etag;
  let response = await request(etag);
  if (response.status === 304) {
    if (etag && previous && await fingerprint(file) === previous.fingerprint) {
      return { ...previous, etag: response.headers.get("etag") || etag, checked: Date.now(), failures: 0 };
    }
    response = await request();
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  const body = await response.text();
  if (!valid(JSON.parse(body))) throw new Error("Invalid model catalog (expected schemaVersion 2 and non-empty model records)");
  await publish(file, body);
  return {
    endpoint, fingerprint: await fingerprint(file), etag: response.headers.get("etag") || undefined,
    checked: Date.now(), failures: 0
  };
}

export async function refreshCatalogFile(file: string, url: string, valid: (payload: unknown) => boolean) {
  const endpoint = createHash("sha256").update(url).digest("hex");
  const metadata = file + ".refresh.json";
  const lock = file + ".lock";
  const started = performance.now();
  for (;;) {
    const current = await fingerprint(file);
    const state = await readState(metadata, endpoint, current);
    if (state) {
      const next = state.checked + retryDelay(state.failures);
      if (Date.now() < next) return { current, next };
    }
    if (!current) await mkdir(dirname(file), { recursive: true });
    const release = await acquire(lock);
    if (!release) {
      // Bound the wait even if another process was killed during a request.
      if (performance.now() - started > (current ? 500 : 11_000)) {
        return { current, next: Date.now() + 5000 };
      }
      await delay(75 + Math.random() * 50);
      continue;
    }
    try {
      // Another writer may have finished between the first read and mkdir.
      const before = await fingerprint(file);
      const previous = await readState(metadata, endpoint, before);
      if (previous && Date.now() < previous.checked + retryDelay(previous.failures)) {
        return { current: before, next: previous.checked + retryDelay(previous.failures) };
      }
      let result: State;
      try {
        result = await update(file, endpoint, url, previous, valid);
      } catch (error) {
        result = { ...previous, endpoint, fingerprint: before, checked: Date.now(), failures: Math.min(7, (previous?.failures ?? 0) + 1) };
        console.warn(`[models] CDN refresh failed; using available local catalog: ${error instanceof Error ? error.message : String(error)}`);
      }
      await publish(metadata, JSON.stringify(result));
      return { current: result.fingerprint, next: result.checked + retryDelay(result.failures) };
    } finally {
      await release();
    }
  }
}
