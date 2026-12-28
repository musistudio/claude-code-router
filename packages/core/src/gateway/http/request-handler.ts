import { agentToolsPath } from "@ccr/core/mcp/agent-tools-config";
import { handleAgentTools } from "@ccr/core/mcp/agent-tools";
import type { RestaiPlugins } from "../core-runtime/restai-plugins";
import { globalMuseModels } from "../../agents/catalog/muse";
import { normalizeLocalAddress } from "../../agents/catalog/managed/endpoint";
import { GatewayHookError, type RestaiLifecycle } from "../core-runtime/restai-lifecycle";
import { isGatewayProviderEnabled } from "@ccr/core/contracts/app";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiKeyConfig, AppConfig } from "@ccr/core/contracts/app";
import { LEGACY_GROK_MEDIA_ARTIFACT_PATH_PREFIX, MEDIA_ARTIFACT_PATH_PREFIX, handleMediaArtifactRequest, handleMediaToolsMcpRequest } from "@ccr/core/mcp/grok-media-mcp";
import { LEGACY_GROK_MEDIA_MCP_PATH, MEDIA_TOOLS_MCP_PATH } from "@ccr/core/mcp/grok-media-config";
import { BROWSER_AUTOMATION_MCP_PATH, browserAutomationMcpEnabled } from "@ccr/core/mcp/browser-automation-config";
import { pluginService } from "@ccr/core/plugins/service";
import { ClaudeCodeRouterPlugin } from "@ccr/core/gateway/claude-code-router-plugin";
import { createClaudeCliBootstrapResponse, shouldServeClaudeCliBootstrapResponse } from "@ccr/core/gateway/features/model-discovery";
import {
  contextArchiveConfigForApiKey,
  handleContextArchiveMcpRequest,
  isContextArchiveMcpPath,
  type ContextArchiveReplayExecutor
} from "@ccr/core/gateway/context-archive";
import { ccrRemoteControlPathPrefix, ccrRemoteControlService } from "@ccr/core/gateway/remote-control-service";
import { gatewayRuntimeConfigControlPath } from "@ccr/core/gateway/runtime-config-control";
import { configuredApiKeys, authorize, claudeCodeWifTokenPath, handleClaudeCodeWifTokenRequest, reserveApiKeyLimits } from "@ccr/core/gateway/auth/api-key-authorizer";
import { parseJsonObject, readRequestBody, sendJson } from "@ccr/core/gateway/http/io";
import { shouldRecordRequestLogs } from "@ccr/core/observability/raw-trace-sync";
import { requestLogRequestedModel } from "@ccr/core/observability/request-log-model";
import { isModelAllowedForProfile, profileForApiKey } from "@ccr/core/profiles/model-allowlist";
import { applyCors, shouldServeGatewayRequest } from "@ccr/core/gateway/core-runtime/supervisor";
import { billingUsageSyncPath, rawTraceSyncPath } from "@ccr/core/gateway/internal/shared";
import type { BrowserAutomationMcpIntegration } from "@ccr/core/gateway/internal/shared";

export type GatewayHttpRequestHandlerDependencies = {
  getBrowserAutomationMcpIntegration: () => BrowserAutomationMcpIntegration | undefined;
  getConfig: () => AppConfig | undefined;
  getPlugins?: () => RestaiPlugins | undefined;
  getLifecycle?: () => RestaiLifecycle | undefined;
  getPlugin: () => ClaudeCodeRouterPlugin | undefined;
  getRuntimeConfigControlStatus: () => { lastError?: string; revision?: string };
  getStatus: () => { coreEndpoint: string; coreManagedExternally?: boolean; restaiRuntimeId?: string; endpoint: string; state: string };
  handleBillingUsageSync: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  handleRawTraceSync: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  proxyRequest: (request: IncomingMessage, response: ServerResponse, path: string, apiKey?: ApiKeyConfig) => Promise<void>;
  requestRuntimeConfigReload: (expectedRevision: string, forceRestart: boolean) => void;
  replayContextArchive: ContextArchiveReplayExecutor;
};

