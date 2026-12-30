import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import test from "node:test";
import { getPluginCatalog, preparePluginModules } from "@miwu/core/plugins/marketplace";
import { applyPluginPlan, pluginModules, resolvePluginInstallPlan, restorePinnedExtension } from "@miwu/core/plugins/install";
import { availableUpdates, localRelease, pluginMetadata, pluginUpdate, recommendedRelease, releasesFor } from "@miwu/core/plugins/versions";
import { shouldRestartGatewayForRuntimeConfigChange } from "@miwu/core/gateway/runtime-change";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";

const sha = source => createHash("sha256").update(source).digest("hex");
const release = (version, fields = {}) => ({
  id: "notes", version, modulePath: "/notes-" + version + ".cjs", integrity: sha(version),
  dependencies: [], permissions: ["trusted-code"], ...fields
});
const current = { id: "notes", version: "1.9.0", integrity: sha("1.9.0"), module: "/old.cjs", enabled: false };

test("release selection orders SemVer, respects host, runtime, pins and preview opt-in", () => {
  const releases = [release("1.9.0"), release("2.0.0-beta.1"), release("1.10.0"),
    release("2.0.0-beta.10"), release("3.0.0", { compatible: false }), release("nightly"), release("5.0.0", {runtime:"application-v1"})];
  assert.equal(pluginUpdate(current, releases).version, "1.10.0");
  assert.equal(pluginUpdate({ ...current, version: "2.0.0-beta.2" }, releases).version, "2.0.0-beta.10");
  assert.equal(recommendedRelease([release("1.0.0-beta.1")]), undefined);
  assert.equal(recommendedRelease([release("legacy")]).version, "legacy");
  assert.deepEqual(availableUpdates([{ ...current, versionPinned: true }], releases), []);
  for (const patch of [{ version: "2.5.0" }, { version: undefined }, { version: "old" }, { integrity: undefined }, { module: undefined }]) {
    assert.equal(pluginUpdate({ ...current, ...patch }, releases), undefined);
  }
  assert.equal(pluginUpdate(current, [release("1.9.0+new", { integrity: sha("other") })]), undefined);
  assert.throws(() => applyPluginPlan([current], [release("1.9.0+new")]));
  assert.throws(() => localRelease({ engines: {miwu: ">=99.0.0"} }), /requires miwu/);
  assert.throws(() => localRelease({ engines: {miwu: "invalid"} }), /Invalid/);
  assert.deepEqual(localRelease(undefined, {version: "1.0.0", engines: {node: "22"}}), {version:"1.0.0"});
  const config = createDefaultAppConfig();
  assert.equal(shouldRestartGatewayForRuntimeConfigChange({ ...config, plugins: [current] },
    { ...config, plugins: [{ ...current, versionPinned: true }] }), false);
});

test("updates preserve settings, revoke grants, honor exact dependency pins and validate reverse dependencies", () => {
  const older = release("1.0.0", { id: "db" });
  const newer = release("2.0.0", { id: "db" });
  const next = release("1.10.0", { dependencies: [{ id: "db", integrity: older.integrity }] });
  const catalog = [newer, older, next];
  const plan = resolvePluginInstallPlan(next, catalog, []);
  assert.deepEqual(plan.missing, []);
  assert.deepEqual(plan.items, [older, next]);
  const installed = { ...current, config: { text: "keep" }, engines: { miwu: "^4" },
    applicationGrant: {keyId:"secret", models:[]}, browserGrant: { origins:["https://example.org"] } };
  const plugins = applyPluginPlan([installed], plan.items);
  assert.equal(plugins[0].enabled, false);
  assert.deepEqual(plugins[0].config, installed.config);
  assert.equal(plugins[0].browserGrant, undefined);
  assert.equal(plugins[0].applicationGrant, undefined);
  assert.throws(() => applyPluginPlan(plugins, [newer]), /requires db/);
  const restored = restorePinnedExtension(plugins[0]);
  assert.deepEqual(restored.engines, installed.engines);
  assert.equal(restored.requirements, undefined);
  assert.equal(restored.previousRelease, undefined);
  assert.deepEqual(resolvePluginInstallPlan([newer, next], catalog, []).missing, ["db"]);
  assert.deepEqual(resolvePluginInstallPlan([older, next], catalog, []).missing, []);
  assert.deepEqual(resolvePluginInstallPlan(next, catalog, [plugins[1]]).missing, []);
  assert.deepEqual(resolvePluginInstallPlan(release("2.1.0", { dependencies: [{id:"db"}] }), catalog, [plugins[1]]).items.map(p => p.id), ["notes"]);
});

