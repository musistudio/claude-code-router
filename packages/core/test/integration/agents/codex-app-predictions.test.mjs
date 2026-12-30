import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { startCodexAppNetResponder } from "@miwu/core/agents/codex/app-net-responder.ts";
import { addVirtualPredictionGate, createCodexPredictions } from "@miwu/core/agents/codex/app-predictions.ts";
import { codexCliMiddlewareRuntimeScript } from "@miwu/core/agents/codex/cli-middleware-runtime.ts";

const lookup = (threadId, extra) => ({
  threadId, history: null, path: null, model: null, modelProvider: null, cwd: null,
  config: { features: {} }, excludeTurns: true, ...extra
});
const sample = {
  threadId: "a", expectedTurnId: "turn", model: "unavailable/prediction", prompt: "Predict",
  threadSource: "composer_predictions", turnTrigger: "composer_predictions", disableMcp: true
};

test("prediction lookups correlate out-of-order replies without relabeling other threads", () => {
  const bridge = createCodexPredictions("custom");
  const resume = (id, thread, params) => bridge.request({ id, method: "thread/resume", params: lookup(thread, params) });
  const reply = (id, thread, extras) => ({
    id, result: { thread: { id: thread, modelProvider: "custom" }, modelProvider: "custom", ...extras }
  });
  resume(1, "a");
  resume("1", "b");
  assert.equal(bridge.response(reply("1", "b", { modelProvider: "foreign" })), false);
  assert.equal(bridge.response({ id: 1, method: "server/request" }), false);
  const response = reply(1, "a");
  assert.equal(bridge.response(response), true);
  assert.equal(response.result.modelProvider, "openai");
  assert.equal(response.result.thread.modelProvider, "custom");
  assert.equal(bridge.response(reply(1, "a")), false);
  for (const params of [{ ...sample, threadId: "b" }, { ...sample, turnTrigger: "other" }, { ...sample, threadSource: "other" }]) {
    assert.equal(bridge.request({ id: 2, method: "thread/sample", params }), false);
    assert.equal(params.model, sample.model);
  }
  const params = { ...sample };
  assert.equal(bridge.request({ id: 2, method: "thread/sample", params }), true);
  assert.equal("model" in params, false);
  assert.deepEqual({ ...params, model: sample.model }, sample);
  assert.equal(bridge.request({ id: 3, method: "thread/sample", params: { ...sample } }), false);
  for (const extra of [{ excludeTurns: false }, { modelProvider: "custom" }, { model: "foo" }, { cwd: "/tmp" },
    { history: [] }, { path: "/tmp/thread" }, { config: { model_provider: "foreign" } },
    { developerInstructions: "custom" }, { collaborationMode: { settings: { model: "other" } } }]) {
    resume(4, "a", extra);
    assert.equal(bridge.response(reply(4, "a")), false);
  }
  for (const result of [reply(5, "wrong"), reply(5, "a", { collaborationMode: { mode: "plan" } }), { id: 5, error: {} }]) {
    resume(5, "a");
    assert.equal(bridge.response(result), false);
    assert.equal(bridge.response(reply(5, "a")), false);
  }
});

test("a virtual bootstrap respects explicit gate decisions and other features", () => {
  for (const key of ["4290031608", "4117046725"]) {
    const original = { [key]: { value: false }, unrelated: { value: true } };
    const gates = structuredClone(original);
    addVirtualPredictionGate(gates);
    assert.deepEqual(gates, original);
  }
  const gates = { unrelated: { v: false } };
  addVirtualPredictionGate(gates, "init-v2");
  assert.equal(gates["4290031608"].v, true);
  assert.deepEqual(gates.unrelated, { v: false });
});

