import assert from "node:assert/strict";
import { once } from "node:events";
import * as https from "node:https";
import { createCodexAppSessionClient } from "@miwu/core/agents/codex/app-session-client.ts";
import { codexAppApiCertificate } from "@miwu/core/agents/codex/app-api-certificate.ts";
import { createCodexAppSessionService } from "@miwu/core/agents/codex/app-session-service.ts";
import { startCodexAppNetResponder } from "@miwu/core/agents/codex/app-net-responder.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocketServer } from "ws";
import { queryCodexRemoteCli } from "@miwu/core/agents/codex/remote-cli.ts";
import { createCodexAppRemoteSource } from "@miwu/core/agents/codex/app-remote-source.ts";
import { codexRemoteCliUrl } from "@miwu/core/contracts/codex-remote.ts";

async function listen(t, onMessage, options = {}) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, ...options });
  await once(server, "listening");
  t.after(() => {
    for (const client of server.clients) client.terminate();
    server.close();
  });
  server.on("connection", (ws, request) => {
    ws.on("message", raw => onMessage(ws, JSON.parse(raw.toString()), request));
  });
  return `ws://127.0.0.1:${server.address().port}/rpc`;
}

function reply(socket, id, result) {
  socket.send(JSON.stringify({ id, result }));
}

test("desktop usage and plugin endpoints request separate sets of RPCs", async t => {
  const methods = [];
  const url = await listen(t, (ws, q) => {
    if (q.method === "initialize") return reply(ws, q.id, {});
    if (q.method === "initialized") return;
    methods.push(q.method);
    if (q.method === "account/rateLimits/read") return reply(ws, q.id, { rateLimits: { primary: { usedPercent: 20 } } });
    reply(ws, q.id, q.method === "plugin/list" ? { marketplaces: [] } : { data: [] });
  });
  const profile = { id: "one", agent: "codex", enabled: true, codexRemoteCliUrl: url, codexRemoteCliForward: true };
  const config = async () => ({ profile: { enabled: true, profiles: [profile] } });
  const read = createCodexAppRemoteSource(profile, config, undefined, "limits");
  const snapshot = await read();
  assert.equal(snapshot.data.limits.data[0].windows[0].usedPercent, 20);
  assert.deepEqual(snapshot.data.catalogs, []);
  assert.deepEqual(methods.splice(0), ["account/rateLimits/read"]);
  const plugins = await createCodexAppRemoteSource(profile, config, undefined, "plugins")();
  assert.deepEqual(plugins.data.limits.data, []);
  assert.deepEqual(methods, ["plugin/list", "plugin/list", "plugin/list"]);
});

