import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  MIWU_CLI_COMPANION_RUNTIME_FILE_NAMES,
  syncMiwuCliCompanionRuntimes,
  syncMiwuCliModelCatalog
} from "@miwu/core/profiles/launch-service.ts";
import { resolveRestaiBinary, restaiBinaryName } from "@miwu/core/runtime/restai-binary.ts";

test("CLI and profile launchers select a matching packaged host and honor runtime overrides", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-native-host-"));
  const previous = process.env.MIWU_RESTAI_BIN;
  delete process.env.MIWU_RESTAI_BIN;
  t.after(() => {
    if (previous == null) delete process.env.MIWU_RESTAI_BIN;
    else process.env.MIWU_RESTAI_BIN = previous;
    rmSync(root, { force: true, recursive: true });
  });
  const bin = path.join(root, "bin");
  const flat = path.join(root, restaiBinaryName);
  const selected = path.join(root, "native", `${process.platform}-${process.arch}`, restaiBinaryName);
  mkdirSync(bin);
  writeFileSync(flat, "local");
  assert.equal(resolveRestaiBinary(root), flat);
  mkdirSync(path.dirname(selected), { recursive: true });
  assert.throws(() => resolveRestaiBinary(root), /Missing native RestAI host/);
  writeFileSync(selected, "packaged");
  assert.equal(resolveRestaiBinary(root), selected);
  syncMiwuCliCompanionRuntimes(path.join(root, "cli.js"), bin);
  assert.equal(readFileSync(resolveRestaiBinary(bin), "utf8"), "packaged");
  const unpacked = path.join(root, "app.asar.unpacked", "dist", "main", restaiBinaryName);
  mkdirSync(path.dirname(unpacked), { recursive: true });
  writeFileSync(unpacked, "electron");
  assert.equal(resolveRestaiBinary(path.join(root, "app.asar", "dist", "main")), unpacked);
  process.env.MIWU_RESTAI_BIN = flat;
  assert.equal(resolveRestaiBinary(root), flat);
  process.env.MIWU_RESTAI_BIN = path.join(root, "missing");
  assert.throws(() => resolveRestaiBinary(root), /Missing native RestAI host/);
});

test("MIWU CLI launcher copies every bundled companion runtime next to miwu-cli.js", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-cli-runtime-"));
  try {
    const sourceDir = path.join(root, "dist", "main");
    const binDir = path.join(root, "bin");
    mkdirSync(sourceDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    const runtimeSource = path.join(sourceDir, "cli.js");
    writeFileSync(runtimeSource, "cli runtime\n");
    for (const fileName of MIWU_CLI_COMPANION_RUNTIME_FILE_NAMES) {
      writeFileSync(path.join(sourceDir, fileName), `runtime:${fileName}\n`);
      writeFileSync(path.join(binDir, fileName), "stale\n");
    }

    const synced = syncMiwuCliCompanionRuntimes(runtimeSource, binDir);

    assert.deepEqual(synced.map((file) => path.basename(file)), [...MIWU_CLI_COMPANION_RUNTIME_FILE_NAMES]);
    for (const fileName of MIWU_CLI_COMPANION_RUNTIME_FILE_NAMES) {
      assert.equal(readFileSync(path.join(binDir, fileName), "utf8"), `runtime:${fileName}\n`);
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("MIWU CLI launcher copies the model catalog where the installed runtime can resolve it", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-cli-model-catalog-"));
  try {
    const sourceDir = path.join(root, "dist", "main");
    const binDir = path.join(root, "config", "bin");
    mkdirSync(sourceDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    const runtimeSource = path.join(sourceDir, "cli.js");
    const catalogSource = path.join(root, "dist", "models.json");
    writeFileSync(runtimeSource, "cli runtime\n");
    writeFileSync(catalogSource, '{"models":[{"id":"test-model"}]}\n');

    const synced = syncMiwuCliModelCatalog(runtimeSource, binDir);

    const destination = path.join(root, "config", "models.json");
    assert.equal(synced, destination);
    assert.equal(readFileSync(destination, "utf8"), '{"models":[{"id":"test-model"}]}\n');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("the packaged CLI copies the unpacked catalog without inheriting read-only permissions", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-unpacked-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const source = path.join(root, "app.asar", "dist");
  const unpacked = path.join(root, "app.asar.unpacked", "dist");
  const bin = path.join(root, "profile", "bin");
  for (const dir of [source, unpacked, bin]) mkdirSync(dir, { recursive: true });
  const content = "x".repeat(320_000);
  writeFileSync(path.join(source, "models.json"), "packed");
  writeFileSync(path.join(unpacked, "models.json"), content, { mode: 0o444 });
  const target = syncMiwuCliModelCatalog(path.join(source, "main", "cli.js"), bin);
  assert.equal(readFileSync(target, "utf8"), content);
  assert.ok(statSync(target).mode & 0o200);
});

test("large CLI runtimes are verified through the last partial chunk, including packed catalogs", t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-large-runtime-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const bin = path.join(root, "config", "bin");
  mkdirSync(bin, { recursive: true });
  for (const folder of ["app", "app.asar"]) {
    const source = path.join(root, folder, "main");
    mkdirSync(source, { recursive: true });
    const launcher = path.join(source, "cli.js");
    const catalog = path.join(source, "models.json");
    const content = JSON.stringify({ models: [{ id: "测试".repeat(100_000) + folder }] });
    writeFileSync(catalog, content);
    const target = syncMiwuCliModelCatalog(launcher, bin);
    assert.equal(readFileSync(target, "utf8"), content);
    writeFileSync(target, content.slice(0, -1) + "!");
    syncMiwuCliModelCatalog(launcher, bin);
    assert.equal(readFileSync(target, "utf8"), content);
    syncMiwuCliModelCatalog(launcher, bin);
    assert.equal(readFileSync(target, "utf8"), content);
  }
});
