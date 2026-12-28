import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { syncAntigravityTools } from "@miwu/core/agents/antigravity/mcp.ts";
import { antigravityGatewayEnv, findInstalledAntigravityAppExecutable } from "@miwu/core/agents/antigravity/launch.ts";
import { buildProfileLaunchPlan, defaultProfileOpenSurface, profileOpenSurfaces, shouldAutoStartProfileGateway } from "@miwu/core/profiles/launch-core.ts";

const profile = {
  agent: "antigravity", enabled: true, id: "agy-work", name: "Antigravity",
  scope: "miwu", surface: "auto", model: "test,main",
  availableModels: ["test/other", "test/main"],
  env: { MIWU_AGY_BIN: "/my tools/agy", AGY_LLM_GATEWAY_API_KEY: "wrong", AGY_LLM_GATEWAY_URL: "https://wrong.test", CUSTOM_ENV: "kept" }
};
const config = {
  gateway: { host: "0.0.0.0", port: 3456 },
  Providers: [{ name: "test", models: ["main", "other", "hidden"] }],
  APIKEY: "profile-key"
};

test("Antigravity CLI launches agy with a dedicated gateway, normalized selectors and intact arguments", () => {
  assert.deepEqual(profileOpenSurfaces(profile), ["cli", "app"]);
  assert.equal(shouldAutoStartProfileGateway(profile, "cli"), true);
  const args = ["-p", "hello world", "--output-format", "json"];
  const plan = buildProfileLaunchPlan("/config", profile, "cli", args, config);
  assert.equal(plan.command, "/my tools/agy");
  assert.deepEqual(plan.args, ["--no-server", "--model", "test/main", ...args]);
  assert.equal(plan.env.MIWU_PROFILE_SURFACE, "cli");
  assert.equal(plan.env.CUSTOM_ENV, "kept");
  assert.equal(plan.env.AGY_LLM_GATEWAY_API_KEY, "profile-key");
  assert.equal(plan.env.AGY_LLM_GATEWAY_URL, "http://127.0.0.1:3456");
  assert.equal(plan.env.AGY_LLM_GATEWAY_WIRE_PROTOCOL, "openai");
  assert.equal(plan.env.AGY_LLM_GATEWAY_MODELS, "test/main,test/other");
  assert.deepEqual(JSON.parse(plan.env.AGY_LLM_GATEWAY_HEADERS), { "x-miwu-client": "antigravity", "x-miwu-profile": "agy-work" });
  for (const tier of ["PRO", "FLASH", "FLASH_LITE"]) assert.equal(plan.env["AGY_LLM_GATEWAY_TIER_" + tier], "test/main");
  for (const override of [["--model=test/other"], ["--model", "test/other"]]) {
    assert.deepEqual(buildProfileLaunchPlan("/config", profile, "cli", override, config).args, ["--no-server", ...override]);
  }
  assert.throws(() => buildProfileLaunchPlan("/config", profile, "cli", ["--server"], config), /shared/);
});

test("Antigravity App accepts bundle and executable paths, with the same gateway settings as CLI", { skip: process.platform === "win32" }, t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-agy-app-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const appPath = path.join(root, "Google Tools", "Antigravity.app");
  const executable = path.join(appPath, "Contents", "MacOS", "Antigravity");
  mkdirSync(path.dirname(executable), { recursive: true });
  writeFileSync(executable, "", { mode: 0o700 });
  assert.equal(findInstalledAntigravityAppExecutable(executable), executable);
  const app = { ...profile, surface: "app", appPath };
  assert.equal(defaultProfileOpenSurface(app), "app");
  const plan = buildProfileLaunchPlan(root, app, "app", [], config);
  assert.equal(plan.command, executable);
  assert.ok(plan.env.HOME.startsWith(root + path.sep));
  assert.deepEqual(plan.args, ["--user-data-dir=" + path.join(plan.env.HOME, "app")]);
  assert.equal(plan.env.MIWU_PROFILE_SURFACE, "app");
  assert.equal(plan.env.AGY_LLM_GATEWAY_API_KEY, config.APIKEY);
  assert.equal(plan.env.AGY_LLM_GATEWAY_MODELS, "test/main,test/other");
  assert.throws(() => buildProfileLaunchPlan(root, app, "cli", [], config), /does not support/);
  assert.throws(() => buildProfileLaunchPlan(root, { ...app, appPath: root + "/missing" }, "app", [], config), /APP_PATH/);
  assert.throws(() => buildProfileLaunchPlan(root, app, "app", ["-p"], config), /arguments/);
});

test("Antigravity supports IPv6 and unrestricted model lists and fails closed for unusable configurations", () => {
  const all = { ...profile, model: "", availableModels: undefined };
  const env = antigravityGatewayEnv({ ...config, gateway: { host: "::", port: 3456 } }, all, "key");
  assert.equal(env.AGY_LLM_GATEWAY_URL, "http://[::1]:3456");
  assert.equal(env.AGY_LLM_GATEWAY_MODELS, "test/main,test/other,test/hidden");
  assert.throws(() => antigravityGatewayEnv({ ...config, Providers: [] }, all, "key"), /model/);
  assert.throws(() => antigravityGatewayEnv(config, profile, ""), /API key/);
  assert.throws(() => antigravityGatewayEnv({ ...config, gateway: { host: "127.example.org", port: 80 } }, all, "key"), /loopback/);
});

