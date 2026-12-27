import assert from "node:assert/strict";
import test from "node:test";
import { gatewayService } from "@ccr/core/gateway/application/gateway-service.ts";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function createConfig(port) {
  return {
    gateway: {
      coreHost: "127.0.0.1",
      corePort: port + 1000,
      host: "127.0.0.1",
      port
    }
  };
}

// A fresh service without starting HTTP, plugins, or child processes.
function createService() {
  const service = new gatewayService.constructor();
  service.config = createConfig(3456);
  service.status = {
    coreEndpoint: "",
    endpoint: "",
    networkEndpoints: [],
    state: "stopped"
  };
  return service;
}

async function flushMicrotasks(turns = 6) {
  for (let index = 0; index < turns; index += 1) {
    await Promise.resolve();
  }
}

test("#2061 overlapping start() calls serialize and each resolves with its own status", async () => {
  const service = createService();
  const config1 = createConfig(3456);
  const config2 = createConfig(3457);
  const gates = new Map([
    [3456, createDeferred()],
    [3457, createDeferred()]
  ]);
  const events = [];

  service.startGateway = async (config, generation) => {
    assert.equal(generation, undefined);
    const { port } = config.gateway;
    events.push(`start:begin:${port}`);
    await gates.get(port).promise;
    service.config = config;
    service.status = {
      ...service.status,
      coreEndpoint: `http://127.0.0.1:${config.gateway.corePort}`,
      endpoint: `http://127.0.0.1:${port}`,
      pid: port,
      state: "running"
    };
    events.push(`start:end:${port}`);
    return service.getStatus();
  };

  const first = service.start(config1);
  const second = service.start(config2);
  await flushMicrotasks();

  assert.deepEqual(events, ["start:begin:3456"]);

  gates.get(3456).resolve();
  const firstStatus = await first;
  await flushMicrotasks();

  assert.equal(firstStatus.state, "running");
  assert.equal(firstStatus.endpoint, "http://127.0.0.1:3456");
  assert.equal(firstStatus.pid, 3456);
  assert.deepEqual(events, ["start:begin:3456", "start:end:3456", "start:begin:3457"]);

  gates.get(3457).resolve();
  const secondStatus = await second;

  assert.equal(secondStatus.state, "running");
  assert.equal(secondStatus.endpoint, "http://127.0.0.1:3457");
  assert.equal(secondStatus.pid, 3457);
  assert.deepEqual(events, [
    "start:begin:3456",
    "start:end:3456",
    "start:begin:3457",
    "start:end:3457"
  ]);
  assert.equal(service.config, config2);
  assert.equal(service.getStatus().state, "running");
  assert.equal(service.getStatus().endpoint, "http://127.0.0.1:3457");
});

test("#2061 stop() issued while start() is in flight runs only after start() completes", async () => {
  const service = createService();
  const config = createConfig(3456);
  const startGate = createDeferred();
  const stopGate = createDeferred();
  const events = [];

  service.startGateway = async (nextConfig, generation) => {
    assert.equal(generation, undefined);
    events.push("start:begin");
    await startGate.promise;
    service.config = nextConfig;
    service.status = {
      ...service.status,
      endpoint: `http://127.0.0.1:${nextConfig.gateway.port}`,
      pid: 1001,
      state: "running"
    };
    events.push("start:end");
    return service.getStatus();
  };

  service.stopGateway = async (options = {}) => {
    events.push(`stop:begin:${options.proxyRestoreTimeoutMs ?? "default"}`);
    await stopGate.promise;
    service.status = {
      ...service.status,
      pid: undefined,
      state: "stopped"
    };
    events.push("stop:end");
    return service.getStatus();
  };

  const starting = service.start(config);
  await flushMicrotasks();
  assert.deepEqual(events, ["start:begin"]);

  const stopping = service.stop({ proxyRestoreTimeoutMs: 5_000 });
  await flushMicrotasks();
  assert.deepEqual(events, ["start:begin"]);

  startGate.resolve();
  const startStatus = await starting;
  await flushMicrotasks();

  assert.equal(startStatus.state, "running");
  assert.deepEqual(events, ["start:begin", "start:end", "stop:begin:5000"]);

  stopGate.resolve();
  const stopStatus = await stopping;

  assert.equal(stopStatus.state, "stopped");
  assert.equal(service.getStatus().state, "stopped");
  assert.deepEqual(events, ["start:begin", "start:end", "stop:begin:5000", "stop:end"]);
});

