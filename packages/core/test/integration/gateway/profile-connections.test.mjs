import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { ProfileConnectionSession } from "@miwu/core/profiles/connection-status.ts";

async function listen(server, port = 0) {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

// Persisted configs derive the private listener from PORT + 1. Two unrelated
// ephemeral ports would leave the reloaded gateway competing for port 3457.
async function gatewayPort() {
  for (let i = 0; i < 20; i++) {
    const publicServer = createServer(), coreServer = createServer();
    try {
      const port = await listen(publicServer);
      if (port === 65535) continue;
      await listen(coreServer, port + 1);
      return port;
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
    } finally {
      await Promise.all([publicServer, coreServer].filter(s => s.listening).map(s => new Promise(resolve => s.close(resolve))));
    }
  }
  throw new Error("Could not find two adjacent gateway ports");
}

test("gateway reports independent writes and authenticates real per-profile traffic without request logs", { timeout: 30000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-connection-check-"));
  const paths = {
    HOME: root,
    MIWU_INTERNAL_HOME_DIR: root,
    MIWU_INTERNAL_APP_DATA_DIR: join(root, "app-data"),
    MIWU_INTERNAL_USER_DATA_DIR: join(root, "user-data"),
    MIWU_MODEL_CATALOG_PATH: join(root, "models.json")
  };
  const previous = new Map(Object.keys(paths).map(key => [key, process.env[key]]));
  Object.assign(process.env, paths);
  const { loadAppConfig, saveAppConfig } = await import("@miwu/core/config/config.ts");
  const { startWebManagementServer } = await import("@miwu/core/web/management-server.ts");
  const { restoreGlobalProfileConfigsOnExit } = await import("@miwu/core/profiles/service.ts");
  writeFileSync(process.env.MIWU_MODEL_CATALOG_PATH, "{}");
  const settingsFile = join(root, "settings.json");
  writeFileSync(settingsFile, "secret-invalid-json");
  let failUpstream = false;
  const upstream = createServer((req, res) => {
    req.resume();
    res.setHeader("content-type", "application/json");
    if (failUpstream) {
      res.statusCode = 503;
      res.end(JSON.stringify({ error: { message: "secret-upstream-error" } }));
      return;
    }
    res.end(JSON.stringify({ id: "chat_test", object: "chat.completion", model: "one",
      choices: [{ index: 0, message: { role: "assistant", content: "secret-output" }, finish_reason: "stop" }] }));
  });
  const sockets = new WebSocketServer({ server: upstream });
  sockets.on("connection", socket => socket.on("message", () => socket.send(JSON.stringify({
    type: "response.completed", response: { id: "resp_test", output: [], status: "completed", model: "two" }
  }))));
  let runtime, peer;
  t.after(async () => {
    peer?.terminate();
    for (const client of sockets.clients) client.terminate();
    sockets.close();
    await runtime?.close();
    restoreGlobalProfileConfigsOnExit([]);
    upstream.closeAllConnections();
    upstream.close();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });
  const baseUrl = "http://127.0.0.1:" + await listen(upstream);
  // macOS can allocate the next ephemeral listener at PORT + 1.
  // Allocate the management listener first so it cannot take the core port.
  const management = createServer();
  const managementPort = await listen(management);
  const config = await loadAppConfig();
  config.PORT = config.gateway.port = await gatewayPort();
  await new Promise(resolve => management.close(resolve));
  config.gateway.corePort = config.PORT + 1;
  config.routerEndpoint = "http://127.0.0.1:" + config.PORT;
  config.proxy.upstream.mode = "none";
  config.observability.requestLogs = false;
  config.Providers = [
    { name: "Lab", baseUrl: baseUrl + "/v1/chat/completions", api_key: "secret-upstream", type: "openai_chat_completions", models: ["one"] },
    { name: "Socket", baseUrl: baseUrl + "/v1/responses", api_key: "secret-upstream", type: "openai_responses", models: ["two"] }
  ];
  const [claude, codex] = config.profile.profiles;
  config.profile.profiles = [
    { ...claude, id: "broken", scope: "global", settingsFile },
    { ...claude, id: "working", scope: "miwu", model: "Lab/one", env: { MIWU_CLAUDE_CODE_AUTH_MODE: "wif" } },
    { ...codex, id: "ws", scope: "miwu", model: "Socket/two" },
    { ...codex, id: "disabled", enabled: false }
  ];
  const saved = await saveAppConfig(config);
  runtime = await startWebManagementServer({ authToken: "management", port: managementPort, startGateway: false });
  async function rpc(method = "getGatewayStatus") {
    const response = await fetch(new URL("/api/miwu/rpc", runtime.url), {
      method: "POST", headers: { "content-type": "application/json", "x-miwu-web-auth": "management" },
      body: JSON.stringify({ method, args: [] })
    });
    const payload = await response.json();
    assert.equal(payload.ok, true, JSON.stringify(payload.error));
    assert.doesNotMatch(JSON.stringify(payload.value), /secret-|miwu-profile-/);
    return payload.value;
  }
  const start = await rpc("startGateway");
  assert.equal(start.state, "running", start.lastError);
  assert.equal(new URL(start.coreEndpoint).port, String(config.PORT + 1));
  const row = (status, id) => status.profileConnections.find(item => item.profileId === id);
  assert.equal(start.profileConnections.length, 4);
  assert.equal(row(start, "broken").writeState, "failed");
  assert.match(row(start, "broken").error, /not valid JSON/);
  assert.equal(row(start, "broken").path, settingsFile);
  assert.equal(row(start, "working").writeState, "written");
  assert.equal(row(start, "ws").writeState, "written");
  assert.equal(row(start, "disabled").requestState, "disabled");
  assert.equal(row(start, "working").requestState, "waiting");
  const keys = (await loadAppConfig()).APIKEYS;
  const key = id => keys.find(k => k.id === "profile:" + id).key;
  const { env } = JSON.parse(readFileSync(row(start, "working").path, "utf8"));
  assert.equal(env.ANTHROPIC_BASE_URL, start.endpoint);
  const writtenToken = readFileSync(env.ANTHROPIC_IDENTITY_TOKEN_FILE, "utf8").trim();
  assert.ok(writtenToken === key("working"));
  const request = async (path, token, body) => {
    const response = await fetch(start.endpoint + path, {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + token, "content-type": "application/json",
        "x-miwu-profile": "broken", "x-auth-api-key-id": "profile:broken", "x-client-name": "Profile: Claude Code" },
      body: body && JSON.stringify(body)
    });
    const text = await response.text();
    assert.doesNotMatch(text, /profileConnections|secret-invalid-json/);
    return response.status;
  };
  const body = { model: "Lab/one", messages: [{ role: "user", content: "secret-input" }] };
  assert.equal(await request("/health", key("working")), 200);
  assert.equal(await request("/v1/models", key("working")), 200);
  assert.equal(await request("/v1/messages/count_tokens", key("working"), body), 200);
  assert.equal(await request("/v1/chat/completions", "wrong", body), 401);
  assert.equal(await request("/v1/chat/completions", saved.APIKEY, body), 200);
  assert.ok((await rpc()).profileConnections.every(item => !item.lastRequest));
  assert.equal(await request("/v1/chat/completions", writtenToken, body), 200);
  const received = await rpc();
  const working = row(received, "working");
  assert.equal(working.requestState, "received");
  assert.equal(working.lastRequest.statusCode, 200);
  assert.equal(working.lastRequest.provider, "Lab");
  assert.equal(working.lastRequest.model, "one");
  assert.equal(row(received, "broken").requestState, "waiting");
  assert.equal(row(received, "ws").requestState, "waiting");
  failUpstream = true;
  const errorCode = await request("/v1/chat/completions", key("working"), body);
  assert.ok(errorCode >= 400);
  const failure = row(await rpc(), "working");
  assert.equal(failure.requestState, "received");
  assert.equal(failure.lastRequest.statusCode, errorCode);
  failUpstream = false;
  peer = new WebSocket(start.endpoint.replace(/^http/, "ws") + "/v1/responses", {
    headers: { authorization: "Bearer " + key("ws") }
  });
  await once(peer, "open");
  const rejected = once(peer, "message", { signal: AbortSignal.timeout(5000) });
  peer.send(JSON.stringify({ type: "response.cancel" }));
  assert.equal(JSON.parse((await rejected)[0]).type, "error");
  assert.equal(row(await rpc(), "ws").requestState, "waiting");
  const reply = once(peer, "message", { signal: AbortSignal.timeout(5000) });
  peer.send(JSON.stringify({ type: "response.create", model: "Socket/two", input: "secret-input" }));
  assert.equal(JSON.parse((await reply)[0]).type, "response.completed");
  const turn = row(await rpc(), "ws").lastRequest;
  assert.equal(turn.transport, "websocket");
  assert.equal(turn.statusCode, 200);
  peer.terminate();
  writeFileSync(settingsFile, "{}");
  const reapplied = await rpc("applyProfile");
  assert.equal(reapplied.clients.find(entry => entry.profileId === "broken").ok, true);
  const repaired = await rpc();
  assert.equal(row(repaired, "broken").writeState, "written");
  assert.equal(row(repaired, "broken").error, undefined);
  assert.equal(row(repaired, "working").requestState, "received");
  const restarted = await rpc("restartGateway");
  assert.equal(restarted.state, "running", restarted.lastError);
  assert.equal(row(restarted, "working").requestState, "waiting");
  assert.equal(row(restarted, "working").lastRequest, undefined);
  assert.equal((await rpc("stopGateway")).profileConnections, undefined);
  await runtime.close();
  runtime = undefined;

  // Automatic startup intentionally skips ZCode without blocking other profiles.
  const automatic = await loadAppConfig();
  automatic.profile.profiles = [
    { ...codex, id: "startup", scope: "miwu", model: "Socket/two" },
    { ...codex, agent: "zcode", id: "skipped", name: "ZCode", scope: "miwu", surface: "app" }
  ];
  await saveAppConfig(automatic);
  runtime = await startWebManagementServer({ authToken: "management", port: 0 });
  const auto = await rpc();
  assert.equal(auto.state, "running", auto.lastError);
  assert.equal(row(auto, "skipped").writeState, "skipped");
  assert.equal(row(auto, "startup").writeState, "written");
  assert.equal(row(auto, "startup").requestState, "waiting");
});

test("profile observations ignore ambiguous identities, disabled profiles, external gateways and late completions", () => {
  const profile = { id: "active", enabled: true, agent: "codex", name: "Same" };
  const disabled = { ...profile, id: "disabled", enabled: false };
  const left = { ...profile, id: "a/b" }, right = { ...profile, id: "a-b" };
  const config = { profile: { enabled: true, profiles: [profile, disabled, left, right] } };
  const session = new ProfileConnectionSession(config);
  session.applied({ client: "codex", profileId: "active", ok: true, enabled: true, changed: false });
  assert.equal(session.snapshot()[0].writeState, "unchanged");
  for (const item of [disabled, left, right]) assert.equal(session.receive(item, "http"), undefined);
  const first = session.receive(profile, "http");
  const next = session.receive(profile, "http");
  const snapshot = session.snapshot();
  next.statusCode = 503;
  first.statusCode = 200;
  assert.equal(snapshot[0].lastRequest.statusCode, undefined);
  assert.equal(session.snapshot()[0].lastRequest.statusCode, 503);
  const external = new ProfileConnectionSession(config, true);
  assert.equal(external.snapshot()[0].requestState, "unavailable");
  assert.equal(external.receive(profile, "http"), undefined);
});