test("Antigravity model tiers accept only profile models and fall back independently", () => {
  const env = { ...profile.env, AGY_LLM_GATEWAY_TIER_FLASH: "test,other" };
  const result = antigravityGatewayEnv(config, { ...profile, env }, "token");
  assert.equal(result.AGY_LLM_GATEWAY_TIER_FLASH, "test/other");
  assert.equal(result.AGY_LLM_GATEWAY_TIER_FLASH_LITE, "test/main");
  assert.throws(() => antigravityGatewayEnv(config, { ...profile, env: {
    ...env, AGY_LLM_GATEWAY_TIER_PRO: "test/hidden"
  } }, "token"), /TIER_PRO/);
});

test("installed agy reads the generated user gateway while isolated agy leaves it byte-identical",
  { skip: process.platform !== "darwin" || !process.env.MIWU_TEST_AGY, timeout: 30000 }, async t => {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const { readFileSync } = await import("node:fs");
    const { createServer } = await import("node:http");
    const { once } = await import("node:events");
    const { catalogSettings } = await import("@miwu/core/agents/catalog/profile-config.ts");
    const { writeGlobalCatalogFiles } = await import("@miwu/core/agents/catalog/global-settings.ts");
    const { restoreInactiveClients } = await import("@miwu/core/agents/catalog/managed/index.ts");
    const { clientPaths } = await import("@miwu/core/agents/catalog/managed/paths.ts");
    const { guardPrivateLaunch } = await import("@miwu/core/profiles/launch-core.ts");
    const home = mkdtempSync("/private/tmp/miwu-agy-");
    const binary = process.env.MIWU_TEST_AGY;
    const requests = [];
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      requests.push([req.url, req.headers.authorization, JSON.parse(body).model]);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end('data: {"id":"test","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":"pong"},"finish_reason":null}]}\n\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
    t.after(() => { server.close(); rmSync(home, { recursive: true, force: true }); });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const cfg = { ...config, gateway: { host: "127.0.0.1", port: server.address().port } };
    const shared = { ...profile, scope: "global", env: {}, model: "test/main", availableModels: ["test/main"] };
    const { files } = catalogSettings(home, cfg, shared, "global-key");
    const { path: file } = writeGlobalCatalogFiles(home, shared.agent, files, clientPaths(home, "darwin", {}));
    const run = promisify(execFile);
    const env = { PATH: "/usr/bin:/bin", TMPDIR: home, HOME: home, CFFIXED_USER_HOME: home };
    const args = ["-p", "ping", "--print-timeout", "6s"];
    const localOnly = '(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))';
    const global = await run("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)" + localOnly, binary, "--no-server", ...args], { env, cwd: home, timeout: 12000 });
    assert.match(global.stdout, /pong/);
    const snapshot = readFileSync(file);
    const plan = buildProfileLaunchPlan(home, { ...profile, env: { MIWU_AGY_BIN: binary }, model: "test/other" }, "cli", args, cfg);
    mkdirSync(plan.env.HOME, { recursive: true });
    const before = process.env.HOME;
    process.env.HOME = home;
    let guarded;
    try { guarded = guardPrivateLaunch(plan); } finally { process.env.HOME = before; }
    assert.equal(guarded.command, "/usr/bin/sandbox-exec");
    guarded.args[1] += localOnly;
    const isolated = await run(guarded.command, guarded.args, { env: { ...env, ...plan.env }, cwd: home, timeout: 12000 });
    assert.match(isolated.stdout, /pong/);
    assert.deepEqual(readFileSync(file), snapshot);
    assert.deepEqual(requests, [
      ["/v1/chat/completions", "Bearer global-key", "test/main"],
      ["/v1/chat/completions", "Bearer profile-key", "test/other"]
    ]);
    assert.deepEqual(restoreInactiveClients(home, []), []);
    if ((await import("node:fs")).existsSync(file)) assert.equal(JSON.parse(readFileSync(file, "utf8")).gateway, undefined);
  });

test("Antigravity updates only the managed ToolHub MCP entry and preserves user servers", t => {
  const home = mkdtempSync(path.join(os.tmpdir(), "agy-mcp-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, ".gemini/config/mcp_config.json");
  mkdirSync(path.dirname(file), { recursive: true });
  const read = () => JSON.parse(readFileSync(file, "utf8")).mcpServers;
  const other = { serverUrl: "https://example.test" };
  writeFileSync(file, JSON.stringify({ mcpServers: { other } }));
  const cfg = { ...config, mediaTools: { enabled: true }, toolHub: { serverTools: { imageModel: "p/paint" } } };
  assert.equal(syncAntigravityTools(home, cfg, "old"), true);
  assert.equal(syncAntigravityTools(home, cfg, "old"), false);
  const servers = read();
  servers["miwu-tools"].disabled = true;
  writeFileSync(file, JSON.stringify({ mcpServers: servers }));
  assert.equal(syncAntigravityTools(home, cfg, "new"), true);
  assert.equal(read()["miwu-tools"].disabled, true);
  assert.equal(read()["miwu-tools"].headers.Authorization, "Bearer new");
  assert.equal(syncAntigravityTools(home), true);
  assert.deepEqual(read(), { other });
  const mine = { serverUrl: servers["miwu-tools"].serverUrl };
  writeFileSync(file, JSON.stringify({ mcpServers: { "miwu-tools": mine } }));
  assert.equal(syncAntigravityTools(home), false);
  assert.throws(() => syncAntigravityTools(home, cfg, "secret"), /already in use/);
  assert.deepEqual(read()["miwu-tools"], mine);
});
