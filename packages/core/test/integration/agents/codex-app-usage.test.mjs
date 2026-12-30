import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:https";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { codexAppApiCertificate } from "@miwu/core/agents/codex/app-api-certificate.ts";
import { codexVirtualAccountRoutes, startCodexAppNetResponder } from "@miwu/core/agents/codex/app-net-responder.ts";
import { createCodexAppSessionService } from "@miwu/core/agents/codex/app-session-service.ts";
import { codexCliMiddlewareRuntimeScript } from "@miwu/core/agents/codex/cli-middleware-runtime.ts";

const profile = { id: "one", name: "Test", agent: "codex", surface: "app", enabled: true, scope: "miwu", model: "A/one" };
const key = "a".repeat(43);
const config = {
  Providers: [{ name: "A", models: ["one"] }, { name: "B", models: ["two"] }, { name: "C", models: ["three"] }],
  profile: { enabled: true, profiles: [profile] },
  virtualModelProfiles: []
};
const snapshots = async provider => [{
  provider, status: "ok", source: "http-json", updatedAt: "2026-01-01T00:00:00Z", message: "secret",
  meters: [{ id: "cap", kind: "quota", unit: provider === "C" ? "CNY" : "USD", label: "Plan",
    limit: 100, used: provider === "A" ? 25 : 40, resetAt: "2099-01-01T00:00:00Z" }]
}];