test("native plugin directory reads use authenticated HTTPS, safe local search, paging and read-only remote details", async t => {
  const calls = [];
  const plugin = name => ({
    name, id: name + "@created-by-me-remote", remotePluginId: "plugin_" + name,
    version: "2.0", installed: true, interface: { shortDescription: "Testing", developerName: "Studio", logo: "/secret" }
  });
  const url = await listen(t, (ws, q) => {
    if (q.method === "initialize") return reply(ws, q.id, {});
    if (q.method === "initialized") return;
    calls.push(q);
    if (q.method === "plugin/share/list") return reply(ws, q.id, { data: [] });
    if (q.method === "plugin/list") {
      const kind = q.params.marketplaceKinds[0];
      const plugins = kind === "created-by-me-remote" ? [
        plugin("one"), plugin("two"), plugin("one"), { ...plugin("hidden"), availability: "DISABLED_BY_ADMIN" },
        { name: "bad", remotePluginId: "/secret" }
      ] : [plugin(kind === "workspace-directory" ? "work" : "shared")];
      return reply(ws, q.id, { marketplaces: [{ plugins }] });
    }
    if (q.method === "plugin/read" && q.params.pluginName === "plugin_one") return reply(ws, q.id, { plugin: {
      summary: plugin("one"), marketplaceName: "created-by-me-remote", description: "Full text",
      skills: [{ name: "Read", path: "/secret" }], mcpServers: ["notes"], apps: [{ id: "secret", name: "Wiki" }]
    } });
    ws.send(JSON.stringify({ id: q.id, error: { code: -32601 } }));
  });
  const profile = { id: "one", agent: "codex", enabled: true, surface: "app", scope: "miwu",
    codexRemoteCliUrl: url, codexRemoteCliForward: true };
  const sessions = createCodexAppSessionService(async () => ({ profile: { enabled: true, profiles: [profile] } }));
  const key = "x".repeat(43);
  sessions.register(profile, key);
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-plugin-directory-"));
  const tls = codexAppApiCertificate(root);
  const logPath = path.join(root, "api.log");
  const api = await startCodexAppNetResponder({
    listenPort: 0, logPath, tls, pluginDirectory: sessions.plugins, appServerRead: sessions.appServerRead
  });
  const desktop = createCodexAppSessionClient({
    MIWU_CODEX_REMOTE_CLI_URL: url, MIWU_PROFILE_SURFACE: "app", MIWU_CODEX_ISOLATED_IDENTITY: "1",
    MIWU_CODEX_USAGE_BINDING: key, MIWU_CODEX_USAGE_CA: Buffer.from(tls.cert).toString("base64"),
    MIWU_CODEX_WORKSPACE_BACKEND_ORIGIN: api.baseUrl
  }, https);
  const card = (pluginName, marketplacePath = null) => new Promise(resolve => {
    const params = { remoteMarketplaceName: "openai-curated-remote", pluginName, marketplacePath };
    if (!desktop.forward(JSON.stringify({ id: 0, method: "plugin/read", params }), resolve)) resolve(undefined);
  });
  t.after(() => { api.close(); rmSync(root, { recursive: true, force: true }); });
  const request = (route, method = "GET", binding = key) => new Promise((resolve, reject) => {
    const claims = { miwu_usage: binding, "https://api.openai.com/auth": {
      chatgpt_user_id: "miwu-virtual-user", chatgpt_account_id: "miwu-virtual-account"
    } };
    const authorization = "Bearer e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".miwu-virtual";
    https.get(api.baseUrl + route, { ca: tls.cert, family: 4, method, headers: { authorization } }, res => {
      let body = "";
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : undefined }));
    }).on("error", reject);
  });
  const base = "/ps/plugins/";
  const list = base + "list?scope=USER&limit=1";
  assert.equal(await card("plugin_one"), undefined);
  assert.equal((await request(list, "GET", "other")).status, 404);
  assert.equal((await request(base + "plugin_one", "POST")).status, 404);
  for (const route of ["list?scope=GLOBAL", "list?scope=USER&limit=0", "workspace/shared?path=/secret",
    "search?scope=USER&pageToken=bad", "plugin_one?includeSharePrincipals=true", "plugin_one/install"]) {
    assert.equal((await request(base + route)).status, 404);
  }
  assert.equal(calls.length, 0);
  const first = (await request(list)).body;
  assert.equal(first.plugins[0].id, "plugin_one");
  assert.equal(first.plugins[0].installation_policy, "NOT_AVAILABLE");
  assert.ok(first.pagination.next_page_token);
  const next = (await request(list + "&pageToken=" + first.pagination.next_page_token)).body;
  assert.deepEqual(next.plugins.map(x => x.name), ["two"]);
  assert.equal(next.pagination.next_page_token, null);
  const names = async route => (await request("/backend-api" + base + route)).body.plugins.map(x => x.name);
  assert.deepEqual(await names("list?scope=WORKSPACE"), ["work"]);
  assert.deepEqual(await names("workspace/shared"), ["shared"]);
  assert.deepEqual(await names("workspace/created"), []);
  assert.deepEqual(await names("search?scope=USER&q=STUDIO+test"), ["one", "two", "shared"]);
  assert.deepEqual(await names("search?scope=WORKSPACE&q=shared"), []);
  assert.deepEqual(await names("installed?limit=1000&includeExtensions=false"), []);
  assert.equal((await request(base + "plugin_unknown")).status, 404);
  assert.equal((await request(base + "plugin_hidden")).status, 404);
  assert.equal(calls.length, 3);
  const result = (await request(base + "plugin_one?includeSharePrincipals=false")).body;
  assert.equal(result.release.skills[0].name, "Read");
  assert.deepEqual(result.release.mcp_servers, [{ key: "notes" }]);
  assert.match(result.release.description, /Full text.*Wiki/s);
  assert.doesNotMatch(JSON.stringify(result), /secret|detailRef|installed|127\.0\.0\.1/);
  assert.equal((await request(base + "plugin_two")).body.release.description, "Testing");
  assert.deepEqual(calls.slice(3).map(x => x.params.pluginName), ["plugin_one", "plugin_two"]);
  assert.equal(await card("plugin_unknown"), undefined);
  assert.equal(await card("plugin_hidden"), undefined);
  assert.equal(await card("plugin_one", "/private"), undefined);
  assert.equal(calls.length, 5);
  const rpc = await card("plugin_one");
  assert.equal(rpc.id, 0);
  assert.equal(rpc.result.plugin.marketplaceName, "created-by-me-remote");
  assert.equal(rpc.result.plugin.summary.installed, false);
  assert.equal(rpc.result.plugin.skills[0].enabled, false);
  assert.deepEqual(rpc.result.plugin.mcpServers, ["notes"]);
  assert.doesNotMatch(JSON.stringify(rpc), /secret|detailRef|127\.0\.0\.1/);
  assert.doesNotMatch(JSON.stringify(calls), /STUDIO|secret|install|pageToken/);
  assert.doesNotMatch(readFileSync(logPath, "utf8"), /plugin_one|STUDIO|secret|xxxxxxxx/);
  profile.codexRemoteCliForward = false;
  assert.equal(await card("plugin_one"), undefined);
  assert.equal((await request(list)).status, 404);
  profile.codexRemoteCliForward = true;
  sessions.remove(profile.id);
  assert.equal((await request(list)).status, 404);
});