export class GatewayHttpRequestHandler {
  constructor(private readonly dependencies: GatewayHttpRequestHandlerDependencies) {}

  private get browserAutomationMcpIntegration() { return this.dependencies.getBrowserAutomationMcpIntegration(); }
  private get config() { return this.dependencies.getConfig(); }
  private get plugin() { return this.dependencies.getPlugin(); }
  private get runtimeConfigControlStatus() { return this.dependencies.getRuntimeConfigControlStatus(); }
  private get status() { return this.dependencies.getStatus(); }
  private handleBillingUsageSync(request: IncomingMessage, response: ServerResponse) { return this.dependencies.handleBillingUsageSync(request, response); }
  private handleRawTraceSync(request: IncomingMessage, response: ServerResponse) { return this.dependencies.handleRawTraceSync(request, response); }
  private proxyRequest(request: IncomingMessage, response: ServerResponse, path: string, apiKey?: ApiKeyConfig) { return this.dependencies.proxyRequest(request, response, path, apiKey); }
  private requestRuntimeConfigReload(expectedRevision: string, forceRestart: boolean) { return this.dependencies.requestRuntimeConfigReload(expectedRevision, forceRestart); }
  private replayContextArchive(input: Parameters<ContextArchiveReplayExecutor>[0]) { return this.dependencies.replayContextArchive(input); }

  async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
      applyCors(response, this.config);

      if (request.method === "OPTIONS") {
        response.writeHead(204);
        response.end();
        return;
      }

      if (!this.config || !this.plugin) {
        sendJson(response, 503, { error: { message: "Gateway service is not configured." } });
        return;
      }

      if (request.url?.startsWith("/miwu-client/") && !normalizeLocalAddress(request, { ...this.config, APIKEYS: await configuredApiKeys(this.config) })) {
        sendJson(response, 401, { error: { message: "Invalid client address." } });
        return;
      }
      const requestUrl = new URL(request.url ?? "/", this.status.endpoint || "http://127.0.0.1");
      const path = requestUrl.pathname;
      if (path === "/muse-code/models") {
        const models = globalMuseModels(request, this.config);
        sendJson(response, models ? 200 : 404, models ?? { error: "Not found" });
        return;
      }
      if (path === billingUsageSyncPath) {
        await this.handleBillingUsageSync(request, response);
        return;
      }
      if (path === rawTraceSyncPath) {
        if (!shouldRecordRequestLogs(this.config)) {
          sendJson(response, 202, { applied: false, disabled: true, ok: true });
          return;
        }
        await this.handleRawTraceSync(request, response);
        return;
      }

      if (path === gatewayRuntimeConfigControlPath) {
        const authorization = await authorize(request, response, this.config);
        if (!authorization.ok) {
          return;
        }
        if (!this.config.APIKEY || authorization.apiKey?.key !== this.config.APIKEY) {
          sendJson(response, 403, { error: { message: "The primary miwu API key is required for runtime configuration control." } });
          return;
        }
        if (request.method === "GET") {
          sendJson(response, 200, {
            ...this.runtimeConfigControlStatus,
            state: this.status.state
          });
          return;
        }
        if (request.method !== "POST") {
          sendJson(response, 405, { error: { message: "Method not allowed." } });
          return;
        }
        const body = parseJsonObject(await readRequestBody(request));
        const expectedRevision = typeof body.configRevision === "string"
          ? body.configRevision.trim()
          : "";
        if (!/^[a-f0-9]{64}$/i.test(expectedRevision)) {
          sendJson(response, 400, { error: { message: "A valid configRevision is required." } });
          return;
        }
        const forceRestart = body.forceRestart === true;
        response.once("finish", () => {
          this.requestRuntimeConfigReload(expectedRevision, forceRestart);
        });
        sendJson(response, 202, {
          accepted: true,
          configRevision: expectedRevision,
          restarting: forceRestart
        });
        return;
      }

