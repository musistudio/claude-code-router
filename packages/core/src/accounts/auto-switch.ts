import { capacity, rankAvailable } from "./quota-checks";
import { latestPoolEvent, poolGroups } from "./groups";
import type { AccountSwitchPolicy, PoolAutoStatus, SchedulerVendor } from "@miwu/core/contracts/app";
import { digest } from "@miwu/core/plugins/built-ins/account-scheduler/strategies";
import { fetchWithAccountProxy } from "@miwu/core/proxy/system-proxy-fetch";
import { accounts, assertSystemHome, home } from "./account-home";
import { manageAccountFolder, proxySubject, readCandidate, readLoginQuota } from "./account-folder";
import { switchSystemAuth, systemAuthDirectory, systemSessions, writeSystemAuth } from "./auth-only";
import { accountFolder, autoSwitchGeneration, setAutoSwitch, switchPolicy, vendorOf } from "./state";

type State = PoolAutoStatus["state"];
const status = new Map<SchedulerVendor, PoolAutoStatus>();
const running = new Set<SchedulerVendor>();
let timer: ReturnType<typeof setInterval> | undefined;

export function autoStatus(vendor: SchedulerVendor): PoolAutoStatus {
  const enabled = !!autoSwitchGeneration(vendorOf(vendor));
  const policy = switchPolicy(vendor);
  if (vendor === "codex" && enabled && !policy.systemLogin) {
    const lastEvent = latestPoolEvent();
    if (lastEvent) {
      const switched = lastEvent.reason === "quota" || lastEvent.reason === "reconnect";
      const state = switched ? "switched" : lastEvent.reason === "refresh" ? "available" :
        lastEvent.reason === "unknown" || lastEvent.reason === "empty" ? lastEvent.reason : "failed";
      return { enabled, policy, state, lastEvent, switchedAt: switched ? new Date(lastEvent.at).toISOString() : undefined };
    }
  }
  return { state: "idle", ...(enabled && status.get(vendor)), enabled, policy };
}

export function configureAutoSwitch(vendor: SchedulerVendor, enabled: boolean, policy?: AccountSwitchPolicy) {
  vendorOf(vendor);
  if (typeof enabled !== "boolean" || (vendor === "claude-code" && process.platform === "darwin"))
    throw Error("file_auth_required");
  setAutoSwitch(vendor, enabled, policy);
  status.delete(vendor);
  if (enabled && timer) void tick(vendor);
  return autoStatus(vendor);
}

type Source = { directory: string; name: string; id?: string; saved?: string };
type Candidate = Awaited<ReturnType<typeof readCandidate>>;

