import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadAppConfig, saveAppConfig } from "@miwu/core/config/config.ts";
import { CONFIGDIR } from "@miwu/core/config/constants.ts";
import { agentCatalog } from "@miwu/core/contracts/agent-catalog.ts";
import { catalogProfileDir, catalogSettings } from "@miwu/core/agents/catalog/profile-config.ts";
import { profileApiKeyId } from "@miwu/core/profiles/api-key.ts";
import { applyProfileConfig } from "@miwu/core/profiles/service.ts";

test("isolated client profiles persist and apply without writing global client settings", async () => {
  const config = await loadAppConfig();
  config.Providers = [{ name: "test", models: ["first", "second"], api_base_url: "https://example.invalid/v1", api_key: "upstream-secret" }];
  config.profile.enabled = true;
  const launchable = Object.keys(agentCatalog).filter(id => agentCatalog[id].mode === "launch");
  config.profile.profiles = launchable.map(agent => ({
    id: "catalog-" + agent, agent, enabled: true, name: "Test " + agent, model: "test/first",
    availableModels: ["test/first", "test/second"], env: { TEST: "1" }, scope: "miwu", surface: "auto"
  }));
  await saveAppConfig(config);
  const saved = await loadAppConfig();
  assert.deepEqual(saved.profile.profiles.map(p => p.agent), launchable);
  const result = await applyProfileConfig(saved);
  for (const p of saved.profile.profiles) {
    const status = result.clients.find(c => c.profileId === p.id);
    assert.equal(status?.ok, true, p.agent + " " + status?.message);
    assert.equal(p.surface, agentCatalog[p.agent].surface);
    assert.equal(p.scope, "miwu");
    assert.equal(p.configFile, undefined);
    assert.equal(p.env.TEST, "1");
    const home = catalogProfileDir(CONFIGDIR, p);
    const token = saved.APIKEYS.find(k => k.id === profileApiKeyId(p))?.key;
    assert.ok(token);
    const files = catalogSettings(CONFIGDIR, saved, p, token).files ?? {};
    if (p.agent === "crush") assert.equal(files["crush/crush.json"].providers.miwu.type, "openai-compat");
    if (p.agent === "cline") {
      const settings = files["data/settings/providers.json"];
      const provider = settings.providers[settings.lastUsedProvider];
      assert.equal(provider.settings.model, p.model);
      assert.ok(Number.isFinite(Date.parse(provider.updatedAt)));
    }
    for (const file of Object.keys(files)) {
      const location = path.join(home, file);
      assert.ok(existsSync(location), location);
      if (process.platform !== "win32") assert.equal(statSync(location).mode & 0o777, 0o600);
      const content = readFileSync(location, "utf8");
      assert.doesNotMatch(content, /upstream-secret/);
      if (file.endsWith(".json")) assert.doesNotThrow(() => JSON.parse(content));
    }
  }
  const second = await applyProfileConfig(saved);
  assert.equal(second.clients.filter(c => c.changed).length, 0);
  saved.profile.enabled = false;
  const disabled = await applyProfileConfig(saved);
  assert.ok(disabled.clients.every(c => c.ok && !c.enabled));
  assert.ok(!saved.APIKEYS.some(k => k.id.startsWith("profile:catalog-")));
});