test("managed windows bind reads to one saved profile, share inflight queries and redact private details", async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "miwu-window-reader-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const auth = path.join(dir, "remote.json");
  let sessions = 0;
  const url = await listen(t, (ws, q, req) => {
    assert.equal(req.headers.authorization, "Bearer window-fixture");
    if (q.method === "initialize") { sessions++; reply(ws, q.id, {}); }
    if (q.method === "account/rateLimits/read") reply(ws, q.id, { accountId: "private-account", rateLimits: { primary: { usedPercent: 0 } } });
    if (q.method === "plugin/list") reply(ws, q.id, { marketplaces: [{ plugins: [{ name: "My Plugin", localVersion: "/private" }] }] });
    if (q.method === "plugin/share/list") reply(ws, q.id, { data: [] });
  });
  writeFileSync(auth, JSON.stringify({ url, token: "window-fixture" }), { mode: 0o600 });
  const profile = { id: "one", agent: "codex", enabled: true, surface: "app", codexRemoteCliUrl: url,
    codexRemoteCliForward: true, env: { MIWU_CODEX_REMOTE_CLI_AUTH_FILE: auth } };
  const config = { profile: { enabled: true, profiles: [{ ...profile, id: "other" }, { ...profile }] } };
  const load = async () => config;
  for (const change of [{ enabled: false }, { surface: "cli" }, { agent: "workbuddy" }, { codexRemoteCliForward: false }]) {
    assert.equal(createCodexAppRemoteSource({ ...profile, ...change }, load), undefined);
  }
  const source = createCodexAppRemoteSource(profile, load);
  const [first, second] = await Promise.all([source(), source()]);
  assert.equal(sessions, 1);
  assert.deepEqual(first, second);
  assert.equal(first.data.limits.data[0].windows[0].usedPercent, 0);
  assert.deepEqual(first.data.catalogs[0].plugins.data.map(p => p.name), ["My Plugin"]);
  assert.doesNotMatch(JSON.stringify(first), /private|window-fixture|127\.0\.0\.1/);
  config.profile.profiles[1].codexRemoteCliUrl = "wss://different.example";
  assert.equal(await source(), null);
  config.profile.profiles.pop();
  assert.equal(await source(), null);
  assert.equal(sessions, 1);
});

