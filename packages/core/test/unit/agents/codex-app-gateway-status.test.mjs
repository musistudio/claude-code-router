import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { createCodexGatewayReader } from "@miwu/core/agents/codex/app-gateway-status.ts";
import { codexAppUsageInjectionScript, codexNativeUsageData } from "@miwu/core/agents/codex/app-usage.ts";

const status = {
  enabled: true, primaryDotAvailable: false, holidayPromoEnabled: null, usageAvailable: true,
  dedicatedQuota: { allowed: false, limitReached: true, primaryWindow: { usedPercent: 100, limitWindowSeconds: 3600, resetAt: 1800000000 }, secondaryWindow: null }
};

async function fixture(t, respond) {
  const dir = mkdtempSync(join(tmpdir(), "gateway-status-"));
  const file = join(dir, "auth.json");
  const requests = [];
  const server = createServer((req, res) => {
    requests.push([req.method, req.url, req.headers.authorization]);
    respond(res);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); rmSync(dir, { recursive: true }); });
  const url = "http://127.0.0.1:" + server.address().port;
  writeFileSync(file, JSON.stringify({ url, token: "gateway-only" }));
  const profile = { agent: "codex", enabled: true, id: "one", scope: "miwu", surface: "app", model: "provider/model",
    env: { MIWU_CODEX_GATEWAY_AUTH_FILE: file, MIWU_CODEX_GATEWAY_URL: url } };
  const config = { profile: { enabled: true, profiles: [profile] } };
  const reader = () => createCodexGatewayReader(profile, async () => config);
  return { reader, profile, requests, file, config };
}

test("one fixed authenticated GET per window, filtered response, cached access rechecked", async t => {
  const { reader, requests, config } = await fixture(t, res => res.end(JSON.stringify({
    ...status, private: "secret", dedicatedQuota: { ...status.dedicatedQuota, private: "secret" }
  })));
  const read = reader();
  assert.deepEqual(await Promise.all([read(), read()]), [status, status]);
  assert.deepEqual(await read(), status);
  config.profile.enabled = false;
  assert.equal(await read(), null);
  assert.deepEqual(requests, [["GET", "/v1/skydive/status", "Bearer gateway-only"]]);
});

test("no forwarding for CLI, global, unsafe origins, unbound auth or redirects", async t => {
  const { reader, requests, profile, file } = await fixture(t, res => res.writeHead(302, { location: "/v1/responses" }).end());
  for (const override of [{ surface: "cli" }, { scope: "global" }, { enabled: false }, { env: {} }]) {
    assert.equal(createCodexGatewayReader({ ...profile, ...override }, async () => {}), undefined);
  }
  for (const url of ["http://remote.test", "https://user@host", "https://host?query", "https://host/v1/responses"]) {
    assert.equal(createCodexGatewayReader({ ...profile, env: { ...profile.env, MIWU_CODEX_GATEWAY_URL: url } }, async () => {}), undefined);
  }
  assert.equal(await reader()(), null);
  writeFileSync(file, JSON.stringify({ url: "https://other.test", token: "other" }));
  assert.equal(await reader()(), null);
  assert.deepEqual(requests, [["GET", "/v1/skydive/status", "Bearer gateway-only"]]);
});

test("discard an in-flight response when the profile switches gateways", async t => {
  const { reader, profile } = await fixture(t, res => {
    profile.env.MIWU_CODEX_GATEWAY_URL = "https://other.test";
    res.end(JSON.stringify(status));
  });
  assert.equal(await reader()(), null);
});

test("native usage menu isolates gateway status from provider limits and removes stale rows", () => {
  const query = { queryKey: ["rate-limit-status", "user", "acct"], state: { data: {} }, setData(data) { this.state.data = data; } };
  const client = { getQueryCache: () => ({ getAll: () => [query], subscribe: () => () => {} }), setQueryData: (_, data) => query.setData(data) };
  const rail = { __reactFiber$test: { memoizedProps: { queryClient: client } }, querySelectorAll: () => [] };
  const context = {
    window: {}, document: { documentElement: { lang: "zh" }, body: {}, querySelector: () => rail, querySelectorAll: () => [], removeEventListener() {} },
    MutationObserver: class { observe() {} disconnect() {} }, setInterval() {}, clearInterval() {}, setTimeout() {}, clearTimeout() {},
    __miwuProviderUsageRequest(payload) { const req = JSON.parse(payload); if (req.model) context.id = req.id; }
  };
  const usage = { model: "vendor/model", models: ["vendor/model"], provider: "vendor", snapshots: [] };
  const native = codexNativeUsageData(usage);
  runInNewContext(codexAppUsageInjectionScript(usage), context);
  const ui = context.__miwuProviderUsage;
  ui.gatewayStatus(context.id, status);
  ui.receive(context.id, usage, native);
  const menu = () => JSON.stringify(query.state.data.ambient_usage.default.menu);
  assert.match(menu(), /主 Dot.*不可用/);
  assert.match(menu(), /Skydive 功能开关.*已开启.*独立窗口会另外检查 ChatGPT 登录状态/);
  assert.match(menu(), /Skydive.*已达上限.*剩余 0%/);
  assert.equal(query.state.data.rate_limit.allowed, true);
  assert.equal(query.state.data.rate_limit.primary_window, null);
  ui.gatewayStatus(context.id, { ...status, dedicatedQuota: null });
  assert.match(menu(), /未提供/);
  ui.gatewayStatus(context.id, null);
  assert.equal(menu(), JSON.stringify(native.ambient_usage.default.menu));
  ui.dispose();
});

