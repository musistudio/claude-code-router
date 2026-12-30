import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

test("marketplace versions, plan confirmation, pinning, atomic updates and offline rollback across CLI launches", () => {
  const home = mkdtempSync(path.join(process.env.MIWU_INTERNAL_HOME_DIR, "plugin-releases-"));
  const fixture = path.join(home, "market.json");
  const mock = path.join(home, "market.cjs");
  writeFileSync(mock, `
    const fs = require("node:fs");
    globalThis.fetch = async url => {
      if (process.env.OFFLINE) throw Error("offline");
      if (url === process.env.MIWU_PLUGIN_MARKETPLACE_URL) return new Response(fs.readFileSync(process.env.MARKET));
      if (!url.startsWith("https://example.invalid/")) throw Error("Unexpected download");
      return new Response(url.includes("broken") ? "bad" : new URL(url).pathname);
    };
  `);
  const env = {
    ...process.env, HOME: home, MIWU_INTERNAL_HOME_DIR: home, MIWU_INTERNAL_APP_DATA_DIR: path.join(home, "app"),
    MIWU_INTERNAL_USER_DATA_DIR: path.join(home, "user"), NODE_NO_WARNINGS: "1",
    MIWU_PLUGIN_MARKETPLACE_URL: "https://example.invalid/market.json", MARKET: fixture
  };
  function run(...args) {
    const result = spawnSync(process.execPath, ["--require", mock, ".test-dist/cli/runtime/cli.js", "plugin", ...args, "--json"],
      { env, encoding: "utf8", timeout: 12000 });
    if (result.status !== 0) throw Error(result.stderr);
    return JSON.parse(result.stdout);
  }
  function entry(id, version, extra = {}) {
    const module = "/" + id + "-" + version + ".cjs";
    return { id, name: id, version, module, permissions: ["trusted-code", "browser"],
      integrity: createHash("sha256").update(module).digest("hex"), ...extra };
  }
  const first = entry("demo", "1.0.0");
  const second = entry("demo", "1.1.0", { engines: { miwu: ">=4" }, changelog: "New", permissions: ["trusted-code", "sqlite-store"] });
  const market = { plugins: [first, second, entry("demo", "1.2.0-beta.1"), entry("demo", "2.0.0", {engines:{miwu:">=99"}}),
    entry("other", "1.0.0"), entry("other", "2.0.0")] };
  const publish = () => writeFileSync(fixture, JSON.stringify(market));
  publish();
  assert.equal(run("versions", "demo").versions[0].compatible, false);
  assert.throws(() => run("install", "demo@2.0.0", "--confirm"), /Requires miwu/);
  const preview = run("install", "demo@1.0.0", "--dry-run");
  assert.equal(existsSync(preview.result[0].module), false);
  assert.throws(() => run("install", "demo", "--confirm", "--plan", preview.plan), /plan changed/);
  run("install", "demo@1.0.0", "--confirm", "--plan", preview.plan);
  run("install", "other@1.0.0", "--confirm");
  run("update", "demo", "--data", JSON.stringify({ config: { color: "blue" }, enabled: false,
    browserGrant: { origins: ["https://example.org"] } }), "--confirm");
  assert.equal(run("updates", "demo").plugins[0].update, "1.1.0");
  run("pin", "demo", "--confirm");
  assert.throws(() => run("upgrade", "demo", "--confirm"), /pinned/);
  assert.deepEqual(run("upgrade", "--all", "--dry-run").result.map(p => p.id), ["other"]);
  run("unpin", "demo", "--confirm");
  const plan = run("upgrade", "--all", "--dry-run");
  market.plugins[5].module = "/broken.cjs";
  publish();
  assert.throws(() => run("upgrade", "--all", "--confirm"), /hash mismatch/);
  assert.equal(run("get", "demo").version, "1.0.0");
  assert.equal(run("get", "other").version, "1.0.0");
  market.plugins[5] = entry("other", "2.0.0");
  publish();
  run("upgrade", "--all", "--confirm", "--plan", plan.plan);
  const saved = run("get", "demo");
  assert.equal(saved.version, second.version);
  assert.deepEqual(saved.engines, second.engines);
  assert.equal(saved.enabled, false);
  assert.equal(saved.browserGrant, undefined);
  assert.equal(saved.config.color, "blue");
  assert.equal(saved.previousRelease.version, "1.0.0");
  assert.equal(run("get", "other").version, "2.0.0");
  env.OFFLINE = "1";
  assert.equal(run("updates").offline, true);
  assert.equal(run("rollback", "other", "--confirm").result.version, "1.0.0");
  delete env.OFFLINE;
  market.revokedSha256 = [first.integrity];
  publish();
  run("updates");
  assert.throws(() => run("rollback", "demo", "--confirm"), /withdrawn/);
  assert.equal(run("get", "demo").version, "1.1.0");
  run("install", "demo@1.2.0-beta.1", "--confirm");
  assert.equal(run("install", "demo@1.1.0", "--confirm").result[0].version, "1.1.0");

  for (const version of ["1.0.0", "1.1.0"]) {
    market.plugins.push({ id: "docs", name: "Docs", version, permissions: ["apps"],
      apps: [{ name: "Manual", url: "https://example.org/" + version }] });
  }
  publish();
  run("install", "docs@1.0.0", "--confirm");
  const change = run("upgrade", "docs", "--dry-run");
  run("upgrade", "docs", "--confirm", "--plan", change.plan);
  assert.equal(run("get", "docs").apps[0].url, "https://example.org/1.1.0");
  assert.throws(() => run("upgrade", "docs", "--confirm", "--plan", change.plan), /plan changed/);
  assert.equal(run("rollback", "docs", "--confirm").result.apps[0].url, "https://example.org/1.0.0");
});
