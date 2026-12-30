import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import { GatewayHttpRequestHandler } from "@ccr/core/gateway/http/request-handler.ts";
import { GatewayRequestPipeline } from "@ccr/core/gateway/request/pipeline.ts";
import { ClaudeCodeRouterPlugin } from "@ccr/core/gateway/claude-code-router-plugin.ts";
import { waitForTcpListener } from "../../support/loopback-listener.mjs";

test("gateway HTTP returns 400 model_not_configured without calling upstream", async (t) => {
  let upstreamCalls = 0;
  let routeMode = "local";
  const rejectionMessage = 'Model "Provider/from-core" is not configured in CCR.';
  const coreServer = createServer((request, response) => {
    request.resume();
    if (request.url === "/__ccr/route") {
      if (routeMode === "rejection") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({
          body: {
            messages: [{ role: "user", content: "hello" }],
            model: "Provider/typo"
          },
          decision: {
            diagnostics: [{
              code: "client-model-not-configured",
              message: rejectionMessage,
              model: "Provider/from-core",
              source: "default"
            }],
            fallback: { mode: "off", models: [], retryCount: 0 },
            model: "Provider/typo",
            reason: "default",
            rejection: {
              code: "model_not_configured",
              message: rejectionMessage,
              model: "Provider/from-core"
            },
            source: "default",
            tokenCount: 0
          }
        }));
        return;
      }
      response.writeHead(404, { "content-type": "application/json" });
      response.end("{}");
      return;
    }
    if (request.url?.startsWith("/v1/messages")) {
      upstreamCalls += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        content: [{ text: "ok", type: "text" }],
        id: "msg_test",
        model: "Provider/typo",
        role: "assistant",
        stop_reason: "end_turn",
        type: "message",
        usage: { input_tokens: 1, output_tokens: 1 }
      }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end("{}");
  });

  const config = createDefaultAppConfig();
  config.APIKEY = "gateway-key";
  config.APIKEYS = [{
    createdAt: "2026-01-01T00:00:00.000Z",
    id: "gateway",
    key: "gateway-key",
    name: "Gateway"
  }];
  config.Providers = [{
    api_key: "test-provider-key",
    base_url: "http://127.0.0.1:1/v1",
    models: ["alpha", "beta"],
    name: "Provider",
    type: "openai_responses"
  }];
  config.Router.unknownModel = "error";
  config.gateway.enabled = true;

  const plugin = new ClaudeCodeRouterPlugin(config);
  const status = {
    coreEndpoint: "http://127.0.0.1:1",
    endpoint: "http://127.0.0.1:0",
    state: "running"
  };
  const pipeline = new GatewayRequestPipeline({
    getBrowserWebSearchMcpIntegration: () => undefined,
    getConfig: () => config,
    getCoreAuthToken: () => "test-core-token",
    getPlugin: () => plugin,
    getStatus: () => status
  });
  const handler = new GatewayHttpRequestHandler({
    getBrowserAutomationMcpIntegration: () => undefined,
    getConfig: () => config,
    getPlugin: () => plugin,
    getRuntimeConfigControlStatus: () => ({ revision: "a".repeat(64) }),
    getStatus: () => status,
    handleBillingUsageSync: unsupportedHandler,
    handleRawTraceSync: unsupportedHandler,
    proxyRequest: (request, response, path, apiKey) => pipeline.proxyRequest(request, response, path, apiKey),
    requestRuntimeConfigReload: () => undefined,
    replayContextArchive: async () => ({ ok: false, statusCode: 404, message: "not configured" })
  });
  const gatewayServer = createServer((request, response) => {
    void handler.handleRequest(request, response).catch((error) => {
      if (!response.headersSent) {
        response.writeHead(502, { "content-type": "application/json" });
      }
      response.end(JSON.stringify({ error: { message: String(error?.message ?? error) } }));
    });
  });

  try {
    try {
      await listen(coreServer);
      await listen(gatewayServer);
    } catch (error) {
      if (isLocalListenUnavailable(error)) {
        t.skip(`Local HTTP listen is unavailable: ${formatError(error)}`);
        return;
      }
      throw error;
    }
    await waitForTcpListener(coreServer);
    await waitForTcpListener(gatewayServer);
    status.coreEndpoint = `http://127.0.0.1:${serverPort(coreServer)}`;
    status.endpoint = `http://127.0.0.1:${serverPort(gatewayServer)}`;

    const requestBody = JSON.stringify({
      max_tokens: 8,
      messages: [{ role: "user", content: "hello" }],
      model: "Provider/typo"
    });
    const request = () => fetch(`${status.endpoint}/v1/messages`, {
      body: requestBody,
      headers: {
        authorization: "Bearer gateway-key",
        "content-type": "application/json"
      },
      method: "POST"
    });

    const localResponse = await request();
    assert.equal(localResponse.status, 400);
    assert.deepEqual(await localResponse.json(), {
      error: {
        code: "model_not_configured",
        message: 'Model "Provider/typo" is not configured in CCR.',
        type: "invalid_request_error"
      }
    });
    assert.equal(upstreamCalls, 0, "local rejection must not call the upstream");

    routeMode = "rejection";
    const coreResponse = await request();
    assert.equal(coreResponse.status, 400);
    assert.deepEqual(await coreResponse.json(), {
      error: {
        code: "model_not_configured",
        message: rejectionMessage,
        type: "invalid_request_error"
      }
    });
    assert.equal(upstreamCalls, 0, "core rejection must not call the upstream");

    routeMode = "local";
    config.Router.unknownModel = "fallback";
    const fallbackResponse = await request();
    assert.equal(fallbackResponse.status, 200);
    assert.equal(upstreamCalls, 1, "default mode must still reach the upstream");
  } finally {
    await closeServer(gatewayServer);
    await closeServer(coreServer);
  }
});

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function serverPort(server) {
  const address = server.address();
  assert.equal(typeof address, "object");
  assert.ok(address);
  return address.port;
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close((error) => {
      error ? reject(error) : resolve();
    });
  });
}

async function unsupportedHandler() {
  throw new Error("not supported in this test");
}

function isLocalListenUnavailable(error) {
  return error && typeof error === "object" && (error.code === "EPERM" || error.code === "EACCES");
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}
