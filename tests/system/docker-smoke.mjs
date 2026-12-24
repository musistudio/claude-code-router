import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import net from "node:net";
import { once } from "node:events";
import { WebSocket } from "ws";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareLocalGatewayPackage } from "../../build/docker-local-gateway.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..", "..");
const imageName = process.env.CCR_DOCKER_TEST_IMAGE || "claude-code-router:local";
const token = process.env.CCR_DOCKER_TEST_WEB_AUTH_TOKEN || "token+/&=#?";
const testId = randomUUID().slice(0, 8);
const containerName = `ccr-docker-smoke-${testId}`;
const volumeName = `ccr-docker-smoke-${testId}`;
const startupTimeoutMs = 45_000;

let containerStarted = false;
let volumeCreated = false;

try {
  if (process.env.CCR_DOCKER_TEST_SKIP_BUILD !== "1") {
    prepareLocalGatewayPackage();
    run("docker", ["build", "-t", imageName, "."], { cwd: projectRoot });
  }

  const hostPort = await findAvailablePort();
  run("docker", ["volume", "create", volumeName]);
  volumeCreated = true;
  seedLegacyDockerConfig(volumeName);

  const containerId = run("docker", [
    "run",
    "-d",
    "--name",
    containerName,
    "-p",
    `127.0.0.1:${hostPort}:8080`,
    "-e",
    `CCR_WEB_AUTH_TOKEN=${token}`,
    "-e",
    "CCR_PUBLIC_HOST=127.0.0.1",
    "-e",
    `CCR_PUBLIC_PORT=${hostPort}`,
    "-e",
    "CCR_WEB_ALLOWED_ORIGINS=https://trusted.example",
    "-v",
    `${volumeName}:/data`,
    imageName
  ]).trim();
  containerStarted = true;
  const baseUrl = `http://127.0.0.1:${hostPort}`;

  await waitFor(async () => {
    const response = await fetch(baseUrl, { redirect: "manual" }).catch(() => undefined);
    return response?.status === 302;
  }, "Docker Nginx entrypoint");

  const ports = dockerPorts(containerId);
  assert.ok(ports["8080/tcp"], "Docker container must publish only the Nginx port");
  assert.equal(ports["3456/tcp"], undefined, "Docker container must not publish the internal gateway port");

  const redirect = await fetch(baseUrl, { redirect: "manual" });
  assert.equal(redirect.status, 302);
  const redirectLocation = redirect.headers.get("location");
  assert.equal(redirectLocation, "/pages/home/index.html", "An unauthenticated request must not be handed the management token");

  const page = await fetch(`${baseUrl}${redirectLocation}`, { redirect: "manual" });
  assert.equal(page.status, 200);
  const pageHtml = await page.text();
  assert.match(pageHtml, /Claude Code Router/);
  assert.match(pageHtml, /web-client-bridge\.js/);

  const suppliedToken = `/pages/home/index.html?ccr_web_token=${encodeURIComponent(token)}`;
  const tokenRedirect = await fetch(`${baseUrl}/?ccr_web_token=${encodeURIComponent(token)}`, { redirect: "manual" });
  assert.equal(tokenRedirect.status, 302);
  assert.equal(tokenRedirect.headers.get("location"), suppliedToken, "A token supplied by the user must survive the root redirect");
  assert.equal((await fetch(`${baseUrl}${suppliedToken}`, { redirect: "manual" })).status, 200);

  const bridge = await fetch(`${baseUrl}/assets/web-client-bridge.js`);
  assert.equal(bridge.status, 200);
  assert.match(await bridge.text(), /getProviderPresets/);

  await waitFor(async () => {
    const response = await rpc(baseUrl, "getAppInfo", token).catch(() => undefined);
    return response?.status === 200;
  }, "Docker core management RPC");

  const unauthorized = await rpc(baseUrl, "getAppInfo");
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).ok, false);

  const hostileOrigin = await rpc(baseUrl, "getConfig", token, [], { origin: "https://evil.example" });
  assert.equal(hostileOrigin.status, 403, "Nginx must forward the real browser origin");
  const hostileReferer = await rpc(baseUrl, "getConfig", token, [], { referer: "https://evil.example/page" });
  assert.equal(hostileReferer.status, 403, "Nginx must forward the real browser referer");
  const trustedOrigin = await rpc(baseUrl, "getAppInfo", token, [], { origin: "https://trusted.example", referer: "https://trusted.example/page" });
  assert.equal(trustedOrigin.status, 200);
  assert.equal(trustedOrigin.headers.get("access-control-allow-origin"), "https://trusted.example");

  const appInfo = await rpc(baseUrl, "getAppInfo", token);
  assert.equal(appInfo.status, 200);
  const appInfoPayload = await appInfo.json();
  assert.equal(appInfoPayload.ok, true);
  assert.equal(appInfoPayload.value.configDir, "/data/.claude-code-router");

  const presets = await rpc(baseUrl, "getProviderPresets", token);
  assert.equal(presets.status, 200);
  const presetsPayload = await presets.json();
  assert.equal(presetsPayload.ok, true);
  assert.ok(presetsPayload.value.some((preset) => preset.id === "openai"));

  const usageStatsWithNullFilter = await rpc(baseUrl, "getUsageStats", token, ["7d", null]);
  assert.equal(usageStatsWithNullFilter.status, 200);
  const usageStatsPayload = await usageStatsWithNullFilter.json();
  assert.equal(usageStatsPayload.ok, true);
  assert.equal(usageStatsPayload.value.range, "7d");
  assert.doesNotMatch(run("docker", ["logs", containerId]), /Failed to read usage stats/);

  const config = await rpc(baseUrl, "getConfig", token);
  assert.equal(config.status, 200);
  const configPayload = await config.json();
  assert.equal(configPayload.ok, true);
  assert.equal(configPayload.value.routerEndpoint, baseUrl);
  assert.equal(configPayload.value.HOST, "127.0.0.1");
  assert.equal(configPayload.value.PORT, 3456);
  assert.equal(configPayload.value.gateway.host, "127.0.0.1");
  assert.equal(configPayload.value.gateway.port, 3456);

  const gatewayHealth = await fetch(`${baseUrl}/health`);
  assert.equal(gatewayHealth.status, 502, "Gateway health should be proxied by Nginx and fail while no models are configured");

  const openRouterConfig = {
    ...configPayload.value,
    Providers: [
      {
        apiKey: "test-openrouter-key",
        baseUrl: "https://openrouter.ai/api/v1",
        capabilities: [
          { baseUrl: "https://openrouter.ai/api/v1", source: "preset", type: "openai_chat_completions" },
          { baseUrl: "https://openrouter.ai/api/v1", source: "preset", type: "openai_responses" },
          { baseUrl: "https://openrouter.ai/api", endpoint: "https://openrouter.ai/api/v1/messages", source: "detected", type: "anthropic_messages" }
        ],
        models: ["qwen/qwen3.5-122b-a10b"],
        name: "OpenRouter",
        type: "openai_responses"
      }
    ],
    preferredProvider: "OpenRouter"
  };
  const savedConfig = await rpc(baseUrl, "saveConfig", token, [openRouterConfig, { applyProfile: false }]);
  assert.equal(savedConfig.status, 200);
  const savedPayload = await savedConfig.json();
  assert.equal(savedPayload.ok, true);
  assert.ok(!JSON.stringify(savedPayload.value).includes("test-openrouter-key"));
  const redactedConfig = await (await rpc(baseUrl, "getConfig", token)).json();
  assert.ok(!JSON.stringify(redactedConfig.value).includes("test-openrouter-key"));
  const roundTrip = await rpc(baseUrl, "saveConfig", token, [redactedConfig.value, { applyProfile: false }]);
  assert.equal(roundTrip.status, 200);
  assert.equal((await roundTrip.json()).ok, true);
  const storedKey = run("docker", ["exec", containerId, "node", "-e", "const Database=require('node:sqlite').DatabaseSync;const db=new Database('/data/.claude-code-router/config.sqlite');const config=JSON.parse(db.prepare(\"select value_json from app_config where key = 'default'\").get().value_json);process.stdout.write(config.Providers[0].apiKey || config.Providers[0].api_key || '');db.close();"]);
  assert.equal(storedKey, "test-openrouter-key", "a masked config round trip must preserve the upstream key");

  const gatewayKey = randomUUID();
  const savedKeys = await rpc(baseUrl, "saveApiKeys", token, [[{ id: "smoke", key: gatewayKey, createdAt: new Date().toISOString() }]]);
  assert.equal(savedKeys.status, 200);
  assert.equal((await savedKeys.json()).ok, true);
  const startedGateway = await rpc(baseUrl, "startGateway", token);
  assert.equal(startedGateway.status, 200);
  const startedGatewayPayload = await startedGateway.json();
  assert.equal(startedGatewayPayload.ok, true);
  assert.equal(startedGatewayPayload.value.state, "running");

  // An ordinary HTTP GET could also yield 401. Use a real gateway key to
  // verify that Nginx passes the 101 and upgrades the connection end-to-end.
  const socket = new WebSocket(baseUrl.replace(/^http/, "ws") + "/v1/responses", { headers: { authorization: "Bearer " + gatewayKey, origin: baseUrl } });
  await once(socket, "open", { signal: AbortSignal.timeout(8000) });
  socket.close();
  const upload = new FormData();
  upload.append("image", new Blob([new Uint8Array(9 * 1024 * 1024)]), "large.png");
  const invalid = await fetch(baseUrl + "/v1/images/edits", {
    method: "POST", headers: { authorization: "Bearer " + gatewayKey }, body: upload
  });
  assert.equal(invalid.status, 400, "Nginx should relay a large upload to the CCR model check");
  assert.match(await invalid.text(), /Missing multipart model/);

  const restartedGateway = await rpc(baseUrl, "startGateway", token);
  assert.equal(restartedGateway.status, 200);
  const restartedGatewayPayload = await restartedGateway.json();
  assert.equal(restartedGatewayPayload.ok, true);
  assert.equal(restartedGatewayPayload.value.state, "running");

  await new Promise((resolve) => setTimeout(resolve, 1000));
  const restartedGatewayStatus = await rpc(baseUrl, "getGatewayStatus", token);
  assert.equal(restartedGatewayStatus.status, 200);
  const restartedGatewayStatusPayload = await restartedGatewayStatus.json();
  assert.equal(restartedGatewayStatusPayload.ok, true);
  assert.equal(restartedGatewayStatusPayload.value.state, "running");
  assert.notEqual(restartedGatewayStatusPayload.value.coreEndpoint, restartedGatewayStatusPayload.value.endpoint);

  const runningGatewayHealth = await fetch(`${baseUrl}/health`);
  assert.equal(runningGatewayHealth.status, 200);
  const runningGatewayHealthPayload = await runningGatewayHealth.json();
  assert.equal(runningGatewayHealthPayload.status, "ok");
  assert.equal(runningGatewayHealthPayload.engine, "restai");
  assert.equal(typeof runningGatewayHealthPayload.runtimeId, "string");
  assert.ok(runningGatewayHealthPayload.runtimeId.length > 0);
  const readiness = await fetch(`${baseUrl}/ready`);
  assert.equal(readiness.status, 200);
  const ready = await readiness.json();
  assert.equal(ready.ready, true);
  assert.equal(ready.runtimeId, runningGatewayHealthPayload.runtimeId);

  const processUids = JSON.parse(run("docker", ["exec", containerId, "node", "-e", `
    const fs=require('node:fs');
    const rows=fs.readdirSync('/proc').filter(p=>/^\\d+$/.test(p)).flatMap(p=>{
      try { const cmd=fs.readFileSync('/proc/'+p+'/cmdline','utf8');
        if (!/(server\\.js|ccr-restai|nginx|[Pp][Mm]2)/.test(cmd) || cmd.includes('const fs=')) return [];
        return [{cmd,uid:fs.readFileSync('/proc/'+p+'/status','utf8').match(/^Uid:\\s+(.+)$/m)[1].trim().split(/\\s+/).map(Number)}];
      } catch { return []; }
    }); process.stdout.write(JSON.stringify(rows));
  `]));
  for (const role of [/pm2/i, /server\.js/, /nginx/, /ccr-restai/]) {
    assert.ok(processUids.some(process => role.test(process.cmd)), `missing service process: ${role}`);
  }
  for (const process of processUids) assert.ok(process.uid.every(uid => uid === 10001), JSON.stringify(process));
  console.log(`Verified ${processUids.length} service processes run as UID 10001.`);

  const configStorage = dockerConfigStorage(containerId);
  assert.equal(configStorage.configDatabase, true);
  assert.equal(configStorage.legacyConfigJson, false);
  assert.equal(configStorage.gatewayConfigJson, false);
  assert.equal(configStorage.gatewayRuntimeJson, false);
  assert.equal(Object.hasOwn(configStorage.persistedGateway ?? {}, "coreHost"), false);
  assert.equal(Object.hasOwn(configStorage.persistedGateway ?? {}, "corePort"), false);
  assert.doesNotMatch(run("docker", ["logs", containerId]), /Using compatibility gateway server/);

  console.log(`Docker smoke test passed for ${imageName} on ${baseUrl}`);
} finally {
  if (containerStarted) {
    run("docker", ["rm", "-f", containerName], { allowFailure: true });
  }
  if (volumeCreated) {
    run("docker", ["volume", "rm", "-f", volumeName], { allowFailure: true });
  }
}

