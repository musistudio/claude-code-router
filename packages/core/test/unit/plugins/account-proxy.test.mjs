import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { readFolderQuota } from "@miwu/core/accounts/account-folder.ts";
import { cli, home, saveFile } from "@miwu/core/accounts/account-home.ts";
import { checkAutoSwitch, configureAutoSwitch } from "@miwu/core/accounts/auto-switch.ts";
import { withCodexPool } from "@miwu/core/accounts/codex-pool.ts";
import { currentPoolProxy, runDirect } from "@miwu/core/accounts/direct.ts";
import { bindProject, editGroups, latestPoolEvent, poolGroups, projectGroup } from "@miwu/core/accounts/groups.ts";
import { groupCatalog } from "@miwu/core/accounts/pool-members.ts";
import { PoolSession } from "@miwu/core/accounts/pool-session.ts";
import { portableTurn, relayPoolStream } from "@miwu/core/accounts/pool-stream.ts";
import { runPiPool } from "@miwu/core/accounts/pi-pool.ts";
import { manageSchedulerAccounts } from "@miwu/core/accounts/manager.ts";
import { accountProxy } from "@miwu/core/accounts/proxy.ts";
import { autoSwitchGeneration, directSelection } from "@miwu/core/accounts/state.ts";
import { codexAuthIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account.ts";

const isolated = { skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR };
const token = "test." + Buffer.from(JSON.stringify({ sub: "member" })).toString("base64url") + ".test";
const auth = id => ({ tokens: { account_id: id, access_token: token } });
const vendor = "codex";
const call = (action, args = {}, desktop) => manageSchedulerAccounts({ action, vendor, ...args }, () => assert.fail(), desktop);

test("proxy pool validates edits and keeps secrets and direct defaults out of the response", isolated, async () => {
  const defaults = directSelection();
  const initial = (await call("proxy-list")).proxies;
  const save = options => call("proxy-save", { revision: initial.revision, name: "Office", ...options });
  for (const url of ["http://", "http://example.org/x", "http://test:0", "socks5://user:pass@server:1080",
    "http://user:secret@server:3128?key=secret", "http://user:%0d@host", "bad\naddress:80", "192.0.2.1"]) {
    await assert.rejects(save({ nodes: [{ url }] }), error => error.message === "invalid_proxy_url");
  }
  await assert.rejects(save({ nodes: [] }), /invalid_proxy_size/);
  await assert.rejects(save({ nodes: [{ url: "host:80", ip: "not an IP" }] }), /invalid_proxy_ip/);
  await assert.rejects(save({ nodes: [{ url: "host:80" }, { url: "http://host" }] }), /duplicate_proxy/);
  const url = "https://private:mysecret@server:8080/";
  const created = (await save({ nodes: [{ url, ip: "2001:db8::1" }] })).proxies;
  const [pool] = created.pools;
  assert.equal(created.bindings.codex, pool.id);
  assert.equal(pool.nodes[0].address, "https://server:8080");
  assert.equal(pool.nodes[0].authenticated, true);
  assert.doesNotMatch(JSON.stringify(created), /private|mysecret/);
  await assert.rejects(save({ nodes: [{ url }] }), /proxy_changed/);
  await assert.rejects(call("proxy-delete", { revision: created.revision, id: pool.id }), /proxy_in_use/);
  const edit = (await call("proxy-save", { revision: created.revision, id: pool.id, name: "Renamed",
    nodes: [{ id: pool.nodes[0].id, ip: "192.0.2.1" }] })).proxies;
  assert.equal(accountProxy(vendor, "fixture").url, url);
  assert.equal(accountProxy("claude-code", "fixture"), undefined);
  const bound = (await call("proxy-bind", { revision: edit.revision, vendor: "claude-code", poolId: pool.id })).proxies;
  assert.equal(accountProxy("claude-code", "fixture").url, url);
  const unbind = (await call("proxy-bind", { revision: bound.revision, poolId: null })).proxies;
  assert.equal(accountProxy(vendor, "fixture"), undefined);
  await assert.rejects(call("proxy-delete", { revision: unbind.revision, id: pool.id }), /proxy_in_use/);
  const clear = (await call("proxy-bind", { vendor: "claude-code", revision: unbind.revision, poolId: null })).proxies;
  assert.deepEqual((await call("proxy-delete", { revision: clear.revision, id: pool.id })).proxies.pools, []);
  assert.deepEqual(directSelection(), defaults);
});

test("folder, browser, automatic quota checks and native launches share the same pinned exit", isolated, async t => {
  const id = randomUUID();
  const dir = home(id, true);
  const temp = mkdtempSync(path.join(tmpdir(), "miwu-exits-"));
  const folder = path.join(temp, "accounts");
  const system = path.join(temp, "system");
  mkdirSync(folder);
  mkdirSync(system);
  const oldEnv = process.env;
  process.env = { HOME: temp, CODEX_HOME: system, PATH: temp, HTTPS_PROXY: "ambient", no_proxy: "*" };
  writeFileSync(path.join(temp, process.platform === "win32" ? "codex.exe" : "codex"), "", { mode: 0o700 });
  let args;
  const desktop = { command: "miwu", pickAccountFolder: async () => folder, launch: async argv => { args = argv; } };
  const invoke = (action, extra) => call(action, extra, desktop);
  t.after(async () => {
    configureAutoSwitch(vendor, false);
    await invoke("pool-clear");
    process.env = oldEnv;
    for (const file of [temp, dir]) rmSync(file, { recursive: true, force: true });
  });
  const subject = codexAuthIdentity(auth("a")).subject;
  saveFile(id, "account.json", { vendor, subject, label: "Work" });
  saveFile(id, "auth.json", auth("a"));
  for (const name of ["a", "b"]) writeFileSync(path.join(folder, name + ".json"), JSON.stringify(auth(name)));
  writeFileSync(path.join(system, "auth.json"), JSON.stringify(auth("a")));
  const start = (await call("proxy-list")).proxies;
  const first = "http://127.0.0.1:8123/";
  const second = "http://test:password@127.0.0.1:8124/";
  let state = (await call("proxy-save", { revision: start.revision, name: "Pool",
    nodes: [{ url: "127.0.0.1:8123" }, { url: second, ip: "198.51.100.2" }] })).proxies;
  const [pool] = state.pools;
  const [a, b] = (await invoke("pool-pick")).folder.files;
  assert.notEqual(a.proxy.nodeId, b.proxy.nodeId);
  assert.equal(a.proxy.pinned, false);
  const assign = (item, nodeId) => invoke("proxy-assign", { id: item.id, fileName: item.name, nodeId, revision: state.revision });
  await assert.rejects(assign(a, randomUUID()), /proxy_changed/);
  state = (await assign(a, pool.nodes[1].id)).proxies;
  state = (await assign(b, pool.nodes[0].id)).proxies;
  const imported = await invoke("import-account", { id: b.id, name: b.name, confirm: true });
  const importedHome = home(imported.imported.id);
  t.after(() => rmSync(importedHome, {recursive: true, force: true}));
  assert.deepEqual(imported.accounts.find(entry => entry.id === imported.imported.id).proxy, {nodeId: pool.nodes[0].id, pinned: true});
  assert.equal(cli(vendor, imported.imported.id).env.HTTPS_PROXY, first);
  writeFileSync(path.join(folder, "a.json"), JSON.stringify({ ...auth("a"), last_refresh: "updated" }));
  await assert.rejects(assign(a, null), /pool_changed/);
  const login = (await invoke("list", { poolVendor: vendor })).accounts.find(entry => entry.id === id);
  const rotated = (await invoke("pool-list")).folder.files[0];
  assert.deepEqual(login.proxy, { nodeId: pool.nodes[1].id, pinned: true });
  assert.deepEqual(rotated.proxy, login.proxy);
  assert.doesNotMatch(JSON.stringify([login, rotated]), /password|access_token/);
  assert.equal(await currentPoolProxy(vendor), second);
  const plan = cli(vendor, id);
  assert.equal(plan.env.HTTPS_PROXY, second);
  assert.equal(plan.env.https_proxy, second);
  assert.notEqual(plan.env.no_proxy, "*");
  assert.equal(process.env.HTTPS_PROXY, "ambient");
  await invoke("proxy-launch");
  assert.deepEqual(args, ["account", "run", "codex", "--pool"]);

  const checked = [];
  const usage = async (_, options, proxy) => {
    const workspace = options.headers["ChatGPT-Account-Id"];
    checked.push([workspace, proxy]);
    return Response.json({ rate_limit: { primary_window: { used_percent: workspace === "a" ? 100 : 20 } } });
  };
  configureAutoSwitch(vendor, true);
  assert.equal(await checkAutoSwitch(vendor, usage), "switched");
  assert.deepEqual(checked, [["a", second], ["b", first]]);
  assert.equal(await currentPoolProxy(vendor), first);
  state = (await invoke("proxy-assign", { id, nodeId: null, revision: state.revision })).proxies;
  assert.equal((await invoke("pool-list")).folder.files[0].proxy.pinned, false);
  state = (await invoke("proxy-save", { revision: state.revision, name: pool.name, id: pool.id, nodes: [{ id: pool.nodes[1].id }] })).proxies;
  assert.equal(await currentPoolProxy(vendor), second);
  await invoke("proxy-bind", { revision: state.revision, poolId: null });
  await assert.rejects(runDirect(vendor, [], "pool", async () => assert.fail()), /pool_proxy_required/);
  assert.equal(await runDirect(vendor, [], undefined, async (_, env) => env.HTTPS_PROXY), "ambient");
});

test("an assigned quota request tunnels through its proxy even under NO_PROXY, and fails closed", isolated, async t => {
  const folder = mkdtempSync(path.join(tmpdir(), "miwu-proxy-quota-"));
  const proxy = createServer();
  const connections = [];
  proxy.on("connect", (req, socket) => {
    connections.push([req.url, req.headers["proxy-authorization"], req.headers.authorization]);
    socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const old = process.env.NO_PROXY;
  process.env.NO_PROXY = "*";
  const desktop = { command: "miwu", pickAccountFolder: async () => folder };
  t.after(async () => {
    if (old === undefined) delete process.env.NO_PROXY;
    else process.env.NO_PROXY = old;
    proxy.close();
    await call("pool-clear", {}, desktop);
    rmSync(folder, { recursive: true, force: true });
  });
  const before = (await call("proxy-list")).proxies;
  const settings = (await call("proxy-save", { revision: before.revision, name: "Local",
    nodes: [{ url: "http://user:secret@127.0.0.1:" + proxy.address().port }] })).proxies;
  writeFileSync(path.join(folder, "test.json"), JSON.stringify(auth("fixture")));
  const [item] = (await call("pool-pick", {}, desktop)).folder.files;
  const result = await readFolderQuota({ vendor, action: "pool-quota", ...item });
  assert.equal(result.state, "unavailable");
  await assert.rejects(call("proxy-check", {
    revision: settings.revision, nodeId: settings.pools.at(-1).nodes[0].id
  }), /proxy_check_failed/);
  const proxyAuth = "Basic " + Buffer.from("user:secret").toString("base64");
  assert.deepEqual(connections, [["chatgpt.com:443", proxyAuth, undefined], ["www.cloudflare.com:443", proxyAuth, undefined]]);
  await call("proxy-bind", { revision: settings.revision, poolId: null });
});

test("exit detection only uses the requested proxy, validates the IP and never echoes credentials", isolated, async () => {
  const { checkProxyExit } = await import("@miwu/core/accounts/proxy.ts");
  const revision = (await call("proxy-list")).proxies.revision;
  const request = { action: "proxy-check", revision, url: "http://private:secret@proxy.test:8080/" };
  const exit = await checkProxyExit(request, async (target, options, proxy) => {
    assert.equal(target, "https://www.cloudflare.com/cdn-cgi/trace");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers, undefined);
    assert.equal(proxy, request.url);
    return new Response("fl=fixture\r\nh=www.cloudflare.com\r\nip=2001:db8::1\r\ncolo=TEST\r\n");
  });
  assert.equal(exit, "2001:db8::1");
  assert.equal(await checkProxyExit(request, async () => new Response("ip=192.0.2.10\nloc=US")), "192.0.2.10");
  for (const trace of ["192.0.2.1", "warp=off", "ip=bad", "ip=192.0.2.2\nip=192.0.2.3", "ip=192.0.2.1\n" + "x".repeat(8192)]) {
    await assert.rejects(checkProxyExit(request, async () => new Response(trace)), /proxy_check_failed/);
  }
  await assert.rejects(checkProxyExit(request, async () => { throw Error(request.url); }),
    error => error.message === "proxy_check_failed");
  await assert.rejects(checkProxyExit({ ...request, url: undefined }, () => assert.fail()), /invalid_proxy_url/);
});

test("the proxy selected for a new login persists for Claude workers and reauthorization", {
  skip: !process.env.MIWU_INTERNAL_USER_DATA_DIR || process.platform === "win32"
}, async t => {
  const old = process.env;
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-proxy-login-"));
  const tool = path.join(dir, "claude");
  const { readFileSync } = await import("node:fs");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { claudePlan } = await import("@miwu/core/plugins/built-ins/account-scheduler/claude-account.ts");
  const invoke = (action, extra = {}) => call(action, { vendor: "claude-code", ...extra });
  process.env = { HOME: dir, PATH: dir + path.delimiter + path.dirname(process.execPath) };
  writeFileSync(tool, `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync("observed", process.env.HTTPS_PROXY + "\\n");
if (process.argv.includes("status")) console.log(JSON.stringify({ loggedIn:true, authMethod:"claude.ai", email:"user@example.test", configDirectory:process.cwd() }));
`, { mode: 0o700 });
  const state = (await call("proxy-list")).proxies;
  const saved = (await invoke("proxy-save", { revision: state.revision, name: "Claude",
    nodes: [{ url: "127.0.0.1:1111" }, { url: "127.0.0.1:2222" }] })).proxies;
  let id;
  t.after(() => {
    process.env = old;
    if (id) rmSync(home(id), { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  });
  async function login() {
    let result = await invoke("login", { id });
    for (let i = 0; i < 200 && result.login?.state === "pending"; i++) {
      await delay(20);
      result = await invoke("list");
    }
    assert.equal(result.login?.state, "done");
    return result.login.id;
  }
  id = await login();
  assert.equal(claudePlan(id).env.HTTPS_PROXY, "http://127.0.0.1:1111/");
  await invoke("proxy-assign", { revision: saved.revision, id, nodeId: saved.pools.at(-1).nodes[1].id });
  assert.equal(await login(), id);
  assert.equal(claudePlan(id).env.HTTPS_PROXY, "http://127.0.0.1:2222/");
  assert.deepEqual(readFileSync(path.join(home(id), "observed"), "utf8").trim().split("\n"),
    ["http://127.0.0.1:1111/", "http://127.0.0.1:1111/", "http://127.0.0.1:2222/", "http://127.0.0.1:2222/"]);
});

const basic = text => "Basic " + Buffer.from(text).toString("base64");
async function testNode(t, name) {
  const credentials = name + ":private";
  const upstream = createServer((req, res) => {
    assert.equal(req.headers["proxy-authorization"], basic(credentials));
    assert.equal(req.headers.authorization, "Bearer fixture");
    assert.equal(req.url, "http://example.test/path");
    res.end(name);
  });
  upstream.on("connect", (req, socket) => {
    assert.equal(req.headers["proxy-authorization"], basic(credentials));
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.url, "example.test:443");
    socket.on("error", () => socket.destroy());
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    socket.on("data", bytes => socket.write(name + ":" + bytes));
    socket.on("end", () => socket.end());
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  t.after(() => upstream.close());
  return { url: "http://" + credentials + "@127.0.0.1:" + upstream.address().port };
}

async function tunnel(url, name, expected = 200) {
  const req = request({ host: url.hostname, port: url.port, method: "CONNECT", path: "example.test:443",
    agent: false, headers: expected === 407 ? {} : { "Proxy-Authorization": basic(url.username + ":" + url.password) } });
  req.end();
  const [response, socket] = await once(req, "connect", { signal: AbortSignal.timeout(3000) });
  assert.equal(response.statusCode, expected);
  if (expected !== 200) { socket.destroy(); return; }
  socket.write("hello");
  const [data] = await once(socket, "data", { signal: AbortSignal.timeout(3000) });
  assert.equal(data.toString(), name + ":hello");
  return socket;
}

test("Codex keeps its process and active tunnels across automatic, manual and node switches", {
  skip: isolated.skip || process.platform === "win32", timeout: 20000
}, async t => {
  const temp = mkdtempSync(path.join(tmpdir(), "miwu-live-pool-"));
  const folder = path.join(temp, "accounts");
  const system = path.join(temp, "system");
  mkdirSync(folder);
  mkdirSync(system, { mode: 0o700 });
  const old = process.env;
  process.env = { HOME: temp, CODEX_HOME: system, PATH: temp, HTTPS_PROXY: "ambient", no_proxy: "*" };
  const invoke = (action, extra) => call(action, extra, { command: "miwu", pickAccountFolder: async () => folder });
  t.after(async () => {
    process.env = old;
    configureAutoSwitch(vendor, false);
    await invoke("pool-clear");
    rmSync(temp, { recursive: true, force: true });
  });
  writeFileSync(path.join(temp, "codex"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  for (const name of ["a", "b"]) writeFileSync(path.join(folder, name + ".json"), JSON.stringify(auth(name)));
  const target = path.join(system, "auth.json");
  writeFileSync(target, JSON.stringify(auth("a")));
  const nodes = [await testNode(t, "first"), await testNode(t, "second")];
  let { revision } = (await call("proxy-list")).proxies;
  const update = async (action, options) => {
    const { proxies } = await invoke(action, { ...options, revision });
    revision = proxies.revision;
    return proxies;
  };
  const pool = (await update("proxy-save", { name: "Live", nodes })).pools.at(-1);
  const [a, b] = (await invoke("pool-pick")).folder.files;
  const pin = (item, index) => update("proxy-assign", { id: item.id, fileName: item.name, nodeId: pool.nodes[index].id });
  await pin(a, 0);
  await pin(b, 1);
  let proxy;
  const closed = socket => once(socket, "close", { signal: AbortSignal.timeout(3500) });
  const usage = async (_, options) => Response.json({
    rate_limit: { primary_window: { used_percent: options.headers["ChatGPT-Account-Id"] === "b" ? 100 : 5 } }
  });
  let launches = 0;
  const exit = await runDirect(vendor, [], "pool", async (plan, env, _started, stop) => {
    launches++;
    assert.equal(stop, undefined);
    assert.ok(plan.args.includes('cli_auth_credentials_store="ephemeral"'));
    assert.ok(plan.args.includes('model_provider="miwu_pool"'));
    assert.ok(env.MIWU_CODEX_POOL_KEY);
    assert.ok(!plan.args.join(" ").includes(env.MIWU_CODEX_POOL_KEY));
    assert.equal(env.HTTPS_PROXY, env.http_proxy);
    assert.doesNotMatch(env.HTTPS_PROXY, /private/);
    proxy = new URL(env.HTTPS_PROXY);
    assert.equal(proxy.hostname, "127.0.0.1");
    await tunnel(proxy, null, 407);
    const working = await tunnel(proxy, "first");
    await invoke("pool-switch", { id: b.id, confirm: true });
    const second = await tunnel(proxy, "second");
    configureAutoSwitch(vendor, true);
    assert.equal(await checkAutoSwitch(vendor, usage), "switched");
    assert.equal(JSON.parse(readFileSync(target, "utf8")).tokens.account_id, "a");
    await tunnel(proxy, "first");
    await pin(a, 1);
    for (const [socket, name] of [[working, "first"], [second, "second"]]) {
      socket.write("continue");
      const [reply] = await once(socket, "data", { signal: AbortSignal.timeout(3000) });
      assert.equal(reply.toString(), name + ":continue");
    }
    const req = request({ host: proxy.hostname, port: proxy.port, path: "http://example.test/path", headers: {
      "Proxy-Authorization": basic(proxy.username + ":" + proxy.password), authorization: "Bearer fixture"
    } });
    req.end();
    const [response] = await once(req, "response");
    let body = "";
    for await (const chunk of response) body += chunk;
    assert.equal(body, "second");
    const detached = closed(await tunnel(proxy, "second"));
    await update("proxy-bind", { poolId: null });
    await tunnel(proxy, null, 503);
    await detached;
    await update("proxy-bind", { poolId: pool.id });
    writeFileSync(target, JSON.stringify(auth("unknown")));
    await tunnel(proxy, null, 503);
    writeFileSync(target, JSON.stringify(auth("a")));
    await pin(a, 0);
    await tunnel(proxy, "first");
    assert.equal(env.HTTPS_PROXY, proxy.href);
    return 7;
  }, true);
  assert.equal(exit, 7);
  assert.equal(launches, 1);
  await assert.rejects(tunnel(proxy, "first"), /ECONNREFUSED/);
  {
    const id = randomUUID();
    const dir = home(id, true);
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    saveFile(id, "account.json", { vendor, subject: codexAuthIdentity(auth("a")).subject, label: "A" });
    saveFile(id, "auth.json", auth("a"));
    delete process.env.CODEX_HOME;
    await runDirect(vendor, [], id, async (_, env) => {
      assert.equal(env.CODEX_HOME, dir);
      const fixed = new URL(env.HTTPS_PROXY);
      process.env.CODEX_HOME = system;
      await invoke("pool-switch", { id: b.id, confirm: true });
      const changed = closed(await tunnel(fixed, "first"));
      await pin(a, 1);
      await changed;
      await tunnel(fixed, "second");
      return 0;
    });
  }
  await update("proxy-bind", { poolId: null });
});

async function codexPoolFixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-response-pool-"));
  const folder = path.join(dir, "pool");
  mkdirSync(folder);
  const old = process.env;
  process.env = { HOME: dir, CODEX_HOME: dir };
  const invoke = (action, extra) => call(action, extra, { command: "miwu", pickAccountFolder: async () => folder });
  const urls = { a: "http://127.0.0.1:18080/", b: "http://127.0.0.1:18081/" };
  const data = {};
  for (const id of ["a", "b"]) {
    data[id] = { tokens: { account_id: id, access_token: token + "-" + id } };
    writeFileSync(path.join(folder, id + ".json"), JSON.stringify(data[id]));
  }
  writeFileSync(path.join(dir, "auth.json"), JSON.stringify(data.a));
  let { revision } = (await call("proxy-list")).proxies;
  const edit = async (action, extra) => {
    const settings = (await invoke(action, { revision, ...extra })).proxies;
    revision = settings.revision;
    return settings;
  };
  t.after(async () => {
    configureAutoSwitch(vendor, false);
    await invoke("pool-clear");
    await edit("proxy-bind", { poolId: null });
    process.env = old;
    rmSync(dir, { recursive: true, force: true });
  });
  const pool = (await edit("proxy-save", { name: randomUUID(), nodes: Object.values(urls).map(url => ({ url })) })).pools.at(-1);
  const files = (await invoke("pool-pick")).folder.files;
  for (const [index, file] of files.entries()) await edit("proxy-assign",
    { id: file.id, fileName: file.name, nodeId: pool.nodes[index].id });
  const resolve = async () => {
    const url = await currentPoolProxy(vendor);
    const id = Object.keys(urls).find(name => urls[name] === url);
    return id && { subject: codexAuthIdentity(data[id]).subject, url };
  };
  return { invoke, edit, files, data, urls, resolve, pool, dir };
}

test("Codex Responses pins a live stream and changes both token and proxy for subsequent tool calls and quota recovery", isolated, async t => {
  const { invoke, edit, files, data, urls, resolve } = await codexPoolFixture(t);
  const sent = [];
  let controller;
  let rejectB = false;
  let failed = false;
  const upstream = async (url, options, proxy) => {
    if (url.endsWith("/usage")) return Response.json({ rate_limit: {
      primary_window: { used_percent: options.headers["ChatGPT-Account-Id"] === "b" ? 100 : 0 }
    } });
    assert.equal(url, "https://chatgpt.com/backend-api/codex/responses");
    const headers = options.headers;
    const id = headers["chatgpt-account-id"];
    assert.equal(headers.authorization, "Bearer " + data[id].tokens.access_token);
    assert.equal(headers.cookie, undefined);
    assert.equal(headers["openai-organization"], undefined);
    assert.equal(headers["x-codex-turn-state"], undefined);
    assert.equal(headers["agent-version"], "fixture");
    assert.equal(headers["x-pi-session-id"], "pi");
    assert.equal(proxy, urls[id]);
    sent.push([id, JSON.parse(options.body)]);
    if (failed) throw Error("broken connection");
    if (rejectB && id === "b") return new Response("limit", { status: 429 });
    if (sent.length === 1) return new Response(new ReadableStream({
      start(c) { controller = c; c.enqueue(Buffer.from("first ")); }
    }), { headers: { "content-type": "text/event-stream" } });
    return new Response("done-" + id);
  };
  await withCodexPool(resolve, async (args, env) => {
    const base = args.at(-1).split('base_url="')[1].split('"')[0];
    const post = (input, key = env.MIWU_CODEX_POOL_KEY, route = "/responses") => fetch(base + route, {
      method: "POST", headers: { authorization: "Bearer " + key, "chatgpt-account-id": "stale", cookie: "private",
        "openai-organization": "other", "thread-id": "fixture", "x-codex-turn-state": "stale",
        "agent-version": "fixture", "x-pi-session-id": "pi" },
      body: JSON.stringify({ input, model: "fixture", stream: true })
    });
    assert.equal((await post([], "wrong")).status, 401);
    assert.equal((await post([], undefined, "/other")).status, 404);
    const running = await post("first");
    await invoke("pool-switch", { id: files[1].id, confirm: true });
    const tool = { type: "function_call_output", call_id: "tool", output: "continue" };
    assert.equal(await (await post([{ type: "reasoning", encrypted_content: "old" }, tool])).text(), "done-b");
    assert.deepEqual(sent[1][1].input, [tool]);
    controller.enqueue(Buffer.from("finished"));
    controller.close();
    assert.equal(await running.text(), "first finished");
    rejectB = true;
    assert.equal((await post([tool])).status, 429);
    configureAutoSwitch(vendor, true);
    assert.equal(await (await post([tool])).text(), "done-a");
    assert.deepEqual(sent.map(([id]) => id), ["a", "b", "b", "b", "a"]);
    assert.deepEqual(sent.at(-1)[1].input, [tool]);
    failed = true;
    assert.equal((await post([tool])).status, 503);
    assert.equal(sent.length, 6);
    await edit("proxy-bind", { poolId: null });
    assert.equal((await post([tool])).status, 503);
    assert.equal(sent.length, 6);
  }, upstream);
});

const frame = (type, fields = {}) => "event: " + type + "\r\ndata: " + JSON.stringify({ type, ...fields }) + "\r\n\r\n";
const opening = ": ok\r\n\r\n" + frame("response.created", { response: { id: "first" } }) + frame("response.in_progress");
const exhausted = frame("response.failed", { response: { error: { code: "usage_limit_reached", message: "额度已耗尽" } } });
const complete = frame("response.completed", { response: { id: "second" } });

async function withStreamPool(t, run, agent = "codex") {
  const { urls, data, resolve } = await codexPoolFixture(t);
  const state = { sent: [], checks: [], used: { a: 100, b: 30 }, reply: { a: opening + exhausted, b: complete } };
  const upstream = async (url, options, proxy) => {
    if (url.endsWith("/usage")) {
      const id = options.headers["ChatGPT-Account-Id"];
      assert.equal(proxy, urls[id]);
      state.checks.push(id);
      return Response.json({ rate_limit: { primary_window: { used_percent: state.used[id] } } });
    }
    const id = options.headers["chatgpt-account-id"];
    assert.equal(proxy, urls[id]);
    assert.equal(options.headers.authorization, "Bearer " + data[id].tokens.access_token);
    state.sent.push({ id, body: JSON.parse(options.body) });
    const reply = state.reply[id];
    const stream = typeof reply !== "string" ? reply : new ReadableStream({
      start(controller) {
        // Exercise boundaries inside UTF-8, JSON fields and CRLF separators.
        const bytes = Buffer.from(reply);
        for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.subarray(i, i + 3));
        controller.close();
      }
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
  };
  configureAutoSwitch(vendor, true);
  await withCodexPool(resolve, async (args, env) => {
    const base = args.at(-1).split('base_url="')[1].split('"')[0];
    const post = (body = {}, signal, thread = "task") => fetch(base + "/responses", {
      method: "POST", headers: { authorization: "Bearer " + env.MIWU_CODEX_POOL_KEY,
        ...(thread && { [agent === "pi" ? "session-id" : "thread-id"]: thread }) },
      body: JSON.stringify({ model: "test", stream: true, input: [], ...body }), signal
    });
    await run(state, post, data);
  }, upstream, { agent });
}

test("Pi forwards the first delta without waiting and reconnects by session with the completed tool result", isolated,
  t => withStreamPool(t, async (state, post) => {
    let writer;
    const text = opening + frame("response.output_text.delta", { delta: "first part" });
    state.reply.a = new ReadableStream({ start(c) { writer = c; c.enqueue(Buffer.from(text)); } });
    const input = [{ role: "user", content: "read" }, { type: "function_call", call_id: "step", name: "read" },
      { type: "function_call_output", call_id: "step", output: "fixture-result" }];
    const reader = (await post({ input }, AbortSignal.timeout(4000))).body.getReader();
    let delivered = "";
    while (!delivered.includes("first part")) {
      const next = await reader.read();
      assert.equal(next.done, false);
      delivered += Buffer.from(next.value);
    }
    assert.deepEqual(state.checks, []);
    writer.enqueue(Buffer.from(exhausted));
    writer.close();
    assert.equal((await reader.read()).done, true);
    assert.equal(await (await post({ input })).text(), complete);
    assert.deepEqual(state.sent.map(row => row.id), ["a", "b"]);
    assert.deepEqual(state.sent[1].body.input, input);
  }, "pi"));

test("automatic recovery stays in one thread and does not strip new reasoning or change the system login",
  isolated, t => withStreamPool(t, async (state, post, data) => {
    const reasoning = encrypted_content => ({ type: "reasoning", encrypted_content });
    const old = reasoning("previous");
    const fresh = reasoning("new");
    assert.equal(await (await post({ input: [old] })).text(), complete);
    assert.equal(await (await post({ input: [old, fresh] })).text(), complete);
    assert.deepEqual(state.sent.at(-1).body.input, [fresh]);
    state.reply.a = complete;
    assert.equal(await (await post({}, undefined, "two")).text(), complete);
    assert.deepEqual(state.sent.map(x => x.id), ["a", "b", "b", "a"]);
    assert.deepEqual(JSON.parse(readFileSync(path.join(process.env.CODEX_HOME, "auth.json"))), data.a);
    assert.equal(latestPoolEvent().reason, "quota");
  }));

test("no native reconnect without a stable thread id", isolated, t => withStreamPool(t, async (state, post) => {
  const partial = opening + frame("response.output_text.delta", { delta: "partial" }) + exhausted;
  state.reply.a = partial;
  assert.equal(await (await post({}, undefined, "")).text(), partial);
  assert.deepEqual(state.checks, []);
}));

test("earliest reset selects the first login once, then respects the active thread's threshold", isolated, async t => {
  const { resolve, data, dir } = await codexPoolFixture(t);
  const target = path.join(dir, "auth.json");
  const original = readFileSync(target, "utf8");
  const a = codexAuthIdentity(data.a).subject;
  const b = codexAuthIdentity(data.b).subject;
  const periods = { a: [90, 6], b: [30, 1] };
  const session = new PoolSession(resolve, async (_, options) => {
    const [remaining, days] = periods[options.headers["ChatGPT-Account-Id"]];
    return Response.json({ rate_limit: { primary_window: { used_percent: 100 - remaining, limit_window_seconds: 604800,
      reset_at: Math.floor(Date.now() / 1000) + days * 86400 } } });
  });
  await session.open();
  t.after(() => {
    session.close();
    configureAutoSwitch(vendor, false, { strategy: "quota", threshold: 0 });
  });
  configureAutoSwitch(vendor, true, { strategy: "earliest-reset", threshold: 10 });
  const generation = autoSwitchGeneration(vendor);
  const binding = await session.bind("new", true);
  assert.equal(binding.member.subject, b);
  assert.equal((await session.bind("referenced", false)).member.subject, a);
  periods.a = [95, 0.5];
  assert.equal((await session.bind("new", true)).member.subject, b);
  assert.equal((await session.bind("other", true)).member.subject, a);
  const recover = () => session.recover(binding, b, generation, AbortSignal.timeout(2000), new Set([b]));
  assert.equal(await recover(), false);
  periods.b = [10, 1];
  assert.equal(await recover(), true);
  assert.equal(binding.member.subject, a);
  assert.equal(readFileSync(target, "utf8"), original);
});

test("canceling a quota waiter cannot cancel recovery in another thread", isolated, async t => {
  const { resolve, data } = await codexPoolFixture(t);
  const start = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const session = new PoolSession(resolve, async (_, options) => {
    const id = options.headers["ChatGPT-Account-Id"];
    if (id === "a") { start.resolve(); await gate.promise; }
    return Response.json({ rate_limit: { primary_window: { used_percent: id === "a" ? 100 : 0 } } });
  });
  await session.open();
  t.after(() => session.close());
  configureAutoSwitch(vendor, true);
  const generation = autoSwitchGeneration(vendor);
  const a = codexAuthIdentity(data.a).subject;
  const first = await session.bind("first");
  const second = await session.bind("second");
  const cancel = new AbortController();
  const p = session.recover(first, a, generation, cancel.signal, new Set([a]));
  await start.promise;
  const q = session.recover(second, a, generation, AbortSignal.timeout(2000), new Set([a]));
  cancel.abort();
  gate.resolve();
  assert.deepEqual(await Promise.all([p, q]), [false, true]);
  assert.equal(first.member.subject, a);
  assert.equal(second.member.subject, codexAuthIdentity(data.b).subject);
  assert.equal(await session.auxiliary(), undefined);
});

test("saved login rotation after 401 uses the new token on the same node, leaving both copies intact", isolated, async t => {
  const { resolve, data, urls, dir } = await codexPoolFixture(t);
  const id = randomUUID();
  const temp = home(id, true);
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  saveFile(id, "account.json", { vendor, subject: codexAuthIdentity(data.a).subject, label: "Saved A" });
  saveFile(id, "auth.json", data.a);
  const seen = [];
  await withCodexPool(resolve, async (_, env, __, base) => {
    const response = await fetch(base + "/responses", { method: "POST", headers: { authorization: "Bearer " + env.MIWU_CODEX_POOL_KEY },
      body: JSON.stringify({ input: "test" }) });
    assert.equal(await response.text(), "ok");
  }, async (_, options, proxy) => {
    seen.push([options.headers.authorization, proxy]);
    if (seen.length === 1) {
      saveFile(id, "auth.json", { tokens: { ...data.a.tokens, access_token: token + "-new" } });
      return new Response("expired", { status: 401 });
    }
    return new Response("ok");
  });
  assert.deepEqual(seen, [["Bearer " + token + "-a", urls.a], ["Bearer " + token + "-new", urls.a]]);
  for (const name of ["auth.json", "pool/a.json"]) assert.deepEqual(JSON.parse(readFileSync(path.join(dir, name))), data.a);
});

test("exclusive exits require an explicit owner and never accept another login or gateway credential", isolated, async t => {
  const { data, files, pool, edit, invoke } = await codexPoolFixture(t);
  for (const file of files) await edit("proxy-assign", { id: file.id, fileName: file.name, nodeId: null });
  const settings = await edit("proxy-save", { name: pool.name, id: pool.id,
    nodes: pool.nodes.map(n => ({ id: n.id, exclusive: true })) });
  const a = codexAuthIdentity(data.a).subject;
  assert.throws(() => accountProxy(vendor, a), /proxy_assignment_required/);
  assert.equal((await invoke("pool-list")).folder.files.length, 2);
  const pin = i => edit("proxy-assign", { id: files[i].id, fileName: files[i].name, nodeId: pool.nodes[0].id });
  await pin(0);
  await assert.rejects(pin(1), /proxy_exclusive/);
  assert.equal(accountProxy(vendor, a).assignment.nodeId, pool.nodes[0].id);
  const catalog = await groupCatalog({ Providers: [{ id: "gateway", name: "Test" }] }, false);
  const key = catalog.members.find(m => m.kind === "gateway").key;
  assert.throws(() => editGroups({ action: "group-save", name: "other", members: [key], profiles: [],
    exits: { [key]: pool.nodes[0].id }, revision: catalog.revision }, catalog), /proxy_exclusive/);
  assert.equal((await call("proxy-list")).proxies.revision, settings.revision + 1);
});

test("exit verification blocks mismatched IPs before model or tunnel access and caches only success", isolated, async t => {
  const { resolve, urls, edit, pool } = await codexPoolFixture(t);
  await edit("proxy-save", { name: pool.name, id: pool.id, nodes: [
    { id: pool.nodes[0].id, ip: "192.0.2.1", verify: true }, { id: pool.nodes[1].id }
  ] });
  let checks = 0;
  const session = new PoolSession(resolve, async (url, options, proxy) => {
    assert.equal(url, "https://www.cloudflare.com/cdn-cgi/trace");
    assert.equal(options.headers, undefined);
    assert.equal(proxy, urls.a);
    return new Response(++checks <= 2 ? "ip=192.0.2.2" : "ip=192.0.2.1");
  });
  await session.open();
  t.after(() => session.close());
  const binding = await session.bind("test");
  await assert.rejects(session.acquire(binding), /proxy_exit_changed/);
  assert.equal(latestPoolEvent().reason, "proxy");
  await assert.rejects(session.auxiliary(), /proxy_exit_changed/);
  (await session.acquire(binding)).release();
  assert.equal((await session.auxiliary()).url, urls.a);
  assert.equal(checks, 3);
});

test("the pool forwards a partial answer immediately, continuing UTF-8 text on one stream with the same tool results", async () => {
  const headers = { "content-type": "text/event-stream" };
  const chunk = (id, content) => "data: " + JSON.stringify({ id, choices: [{ index: 0, delta: { role: "assistant", content } }] }) + "\r\n\r\n";
  const first = chunk("first", "收到✓");
  const tool = { role: "tool", tool_call_id: "done", content: "fixture" };
  const input = { messages: [tool] };
  let writer, attempts = 0;
  const upstream = new Response(new ReadableStream({ start(c) { writer = c; } }), { headers });
  const relay = relayPoolStream(upstream, input, AbortSignal.timeout(2000), async body => {
    attempts++;
    assert.deepEqual(body.messages.slice(0, 2), [tool, { role: "assistant", content: "收到✓" }]);
    assert.equal(input.messages.length, 1);
    return new Response(chunk("second", "完成") + "data: [DONE]\n\n", { headers });
  });
  const reader = relay.body.getReader();
  for (const byte of Buffer.from(first)) writer.enqueue(Uint8Array.of(byte));
  assert.equal(Buffer.from((await reader.read()).value).toString(), first);
  assert.equal(attempts, 0);
  writer.enqueue(Buffer.from(exhausted + "data: [DONE]\n\n"));
  const second = JSON.parse(Buffer.from((await reader.read()).value).toString().slice(6));
  assert.equal(second.id, "first");
  assert.deepEqual(second.choices[0].delta, { content: "完成" });
  assert.equal(Buffer.from((await reader.read()).value).toString(), "data: [DONE]\n\n");
  assert.equal((await reader.read()).done, true);
  assert.equal(attempts, 1);

  // Some clients receive the assistant role and ID before the first token.
  const opening = chunk("first", "");
  const switched = relayPoolStream(new Response(opening + exhausted, { headers }), input, AbortSignal.timeout(2000),
    async body => {
      assert.equal(body, input);
      return new Response(chunk("second", "完成"), { headers });
    });
  assert.equal(await switched.text(), opening + 'data: {"id":"first","choices":[{"index":0,"delta":{"content":"完成"}}]}\n\n');
});

test("block streams reject signed or stored inputs and never convert a second failure into a success", async () => {
  const headers = { "content-type": "text/event-stream" };
  const messages = [{ role: "user", content: "Hello" }];
  const opening = frame("message_start", { message: { role: "assistant", type: "message", content: [] } }) +
    frame("content_block_start", { index: 0, content_block: { type: "text", text: "" } }) +
    frame("content_block_delta", { index: 0, delta: { type: "text_delta", text: "visible" } });
  const quota = frame("error", { code: "insufficient_quota" });
  const tool = frame("content_block_start", { index: 1, content_block: { type: "tool_use" } });
  const response = text => new Response(text, { headers });
  for (const invalid of [tool, "", frame("unknown"), quota]) {
    let attempts = 0;
    const relay = relayPoolStream(response(opening + quota), { messages }, AbortSignal.timeout(2000), async () => {
      attempts++;
      return response(invalid);
    }, undefined, "anthropic_messages");
    assert.equal(await relay.text(), opening + quota);
    assert.equal(attempts, 1);
  }
  for (const [protocol, input, first] of [
    ["anthropic_messages", { messages }, opening + tool],
    ["openai_responses", { input: [] }, frame("response.created", { response: { id: "r" } })],
    ["openai_responses", { input: [], store: false }, frame("response.output_item.added", { item: { type: "function_call" } })]
  ]) {
    let attempts = 0;
    const relay = relayPoolStream(response(first + quota), input, AbortSignal.timeout(2000),
      async () => { attempts++; }, undefined, protocol);
    assert.equal(await relay.text(), first + quota);
    assert.equal(attempts, 0);
  }
});

test("recovery preserves unknown events, tools, terminal markers, non-quota failures and cancellation", async () => {
  const headers = { "content-type": "text/event-stream" };
  for (const body of [{ previous_response_id: "owned" }, { conversation: "owned" }, { tools: [{ type: "mcp" }] },
    { messages: [{ content: [{ type: "thinking", signature: "signed" }] }] },
    { input: [{ type: "item_reference", id: "owned" }] }, { input: [{ encrypted_content: "secret" }] },
    { text: { format: { type: "json_schema" } } }, { output_config: { format: { type: "json_schema" } } },
    { tools: [{ type: "web_search" }] }, { tools: [{ codeExecution: {} }] }, { n: 2 }, { response_format: {} }])
    assert.equal(portableTurn(body), false);
  const chunk = choice => "data: " + JSON.stringify({ choices: [choice] }) + "\n\n";
  for (const prefix of [chunk({ delta: { tool_calls: [{ index: 0 }] } }), chunk({ delta: {}, finish_reason: "stop" }),
    chunk({ delta: { content: "a".repeat(256 * 1024) } }), frame("response.output_item.done", { item: { type: "function_call" } }),
    frame("message_stop"), frame("unknown"), "data: [DONE]\n\n", "data: invalid\n\n",
    'data: {"candidates":[{"content":{"parts":[{"functionCall":{}}]}}]}\n\n']) {
    const original = prefix + exhausted;
    const response = relayPoolStream(new Response(original, { headers }), {}, AbortSignal.timeout(2000), assert.fail);
    assert.equal(await response.text(), original);
  }
  for (const code of ["model_rate_limit_exceeded", "other"]) {
    const error = frame("error", { error: { code } });
    assert.equal(await relayPoolStream(new Response(error, { headers }), {}, AbortSignal.timeout(2000), assert.fail).text(), error);
  }
  let canceled = 0;
  const source = new Response(new ReadableStream({ cancel() { canceled++; } }), { headers });
  await relayPoolStream(source, {}, AbortSignal.timeout(2000), assert.fail).body.cancel();
  assert.equal(canceled, 1);
  const fail = () => new Response(exhausted, { headers });
  assert.equal(await relayPoolStream(fail(), {}, AbortSignal.timeout(2000), async () => undefined).text(), exhausted);
  assert.equal(await relayPoolStream(fail(), {}, AbortSignal.timeout(2000), async () => new Response("limited", { status: 429 })).text(), exhausted);
  assert.equal(await relayPoolStream(fail(), {}, AbortSignal.timeout(2000), async () => new Response(complete, { headers })).text(), complete);
});

test("Pi honors directory scope, excludes outside credentials and cannot replay partial output", isolated, async t => {
  const { data, urls, dir } = await codexPoolFixture(t);
  writeFileSync(path.join(dir, process.platform === "win32" ? "pi.exe" : "pi"), "", { mode: 0o700 });
  process.env.PATH = dir;
  const catalog = await groupCatalog({}, true);
  const b = codexAuthIdentity(data.b).subject;
  const updated = editGroups({ action: "group-save", revision: catalog.revision, name: "Team", members: [b], profiles: [] }, catalog);
  const id = updated.groups.at(-1).id;
  t.after(() => {
    bindProject("pi");
    editGroups({ action: "group-delete", id, revision: poolGroups().revision }, { ...catalog, ...poolGroups() });
  });
  bindProject("pi", "Team");
  assert.equal(projectGroup("pi").id, id);
  assert.equal(projectGroup("codex"), undefined);
  assert.throws(() => editGroups({ action: "group-delete", id, revision: updated.revision }, updated), /group_in_use/);
  assert.throws(() => editGroups({ action: "group-delete", id, revision: catalog.revision }, catalog), /pool_changed/);
  configureAutoSwitch(vendor, true);
  let checked = 0;
  let requests = 0;
  const partial = opening + frame("response.output_text.delta", { delta: "partial" }) + exhausted;
  const result = await runPiPool([], undefined, "example", async (plan, env) => {
    const models = readFileSync(path.join(env.PI_CODING_AGENT_DIR, "models.json"), "utf8");
    assert.ok(!models.includes(env.MIWU_CODEX_POOL_KEY) && !models.includes(token));
    assert.ok(env.PI_CODING_AGENT_SESSION_DIR.includes(id));
    const { baseUrl } = JSON.parse(models).providers.miwu_pool;
    const post = model => fetch(baseUrl + "/responses", { method: "POST",
      headers: { authorization: "Bearer " + env.MIWU_CODEX_POOL_KEY, "thread-id": "pi-test" },
      body: JSON.stringify({ model, input: [] }) });
    assert.equal((await post("other")).status, 403);
    assert.equal(await (await post("example")).text(), partial);
    assert.equal(checked, 0);
    assert.equal((await post("example")).status, 429);
    assert.equal(checked, 1);
    return 0;
  }, async (url, options, proxy) => {
    assert.equal(proxy, urls.b);
    if (url.endsWith("/usage")) {
      checked++;
      return Response.json({ rate_limit: { primary_window: { used_percent: 100 } } });
    }
    assert.equal(options.headers["chatgpt-account-id"], "b");
    if (requests++) return new Response("limited", { status: 429 });
    return new Response(partial, { headers: { "content-type": "text/event-stream" } });
  });
  assert.equal(result, 0);
  assert.equal(requests, 2);
});

test("Codex retries a quota failure before output inside the same request, preserving previous tool results only once",
  isolated, t => withStreamPool(t, async (state, post) => {
    const tool = { type: "function_call_output", call_id: "previous", output: "already ran" };
    assert.equal(await (await post({ input: [{ type: "reasoning", encrypted_content: "private" }, tool] })).text(), complete);
    assert.deepEqual(state.sent.map(call => call.id), ["a", "b"]);
    assert.deepEqual(state.checks, ["a", "b"]);
    assert.deepEqual(state.sent[1].body.input, [tool]);
  }));

test("Codex keeps the streamed tool call, switches on late quota failure and requires its result on native reconnect",
  isolated, t => withStreamPool(t, async (state, post) => {
    let writer;
    const call = { type: "function_call", call_id: "step", name: "one_time_action", arguments: "{}" };
    const partial = opening + frame("response.output_item.done", { item: call });
    state.reply.a = new ReadableStream({ start(c) { writer = c; c.enqueue(Buffer.from(partial)); } });
    const first = await post();
    assert.deepEqual(state.checks, []);
    writer.enqueue(Buffer.from(exhausted));
    writer.close();
    assert.equal(await first.text(), partial);
    assert.deepEqual(state.sent.map(call => call.id), ["a"]);
    assert.deepEqual(state.checks, ["a", "b"]);
    assert.equal((await post({ input: [call] })).status, 409);
    const output = { type: "function_call_output", call_id: "step", output: "done" };
    assert.equal(await (await post({ input: [call, output] })).text(), complete);
    assert.deepEqual(state.sent.map(call => call.id), ["a", "b"]);
    assert.deepEqual(state.sent[1].body.input, [call, output]);
  }));

test("a partial Codex answer allows a single native reconnect, never a second automatic replay",
  isolated, t => withStreamPool(t, async (state, post) => {
    const text = opening + frame("response.output_text.delta", { delta: "正在处理" });
    state.reply.a = text + frame("error", { code: "rate_limit_exceeded" });
    state.reply.b = opening + exhausted;
    assert.equal(await (await post()).text(), text);
    state.used = { a: 0, b: 100 };
    assert.equal(await (await post()).text(), opening + exhausted);
    assert.deepEqual(state.sent.map(call => call.id), ["a", "b"]);
    assert.deepEqual(state.checks, ["a", "b"]);
  }));

test("Codex preserves original stream errors if recovery is disabled, unconfirmed or unsafe",
  isolated, t => withStreamPool(t, async (state, post) => {
    const unchanged = async (content, body) => {
      state.reply.a = content;
      assert.equal(await (await post(body)).text(), content);
    };
    configureAutoSwitch(vendor, false);
    await unchanged(opening + exhausted);
    configureAutoSwitch(vendor, true);
    await unchanged(opening + exhausted, { previous_response_id: "old" });
    await unchanged(opening + exhausted, { conversation: "old" });
    await unchanged(opening + frame("error", { code: "model_rate_limit_exceeded" }));
    await unchanged(opening + frame("response.failed", { response: { error: { code: "server_error" } } }));
    await unchanged(opening + frame("response.output_item.done", { item: { type: "mcp_call" } }) + exhausted);
    await unchanged(opening + frame("response.output_item.added", { item: { type: "mcp_call" } }) + exhausted);
    await unchanged(opening + frame("response.incomplete", { response: { incomplete_details: { reason: "max_output_tokens" } } }));
    assert.deepEqual(state.checks, []);
    state.used.a = 40;
    await unchanged(opening + exhausted);
    state.used = { a: 100, b: 100 };
    await unchanged(opening + exhausted);
    assert.deepEqual(state.checks, ["a", "a", "b"]);
    assert.ok(state.sent.every(call => call.id === "a"));
  }));
