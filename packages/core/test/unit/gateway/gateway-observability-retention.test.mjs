import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import { gatewayService } from "@ccr/core/gateway/application/gateway-service.ts";
import { requestLogRuntime } from "@ccr/core/observability/request-log-store.ts";

test("updateConfig forwards request log retention to the request log runtime", async () => {
  const service = new gatewayService.constructor();
  const config = createDefaultAppConfig();
  config.observability.requestLogRetentionDays = 14;

  await service.updateConfig(config);

  assert.equal(requestLogRuntime.options.retentionDays, 14);
});