function seedLegacyDockerConfig(volume) {
  const script = `
const fs = require("node:fs");
const path = require("node:path");
const configDir = "/data/.claude-code-router";
const config = {
  HOST: "0.0.0.0",
  PORT: 3456,
  Providers: [],
  gateway: {
    coreHost: "127.0.0.1",
    corePort: 3457,
    enabled: true,
    host: "0.0.0.0",
    port: 3456
  },
  routerEndpoint: "http://127.0.0.1:3456"
};
fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(path.join(configDir, "app-data"), { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(configDir, "config.json"), JSON.stringify(config, null, 2) + "\\n", { mode: 0o600 });
`;
  run("docker", ["run", "--rm", "-v", `${volume}:/data`, "--entrypoint", "node", imageName, "-e", script]);
}

async function rpc(baseUrl, method, authToken, args = [], sourceHeaders = {}) {
  return fetch(`${baseUrl}/api/ccr/rpc`, {
    body: JSON.stringify({ args, method }),
    headers: {
      "content-type": "application/json",
      ...sourceHeaders,
      ...(authToken ? { "x-ccr-web-auth": authToken } : {})
    },
    method: "POST"
  });
}

function dockerPorts(containerId) {
  const raw = run("docker", ["inspect", "--format", "{{json .NetworkSettings.Ports}}", containerId]);
  return JSON.parse(raw);
}

