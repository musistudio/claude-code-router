import { randomUUID } from "node:crypto";
import { db, hasAccountDatabase } from "./database";
import type { AccountSwitchPolicy, DirectSelection, SchedulerVendor } from "@miwu/core/contracts/app";
import { accountIdPattern } from "@miwu/core/contracts/account-scheduler";
import { runSqliteTransaction, type DatabaseSync } from "@miwu/core/storage/sqlite-native";
import { account } from "./account-home";

export function autoSwitchGeneration(vendor: SchedulerVendor) {
  if (!hasAccountDatabase()) return undefined;
  const value = db().prepare("SELECT generation FROM auto_switch WHERE vendor=?").get(vendorOf(vendor))?.generation;
  return typeof value === "string" ? value : undefined;
}

function isStrategy(value: unknown): value is AccountSwitchPolicy["strategy"] {
  return value === "quota" || value === "earliest-reset" || value === "round-robin";
}

export function switchPolicy(vendor: SchedulerVendor): AccountSwitchPolicy {
  const row = hasAccountDatabase() && db().prepare("SELECT * FROM switch_policy WHERE vendor=?").get(vendorOf(vendor));
  if (!row || !isStrategy(row.strategy)) return { strategy: "quota", threshold: 0 };
  return { strategy: row.strategy, threshold: Number(row.threshold),
    ...(row.system_login === 1 ? { systemLogin: true } : {}) };
}

export function setAutoSwitch(vendor: SchedulerVendor, enabled: boolean, policy?: AccountSwitchPolicy) {
  vendorOf(vendor);
  if (policy !== undefined && (!policy || !isStrategy(policy.strategy) ||
      !Number.isInteger(policy.threshold) || policy.threshold < 0 || policy.threshold >= 100 ||
      (policy.systemLogin !== undefined && (typeof policy.systemLogin !== "boolean" || vendor !== "codex"))))
    throw Error("invalid_switch_policy");
  const sql = db();
  // Keep the legacy enable flag and invalidate in-flight decisions on every policy change.
  runSqliteTransaction(sql, () => {
    if (policy) sql.prepare("INSERT OR REPLACE INTO switch_policy VALUES(?,?,?,?)")
      .run(vendor, policy.strategy, policy.threshold, enabled && policy.systemLogin ? 1 : 0);
    if (enabled) sql.prepare("INSERT OR REPLACE INTO auto_switch VALUES(?,?)").run(vendor, randomUUID());
    else {
      sql.prepare("DELETE FROM auto_switch WHERE vendor=?").run(vendor);
      if (vendor === "codex") {
        sql.prepare("DELETE FROM pool_events").run();
        sql.prepare("UPDATE switch_policy SET system_login=0 WHERE vendor=?").run(vendor);
      }
    }
  });
}

export function accountFolder(vendor: SchedulerVendor) {
  const value = db().prepare("SELECT directory FROM account_folders WHERE vendor=?").get(vendorOf(vendor))?.directory;
  return typeof value === "string" ? value : undefined;
}

export function setAccountFolder(vendor: SchedulerVendor, directory?: string) {
  if (directory) db().prepare("INSERT OR REPLACE INTO account_folders VALUES(?,?)").run(vendorOf(vendor), directory);
  else db().prepare("DELETE FROM account_folders WHERE vendor=?").run(vendorOf(vendor));
}

export function vendorOf(value: unknown): SchedulerVendor {
  if (value !== "claude-code" && value !== "codex") throw Error("invalid_vendor");
  return value;
}

export function enrolled(vendor: SchedulerVendor, id: string) {
  vendorOf(vendor);
  try {
    const login = account(id);
    if (login.vendor === vendor) return login;
  } catch { /* Missing or unreadable accounts must never fall through to another login. */ }
  throw Error("account_missing");
}

