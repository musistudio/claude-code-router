import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

async function port(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

test("generated agent settings route authenticated inference through the gateway to the selected provider", { timeout: 30000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), "miwu-agent-"));
  Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), MIWU_INTERNAL_HOME_DIR: home, MIWU_INTERNAL_APP_DATA_DIR: join(home, "app"),
    MIWU_INTERNAL_USER_DATA_DIR: join(home, "user"), MIWU_MODEL_CATALOG_PATH: join(home, "models.json") });
  writeFileSync(process.env.MIWU_MODEL_CATALOG_PATH, "{}");
  const { loadAppConfig, saveAppConfig } = await import("@miwu/core/config/config.ts");
  const { startRestai, stopRestai } = await import("./restai-fixture.mjs");
  const { gatewayService } = await import("@miwu/core/gateway/service.ts");
  const { applyProfileConfig } = await import("@miwu/core/profiles/service.ts");
  const { catalogSettings } = await import("@miwu/core/agents/catalog/profile-config.ts");
  const { startClientBridge } = await import("@miwu/core/agents/catalog/local-bridge.ts");
  const { CONFIGDIR } = await import("@miwu/core/config/constants.ts");
  const requests = [];
  const upstream = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ model: JSON.parse(body).model, auth: req.headers.authorization });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "chat_demo", object: "chat.completion", model: "one",
      choices: [{ index: 0, message: { role: "assistant", content: "via-miwu" }, finish_reason: "stop" }] }));
  });
  t.after(async () => {
    await stopRestai();
    upstream.closeAllConnections();
    upstream.close();
    rmSync(home, { recursive: true, force: true });
  });
  const config = await loadAppConfig();
  config.Providers = [{ name: "Lab", baseUrl: "http://127.0.0.1:" + await port(upstream) + "/v1/chat/completions",
    api_key: "upstream-only", type: "openai_chat_completions", models: ["one"] }];
  config.profile.profiles = ["openclaw", "vscode", "vscodium", "openbot", "minimax-code", "morph", "gemini", "copilot", "claude-science", "fx", "muse", ...(process.platform === "darwin" ? ["nowledge-mem"] : [])].map(agent => ({
    id: agent, agent, name: agent, model: "Lab/one", availableModels: ["Lab/one"], scope: "miwu", enabled: true
  }));
  for (const agent of ["fx", "muse"]) {
    config.profile.profiles.push({ ...config.profile.profiles.find(p => p.agent === agent), id: agent + "-global", scope: "global" });
  }
  await saveAppConfig(config);
  const saved = await loadAppConfig();
  await startRestai(saved.Providers, saved);
  await applyProfileConfig(saved);
  const status = () => gatewayService.getStatus().profileConnections;
  const started = status();
  assert.ok(started.every(s => s.requestState === "waiting"));
  const settings = agent => JSON.parse(readFileSync(started.find(s => s.agent === agent).path, "utf8"));
  const send = async (agent, url, headers, body) => {
    const count = requests.length;
    const response = await fetch(url, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
    const text = await response.text();
    assert.equal(response.status, 200, agent + " " + text);
    assert.match(text, /via-miwu/, agent);
    assert.deepEqual(requests.slice(count), [{ model: "one", auth: "Bearer upstream-only" }], agent);
    const row = status().find(s => s.profileId === agent);
    assert.equal(row.requestState, "received", agent);
    assert.equal(row.lastRequest.provider, "Lab");
  };
  const messages = [{ role: "user", content: "hello" }];
  if (process.platform === "darwin") {
    const mem = settings("nowledge-mem").providers.magpie;
    await send("nowledge-mem", mem.api_base + "/chat/completions",
      { authorization: "Bearer magpie-nowledge-mem" }, { messages, model: mem.model });
  }
  const claw = settings("openclaw");
  const provider = claw.models.providers.miwu;
  await send("openclaw", provider.baseUrl + "/chat/completions", { authorization: "Bearer " + provider.apiKey },
    { model: claw.agents.defaults.model.primary.slice("miwu/".length), messages });
  const copilotHome = started.find(s => s.agent === "copilot").path;
  const read = name => JSON.parse(readFileSync(join(copilotHome, name), "utf8"));
  const copilot = read("providers.json").providers[0];
  await send("copilot", copilot.baseUrl + "/chat/completions", { authorization: "Bearer " + copilot.apiKey },
    { model: read("settings.json").model.slice("miwu/".length), messages });
  const editor = settings("vscode")[0].models[0];
  await send("vscode", editor.url, editor.requestHeaders, { model: editor.id, messages });
  const legacy = settings("vscodium")[0].models[0];
  assert.equal(typeof editor.vision, "boolean");
  assert.ok(legacy.requestHeaders["x-api-key"]);
  await send("vscodium", legacy.url, legacy.requestHeaders, { model: legacy.id, messages });
  const openbot = settings("openbot").providers[0];
  const url = openbot.baseUrl + "/chat/completions";
  const invalid = url.replace(/miwu-client\/[^/]+/, "miwu-client/" + "x".repeat(43));
  const denied = await fetch(invalid, { method: "POST" });
  assert.equal(denied.status, 401);
  assert.equal(status().find(s => s.agent === "openbot").requestState, "waiting");
  const discovery = await fetch(openbot.baseUrl + "/models");
  assert.equal(discovery.status, 200);
  assert.ok((await discovery.json()).data.some(item => item.id === "Lab/one"));
  assert.equal(status().find(s => s.agent === "openbot").requestState, "waiting");
  assert.equal((await fetch(openbot.baseUrl + "/messages", { method: "POST" })).status, 401);
  assert.doesNotMatch(JSON.stringify(status()), /miwu-client\//);
  const restricted = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "Lab/not-allowed", messages }) });
  assert.equal(restricted.status, 403);
  await send("openbot", url, { authorization: "Bearer local" }, { model: openbot.models[0].id, messages });
  const mini = settings("minimax-code").custom_provider.miwu;
  await send("minimax-code", mini.options.baseURL + "/v1/messages", { "x-api-key": mini.options.apiKey, "anthropic-version": "2023-06-01" },
    { model: Object.keys(mini.models)[0], messages, max_tokens: 50 });
  const morph = settings("morph").llm;
  await send("morph", morph.endpoint + "/responses", { authorization: "Bearer " + morph.api_key }, { model: morph.model, input: "hello" });
  const profile = saved.profile.profiles.find(p => p.agent === "gemini");
  const { env } = catalogSettings(CONFIGDIR, saved, profile, saved.APIKEYS.find(k => k.id === "profile:gemini").key);
  await send("gemini", env.GOOGLE_GEMINI_BASE_URL + "/v1beta/models/" + env.GEMINI_MODEL + ":generateContent",
    { "x-goog-api-key": env.GEMINI_API_KEY }, { contents: [{ role: "user", parts: [{ text: "hello" }] }] });

  for (const agent of ["fx", "muse", "claude-science"]) {
    const p = saved.profile.profiles.find(p => p.agent === agent);
    const key = saved.APIKEYS.find(k => k.id === "profile:" + agent).key;
    const { bridge } = catalogSettings(CONFIGDIR, saved, p, key);
    const local = await startClientBridge(bridge);
    try {
      const file = dir => JSON.parse(readFileSync(join(bridge.home, dir, "settings.json"), "utf8"));
      if (agent === "fx") {
        const fx = file(".fx");
        const url = fx.providers.miwu.base_url + "/chat/completions";
        const rejected = await fetch(new URL("/v1/chat/completions", url), { method: "POST" });
        assert.equal(rejected.status, 404);
        assert.equal(status().find(s => s.agent === agent).requestState, "waiting");
        await send(agent, url, {}, { messages, model: fx.models.miwu });
      } else if (agent === "muse") {
        const muse = file("muse");
        const base = muse.endpoint_transport.base_url;
        const headers = { authorization: "Bearer " + local.env.META_API_KEY };
        const discovered = await fetch(new URL("/muse-code/models", base), { headers });
        const item = (await discovered.json()).data[0];
        assert.equal(item.id, muse.model);
        assert.ok(item.metadata["muse-code"].limit.output);
        await send(agent, base + "/responses", headers, { model: muse.model, input: "hello" });
      } else {
        const base = local.env.ANTHROPIC_BASE_URL;
        const models = await (await fetch(base + "/v1/models")).json();
        assert.match(models.data[0].id, /^claude-/);
        await send(agent, base + "/v1/messages", { authorization: "Bearer fake-client-login" },
          { model: models.data[0].id, messages, max_tokens: 50 });
      }
    } finally {
      local.close();
    }
  }
  for (const agent of ["fx", "muse"]) {
    const global = started.find(s => s.profileId === agent + "-global");
    const settings = JSON.parse(readFileSync(global.path, "utf8"));
    const base = agent === "fx" ? settings.providers.miwu.base_url : settings.endpoint_transport.base_url;
    if (agent === "muse") {
      const discovery = new URL("/muse-code/models", base);
      assert.equal((await fetch(discovery, { headers: { origin: "https://example.org" } })).status, 404);
      const models = await (await fetch(discovery)).json();
      assert.equal(models.data[0].id, settings.model);
    }
    const route = agent === "fx" ? "/chat/completions" : "/responses";
    const body = agent === "fx" ? { messages, model: settings.models.miwu } : { input: "hello", model: settings.model };
    await send(global.profileId, base + route, {}, body);
    assert.equal(status().find(s => s.profileId === global.profileId).requestState, "received");
  }
});
