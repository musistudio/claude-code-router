import { realpathSync } from "node:fs";
import path from "node:path";
import { poolSelection } from "@miwu/core/contracts/account-pools";
import { configuredScheduler } from "@miwu/core/contracts/account-scheduler";
import type { AppConfig, SchedulerAccount } from "@miwu/core/contracts/app";
import { accounts, cli, home, nativeCommand, readFile, saveFile, snapshot, windowMeter, type Account } from "@miwu/core/accounts/account-home";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { digest } from "./strategies";

export const claudeOverrides = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR", "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_ANTHROPIC_AWS", "CLAUDECODE"];

// This runs *inside the native Claude Code session*. Only numeric usage and
// the error category leave the hook, never transcripts, credentials or paths.
const reporter = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const data = JSON.parse(fs.readFileSync(0, "utf8"));
function save(name, value) {
  const file = path.join(__dirname, name + ".json");
  const tmp = file + "." + process.pid;
  fs.writeFileSync(tmp, JSON.stringify({ time: Date.now(), ...value }), { flag: "wx", mode: 0o600 });
  fs.renameSync(tmp, file);
}
if (data.hook_event_name === "StopFailure") {
  if (data.error === "rate_limit" || data.error === "authentication_failed") save("failure", { error: data.error });
} else if (data.rate_limits) {
  const limits = {}, text = [];
  for (const [key, title] of [["five_hour","5h"], ["seven_day","7d"]]) {
    const w = data.rate_limits[key];
    if (!Number.isFinite(w?.used_percentage)) continue;
    limits[key] = { used: w.used_percentage, reset: Number(w.resets_at) };
    text.push(title + " " + Math.max(0, 100 - Math.ceil(w.used_percentage)) + "% left");
  }
  if (text.length) {
    save("limits", limits);
    console.log(text.join(" · "));
  }
}
`;

export async function claudeIdentity(id: string, subject?: string) {
  return claudeStatusIdentity(id, await nativeCommand("claude-code", id, ["auth", "status", "--json"], undefined, subject));
}

export function claudeStatusIdentity(id: string, output: string) {
  const status = JSON.parse(output);
  if (status.loggedIn !== true || status.authMethod !== "claude.ai" || typeof status.email !== "string" ||
      !status.email || (status.configDirectory && realpathSync(status.configDirectory) !== realpathSync(home(id))))
    throw Error("reauth");
  return { subject: digest("claude", status.orgId, status.email.toLowerCase()), email: status.email };
}

function event(id: string, name: string) {
  try {
    const value = readFile(id, name + ".json");
    if (Number.isSafeInteger(value?.time) && value.time <= Date.now()) return value;
  } catch { /* Optional until the first response. */ }
}

// stream-json may report one window at a time. Keep the other window only
// while it still has a valid reset time and the snapshot is fresh.
export function recordWindows(id: string, info: Record<string, unknown>) {
  const reset = Number(info.resetsAt) * 1000;
  const retryAt = info.status === "rejected" && reset > Date.now() && reset < 8640000000000000 ? reset : undefined;
  const windows = isRecord(info.unifiedWindows) ? info.unifiedWindows : {};
  const limits: Record<string, unknown> = {};
  const previous = event(id, "limits");
  for (const [key, alias] of [["five_hour", "5h"], ["seven_day", "7d"]]) {
    const primary = info.rateLimitType === key || info.rateLimitType === alias;
    const detail = windows[key] ?? windows[alias];
    if (!primary && !isRecord(detail)) continue;
    const value = { ...(primary ? info : {}), ...(isRecord(detail) ? detail : {}) };
    const used = value.status === "rejected" ? 1 : value.utilization;
    if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 1) continue;
    limits[key] = { used: used * 100, reset: Number(value.resetsAt), time: Date.now() };
  }
  if (Object.keys(limits).length) {
    for (const key of ["five_hour", "seven_day"]) {
      const old = previous?.[key];
      const time = old?.time ?? previous?.time;
      if (!limits[key] && time > Date.now() - 90000 && old?.reset * 1000 > Date.now())
        limits[key] = { used: old.used, reset: old.reset, time };
    }
    saveFile(id, "limits.json", { time: Date.now(), ...limits });
  }
  return retryAt;
}

export function claudeStatus(id: string): Pick<SchedulerAccount, "state" | "retryAt" | "snapshot"> {
  const info = event(id, "limits");
  const failure = event(id, "failure");
  const meters = ["five_hour", "seven_day"].flatMap(key => windowMeter(key, key === "five_hour" ? "5h" : "weekly",
    info?.[key]?.used, info?.[key]?.reset));
  const value = info && meters.length ? snapshot("Claude Code", meters, info.time) : undefined;
  const exhausted = meters.filter(m => m.used! >= 100);
  const until = Math.max(0, ...exhausted.map(m => Date.parse(m.resetAt ?? "") || info.time + 300000));
  const explicit = Number.isSafeInteger(failure?.retryAt) && failure.retryAt > failure.time &&
    failure.retryAt < 8640000000000000 ? failure.retryAt : 0;
  const cooldown = failure?.error === "rate_limit" ? explicit || until || failure.time + 300000 : 0;
  const retry = Math.max(until, cooldown);
  if (failure?.error === "authentication_failed" && failure.time >= (info?.time ?? 0)) return { state: "reauth", snapshot: value };
  if (retry > Date.now()) return { state: "limited", retryAt: new Date(retry).toISOString(), snapshot: value };
  return { state: "ready", snapshot: value };
}

export async function checkClaude(entry: Account) {
  try {
    if ((await claudeIdentity(entry.id)).subject === entry.subject) return true;
  } catch { /* Ignore CLI diagnostics. */ }
  return false;
}

export function claudePlan(id: string) {
  const { command, cwd, env, proxy } = cli("claude-code", id);
  const file = path.join(cwd, "quota.cjs");
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const script = process.platform === "win32" ? 'node "' + file + '"' :
    "ELECTRON_RUN_AS_NODE=1 " + quote(process.execPath) + " " + quote(file);
  saveFile(id, "quota.cjs", reporter);
  saveFile(id, "scheduler.json", {
    statusLine: { type: "command", command: script },
    hooks: { StopFailure: [{ matcher: "rate_limit|authentication_failed", hooks: [{ type: "command", command: script }] }] }
  });
  return { command, args: ["--settings", path.join(cwd, "scheduler.json")],
    env: { CLAUDE_CONFIG_DIR: cwd, PATH: env.PATH!, ...proxy } };
}

export class NoClaudeAccount extends Error {}

// Legacy direct launch selects one isolated account without a gateway.
export async function selectClaude(config: AppConfig) {
  const settings = configuredScheduler(config);
  if (!settings) throw Error("Enable account scheduling and save first.");
  const allowed = new Set(poolSelection(config, settings));
  const ranked = accounts().flatMap(entry => {
    if (entry.vendor !== "claude-code" || !allowed.has(entry.id)) return [];
    const { state, snapshot } = claudeStatus(entry.id);
    if (state !== "ready" || (settings.defaultPolicy.strictQuota &&
        (!snapshot || Date.parse(snapshot.nextRefreshAt ?? "") <= Date.now()))) return [];
    const used = snapshot ? Math.max(...snapshot.meters.map(m => m.used!)) : 0;
    if (used >= settings.defaultPolicy.hardUsagePercent) return [];
    return [{ entry, used, last: event(entry.id, "launch")?.time ?? 0 }];
  }).sort((a,b) => a.used - b.used || a.last - b.last);
  for (const { entry } of ranked) {
    if (!await checkClaude(entry)) continue;
    const plan = claudePlan(entry.id);
    saveFile(entry.id, "launch.json", { time: Date.now() });
    return { ...plan, label: entry.label, id: entry.id };
  }
  throw new NoClaudeAccount("No eligible Claude Code account. Check login, usage and saved selections.");
}
