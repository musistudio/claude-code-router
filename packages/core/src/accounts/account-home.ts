import { accountProxy, hasProxyPool, proxyEnvironment } from "./proxy";
import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DATADIR } from "@miwu/core/config/constants";
import { accountIdPattern } from "@miwu/core/contracts/account-scheduler";
import type { ProviderAccountMeter, ProviderAccountSnapshot, SchedulerVendor } from "@miwu/core/contracts/app";

export type Account = { id: string; vendor: SchedulerVendor; label: string; subject: string };
const root = path.join(DATADIR, "account-scheduler");

// An inherited override from a native child must never turn a system login
// command into a mutation of a managed account.
export function assertSystemHome(dir: string) {
  if (!existsSync(root)) return;
  let parent = path.resolve(dir);
  while (!existsSync(parent) && path.dirname(parent) !== parent) parent = path.dirname(parent);
  const relative = path.relative(realpathSync(root), realpathSync(parent));
  if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep))
    throw Error("use_account_manager");
}

export function home(id: string, create = false) {
  if (typeof id !== "string" || !accountIdPattern.test(id)) throw Error("Invalid account ID");
  const dir = path.join(root, id);
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  const owner = process.getuid?.();
  const privateDir = (file: string) => {
    const stat = lstatSync(file);
    return stat.isDirectory() && (owner === undefined || (stat.uid === owner && !(stat.mode & 0o022)));
  };
  if (!privateDir(root)) throw Error("Invalid account storage");
  if (create) mkdirSync(dir, { mode: 0o700 });
  if (!privateDir(dir)) throw Error("Invalid account directory");
  return dir;
}

export function readFile(id: string, name: string) {
  const file = path.join(home(id), name);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid()) || stat.size > 131072) throw Error("Invalid account file");
  if (process.platform !== "win32" && (stat.mode & 0o077)) chmodSync(file, 0o600);
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch { throw Error("Unreadable account file"); }
}

export function saveFile(id: string, name: string, data: unknown) {
  const dir = home(id);
  const temp = path.join(dir, randomUUID() + ".tmp");
  writeFileSync(temp, typeof data === "string" ? data : JSON.stringify(data), { flag: "wx", mode: 0o600 });
  renameSync(temp, path.join(dir, name));
}

export function account(id: string): Account {
  const { vendor, label, subject } = readFile(id, "account.json");
  if ((vendor !== "codex" && vendor !== "claude-code") || typeof label !== "string" || !/^[a-f0-9]{64}$/.test(subject))
    throw Error("Invalid local account");
  return { id, vendor, label, subject };
}

export function accounts() {
  if (!existsSync(root) || !lstatSync(root).isDirectory()) return [];
  return readdirSync(root).flatMap(id => {
    try { return [account(id)]; } catch { return []; }
  });
}

// Start a clean native client. In particular, do not inherit a MIWU profile's
// provider, token helpers, API keys, alternative endpoints or config paths.
export function nativeClient(vendor: SchedulerVendor | "pi") {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && /^(home|user|logname|lang|lc_\w+|tmp(dir)?|temp|systemroot|windir|appdata|localappdata|userprofile|programfiles|pathext|comspec|term|shell|display|wayland_display|xdg_runtime_dir|dbus_session_bus_address|https?_proxy|all_proxy|no_proxy)$/i.test(k)) env[k] = v;
  }
  const nvm = path.join(homedir(), ".nvm", "versions", "node");
  const versions = existsSync(nvm) ? readdirSync(nvm).filter(v => /^v\d+\.\d+\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true })).map(v => path.join(nvm, v, "bin")) : [];
  const dirs = [...(process.env.PATH || "").split(path.delimiter), path.join(homedir(), ".local", "bin"),
    ...(process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin", ...versions])].filter(d => path.isAbsolute(d));
  env.PATH = dirs.join(path.delimiter);
  const name = (vendor === "claude-code" ? "claude" : vendor) + (process.platform === "win32" ? ".exe" : "");
  const command = dirs.map(d => path.join(d, name)).find(file => existsSync(file));
  if (!command) throw Error("cli_missing");
  return { command, env };
}

export function loginProxyUrl(vendor: SchedulerVendor, id: string, subject?: string) {
  if (!hasProxyPool(vendor)) return;
  return accountProxy(vendor, subject ?? account(id).subject)?.url;
}

export function cli(vendor: SchedulerVendor, id: string, subject?: string) {
  const cwd = home(id);
  const { command, env } = nativeClient(vendor);
  env[vendor === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] = cwd;
  const proxy = proxyEnvironment(loginProxyUrl(vendor, id, subject));
  Object.assign(env, proxy);
  return { command, cwd, env, proxy };
}

export function nativeCommand(vendor: SchedulerVendor, id: string, args: string[], signal?: AbortSignal, subject?: string) {
  const { command, cwd, env } = cli(vendor, id, subject);
  return new Promise<string>((resolve, reject) => {
    const child = execFile(command, args, { cwd, env, windowsHide: true, timeout: signal ? 300000 : 15000,
      maxBuffer: 256 * 1024, signal }, (error, stdout) => {
      // CLI diagnostics may contain an OAuth URL or a one-time code.
      if (error) reject(Error("cli_failed"));
      else resolve(stdout);
    });
    child.stdin?.end();
  });
}

export function appServer(id: string) {
  const { command, cwd, env } = cli("codex", id);
  return spawn(command, ["app-server", "-c", 'cli_auth_credentials_store="file"'],
    { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
}

export function windowMeter(id: string, window: string, used: unknown, reset: unknown): ProviderAccountMeter[] {
  if (typeof used !== "number" || !Number.isFinite(used) || used < 0) return [];
  const time = typeof reset === "number" && reset > 0 && reset < 1e11 ? reset * 1000 : 0;
  if (time && time <= Date.now()) return [];
  return [{ id, label: window, window, used, remaining: Math.max(0, 100 - used), limit: 100, unit: "%", kind: "quota",
    ...(time ? { resetAt: new Date(time).toISOString() } : {}) }];
}

export function snapshot(provider: string, meters: ProviderAccountMeter[], time = Date.now(), ttl = 90000): ProviderAccountSnapshot {
  const used = Math.max(0, ...meters.map(m => m.used ?? 0));
  return { provider, meters, source: "plugin", status: !meters.length ? "error" : used >= 100 ? "critical" : used >= 90 ? "warning" : "ok",
    updatedAt: new Date(time).toISOString(), nextRefreshAt: new Date(time + ttl).toISOString() };
}