test("native reads require an opted-in live window and do not forward local identity or writes", async t => {
  const { registerNativeGateway, nativeGatewayRequest } = await import("@miwu/core/agents/codex/app-native-gateway.ts");
  const { profile, config, requests } = await fixture(t, res => {
    const route = res.req.url;
    res.end(JSON.stringify(route.endsWith("access") ? { available: false, policy: true, private: "hidden" } : route.endsWith("dots") ? { items: [{ id: "dot" }], cursor: null }
      : route.endsWith("primary") ? { selection: { available: true }, profile: { id: "dot" } }
      : { statsigPayload: JSON.stringify({ feature_gates: { "1240807495": { value: false } } }) }));
  });
  const current = async () => config;
  assert.equal(registerNativeGateway(profile, current), undefined);
  profile.env.MIWU_CODEX_GATEWAY_NATIVE = "1";
  const binding = registerNativeGateway(profile, current);
  t.after(binding.dispose);
  const request = (path, method = "GET", key = binding.key) => {
    const claims = { miwu_binding: key, "https://api.openai.com/auth": {
      chatgpt_user_id: "miwu-virtual-user", chatgpt_account_id: "miwu-virtual-account"
    } };
    return nativeGatewayRequest(new URL(path, "https://localhost"), method, {
      authorization: "Bearer e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".miwu-virtual"
    });
  };
  assert.equal((await request("/tbo", "GET", "unknown")).status, 404);
  assert.equal((await request("/tbo/primary", "PUT")).status, 404);
  assert.equal((await request("/tbo?account_id=other")).status, 404);
  assert.deepEqual((await request("/accounts/check/v4-2023-04-27")).data, { available: false, policy: true });
  assert.equal((await request("/tbo?limit=10&include_room_preview=false")).data.items[0].id, "dot");
  assert.equal((await request("/backend-api/tbo/primary")).data.profile.id, "dot");
  const cfg = JSON.parse((await request("/wham/statsig/bootstrap", "POST")).data.statsigPayload);
  assert.equal(cfg.feature_gates["1240807495"].value, false);
  assert.equal(cfg.user.customIDs.account_id, "miwu-virtual-account");
  profile.enabled = false;
  assert.equal((await request("/tbo")).status, 404);
  profile.enabled = true;
  binding.dispose();
  assert.equal((await request("/tbo")).status, 404);
  assert.deepEqual(requests, ["access", "dots", "primary", "bootstrap"].map(route =>
    ["GET", "/v1/skydive/" + route, "Bearer gateway-only"]));
});

