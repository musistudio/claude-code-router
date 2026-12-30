import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { AccountQuota, AccountSwitchPolicy } from "@miwu/core/contracts/app";
import { db, hasAccountDatabase } from "./database";
import { quotaResetOrder } from "./quota-reset";

const reads = new Map<string, Promise<AccountQuota>>();

// A waiter can cancel its own decision, never another session's quota request.
// Persist only normalized readings, keyed by a digest of the identity, token
// and exit. The deadline bounds the wait if the process holding the job dies.
export function quotaCheck(key: string, share: boolean, read: () => Promise<AccountQuota>) {
  const pending = reads.get(key);
  if (pending) return pending;
  const job = (share && hasAccountDatabase() ? acrossProcesses(key, read) : read()).finally(() => reads.delete(key));
  reads.set(key, job);
  return job;
}

async function acrossProcesses(key: string, read: () => Promise<AccountQuota>) {
  const sql = db();
  const owner = randomUUID();
  const deadline = Date.now() + 8500;
  sql.prepare("DELETE FROM pool_checks WHERE until<=?").run(Date.now());
  while (Date.now() < deadline) {
    const claim = sql.prepare("INSERT INTO pool_checks VALUES(?,?,?,NULL) ON CONFLICT(id) DO UPDATE SET until=excluded.until,owner=excluded.owner,result=NULL WHERE until<=?")
      .run(key, deadline, owner, Date.now());
    if (claim.changes) {
      try {
        const result = await read();
        sql.prepare("UPDATE pool_checks SET until=?,result=? WHERE id=? AND owner=?")
          .run(Date.now() + 1500, JSON.stringify(result), key, owner);
        return result;
      } catch (error) {
        sql.prepare("DELETE FROM pool_checks WHERE id=? AND owner=?").run(key, owner);
        throw error;
      }
    }
    const cached = sql.prepare("SELECT result FROM pool_checks WHERE id=? AND until>?").get(key, Date.now());
    if (cached?.result) return JSON.parse(String(cached.result)) as AccountQuota;
    await delay(60);
  }
  return { state: "unavailable", meters: [] } as AccountQuota;
}

export function capacity(quota: AccountQuota) {
  if (quota.state !== "ready" || !quota.meters.length) return undefined;
  let remaining = 100;
  for (const meter of quota.meters) {
    if (meter.remaining === undefined || !Number.isFinite(meter.remaining) || meter.remaining > 100 ||
        (meter.resetAt && !(Date.parse(meter.resetAt) > Date.now()))) return undefined;
    remaining = Math.min(remaining, meter.remaining);
  }
  return Math.max(0, remaining);
}

// Bound the entire candidate scan, not just the timeout of each HTTP call.
export async function rankAvailable<T>(sources: T[], read: (source: T) => Promise<AccountQuota | undefined>,
  valid: () => boolean, policy: AccountSwitchPolicy, nextIndex: number, timeout = 8500) {
  // Rotate before probing so the time limit also favours the next login.
  if (policy.strategy === "round-robin" && nextIndex > 0)
    sources = [...sources.slice(nextIndex), ...sources.slice(0, nextIndex)];
  const readings: { source: T; quota: AccountQuota; index: number }[] = [];
  let cursor = 0;
  let stopped = false;
  async function worker() {
    while (!stopped && cursor < sources.length && valid()) {
      const index = cursor++;
      const source = sources[index];
      const quota = await read(source).catch(() => undefined);
      if (!stopped && quota) readings.push({ source, quota, index });
    }
  }
  const timer = new AbortController();
  try {
    await Promise.race([Promise.all([worker(), worker(), worker()]), delay(timeout, null, { signal: timer.signal })]);
  } finally {
    stopped = true;
    timer.abort();
  }
  const ranked = readings.flatMap(item => {
    const remaining = capacity(item.quota);
    return remaining !== undefined && remaining > policy.threshold ? [{ ...item, remaining }] : [];
  });
  if (policy.strategy === "round-robin") return ranked.sort((a, b) => a.index - b.index);
  const byReset = policy.strategy === "earliest-reset" ? quotaResetOrder(ranked, item => item.quota.meters) : undefined;
  return ranked.sort((a, b) => byReset?.(a, b) ||
    b.remaining - a.remaining || a.index - b.index);
}
