import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";

const runtime = ".test-dist/cli/runtime/cli.js";

function fixture() {
  const home = mkdtempSync(path.join(process.env.MIWU_INTERNAL_HOME_DIR, "automation-"));
  const env = { ...process.env, HOME: home, MIWU_INTERNAL_HOME_DIR: home, MIWU_INTERNAL_APP_DATA_DIR: path.join(home, "app"),
    MIWU_INTERNAL_USER_DATA_DIR: path.join(home, "user"), NODE_NO_WARNINGS: "1" };
  function run(args, input = "") {
    return spawnSync(process.execPath, [runtime, ...args], { input, env, encoding: "utf8", timeout: 15000 });
  }
  function ok(args, input) {
    const result = run(args, input);
    assert.equal(result.status, 0, result.error?.message ?? result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  }
  function fail(args, code, input) {
    const result = run([...args, "--json"], input);
    assert.equal(result.status, 1, result.error?.message ?? result.stdout);
    assert.equal(result.stdout, "");
    const error = JSON.parse(result.stderr);
    assert.equal(error.code, code, error.error);
    assert.equal(typeof error.error, "string");
    return error;
  }
  return { home, env, run, ok, fail };
}

test("automation discovery, structured errors and bounded waits work offline", () => {
  const { ok, fail, home, run } = fixture();
  assert.ok(ok(["describe"]).commands.includes("plugin test"));
  assert.ok(ok(["describe", "plugin", "debug"]).options["--mode"].enum.includes("connector"));
  assert.equal(ok(["describe", "rpc", "getGatewayStatus"]).requires, "runtime");
  assert.ok(ok(["describe", "plugin", "test"]).schema.$defs.PluginTestStep);
  assert.equal(ok(["plugin", "sdk", "registerGatewayRoute"]).permission, "gateway-routes");
  assert.match(ok(["plugin", "sdk", "ApplicationHandler"]).signature, /ApplicationContext/);
  const types = run(["plugin", "sdk", "--types"]).stdout;
  assert.match(types, /export type GatewayPluginContext/);
  assert.doesNotMatch(types, /@miwu\//);
  assert.equal(existsSync(path.join(home, ".miwu/config.sqlite")), false);
  assert.equal(ok(["--json", "doctor"]).owner, "offline");
  assert.equal(ok(["wait", "gateway", "--state", "offline"]).ok, true);
  assert.equal(fail(["wait", "gateway", "--timeout", "150"], "TIMEOUT").details.state, "offline");
  fail(["request", "--key-id", "test", "--prompt", "test"], "CONFIRMATION_REQUIRED");
  fail(["request", "--key-id", "test", "--prompt", "test", "--model", "demo", "--confirm"], "RUNTIME_UNAVAILABLE");
  fail(["plugin", "test", "./missing"], "CONFIRMATION_REQUIRED");
  fail(["plugin", "debug", "./missing", "--confirm"], "RESOURCE_NOT_FOUND");
});

test("batch validates against staged settings, refuses unsafe and stale plans and undoes a single commit", () => {
  const { ok, fail } = fixture();
  const steps = [
    ["provider", "add", "--name", "lab", "--url", "https://example.org/v1", "--model", "one", "--key", "private-value"],
    ["model", "add", "lab", "two"],
    ["rule", "add", "alias", "--data", { pattern: "test", target: "lab/two" }]
  ];
  const input = JSON.stringify({ steps });
  const preview = ok(["batch", "-", "--dry-run"], input);
  assert.equal(preview.committed, false);
  assert.doesNotMatch(JSON.stringify(preview), /private-value/);
  assert.deepEqual(ok(["provider", "list"]), []);
  assert.equal(fail(["batch", "-"], "INVALID_PLAN", JSON.stringify({ steps: [...steps, steps[1]] })).details.index, 3);
  for (const bad of [["rpc", "call", "stopGateway"], ["plugin", "install", "./demo"], ["config", "patch", "@file"], ["provider", "add", "--stdin"]]) {
    fail(["batch", "-"], "INVALID_PLAN", JSON.stringify({ steps: [bad] }));
  }
  const commit = ["batch", "-", "--plan", preview.planId, "--confirm"];
  fail(commit, "REVISION_CONFLICT", input.replace("two", "three"));
  assert.deepEqual(ok(["provider", "list"]), []);
  const applied = ok(commit, input);
  assert.ok(applied.committed);
  assert.deepEqual(ok(["model", "list"]), ["lab/one", "lab/two"]);
  fail(commit, "REVISION_CONFLICT", input);
  assert.equal(ok(applied.rollback).restored, true);
  assert.deepEqual(ok(["provider", "list"]), []);
  assert.deepEqual(ok(["rule", "list"]), []);
});

test("batch commits and rolls back through the running private service", () => {
  const { ok, run } = fixture();
  const start = run(["start", "--no-gateway", "--no-open"]);
  assert.equal(start.status, 0, start.stderr);
  try {
    assert.equal(ok(["doctor"]).owner, "service");
    assert.equal(ok(["wait", "gateway", "--state", "stopped"]).owner, "service");
    const plan = JSON.stringify({ steps: [["provider", "import", { name: "local", baseUrl: "https://example.org/v1", models: ["x"] }]] });
    const preview = ok(["batch", plan]);
    const result = ok(["batch", plan, "--plan", preview.planId, "--confirm"]);
    assert.equal(result.owner, "service");
    assert.equal(ok(["provider", "get", "local"]).name, "local");
    ok(result.rollback);
    assert.deepEqual(ok(["provider", "list"]), []);
  } finally {
    assert.equal(run(["stop"]).status, 0);
  }
});

test("plugin scenarios preserve state within a case and isolate cases, including negative HTTP assertions", () => {
  const { ok, run, fail, home } = fixture();
  const example = "./examples/plugins/route-meter";
  const report = ok(["plugin", "test", example, "--confirm"]);
  assert.equal(report.passed, 3);
  assert.equal(report.results[0].steps, 3);
  const dir = path.join(home, "demo");
  ok(["plugin", "init", dir]);
  assert.equal(ok(["plugin", "test", dir, "--confirm"]).passed, 1);
  const args = ["plugin", "test", dir, "--file", "-", "--confirm"];
  const step = { request: { path: "/plugins/demo/health" }, expect: { status: 200 } };
  const tests = [{ name: "broken", ...step, expect: { body: { message: "private-value" } } }, { name: "good", ...step }];
  const failed = run(args, JSON.stringify({ tests }));
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.stdout, /private-value/);
  const summary = JSON.parse(failed.stdout);
  assert.equal(summary.passed, 1);
  assert.match(summary.results[0].failures[0], /body.message/);
  assert.equal(ok([...args, "--name", "good"], JSON.stringify({ tests })).total, 1);
  fail(args, "VALIDATION_FAILED", JSON.stringify({ tests: [tests[0], tests[0]] }));
  fail(args, "VALIDATION_FAILED", JSON.stringify({ tests: [{ ...tests[0], expect: {} }] }));
  fail(args, "VALIDATION_FAILED", JSON.stringify({ tests: [{ ...tests[0], expect: { stats: 200 } }] }));
});

test("transform metadata, header assertions and debug trace redaction", () => {
  const { ok, home } = fixture();
  const dir = path.join(home, "headers");
  ok(["plugin", "init", dir, "--template", "transform"]);
  writeFileSync(path.join(dir, "index.cjs"), `module.exports = ctx => ctx.registerGatewayRequestTransform({
    transform({ sessionId, tokenCount, routedModel }) {
      return { headers: { authorization: null, "x-sample": sessionId }, body: { tokenCount, routedModel } };
    }
  });`);
  const headers = { authorization: "private-value" };
  const debug = ok(["plugin", "debug", dir, "--mode", "transform", "--headers", JSON.stringify(headers), "--session-id", "s", "--confirm"]);
  assert.doesNotMatch(JSON.stringify(debug), /private-value/);
  const request = { mode: "transform", headers, sessionId: "s", tokenCount: 42, routedModel: "demo" };
  const expect = { transform: { headers: { "x-sample": "s" }, body: { tokenCount: 42, routedModel: "demo" } } };
  assert.equal(ok(["plugin", "test", dir, "--file", "-", "--confirm"], JSON.stringify({ tests: [{ name: "metadata", request, expect }] })).passed, 1);
});

test("connector fixtures run without desktop, secrets or provider network access", () => {
  const { ok, home } = fixture();
  const dir = path.join(home, "meter");
  ok(["plugin", "init", dir, "--template", "browser"]);
  writeFileSync(path.join(dir, "index.cjs"), `module.exports = ctx => {
    ctx.registerProviderAccountConnector({ id: "credit", async resolve({ fetchProviderAccountJson }) {
      const data = await fetchProviderAccountJson({ endpoint: "/balance" });
      return [{ id: "demo", remaining: data.value }];
    } });
  };`);
  const request = { mode: "connector", connector: "credit", fixture: { value: 71 } };
  const tests = [{ name: "balance", request, expect: { meters: [{ remaining: 71 }] } }];
  assert.equal(ok(["plugin", "test", dir, "--file", "-", "--confirm"], JSON.stringify({ tests })).passed, 1);
  const debug = ok(["plugin", "debug", dir, "--mode", "connector", "--fixture", "-", "--connector", "credit", "--confirm"], '{"value":18}');
  assert.equal(debug.meters[0].remaining, 18);
});

test("plugin test watch recovers on suite edits and emits one report per run", { timeout: 20000 }, async t => {
  const { home, env, ok } = fixture();
  const dir = path.join(home, "transform");
  ok(["plugin", "init", dir, "--template", "transform"]);
  const suite = path.join(dir, "plugin.test.json");
  const text = readFileSync(suite, "utf8");
  const child = spawn(process.execPath, [runtime, "plugin", "test", dir, "--watch", "--confirm", "--json"], { env });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  assert.equal((await next()).ok, true);
  writeFileSync(suite, text.replace('"source": "transform"', '"source": "wrong"'));
  assert.equal((await next()).ok, false);
  writeFileSync(suite, text);
  assert.equal((await next()).ok, true);
  const closed = once(child, "close");
  child.kill("SIGINT");
  assert.deepEqual(await closed, [0, null]);
});

test("logs tail resumes by committed ID despite out-of-order timestamps and hides request bodies", () => {
  const { ok, fail, run } = fixture();
  const info = ok(["rpc", "call", "getAppInfo"]);
  assert.deepEqual(ok(["logs", "list"]).items, []);
  const db = new DatabaseSync(info.requestLogsDbFile);
  try {
    const insert = db.prepare("INSERT INTO request_logs(created_at,request_id,method,path,provider,request_body_text) VALUES (?,?,'POST','/v1/messages','lab','private-value')");
    insert.run(new Date().toISOString(), "a");
    insert.run(new Date(Date.now() - 2000).toISOString(), "b");
  } finally { db.close(); }
  const tail = run(["logs", "tail", "--after", "0", "--limit", "2", "--provider", "lab", "--timeout", "3000"]);
  assert.equal(tail.status, 0, tail.stderr);
  assert.doesNotMatch(tail.stdout, /private-value/);
  const rows = tail.stdout.trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(rows.map(r => r.requestId), ["a", "b"]);
  assert.equal(ok(["logs", "tail", "--after", String(rows[0].id)]).requestId, "b");
  assert.equal(fail(["logs", "tail", "--timeout", "200"], "TIMEOUT").details.cursor, rows[1].id);
});

test("one confirmed loopback request correlates only its own log", async t => {
  const { env, home, ok } = fixture();
  const dir = ok(["rpc", "call", "getAppInfo"]).configDir;
  mkdirSync(dir, { recursive: true });
  let calls = 0, marker;
  const gateway = createServer(async (req, res) => {
    calls++;
    marker = req.headers["x-miwu-cli-probe"];
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    res.end(JSON.stringify({ model: body.model, authenticated: req.headers.authorization === "Bearer private-value" }));
  });
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  t.after(() => gateway.close());
  const port = gateway.address().port;
  const socketPath = process.platform === "win32" ? "\\\\.\\pipe\\miwu-test-" + process.pid : path.join("/tmp", path.basename(home) + ".sock");
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { method } = JSON.parse(Buffer.concat(chunks));
    const value = method === "getGatewayStatus" ? { endpoint: "http://127.0.0.1:" + port, state: "running" } :
      method === "getConfig" ? { gateway: { port }, APIKEYS: [{ id: "demo", key: "private-value" }] } :
      method === "getRequestLogDetail" ? { requestId: "matched", routeTrace: {
        selection: { ruleId: "demo-route" }, hops: [{ seq: 1, name: "rewrite", changes: [{ after: "private-value" }] }]
      } } : { latestId: marker ? 2 : 0, items: marker ? [{ id: 1 }, { id: 2, requestId: "matched", requestHeaders: { "x-miwu-cli-probe": marker } }] : [] };
    res.end(JSON.stringify({ ok: true, value }));
  });
  server.listen(socketPath);
  await once(server, "listening");
  t.after(() => server.close());
  writeFileSync(path.join(dir, "service-cli.json"), JSON.stringify({ pid: process.pid, socketPath, token: "demo" }));
  const { stdout } = await promisify(execFile)(process.execPath, [runtime, "request", "--key-id", "demo", "--model", "lab/a", "--prompt", "hello", "--trace", "--confirm"], { env });
  assert.equal(calls, 1);
  assert.ok(marker);
  assert.doesNotMatch(stdout, /private-value/);
  const result = JSON.parse(stdout);
  assert.equal(result.body.authenticated, true);
  assert.equal(result.trace.id, 2);
  assert.equal(result.trace.selection.ruleId, "demo-route");
  assert.deepEqual(result.trace.hops, [{ seq: 1, name: "rewrite" }]);
});
