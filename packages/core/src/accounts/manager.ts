import { autoStatus, configureAutoSwitch } from "./auto-switch";
import { digest } from "@miwu/core/plugins/built-ins/account-scheduler/strategies";
import { directSelection, enrolled, reserveLogin, saveSelection } from "./state";
import { manageAccountFolder, nativeLoginIdentity, readFolderQuota, readLoginQuota } from "./account-folder";
import { switchSystemAuth, validateFileAuth } from "./auth-only";
import { chooseDirect } from "./direct";
import { checkConnection } from "./connection";
import { readCodexLocalModelCatalog } from "@miwu/core/agents/local-providers/codex";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import type { AppConfig, SchedulerAccount, SchedulerAccountRequest, SchedulerAccountResult } from "@miwu/core/contracts/app";
import { configuredScheduler } from "@miwu/core/contracts/account-scheduler";
import { launchProfileTerminal } from "@miwu/core/profiles/terminal";
import { account, accounts, home, nativeCommand, readFile, saveFile } from "./account-home";
import { checkClaude, claudeOverrides, claudeIdentity, claudePlan, claudeStatus } from "@miwu/core/plugins/built-ins/account-scheduler/claude-account";
import { clearCodexStatus, codexIdentity, codexStatus, readCodexQuota, withAccountLock } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account";

type Login = NonNullable<SchedulerAccountResult["login"]>;
let login: Login | undefined;
let controller: AbortController | undefined;
const invalidClaude = new Set<string>();

async function list(poolVendor?: SchedulerAccount["vendor"]): Promise<SchedulerAccount[]> {
  const active = poolVendor && await nativeLoginIdentity(poolVendor);
  return accounts().map(({ id, vendor, label, subject }) => {
    let email: string | undefined;
    let current = false;
    if (poolVendor === vendor) {
      try {
        if (vendor === "codex") {
          const identity = codexIdentity(id);
          if (identity.subject === subject) {
            email = identity.email;
            current = subject === active;
          }
        } else {
          const auth = readFile(id, ".credentials.json");
          current = digest(vendor, auth.claudeAiOauth.accessToken) === active;
          const saved = readFile(id, "account.json").email;
          if (typeof saved === "string" && saved.includes("@")) email = saved;
        }
      } catch { /* Missing credentials remain visible for reauthorization. */ }
    }
    const status = vendor === "codex" ? codexStatus(id) : claudeStatus(id);
    return { id, vendor, label, email, current, ...status,
      ...(invalidClaude.has(id) ? { state: "reauth" as const } : {}) };
  }).sort((a,b) => a.label.localeCompare(b.label));
}

function labelFor(alias: string | undefined, email: string, vendor: string) {
  return (alias?.trim() || email || vendor).replace(/[\x00-\x1f\x7f]/g, "").slice(0, 64);
}

const storeArg = 'cli_auth_credentials_store="file"';

