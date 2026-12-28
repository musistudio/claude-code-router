import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { installClient, restoreInactiveClients } from "@ccr/core/agents/catalog/managed/index.ts";
import { localRequest } from "@ccr/core/agents/catalog/managed/api.ts";
import { clientPaths } from "@ccr/core/agents/catalog/managed/paths.ts";
import { localAddress, normalizeLocalAddress } from "@ccr/core/agents/catalog/managed/endpoint.ts";
import { enforceSingleEnabledGlobalProfilePerAgent } from "@ccr/core/contracts/app.ts";
import { ProfileConnectionSession } from "@ccr/core/profiles/connection-status.ts";

const c = { root: "http://127.0.0.1:4433", apiKey: "test-key", ids: ["demo/one"], model: "demo/one" };
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "managed-client-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { paths: clientPaths(home, "linux", {}), native: {}, send: async () => assert.fail("unexpected client service") };
}

test("native settings keep unrelated values, rotate the profile key and restore only unchanged files", async t => {
  const runtime = fixture(t);
  const { home, h } = runtime.paths;
  const settings = h(".config/Code/User/settings.json");
  const original = '{\n  // my settings\n  "editor.fontSize": 16,\n}\n';
  mkdirSync(dirname(settings), { recursive: true });
  writeFileSync(settings, original);
  const first = await installClient(home, "zoo-code", c, runtime);
  assert.match(readFileSync(settings, "utf8"), /my settings/);
  assert.match(readFileSync(settings, "utf8"), /"editor.fontSize": 16/);
  await installClient(home, "zoo-code", { ...c, apiKey: "second-key" }, runtime);
  assert.match(readFileSync(first.path, "utf8"), /second-key/);
  assert.doesNotMatch(readFileSync(first.path, "utf8"), /test-key/);
  assert.deepEqual(restoreInactiveClients(home, []), []);
  assert.equal(existsSync(first.path), false);
  assert.equal(readFileSync(settings, "utf8"), original);
  await installClient(home, "zoo-code", c, runtime);
  writeFileSync(settings, '{"editor.fontSize": 18}');
  restoreInactiveClients(home, []);
  assert.equal(readFileSync(settings, "utf8"), '{"editor.fontSize": 18}');
  writeFileSync(settings, '{"broken":');
  await assert.rejects(installClient(home, "zoo-code", c, runtime));
  assert.equal(readFileSync(settings, "utf8"), '{"broken":');
  assert.equal(existsSync(first.path), false);
});

test("a local-only address cannot authorize a different agent, disabled profile, revoked key, external peer or admin path", () => {
  const profile = { agent: "oi", id: "id", enabled: true };
  const key = { id: "profile:id", key: c.apiKey };
  const path = new URL(localAddress(c.root, "oi", c.apiKey)).pathname;
  const check = (peer, profiles, keys, url = "/v1/chat/completions") => {
    const req = { url: path + url, socket: { remoteAddress: peer }, method: "POST", headers: {}, rawHeaders: [] };
    return normalizeLocalAddress(req, { profile: { profiles }, APIKEYS: keys });
  };
  assert.equal(check("127.0.0.1", [profile], [key]), true);
  assert.equal(check("192.0.2.12", [profile], [key]), false);
  assert.equal(check("::1", [{ ...profile, agent: "openbot" }], [key]), false);
  assert.equal(check("::1", [{ ...profile, enabled: false }], [key]), false);
  assert.equal(check("::1", [profile], [{ ...key, key: "rotated" }]), false);
  assert.equal(check("::1", [profile], []), false);
  assert.equal(check("::1", [profile], [key], "/api/ccr/rpc"), false);
  assert.throws(() => localAddress("http://example.org", "oi", c.apiKey));
});

test("client service writes stay on loopback and an unrecognized server never gets the key", async t => {
  for (const base of ["http://example.org", "https://localhost", "http://localhost@example.org", "http://127.0.0.1/?a=b"]) {
    await assert.rejects(localRequest({ base }, "POST", "/api", c), /local client/);
  }
  const runtime = fixture(t);
  const requests = [];
  runtime.send = async (_server, method, path, data) => { requests.push([method, path, data]); return {}; };
  await assert.rejects(installClient(runtime.paths.home, "alma", c, runtime));
  assert.deepEqual(requests, [["GET", "/api/providers", undefined]]);
});

test("one active profile per native client and approval is cleared only after a real request", async t => {
  const runtime = fixture(t);
  let opened = 0;
  runtime.native.open = () => { opened++; };
  const profile = { id: "one", name: "first", agent: "cindy", enabled: true, scope: "ccr" };
  const profiles = enforceSingleEnabledGlobalProfilePerAgent([profile, { ...profile, id: "two" }], 1);
  assert.deepEqual(profiles.map(p => p.enabled), [false, true]);
  const session = new ProfileConnectionSession({ profile: { profiles: [profile] } });
  const install = async retry => {
    const result = await installClient(runtime.paths.home, "cindy", c, runtime, retry);
    session.applied({ ...result, ok: true, enabled: true, profileId: profile.id, client: profile.agent });
  };
  await install(false);
  await install(false);
  assert.equal(opened, 1);
  await install(true);
  assert.equal(opened, 2);
  assert.equal(session.snapshot()[0].writeState, "approval");
  assert.equal(session.snapshot()[0].requestState, "waiting");
  session.receive(profile, "http");
  assert.equal(session.snapshot()[0].writeState, "written");
  assert.equal(session.snapshot()[0].requestState, "received");
});

test("Paseo isolates Claude credentials from Orca and Grok App keeps its current login", async t => {
  const runtime = fixture(t);
  const { home, h } = runtime.paths;
  await installClient(home, "paseo", c, runtime);
  assert.equal(existsSync(h(".claude/settings.json")), false);
  await installClient(home, "orca", { ...c, apiKey: "orca-key" }, runtime);
  assert.match(readFileSync(h(".paseo/config.json"), "utf8"), /test-key/);
  assert.match(readFileSync(h(".claude/settings.json"), "utf8"), /orca-key/);
  const file = h(".local/share/grok-app/agent-home/config.toml");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '[models]\ndefault = "original"\n');
  const result = await installClient(home, "grok-app", c, runtime);
  assert.equal(result.awaitingApproval, true);
  assert.match(readFileSync(file, "utf8"), /default = "original"/);
});

test("an updated VSCodium extension replaces legacy authentication for each editor profile", async t => {
  const runtime = fixture(t);
  const { h, home, app } = runtime.paths;
  const user = app("VSCodium", "User");
  mkdirSync(join(user, "profiles", "work"), { recursive: true });
  const read = dir => JSON.parse(readFileSync(join(dir, "chatLanguageModels.json"), "utf8"));
  await installClient(home, "vscodium", c, runtime);
  assert.equal(read(user)[0].vendor, "customoai");
  const extension = h(".vscode-oss/extensions/github.copilot-chat-0.79.0");
  mkdirSync(extension, { recursive: true });
  writeFileSync(join(extension, "package.json"), JSON.stringify({
    contributes: { languageModelChatProviders: [{ vendor: "customoai" }, { vendor: "customendpoint" }] }
  }));
  await installClient(home, "vscodium", c, runtime);
  for (const dir of [user, join(user, "profiles", "work")]) {
    const groups = read(dir);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].vendor, "customendpoint");
    assert.equal(groups[0].models[0].requestHeaders.Authorization, "Bearer " + c.apiKey);
  }
});
