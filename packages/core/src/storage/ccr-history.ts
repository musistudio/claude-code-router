import { constants } from "node:fs";
import { chmod, copyFile, link, lstat, mkdir, readdir, readlink, realpath, rename, rm, symlink, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createSqliteDatabase, runSqliteTransaction, type DatabaseSync } from "@miwu/core/storage/sqlite-native";

const migration = "ccr-history-v1";
const transient = new Set(["Cache", "GPUPersistentCache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache",
  "Cookies", "Login Data", "SingletonCookie", "SingletonSocket", "SingletonLock", "DevToolsActivePort", ".DS_Store", ".tmp"]);

async function stat(file: string) {
  try {
    return await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

// A prior miwu launch may already have initialized the schema. Keep open
// connections valid and never resurrect history after an explicit stats reset.
function populateEmptyStore(source: string, target: string): void {
  const db = createSqliteDatabase(target);
  try {
    db.prepare("ATTACH DATABASE ? AS ccr").run(source);
    runSqliteTransaction(db, () => {
      const tables = (schema: string) => db.prepare(
        `SELECT name FROM ${schema}.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'request_log_schema_migrations'`
      ).all().map(row => '"' + String(row.name).replaceAll('"', '""') + '"');
      const current = tables("main");
      if (current.some(table => db.prepare(`SELECT 1 FROM main.${table} LIMIT 1`).get())) return;
      for (const table of tables("ccr")) {
        // Match columns by name, including when the current schema added optional fields.
        const columns = db.prepare(`PRAGMA ccr.table_info(${table})`).all()
          .map(row => '"' + String(row.name).replaceAll('"', '""') + '"').join(",");
        db.exec(`INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM ccr.${table}`);
      }
    });
  } finally {
    db.close();
  }
}

async function snapshot(source: string, temp: string, from: string, to: string) {
  const db = createSqliteDatabase(source, { readOnly: true });
  try {
    await process.getBuiltinModule("node:sqlite").backup(db, temp, { rate: 1024 });
  } finally {
    db.close();
  }
  if (/^state_\d+\.sqlite$/.test(path.basename(source))) {
    const state = createSqliteDatabase(temp);
    try {
      if (state.prepare("PRAGMA table_info(threads)").all().some(row => row.name === "rollout_path")) {
        state.prepare("UPDATE threads SET rollout_path = ? || substr(rollout_path, length(?) + 1) WHERE instr(rollout_path, ?) = 1")
          .run(to, from, from + path.sep);
      }
    } finally {
      state.close();
    }
  }
}

async function copyTree(source: string, target: string, from: string, to: string, history = false): Promise<void> {
  const entry = await stat(source);
  if (!entry) return;
  if (entry.isSymbolicLink()) {
    // Keep relative skill links within the migrated profile tree. Never follow
    // external homes, temporary launchers or links to a different profile.
    const relative = await readlink(source);
    const profile = path.relative(path.join(from, "profiles"), source).split(path.sep)[0];
    if (path.isAbsolute(relative) || !profile || profile === ".." || await stat(target)) return;
    const resolved = await realpath(source).catch(() => "");
    const base = await realpath(path.join(from, "profiles", profile));
    if (!resolved.startsWith(base + path.sep) ||
        !path.resolve(path.dirname(target), relative).startsWith(path.join(to, "profiles", profile) + path.sep)) return;
    await symlink(relative, target).catch(error => { if (error.code !== "EEXIST") throw error; });
    return;
  }
  const existing = await stat(target);
  if (existing?.isSymbolicLink()) throw new Error(`Refusing to migrate through a symbolic link: ${target}`);
  if (entry.isDirectory()) {
    if (!existing) await mkdir(target, { recursive: true, mode: 0o700 });
    for (const name of await readdir(source)) {
      if (transient.has(name) || /(-wal|-shm|-journal|\.lock)$/.test(name)) continue;
      await copyTree(path.join(source, name), path.join(target, name === ".claude-code-router" ? ".miwu" : name), from, to);
    }
    return;
  }
  if (!entry.isFile()) return;
  if (existing) {
    if (history && existing.isFile()) populateEmptyStore(source, target);
    return;
  }
  const temp = path.join(path.dirname(target), ".ccr-import-" + randomUUID());
  try {
    if (entry.size && (/\.(sqlite|db)$/i.test(source) || await stat(source + "-wal"))) {
      await snapshot(source, temp, from, to);
    } else {
      await copyFile(source, temp, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    }
    await chmod(temp, entry.mode & 0o100 ? 0o700 : 0o600);
    // Publish only complete files, without replacing a concurrent writer.
    await link(temp, target).catch(error => { if (error.code !== "EEXIST") throw error; });
  } finally {
    await unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
}

// Plugin web apps store their documents in Chromium partitions. Treat each
// LevelDB directory as a unit, never overlay its files on a live miwu store.
async function importPluginStorage(oldData: string, data: string, from: string, to: string) {
  const partitions = path.join(oldData, "Partitions");
  if (!(await stat(partitions))?.isDirectory()) return;
  const root = path.join(data, "Partitions");
  if ((await stat(root))?.isSymbolicLink()) return;
  for (const name of await readdir(partitions)) {
    if (!name.startsWith("ccr-plugin-app-")) continue;
    const source = path.join(partitions, name);
    const target = path.join(root, "miwu-" + name.slice(4));
    if (!(await stat(source))?.isDirectory() || (await stat(target))?.isSymbolicLink()) continue;
    await mkdir(target, { recursive: true, mode: 0o700 });
    for (const store of ["Local Storage", "IndexedDB", "File System"]) {
      const dest = path.join(target, store);
      if (await stat(dest) || !(await stat(path.join(source, store)))?.isDirectory()) continue;
      const temp = path.join(target, ".ccr-import-" + randomUUID());
      try {
        await copyTree(path.join(source, store), temp, from, to);
        if (!await stat(dest)) await rename(temp, dest);
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    }
  }
}

export async function importCcrHistory(db: DatabaseSync, from: string, to: string, data: string): Promise<void> {
  const applied = db.prepare("SELECT 1 FROM config_schema_migrations WHERE id = ?");
  if (!applied.get("ccr-config-v1") || applied.get(migration)) return;
  const oldData = process.platform === "win32" ? from : path.join(from, "app-data");
  if (!(await stat(from))?.isDirectory()) return;
  await mkdir(data, { recursive: true, mode: 0o700 });
  for (const name of ["request-log-bodies", "raw-trace-spool", "usage.sqlite", "request-logs.sqlite",
    "request-logs.sqlite.admissions.sqlite", "context-archive.sqlite", "native-accounts.sqlite",
    "provider-icons", "applications", "plugins", "account-scheduler", "main-window-bounds.json"]) {
    await copyTree(path.join(oldData, name), path.join(data, name), from, to, name.endsWith(".sqlite"));
  }
  for (const name of ["profiles", "bot-gateway", "gateway-auth", "grok-media"]) {
    await copyTree(path.join(from, name), path.join(to, name), from, to);
  }
  await importPluginStorage(oldData, data, from, to);
  const icons = pathToFileURL(path.join(oldData, "provider-icons")).href;
  runSqliteTransaction(db, () => {
    if (applied.get(migration)) return;
    const row = db.prepare("SELECT value_json FROM app_config WHERE key='default'").get();
    if (!row) return;
    const config = JSON.parse(String(row.value_json), (key, value) => {
      if (typeof value !== "string") return value;
      if (key === "icon" && value.startsWith(icons + "/")) {
        return pathToFileURL(path.join(data, "provider-icons")).href + value.slice(icons.length);
      }
      if (["stateDir", "CCR_CODEX_GATEWAY_AUTH_FILE", "MIWU_CODEX_GATEWAY_AUTH_FILE"].includes(key) &&
          value.startsWith(from + path.sep)) return to + value.slice(from.length);
      return value;
    });
    db.prepare("UPDATE app_config SET value_json=?, updated_at=? WHERE key='default'").run(JSON.stringify(config), new Date().toISOString());
    db.prepare("INSERT INTO config_schema_migrations (id, applied_at) VALUES (?, ?)").run(migration, new Date().toISOString());
  }, "immediate");
}
