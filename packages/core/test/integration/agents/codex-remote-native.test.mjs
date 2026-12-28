import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { WebSocketServer } from "ws";
import { codexProfileEnvForTest } from "@miwu/core/agents/codex/app-launch.ts";
import { codexCliMiddlewareRuntimeScript } from "@miwu/core/agents/codex/cli-middleware-runtime.ts";

const profile = { agent: "codex", id: "test", name: "Test", model: "miwu/local", providerId: "test" };
const limits = { id: 0, method: "account/rateLimits/read" };
const privateList = { id: "0", method: "plugin/list", params: {
  marketplaceKinds: ["created-by-me-remote", "shared-with-me", "workspace-directory"],
  forceRefetch: true, cwds: ["/local/project"], extra: "private"
} };
const shares = { id: "share", method: "plugin/share/list", params: {} };
const emptyList = { marketplaces: [], marketplaceLoadErrors: [], featuredPluginIds: [] };
const native = { skip: process.platform === "win32" || !globalThis.WebSocket, timeout: 14000 };

test("native forwarding requires an explicit Codex App opt-in and a validated address", () => {
  const env = values => codexProfileEnvForTest({ ...profile, ...values }, "/unused").MIWU_CODEX_REMOTE_CLI_URL;
  const codexRemoteCliUrl = "wss://example.test/codex";
  assert.equal(env({ codexRemoteCliUrl }), "");
  assert.equal(env({ codexRemoteCliUrl: "ws://remote.test", codexRemoteCliForward: true }), "");
  assert.equal(env({ codexRemoteCliUrl, codexRemoteCliForward: true }), codexRemoteCliUrl);
});

