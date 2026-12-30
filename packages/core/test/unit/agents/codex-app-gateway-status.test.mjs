import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { get } from "node:https";
import { WebSocket } from "ws";
import { codexAppApiCertificate } from "@miwu/core/agents/codex/app-api-certificate.ts";
import { startCodexAppNetResponder } from "@miwu/core/agents/codex/app-net-responder.ts";
import { createCodexGatewayReader } from "@miwu/core/agents/codex/app-gateway-status.ts";
import { codexAccountUsageData, codexNativeUsageData } from "@miwu/core/agents/codex/app-usage.ts";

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
  const native = codexNativeUsageData({ model: "vendor/model", models: [], provider: "vendor", snapshots: [] });
  const data = codexAccountUsageData(native, [], status);
  const menu = JSON.stringify(data.ambient_usage.default.menu);
  assert.match(menu, /主 Dot.*不可用/);
  assert.match(menu, /Skydive 功能开关.*已开启.*独立窗口会另外检查 ChatGPT 登录状态/);
  assert.match(menu, /Skydive.*已达上限.*剩余 0%/);
  assert.equal(data.rate_limit.allowed, true);
  assert.equal(data.rate_limit.primary_window, null);
  assert.match(JSON.stringify(codexAccountUsageData(native, [], { ...status, dedicatedQuota: null })), /未提供/);
  assert.deepEqual(codexAccountUsageData(native, [], null), native);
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
  assert.equal(cfg.feature_gates["4290031608"].value, true);
  assert.equal(cfg.user.customIDs.account_id, "miwu-virtual-account");
  profile.enabled = false;
  assert.equal((await request("/tbo")).status, 404);
  profile.enabled = true;
  binding.dispose();
  assert.equal((await request("/tbo")).status, 404);
  assert.equal((await request("/wham/statsig/bootstrap", "POST")).status, 404);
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
  assert.equal((await read(path + "?after=x&before=y")).status, 404);
  assert.equal((await read(path + "?after=x&after=y")).status, 404);
  assert.equal((await read(path + "?before=x%0Ay")).status, 404);
  assert.equal(requests.length, 0);
  assert.equal((await read(path + "?before=abc%3A1&limit=32")).data.items[0].content.text, "sample");
  assert.equal(cursors[0], "abc:1");
  assert.deepEqual((await read(path + "?after=1&limit=32")).data.items, []);
  assert.equal((await read(path + "?after=expired&limit=32")).data.items[0].id, "1");
  assert.deepEqual(cursors.slice(1), [undefined, undefined]);
  const { subscription } = await read("/celsius/ws/user");
  assert.equal((await read("/celsius/ws/user?room=other")).status, 404);
  assert.equal((await subscription.read()).items.length, 1);
  assert.equal((await read("/messaging/rooms/other/messages")).status, 404);
  roomId = "other";
  assert.equal(await subscription.read(), null);
  assert.ok(requests.every(([m,url]) => m === "GET" && url === "/v1/skydive/messages"));
  binding.dispose();
  assert.equal(await subscription.read(), null);
});

test("Dot preserves the native client for status, history and polls only within its launch", async t => {
  const { registerNativeGateway, nativeGatewayRequest } = await import("@miwu/core/agents/codex/app-native-gateway.ts");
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
  const { subscription } = await request(binding.key, "/celsius/ws/user", undefined);
  assert.equal((await request("other", "/celsius/ws/user", client)).status, 404);
  assert.deepEqual((await subscription.read()).items, []);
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

test("native Dot HTTPS bootstrap and WSS deliver only new messages and revoke access on exit", { timeout: 26000 }, async t => {
  const { registerNativeGateway, nativeGatewayRequest } = await import("@miwu/core/agents/codex/app-native-gateway.ts");
  let count = 0;
  const msg = id => ({ id, role: "assistant", content: { text: "message " + id } });
  const { profile, config, requests, file } = await fixture(t, res => {
    count++;
    const items = count === 1 ? [msg("1")] : count === 2 ? [msg("1"), msg("2"), msg("2")] : [msg("1"), msg("2"), msg("3")];
    res.end(JSON.stringify({ roomId: "one", items }));
  });
  Object.assign(profile.env, { MIWU_CODEX_GATEWAY_NATIVE: "1", MIWU_CODEX_GATEWAY_MESSAGES: "1" });
  const binding = registerNativeGateway(profile, async () => config);
  t.after(binding.dispose);
  const tls = codexAppApiCertificate(join(file, ".."));
  const api = await startCodexAppNetResponder({ listenPort: 0, tls, logPath: file + ".log", nativeGatewayRequest });
  t.after(() => api.close());
  const claims = { miwu_binding: binding.key, "https://api.openai.com/auth": {
    chatgpt_user_id: "miwu-virtual-user", chatgpt_account_id: "miwu-virtual-account"
  } };
  const headers = { authorization: "Bearer e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".miwu-virtual" };
  const options = { ca: tls.cert, family: 4 };
  const bootstrap = (headers, path = "/backend-api/celsius/ws/user") => new Promise((resolve, reject) => {
    get(api.baseUrl + path, { ...options, headers }, async res => {
      let body = "";
      for await (const chunk of res) body += chunk;
      resolve([res.statusCode, JSON.parse(body)]);
    }).on("error", reject);
  });
  assert.equal((await bootstrap({}))[0], 404);
  const [status, { websocket_url: url }] = await bootstrap(headers);
  assert.equal(status, 200);
  assert.ok(url.startsWith(api.baseUrl.replace("https:", "wss:") + "/__miwu/codex/dot/"));
  const connect = (target, origin = "app://chatgpt") => new WebSocket(target, { ...options, origin });
  await assert.rejects(once(connect(url + "wrong"), "open"));
  await assert.rejects(once(connect(url, "https://example.org"), "open"));
  const socket = connect(url);
  t.after(() => socket.terminate());
  await once(socket, "open");
  assert.equal(count, 0);
  const frames = [];
  const received = Promise.withResolvers();
  socket.on("message", data => {
    frames.push(...JSON.parse(data.toString()));
    if (frames.some(frame => frame.type === "message")) received.resolve();
  });
  const topic_id = "calpico-chatgpt-messaging";
  socket.send(JSON.stringify([
    { id: 1, command: { type: "connect" } },
    { id: 2, command: { type: "subscribe", topic_id } },
    { id: 3, command: { type: "presence" } },
    { id: 4, command: { type: "send", text: "private" } },
    { id: 5, command: { type: "subscribe", topic_id: "unrelated" } }
  ]));
  await received.promise;
  assert.deepEqual(frames.map(f => f.reply?.type ?? f.type), ["connect", "subscribe", "presence", undefined, undefined, "message"]);
  assert.deepEqual(frames.at(-1), { type: "message", topic_id, payload: {
    type: "calpico-message-add", payload: { room_id: "one", message: msg("2") }
  } });
  assert.equal(requests.length, 2);
  const history = "/messaging/rooms/one/messages?limit=32";
  assert.deepEqual((await bootstrap(headers, history + "&after=2"))[1].items, [msg("3")]);
  assert.deepEqual((await bootstrap(headers, history))[1].items, [msg("1"), msg("2"), msg("3")]);
  assert.ok(requests.every(([method, path]) => method === "GET" && path === "/v1/skydive/messages"));
  const closed = once(socket, "close");
  binding.dispose();
  await closed;
  await assert.rejects(once(connect(url), "open"));
  assert.equal((await bootstrap(headers))[0], 404);
});
