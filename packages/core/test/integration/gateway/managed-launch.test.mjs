import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

// A disposable child reads a real VS Code profile before requesting a
// completion, or starts Kun's model connection API only after being launched.
const childProgram = `
const fs = require("node:fs"), http = require("node:http"), { join } = require("node:path");
const home = process.env.MIWU_INTERNAL_HOME_DIR;
const agent = process.env.TEST_MANAGED_CLIENT;
fs.appendFileSync(join(home, "launches"), agent + "\\n");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
async function ask(url, headers, model) {
  const response = await fetch(url, { method: "POST", headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "test" }] }) });
  if (!response.ok) throw Error(String(response.status));
  fs.writeFileSync(join(home, agent + ".response"), await response.text());
}
if (agent === "oi") {
  const settings = read(join(home, ".config/oi/config.json"));
  ask(settings.providers.miwu.base_url + "/chat/completions", {}, settings.model.slice("miwu/".length));
} else if (agent === "vscode") {
  const settings = join(process.argv[process.argv.indexOf("--user-data-dir") + 1], "User/chatLanguageModels.json");
  const model = read(settings)[0].models[0];
  ask(model.url, model.requestHeaders, model.id);
  setInterval(() => {}, 5000);
} else {
  const api = http.createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer local-client") { res.writeHead(403); res.end(); return; }
    if (req.url === "/v1/model-connections/connect") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      await ask(data.baseUrl + "/chat/completions", { Authorization: "Bearer " + data.credential }, data.selectedModel);
    }
    res.end(JSON.stringify({ revision: 1 }));
  });
  setTimeout(() => api.listen(0, "127.0.0.1", () => {
    const dir = process.env.KUN_DATA_DIR;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(join(dir, "runtime.json"), JSON.stringify({ runtimeToken: "local-client", baseUrl: "http://127.0.0.1:" + api.address().port }));
  }), 750);
}
`;

