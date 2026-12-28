import assert from "node:assert/strict";
import test from "node:test";
import type { GatewayPluginConfig } from "@miwu/core/contracts/app";
import { createPluginSettingsDraft, replacePinnedExtension, restorePinnedExtension, resolvePluginInstallPlan } from "@miwu/ui/pages/home/shared/extensions.ts";

test("pinned application updates and recovery preserve only the approved release and remove gateway grants", () => {
  const old: GatewayPluginConfig = {
    id: "notes", version: "1", module: "/local/one.mjs", integrity: "1".repeat(64),
    runtime: "application-v1", permissions: ["trusted-code", "apps", "http-backends"],
    applicationGrant: {keyId: "k", models: ["Local/a"]}
  };
  const candidate = {
    id: old.id, runtime: old.runtime, version: "2", modulePath: "/local/two.mjs", integrity: "2".repeat(64),
    dependencies: [], permissions: [...old.permissions!, "sqlite-store" as const]
  };
  assert.deepEqual(createPluginSettingsDraft(old).allowedModels, ["Local/a"]);
  for (const patch of [{id:"other"}, {runtime:undefined}, {integrity:undefined}, {integrity:old.integrity}]) {
    assert.throws(() => replacePinnedExtension(old, {...candidate, ...patch}));
  }
  const updated = replacePinnedExtension(old, candidate);
  assert.equal(updated.module, candidate.modulePath);
  assert.equal(updated.version, "2");
  assert.equal(updated.applicationGrant, undefined);
  assert.deepEqual(updated.permissions, candidate.permissions);
  const restored = restorePinnedExtension({...updated, applicationGrant: old.applicationGrant});
  assert.equal(restored.integrity, old.integrity);
  assert.equal(restored.module, old.module);
  assert.equal(restored.version, old.version);
  assert.deepEqual(restored.permissions, old.permissions);
  assert.equal(restored.applicationGrant, undefined);
  assert.throws(() => restorePinnedExtension(restored));
});

test("dependency pins apply both to installed and catalog entries", () => {
  const dependency = { id: "cache", integrity: "1".repeat(64) };
  const root = { id: "reports", modulePath: "/reports.cjs", dependencies: [dependency] };
  const stale = { ...dependency, integrity: "2".repeat(64) };
  const catalog = [{ ...stale, name: "Cache", description: "", capabilities: [], modulePath: "/cache.cjs", dependencies: [] }];
  assert.deepEqual(resolvePluginInstallPlan(root, catalog, []).missing, ["cache"]);
  assert.deepEqual(resolvePluginInstallPlan(root, [], [stale]).missing, ["cache"]);
  assert.deepEqual(resolvePluginInstallPlan(root, [], [dependency]).missing, []);
});
