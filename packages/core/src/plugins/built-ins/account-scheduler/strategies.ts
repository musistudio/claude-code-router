import { createHash } from "node:crypto";
import { quotaResetOrder } from "@miwu/core/accounts/quota-reset";
import type { ProviderAccountSnapshot } from "@miwu/core/contracts/app";
import type { SchedulerPolicy } from "@miwu/core/contracts/account-scheduler";

export const digest = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function affinityKey(policy: SchedulerPolicy, target: string, headers: Record<string, string>,
  body: Record<string, unknown>, sessionId?: string) {
  if (policy.affinity === "off") return;
  const session = sessionId || headers.session_id || headers["x-claude-code-session-id"] ||
    headers["x-opencode-session"] || body.prompt_cache_key;
  if (typeof session !== "string" || !session.trim()) return;
  let turn: unknown;
  if (policy.affinity === "turn") {
    const messages = body.messages ?? body.input ?? body.contents;
    if (typeof messages === "string") turn = messages;
    if (Array.isArray(messages)) {
      for (let i = messages.length - 1; i >= 0; --i) {
        const message = messages[i];
        if (message?.role !== "user") continue;
        const content = message.content ?? message.parts;
        if (Array.isArray(content) && content.every(item => item?.type === "tool_result" || item?.functionResponse)) continue;
        turn = [i, content];
        break;
      }
    }
    if (!turn) return;
  }
  return digest(target, headers["x-auth-api-key-id"], headers["user-agent"], headers["x-agent-id"], session, turn);
}

export class Weights {
  private readonly current = new Map<string, number>();

  // Return a reversible delta. A cancelled preparation must not undo parallel reservations.
  order<T extends { id: string; weight: number }>(key: string, entries: T[]) {
    const slot = (id: string) => JSON.stringify([key, id]);
    const score = (e: T) => (this.current.get(slot(e.id)) ?? 0) + e.weight;
    return {
      ranked: [...entries].sort((a, b) => score(b) - score(a)),
      charge: (winner: T) => {
        const total = entries.reduce((n, e) => n + e.weight, 0);
        const apply = (sign: number) => {
          for (const e of entries) {
            const k = slot(e.id);
            this.current.set(k, (this.current.get(k) ?? 0) + sign * (e.weight - (e === winner ? total : 0)));
          }
        };
        apply(1);
        return () => apply(-1);
      }
    };
  }
}

export function quota(snapshot: ProviderAccountSnapshot | undefined, policy: SchedulerPolicy, now: number) {
  const updated = Date.parse(snapshot?.updatedAt ?? "");
  const refresh = Date.parse(snapshot?.nextRefreshAt ?? "") || updated + 300000;
  const fresh = refresh > now && updated <= now && snapshot?.status !== "error" && snapshot?.status !== "unsupported";
  const meters = (snapshot?.meters ?? []).filter(m => m.source !== "local-estimate" &&
    snapshot?.source !== "local-estimate" && !(Date.parse(m.resetAt ?? "") <= now));
  const values = meters.flatMap(m => {
    if (!m.limit || m.limit <= 0 || (m.used == null && m.remaining == null)) return [];
    const percent = 100 * (m.used ?? (m.limit - m.remaining!)) / m.limit;
    const reset = Date.parse(m.resetAt ?? "");
    return Number.isFinite(percent) ? [{ percent, reset, resetAt: m.resetAt, window: m.window, unit: m.unit }] : [];
  });
  const known = fresh && values.length > 0;
  const usage = Math.max(0, ...values.map(v => v.percent));
  const near = usage >= policy.hardUsagePercent - 5;
  const hard = usage >= policy.hardUsagePercent || meters.some(m => m.remaining != null && m.remaining <= 0);
  const blocked = fresh ? hard || (policy.strictQuota && !known) : policy.strictQuota;
  const critical = usage >= 98;
  const constrained = values.some(m => m.percent >= 90 && (policy.strategy === "usage" || m.window !== "weekly"));
  // Earliest reset has no soft usage demotion. Hard caps and near-cap
  // concurrency limits still apply before ranking.
  const tier = !known ? 1 : policy.strategy === "earliest-reset" ? 0 : critical ? 3 : constrained ? 2 : 0;
  const resetMeters = known && policy.strategy === "earliest-reset" ? values : [];
  const timed = values.filter(v => v.reset > now);
  const length = (window?: string) => ({ weekly: 168, monthly: 720, daily: 24, "5h": 5 }[window ?? ""] ?? 0);
  timed.sort((a, b) => length(b.window) - length(a.window) || b.reset - a.reset);
  const resets = timed.map(v => Math.floor(v.reset / 3600000));
  const unit = timed[0]?.unit;
  const pace = timed.length && timed.length === values.length && timed.every(v => v.unit === unit)
    ? Math.min(...timed.map(v => (100 - v.percent) / ((v.reset - now) / 3600000))) : undefined;
  return { blocked, near: known && near, usage: known ? usage : 0, tier, resets, resetMeters, pace, unit, updated, fresh };
}

export type Rank = {
  priority: number; weight: number; utilization: number; recent: number;
  quota: ReturnType<typeof quota>; speed?: number;
};
export function rank<T extends Rank>(entries: T[], strategy: SchedulerPolicy["strategy"]) {
  const first = Math.min(...entries.map(e => e.priority));
  let pool = entries.filter(e => e.priority === first);
  if (strategy === "priority") {
    const spill = pool.every(e => e.utilization >= 0.8);
    if (spill) pool = entries.slice();
    return pool.sort((a, b) => a.utilization - b.utilization || a.priority - b.priority || b.weight - a.weight);
  }
  if (strategy === "weighted") return pool;
  if (strategy === "fastest") return pool.sort((a, b) => (a.speed ?? 0) - (b.speed ?? 0) || a.recent - b.recent);
  const known = pool.filter(e => e.quota.tier !== 1);
  const pace = strategy === "pace" && known.every(e => e.quota.pace !== undefined && e.quota.unit === known[0]?.quota.unit);
  const byReset = strategy === "earliest-reset" ? quotaResetOrder(pool, e => e.quota.resetMeters) : undefined;
  const smart = !byReset && strategy !== "usage" && known.every(e => e.quota.resets.length > 0);
  return pool.sort((a, b) => {
    const x = a.quota, y = b.quota;
    return x.tier - y.tier || byReset?.(a, b) ||
      (pace && x.pace !== undefined && y.pace !== undefined ? Math.round(y.pace * 10) - Math.round(x.pace * 10) : 0) ||
      (smart ? x.resets[0] - y.resets[0] || (x.resets[1] ?? Infinity) - (y.resets[1] ?? Infinity) : 0) ||
      x.usage - y.usage || a.utilization - b.utilization || a.recent - b.recent;
  });
}