test("one-click launch starts the gateway, configures file and live clients, tracks and stops only its child",
  { skip: process.platform === "win32", timeout: 45000 }, async t => {
    const home = mkdtempSync(join(tmpdir(), "miwu launch "));
    Object.assign(process.env, { HOME: home, MIWU_INTERNAL_HOME_DIR: home, MIWU_INTERNAL_APP_DATA_DIR: join(home, "app"),
      MIWU_INTERNAL_USER_DATA_DIR: join(home, "user"), XDG_CONFIG_HOME: join(home, ".config"),
      KUN_DATA_DIR: join(home, ".kun/data"), MIWU_MODEL_CATALOG_PATH: join(home, "models.json") });
    writeFileSync(process.env.MIWU_MODEL_CATALOG_PATH, "{}");
    const { loadAppConfig, saveAppConfig } = await import("@miwu/core/config/config.ts");
    const { openProfileFromMiwu, stopProfileFromMiwu, getProfileRuntimeStatus } = await import("@miwu/core/profiles/launch-service.ts");
    const { gatewayService } = await import("@miwu/core/gateway/service.ts");
    const appPath = join(home, "test client");
    writeFileSync(join(home, "client.cjs"), childProgram);
    writeFileSync(appPath, '#!/bin/sh\nexec "$TEST_NODE" "$MIWU_INTERNAL_HOME_DIR/client.cjs" "$@"\n', { mode: 0o700 });
    let requests = 0;
    const upstream = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      if (req.headers.authorization === "Bearer upstream-only" && JSON.parse(body).model === "one") requests++;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "one", object: "chat.completion", model: "one",
        choices: [{ index: 0, message: { role: "assistant", content: "via-miwu" }, finish_reason: "stop" }] }));
    });
    const config = await loadAppConfig();
    t.after(async () => {
      for (const { profileId, surface } of getProfileRuntimeStatus().profiles) await stopProfileFromMiwu(config, { profileId, surface });
      await gatewayService.stop();
      upstream.closeAllConnections();
      upstream.close();
      rmSync(home, { recursive: true, force: true });
    });
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    config.Providers = [{ name: "Lab", baseUrl: "http://127.0.0.1:" + upstream.address().port + "/v1/chat/completions",
      api_key: "upstream-only", type: "openai_chat_completions", models: ["one"] }];
    config.proxy.upstream.mode = "none";
    config.profile.enabled = true;
    config.profile.profiles = ["vscode", "kun"].map(agent => ({
      id: agent, agent, appPath, surface: "app", name: agent, model: "Lab/one", scope: "miwu", enabled: true,
      env: { TEST_MANAGED_CLIENT: agent, TEST_NODE: process.execPath }
    }));
    config.profile.profiles.push({ id: "oi", agent: "oi", surface: "cli", name: "oi", model: "Lab/one", scope: "global",
      enabled: true, env: { MIWU_OI_BIN: appPath, TEST_MANAGED_CLIENT: "oi", TEST_NODE: process.execPath } });
    const saved = await saveAppConfig(config);
    const listeners = [createServer(), createServer()];
    await Promise.all(listeners.map(server => new Promise(resolve => server.listen(0, "127.0.0.1", resolve))));
    [saved.gateway.port, saved.gateway.corePort] = listeners.map(server => server.address().port);
    await Promise.all(listeners.map(server => new Promise(resolve => server.close(resolve))));
    await assert.rejects(openProfileFromMiwu(saved, { profileId: "vscode", surface: "cli" }), /does not support/);
    for (const agent of ["vscode", "kun"]) {
      const request = { profileId: agent, surface: "app" };
      assert.equal(saved.profile.profiles.find(p => p.id === agent).appPath, appPath);
      const [first, second] = await Promise.all([openProfileFromMiwu(saved, request), openProfileFromMiwu(saved, request)]);
      assert.deepEqual(first, second);
      assert.equal(existsSync(join(home, ".kun/data/runtime.json")), false);
      assert.equal(existsSync(join(home, ".config/oi/config.json")), false);
      assert.equal(gatewayService.getStatus().state, "running");
      const result = join(home, agent + ".response");
      for (let i = 0; !existsSync(result) && i < 60; i++) await delay(100);
      assert.match(readFileSync(result, "utf8"), /via-miwu/);
      assert.equal(gatewayService.getStatus().profileConnections.find(row => row.profileId === agent).requestState, "received");
      const running = getProfileRuntimeStatus().profiles;
      assert.equal(running.length, 1);
      assert.equal(running[0].profileId, agent);
      assert.equal((await stopProfileFromMiwu(saved, request)).stopped, true);
      assert.deepEqual(getProfileRuntimeStatus().profiles, []);
    }
    // Exercise the same POSIX handoff without opening a real Terminal window.
    const { launchPosixTerminal } = await import("@miwu/core/profiles/terminal.ts");
    const { prepareManagedProfile } = await import("@miwu/core/profiles/service.ts");
    const { buildProfileLaunchPlan } = await import("@miwu/core/profiles/launch-core.ts");
    const install = await prepareManagedProfile(saved, "oi");
    await gatewayService.ensureStarted(saved);
    assert.equal((await install()).ok, true);
    const cli = saved.profile.profiles.find(p => p.id === "oi");
    const plan = buildProfileLaunchPlan(home, cli, "cli", [], { ...saved,
      APIKEY: saved.APIKEYS.find(k => k.id === "profile:oi").key });
    let exited;
    await launchPosixTerminal(plan, async file => {
      const child = spawn(file, [], { stdio: "inherit" });
      exited = once(child, "exit");
    });
    assert.equal((await exited)[0], 0);
    assert.match(readFileSync(join(home, "oi.response"), "utf8"), /via-miwu/);
    assert.equal(gatewayService.getStatus().profileConnections.find(row => row.profileId === "oi").requestState, "received");
    assert.equal(requests, 3);
    assert.equal(readFileSync(join(home, "launches"), "utf8"), "vscode\nkun\noi\n");
  });