test("generated middleware pairs the local composer with the existing model provider", {
  skip: process.platform === "win32", timeout: 20000
}, async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "miwu-predictions-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runtime = path.join(root, "middleware.cjs");
  const fakeCli = path.join(root, "codex");
  const logPath = path.join(root, "responder.log");
  writeFileSync(runtime, codexCliMiddlewareRuntimeScript());
  writeFileSync(fakeCli, `#!/usr/bin/env node
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const { id, method, params } = JSON.parse(line);
      const modelProvider = process.env.MIWU_CODEX_MODEL_PROVIDER;
      const result = { args: process.argv.slice(2), params, modelProvider, model: "route/selected",
        thread: { id: "a", modelProvider } };
      console.log(JSON.stringify({ id, result }));
    });
  `, { mode: 0o700 });
  const responder = await startCodexAppNetResponder({
    listenPort: 0, logPath, nativeGatewayRequest: async () => ({ status: 404, data: {} })
  });
  t.after(() => responder.close());
  for (const surface of ["app", "cli"]) {
    const child = spawn(process.execPath, [runtime, "app-server"], {
      cwd: root, env: {
        HOME: root, PATH: process.env.PATH, CODEX_HOME: root, MIWU_PROFILE_SURFACE: surface,
        MIWU_REAL_CODEX_CLI_PATH: fakeCli, MIWU_CODEX_ISOLATED_IDENTITY: "1",
        MIWU_CODEX_PROFILE_CONFIG_FORMAT: "separate_profile_files",
        MIWU_CODEX_MODEL_PROVIDER: "miwu", MIWU_CODEX_PROFILE: "miwu"
      }
    });
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function rpc(method, params) {
      const id = method + ":test";
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
      const message = JSON.parse((await lines.next()).value);
      assert.equal(message.id, id);
      return message.result;
    }
    const started = await rpc("thread/start", { model: "route/selected" });
    assert.equal(started.modelProvider, "miwu");
    assert.deepEqual(started.args, ["-c", 'model_provider="miwu"', "app-server"]);
    const resumed = await rpc("thread/resume", lookup("a"));
    assert.equal(resumed.modelProvider, surface === "app" ? "openai" : "miwu");
    assert.equal(resumed.thread.modelProvider, "miwu");
    const sampled = await rpc("thread/sample", sample);
    const expected = { ...sample };
    if (surface === "app") delete expected.model;
    assert.deepEqual(sampled.params, expected);
    const turn = await rpc("turn/start", { threadId: "a", model: "new/selection", input: [] });
    assert.equal(turn.params.model, "new/selection");
    const auth = await rpc("getAuthStatus", { includeToken: true });
    child.stdin.end();
    if (surface !== "app") continue;
    const headers = { authorization: "Bearer " + auth.authToken, "chatgpt-account-id": "miwu-virtual-account" };
    const api = responder.baseUrl + "/wham";
    const bootstrap = await fetch(api + "/statsig/bootstrap", { method: "POST", headers, body: "private-body" });
    const config = JSON.parse((await bootstrap.json()).statsigPayload);
    assert.equal(config.user.customIDs.account_id, "miwu-virtual-account");
    assert.equal(config.feature_gates["4290031608"].value, true);
    for (const prefix of ["", "/backend-api"]) {
      const response = await fetch(responder.baseUrl + prefix + "/wham/predictions/config", { headers });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control"), /no-store/);
      const body = await response.json();
      assert.equal(body.is_enabled, true);
      assert.equal(body.prediction_model, undefined);
      assert.equal(body.prediction_reasoning_effort, "");
      assert.ok(body.prompt_version && body.prompt.includes("suggestion"));
    }
    for (const options of [{}, { headers: { authorization: "Bearer personal" } }, { method: "POST", headers },
      { headers: { ...headers, "chatgpt-account-id": "other" } }]) {
      assert.equal((await fetch(api + "/predictions/config", options)).status, 404);
    }
    const claims = JSON.parse(Buffer.from(auth.authToken.split(".")[1], "base64url"));
    const payload = Buffer.from(JSON.stringify({ ...claims, miwu_binding: "expired" })).toString("base64url");
    const stale = { authorization: "Bearer e30." + payload + ".miwu-virtual" };
    assert.equal((await fetch(api + "/statsig/bootstrap", { method: "POST", headers: stale })).status, 404);
    const logs = readFileSync(logPath, "utf8");
    assert.ok(!logs.includes("private-body") && !logs.includes(auth.authToken));
  }
});
