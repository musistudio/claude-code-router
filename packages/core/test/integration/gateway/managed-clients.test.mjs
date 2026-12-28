import assert from "node:assert/strict";
import { createDecipheriv, randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { agentCatalog } from "@ccr/core/contracts/agent-catalog.ts";

// Exercise the real installers with disposable client homes. Only external
// apps (protocol handlers, OS credential stores and local services) are doubles.
function write(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, value);
}
function clientRuntime(paths) {
  const output = [];
  let pref;
  const native = {
    credential(_p, url, key) { output.push(url, key); },
    open(_p, input) {
      const url = new URL(input);
      const data = url.searchParams.get("data");
      output.push(data ? Buffer.from(data, "base64url").toString() : decodeURIComponent(url.search));
    },
    preference(_domain, _key, next) {
      if (next) output.push(pref = next);
      return pref || "";
    },
    cursor(_p, env) { output.push(JSON.stringify(env)); }
  };
  let avibe;
  const send = async (target, method, path, data) => {
    if (data) output.push(JSON.stringify(data));
    if (path === "/internal/model-hub") {
      if (data.operation === "list_sources") return { ok: true, result: { sources: avibe ? [avibe] : [] } };
      assert.equal(data.operation, "create_source");
      avibe = { id: "hub-id" };
      return { ok: true, result: { source: avibe } };
    }
    if (path === "/api/server/identity") {
      assert.equal(target.token, "hana-local");
      return { serverId: "local" };
    }
    if (path === "/api/profiles") return [{ name: "default", default: true }];
    if (path === "/api/custom-models" && method === "POST") return { model_id: "local" };
    if (path === "/remote-llm/config") return { providers: {} };
    if (path === "/api/settings") return { chat: {} };
    return method === "GET" ? [] : {};
  };
  return { paths, native, send, output };
}

const schemas = {
  "copilot-app": `CREATE TABLE model_providers(id PRIMARY KEY, name, type, account_id, settings_json);
    CREATE TABLE provider_models(id PRIMARY KEY,provider_id,model_id,display_name,max_prompt_tokens,max_output_tokens,supported_reasoning_efforts,supports_vision);`,
  newmax: "CREATE TABLE settings(key PRIMARY KEY, value); INSERT INTO settings VALUES ('app','{\"providers\":[{\"id\":\"original\"}]}')",
  infinitary: "CREATE TABLE settings(key PRIMARY KEY, value)",
  wox: "CREATE TABLE wox_settings(key PRIMARY KEY, value)",
  "pi-desktop": `CREATE TABLE providers(id PRIMARY KEY, name, vendor_key, type, protocol, enabled, base_url, auth_kind,
    secret_ref, api_style, default_model_id, config_json, created_at, updated_at, owner_plugin_id);
    CREATE TABLE secrets_meta(secret_ref PRIMARY KEY,owner_kind,owner_id,kind,backend,updated_at)`
};

function seed(agent, p, path) {
  if (path) {
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    try { db.exec(schemas[agent]); } finally { db.close(); }
    if (agent === "pi-desktop") write(join(dirname(path), "secrets", ".machine-key"), randomBytes(32));
  }
  if (agent === "pi-roam") mkdirSync(p.h(".config/pi/server/local"), { recursive: true });
  if (agent === "obsidian") {
    write(p.app("obsidian/obsidian.json"), JSON.stringify({ vaults: { abc: { path: p.h("notes") } } }));
    write(p.h("notes/.obsidian/plugins/copilot/data.json"), '{"settingsVersion":4}');
  }
  if (agent === "hanako") {
    mkdirSync(p.h(".hanako/agents/one"), { recursive: true });
    write(p.h(".hanako/server-info.json"), '{"token":"hana-local","port":13566}');
  }
}

function databaseOutput(agent, path) {
  if (!path) return "";
  const db = new DatabaseSync(path);
  try {
    const table = { "pi-desktop": "providers", "copilot-app": "model_providers", wox: "wox_settings" }[agent] ?? "settings";
    const row = db.prepare("SELECT * FROM " + table).get();
    if (agent === "newmax") assert.equal(JSON.parse(row.value).providers[0].id, "original");
    if (agent === "infinitary") assert.ok(existsSync(JSON.parse(row.value).path));
    if (agent !== "pi-desktop") return JSON.stringify(row);
    const dir = join(dirname(path), "secrets");
    const data = Buffer.from(readFileSync(join(dir, readdirSync(dir).find(f => f.endsWith(".bin"))), "utf8"), "base64");
    const read = createDecipheriv("aes-256-gcm", readFileSync(join(dir, ".machine-key")), data.subarray(0, 12));
    read.setAuthTag(data.subarray(-16));
    return row.base_url + " " + Buffer.concat([read.update(data.subarray(12, -16)), read.final()]).toString();
  } finally { db.close(); }
}