test("metadata checks coalesce, fetch no code, retain multiple versions and verify only selected modules", async t => {
  const url = "https://example.invalid/market-" + process.pid + ".json";
  const before = process.env.MIWU_PLUGIN_MARKETPLACE_URL;
  process.env.MIWU_PLUGIN_MARKETPLACE_URL = url;
  t.after(() => {
    if (before === undefined) delete process.env.MIWU_PLUGIN_MARKETPLACE_URL;
    else process.env.MIWU_PLUGIN_MARKETPLACE_URL = before;
  });
  const logs = [];
  const item = (version, overrides = {}) => ({ id: "notes", version, module: version + ".cjs", integrity: sha(version), ...overrides });
  let source = { plugins: [item("1.0.0"), item("2.0.0", { changelog:"New", engines: {miwu:"^4"} }),
    item("3.0.0", { engines:{miwu:">=99"} }), item("4.0.0", {engines:{miwu:"bad"}}),
    item("5.0.0"), item("5.0.0", { integrity: sha("different") }), item("6.0.0")] , revokedSha256:[sha("6.0.0")] };
  t.mock.method(globalThis, "fetch", async input => {
    logs.push(input);
    if (!source) throw Error("offline");
    return new Response(input === url ? JSON.stringify(source) : input.endsWith("2.0.0.cjs") ? "2.0.0" : "wrong");
  });
  const [catalog, copy] = await Promise.all([getPluginCatalog(), getPluginCatalog(true)]);
  assert.deepEqual(logs, [url]);
  assert.equal(catalog.offline, false);
  assert.deepEqual(releasesFor(catalog.entries, "notes").map(p => p.version), ["3.0.0", "2.0.0", "1.0.0"]);
  const target = recommendedRelease(catalog.entries);
  assert.equal(target.changelog, "New");
  assert.equal(existsSync(target.modulePath), false);
  copy.entries.length = 0;
  assert.equal((await getPluginCatalog()).entries.length, 3);
  const request = pluginModules([target]);
  await preparePluginModules(request);
  assert.equal(existsSync(target.modulePath), true);
  await preparePluginModules(request);
  assert.equal(logs.length, 2);
  await assert.rejects(preparePluginModules(pluginModules([catalog.entries[2]])), /hash mismatch/);
  assert.equal(existsSync(catalog.entries[2].modulePath), false);
  await assert.rejects(preparePluginModules(pluginModules([{ ...target, modulePath: "/tmp/wrong.cjs" }])), /Invalid/);
  source = null;
  assert.equal((await getPluginCatalog(true)).offline, true);
  await preparePluginModules(request);
  writeFileSync(target.modulePath, "modified");
  await assert.rejects(preparePluginModules(request), /hash mismatch/);
  source = { plugins: [item("2.0.0")], revokedSha256: [target.integrity] };
  assert.equal((await getPluginCatalog(true)).entries.length, 0);
  await assert.rejects(preparePluginModules(request), /withdrawn/);
});