function dockerConfigStorage(containerId) {
  const script = `
const fs = require("node:fs");
const path = require("node:path");
const configDir = "/data/.claude-code-router";
const appConfigDbFile = path.join(configDir, "config.sqlite");
let persistedGateway = null;
if (fs.existsSync(appConfigDbFile)) {
  const Database = require("node:sqlite").DatabaseSync;
  const db = new Database(appConfigDbFile, { readOnly: true });
  try {
    const row = db.prepare("select value_json from app_config where key = ?").get("default");
    if (row && row.value_json) {
      const config = JSON.parse(row.value_json);
      persistedGateway = config && typeof config === "object" ? config.gateway || null : null;
    }
  } finally {
    db.close();
  }
}
process.stdout.write(JSON.stringify({
  configDatabase: fs.existsSync(path.join(configDir, "config.sqlite")),
  gatewayConfigJson: fs.existsSync(path.join(configDir, "gateway.config.json")),
  gatewayRuntimeJson: fs.existsSync(path.join(configDir, "gateway-runtime.json")),
  legacyConfigJson: fs.existsSync(path.join(configDir, "config.json")),
  persistedGateway
}));
`;
  return JSON.parse(run("docker", ["exec", containerId, "node", "-e", script]));
}

async function waitFor(check, label) {
  const startedAt = Date.now();
  let lastError;
  while (Date.now() - startedAt < startupTimeoutMs) {
    try {
      if (await check()) {
        return;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const logs = containerStarted
    ? run("docker", ["logs", containerName], { allowFailure: true })
    : "";
  throw new Error(`${label} was not ready within ${startupTimeoutMs}ms.${lastError ? ` Last error: ${lastError}` : ""}\n${logs}`);
}

function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : undefined;
      server.close(() => {
        if (!port) {
          reject(new Error("Failed to allocate a Docker test port."));
          return;
        }
        resolve(port);
      });
    });
  });
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? projectRoot,
    encoding: "utf8",
    stdio: options.stdio ?? "pipe"
  });
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error([
      `${command} ${args.join(" ")} failed with code ${result.status ?? "unknown"}`,
      result.stdout,
      result.stderr
    ].filter(Boolean).join("\n"));
  }
  return result.stdout.trim();
}