const context = binding => {
  const claims = { miwu_usage: binding, "https://api.openai.com/profile": { email: "Test" },
    "https://api.openai.com/auth": { chatgpt_user_id: "miwu-virtual-user", chatgpt_account_id: "miwu-virtual-account" } };
  return { accountId: "miwu-virtual-account", authorization: "Bearer header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".miwu-virtual" };
};

test("usage sessions isolate identical workspace names, reject arbitrary identities and revoke pending reads", async () => {
  const other = { ...profile, id: "two", model: "B/two" };
  const live = { ...config, profile: { enabled: true, profiles: [profile, other] } };
  const service = createCodexAppSessionService(async () => live, snapshots);
  const second = "b".repeat(43);
  service.register(profile, key);
  service.register(other, second);
  const heading = async token => (await service.account(context(token))).ambient_usage.default.source.heading;
  assert.equal(await heading(key), "额度来源：A");
  assert.equal(await heading(second), "额度来源：B");
  assert.equal(await heading(undefined), "额度来源：未识别供应商");
  assert.equal(await service.appServerRead("Bearer bad", { kind: "read", model: "B/two" }), undefined);
  assert.equal(await service.appServerRead("Bearer " + key, { kind: "select", model: "Unknown/model" }), undefined);
  assert.equal(await heading(key), "额度来源：A");
  const pending = service.appServerRead("Bearer " + key, { kind: "read" });
  service.remove(profile.id);
  assert.equal(await pending, undefined);
  assert.equal(await heading(key), "额度来源：未识别供应商");
  live.profile.enabled = false;
  assert.equal(await service.appServerRead("Bearer " + second, { kind: "read" }), undefined);
  assert.equal(await heading(second), "额度来源：未识别供应商");
  assert.equal(service.register({ ...profile, scope: "global" }, key), undefined);
});

test("a slow sidebar request follows a confirmed model change before returning", async () => {
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const service = createCodexAppSessionService(async () => config, async provider => {
    if (provider === "A") {
      started.resolve();
      await resume.promise;
    }
    return snapshots(provider);
  });
  service.register(profile, key);
  const pending = service.account(context(key));
  await started.promise;
  await service.appServerRead("Bearer " + key, { kind: "select", model: "B/two" });
  resume.resolve();
  assert.equal((await pending).ambient_usage.default.source.heading, "额度来源：B");
});

test("standalone middleware and HTTPS usage share the confirmed model without CDP or forwarding chat content", {
  skip: process.platform === "win32", timeout: 15000
}, async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-usage-"));
  const tls = codexAppApiCertificate(root);
  const service = createCodexAppSessionService(async () => config, snapshots);
  service.register(profile, key);
  const requests = [];
  const logPath = path.join(root, "api.log");
  const api = await startCodexAppNetResponder({
    listenPort: 0, logPath, tls, routes: codexVirtualAccountRoutes(service.account),
    appServerRead(auth, input) { requests.push(input); return service.appServerRead(auth, input); }
  });
  const runtime = path.join(root, "runtime.cjs");
  const local = path.join(root, "fake-codex");
  writeFileSync(runtime, codexCliMiddlewareRuntimeScript());
  writeFileSync(local, [
    "#!/usr/bin/env node",
    "const rl = require('node:readline').createInterface({input: process.stdin});",
    "let held;",
    "rl.on('line', line => {",
    "  const { id, method, params } = JSON.parse(line);",
    "  const reply = { id, result: { local: method, leaked: Object.keys(process.env).filter(k => k.startsWith('MIWU_CODEX_USAGE_')) } };",
    "  if (method === 'thread/start') reply.result = { thread: { id: 'first' }, model: 'A/one' };",
    "  if (id === 'fail') return console.log(JSON.stringify({ id, error: { code: -1 } }));",
    "  if (id === 'hold') { held = reply; return; }",
    "  console.log(JSON.stringify(reply));",
    "  if (id === 'release') console.log(JSON.stringify(held));",
    "});"
  ].join("\n"), { mode: 0o700 });
  const child = spawn(process.execPath, [runtime, "app-server"], {
    cwd: root, env: { PATH: process.env.PATH, HOME: root, CODEX_HOME: root, MIWU_REAL_CODEX_CLI_PATH: local,
      MIWU_PROFILE_SURFACE: "app", MIWU_CODEX_ISOLATED_IDENTITY: "1", MIWU_CODEX_MODEL: profile.model,
      MIWU_CODEX_WORKSPACE_BACKEND_ORIGIN: api.baseUrl, MIWU_CODEX_USAGE_BINDING: key,
      MIWU_CODEX_USAGE_CA: Buffer.from(tls.cert).toString("base64") }
  });
  const exit = once(child, "exit");
  let stderr = "";
  child.stderr.on("data", data => { stderr += data; });
  t.after(() => {
    if (child.exitCode === null) child.kill();
    api.close();
    rmSync(root, { recursive: true, force: true });
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (id, method, params) => child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  const receive = async id => {
    const line = await lines.next();
    assert.ok(!line.done, stderr);
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    return reply;
  };
  async function call(id, method, params) {
    send(id, method, params);
    return (await receive(id)).result;
  }
  const limits = "account/rateLimits/read";
  const { authToken } = await call("auth", "getAuthStatus", { includeToken: true });
  function sidebar() {
    return new Promise((resolve, reject) => {
      get(api.baseUrl + "/backend-api/wham/usage", { family: 4, ca: tls.cert, headers: {
        authorization: "Bearer " + authToken, "chatgpt-account-id": "miwu-virtual-account"
      } }, response => {
        let text = "";
        response.on("data", data => text += data);
        response.on("end", () => resolve(JSON.parse(text)));
      }).on("error", reject);
    });
  }
  async function expectHeading(provider) {
    for (let i = 0; i < 40; i++) {
      const usage = await sidebar();
      if (usage.ambient_usage.default.source.heading === "额度来源：" + provider) return usage;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail("sidebar did not select " + provider);
  }
  await expectHeading("A");
  await call("start", "thread/start", { cwd: "/private/project" });
  assert.equal((await call(0, limits, { threadId: "first", excludeResetCreditDetails: true })).rateLimits.individualLimit.remainingPercent, 75);
  await call("resume", "thread/resume", { threadId: "second", model: "B/two" });
  await expectHeading("B");
  assert.equal((await call("0", limits, { threadId: "first" })).rateLimits.limitId, "A");
  assert.equal((await call(1, limits, {})).rateLimits.limitId, "B");
  await expectHeading("B");
  await call("fail", "turn/start", { threadId: "second", model: "A/one" });
  assert.equal((await call(2, limits, { threadId: "second" })).rateLimits.limitId, "B");
  send("hold", "turn/start", { threadId: "first", model: "B/two", input: [{ type: "text", text: "secret prompt" }] });
  send("release", "turn/start", { threadId: "first", model: "A/one" });
  await receive("release");
  await receive("hold");
  assert.equal((await call(3, limits, { threadId: "first" })).rateLimits.limitId, "A");
  await expectHeading("A");
  await call("update", "thread/settings/update", { threadId: "first", model: "B/two" });
  assert.equal((await call("check", limits, { threadId: "first" })).rateLimits.limitId, "B");
  await expectHeading("B");
  await call(4, "config/batchWrite", { edits: [{ keyPath: "model", value: "C/three" }] });
  const cny = await expectHeading("C");
  assert.match(JSON.stringify(cny), /60/);
  assert.doesNotMatch(JSON.stringify(cny), /secret/);
  for (const params of [{}, { threadId: "unloaded" }, { providerId: "elsewhere" }]) {
    const result = await call(5, limits, params);
    assert.deepEqual(result, { local: limits, leaked: [] });
  }
  service.remove(profile.id);
  send(6, limits, { threadId: "first" });
  child.stdin.end();
  assert.equal((await receive(6)).result.local, limits);
  assert.equal((await exit)[0], 0, stderr);
  assert.doesNotMatch(JSON.stringify(requests), /secret|private|first|second/);
  assert.doesNotMatch(readFileSync(logPath, "utf8"), /__miwu|secret|private|aaaaaaa/);
});
