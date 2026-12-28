import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { agentCatalog, catalogAgentId, catalogBinaryKey } from "@miwu/core/contracts/agent-catalog.ts";
import { desktopTargets, managedExecutable } from "@miwu/core/agents/catalog/managed/executables.ts";
import { clientPaths } from "@miwu/core/agents/catalog/managed/paths.ts";
import { buildProfileLaunchPlan, resolveProfileOpenSurface } from "@miwu/core/profiles/launch-core.ts";

function createFile(path, content = "") {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, 0o700);
  return path;
}

test("all managed profiles have launch plans with native binaries or IDE hosts", t => {
  const home = mkdtempSync(join(tmpdir(), "managed plans "));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const config = { APIKEY: "private-key", gateway: { host: "127.0.0.1", port: 4567 }, Providers: [] };
  const executable = createFile(join(home, "Custom App", "start"));
  const product = join(home, "Custom App", "resources", "app", "product.json");
  createFile(product, JSON.stringify({ nameShort: "Cursor Private Inference" }));
  const managed = Object.entries(agentCatalog).filter(([, agent]) => agent.mode === "managed");
  assert.equal(managed.length, 51);
  for (const [agent, client] of managed) {
    const profile = { id: agent, name: agent, agent, model: "p/model", enabled: true, surface: "app",
      ...(client.surface === "app" ? { appPath: executable } : { env: { [catalogBinaryKey(agent)]: executable } }) };
    assert.equal(resolveProfileOpenSurface(profile), client.surface);
    assert.throws(() => resolveProfileOpenSurface(profile, client.surface === "app" ? "cli" : "app"));
    const plan = buildProfileLaunchPlan(home, profile, client.surface, [], config);
    assert.equal(plan.command, executable, agent);
    assert.equal(plan.surface, client.surface);
    assert.equal(plan.env.MIWU_PROFILE_SURFACE, client.surface);
    assert.ok(!JSON.stringify(plan.args).includes(config.APIKEY));
    assert.equal(plan.env[catalogBinaryKey(agent)], undefined);
    if (client.surface === "app") assert.ok(desktopTargets[agent].names.length > 0);
    else assert.ok(client.command);
    if (agent === "cursor-local") assert.equal(plan.env.CURSOR_LOCAL_AGENT_API_KEY, config.APIKEY);
    if (agent === "shelley") assert.deepEqual(plan.args, ["serve"]);
    if (agent === "qwenpaw") assert.deepEqual(plan.args, ["app"]);
    if (agent === "avibe") assert.deepEqual(plan.args, ["start"]);
  }
  assert.equal(catalogAgentId("vibe"), "vibe");
  assert.equal(catalogAgentId("avibe"), "avibe");
  assert.equal(desktopTargets["zoo-code"], desktopTargets.vscode);
  assert.equal(desktopTargets["air-ide"], desktopTargets["copilot-jetbrains"]);
  createFile(product, JSON.stringify({ nameShort: "Cursor" }));
  assert.throws(() => managedExecutable("cursor-local", { appPath: executable }), /Cursor Private Inference/);
  assert.throws(() => managedExecutable("vscode", { appPath: join(home, "nonexistent") }), /app path/);
});

test("discovers installed bundles by their actual executable and CLI commands on PATH", t => {
  const home = mkdtempSync(join(tmpdir(), "managed-discovery-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const paths = clientPaths(home, "darwin", { PATH: join(home, "bin") });
  const bundle = paths.h("Applications", "Visual Studio Code.app");
  const executable = createFile(join(bundle, "Contents", "MacOS", "Electron"));
  const cli = createFile(paths.h("bin", "command-code"));
  assert.equal(managedExecutable("vscode", {}, paths), executable);
  assert.equal(managedExecutable("zoo-code", { appPath: "~/Applications/Visual Studio Code.app" }, paths), executable);
  assert.equal(managedExecutable("commandcode", {}, paths), cli);
  assert.throws(() => managedExecutable("oi", { env: { MIWU_OI_BIN: paths.h("missing") } }, paths), /MIWU_OI_BIN/);
});
