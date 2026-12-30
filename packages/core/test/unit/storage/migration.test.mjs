import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  copyMissingDirectoryContents,
  sameFilesystemPath
} from "@miwu/core/storage/migration.ts";

test("filesystem path comparison normalizes relative segments and case", () => {
  assert.equal(sameFilesystemPath("./data/../config", "config"), true);
  assert.equal(sameFilesystemPath("Config/Profiles", "config/profiles"), true);
  assert.equal(sameFilesystemPath("config-a", "config-b"), false);
});

test("directory migration copies nested missing files without replacing target files", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-migration-test-"));
  try {
    const source = path.join(root, "source");
    const target = path.join(root, "target");
    mkdirSync(path.join(source, "nested"), { recursive: true });
    mkdirSync(target, { recursive: true });
    writeFileSync(path.join(source, "keep.txt"), "from-source");
    writeFileSync(path.join(source, "nested", "new.txt"), "new-file");
    writeFileSync(path.join(target, "keep.txt"), "from-target");

    copyMissingDirectoryContents(source, target, "test data");

    assert.equal(readFileSync(path.join(target, "keep.txt"), "utf8"), "from-target");
    assert.equal(readFileSync(path.join(target, "nested", "new.txt"), "utf8"), "new-file");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("directory migration ignores absent sources and identical paths", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-migration-skip-test-"));
  try {
    const target = path.join(root, "target");
    copyMissingDirectoryContents(path.join(root, "missing"), target, "missing data");
    assert.equal(existsSync(target), false);

    mkdirSync(target, { recursive: true });
    writeFileSync(path.join(target, "existing.txt"), "untouched");
    copyMissingDirectoryContents(target, path.join(target, "."), "same data");
    assert.equal(readFileSync(path.join(target, "existing.txt"), "utf8"), "untouched");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("one-time migration retries incomplete copies and retires each source independently", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-migration-once-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "old");
  const target = path.join(root, "current");
  const migrate = dir => copyMissingDirectoryContents(dir, target, "app data", { once: true });
  mkdirSync(source);
  mkdirSync(target);
  writeFileSync(path.join(source, "state"), "original");
  mkdirSync(path.join(target, "state"));
  const warn = t.mock.method(console, "warn", () => {});
  migrate(source);
  assert.equal(warn.mock.callCount(), 1);
  rmSync(path.join(target, "state"), { recursive: true });
  migrate(source);
  assert.equal(readFileSync(path.join(target, "state"), "utf8"), "original");
  rmSync(path.join(target, "state"));
  migrate(source);
  assert.equal(existsSync(path.join(target, "state")), false);
  const other = path.join(root, "other");
  mkdirSync(other);
  writeFileSync(path.join(other, "another"), "second");
  migrate(other);
  assert.equal(readFileSync(path.join(target, "another"), "utf8"), "second");
});