test("static marketplace apps can switch and roll back without claiming same-ID local apps or switching to code", () => {
  const first = release("1.0.0", { modulePath: "", integrity: undefined, marketplaceApp: true, permissions: ["apps"],
    apps: [{name: "Help", url: "https://example.org/one"}] });
  const second = { ...first, version: "2.0.0", apps: [{name: "Help", url: "https://example.org/two"}] };
  const [installed] = applyPluginPlan([], [first]);
  assert.equal(pluginUpdate(installed, [second]), second);
  assert.equal(pluginUpdate({ ...installed, marketplaceApp: undefined }, [second]), undefined);
  assert.throws(() => applyPluginPlan([installed], [release("2.0.0")]));
  const [updated] = applyPluginPlan([installed], [second]);
  assert.deepEqual(updated.apps, second.apps);
  assert.deepEqual(restorePinnedExtension(updated).apps, first.apps);
});

test("declarative marketplace pages install and roll back without fetching a module", async t => {
  const prior = process.env.MIWU_PLUGIN_MARKETPLACE_URL;
  const url = "https://example.invalid/pages-" + process.pid + ".json";
  process.env.MIWU_PLUGIN_MARKETPLACE_URL = url;
  t.after(() => {
    if (prior === undefined) delete process.env.MIWU_PLUGIN_MARKETPLACE_URL;
    else process.env.MIWU_PLUGIN_MARKETPLACE_URL = prior;
  });
  const entry = version => ({ id: "counts", version, permissions: ["pages"],
    pages: [{id:"main", name:"Counts", description:version}] });
  t.mock.method(globalThis, "fetch", async input => {
    assert.equal(input, url);
    return Response.json({ plugins: [entry("1.0.0"),entry("2.0.0"),{...entry("3.0.0"),pages:[{id:"../other",name:"Bad"}]}] });
  });
  const { entries } = await getPluginCatalog(true);
  assert.deepEqual(entries.map(p => p.version), ["2.0.0", "1.0.0"]);
  assert.deepEqual(pluginModules(entries), { modules: [] });
  const [current] = applyPluginPlan([], [entries[1]]);
  assert.equal(pluginUpdate(current, entries), entries[0]);
  const [updated] = applyPluginPlan([current], [entries[0]]);
  assert.equal(updated.pages[0].description, "2.0.0");
  assert.deepEqual(restorePinnedExtension(updated).pages, current.pages);
  assert.throws(() => applyPluginPlan([], [{...entries[0],permissions:[]}]), /pages permission/);
});

test("plugin metadata normalizes author, repository and homepage across local and marketplace releases", () => {
  assert.deepEqual(pluginMetadata({
    author: "Alice <alice@example.com> (https://alice.dev)",
    github: "musistudio/miwu",
    website: "https://usemiwu.dev/extensions"
  }), {
    author: "Alice",
    homepage: "https://usemiwu.dev/extensions",
    repository: "https://github.com/musistudio/miwu"
  });
  assert.deepEqual(pluginMetadata(undefined, {
    author: { name: "Bob" },
    repository: { type: "git", url: "git+ssh://git@github.com/musistudio/miwu.git" },
    homepage: "javascript:alert(1)"
  }), {
    author: "Bob",
    repository: "https://github.com/musistudio/miwu"
  });
  const first = release("1.0.0", { author: "Alice", repository: "https://github.com/acme/notes", homepage: "https://notes.example.com" });
  const second = release("2.0.0", { author: "Bob", repository: "https://github.com/acme/notes-v2", homepage: "https://v2.notes.example.com" });
  const [installed] = applyPluginPlan([], [first]);
  assert.equal(installed.author, "Alice");
  assert.equal(installed.repository, "https://github.com/acme/notes");
  assert.equal(installed.homepage, "https://notes.example.com");
  const [updated] = applyPluginPlan([installed], [second]);
  assert.equal(updated.author, "Bob");
  assert.equal(updated.repository, "https://github.com/acme/notes-v2");
  const restored = restorePinnedExtension(updated);
  assert.equal(restored.author, "Alice");
  assert.equal(restored.homepage, "https://notes.example.com");
});