async function completeLogin(job: Login, request: Extract<SchedulerAccountRequest, { action: "login" }>, signal: AbortSignal) {
  const { id, vendor } = job;
  const codex = vendor === "codex";
  const existing = request.id ? account(request.id) : undefined;
  const reuse = existing && !codex;
  const dir = home(id, !reuse);
  let keep = !!reuse;
  try {
    await nativeCommand(vendor, id, codex ? ["-c", storeArg, "login"] : ["auth", "login", "--claudeai"], signal);
    signal.throwIfAborted();
    const identity = codex ? codexIdentity(id) : await claudeIdentity(id);
    signal.throwIfAborted();
    if (existing && existing.subject !== identity.subject) {
      if (reuse) invalidClaude.add(id);
      throw Error("different_account");
    }
    const duplicate = accounts().find(a => a.subject === identity.subject && a.id !== id);
    if (duplicate && !codex) throw Error("already_added");
    if (duplicate && !existing) {
      job.id = duplicate.id;
      job.state = "done";
      return;
    }
    const target = existing;
    const key = target?.id ?? id;
    await withAccountLock(key, async () => {
      signal.throwIfAborted();
      if (target && account(key).subject !== identity.subject) throw Error("different_account");
      if (codex && key !== id) saveFile(key, "auth.json", readFile(id, "auth.json"));
      const label = labelFor(request.label || target?.label, identity.email, vendor);
      saveFile(key, "account.json", { vendor, label, email: identity.email, subject: identity.subject });
      if (reuse) rmSync(path.join(dir, "failure.json"), { force: true });
      invalidClaude.delete(key);
      clearCodexStatus(key);
      keep = key === id;
      job.id = key;
      job.state = "done";
    });
  } finally {
    if (!keep) {
      if (!codex && await claudeIdentity(id).catch(() => undefined))
        await nativeCommand(vendor, id, ["auth", "logout"]).catch(() => {});
      // Only a new, uncommitted login directory can reach this cleanup.
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

function beginLogin(request: Extract<SchedulerAccountRequest, { action: "login" }>) {
  if (login?.state === "pending") throw Error("login_pending");
  const { vendor, id, label } = request;
  if ((vendor !== "codex" && vendor !== "claude-code") || (label != null && typeof label !== "string") ||
      (id !== undefined && account(id).vendor !== vendor)) throw Error("Invalid login");
  const job: Login = { vendor, id: vendor === "claude-code" && id ? id : randomUUID(), state: "pending" };
  const mutation = id ? reserveLogin(id, "edit") : undefined;
  login = job;
  controller = new AbortController();
  const { signal } = controller;
  void completeLogin(job, request, signal).finally(() => mutation?.release()).then(() => {
    if (vendor === "codex" && !request.directOnly && job.state === "done")
      void readCodexQuota(job.id, true).catch(() => {});
  }).catch(error => {
    if (signal.aborted) { if (login === job) login = undefined; return; }
    job.state = "failed";
    job.error = ["cli_missing", "different_account", "already_added"].includes(error?.message) ? error.message : "login_failed";
  });
}

export async function manageSchedulerAccounts(request: SchedulerAccountRequest, readConfig: () => Promise<AppConfig>,
  desktop?: { command: string; pickAccountFolder?: () => Promise<string | undefined>; launch: (args: string[]) => Promise<unknown> }): Promise<SchedulerAccountResult> {
  let launched: string | undefined;
  let check: SchedulerAccountResult["check"];
  switch (request?.action) {
    case "auto-status":
    case "auto-switch":
      if (!desktop?.pickAccountFolder) throw Error("desktop_required");
      return { accounts: [], auto: request.action === "auto-status"
        ? autoStatus(request.vendor) : configureAutoSwitch(request.vendor, request.enabled) };
    case "login-quota": {
      const entry = enrolled(request.vendor, request.id);
      const auth = readFile(entry.id, entry.vendor === "codex" ? "auth.json" : ".credentials.json");
      const subject = validateFileAuth(entry.vendor, auth);
      if (entry.vendor === "codex" && subject !== entry.subject) throw Error("reauth");
      return { accounts: [], quota: await readLoginQuota(entry.vendor, auth) };
    }
    case "pool-quota":
      if (!desktop?.pickAccountFolder) throw Error("desktop_required");
      return { accounts: [], quota: await readFolderQuota(request) };
    case "pool-pick":
    case "pool-clear":
    case "pool-list":
    case "pool-switch":
      if (!desktop?.pickAccountFolder) throw Error("desktop_required");
      return { accounts: [], folder: await manageAccountFolder(request, desktop.pickAccountFolder) };
    case "list": break;
    case "check": check = checkConnection(request.vendor, request.id, [], process.env.HOME || process.cwd()); break;
    case "switch-auth":
      if (request.confirm !== true) throw Error("confirmation_required");
      if (login?.state === "pending") throw Error("login_pending");
      await switchSystemAuth(request.vendor, request.id);
      break;
    case "use":
      if (!Number.isSafeInteger(request.revision)) throw Error("selection_changed");
      await chooseDirect(request.vendor, request.id, request.revision);
      break;
    case "reset": saveSelection(request.vendor, null, request.revision); break;
    case "direct": {
      if (!desktop) throw Error("desktop_required");
      const entry = enrolled(request.vendor, request.id);
      if (request.usage && entry.vendor !== "claude-code") throw Error("invalid_vendor");
      await desktop.launch(["account", "run", entry.vendor === "codex" ? "codex" : "claude", "--account", entry.id,
        ...(request.usage ? ["--", "/usage"] : [])]);
      launched = entry.label;
      break;
    }
    case "login": beginLogin(request); break;
    case "cancel":
      if (login?.state === "pending" && login.id === request.id) controller?.abort();
      break;
    case "refresh": {
      if (login?.state === "pending" && login.id === request.id) throw Error("login_pending");
      const entry = account(request.id);
      if (entry.vendor === "codex") await readCodexQuota(entry.id, true);
      else if (await checkClaude(entry)) invalidClaude.delete(entry.id);
      else invalidClaude.add(entry.id);
      break;
    }
    case "logout": {
      if (login?.state === "pending") throw Error("login_pending");
      const { id, vendor } = account(request.id);
      const config = await readConfig();
      if (configuredScheduler(config)?.claudeAccounts?.includes(id) ||
          config.Providers.some(p => p.credentials?.some(c => c.authRef === (vendor === "codex" ? "codex:" : "claude:") + id && c.enabled !== false)))
        throw Error("pause_first");
      const mutation = reserveLogin(id, "edit", true);
      try { await withAccountLock(id, async () => {
        if (vendor === "claude-code") await nativeCommand(vendor, id, ["auth", "logout"]);
        else rmSync(path.join(home(id), "auth.json"), { force: true });
        // Retain native conversation history. Remove only MIWU's membership.
        rmSync(path.join(home(id), "account.json"), { force: true });
        clearCodexStatus(id);
        invalidClaude.delete(id);
        if (login?.id === id) login = undefined;
      }); } finally { mutation.release(); }
      break;
    }
    case "claude-usage": {
      const entry = account(request.id);
      if (entry.vendor !== "claude-code" || !await checkClaude(entry)) throw Error("reauth");
      const plan = claudePlan(entry.id);
      await launchProfileTerminal({ ...plan, args: [...plan.args, "/usage"], unset: claudeOverrides });
      launched = entry.label;
      break;
    }
    default: throw Error("Invalid account action");
  }
  return { fileAuthVendors: process.platform === "darwin" ? ["codex"] : ["codex", "claude-code"],
    accounts: await list(request.action === "list" ? request.poolVendor : request.action === "switch-auth" ? request.vendor : undefined), login: login && { ...login }, launched, check,
    direct: directSelection(), shellCommand: desktop?.command,
    codexModels: readCodexLocalModelCatalog().models.slice(0, 24) };
}
