import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

test("CLI prepack requires every native target and rejects a mislabeled executable", async t => {
  const { cliPackageHosts, installCliHosts } = await import(pathToFileURL(path.resolve("build/pack-cli.mjs")).href);
  const manifest = JSON.parse(readFileSync("packages/cli/package.json", "utf8"));
  assert.equal(manifest.bin.miwu, manifest.main);
  assert.equal(manifest.bin.miwu, manifest.main);
  assert.match(manifest.scripts.prepack, /pack-cli\.mjs/);
  const root = mkdtempSync(path.join(tmpdir(), "miwu-pack-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const main = path.join(root, "main");
  mkdirSync(main);
  assert.throws(() => cliPackageHosts(root), /missing/);
  const headers = {
    "darwin-arm64": "cffaedfe0c000001",
    "darwin-x64": "cffaedfe07000001",
    "linux-arm64": "7f454c460201010000000000000000000300b700",
    "linux-x64": "7f454c4602010100000000000000000003003e00",
    "win32-x64": "4d5a".padEnd(120, "0") + "40000000504500006486"
  };
  for (const [target, header] of Object.entries(headers)) {
    const name = target.startsWith("win32-") ? "miwu-restai.exe" : "miwu-restai";
    mkdirSync(path.join(root, target));
    writeFileSync(path.join(root, target, name), Buffer.from(header.padEnd(256, "0"), "hex"));
    if (target === `${process.platform}-${process.arch}`) {
      copyFileSync(path.join(root, target, name), path.join(main, name));
    }
  }
  const hosts = cliPackageHosts(root);
  assert.deepEqual(hosts.map(host => host.target).sort(), Object.keys(headers).sort());
  installCliHosts(hosts, main);
  for (const { target, name, file } of hosts) {
    const destination = path.join(main, "native", target, name);
    assert.deepEqual(readFileSync(destination), readFileSync(file));
    if (process.platform !== "win32") assert.ok(statSync(destination).mode & 0o111);
    assert.equal(existsSync(path.join(main, name)), false);
  }
  copyFileSync(path.join(root, "linux-x64/miwu-restai"), path.join(root, "linux-arm64/miwu-restai"));
  assert.throws(() => cliPackageHosts(root), /expected linux\/arm64/);
});
