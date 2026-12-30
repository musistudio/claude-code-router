import { chmodSync, existsSync, lstatSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { AccountGroups } from "@miwu/core/contracts/app";
import { DATADIR } from "@miwu/core/config/constants";
import { createSqliteDatabase, type DatabaseSync } from "@miwu/core/storage/sqlite-native";

// Local to this machine. Never write a login choice into the synced config.
const file = path.join(DATADIR, "native-accounts.sqlite");
let connection: DatabaseSync | undefined;

export function db() {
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
    CREATE TABLE IF NOT EXISTS switch_policy (vendor TEXT PRIMARY KEY, strategy TEXT NOT NULL,
      threshold INTEGER NOT NULL, system_login INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_folders (vendor TEXT PRIMARY KEY, directory TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS account_groups (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, groups_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_pools (project TEXT PRIMARY KEY, group_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pool_events (id TEXT PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pool_checks (id TEXT PRIMARY KEY, until INTEGER NOT NULL, owner TEXT NOT NULL, result TEXT);
    CREATE TABLE IF NOT EXISTS proxy_settings (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, settings TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS proxy_assignments (vendor TEXT NOT NULL, subject TEXT NOT NULL, node TEXT NOT NULL,
      pinned INTEGER NOT NULL, PRIMARY KEY(vendor, subject));
    CREATE TABLE IF NOT EXISTS activity (key TEXT PRIMARY KEY, account TEXT NOT NULL, kind TEXT NOT NULL, pid INTEGER NOT NULL);`);
  connection = sql;
  return sql;
}

export function hasAccountDatabase() {
  return !!connection || existsSync(file);
}

export function poolGroups(): Pick<AccountGroups, "groups" | "revision"> {
  const row = hasAccountDatabase() && db().prepare("SELECT * FROM account_groups WHERE id=1").get();
  return row ? { revision: Number(row.revision), groups: JSON.parse(String(row.groups_json)) } : { revision: 0, groups: [] };
}
