import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { migrateElectronUserData } from "../../src/main/user-data-migration";

test("Electron migration skips only the legacy root HTTP cache and preserves the active profile", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-user-data-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const old = path.join(root, "old");
  const current = path.join(root, "new");
  const write = (dir: string, name: string, value: string) => {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, value);
  };
  const keep = [
    "Cache/other", "Cache/Cache_Data_extra/state", "nested/Cache/Cache_Data/state",
    "Cookies", "Local Storage/leveldb/state", "IndexedDB/state", "Session Storage/state",
    "Code Cache/js/code", "compile-cache/v8/code"
  ];
  for (const name of keep) write(old, name, name);
  write(old, "Cache/Cache_Data/old", "old");
  write(current, "Cache/Cache_Data/live", "live");
  write(old, "Preferences", "obsolete");
  write(current, "Preferences", "current");

  migrateElectronUserData(old, current);
  assert.equal(existsSync(path.join(current, "Cache/Cache_Data/old")), false);
  assert.equal(readFileSync(path.join(old, "Cache/Cache_Data/old"), "utf8"), "old");
  assert.equal(readFileSync(path.join(current, "Cache/Cache_Data/live"), "utf8"), "live");
  assert.equal(readFileSync(path.join(current, "Preferences"), "utf8"), "current");
  for (const name of keep) assert.equal(readFileSync(path.join(current, name), "utf8"), name);
  write(old, "late", "must not migrate again");
  migrateElectronUserData(old, current);
  assert.equal(existsSync(path.join(current, "late")), false);
});