test("managed details are bound to the current listing and profile, with no renderer-selected RPC parameters", async t => {
  const calls = [];
  let release;
  const name = "notes";
  const marketplaceName = "workspace-shared-with-me";
  const summary = { name, id: name + "@" + marketplaceName, remotePluginId: "plugin_notes", interface: {
    displayName: "Team Notebook", developerName: "Team", shortDescription: "Notes", logo: "/secret"
  } };
  const url = await listen(t, (ws, q) => {
    if (q.method === "initialize") reply(ws, q.id, {});
    if (q.method === "account/rateLimits/read") reply(ws, q.id, { rateLimits: { primary: { usedPercent: 10 } } });
    if (q.method === "plugin/list") reply(ws, q.id, { marketplaces: q.params.marketplaceKinds[0] === "shared-with-me"
      ? [{ name: marketplaceName, plugins: [summary, { name: "../bad" }, { name: "invalid", remotePluginId: "/secret/file" }] }] : [] });
    if (q.method === "plugin/share/list") reply(ws, q.id, { data: [] });
    if (q.method !== "plugin/read") return;
    calls.push(q.params);
    const plugin = { summary, marketplaceName, description: "Read shared notes", shareUrl: "secret", hooks: ["secret"],
      skills: [{ name: "Read", path: "/secret" }], apps: [{ id: "secret", name: "Wiki" }], mcpServers: ["notes"] };
    if (calls.length === 1) reply(ws, q.id, { plugin });
    else if (calls.length === 2) reply(ws, q.id, { plugin: { ...plugin, marketplaceName: "workspace-directory" } });
    else if (calls.length === 3) reply(ws, q.id, { plugin: { ...plugin, summary: { ...summary, remotePluginId: "plugin_other" } } });
    else release = () => reply(ws, q.id, { plugin });
  });
  const profile = { id: "one", agent: "codex", enabled: true, surface: "app", codexRemoteCliUrl: url, codexRemoteCliForward: true };
  const source = createCodexAppRemoteSource(profile, async () => ({ profile: { enabled: true, profiles: [profile] } }));
  const snapshot = await source();
  const [item, bad, invalid] = snapshot.data.catalogs[1].plugins.data;
  assert.deepEqual(item.native, { pluginName: name, remotePluginId: "plugin_notes", marketplace: marketplaceName, disabled: false });
  assert.equal(invalid.native, undefined);
  assert.equal(item.name, "Team Notebook");
  assert.equal(item.developer, "Team");
  assert.equal(bad.detailRef, undefined);
  assert.doesNotMatch(JSON.stringify(snapshot), /@workspace|secret/);
  for (const ref of [null, "1", 0, 999, { ref: item.detailRef, pluginName: "bad" }]) {
    assert.deepEqual(await source.detail(ref), { error: "invalid" });
  }
  const [first, second] = await Promise.all([source.detail(item.detailRef), source.detail(item.detailRef)]);
  assert.deepEqual(first, second);
  assert.deepEqual(first, { data: { description: "Read shared notes", skills: ["Read"], apps: ["Wiki"], mcpServers: ["notes"] } });
  assert.deepEqual(calls, [{ pluginName: "plugin_notes", remoteMarketplaceName: marketplaceName }]);
  assert.deepEqual(await source.detail(item.detailRef), { error: "protocol" });
  assert.deepEqual(await source.detail(item.detailRef), { error: "protocol" });
  await new Promise(resolve => setTimeout(resolve, 1050));
  const updated = await source();
  assert.deepEqual(await source.detail(item.detailRef), { error: "invalid" });
  const pending = source.detail(updated.data.catalogs[1].plugins.data[0].detailRef);
  for (let i = 0; !release && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
  profile.codexRemoteCliForward = false;
  release();
  assert.equal(await pending, null);
  assert.equal(calls.length, 4);
});

test("a managed window discards replies after opt-out and refuses a token bound to another server", async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "miwu-window-credential-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const auth = path.join(dir, "credential.json");
  const profile = { id: "one", agent: "codex", enabled: true, codexRemoteCliUrl: "wss://one.example",
    codexRemoteCliForward: true, env: { MIWU_CODEX_REMOTE_CLI_AUTH_FILE: auth } };
  const current = { ...profile };
  const source = createCodexAppRemoteSource(profile, async () => ({ profile: { enabled: true, profiles: [current] } }),
    async () => { current.codexRemoteCliForward = false; return { data: { catalogs: [] } }; });
  writeFileSync(auth, JSON.stringify({ url: "wss://two.example", token: "fixture" }), { mode: 0o600 });
  assert.deepEqual(await source(), { error: "unauthorized" });
  writeFileSync(auth, JSON.stringify({ url: profile.codexRemoteCliUrl, token: "fixture" }));
  assert.equal(await source(), null);
  assert.equal(current.codexRemoteCliForward, false);
});