test("every managed client installs a gateway route and authenticates a real inference", { timeout: 90000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), "miwu-clients-"));
  Object.assign(process.env, { HOME: home, CCR_INTERNAL_HOME_DIR: home, CCR_INTERNAL_APP_DATA_DIR: join(home, "app"),
    CCR_INTERNAL_USER_DATA_DIR: join(home, "user"), CCR_MODEL_CATALOG_PATH: join(home, "models.json") });
  writeFileSync(process.env.CCR_MODEL_CATALOG_PATH, "{}");
  const { installClient } = await import("@ccr/core/agents/catalog/managed/index.ts");
  const { localRequest } = await import("@ccr/core/agents/catalog/managed/api.ts");
  const { localAddress } = await import("@ccr/core/agents/catalog/managed/endpoint.ts");
  const { clientPaths } = await import("@ccr/core/agents/catalog/managed/paths.ts");
  const { databasePath } = await import("@ccr/core/agents/catalog/managed/databases.ts");
  const { ClientFiles } = await import("@ccr/core/agents/catalog/managed/files.ts");
  const { loadAppConfig, saveAppConfig, saveApiKeysConfig } = await import("@ccr/core/config/config.ts");
  const { syncProfileApiKeys } = await import("@ccr/core/profiles/api-key.ts");
  const { startRestai, stopRestai } = await import("./restai-fixture.mjs");
  const { gatewayService } = await import("@ccr/core/gateway/service.ts");
  const agents = Object.keys(agentCatalog).filter(agent => agentCatalog[agent].mode === "managed");
  assert.equal(agents.length, 56);
  let received = 0;
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (JSON.parse(raw).model === "one" && req.headers.authorization === "Bearer upstream-only") received++;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ id: "client", object: "chat.completion", model: "one", choices: [
      { index: 0, message: { role: "assistant", content: "via-miwu" }, finish_reason: "stop" }] }));
  });
  t.after(async () => {
    await stopRestai();
    server.closeAllConnections();
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const config = await loadAppConfig();
  config.Providers = [{ name: "Lab", baseUrl: "http://127.0.0.1:" + server.address().port + "/v1/chat/completions",
    api_key: "upstream-only", type: "openai_chat_completions", models: ["one"] }];
  const model = "Lab/one";
  config.profile.enabled = true;
  config.profile.profiles = agents.map(agent => ({ id: agent, agent, name: agent, model, scope: "ccr", enabled: true }));

  const extra = { id: "expired", agent: "oi", name: "expired", model, scope: "ccr", enabled: true };
  const synced = syncProfileApiKeys(config.APIKEYS, [...config.profile.profiles, extra]);
  synced.apiKeys.find(item => item.id === "profile:expired").expiresAt = new Date(0).toISOString();
  config.APIKEYS = synced.apiKeys;
  await saveAppConfig(config);
  const saved = await saveApiKeysConfig(synced.apiKeys);
  assert.ok(saved.APIKEYS.some(item => item.key === synced.tokens.get("zed")));
  saved.profile.profiles.push(extra);
  const root = await startRestai(saved.Providers, saved);
  const expired = localAddress(root, "oi", synced.tokens.get("expired"));
  const rejected = await fetch(expired + "/v1/chat/completions", { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content: "deny" }] }) });
  assert.equal(rejected.status, 401);
  assert.equal(received, 0);
  for (const agent of agents) await t.test(agent, async () => {
    const p = clientPaths(join(home, agent), "darwin", {});
    const path = databasePath(agent, p);
    seed(agent, p, path);
    const runtime = clientRuntime(p);
    if (agent === "kun") {
      const service = createServer(async (req, res) => {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        assert.equal(req.headers.authorization, "Bearer kun-local");
        assert.equal(req.url, req.method === "GET" ? "/v1/model-connections" : "/v1/model-connections/connect");
        if (raw) {
          assert.equal(JSON.parse(raw).selectedModel, model);
          runtime.output.push(raw);
        }
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ revision: 3 }));
      });
      service.listen(0, "127.0.0.1");
      await once(service, "listening");
      t.after(() => service.close());
      runtime.send = localRequest;
      write(p.h(".kun/data/runtime.json"), JSON.stringify({ runtimeToken: "kun-local", baseUrl: "http://127.0.0.1:" + service.address().port }));
    }
    const apiKey = synced.tokens.get(agent);
    const connection = { root, model, ids: [model], apiKey };
    const installed = await installClient(home, agent, connection, runtime);
    assert.equal(installed.changed, true);
    const approval = ["aionui", "cherrystudio", "cindy", "lody", "infinitary", "grok-app"].includes(agent);
    assert.equal(Boolean(installed.awaitingApproval), approval);
    const journal = new ClientFiles(join(home, "managed-clients", agent, "originals.json"));
    const output = [...runtime.output, databaseOutput(agent, path), ...journal.installedPaths().filter(f => !f.endsWith(".bin"))
      .map(f => readFileSync(f, "utf8"))].join("\n");
    assert.ok(!output.includes("upstream-only"));
    assert.ok(output.includes(root));
    const address = output.match(/http:\/\/127\.0\.0\.1:\d+(?:\/miwu-client\/[a-zA-Z0-9_-]{43})?/)?.[0];
    assert.ok(address);
    const scoped = address.includes("/miwu-client/");
    const token = output.match(/ccr-profile-[a-zA-Z0-9_-]{32}/)?.[0];
    if (!scoped) assert.equal(token, apiKey);
    const again = await installClient(home, agent, connection, runtime);
    assert.equal(again.changed, false);
    if (approval && !path && agent !== "grok-app") assert.equal(runtime.output.length, 1);
    const status = () => gatewayService.getStatus().profileConnections.find(r => r.profileId === agent);
    assert.equal(status().requestState, "waiting");
    const messages = [{ role: "user", content: "hello" }];
    const anthropic = agentCatalog[agent].protocol === "Anthropic Messages";
    const responses = agentCatalog[agent].protocol === "OpenAI Responses";
    const route = anthropic ? "/v1/messages" : responses ? "/v1/responses" : "/v1/chat/completions";
    const headers = { "content-type": "application/json", ...(scoped ? {} : { authorization: "Bearer " + token }) };
    const before = received;
    const response = await fetch(address + route, { method: "POST", headers,
      body: JSON.stringify(responses ? { model, input: "hello" } : { model, messages, max_tokens: 32 }) });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /via-miwu/);
    assert.equal(received, before + 1);
    assert.equal(status().requestState, "received");
    assert.equal(status().lastRequest.provider, "Lab");
  });
});
