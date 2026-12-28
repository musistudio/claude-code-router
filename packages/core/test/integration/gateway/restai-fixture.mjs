import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { gatewayService } from "@miwu/core/gateway/service.ts";

async function reserve() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}

export async function startRestai(providers, config = createDefaultAppConfig()) {
  const ports = await Promise.all([reserve(), reserve()]);
  [config.gateway.port, config.gateway.corePort] = ports.map(server => server.address().port);
  await Promise.all(ports.map(server => new Promise(resolve => server.close(resolve))));
  config.APIKEY = "test-miwu";
  config.proxy.upstream.mode = "none";
  config.Providers = providers;
  const status = await gatewayService.start(config);
  assert.equal(status.state, "running", status.lastError);
  return status.endpoint;
}
export const stopRestai = () => gatewayService.stop();