      if (path === ccrRemoteControlPathPrefix || path.startsWith(`${ccrRemoteControlPathPrefix}/`)) {
        const authorization = await authorize(request, response, this.config);
        if (!authorization.ok) {
          return;
        }
        await ccrRemoteControlService.handleRequest({
          endpoint: this.status.endpoint,
          path,
          readBody: readRequestBody,
          request,
          response,
          sendJson
        });
        return;
      }

      if (path === agentToolsPath || path === agentToolsPath + "/") {
        const authorization = await authorize(request, response, this.config);
        if (!authorization.ok) return;
        await handleAgentTools(request, response, this.config, profileForApiKey(this.config, authorization.apiKey),
          this.dependencies.getPlugins?.());
        return;
      }

      if (path === BROWSER_AUTOMATION_MCP_PATH || path === `${BROWSER_AUTOMATION_MCP_PATH}/`) {
        if (!browserAutomationMcpEnabled(this.config)) {
          sendJson(response, 404, {
            error: {
              message: "miwu browser automation MCP is disabled."
            }
          });
          return;
        }
        const authorization = await authorize(request, response, this.config);
        if (!authorization.ok) {
          return;
        }
        if (!this.browserAutomationMcpIntegration) {
          sendJson(response, 503, {
            error: {
              message: "miwu browser automation MCP is only available in the Electron desktop app."
            }
          });
          return;
        }
        await this.browserAutomationMcpIntegration.handleBrowserAutomationMcpRequest(request, response);
        return;
      }

      if (isContextArchiveMcpPath(path)) {
        const authorization = await authorize(request, response, this.config);
        if (!authorization.ok) {
          return;
        }
        const contextArchiveConfig = contextArchiveConfigForApiKey(this.config, authorization.apiKey);
        if (!contextArchiveConfig) {
          sendJson(response, 404, { error: { message: "miwu context archive MCP is disabled." } });
          return;
        }
        await handleContextArchiveMcpRequest(
          request,
          response,
          contextArchiveConfig,
          (input) => this.replayContextArchive(input)
        );
        return;
      }

      if ([MEDIA_TOOLS_MCP_PATH, LEGACY_GROK_MEDIA_MCP_PATH].some((mcpPath) => path === mcpPath || path === `${mcpPath}/`)) {
        if (!this.config.mediaTools.enabled) {
          sendJson(response, 404, { error: { message: "miwu Media Tools MCP is disabled." } });
          return;
        }
        const authorization = await authorize(request, response, this.config);
        if (!authorization.ok) return;
        await handleMediaToolsMcpRequest(request, response);
        return;
      }

      if (path.startsWith(MEDIA_ARTIFACT_PATH_PREFIX) || path.startsWith(LEGACY_GROK_MEDIA_ARTIFACT_PATH_PREFIX)) {
        handleMediaArtifactRequest(request, response, requestUrl);
        return;
      }

      const pluginRoute = pluginService.matchGatewayRoute(request.method, path);
      if (pluginRoute) {
        if (pluginRoute.auth !== "none") {
          const authorization = await authorize(request, response, this.config);
          if (!authorization.ok) {
            return;
          }
        }
        await pluginService.handleGatewayRoute(pluginRoute, request, response);
        return;
      }

      if (!shouldServeGatewayRequest(this.config, request)) {
        sendJson(response, 503, { error: { message: "Gateway runtime is disabled." } });
        return;
      }