test("remote CLI endpoint validation allows TLS or local tunnels and excludes inline credentials", async () => {
  for (const url of ["ws://localhost:4000", "ws://[::1]:4500", "wss://codex.example/rpc"]) {
    assert.equal(codexRemoteCliUrl(" " + url + " "), url);
  }
  for (const url of ["ws://external.example", "ws://127.0.0.1.example", "wss://user:token@example", "wss://host/?token=value",
    "wss://example/#private", "wss:///missing-host", "http://localhost", "file:///tmp/x", "ws+unix:///tmp/sock", "", null]) {
    assert.equal(codexRemoteCliUrl(url), undefined);
    assert.deepEqual(await queryCodexRemoteCli({ url }), { error: "invalid" });
  }
  assert.deepEqual(await queryCodexRemoteCli({ url: "ws://localhost:4500", token: "a\r\nb" }), { error: "invalid" });
});

test("fixed read-only RPCs handle out-of-order data without forwarding local context or remote secrets", async t => {
  const requests = [];
  const url = await listen(t, (ws, message, request) => {
    assert.equal(request.headers.authorization, "Bearer fixture");
    assert.equal(request.url, "/rpc");
    requests.push(message);
    if (message.method === "initialize") {
      assert.equal(message.params.capabilities.experimentalApi, true);
      reply(ws, message.id, { userAgent: "test" });
    }
    if (requests.length !== 7) return;
    ws.send(JSON.stringify({ method: "account/updated", params: { authMode: null } }));
    ws.send(JSON.stringify({ id: requests[2].id, method: "item/commandExecution/requestApproval" }));
    for (const q of requests.slice(2).reverse()) {
      if (q.method === "account/rateLimits/read") {
        reply(ws, q.id, {
          accountId: "hidden-id",
          rateLimits: { limitId: "stale" },
          rateLimitsByLimitId: { codex: {
            primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1900000000 },
            secondary: { usedPercent: 0, windowDurationMins: 10080 }, credits: { balance: "12" }
          } }
        });
      } else if (q.method === "plugin/share/list") {
        reply(ws, q.id, { data: [{ plugin: { name: "Mine" }, localPluginPath: "/hidden", principals: ["private"] }] });
      } else {
        const name = q.params.marketplaceKinds[0];
        reply(ws, q.id, { marketplaces: [{ path: "/hidden", plugins: [{ name, version: "2", installed: true }] }] });
      }
    }
  });
  const snapshot = await queryCodexRemoteCli({
    url, token: "fixture", method: "turn/start", cwd: "/local/project", threadId: "local-id", model: "local-model"
  });
  assert.deepEqual(requests.map(q => q.method), [
    "initialize", "initialized", "account/rateLimits/read", "plugin/list", "plugin/list", "plugin/list", "plugin/share/list"
  ]);
  assert.deepEqual(requests.slice(2).map(q => q.params), [
    {}, { marketplaceKinds: ["created-by-me-remote"] }, { marketplaceKinds: ["shared-with-me"] },
    { marketplaceKinds: ["workspace-directory"] }, {}
  ]);
  assert.doesNotMatch(JSON.stringify(requests), /fixture|local-id|local-model|local\/project/);
  assert.doesNotMatch(JSON.stringify(snapshot), /hidden|private|installed|fixture/);
  assert.deepEqual(snapshot.data.limits.data[0].windows[0], { usedPercent: 25, minutes: 300, resetsAt: 1900000000 });
  assert.equal(snapshot.data.limits.data[0].windows[1].usedPercent, 0);
  assert.equal(snapshot.data.limits.data[0].balance, "12");
  assert.deepEqual(snapshot.data.catalogs.map(x => x.plugins.data[0].name), [
    "created-by-me-remote", "shared-with-me", "workspace-directory", "Mine"
  ]);
});

