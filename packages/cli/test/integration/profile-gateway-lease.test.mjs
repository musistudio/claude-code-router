import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const cliRuntime = path.join(process.cwd(), ".test-dist", "cli", "runtime", "cli.js");
// Comfortably longer than the 2s idle grace period plus the 500ms lease poll of the service.
const pastIdleGraceMs = 6_000;
const deadlineMs = 30_000;

for (const agent of ["claude-code", "codex", "opencode", "kilo"]) {
  test(`${agent} session keeps the reused profile-managed gateway alive until it exits`, { skip: process.platform === "win32", timeout: 120_000 }, async (t) => {
    const fixture = await createFixture(t, agent);

    const owner = fixture.run(["owner"]);
    await fixture.agentStarted("owner", owner);
    const service = fixture.serviceState();
    assert.equal(service.profileManaged, true);

    const reuser = fixture.run(["reuser"]);
    await fixture.agentStarted("reuser", reuser);
    assert.equal(fixture.serviceState().pid, service.pid);

    await fixture.exitAgent("owner", owner);
    const stoppedEarly = await waitUntil(() => !isAlive(service.pid), pastIdleGraceMs);
    assert.equal(stoppedEarly, false, `service stopped while the ${agent} session was still running`);

    await fixture.exitAgent("reuser", reuser);
    assert.equal(await waitUntil(() => !isAlive(service.pid), deadlineMs), true, "service kept running after the last session exited");
  });
}

test("a session holds a lease until it exits and never stops a service that is not profile-managed", { skip: process.platform === "win32", timeout: 120_000 }, async (t) => {
  const fixture = await createFixture(t, "opencode");

  const start = fixture.run(["start"]);
  assert.equal(await start.exit, 0, start.output());
  const service = fixture.serviceState();
  assert.equal(service.profileManaged, false);

  const reuser = fixture.run(["reuser"]);
  await fixture.agentStarted("reuser", reuser);
  assert.equal(fixture.leases().length, 1);

  await fixture.exitAgent("reuser", reuser);
  assert.deepEqual(fixture.leases(), []);
  assert.equal(await waitUntil(() => !isAlive(service.pid), pastIdleGraceMs), false);
});

async function createFixture(t, reuserAgent) {
  const home = mkdtempSync(path.join(os.tmpdir(), "ccr-profile-lease-"));
  const configDir = path.join(home, ".claude-code-router");
  const serviceFile = path.join(configDir, "service.json");
  const children = [];
  t.after(async () => {
    for (const name of ["owner", "reuser"]) {
      writeFileSync(path.join(home, `${name}.exit`), "");
    }
    for (const child of children) {
      if (!await waitUntil(() => child.exitCode !== null || child.signalCode !== null, 5_000)) {
        child.kill("SIGKILL");
      }
    }
    if (existsSync(serviceFile)) {
      const { pid } = JSON.parse(readFileSync(serviceFile, "utf8"));
      if (isAlive(pid)) {
        process.kill(pid, "SIGTERM");
        if (!await waitUntil(() => !isAlive(pid), 10_000)) {
          process.kill(pid, "SIGKILL");
        }
      }
    }
    rmSync(home, { force: true, maxRetries: 5, recursive: true });
  });

  // Fake agents record that they run and stay alive until the matching .exit file appears.
  const fakeAgent = (name) => {
    const file = path.join(home, `fake-${name}`);
    writeFileSync(file, [
      "#!/bin/sh",
      `touch "${home}/${name}.started"`,
      "i=0",
      `while [ ! -e "${home}/${name}.exit" ] && [ $i -lt 900 ]; do sleep 0.1; i=$((i+1)); done`,
      ""
    ].join("\n"));
    chmodSync(file, 0o755);
    return file;
  };
  const profile = (id, agent) => {
    const bin = fakeAgent(id);
    const binEnv = { "claude-code": "CCR_CLAUDE_CODE_BIN", kilo: "CCR_KILO_BIN", kimi: "CCR_KIMI_BIN", opencode: "CCR_OPENCODE_BIN" }[agent];
    return {
      agent,
      enabled: true,
      id,
      model: "test/test-model",
      name: id,
      scope: "ccr",
      surface: "cli",
      ...(binEnv ? { env: { [binEnv]: bin } } : { codexCliPath: bin })
    };
  };
  const port = await freePort();
  mkdirSync(configDir, { recursive: true });
  writeFileSync(path.join(configDir, "config.json"), JSON.stringify({
    HOST: "127.0.0.1",
    PORT: port,
    Providers: [{ api_base_url: "http://127.0.0.1:9/v1/chat/completions", api_key: "test-key", models: ["test-model"], name: "test" }],
    gateway: { corePort: await freePort(), enabled: true, port },
    profile: { enabled: true, profiles: [profile("owner", "kimi"), profile("reuser", reuserAgent)] }
  }));

  // The CLI test build lacks the gateway runtime files. The service also looks for them under its working directory.
  const bundle = spawnSync(path.join(process.cwd(), "node_modules", ".bin", "esbuild"), [
    ...["gateway-bootstrap", "local-agent-auth-provider-hook", "router-plugin", "upstream-header-sanitizer"].map((name) => path.join(process.cwd(), "packages", "core", "src", "gateway", "core-runtime", `${name}.ts`)),
    "--bundle",
    "--platform=node",
    "--external:better-sqlite3",
    "--external:electron",
    `--outdir=${path.join(home, ".test-dist", "core", "runtime")}`
  ], { encoding: "utf8" });
  assert.equal(bundle.status, 0, bundle.stderr);

  const env = {
    ...process.env,
    CCR_CLI_COMMAND_NAME: "ccr",
    CCR_INTERNAL_APP_DATA_DIR: path.join(home, "app-data"),
    CCR_INTERNAL_HOME_DIR: home,
    CCR_INTERNAL_USER_DATA_DIR: path.join(home, "user-data"),
    HOME: home,
    NODE_PATH: path.join(process.cwd(), "node_modules")
  };

  return {
    run(args) {
      const child = spawn(process.execPath, [cliRuntime, ...args], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
      children.push(child);
      let output = "";
      child.stdout.on("data", (chunk) => { output += chunk; });
      child.stderr.on("data", (chunk) => { output += chunk; });
      const exit = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
      return { child, exit, output: () => output };
    },
    async agentStarted(name, session) {
      const marker = path.join(home, `${name}.started`);
      await waitUntil(() => existsSync(marker) || session.child.exitCode !== null, deadlineMs);
      assert.equal(existsSync(marker), true, `${name} agent did not start: ${session.output()}`);
    },
    async exitAgent(name, session) {
      writeFileSync(path.join(home, `${name}.exit`), "");
      assert.equal(await waitUntil(() => session.child.exitCode !== null, deadlineMs), true, `${name} session did not exit: ${session.output()}`);
      assert.equal(session.child.exitCode, 0, session.output());
    },
    leases() {
      const dir = path.join(configDir, "profile-gateway-leases");
      return existsSync(dir) ? readdirSync(dir) : [];
    },
    serviceState() {
      return JSON.parse(readFileSync(serviceFile, "utf8"));
    }
  };
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(condition, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return condition();
}