async function fixture(t, onRead, options = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-native-reader-"));
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const url = "ws://127.0.0.1:" + server.address().port;
  const runtime = path.join(root, "runtime.cjs");
  const local = path.join(root, "fake-codex");
  const auth = path.join(root, "auth-file.json");
  writeFileSync(runtime, codexCliMiddlewareRuntimeScript());
  writeFileSync(auth, JSON.stringify({ url: options.authUrl || url, token: "only-for-websocket" }), { mode: 0o600 });
  writeFileSync(local, [
    "#!/usr/bin/env node",
    "const lines = require('node:readline').createInterface({ input: process.stdin });",
    "lines.on('line', line => {",
    "  const q = JSON.parse(line);",
    "  const result = {local:q.method, params:q.params, args:process.argv.slice(2), env:Object.keys(process.env).filter(k=>k.startsWith('MIWU_CODEX_REMOTE_CLI_'))};",
    "  console.log(JSON.stringify({id:q.id, result}));",
    "});"
  ].join("\n"), { mode: 0o700 });
  const received = [];
  const headers = [];
  server.on("connection", (ws, req) => {
    headers.push(req.headers.authorization);
    ws.on("message", raw => {
      const q = JSON.parse(raw.toString());
      received.push(q);
      if (q.method === "initialize") {
        ws.send(JSON.stringify({ id: q.id, result: { userAgent: "isolated" } }));
      } else if (q.method !== "initialized") onRead(ws, q);
    });
  });
  const env = codexProfileEnvForTest({ ...profile, codexCliPath: local, codexRemoteCliUrl: url, codexRemoteCliForward: true }, "/unused");
  const child = spawn(process.execPath, [runtime, "app-server"], {
    cwd: root,
    env: {
      PATH: process.env.PATH, HOME: root, CODEX_HOME: root, ELECTRON_RUN_AS_NODE: "1", ...env,
      MIWU_PROFILE_SURFACE: options.surface || "app", MIWU_CODEX_REMOTE_CLI_TIMEOUT_MS: String(options.timeout || 2000),
      ...(options.noAuth ? {} : { MIWU_CODEX_REMOTE_CLI_AUTH_FILE: auth })
    }
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const exit = once(child, "exit");
  let stderr = "";
  child.stderr.on("data", buf => { stderr += buf; });
  t.after(() => {
    if (child.exitCode === null) child.kill();
    for (const ws of server.clients) ws.terminate();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    received, headers,
    send(...requests) { for (const q of requests) child.stdin.write(JSON.stringify(q) + "\n"); },
    async read() {
      const next = await lines.next();
      assert.ok(!next.done, stderr);
      return JSON.parse(next.value);
    },
    async finish() {
      child.stdin.end();
      const responses = [];
      for await (const line of lines) responses.push(JSON.parse(line));
      assert.equal((await exit)[0], 0, stderr);
      assert.doesNotMatch(stderr, /only-for-websocket/);
      return responses;
    }
  };
}

test("native reads preserve IDs, isolate plugin metadata, and never stall files or model routing", native, async t => {
  const batch = [];
  const fx = await fixture(t, (ws, q) => batch.push({ ws, q }));
  const local = [
    { method: "fs/readFile", params: { path: "/local/project/a" } },
    { method: "thread/start", params: { cwd: "/local/project", model: "miwu/local" } },
    { method: "turn/start", params: { threadId: "local-thread", input: [] } },
    { method: "account/rateLimits/read", params: { threadId: "local-thread" } },
    { method: "account/rateLimits/read", params: { excludeResetCreditDetails: true } },
    { method: "plugin/list", params: { marketplaceKinds: ["local", "workspace-directory"] } },
    { method: "plugin/install", params: { pluginName: "do-not-forward" } },
    { method: "account/rateLimitResetCredit/consume", params: { idempotencyKey: "do-not-forward" } }
  ].map((q, i) => ({ ...q, id: i + 10 }));
  fx.send(limits, privateList, shares, ...local);
  for (const q of local) {
    const reply = await fx.read();
    assert.equal(reply.id, q.id);
    assert.equal(reply.result.local, q.method);
    assert.deepEqual(reply.result.env, []);
    assert.ok(reply.result.args.includes('model_provider="test"'));
  }
  for (let i = 0; batch.length < 3 && i < 100; i++) await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(fx.headers, ["Bearer only-for-websocket"]);
  assert.deepEqual(fx.received.map(q => q.method), ["initialize", "initialized", limits.method, privateList.method, shares.method]);
  assert.deepEqual(batch[1].q.params, { marketplaceKinds: privateList.params.marketplaceKinds, forceRefetch: true });
  assert.doesNotMatch(JSON.stringify(fx.received), /local|private|only-for-websocket|do-not-forward/);
  const plugin = { id: "x@market", name: "Example", source: { type: "local", path: "/remote" },
    installed: true, enabled: true, interface: { displayName: "Private", logo: "/remote/logo" } };
  const [a, b, c] = batch;
  const send = value => a.ws.send(JSON.stringify(value));
  send({ method: "account/updated", params: { email: "hidden" } });
  send({ id: a.q.id, method: "item/commandExecution/requestApproval" });
  send({ id: c.q.id, result: { data: [{ plugin, localPluginPath: "/remote" }] } });
  send({ id: c.q.id, result: { data: [] } });
  send({ id: b.q.id, result: { marketplaces: [{ name: "work", path: "/remote", plugins: [plugin] }] } });
  send({ id: a.q.id, result: { rateLimits: { primary: { usedPercent: 33 } }, rateLimitResetCredits: { availableCount: 12 }, token: "hidden" } });
  const replies = await fx.finish();
  assert.deepEqual(replies.map(r => r.id), ["share", "0", 0]);
  assert.equal(replies[0].result.data[0].localPluginPath, null);
  const entry = replies[1].result.marketplaces[0].plugins[0];
  assert.equal(entry.id, plugin.id);
  assert.equal(entry.installed, false);
  assert.equal(entry.interface.displayName, "Private");
  assert.equal(replies[2].result.rateLimits.primary.usedPercent, 33);
  assert.equal(replies[2].result.rateLimitResetCredits, null);
  assert.doesNotMatch(JSON.stringify(replies), /\/remote|hidden|only-for-websocket/);
});

test("search and detail forward only private selectors, preserve cursors and strip remote actions", native, async t => {
  const market = "workspace-shared-with-me";
  const plugin = { id: "notes@" + market, name: "notes", installed: true, source: { type: "local", path: "/secret" },
    interface: { displayName: "Notes", longDescription: "Notebook", websiteUrl: "secret", capabilities: [{ path: "/secret" }] } };
  const fx = await fixture(t, (ws, q) => {
    const result = q.method === "plugin/search"
      ? { data: [{ plugin, marketplaceName: market, marketplacePath: null }], nextCursor: "next" }
      : { plugin: { marketplaceName: market, summary: plugin, description: "Team notebook", shareUrl: "secret",
          hooks: [{ command: "secret" }], skills: [{ name: "Read notes", path: "/secret", enabled: true }],
          apps: [{ id: "notes", name: "Notes", installUrl: "secret" }], mcpServers: ["notes"] } };
    ws.send(JSON.stringify({ id: q.id, result }));
  });
  const search = { scope: "workspace", searchTerm: "notes", cursor: "cursor", limit: 10 };
  const read = { remoteMarketplaceName: market, pluginName: "notes" };
  const local = [
    { method: "plugin/search", params: { searchTerm: "secret" } },
    { method: "plugin/search", params: { scope: "global", searchTerm: "secret" } },
    { method: "plugin/search", params: { ...search, threadId: "secret" } },
    { method: "plugin/search", params: { ...search, marketplacePath: "/secret" } },
    { method: "plugin/search", params: { ...search, cursor: { path: "secret" } } },
    { method: "plugin/read", params: { ...read, marketplacePath: "/secret" } },
    { method: "plugin/read", params: { ...read, remoteMarketplaceName: "public" } },
    { method: "plugin/read", params: { ...read, pluginName: "../secret" } },
    { method: "plugin/install", params: read }
  ].map((q, id) => ({ ...q, id }));
  fx.send({ id: "q", method: "plugin/search", params: { ...search, cwds: ["/secret"] } },
    { id: "d", method: "plugin/read", params: { ...read, marketplacePath: null, extra: "secret" } }, ...local);
  const replies = new Map((await fx.finish()).map(r => [r.id, r.result]));
  for (const q of local) assert.equal(replies.get(q.id).local, q.method);
  assert.deepEqual(fx.received.slice(2).map(q => q.params), [search, read]);
  assert.equal(replies.get("q").nextCursor, "next");
  assert.equal(replies.get("q").data[0].plugin.installed, false);
  assert.equal(replies.get("q").data[0].plugin.installPolicy, "NOT_AVAILABLE");
  const detail = replies.get("d").plugin;
  assert.equal(detail.description, "Team notebook");
  assert.equal(detail.skills[0].path, null);
  assert.equal(detail.skills[0].enabled, false);
  assert.deepEqual(detail.hooks, []);
  assert.doesNotMatch(JSON.stringify([fx.received, replies.get("q"), detail]), /secret/);
});

test("non-private search results and mismatched details fall back to the original local RPC", native, async t => {
  const fx = await fixture(t, (ws, q) => {
    const plugin = { name: "other", id: "other" };
    const result = q.method === "plugin/search" ? { data: [{ plugin, marketplaceName: "local" }] }
      : { plugin: { marketplaceName: "created-by-me-remote", summary: plugin } };
    ws.send(JSON.stringify({ id: q.id, result }));
  });
  fx.send({ id: 1, method: "plugin/search", params: { scope: "personal", searchTerm: "sample" } },
    { id: 2, method: "plugin/read", params: { remoteMarketplaceName: "created-by-me-remote", pluginName: "sample" } });
  assert.deepEqual((await fx.finish()).map(r => r.result.local).sort(), ["plugin/read", "plugin/search"]);
  assert.deepEqual(fx.received.slice(2).map(q => q.method), ["plugin/search", "plugin/read"]);
});

test("native per-RPC errors and malformed catalogs fall back once while successful reads survive", native, async t => {
  const fx = await fixture(t, (ws, q) => {
    const reply = q.method === shares.method ? { error: { code: -32600, message: "private" } }
      : q.method === limits.method ? { result: { rateLimits: { primary: { usedPercent: 0 } } } }
      : { result: { marketplaces: [null] } };
    ws.send(JSON.stringify({ id: q.id, ...reply }));
  }, { noAuth: true });
  fx.send(limits, privateList, shares);
  const replies = await fx.finish();
  assert.equal(replies.length, 3);
  assert.equal(replies.find(r => r.id === 0).result.rateLimits.primary.usedPercent, 0);
  assert.deepEqual(replies.find(r => r.id === "0").result, emptyList);
  assert.equal(replies.find(r => r.id === "share").result.local, shares.method);
});

test("native reads sharing a connection keep independent deadlines and ignore late replies", native, async t => {
  let first;
  let second;
  const fx = await fixture(t, (ws, q) => {
    if (q.method === limits.method) first = { ws, id: q.id };
    if (q.method === shares.method) second = { ws, id: q.id };
  }, { timeout: 1200 });
  fx.send(limits);
  for (let i = 0; !first && i < 100; i++) await new Promise(r => setTimeout(r, 10));
  assert.ok(first);
  await new Promise(r => setTimeout(r, 500));
  fx.send(shares);
  assert.equal((await fx.read()).result.local, limits.method);
  assert.ok(second);
  assert.equal(first.ws, second.ws);
  first.ws.send(JSON.stringify({ id: first.id, result: { rateLimits: { primary: { usedPercent: 70 } } } }));
  second.ws.send(JSON.stringify({ id: second.id, result: { data: [] } }));
  assert.deepEqual(await fx.finish(), [{ id: shares.id, result: { data: [] } }]);
});

test("native timeouts drain pending reads, skip the failed connection and recover after cooldown", native, async t => {
  let hung = true;
  const fx = await fixture(t, (ws, q) => {
    if (!hung) ws.send(JSON.stringify({ id: q.id, result: { rateLimits: { primary: { usedPercent: 20 } } } }));
  }, { timeout: 400, noAuth: true });
  fx.send(limits);
  assert.equal((await fx.read()).result.local, limits.method);
  hung = false;
  fx.send(privateList);
  assert.deepEqual((await fx.read()).result, emptyList);
  assert.equal(fx.headers.length, 1);
  await new Promise(r => setTimeout(r, 5100));
  fx.send(limits);
  const [recovered] = await fx.finish();
  assert.equal(recovered.result.rateLimits.primary.usedPercent, 20);
  assert.equal(fx.headers.length, 2);
});

test("native disconnects, unbound credentials and CLI-only launches retain the original local path", native, async t => {
  for (const options of [{}, { authUrl: "wss://other.example" }, { surface: "cli" }]) {
    const fx = await fixture(t, ws => ws.terminate(), options);
    fx.send(limits, privateList);
    const replies = await fx.finish();
    assert.equal(replies.length, 2);
    assert.deepEqual(replies.find(r => r.id === "0").result, emptyList);
    assert.equal(replies.find(r => r.id === 0).result.local, limits.method);
    assert.equal(fx.headers.length, options.authUrl || options.surface ? 0 : 1);
  }
});
