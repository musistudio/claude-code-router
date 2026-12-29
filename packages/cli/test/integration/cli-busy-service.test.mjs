import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const cliRuntime = path.join(process.cwd(), ".test-dist", "cli", "runtime", "cli.js");
const busyMs = 3_000;

// A service whose event loop is blocked when the first call arrives: the kernel accepts the connection, nothing answers.
const busyServiceScript = `
  const http = require("node:http");
  let blocked = false;
  const server = http.createServer(async (request, response) => {
    if (!blocked) {
      blocked = true;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${busyMs});
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const { method, args } = JSON.parse(body);
    const value = method === "getServiceIdentity"
      ? { pid: process.pid, serviceTokenConfigured: true, serviceTokenMatches: args[0] === "service-token" }
      : undefined;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: true, value }));
    if (method === "quitApp") setTimeout(() => process.exit(0), 50);
  });
  server.listen(0, "127.0.0.1", () => process.stdout.write(String(server.address().port)));
`;

// A service that is shutting down: its web port is closed, the process lives a little longer.
const stoppingServiceScript = `
  const server = require("node:http").createServer().listen(0, "127.0.0.1", () => {
    process.stdout.write(String(server.address().port));
    server.close();
    setTimeout(() => process.exit(0), 4_000);
  });
`;

test("start reuses a running service that is slow to answer", async () => {
  await withService(busyServiceScript, {}, async ({ home, service, stateFile }) => {
    const result = await runCli(home, ["start", "--no-open", "--no-gateway"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`already running at .* \\(pid ${service.pid}\\)`));
    assert.equal(readPid(stateFile), service.pid);
  });
});

test("stop reaches a running service that is slow to answer", async () => {
  await withService(busyServiceScript, {}, async ({ home, service, stateFile }) => {
    const result = await runCli(home, ["stop"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /CCR service stopped/);
    assert.equal(service.exitCode, 0);
    assert.equal(existsSync(stateFile), false);
  });
});

test("start waits until a stopping service is gone", async () => {
  await withService(stoppingServiceScript, { stoppingAt: new Date().toISOString() }, async ({ home, service, stateFile }) => {
    const exited = once(service, "exit").then(() => Date.now());
    const result = await runCli(home, ["start", "--no-open", "--no-gateway"]);

    assert.equal(result.status, 0, result.stderr);
    const replacement = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.notEqual(replacement.pid, service.pid);
    assert.ok(Date.parse(replacement.startedAt) >= await exited, "the replacement started before the old service was gone");
  });
});

test("stop waits until a stopping service is gone", async () => {
  await withService(stoppingServiceScript, { stoppingAt: new Date().toISOString() }, async ({ home, service, stateFile }) => {
    const result = await runCli(home, ["stop"]);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(service.exitCode, 0);
    assert.equal(existsSync(stateFile), false);
  });
});

async function withService(script, state, run) {
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-busy-service-"));
  const stateFile = path.join(configDir(home), "service.json");
  const service = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    const [port] = await once(service.stdout, "data");
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({
      pid: service.pid,
      profileManaged: false,
      serviceToken: "service-token",
      startedAt: new Date().toISOString(),
      startGateway: false,
      url: `http://127.0.0.1:${port}/?ccr_web_token=web-token`,
      ...state
    }));
    await run({ home, service, stateFile });
  } finally {
    service.kill("SIGKILL");
    // A failing start leaves a second service behind; never let it outlive the test.
    const replacement = readPid(stateFile);
    if (replacement && replacement !== service.pid) {
      process.kill(replacement, "SIGKILL");
    }
    rmSync(home, { force: true, maxRetries: 5, recursive: true });
  }
}

function configDir(home) {
  return process.platform === "win32"
    ? path.join(home, "app-data", "claude-code-router")
    : path.join(home, ".claude-code-router");
}

function readPid(stateFile) {
  return existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")).pid : undefined;
}

async function runCli(home, args) {
  const child = spawn(process.execPath, [cliRuntime, ...args], {
    env: {
      ...process.env,
      CCR_CLI_COMMAND_NAME: "ccr",
      CCR_INTERNAL_APP_DATA_DIR: path.join(home, "app-data"),
      CCR_INTERNAL_HOME_DIR: home,
      CCR_INTERNAL_USER_DATA_DIR: path.join(home, "user-data"),
      CCR_MODEL_CATALOG_PATH: path.join(home, "models.json"),
      HOME: home
    }
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const [status] = await once(child, "close");
  return { status, stderr, stdout };
}
