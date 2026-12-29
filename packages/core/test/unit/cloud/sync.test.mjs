import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import { localBackup, newSyncKey, portable, restoreBackup, seal, unseal, withLocalRules } from "@miwu/core/cloud/snapshot";

function script(id, file) {
  return { id, name: id, type: "script", enabled: true,
    script: { language: "javascript", apiVersion: 1, timeoutMs: 1000, file } };
}

test("Cloud excludes device-bound scripts in both directions and preserves local order and legacy backups", () => {
  const key = newSyncKey();
  const config = createDefaultAppConfig();
  const first = { id: "first", type: "model-prefix", pattern: "one", target: "A/one" };
  const local = script("script", "/local/route.js");
  const last = { id: "inline", type: "script", script: { source: "return false;" } };
  config.Router.rules = [first, local, last];
  const settings = portable(config);
  assert.deepEqual(settings.Router.rules, [first, last]);
  assert.doesNotMatch(JSON.stringify(settings), /local\/route/);
  const condition = { id: "legacyCondition", type: "condition", path: "request.model" };
  const legacy = { ...settings, Router: { ...settings.Router, rules: [first, script("script", "/other/route.js"),
    { id: "legacy", type: "script", filePath: "/other/legacy.js" }, last, condition] } };
  const remote = unseal(seal(legacy, key, "user", 1), key, "user");
  assert.deepEqual(remote.Router.rules, [first, last, condition]);
  assert.deepEqual(withLocalRules(config.Router, remote.Router).rules, [first, local, last, condition]);
  const oldBackup = unseal(seal(legacy, key, "local-backup/user", 1), key, "local-backup/user");
  assert.deepEqual(restoreBackup(config, oldBackup).Router, legacy.Router);
});

test("Cloud restore leaves subsequent profile edits in place and limits backup data to affected selections", () => {
  const config = createDefaultAppConfig();
  config.Providers = [{ name: "A", models: ["one", "two", "three"] }];
  const profile = { agent: "codex", id: "p", name: "local", model: "A/one", enabled: true,
    availableModels: ["A/one", "A/two"], env: { LOCAL: "profile-only" } };
  config.profile.profiles = [profile, { ...profile, id: "other", availableModels: ["A/one"] }];
  const next = { ...config, Providers: [{ name: "A", models: ["one", "three"] }] };
  const backup = localBackup(config, next);
  assert.deepEqual(backup.profileSelections.map(p => p.id), ["p"]);
  assert.doesNotMatch(JSON.stringify(backup), /profile-only/);
  const edited = { ...profile, availableModels: ["A/one", "A/three"] };
  next.profile = { ...next.profile, profiles: [edited] };
  assert.deepEqual(restoreBackup(next, backup).profile.profiles, [edited]);
});

test("Cloud rollback restores the last successful pre-pull allowlist even after a failed import", async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-sync-test-"));
  const previous = { ...process.env };
  const paths = { MIWU_INTERNAL_HOME_DIR: root, MIWU_INTERNAL_APP_DATA_DIR: join(root, "data"),
    MIWU_INTERNAL_USER_DATA_DIR: join(root, "user"), MIWU_CLOUD_URL: "https://example.test" };
  Object.assign(process.env, paths);
  t.after(() => {
    for (const name of Object.keys(paths)) {
      if (previous[name] == null) delete process.env[name];
      else process.env[name] = previous[name];
    }
    rmSync(root, { recursive: true, force: true });
  });
  const { CloudClient } = await import("@miwu/core/cloud/client");
  const { loadAppConfig, saveAppConfig } = await import("@miwu/core/config/config");
  const uid = "test-user";
  const key = newSyncKey();
  const remote = createDefaultAppConfig();
  const provider = { name: "A", models: ["one"], baseUrl: "https://example.test/v1", type: "openai_chat_completions" };
  remote.Providers = [provider];
  remote.preferredProvider = "A";
  let envelope = seal(portable(remote), key, uid, 1);
  t.mock.method(globalThis, "fetch", async url => {
    switch (new URL(url).pathname) {
      case "/api/session/desktop":
        return Response.json({ principal: { id: uid, email: "user@example.test" } },
          { headers: { "set-cookie": "restai_portal_session=" + "a".repeat(64) } });
      case "/api/session/device": return Response.json({ id: "device" });
      case "/api/miwu-sync/snapshot": return Response.json({ uid, envelope });
      default: throw new Error("Unexpected route");
    }
  });
  const client = new CloudClient(root);
  await client.exchangeDesktopCode("github", "code", "proof");
  const config = await loadAppConfig();
  config.Providers = [{ ...provider, models: ["one", "two", "three"] }];
  config.preferredProvider = "A";
  config.Router.rules = [script("script", "/local/route.js")];
  config.profile.profiles = [{ agent: "codex", scope: "miwu", id: "p", name: "Original", enabled: true,
    model: "A/one", availableModels: ["A/one", "A/two"] },
    { agent: "codex", scope: "miwu", id: "disabled", name: "Disabled", enabled: false,
      model: "A/two", availableModels: ["A/two", "A/one", "A/three"] }];
  const original = await saveAppConfig(config);
  await client.sync(original, saveAppConfig, "pull", key);
  const downloaded = await loadAppConfig();
  assert.deepEqual(downloaded.profile.profiles[0].availableModels, ["A/one"]);
  assert.deepEqual(downloaded.profile.profiles[1].availableModels, ["A/two", "A/one"]);
  assert.equal(downloaded.Router.rules[0].script.file, "/local/route.js");

  envelope = seal(portable(remote), key, uid, 2);
  downloaded.profile.profiles[0].name = "Renamed locally";
  const edited = await saveAppConfig(downloaded);
  await assert.rejects(client.sync(downloaded, saveAppConfig, "pull", key), { statusCode: 409 });
  assert.equal(readdirSync(root, { recursive: true }).filter(name => name.includes(".backup")).length, 1);
  const result = await new CloudClient(root).sync(edited, saveAppConfig, "restore", key);
  assert.deepEqual(result, { outcome: "restore", revision: 1 });
  const restored = await loadAppConfig();
  assert.deepEqual(restored.Providers[0].models, ["one", "two", "three"]);
  assert.equal(restored.profile.profiles[0].name, "Renamed locally");
  assert.deepEqual(restored.profile.profiles[0].availableModels, ["A/one", "A/two"]);
  assert.deepEqual(restored.profile.profiles[1].availableModels, ["A/two", "A/one", "A/three"]);
  assert.equal(restored.Router.rules[0].script.file, "/local/route.js");
});