test("native Dot reads stay bound to the primary IDs and never forward history, messages or arbitrary queries", async t => {
  const { registerNativeGateway, nativeGatewayRequest } = await import("@miwu/core/agents/codex/app-native-gateway.ts");
  const routes = {
    onboarding: { desktop_onboarding_completed_at: "time" },
    primary: { profile: { active_root_thread_id: "root", id: "dot~one" } },
    threads: { dotId: "dot~one", items: [{thread_id: "root"}] },
    room: { id: "room" },
    environment: { threadId: "root", dotId: "dot~one", status: "ready" },
    activity: { dotId: "dot~one", data: [{ title: "demo" }] },
    "slack-status": { dotId: "dot~one", connected: false }
  };
  const { profile, config, requests } = await fixture(t, res => res.end(JSON.stringify(routes[res.req.url.split("/").pop()])));
  profile.env.MIWU_CODEX_GATEWAY_NATIVE = "1";
  const binding = registerNativeGateway(profile, async () => config);
  t.after(binding.dispose);
  const claims = { miwu_binding: binding.key, "https://api.openai.com/auth": {
    chatgpt_user_id: "miwu-virtual-user", chatgpt_account_id: "miwu-virtual-account"
  } };
  const headers = { authorization: "Bearer e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".miwu-virtual" };
  const read = (path, method = "GET") => nativeGatewayRequest(new URL(path, "https://localhost"), method, headers);
  assert.equal((await read("/wham/onboarding/context")).data.desktop_onboarding_completed_at, "time");
  const { startCodexAppNetResponder } = await import("@miwu/core/agents/codex/app-net-responder.ts");
  const responder = await startCodexAppNetResponder({
    listenPort: 0, nativeGatewayRequest, logPath: join(profile.env.MIWU_CODEX_GATEWAY_AUTH_FILE, "..", "native.log")
  });
  t.after(() => responder.close());
  const detail = await fetch(responder.baseUrl + "/backend-api/tbo/dot~one", { headers });
  assert.equal(detail.status, 200);
  assert.deepEqual(await detail.json(), routes.primary.profile);
  assert.equal((await fetch(responder.baseUrl + "/tbo/other", { headers })).status, 404);
  assert.equal((await read("/tbo/by-thread/root")).data.id, "dot~one");
  assert.equal((await read("/tbo/dot~one/threads?limit=100&include_hidden=false")).data.items[0].thread_id, "root");
  assert.equal((await read("/tbo/dot~one/activity/topics?limit=25&include_attachments=true")).data.data[0].title, "demo");
  assert.equal((await read("/tbo/dot~one/environment/status?thread_id=root")).data.status, "ready");
  assert.equal((await read("/tbo/dot~one/channels/slack")).data.connection, null);
  assert.equal((await read("/messaging/rooms/room")).data.id, "room");
  assert.deepEqual((await read("/messaging/rooms/room/messages?limit=32")).data.items, []);
  for (const path of ["/tbo/other", "/tbo/dot~one?extra=1", "/tbo/by-thread/other", "/tbo/other/threads", "/messaging/rooms/other", "/messaging/rooms/other/messages",
    "/tbo/dot~one/environment/status?thread_id=other", "/tbo/dot~one/activity/topics?cursor=secret"]) {
    assert.equal((await read(path)).status, 404);
  }
  const count = requests.length;
  assert.equal((await read("/messaging/rooms/room/messages", "POST")).status, 404);
  assert.equal((await read("/wham/onboarding/desktop/complete", "POST")).status, 404);
  assert.equal(requests.length, count);
  assert.ok(requests.every(([method, url]) => method === "GET" && Object.hasOwn(routes, url.slice("/v1/skydive/".length))));
});

test("history reads send only the cursor, require a bound room, and revoke the subscription with the profile", async t => {
  const { registerNativeGateway, nativeGatewayRequest } = await import("@miwu/core/agents/codex/app-native-gateway.ts");
  const { readDotSubscription } = await import("@miwu/core/agents/codex/app-dot-stream.ts");
  const cursors = [];
  let roomId = "primary";
  const { profile, config, requests } = await fixture(t, res => {
    cursors.push(res.req.headers["x-dot-before"]);
    res.end(JSON.stringify({ roomId, items: [{ id: "1", role: "user", content: { text: "sample" } }] }));
  });
  Object.assign(profile.env, { MIWU_CODEX_GATEWAY_NATIVE: "1", MIWU_CODEX_GATEWAY_MESSAGES: "1" });
  const binding = registerNativeGateway(profile, async () => config);
  t.after(binding.dispose);
  const claims = { miwu_binding: binding.key, "https://api.openai.com/auth": {
    chatgpt_user_id: "miwu-virtual-user", chatgpt_account_id: "miwu-virtual-account"
  } };
  const headers = { authorization: "Bearer e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".miwu-virtual" };
  const read = (path, method = "GET") => nativeGatewayRequest(new URL(path, "https://localhost"), method, headers);
  const path = "/messaging/rooms/primary/messages";
  assert.equal((await read(path, "POST")).status, 404);
  assert.equal((await read(path + "?before=x&before=y")).status, 404);
  assert.equal((await read(path + "?before=x%0Ay")).status, 404);
  assert.equal(requests.length, 0);
  assert.equal((await read(path + "?before=abc%3A1&limit=32")).data.items[0].content.text, "sample");
  assert.equal(cursors[0], "abc:1");
  const { ticket } = (await read("/celsius/ws/user")).data;
  assert.equal(await readDotSubscription("other", ticket), null);
  assert.equal((await readDotSubscription(profile.id, ticket)).items.length, 1);
  assert.equal((await read("/messaging/rooms/other/messages")).status, 404);
  roomId = "other";
  assert.equal(await readDotSubscription(profile.id, ticket), null);
  assert.ok(requests.every(([m,url]) => m === "GET" && url === "/v1/skydive/messages"));
  binding.dispose();
  assert.equal(await readDotSubscription(profile.id, ticket), null);
});

test("Dot preserves the native client for status, history and polls only within its launch", async t => {
  const { registerNativeGateway, nativeGatewayRequest } = await import("@miwu/core/agents/codex/app-native-gateway.ts");
  const { readDotSubscription } = await import("@miwu/core/agents/codex/app-dot-stream.ts");
  const seen = [];
  const { profile, config, reader } = await fixture(t, res => {
    seen.push(res.req.headers);
    res.end(JSON.stringify(res.req.url.endsWith("status") ? status : { roomId: "primary", items: [] }));
  });
  Object.assign(profile.env, { MIWU_CODEX_GATEWAY_NATIVE: "1", MIWU_CODEX_GATEWAY_MESSAGES: "1" });
  const binding = registerNativeGateway(profile, async () => config);
  t.after(binding.dispose);
  const firstStatus = reader()();
  const request = (key, path, product) => {
    const claims = { miwu_binding: key, miwu_client: product, "https://api.openai.com/auth": {
      chatgpt_user_id: "miwu-virtual-user", chatgpt_account_id: "miwu-virtual-account"
    } };
    return nativeGatewayRequest(new URL(path, "https://localhost"), "GET", {
      authorization: "Bearer e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".miwu-virtual",
      "chatgpt-account-id": "miwu-virtual-account", originator: "Codex Desktop",
      cookie: "secret", "user-agent": "Mozilla/5.0 (private)", "thread-id": "private"
    });
  };
  const path = "/messaging/rooms/primary/messages";
  const client = "Codex Desktop/0.180.0-alpha.5.1";
  assert.equal((await request(binding.key, path, client)).status, 200);
  assert.deepEqual(await firstStatus, status);
  const { ticket } = (await request(binding.key, "/celsius/ws/user", undefined)).data;
  assert.deepEqual((await readDotSubscription(profile.id, ticket)).items, []);
  assert.equal(seen.length, 3);
  for (const headers of seen) {
    assert.equal(headers.originator, "Codex Desktop");
    assert.equal(headers["user-agent"], client);
    assert.equal(headers.authorization, "Bearer gateway-only");
    for (const field of ["cookie", "chatgpt-account-id", "thread-id"]) assert.equal(headers[field], undefined);
  }
  binding.dispose();
  const next = registerNativeGateway(profile, async () => config);
  t.after(next.dispose);
  for (const invalid of [client + " (private)", "codex_desktop/1.2.3", undefined]) {
    await request(next.key, path, invalid);
    assert.equal(seen.at(-1).originator, undefined);
  }
});

test("Dot read transport waits for real data, delivers new rows once and disconnects on failure", async () => {
  const { dotStreamScript } = await import("@miwu/core/agents/codex/app-dot-stream.ts");
  const requests = [];
  let tick;
  const context = { WebSocket: class Original {}, EventTarget, Event, MessageEvent, CloseEvent: Event,
    queueMicrotask, clearTimeout() {}, setTimeout(fn) { tick = fn; },
    __miwuProviderUsageRequest(s) { requests.push(JSON.parse(s)); } };
  const original = context.WebSocket;
  runInNewContext(dotStreamScript(), context);
  assert.ok(new context.WebSocket("wss://example.org/") instanceof original);
  const socket = new context.WebSocket("miwu-dot://local/" + "x".repeat(43));
  const replies = [];
  socket.addEventListener("message", e => replies.push(...JSON.parse(e.data)));
  await Promise.resolve();
  assert.equal(socket.readyState, 0);
  const receive = data => context.__miwuDotStream.receive(requests.at(-1).id, data);
  receive({ roomId: "room", items: [{id:"one"}] });
  assert.equal(socket.readyState, 1);
  socket.send(JSON.stringify([{id:1,command:{type:"subscribe",topic_id:"calpico-chatgpt-messaging"}},{id:2,command:{type:"send"}}]));
  tick();
  receive({ roomId: "room", items: [{id:"two"},{id:"one"}] });
  await Promise.resolve();
  assert.equal(replies[0].reply.type, "subscribe");
  assert.equal(replies[1].reply, null);
  assert.equal(replies[2].payload.payload.message.id, "two");
  assert.equal(replies.length, 3);
  tick();
  receive(null);
  assert.equal(socket.readyState, 3);
  context.__miwuDotStream.dispose();
  assert.equal(context.WebSocket, original);
});
