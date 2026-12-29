import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import { decide, fingerprint, newSyncKey, portable, remoteId, seal, unseal } from "@miwu/core/cloud/snapshot";

const config = createDefaultAppConfig();
config.Providers.push({ name: "example", api_key: "private-provider-key", models: ["chat"] });
config.APIKEY = "device-only";
const settings = portable(config);
const key = newSyncKey();

test("cloud snapshots are randomized, authenticated and scoped to a user and revision", () => {
  const first = seal(settings, key, "a", 1);
  const second = seal(settings, key, "a", 1);
  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.ciphertext, second.ciphertext);
  assert.doesNotMatch(JSON.stringify(first), /private-provider-key|example|device-only/);
  const loaded = unseal(first, key, "a");
  assert.equal(loaded.Providers[0].api_key, "private-provider-key");
  assert.equal(loaded.APIKEY, undefined);
  assert.equal(loaded.gateway, undefined);
  assert.throws(() => unseal(first, key, "b"));
  assert.throws(() => unseal(first, newSyncKey(), "a"));
  assert.throws(() => unseal({ ...first, revision: 2 }, key, "a"));
  assert.throws(() => unseal({ ...first, tag: first.tag.slice(0, 12) }, key, "a"));
  assert.throws(() => unseal({ ...first, ciphertext: second.ciphertext }, key, "a"));
  assert.throws(() => seal(settings, "account-password", "a", 1));
});

test("Cloud model credentials stay on this device, including on legacy imports", () => {
  const privateKey = "rk_11.credential";
  const provider = { name: "miwu-cloud", models: ["mini"], api_key: privateKey };
  const local = { ...config, Providers: [...config.Providers, provider] };
  const safe = portable(local);
  assert.equal(portable({ ...config, Providers: [{ ...provider, name: "legacy-cloud" }] }).Providers[0].api_key, undefined);
  assert.equal(safe.Providers.at(-1).api_key, undefined);
  assert.equal(provider.api_key, privateKey);
  const old = { ...safe, Providers: local.Providers };
  assert.equal(unseal(seal(old, key, "a", 1), key, "a").Providers.at(-1).api_key, undefined);
  const backup = seal(old, key, "local-backup/a", 1);
  assert.equal(unseal(backup, key, "local-backup/a").Providers.at(-1).api_key, privateKey);
  assert.throws(() => unseal(backup, key, "a"));
});

test("sync refuses rollback, forks and concurrent edits", () => {
  const first = seal(settings, key, "a", 1);
  const current = seal(settings, key, "a", 2);
  const next = seal(settings, key, "a", 3);
  const cursor = { local: fingerprint(settings), remote: remoteId(current), revision: 2 };
  const edited = { ...settings, preferredProvider: "changed" };
  assert.equal(decide("sync", settings, null), "push");
  assert.equal(decide("sync", settings, current, cursor), "same");
  assert.equal(decide("sync", edited, current, cursor), "push");
  assert.equal(decide("sync", settings, next, cursor), "pull");
  assert.throws(() => decide("sync", edited, next, cursor), /conflict/);
  assert.throws(() => decide("push", edited, next, cursor), /conflict/);
  assert.throws(() => decide("pull", edited, next, cursor), /conflict/);
  assert.equal(decide("pull", edited, next, cursor, true), "pull");
  assert.equal(decide("push", edited, next, cursor, true), "push");
  for (const revision of [null, first, seal(settings, key, "a", 2)]) {
    assert.throws(() => decide("pull", settings, revision, cursor, true), /inconsistent/);
  }
});