test("a partial failure retains usable limits and distinguishes empty, denied, malformed and failed catalogs", async t => {
  const url = await listen(t, (ws, q) => {
    if (q.method === "initialize") reply(ws, q.id, {});
    if (q.method === "account/rateLimits/read") reply(ws, q.id, { rateLimits: { primary: { usedPercent: 42 } } });
    if (q.method === "plugin/share/list") reply(ws, q.id, { data: [{}] });
    switch (q.params.marketplaceKinds?.[0]) {
      case "created-by-me-remote": reply(ws, q.id, { marketplaces: [] }); break;
      case "shared-with-me": ws.send(JSON.stringify({ id: q.id, error: { message: "sensitive" } })); break;
      case "workspace-directory": reply(ws, q.id, { marketplaceLoadErrors: [{ message: "sensitive" }] }); break;
    }
  });
  const { data } = await queryCodexRemoteCli({ url });
  assert.equal(data.limits.data[0].windows[0].usedPercent, 42);
  assert.deepEqual(data.catalogs.map(x => x.plugins), [{ data: [] }, { error: "rejected" }, { error: "rejected" }, { error: "protocol" }]);
});

test("remote account sign-in and unsupported RPCs are distinct from transport authentication", async t => {
  const url = await listen(t, (ws, q) => {
    if (q.method === "initialize") return reply(ws, q.id, {});
    if (q.method === "initialized") return;
    const error = q.method === "plugin/share/list"
      ? { code: -32601, message: "method not found" }
      : { code: -32600, message: q.method === "account/rateLimits/read"
          ? "codex account authentication required to read rate limits"
          : "list remote plugin catalog: chatgpt authentication required for remote plugin catalog" };
    ws.send(JSON.stringify({ id: q.id, error }));
  });
  const { data } = await queryCodexRemoteCli({ url });
  assert.equal(data.limits.error, "loginRequired");
  assert.deepEqual(data.catalogs.map(c => c.plugins.error), ["loginRequired", "loginRequired", "loginRequired", "unsupported"]);
});

test("timeouts, authentication failures, disconnects and invalid frames are bounded failures", async t => {
  const denied = await listen(t, () => assert.fail(), { verifyClient: (_info, cb) => cb(false, 401) });
  assert.deepEqual(await queryCodexRemoteCli({ url: denied }), { error: "unauthorized" });
  const broken = await listen(t, ws => ws.terminate());
  assert.deepEqual(await queryCodexRemoteCli({ url: broken }), { error: "unavailable" });
  const malformed = await listen(t, ws => ws.send("not-json"));
  assert.deepEqual(await queryCodexRemoteCli({ url: malformed }), { error: "protocol" });
  const hung = await listen(t, () => {});
  assert.deepEqual(await queryCodexRemoteCli({ url: hung }, 200), { error: "timeout" });
  const partial = await listen(t, (ws, q) => {
    if (q.method === "initialize") reply(ws, q.id, {});
    if (q.method === "plugin/share/list") reply(ws, q.id, { data: [] });
  });
  const { data } = await queryCodexRemoteCli({ url: partial }, 500);
  assert.equal(data.limits.error, "timeout");
  assert.deepEqual(data.catalogs.at(-1).plugins, { data: [] });
});