function read(sql: DatabaseSync): DirectSelection {
  const defaults: DirectSelection["defaults"] = {};
  for (const row of sql.prepare("SELECT * FROM selection").all()) {
    if (typeof row.account !== "string" || !accountIdPattern.test(row.account)) throw Error("invalid_direct_state");
    defaults[vendorOf(row.vendor)] = row.account;
  }
  return { defaults, revision: Number(sql.prepare("PRAGMA user_version").get()?.user_version) };
}

export function directSelection(): DirectSelection {
  if (!hasAccountDatabase()) return { defaults: {}, revision: 0 };
  const sql = db();
  return runSqliteTransaction(sql, () => read(sql));
}

type Activity = "native" | "gateway" | "edit";
function conflicts(sql: DatabaseSync, id: string, kind: Activity | "select") {
  const rows = sql.prepare("SELECT * FROM activity WHERE account=?").all(id);
  for (const row of rows) {
    if (kind === "select" && row.kind !== "edit") continue;
    if (row.kind === kind && kind !== "edit" && !sql.isTransaction) continue;
    try { process.kill(Number(row.pid), 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") {
        if (sql.isTransaction) sql.prepare("DELETE FROM activity WHERE key=?").run(row.key);
        continue;
      }
    }
    if (row.kind !== kind || kind === "edit") return true;
  }
  return false;
}

export function gatewayBusy(id: string) {
  return hasAccountDatabase() && conflicts(db(), id, "gateway");
}

// The writer publishes its intent before waiting for managed terminals.
// Each launcher owns its row until the native process has actually exited.
export function poolSessionLock(key: string) {
  const writer = "pool-write-" + key;
  const readers = "pool-run-" + key;
  const inUse = () => conflicts(db(), readers, "edit") || conflicts(db(), writer, "edit");
  return {
    inUse,
    // An automatic check must never publish a stop request to a live CLI.
    // Check again under the write lock in case a terminal opened during ranking.
    beginSwitch: (mode: "manual" | "automatic") => runSqliteTransaction(db(), () => {
      if (mode === "automatic" && inUse()) throw Error("pool_in_use");
      return reserveLogin(writer, "edit");
    }, "immediate"),
    changing: () => conflicts(db(), writer, "native"),
    running: () => conflicts(db(), readers, "edit"),
    // A command with input or arguments must finish before a managed switch.
    enter: (interactive: boolean) => reserveLogin(interactive ? readers : writer, "native")
  };
}

// Each process owns its own rows. A crashed CLI cannot permanently lock a
// login. Multiple native windows may share an identity, as can gateway calls.
export function reserveLogin(id: string, kind: Activity, removing = false) {
  const sql = db();
  const key = randomUUID();
  runSqliteTransaction(sql, () => {
    if (removing && Object.values(read(sql).defaults).includes(id)) throw Error("reset_first");
    if (conflicts(sql, id, kind)) throw Error("account_busy");
    sql.prepare("INSERT INTO activity VALUES(?,?,?,?)").run(key, id, kind, process.pid);
  }, "immediate");
  return {
    attach(pid: number) { sql.prepare("UPDATE activity SET pid=? WHERE key=?").run(pid, key); },
    release() { sql.prepare("DELETE FROM activity WHERE key=?").run(key); }
  };
}

export function saveSelection(vendor: SchedulerVendor, id: string | null, revision: number) {
  vendorOf(vendor);
  const sql = db();
  return runSqliteTransaction(sql, () => {
    const state = read(sql);
    if (revision !== state.revision) throw Error("selection_changed");
    if (id !== null) {
      enrolled(vendor, id);
      if (conflicts(sql, id, "select")) throw Error("account_busy");
      sql.prepare("INSERT OR REPLACE INTO selection VALUES(?,?)").run(vendor, id);
    } else sql.prepare("DELETE FROM selection WHERE vendor=?").run(vendor);
    sql.exec("PRAGMA user_version=" + (revision + 1));
    return read(sql);
  }, "immediate");
}
