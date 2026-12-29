import type { AccountQuota, PoolAutoStatus, SchedulerVendor } from "@miwu/core/contracts/app";
import { digest } from "@miwu/core/plugins/built-ins/account-scheduler/strategies";
import { fetchWithSystemProxy } from "@miwu/core/proxy/system-proxy-fetch";
import { accounts, assertSystemHome, home } from "./account-home";
import { manageAccountFolder, readCandidate, readLoginQuota } from "./account-folder";
import { switchSystemAuth, systemAuthDirectory, writeSystemAuth } from "./auth-only";
import { accountFolder, autoSwitchGeneration, setAutoSwitch, vendorOf } from "./state";

type State = PoolAutoStatus["state"];
const status = new Map<SchedulerVendor, PoolAutoStatus>();
const running = new Set<SchedulerVendor>();
let timer: ReturnType<typeof setInterval> | undefined;

export function autoStatus(vendor: SchedulerVendor): PoolAutoStatus {
  const enabled = !!autoSwitchGeneration(vendorOf(vendor));
  return status.get(vendor) ?? { enabled, state: "idle" };
}

export function configureAutoSwitch(vendor: SchedulerVendor, enabled: boolean) {
  vendorOf(vendor);
  if (typeof enabled !== "boolean" || (vendor === "claude-code" && process.platform === "darwin"))
    throw Error("file_auth_required");
  setAutoSwitch(vendor, enabled);
  status.delete(vendor);
  if (enabled && timer) void tick(vendor);
  return autoStatus(vendor);
}

// Every quota window must have capacity. An unavailable reading is never a zero.
function capacity(quota: AccountQuota) {
  if (quota.state !== "ready" || !quota.meters.length) return undefined;
  let remaining = 100;
  for (const meter of quota.meters) {
    if (meter.remaining === undefined || !Number.isFinite(meter.remaining) || meter.remaining > 100 ||
        (meter.resetAt && !(Date.parse(meter.resetAt) > Date.now()))) return undefined;
    remaining = Math.min(remaining, meter.remaining);
  }
  return Math.max(0, remaining);
}

type Source = { directory: string; name: string; id?: string; saved?: string };
type Candidate = Awaited<ReturnType<typeof readCandidate>>;

export async function checkAutoSwitch(vendor: SchedulerVendor, fetchUsage = fetchWithSystemProxy,
  cancelled = () => false): Promise<State> {
  const generation = autoSwitchGeneration(vendor);
  if (!generation || cancelled()) return "idle";
  const system = systemAuthDirectory(vendor);
  const name = vendor === "codex" ? "auth.json" : ".credentials.json";
  assertSystemHome(system);
  const current = await readCandidate(system, name, vendor).catch(() => undefined);
  if (!current || current.auth.OPENAI_API_KEY) return "outside";
  const directory = accountFolder(vendor);
  const valid = () => !cancelled() && autoSwitchGeneration(vendor) === generation && accountFolder(vendor) === directory;
  const sources: Source[] = [];
  let member = false;
  if (directory) {
    const folder = await manageAccountFolder({ action: "pool-list", vendor }, async () => undefined);
    for (const file of folder?.files ?? []) {
      if (file.current) member = true;
      else if (!file.apiKeyOnly) sources.push({ directory, name: file.name, id: file.id });
    }
  }
  for (const saved of accounts()) {
    if (saved.vendor !== vendor) continue;
    try {
      const dir = home(saved.id);
      const identity = vendor === "codex" ? saved.subject : (await readCandidate(dir, name, vendor)).identity;
      if (identity === current.identity) member = true;
      else sources.push({ directory: dir, name, saved: saved.id });
    } catch { /* Ignore a removed login. */ }
  }
  if (!member || !valid()) return "outside";
  const quota = await readLoginQuota(vendor, current.auth, fetchUsage);
  const available = capacity(quota);
  if (available === undefined) return "unknown";
  if (available > 0) return "available";

  const ranked: { source: Source; id: string; score: number; index: number }[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < sources.length && valid()) {
      const index = cursor++;
      const source = sources[index];
      try {
        const item = await readCandidate(source.directory, source.name, vendor);
        if ((source.id && source.id !== item.id) || item.identity === current!.identity) continue;
        const score = capacity(await readLoginQuota(vendor, item.auth, fetchUsage));
        if (score !== undefined && score > 0) ranked.push({ source, id: item.id, score, index });
      } catch { /* One invalid login must not block the rest of the pool. */ }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  let failed = false;
  for (const { source, id } of ranked) {
    if (!valid() || capacity(quota) !== 0) return "idle";
    try {
      const item: Candidate = await readCandidate(source.directory, source.name, vendor);
      if (item.id !== id) continue;
      // Run under the same write lock as manual switching. Do not undo a login
      // change, credential rotation or settings change during the network calls.
      const guard = (previous: string | undefined, next: typeof item.auth) => {
        if (!valid() || capacity(quota) !== 0 || systemAuthDirectory(vendor) !== system ||
            digest(vendor, system, name, previous) !== current.id || digest(next) !== digest(item.auth))
          throw Error("pool_changed");
      };
      if (source.saved) await switchSystemAuth(vendor, source.saved, guard);
      else writeSystemAuth(vendor, item.auth, item.subject, guard);
      return "switched";
    } catch (error) {
      if (error instanceof Error && error.message === "pool_changed") return "idle";
      failed = true;
    }
  }
  return failed ? "failed" : "empty";
}

async function tick(vendor: SchedulerVendor) {
  if (!timer || running.has(vendor)) return;
  running.add(vendor);
  try {
    const generation = autoSwitchGeneration(vendor);
    if (!generation) return;
    const started = timer;
    const previous = status.get(vendor)?.switchedAt;
    status.set(vendor, { enabled: true, state: "checking", switchedAt: previous });
    const state = await checkAutoSwitch(vendor, fetchWithSystemProxy, () => timer !== started);
    if (timer === started && generation === autoSwitchGeneration(vendor)) {
      status.set(vendor, { enabled: true, state, switchedAt: state === "switched" ? new Date().toISOString() : previous });
    }
  } catch {
    status.set(vendor, { enabled: true, state: "failed" });
  } finally { running.delete(vendor); }
}

export function startAutoSwitch() {
  if (timer) return;
  const check = () => {
    void tick("codex");
    if (process.platform !== "darwin") void tick("claude-code");
  };
  timer = setInterval(check, 60000);
  timer.unref();
  check();
}

export function stopAutoSwitch() {
  clearInterval(timer);
  timer = undefined;
}