export async function checkAutoSwitch(vendor: SchedulerVendor, fetchUsage = fetchWithAccountProxy,
  cancelled = () => false, rejectedSubject?: string): Promise<State> {
  const generation = autoSwitchGeneration(vendor);
  if (!generation || cancelled()) return "idle";
  const policy = switchPolicy(vendor);
  const system = systemAuthDirectory(vendor);
  const name = vendor === "codex" ? "auth.json" : ".credentials.json";
  assertSystemHome(system);
  const current = await readCandidate(system, name, vendor).catch(() => undefined);
  if (!current || current.auth.OPENAI_API_KEY) return "outside";
  if (rejectedSubject && current.identity !== rejectedSubject) return "idle";
  const directory = accountFolder(vendor);
  const reserved = new Set(poolGroups().groups.flatMap(g => g.members));
  if (reserved.has(proxySubject(vendor, current.identity))) return "outside";
  const valid = () => !cancelled() && autoSwitchGeneration(vendor) === generation && accountFolder(vendor) === directory;
  const sources: Source[] = [];
  const seen = new Set<string>();
  let nextIndex: number | undefined;
  if (directory) {
    const folder = await manageAccountFolder({ action: "pool-list", vendor }, async () => undefined);
    for (const file of folder?.files ?? []) {
      if (file.current) nextIndex ??= sources.length;
      else if (!file.apiKeyOnly) sources.push({ directory, name: file.name, id: file.id });
    }
  }
  if (nextIndex === undefined) {
    sources.length = 0;
    const savedAccounts = accounts().filter(a => a.vendor === vendor && !reserved.has(a.subject));
    if (policy.strategy === "round-robin") savedAccounts.sort((a, b) => a.label.localeCompare(b.label));
    for (const saved of savedAccounts) {
      try {
        const dir = home(saved.id);
        const identity = vendor === "codex" ? saved.subject : (await readCandidate(dir, name, vendor)).identity;
        if (identity === current.identity) nextIndex ??= sources.length;
        else sources.push({ directory: dir, name, saved: saved.id });
      } catch { /* Ignore a removed login. */ }
    }
  }
  if (nextIndex === undefined || !valid()) return "outside";
  const quota = await readLoginQuota(vendor, current.auth, fetchUsage);
  const available = capacity(quota);
  if (available === undefined) return "unknown";
  if (available > policy.threshold) return "available";
  const stillLow = () => (capacity(quota) ?? Infinity) <= policy.threshold;
  if (!valid()) return "idle";
  // A quiet connection can still mean a running tool or an approval prompt.
  // Leave the login and its proxy alone and recheck quota after the CLI exits.
  if (systemSessions(vendor, system).inUse()) return "waiting";

  const ranked = await rankAvailable(sources, async source => {
    const item = await readCandidate(source.directory, source.name, vendor);
    if (reserved.has(proxySubject(vendor, item.identity))) return;
    if ((source.id && source.id !== item.id) || item.identity === current.identity || seen.has(item.identity)) return;
    seen.add(item.identity);
    source.id = item.id;
    return readLoginQuota(vendor, item.auth, fetchUsage);
  }, valid, policy, nextIndex);
  let failed = false;
  for (const { source, quota: candidate } of ranked) {
    if (!valid() || !stillLow()) return "idle";
    try {
      const item: Candidate = await readCandidate(source.directory, source.name, vendor);
      if (item.id !== source.id) continue;
      // Run under the same write lock as manual switching. Do not undo a login
      // change, credential rotation or settings change during the network calls.
      const guard = (previous: string | undefined, next: typeof item.auth) => {
        if (!valid() || !stillLow() || (capacity(candidate) ?? 0) <= policy.threshold || systemAuthDirectory(vendor) !== system ||
            digest(vendor, system, name, previous) !== current.id || digest(next) !== digest(item.auth))
          throw Error("pool_changed");
      };
      if (source.saved) await switchSystemAuth(vendor, source.saved, { mode: "automatic", guard });
      else await writeSystemAuth(vendor, item.auth, item.subject, { mode: "automatic", guard });
      return "switched";
    } catch (error) {
      if (error instanceof Error && error.message === "pool_in_use") return "waiting";
      if (error instanceof Error && error.message === "pool_changed") return "idle";
      failed = true;
    }
  }
  return failed ? "failed" : "empty";
}

async function tick(vendor: SchedulerVendor) {
  if (!timer || running.has(vendor)) return;
  const started = timer;
  let generation: string | undefined;
  running.add(vendor);
  try {
    generation = autoSwitchGeneration(vendor);
    // Existing Codex users opted into task failover only. Require separate permission for auth.json.
    if (!generation || (vendor === "codex" && !switchPolicy(vendor).systemLogin)) return;
    const previous = status.get(vendor)?.switchedAt;
    status.set(vendor, { enabled: true, state: "checking", switchedAt: previous });
    const state = await checkAutoSwitch(vendor, fetchWithAccountProxy,
      () => timer !== started || generation !== autoSwitchGeneration(vendor));
    if (timer === started && generation === autoSwitchGeneration(vendor)) {
      status.set(vendor, { enabled: true, state, switchedAt: state === "switched" ? new Date().toISOString() : previous });
    }
  } catch {
    if (timer === started && status.get(vendor)?.state === "checking")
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
