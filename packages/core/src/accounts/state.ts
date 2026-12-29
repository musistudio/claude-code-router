import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DATADIR } from "@miwu/core/config/constants";
import type { DirectSelection, SchedulerVendor } from "@miwu/core/contracts/app";
import { accountIdPattern } from "@miwu/core/contracts/account-scheduler";
import { createSqliteDatabase, runSqliteTransaction, type DatabaseSync } from "@miwu/core/storage/sqlite-native";
import { account } from "./account-home";

// Local to this machine. Never write a login choice into the synced config.
const file = path.join(DATADIR, "native-accounts.sqlite");
let connection: DatabaseSync | undefined;

function db() {
  if (connection) return connection;
  mkdirSync(DATADIR, { recursive: true, mode: 0o700 });
  if (existsSync(file)) {
    const s = lstatSync(file);
    if (!s.isFile() || s.nlink !== 1 || (process.getuid && s.uid !== process.getuid())) throw Error("invalid_direct_state");
  }
  const sql = createSqliteDatabase(file);
  if (process.platform !== "win32") chmodSync(file, 0o600);
  sql.exec(`CREATE TABLE IF NOT EXISTS selection (vendor TEXT PRIMARY KEY, account TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS auto_switch (vendor TEXT PRIMARY KEY, generation TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS account_folders (vendor TEXT PRIMARY KEY, directory TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS activity (key TEXT PRIMARY KEY, account TEXT NOT NULL, kind TEXT NOT NULL, pid INTEGER NOT NULL);`);
  connection = sql;
  return sql;
}

export function autoSwitchGeneration(vendor: SchedulerVendor) {
  if (!connection && !existsSync(file)) return undefined;
  const value = db().prepare("SELECT generation FROM auto_switch WHERE vendor=?").get(vendorOf(vendor))?.generation;
  return typeof value === "string" ? value : undefined;
}

export function setAutoSwitch(vendor: SchedulerVendor, enabled: boolean) {
  if (enabled) db().prepare("INSERT OR REPLACE INTO auto_switch VALUES(?,?)").run(vendorOf(vendor), randomUUID());
  else db().prepare("DELETE FROM auto_switch WHERE vendor=?").run(vendorOf(vendor));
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
  if (!existsSync(file) && !connection) return { defaults: {}, revision: 0 };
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
  return !!(connection || existsSync(file)) && conflicts(db(), id, "gateway");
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