      const lifecycle = this.dependencies.getLifecycle?.();
      if (path === "/ready" && request.method === "GET") {
        const extensions = await lifecycle?.health() ?? [];
        const reasons = [];
        if (this.status.state !== "running" || !this.status.restaiRuntimeId) reasons.push("runtime_unavailable");
        if (!this.config.Providers.some(isGatewayProviderEnabled)) reasons.push("no_providers");
        const unhealthy = extensions.filter(item => item.status === "unhealthy").length;
        if (unhealthy) reasons.push("unhealthy_plugins");
        const ready = reasons.length === 0;
        sendJson(response, ready ? 200 : 503, {
          ready, status: ready ? "ready" : "not_ready", runtimeId: this.status.restaiRuntimeId, reasons,
          plugins: { status: unhealthy ? "unhealthy" : "ok", total: extensions.length, unhealthy }
        });
        return;
      }
      if (path === "/health") {
        const extensions = await lifecycle?.health();

        sendJson(response, 200, {
          core: this.status.coreEndpoint,
          ...(extensions?.length ? { extensions } : {}),
          coreManagedExternally: this.status.coreManagedExternally || undefined,
          ...(this.status.restaiRuntimeId ? { engine: "restai", runtimeId: this.status.restaiRuntimeId } : {}),
          status: this.status.restaiRuntimeId && this.status.state === "running" ? "ok" : this.status.state,
          timestamp: new Date().toISOString()
        });
        return;
      }

      if (path === "/") {
        sendJson(response, 200, {
          core: "restai",
          endpoints: ["POST /v1/oauth/token", "GET /api/claude_cli/bootstrap", "POST /mcp", "POST /v1/messages", "POST /v1/messages/count_tokens", "GET /models", "GET /v1/models"],
          name: "claude-code-router",
          plugin: "claude-code-router",
          wrapperPlugins: this.config.plugins.filter((plugin) => plugin.enabled !== false).map((plugin) => plugin.id)
        });
        return;
      }

      if (request.method === "POST" && (path === claudeCodeWifTokenPath || path === `${claudeCodeWifTokenPath}/`)) {
        await handleClaudeCodeWifTokenRequest(request, response, this.config);
        return;
      }

      try {
        await lifecycle?.beforeAuth(request);
        const route = lifecycle?.httpRoute(request, path);
        if (lifecycle && route) {
          if (route.auth !== "none" && !(await authorize(request, response, this.config)).ok) return;
          await lifecycle.handleHttp(route, request, response);
          return;
        }
      } catch (error) {
        if (!(error instanceof GatewayHookError)) throw error;
        sendJson(response, error.status, { error: { message: error.message } });
        return;
      }
      const claudeCliBootstrapRequest = shouldServeClaudeCliBootstrapResponse(request.method ?? "GET", path);
      const authorization = await authorize(request, response, this.config);
      if (!authorization.ok) {
        return;
      }

      if (claudeCliBootstrapRequest) {
        sendJson(response, 200, createClaudeCliBootstrapResponse(this.config, authorization.apiKey));
        return;
      }

      if (request.method === "POST" && path === "/v1/messages/count_tokens") {
        const requestBody = await readRequestBody(request);
        const body = parseJsonObject(requestBody);
        const requestedModel = requestLogRequestedModel(requestBody, path);
        const profile = profileForApiKey(this.config, authorization.apiKey);
        if (requestedModel && !isModelAllowedForProfile(this.config, profile, requestedModel)) {
          sendJson(response, 403, {
            error: {
              code: "profile_model_not_allowed",
              message: `Model "${requestedModel}" is not allowed for this profile.`
            }
          });
          return;
        }
        if (!reserveApiKeyLimits(authorization.apiKey, request, response, requestBody)) {
          return;
        }
        sendJson(response, 200, this.plugin.countTokens(body));
        return;
      }

      if (this.status.restaiRuntimeId && this.status.state !== "running") {
        sendJson(response, 503, { error: { message: "RestAI is not ready." } });
        return;
      }
      try {
        await this.proxyRequest(request, response, path, authorization.apiKey);
      } catch (error) {
        if (!(error instanceof GatewayHookError) || response.headersSent) throw error;
        sendJson(response, error.status, { error: { message: error.message } });
      }
    }
}
