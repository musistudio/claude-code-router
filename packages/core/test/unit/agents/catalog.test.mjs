import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { agentCatalog, catalogAgentId, catalogBinaryKey } from "@ccr/core/contracts/agent-catalog.ts";
import { clientImportUrl, setupFiles } from "@ccr/core/contracts/agent-setup.ts";
import { catalogProfileDir, catalogSettings } from "@ccr/core/agents/catalog/profile-config.ts";
import { buildProfileLaunchPlan, profileOpenSurfaces, resolveProfileOpenSurface } from "@ccr/core/profiles/launch-core.ts";
import { parseProfileAgent } from "@ccr/core/contracts/app.ts";

const root = "http://127.0.0.1:4011";
const config = { APIKEY: "ccr-test", gateway: { host: "0.0.0.0", port: 4011 }, Providers: [] };
const base = { id: "test", name: "test", scope: "ccr", surface: "auto", enabled: true, model: "demo/m1", availableModels: ["demo/m2"] };

test("catalog adapters own their launch surfaces, binary overrides and isolated settings", () => {
  for (const [agent, client] of Object.entries(agentCatalog)) {
    const profile = { ...base, agent, env: { [catalogBinaryKey(agent)]: "my-binary", CUSTOM: "value" } };
    assert.equal(parseProfileAgent(agent), agent);
    assert.equal(catalogAgentId(client.name), agent);
    for (const alias of client.aliases) assert.equal(catalogAgentId(alias), agent);
    if (client.mode === "managed") {
      assert.deepEqual(profileOpenSurfaces(profile), [client.surface]);
      assert.equal(resolveProfileOpenSurface(profile), client.surface);
      assert.throws(() => catalogSettings("config", config, profile, config.APIKEY));
      continue;
    }
    const { files, env } = catalogSettings("config", config, profile, config.APIKEY);
    if (client.surface === "cli") {
      const plan = buildProfileLaunchPlan("config", profile, "cli", ["--arg", "a value"], config);
      assert.equal(plan.command, "my-binary");
      assert.equal(plan.env.CUSTOM, "value");
      assert.deepEqual(plan.args.slice(-2), ["--arg", "a value"]);
      assert.ok(!plan.args.includes(config.APIKEY));
      assert.throws(() => resolveProfileOpenSurface(profile, "app"));
      const settings = JSON.stringify({ env, files, bridge: plan.bridge });
      assert.ok(settings.includes(config.APIKEY), agent);
      assert.ok(settings.includes(root), agent);
      assert.ok(settings.includes(profile.model), agent);
    } else {
      assert.equal(agent, "claude-desktop");
      assert.equal(files["settings.json"].env.ANTHROPIC_AUTH_TOKEN, config.APIKEY);
      assert.deepEqual(profileOpenSurfaces(profile), ["app"]);
    }
  }
  for (const agent of ["cursor", "cursor-cli", "cursor-agent", "devin"]) {
    assert.equal(parseProfileAgent(agent), undefined);
  }
  assert.equal(catalogAgentId("__proto__"), undefined);
  assert.equal(parseProfileAgent("unrecognized agent"), undefined);
});

test("profile homes are contained and private to each id, even with Unicode and slashes", () => {
  const profile = { ...base, agent: "gemini" };
  const dirs = ["../..", "工作", "测试", "a/b", "a-b"].map(id => catalogProfileDir("root", { ...profile, id }));
  assert.equal(new Set(dirs).size, dirs.length);
  for (const dir of dirs) assert.ok(dir.startsWith(path.join("root", "profiles") + path.sep));
});

test("gateway-authenticated Gemini, Qwen, Copilot and OpenClaw configurations preserve scoped model IDs", () => {
  const read = agent => catalogSettings("config", config, { ...base, agent }, config.APIKEY);
  assert.equal(read("gemini").env.GOOGLE_GEMINI_BASE_URL, root);
  assert.equal(read("gemini").files[".gemini/settings.json"].security.auth.selectedType, "gemini-api-key");
  assert.equal(read("qwen").files["settings.json"].model.name, "miwu/demo/m1");
  assert.deepEqual(read("copilot").files["providers.json"].models.map(m => m.id), ["demo/m1", "demo/m2"]);
  assert.equal(read("openclaw").files["openclaw.json"].agents.defaults.model.primary, "miwu/demo/m1");
  assert.equal(read("openclaw").files["openclaw.json"].models.providers.miwu.apiKey, config.APIKEY);
});

test("client import links round-trip profile credentials without URL delimiter confusion", () => {
  const token = "a&b=/+?%";
  for (const agent of ["cherrystudio", "cindy", "lody", "aionui"]) {
    const link = new URL(clientImportUrl(agent, root, token));
    assert.equal(link.protocol, agent + ":");
    if (agent === "aionui") assert.equal(link.searchParams.get("api_key"), token);
    else {
      const data = JSON.parse(Buffer.from(link.searchParams.get("data"), "base64url"));
      assert.equal(data.apiKey ?? data.auth.apiKey, token);
    }
  }
  const files = setupFiles("vscode", { root, apiKey: token, ids: ["demo/m1"], model: "demo/m1" });
  assert.equal(files["chatLanguageModels.json"][0].models[0].requestHeaders.Authorization, "Bearer " + token);
});
