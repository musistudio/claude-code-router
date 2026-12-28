import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import test from "node:test";
import { installPrivateClient } from "@miwu/core/agents/catalog/managed/private.ts";

for (const agent of ["avibe", "shelley"]) {
  test(agent + " configures only the profile's Unix socket", { skip: process.platform === "win32" }, async t => {
    const home = mkdtempSync("/tmp/miwu-socket-");
    const socket = join(home, "data", agent === "avibe" ? "state/dispatch.sock" : "shelley.sock");
    mkdirSync(dirname(socket), { recursive: true });
    const writes = [];
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      if (body) writes.push(body);
      const result = agent === "avibe"
        ? { ok: true, result: JSON.parse(body).operation === "list_sources" ? [] : { source: { id: "private" } } }
        : req.method !== "GET" ? { model_id: "private" }
        : req.url === "/api/profiles" ? [{ default: true, name: "local" }] : [];
      res.end(JSON.stringify(result));
    });
    t.after(() => {
      server.close();
      rmSync(home, { recursive: true, force: true });
    });
    server.listen(socket);
    await once(server, "listening");
    const result = await installPrivateClient(agent, home, {
      root: "http://127.0.0.1:3456", apiKey: "private-key", model: "demo/one", ids: ["demo/one"]
    });
    assert.ok(result.changed);
    assert.match(writes.join(""), /private-key/);
  });
}

test("Dim only configures its own provider, selects with the current version and leaves private launches alone",
  { skip: process.platform === "win32" }, async t => {
    const { createServer: localServer } = await import("node:net");
    const { createInterface } = await import("node:readline");
    const { configureDim } = await import("@miwu/core/agents/catalog/dim.ts");
    const { catalogSettings } = await import("@miwu/core/agents/catalog/profile-config.ts");
    const home = mkdtempSync("/tmp/miwu-dim-");
    const path = join(home, "daemon.sock");
    const methods = [];
    let provider, selection = { provider_id: "existing", model_id: "personal", version: 19 };
    const server = localServer(socket => {
      createInterface({ input: socket }).on("line", line => {
        const { method, params, id } = JSON.parse(line);
        assert.doesNotMatch(line, /private-key/);
        methods.push(method);
        let result = {};
        if (method === "hello") result = { protocolVersion: 4 };
        if (method === "provider.management") result = { providers: provider ? [provider] : [] };
        if (method === "provider.create") {
          assert.notEqual(params.providerId, "existing");
          assert.match(params.connection.baseUrl, /^http:\/\/127\.0\.0\.1:3456\/miwu-client\//);
          provider = params;
        }
        if (method === "provider.selection") result = { selection };
        if (method === "provider.catalog") result = { version: 3, models: provider.models };
        if (method === "provider.select") {
          assert.equal(params.expectedVersion, 19);
          selection = { provider_id: params.providerId, model_id: params.modelId, version: 20 };
        }
        socket.write(JSON.stringify({ id, result, jsonrpc: "2.0" }) + "\n");
      });
    });
    t.after(() => { server.close(); rmSync(home, { recursive: true, force: true }); });
    server.listen(path);
    await once(server, "listening");
    const connection = { root: "http://127.0.0.1:3456", apiKey: "private-key", model: "demo/one", ids: ["demo/one"] };
    assert.equal((await configureDim(connection, path)).changed, true);
    assert.equal((await configureDim(connection, path)).changed, false);
    assert.equal(methods.filter(m => m === "provider.create").length, 1);
    const count = methods.length;
    const profile = { agent: "dim", id: "isolated", scope: "miwu", model: connection.model };
    const { env } = catalogSettings(home, { gateway: { host: "127.0.0.1", port: 3456 }, Providers: [] }, profile, "private-key");
    assert.ok(env.DIMCODE_HOME.startsWith(home + "/profiles/"));
    assert.equal(methods.length, count);
  });

test("private CLI bridge refuses a symlink to global fx settings", { skip: process.platform === "win32" }, async t => {
  const { startClientBridge } = await import("@miwu/core/agents/catalog/local-bridge.ts");
  const dir = mkdtempSync("/tmp/miwu-fx-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "private"), shared = join(dir, "shared");
  mkdirSync(shared);
  mkdirSync(home);
  writeFileSync(join(shared, "settings.json"), "unchanged");
  symlinkSync(shared, join(home, ".fx"));
  await assert.rejects(startClientBridge({ agent: "fx", home, root: "http://127.0.0.1:3456",
    apiKey: "test", model: "demo/one", ids: ["demo/one"] }), /Linked private/);
  assert.equal(readFileSync(join(shared, "settings.json"), "utf8"), "unchanged");
});

test("macOS guard blocks shared writes and imports only into the child holding the private database",
  { skip: process.platform !== "darwin", timeout: 30000 }, async t => {
    const { spawn } = await import("node:child_process");
    const { protectedMacLaunch, importIntoPrivateInstance, ownsDatabase } = await import("@miwu/core/agents/catalog/managed/mac-private.ts");
    const home = mkdtempSync("/private/tmp/mw-guard-");
    t.after(() => rmSync(home, { recursive: true, force: true }));
    assert.equal(ownsDatabase(99, "p10\np13", "10 99\n13 1"), false);
    assert.equal(ownsDatabase(99, "p10", "10 22\n22 99"), true);
    for (const [agent, folder] of [["air", "JetBrains/Air"], ["nowledge-mem", "co.nowledge.mem.desktop"],
      ["antigravity", "Antigravity"], ["claude-science", "Claude Science"], ["cindy", "Cindy"], ["aionui", "AionUi"], ["cherrystudio", "CherryStudio"]]) {
      const globalFile = join(home, "Library/Application Support", folder, "settings.json");
      mkdirSync(dirname(globalFile), { recursive: true });
      writeFileSync(globalFile, "untouched");
      const data = join(home, "isolated", agent);
      mkdirSync(data, { recursive: true });
      const file = join(data, "private.db");
      const program = `
        const fs = require("node:fs");
        try { fs.writeFileSync(process.argv[1], "wrong"); process.exit(2); }
        catch (err) { if (err.code !== "EPERM" && err.code !== "EACCES") throw err; }
        fs.openSync(process.argv[2], "w+");
        process.stdout.write("ready");
        setTimeout(() => {}, 20000);
      `;
      const launch = protectedMacLaunch(agent, process.execPath, ["-e", program, globalFile, file], data, home, home);
      const child = spawn(launch.command, launch.args, { stdio: ["ignore", "pipe", "inherit"] });
      t.after(() => { if (child.exitCode == null && !child.signalCode) child.kill(); });
      assert.equal(String(await Promise.race([once(child.stdout, "data"), once(child, "exit")])), "ready", agent);
      const events = [];
      try {
        await importIntoPrivateInstance(data, file, child.pid, () => child.exitCode === null, "test://only",
          async (pid, url) => { events.push([pid, url]); });
        assert.deepEqual(events, [[child.pid, "test://only"]]);
        assert.equal(readFileSync(globalFile, "utf8"), "untouched");
      } finally { child.kill(); }
    }
  });

test("private Nowledge Mem refuses an occupied backend without sending HTTP", async t => {
  const { checkPrivateMacClient } = await import("@miwu/core/agents/catalog/managed/mac-private.ts");
  const requests = [];
  const server = createServer(req => requests.push(req.url));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const port = server.address().port;
  await assert.rejects(checkPrivateMacClient("nowledge-mem", "", port), /Quit/);
  server.close();
  await once(server, "close");
  assert.deepEqual(requests, []);
  await checkPrivateMacClient("nowledge-mem", "", port);
});