test("#2061 start() issued while stop() is in flight runs only after stop() completes", async () => {
  const service = createService();
  service.status = {
    ...service.status,
    endpoint: "http://127.0.0.1:3456",
    pid: 1001,
    state: "running"
  };
  const nextConfig = createConfig(3457);
  const stopGate = createDeferred();
  const startGate = createDeferred();
  const events = [];

  service.stopGateway = async () => {
    events.push("stop:begin");
    await stopGate.promise;
    service.status = {
      ...service.status,
      pid: undefined,
      state: "stopped"
    };
    events.push("stop:end");
    return service.getStatus();
  };

  service.startGateway = async (config, generation) => {
    assert.equal(generation, undefined);
    events.push(`start:begin:${config.gateway.port}`);
    await startGate.promise;
    service.config = config;
    service.status = {
      ...service.status,
      endpoint: `http://127.0.0.1:${config.gateway.port}`,
      pid: 2002,
      state: "running"
    };
    events.push(`start:end:${config.gateway.port}`);
    return service.getStatus();
  };

  const stopping = service.stop();
  await flushMicrotasks();
  assert.deepEqual(events, ["stop:begin"]);

  const starting = service.start(nextConfig);
  await flushMicrotasks();
  assert.deepEqual(events, ["stop:begin"]);

  stopGate.resolve();
  const stopStatus = await stopping;
  await flushMicrotasks();

  assert.equal(stopStatus.state, "stopped");
  assert.deepEqual(events, ["stop:begin", "stop:end", "start:begin:3457"]);

  startGate.resolve();
  const startStatus = await starting;

  assert.equal(startStatus.state, "running");
  assert.equal(startStatus.endpoint, "http://127.0.0.1:3457");
  assert.equal(service.config, nextConfig);
  assert.equal(service.getStatus().state, "running");
  assert.deepEqual(events, ["stop:begin", "stop:end", "start:begin:3457", "start:end:3457"]);
});

test("#2061 a rejecting startGateway does not poison queued or subsequent start() calls", async () => {
  const service = createService();
  const failingConfig = createConfig(3456);
  const queuedConfig = createConfig(3457);
  const followUpConfig = createConfig(3458);
  const failGate = createDeferred();
  const events = [];

  service.startGateway = async (config) => {
    const { port } = config.gateway;
    events.push(`start:begin:${port}`);
    if (port === 3456) {
      await failGate.promise;
    }
    service.config = config;
    service.status = {
      ...service.status,
      endpoint: `http://127.0.0.1:${port}`,
      pid: port,
      state: "running"
    };
    events.push(`start:end:${port}`);
    return service.getStatus();
  };

  const first = service.start(failingConfig);
  const second = service.start(queuedConfig);
  await flushMicrotasks();

  assert.deepEqual(events, ["start:begin:3456"]);

  failGate.reject(new Error("simulated startGateway failure"));

  await assert.rejects(first, /simulated startGateway failure/);
  const secondStatus = await second;

  assert.equal(secondStatus.state, "running");
  assert.equal(secondStatus.endpoint, "http://127.0.0.1:3457");

  const thirdStatus = await service.start(followUpConfig);

  assert.equal(thirdStatus.state, "running");
  assert.equal(thirdStatus.endpoint, "http://127.0.0.1:3458");
  assert.equal(service.config, followUpConfig);
  assert.deepEqual(events, [
    "start:begin:3456",
    "start:begin:3457",
    "start:end:3457",
    "start:begin:3458",
    "start:end:3458"
  ]);
});

test("#2061 crash recovery serializes through the lifecycle queue with overlapping start() and stop()", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const service = createService();
  const child = {};
  service.child = child;
  service.status = {
    ...service.status,
    state: "running"
  };

  const replacementConfig = createConfig(3457);
  const recoveryGate = createDeferred();
  const manualStartGate = createDeferred();
  const events = [];

  service.startGateway = async (config, generation) => {
    if (generation !== undefined) {
      events.push("recovery:begin");
      await recoveryGate.promise;
      events.push("recovery:end");
      return service.getStatus();
    }
    events.push(`start:begin:${config.gateway.port}`);
    await manualStartGate.promise;
    service.config = config;
    service.status = {
      ...service.status,
      endpoint: `http://127.0.0.1:${config.gateway.port}`,
      state: "running"
    };
    events.push(`start:end:${config.gateway.port}`);
    return service.getStatus();
  };

  service.stopGateway = async () => {
    events.push("stop:begin");
    service.status = {
      ...service.status,
      state: "stopped"
    };
    events.push("stop:end");
    return service.getStatus();
  };

  await service.handleCoreGatewayTermination(child, undefined, "unexpected exit");
  t.mock.timers.tick(1_000);

  const starting = service.start(replacementConfig);
  const stopping = service.stop();
  await flushMicrotasks();

  assert.deepEqual(events, ["recovery:begin"]);

  recoveryGate.resolve();
  await flushMicrotasks();

  assert.deepEqual(events, ["recovery:begin", "recovery:end", "start:begin:3457"]);

  manualStartGate.resolve();
  const startStatus = await starting;
  const stopStatus = await stopping;

  assert.equal(startStatus.state, "running");
  assert.equal(stopStatus.state, "stopped");
  assert.equal(service.getStatus().state, "stopped");
  assert.deepEqual(events, [
    "recovery:begin",
    "recovery:end",
    "start:begin:3457",
    "start:end:3457",
    "stop:begin",
    "stop:end"
  ]);

  t.mock.timers.tick(60_000);
  await flushMicrotasks();
  assert.equal(events.length, 6);
});
