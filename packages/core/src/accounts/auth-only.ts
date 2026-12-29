import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { SchedulerVendor } from "@miwu/core/contracts/app";
import { claudeIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/claude-account";
import { codexAuthIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account";
import { assertSystemHome, home, readFile } from "./account-home";
import { checkConnection, requireDirect } from "./connection";
import { enrolled, reserveLogin } from "./state";

function privateWrite(file: string, content: string) {
  const temp = path.join(path.dirname(file), randomUUID() + ".tmp");
  try {
    writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function checkTarget(file: string, directory = false) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return false;
  if ((directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1 || stat.size > 131072) ||
      (process.getuid && (stat.uid !== process.getuid() || (directory && (stat.mode & 0o022)))))
    throw Error("unsafe_auth_path");
  return true;
}

export function parseCredentials(text: string) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch { /* JSON errors can include fragments of the credential file. */ }
  throw Error("unsafe_auth_path");
}

function currentCodexLogin(existing: Parameters<typeof codexAuthIdentity>[0] & { OPENAI_API_KEY?: string; auth_mode?: string; last_refresh?: string }, subject: string, refreshed?: string) {
  if (existing.OPENAI_API_KEY || (existing.auth_mode && existing.auth_mode !== "chatgpt")) return false;
  try {
    return codexAuthIdentity(existing).subject === subject &&
      Date.parse(existing.last_refresh ?? "") > (Date.parse(refreshed ?? "") || 0);
  } catch { return false; }
}

// Switch only the native file store. No profile apply, shell selection or gateway startup.
type SwitchGuard = (previous: string | undefined, next: ReturnType<typeof parseCredentials>) => void;

export async function switchSystemAuth(vendor: SchedulerVendor, id: string, guard?: SwitchGuard) {
  const entry = enrolled(vendor, id);
  const name = vendor === "codex" ? "auth.json" : ".credentials.json";
  const login = reserveLogin(id, "edit");
  try {
    if (vendor === "claude-code") {
      if (process.platform === "darwin" || !lstatSync(path.join(home(id), name), { throwIfNoEntry: false }))
        throw Error("file_auth_required");
      if ((await claudeIdentity(id)).subject !== entry.subject) throw Error("reauth");
    }
    const auth = readFile(id, name);
    const subject = validateFileAuth(vendor, auth);
    if (vendor === "codex" && subject !== entry.subject) throw Error("reauth");
    writeSystemAuth(vendor, auth, subject, guard);
  } finally { login.release(); }
}

export function validateFileAuth(vendor: SchedulerVendor, auth: ReturnType<typeof parseCredentials>) {
  if (vendor === "codex") {
    if (auth?.OPENAI_API_KEY) {
      if (typeof auth.OPENAI_API_KEY !== "string" || !auth.OPENAI_API_KEY.trim() || auth.tokens ||
          (auth.auth_mode && auth.auth_mode !== "apikey")) throw Error("reauth");
      return undefined;
    }
    if (auth?.auth_mode && auth.auth_mode !== "chatgpt") throw Error("reauth");
    return codexAuthIdentity(auth).subject;
  }
  if (process.platform === "darwin") throw Error("file_auth_required");
  if (typeof auth?.claudeAiOauth?.accessToken !== "string" || !auth.claudeAiOauth.accessToken.trim()) throw Error("reauth");
}

export function systemAuthDirectory(vendor: SchedulerVendor) {
  const codex = vendor === "codex";
  return path.resolve((codex ? process.env.CODEX_HOME : process.env.CLAUDE_CONFIG_DIR) ||
    path.join(homedir(), codex ? ".codex" : ".claude"));
}

export function writeSystemAuth(vendor: SchedulerVendor, auth: ReturnType<typeof parseCredentials>, subject?: string, guard?: SwitchGuard) {
  const codex = vendor === "codex";
  const dir = systemAuthDirectory(vendor);
  const name = codex ? "auth.json" : ".credentials.json";
  const target = path.join(dir, name);
  const lock = reserveLogin("system-auth-" + vendor, "edit");
  try {
    assertSystemHome(dir);
    requireDirect(checkConnection(vendor, undefined, [], homedir(), { ...process.env,
      [codex ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"]: dir }, true));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    checkTarget(dir, true);
    const previous = checkTarget(target) ? readFileSync(target, "utf8") : undefined;
    guard?.(previous, auth);
    const existing = previous ? parseCredentials(previous) : {};
    // A native session may already have rotated this login since the last switch.
    if (codex && subject && currentCodexLogin(existing, subject, auth.last_refresh)) return;
    if (!codex) {
      auth = { ...existing, claudeAiOauth: auth.claudeAiOauth };
    }
    const content = JSON.stringify(auth, null, 2) + "\n";
    if (previous === content) return;
    if (previous !== undefined) {
      const backup = target + ".miwu-previous";
      checkTarget(backup);
      privateWrite(backup, previous);
    }
    privateWrite(target, content);
  } finally { lock.release(); }
}
