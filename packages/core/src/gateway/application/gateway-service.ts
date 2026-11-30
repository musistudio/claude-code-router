/**
 * Extracted from gateway/service.ts. Keep this module focused on its named gateway boundary.
 */
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { ApiKeyConfig, AppConfig, GatewayStatus, RequestStreamMetrics, RouteScriptTestRequest, RouteScriptTestResult, RouteScriptValidationRequest, RouteScriptValidationResult, RouterRule } from "@ccr/core/contracts/app";
import { NO_AVAILABLE_GATEWAY_MODELS_MESSAGE, hasAvailableGatewayModels } from "@ccr/core/contracts/app";
import { loadAppConfig } from "@ccr/core/config/config";
import { backendService } from "@ccr/core/plugins/backend-service";
import { getSystemProxyUrlForProtocol } from "@ccr/core/proxy/system-proxy-fetch";
import { pluginService } from "@ccr/core/plugins/service";
import { proxyService } from "@ccr/core/proxy/service";
import { ClaudeCodeRouterPlugin } from "@ccr/core/gateway/claude-code-router-plugin";
import { compileCoreGatewayConfig } from "@ccr/core/gateway/core-runtime/config-compiler";
import { isAddressInUseMessage, probeExistingCcrGateway, reloadExistingCcrGatewayConfig } from "@ccr/core/gateway/existing-gateway-probe";
import { closeServer, formatError } from "@ccr/core/gateway/http/io";
import { RawTraceSynchronizer } from "@ccr/core/observability/raw-trace-sync";
import { GatewayBillingSynchronizer } from "@ccr/core/usage/billing-sync";
import { assertLoopbackCoreHost, endpoint, formatCoreGatewayChildExit, gatewayNetworkEndpoints, gatewayRuntimeSupportsRouterPlugin, generateCoreGatewayAuthToken, isCoreGatewayHealthy, loopbackCoreHostError, removeManagedCoreGatewayMarker, shouldRunGatewayRuntime, shouldRunUnifiedServer, spawnGatewayProcess, stopPreviousManagedCoreGateway, waitForCoreGatewayStop, waitForManagedCoreGatewayReady, writeManagedCoreGatewayMarker } from "@ccr/core/gateway/core-runtime/supervisor";
import { coreGatewayAuthHeader } from "@ccr/core/gateway/internal/shared";
import type { BrowserAutomationMcpIntegration, BrowserWebSearchMcpIntegration, GatewayStopOptions } from "@ccr/core/gateway/internal/shared";
import {
  ccrLiveTokenRateConfigMessageType,
  ccrLiveTokenRateSnapshotMessageType,
  ccrRuntimeConfigReloadMessageType,
  ccrStreamMetricsMessageType,
  type CcrStreamMetricsMessage
} from "@ccr/core/gateway/core-runtime/router-plugin-contract";
import { GatewayRequestPipeline } from "@ccr/core/gateway/request/pipeline";
import { GatewayHttpRequestHandler } from "@ccr/core/gateway/http/request-handler";
import { gatewayRuntimeConfigRevision } from "@ccr/core/gateway/runtime-config-control";
import { shouldRestartGatewayForRuntimeConfigChange } from "@ccr/core/gateway/runtime-change";
import { RouteScriptRuntime } from "@ccr/core/routing/route-script-runtime";
import { buildRouteScriptInput } from "@ccr/core/routing/route-script-context";
import { compileRouterConfig } from "@ccr/core/routing/config-compiler";
import { normalizeRouteScriptResult, scriptResultPreview } from "@ccr/core/routing/route-script-result";
import { mediaService } from "@ccr/core/media/service";
import { mediaToolsGatewayEndpoint } from "@ccr/core/mcp/grok-media-config";
import { browserAutomationMcpEnabled } from "@ccr/core/mcp/toolhub-config";
import { installSocketTypeOfServiceCompat } from "@ccr/core/platform/socket-compat";
import { profileApiKeyId } from "@ccr/core/profiles/api-key";
import { setExternalLiveTokenRateSnapshot } from "@ccr/core/observability/stream-experience";
import { enqueueGatewayRequestLogFromRawTrace } from "@ccr/core/observability/request-log-store";

installSocketTypeOfServiceCompat();

const coreGatewayLiveTokenRateSourceId = "core-gateway";

type RouteScriptTestHeaders = Record<string, string | string[] | undefined>;
type SingleGatewayRuntimeBlockerOptions = {
  gatewayRuntimeSupportsRouterPlugin?: () => boolean;
  hasGatewayRequestTransforms?: () => boolean;
  hasGatewayRoutes?: () => boolean;
};

function routeScriptTestProfileId(
  config: AppConfig,
  headers: RouteScriptTestHeaders
): string | undefined {
  if (config.profile?.enabled === false) {
    return undefined;
  }
  const apiKeyId = readRouteScriptTestHeader(headers, "x-auth-api-key-id")?.trim();
  if (!apiKeyId) {
    return undefined;
  }
  return config.profile?.profiles.find((profile) =>
    profile.enabled && profileApiKeyId(profile) === apiKeyId
  )?.id;
}

function readRouteScriptTestHeader(
  headers: RouteScriptTestHeaders,
  name: string
): string | undefined {
  const normalized = name.toLowerCase();
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === normalized)?.[1];
  return Array.isArray(entry) ? entry[0] : entry;
}

class GatewayService {
  private readonly requestHandler = new GatewayHttpRequestHandler({
    getBrowserAutomationMcpIntegration: () => this.browserAutomationMcpIntegration,
    getConfig: () => this.config,
    getPlugin: () => this.plugin,
    getRuntimeConfigControlStatus: () => ({
      ...(this.runtimeConfigReloadError ? { lastError: this.runtimeConfigReloadError } : {}),
      revision: gatewayRuntimeConfigRevision(this.config)
    }),
    getStatus: () => ({
      coreEndpoint: this.status.coreEndpoint,
      coreManagedExternally: this.status.coreManagedExternally,
      endpoint: this.status.endpoint,
      state: this.status.state
    }),
    handleRawTraceSync: (request, response) => this.rawTraceSynchronizer.handle(request, response),
    handleBillingUsageSync: (request, response) => this.billingSynchronizer.handle(request, response),
    proxyRequest: (request, response, path, apiKey) => this.proxyRequest(request, response, path, apiKey),
    requestRuntimeConfigReload: (expectedRevision, forceRestart) => {
      this.schedulePersistedRuntimeConfigReload(expectedRevision, forceRestart);
    },
    replayContextArchive: (input) => this.requestPipeline.replayContextArchive(input)
  });

  private readonly requestPipeline = new GatewayRequestPipeline({
    getBrowserWebSearchMcpIntegration: () => this.browserWebSearchMcpIntegration,
    getConfig: () => this.config,
    getCoreAuthToken: () => this.coreAuthToken,
    getPlugin: () => this.plugin,
    getStatus: () => ({ coreEndpoint: this.status.coreEndpoint, endpoint: this.status.endpoint })
  });

  private browserAutomationMcpIntegration?: BrowserAutomationMcpIntegration;
  private browserWebSearchMcpIntegration?: BrowserWebSearchMcpIntegration;
  private readonly billingSynchronizer = new GatewayBillingSynchronizer({
    getConfig: () => this.config,
    getGlobalBillingConfig: () => pluginService.getCoreGatewayConfig().billing
  });
  private child?: ChildProcess;
  private coreRestartAttempts = 0;
  private coreRestartGeneration = 0;
  private coreRestartTimer?: NodeJS.Timeout;
  private coreRecovery?: Promise<GatewayStatus>;
  private config?: AppConfig;
  private coreAuthToken = "";
  private externalGatewayApiKey?: string;
  private plugin?: ClaudeCodeRouterPlugin;
  private readonly rawTraceSynchronizer = new RawTraceSynchronizer({
    allowStandaloneRequestLogs: () => {
      const config = this.config;
      return Boolean(config && shouldUseSingleGatewayRuntime(config));
    },
    getConfig: () => this.config
  });
  private readonly routeScriptRuntime = new RouteScriptRuntime();
  private runtimeConfigReloadError?: string;
  private runtimeConfigReloadQueue: Promise<void> = Promise.resolve();
  private server?: Server;
  private status: GatewayStatus = {
    coreEndpoint: "",
    endpoint: "",
    networkEndpoints: [],
    state: "stopped"
  };

  setBrowserWebSearchMcpIntegration(integration: BrowserWebSearchMcpIntegration): void {
    this.browserWebSearchMcpIntegration = integration;
  }

  setBrowserAutomationMcpIntegration(integration: BrowserAutomationMcpIntegration): void {
    this.browserAutomationMcpIntegration = integration;
  }

  async start(config: AppConfig): Promise<GatewayStatus> {
    this.cancelCoreRestart();
    await this.coreRecovery?.catch(() => undefined);
    return this.startGateway(config);
  }

  private async startGateway(config: AppConfig, recoveryGeneration?: number): Promise<GatewayStatus> {
    const coreHostError = loopbackCoreHostError(config.gateway.coreHost);
    if (coreHostError) {
      this.status = {
        ...this.getStatus(),
        lastError: coreHostError,
        state: "error"
      };
      return this.status;
    }
    await this.stopGateway({ nextConfig: config });
    if (recoveryGeneration !== undefined && recoveryGeneration !== this.coreRestartGeneration) return this.getStatus();
    this.config = config;
    const coreAuthToken = generateCoreGatewayAuthToken();
    const scriptValidationErrors = await this.routeScriptRuntime.prepare(config.Router.rules);
    this.plugin = new ClaudeCodeRouterPlugin(config, {
      scriptRuntime: this.routeScriptRuntime,
      scriptValidationErrors
    });
    this.status = {
      coreEndpoint: endpoint(config.gateway.coreHost, config.gateway.corePort),
      endpoint: endpoint(config.gateway.host, config.gateway.port),
      networkEndpoints: gatewayNetworkEndpoints(config.gateway.host, config.gateway.port),
      state: "starting"
    };

    try {
      await pluginService.start(config);
      const singleGatewayRuntime = shouldUseSingleGatewayRuntime(config);
      if (!singleGatewayRuntime && shouldRunGatewayRuntime(config) && config.gateway.enabled) {
        console.info(`[gateway] Using compatibility gateway server: ${singleGatewayRuntimeBlockers(config).join(", ") || "unknown blocker"}`);
      }
      const runtimeHost = singleGatewayRuntime ? config.gateway.host : config.gateway.coreHost;
      const runtimePort = singleGatewayRuntime ? config.gateway.port : config.gateway.corePort;
      this.status = {
        ...this.status,
        coreEndpoint: endpoint(runtimeHost, runtimePort)
      };
      mediaService.start(config, mediaToolsGatewayEndpoint(config), {
        authHeader: coreGatewayAuthHeader,
        authToken: coreAuthToken,
        baseUrl: this.status.coreEndpoint
      });
      const shouldRunServer = !singleGatewayRuntime &&
        (shouldRunUnifiedServer(config) || pluginService.hasGatewayRoutes() || config.mediaTools.enabled);
      const shouldRunGateway = shouldRunGatewayRuntime(config);
      if (shouldRunGateway && !hasAvailableGatewayModels(config)) {
        throw new Error(NO_AVAILABLE_GATEWAY_MODELS_MESSAGE);
      }
      if (!shouldRunServer && !shouldRunGateway) {
        await mediaService.stop();
        await pluginService.stop();
        await backendService.stopAll();
        this.coreAuthToken = "";
        this.status = {
          ...this.status,
          state: "stopped"
        };
        return this.status;
      }

      await this.rawTraceSynchronizer.start();
      if (shouldRunServer) {
        await this.listen(config);
      }
      if (this.server) {
        const proxyStatus = await proxyService.attach(config, this.server);
        if (proxyStatus.state === "error" && !config.gateway.enabled) {
          throw new Error(proxyStatus.lastError || "Proxy service failed to start.");
        }
      }

      if (shouldRunGateway) {
        await proxyService.refreshUpstreamProxyFromCurrentSystem();
        const upstreamProxyUrl = proxyService.getUpstreamProxyUrl("https") ?? await getSystemProxyUrlForProtocol("https", config);
        const coreGatewayConfig = await compileCoreGatewayConfig(
          config,
          this.rawTraceSynchronizer.token,
          this.billingSynchronizer.token,
          coreAuthToken,
          this.browserWebSearchMcpIntegration,
          upstreamProxyUrl,
          {
            publicGatewayMode: singleGatewayRuntime,
            runtimeHost,
            runtimePort
          }
        );
        await stopPreviousManagedCoreGateway(this.status.coreEndpoint);
        if (await isCoreGatewayHealthy(this.status.coreEndpoint)) {
          throw new Error(`Core gateway endpoint is already in use: ${this.status.coreEndpoint}`);
        }
        if (recoveryGeneration !== undefined && recoveryGeneration !== this.coreRestartGeneration) return this.getStatus();
        const runtimeId = randomUUID();
        const spawnedGateway = spawnGatewayProcess(
          withCoreRuntimeEndpoint(config, runtimeHost, runtimePort),
          coreGatewayConfig,
          upstreamProxyUrl,
          runtimeId,
          coreAuthToken
        );
        this.child = spawnedGateway.child;
        this.coreAuthToken = coreAuthToken;
        const managedChild = this.child;
        const onChildMessage = (message: unknown) => this.handleCoreGatewayMessage(managedChild, message);
        let markerWritePromise: Promise<void> | undefined;
        let startupFailure: Error | undefined;
        this.child.on("message", onChildMessage);
        this.child.stdout?.on("data", (chunk) => console.info(`[gateway] ${chunk.toString().trimEnd()}`));
        this.child.stderr?.on("data", (chunk) => console.warn(`[gateway] ${chunk.toString().trimEnd()}`));
        this.child.once("error", (error) => {
          startupFailure ??= new Error(`Core gateway failed to start: ${formatError(error)}`);
          void this.handleCoreGatewayTermination(managedChild, markerWritePromise, startupFailure.message);
        });
        this.child.once("exit", (code, signal) => {
          managedChild.off("message", onChildMessage);
          startupFailure ??= new Error(formatCoreGatewayChildExit(managedChild, code, signal));
          void this.handleCoreGatewayTermination(managedChild, markerWritePromise, startupFailure.message);
        });
        markerWritePromise = writeManagedCoreGatewayMarker(managedChild, runtimeId);
        await Promise.all([markerWritePromise, spawnedGateway.configAccepted]);
        assertManagedGatewayStartupContinues(managedChild, startupFailure);
        await waitForManagedCoreGatewayReady(this.status.coreEndpoint, runtimeId, managedChild);
        assertManagedGatewayStartupContinues(managedChild, startupFailure);
      }

      if (recoveryGeneration !== undefined && recoveryGeneration !== this.coreRestartGeneration) return this.getStatus();
      this.status = {
        ...this.status,
        coreManagedExternally: this.status.coreManagedExternally,
        gatewayManagedExternally: undefined,
        lastStartedAt: new Date().toISOString(),
        pid: this.child?.pid,
        state: "running"
      };
      this.runtimeConfigReloadError = undefined;
      return this.status;
    } catch (error) {
      if (recoveryGeneration !== undefined && recoveryGeneration !== this.coreRestartGeneration) return this.getStatus();
      await this.stopGateway();
      this.status = {
        ...this.status,
        lastError: formatError(error),
        state: "error"
      };
      return this.status;
    }
  }

  async ensureStarted(config: AppConfig): Promise<GatewayStatus> {
    const desiredEndpoint = endpoint(config.gateway.host, config.gateway.port);
    const currentStatus = this.getStatus();
    if (currentStatus.state === "running" && currentStatus.endpoint === desiredEndpoint) {
      if (currentStatus.gatewayManagedExternally) {
        const existingGateway = await probeExistingCcrGateway(config);
        if (existingGateway.state === "usable") {
          this.markExternalGatewayRunning(config, existingGateway.endpoint, existingGateway.apiKey);
          try {
            await this.reloadExternalGatewayConfig(config, false);
          } catch {
            return this.getStatus();
          }
          return this.getStatus();
        }
      }
      if (!currentStatus.gatewayManagedExternally) {
        await this.updateConfig(config);
        return this.getStatus();
      }
    }

    // A separately managed single runtime can exit without exposing its bind
    // error to this process. Reuse an authenticated gateway before spawning a
    // competing runtime instead of depending on an EADDRINUSE log message.
    let existingGateway = await probeExistingCcrGateway(config);
    if (existingGateway.state === "usable") {
      await this.stop({ nextConfig: config });
    } else {
      const status = await this.start(config);
      if (status.state !== "error" || !isAddressInUseMessage(status.lastError)) {
        return status;
      }
      existingGateway = await probeExistingCcrGateway(config);
      if (existingGateway.state !== "usable") {
        return status;
      }
    }

    this.markExternalGatewayRunning(config, existingGateway.endpoint, existingGateway.apiKey);
    try {
      await this.reloadExternalGatewayConfig(config, false);
    } catch {
      return this.getStatus();
    }
    return this.getStatus();
  }

  async restart(config: AppConfig): Promise<GatewayStatus> {
    if (this.status.gatewayManagedExternally) {
      await this.reloadExternalGatewayConfig(config, true);
      return this.getStatus();
    }
    return this.start(config);
  }

  async stop(options: GatewayStopOptions = {}): Promise<GatewayStatus> {
    this.cancelCoreRestart();
    // Recovery may have started resources before observing cancellation. Finish
    // that attempt before cleanup so it cannot recreate resources after stop.
    await this.coreRecovery?.catch(() => undefined);
    return this.stopGateway(options);
  }

  private async stopGateway(options: GatewayStopOptions = {}): Promise<GatewayStatus> {
    const child = this.child;
    const childCoreEndpoint = child ? this.status.coreEndpoint : "";
    this.child = undefined;
    setExternalLiveTokenRateSnapshot(coreGatewayLiveTokenRateSourceId);
    this.coreAuthToken = "";
    this.externalGatewayApiKey = undefined;
    if (child && !child.killed) {
      child.kill();
    }
    if (child) {
      await waitForCoreGatewayStop(childCoreEndpoint);
      await removeManagedCoreGatewayMarkerBestEffort();
    }

    const server = this.server;
    this.server = undefined;
    if (server) {
      await closeServer(server);
    }
    await this.rawTraceSynchronizer.stop();
    await this.routeScriptRuntime.close();
    await mediaService.stop();

    await proxyService.stop(options.proxyRestoreTimeoutMs);
    await pluginService.stop(options.nextConfig ? { nextConfig: options.nextConfig } : {});
    await backendService.stopAll();
    await this.browserWebSearchMcpIntegration?.stopBrowserWebSearchMcpServers().catch((error) => {
      console.warn(`[gateway] Failed to stop browser web search MCP: ${formatError(error)}`);
    });
    await this.browserAutomationMcpIntegration?.stopBrowserAutomationMcpServer().catch((error) => {
      console.warn(`[gateway] Failed to stop browser automation MCP: ${formatError(error)}`);
    });

    this.status = {
      ...this.status,
      coreManagedExternally: undefined,
      gatewayManagedExternally: undefined,
      pid: undefined,
      state: "stopped"
    };
    return this.getStatus();
  }

  getStatus(): GatewayStatus {
    return {
      ...this.status,
      networkEndpoints: this.config
        ? gatewayNetworkEndpoints(this.config.gateway.host, this.config.gateway.port)
        : this.status.networkEndpoints
    };
  }

  async updateConfig(config: AppConfig): Promise<void> {
    assertLoopbackCoreHost(config.gateway.coreHost);
    if (this.status.gatewayManagedExternally) {
      await this.reloadExternalGatewayConfig(config, false);
      return;
    }
    if (this.config && this.status.state === "running" &&
      shouldRestartGatewayForRuntimeConfigChange(this.config, config)) {
      await this.start(config);
      return;
    }

    const scriptValidationErrors = await this.routeScriptRuntime.prepare(config.Router.rules);
    const nextPlugin = new ClaudeCodeRouterPlugin(config, {
      scriptRuntime: this.routeScriptRuntime,
      scriptValidationErrors
    });
    this.config = config;
    this.plugin = nextPlugin;
    const singleGatewayRuntime = Boolean(this.child && !this.server && shouldRunGatewayRuntime(config));
    const runtimeCoreEndpoint = singleGatewayRuntime
      ? endpoint(config.gateway.host, config.gateway.port)
      : endpoint(config.gateway.coreHost, config.gateway.corePort);
    mediaService.updateConfig(config, mediaToolsGatewayEndpoint(config), {
      authHeader: coreGatewayAuthHeader,
      authToken: this.coreAuthToken,
      baseUrl: runtimeCoreEndpoint
    });
    proxyService.updateConfig(config);
    this.status = {
      ...this.status,
      coreEndpoint: runtimeCoreEndpoint,
      endpoint: endpoint(config.gateway.host, config.gateway.port),
      gatewayManagedExternally: undefined,
      networkEndpoints: gatewayNetworkEndpoints(config.gateway.host, config.gateway.port)
    };
    this.sendCoreGatewayLiveTokenRateConfig(config.trayShowTokenRate);
  }

  validateRouteScript(request: RouteScriptValidationRequest): Promise<RouteScriptValidationResult> {
    return this.routeScriptRuntime.validate(request.script);
  }

  async testRouteScript(config: AppConfig, request: RouteScriptTestRequest): Promise<RouteScriptTestResult> {
    const validation = await this.routeScriptRuntime.validate(request.script);
    if (!validation.ok) return { ...validation, matched: false };
    const rule: RouterRule = {
      enabled: true,
      id: "route-script-test",
      name: "Route script test",
      script: request.script,
      type: "script"
    };
    const testConfig: AppConfig = {
      ...config,
      Router: { ...config.Router, rules: [rule] }
    };
    const compiled = compileRouterConfig(testConfig);
    const compiledRule = compiled.rules[0];
    const routeRequest = {
      body: request.request.body,
      headers: request.request.headers ?? {},
      log: console,
      method: request.request.method ?? "POST",
      sessionId: request.request.sessionId,
      tokenCount: request.request.tokenCount ?? 0,
      url: request.request.url ?? "/v1/messages"
    };
    const context = buildRouteScriptInput(routeRequest, {
      profileId: routeScriptTestProfileId(config, routeRequest.headers)
    });
    const execution = await this.routeScriptRuntime.execute(rule.id, request.script, context, {
      circuitBreaker: false
    });
    if (execution.status !== "ok") {
      return {
        diagnostics: [{
          code: execution.status === "timeout" ? "script-timeout" : "script-runtime-error",
          message: execution.error ?? execution.status
        }],
        durationMs: execution.durationMs,
        matched: false,
        ok: false
      };
    }
    const normalized = normalizeRouteScriptResult({
      compiledRule,
      defaultFallback: compiled.fallback,
      modelRegistry: compiled.modelRegistry,
      value: execution.value
    });
    return {
      diagnostics: normalized.diagnostics.map((diagnostic) => ({ code: diagnostic.code, message: diagnostic.message })),
      durationMs: execution.durationMs,
      matched: normalized.matched,
      ok: normalized.diagnostics.length === 0,
      output: scriptResultPreview(execution.value)
    };
  }

  private async listen(config: AppConfig): Promise<void> {
    this.server = createServer((request, response) => {
      if (proxyService.shouldHandleHttpRequest(request)) {
        void proxyService.handleHttpRequest(request, response).catch((error) => {
          response.writeHead(502, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: { message: formatError(error) } }));
        });
        return;
      }

      void this.handleRequest(request, response).catch((error) => {
        response.writeHead(502, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: formatError(error) } }));
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(config.gateway.port, config.gateway.host, () => {
        this.server?.off("error", reject);
        resolve();
      });
    });
  }

  private async handleCoreGatewayTermination(
    child: ChildProcess,
    markerWritePromise: Promise<void> | undefined,
    message: string
  ): Promise<void> {
    await markerWritePromise?.catch(() => undefined);
    if (this.child !== child || this.status.state === "stopped") {
      return;
    }
    const wasRunning = this.status.state === "running";
    const generation = this.coreRestartGeneration;
    if (this.status.lastStartedAt && Date.now() - Date.parse(this.status.lastStartedAt) >= 60_000) {
      this.coreRestartAttempts = 0;
    }
    this.child = undefined;
    setExternalLiveTokenRateSnapshot(coreGatewayLiveTokenRateSourceId);
    this.coreAuthToken = "";
    await removeManagedCoreGatewayMarkerBestEffort();
    if (generation !== this.coreRestartGeneration) return;
    this.status = {
      ...this.status,
      coreManagedExternally: undefined,
      lastError: message,
      pid: undefined,
      state: "error"
    };
    if (wasRunning && this.config) this.scheduleCoreRestart(generation);
  }

  private cancelCoreRestart(): void {
    this.coreRestartGeneration += 1;
    this.coreRestartAttempts = 0;
    if (this.coreRestartTimer) clearTimeout(this.coreRestartTimer);
    this.coreRestartTimer = undefined;
  }

  private scheduleCoreRestart(generation: number): void {
    if (generation !== this.coreRestartGeneration || this.coreRestartTimer) return;
    const delayMs = Math.min(30_000, 1_000 * 2 ** Math.min(this.coreRestartAttempts++, 5));
    console.warn(`[gateway] Core gateway exited unexpectedly; restarting in ${delayMs}ms.`);
    this.coreRestartTimer = setTimeout(async () => {
      this.coreRestartTimer = undefined;
      if (generation !== this.coreRestartGeneration || !this.config) return;
      const recovery = this.startGateway(this.config, generation);
      this.coreRecovery = recovery;
      try {
        const status = await recovery;
        if (status.state === "error") this.scheduleCoreRestart(generation);
      } catch (error) {
        console.warn(`[gateway] Core gateway restart failed: ${formatError(error)}`);
        this.scheduleCoreRestart(generation);
      } finally {
        if (this.coreRecovery === recovery) this.coreRecovery = undefined;
      }
    }, delayMs);
  }

  private handleCoreGatewayMessage(child: ChildProcess, message: unknown): void {
    if (this.child !== child) {
      return;
    }
    if (isLiveTokenRateSnapshotMessage(message)) {
      setExternalLiveTokenRateSnapshot(coreGatewayLiveTokenRateSourceId, {
        activeRequests: message.activeRequests,
        tokensPerSecond: message.tokensPerSecond
      });
      return;
    }
    if (isStreamMetricsMessage(message)) {
      const singleRuntime = Boolean(this.config && shouldUseSingleGatewayRuntime(this.config));
      enqueueGatewayRequestLogFromRawTrace({
        requestId: singleRuntime ? message.requestId : message.clientRequestId ?? message.requestId,
        streamMetrics: message.streamMetrics
      });
      return;
    }
    if (isRuntimeConfigReloadMessage(message)) {
      this.schedulePersistedRuntimeConfigReload(message.configRevision, message.forceRestart === true);
    }
  }

  private sendCoreGatewayLiveTokenRateConfig(enabled: boolean): void {
    if (!this.child?.connected || !this.child.send) {
      return;
    }
    try {
      this.child.send({
        enabled,
        protocolVersion: 1,
        type: ccrLiveTokenRateConfigMessageType
      });
    } catch {
      // The runtime may exit between the connected check and send().
    }
  }

  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    return this.requestHandler.handleRequest(request, response);
  }

  private async proxyRequest(request: IncomingMessage, response: ServerResponse, path: string, apiKey?: ApiKeyConfig): Promise<void> {
    return this.requestPipeline.proxyRequest(request, response, path, apiKey);
  }

  private async reloadExternalGatewayConfig(config: AppConfig, forceRestart: boolean): Promise<void> {
    const currentEndpoint = this.status.endpoint || endpoint(config.gateway.host, config.gateway.port);
    try {
      const externalGateway = await reloadExistingCcrGatewayConfig(
        currentEndpoint,
        config,
        this.externalGatewayApiKey,
        { forceRestart }
      );
      this.markExternalGatewayRunning(config, externalGateway.endpoint, externalGateway.apiKey);
    } catch (error) {
      const message = `Failed to update the externally managed CCR gateway: ${formatError(error)}`;
      this.status = {
        ...this.status,
        lastError: message,
        state: "error"
      };
      throw new Error(message, { cause: error });
    }
  }

  private schedulePersistedRuntimeConfigReload(expectedRevision: string, forceRestart: boolean): void {
    this.runtimeConfigReloadError = undefined;
    this.runtimeConfigReloadQueue = this.runtimeConfigReloadQueue.then(
      () => this.reloadPersistedRuntimeConfig(expectedRevision, forceRestart),
      () => this.reloadPersistedRuntimeConfig(expectedRevision, forceRestart)
    );
  }

  private async reloadPersistedRuntimeConfig(expectedRevision: string, forceRestart: boolean): Promise<void> {
    try {
      const nextConfig = await loadAppConfig();
      const actualRevision = gatewayRuntimeConfigRevision(nextConfig);
      if (actualRevision !== expectedRevision) {
        throw new Error(`Persisted configuration revision ${actualRevision || "(missing)"} does not match the requested revision ${expectedRevision}.`);
      }
      const restartRequired = forceRestart || !this.config ||
        shouldRestartGatewayForRuntimeConfigChange(this.config, nextConfig);
      if (restartRequired) {
        const status = await this.start(nextConfig);
        if (status.state === "error") {
          throw new Error(status.lastError || "CCR gateway failed to restart with the updated configuration.");
        }
      } else {
        await this.updateConfig(nextConfig);
      }
      this.runtimeConfigReloadError = undefined;
    } catch (error) {
      this.runtimeConfigReloadError = formatError(error);
      console.error(`[gateway] Failed to reload persisted runtime configuration: ${this.runtimeConfigReloadError}`);
    }
  }

  private markExternalGatewayRunning(config: AppConfig, externalEndpoint: string, apiKey?: string): void {
    this.config = config;
    this.child = undefined;
    this.server = undefined;
    this.coreAuthToken = "";
    setExternalLiveTokenRateSnapshot(coreGatewayLiveTokenRateSourceId);
    this.externalGatewayApiKey = apiKey;
    this.status = {
      coreEndpoint: endpoint(config.gateway.coreHost, config.gateway.corePort),
      endpoint: externalEndpoint,
      gatewayManagedExternally: true,
      networkEndpoints: gatewayNetworkEndpoints(config.gateway.host, config.gateway.port),
      state: "running"
    };
  }

}

function assertManagedGatewayStartupContinues(child: ChildProcess, startupFailure: Error | undefined): void {
  if (startupFailure || child.exitCode !== null || child.signalCode !== null || child.killed) {
    throw startupFailure ?? new Error(formatCoreGatewayChildExit(child));
  }
}

async function removeManagedCoreGatewayMarkerBestEffort(): Promise<void> {
  await removeManagedCoreGatewayMarker().catch((error) => {
    console.warn(`[gateway] Failed to remove gateway runtime marker: ${formatError(error)}`);
  });
}

function shouldUseSingleGatewayRuntime(config: AppConfig): boolean {
  return singleGatewayRuntimeBlockers(config).length === 0;
}

function singleGatewayRuntimeBlockers(config: AppConfig, options: SingleGatewayRuntimeBlockerOptions = {}): string[] {
  const blockers: string[] = [];
  if (!shouldRunGatewayRuntime(config)) blockers.push("gateway-runtime-disabled");
  if (!config.gateway.enabled) blockers.push("public-gateway-disabled");
  if (!(options.gatewayRuntimeSupportsRouterPlugin ?? gatewayRuntimeSupportsRouterPlugin)()) {
    blockers.push("core-runtime-missing-router-plugin-support");
  }
  blockers.push(...unifiedServerFallbackFeatureBlockers(config));
  if (hasActiveRouterFallback(config)) blockers.push("router-fallback");
  if (config.mediaTools.enabled) blockers.push("media-tools");
  if (browserAutomationMcpEnabled(config)) blockers.push("browser-automation-mcp");
  if ((options.hasGatewayRoutes ?? (() => pluginService.hasGatewayRoutes()))()) blockers.push("plugin-gateway-routes");
  if ((options.hasGatewayRequestTransforms ?? (() => pluginService.hasGatewayRequestTransforms({ includeBuiltIns: false })))()) {
    blockers.push("plugin-gateway-request-transforms");
  }
  if (hasApiKeyLimits(config)) blockers.push("api-key-limits");
  return blockers;
}

function unifiedServerFallbackFeatureBlockers(config: AppConfig): string[] {
  return [
    config.proxy.enabled ? "proxy" : undefined,
    config.proxy.captureNetwork ? "network-capture" : undefined,
    config.contextArchive.enabled ? "context-archive" : undefined
  ].filter((blocker): blocker is string => Boolean(blocker));
}

function hasActiveRouterFallback(config: AppConfig): boolean {
  return routerFallbackRequiresWrapper(config.Router.fallback) ||
    (config.Router.rules ?? []).some((rule) =>
      rule.enabled && routerFallbackRequiresWrapper(rule.fallback)
    ) ||
    (config.profile?.enabled !== false && (config.profile?.profiles ?? []).some((profile) =>
      profile.enabled &&
      profile.routing?.enabled !== false &&
      (profile.routing?.rules ?? []).some((rule) =>
        rule.enabled && routerFallbackRequiresWrapper(rule.fallback)
      )
    ));
}

function routerFallbackRequiresWrapper(fallback: AppConfig["Router"]["fallback"] | undefined): boolean {
  if (!fallback || fallback.mode === "off") {
    return false;
  }
  if (fallback.mode === "retry") {
    return fallback.retryCount > 0;
  }
  return fallback.models.some((model) => model.trim());
}

function hasApiKeyLimits(config: AppConfig): boolean {
  return configuredApiKeysFromConfig(config).some((apiKey) =>
    apiKey.limits && Object.keys(apiKey.limits).length > 0
  );
}

function configuredApiKeysFromConfig(config: AppConfig): ApiKeyConfig[] {
  return [
    ...(Array.isArray(config.APIKEYS) ? config.APIKEYS : []),
    ...(config.APIKEY ? [{ createdAt: new Date(0).toISOString(), id: "legacy", key: config.APIKEY }] : [])
  ];
}

function isRuntimeConfigReloadMessage(message: unknown): message is { configRevision: string; forceRestart?: boolean } {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return false;
  }
  const record = message as Record<string, unknown>;
  return record.type === ccrRuntimeConfigReloadMessageType &&
    record.protocolVersion === 1 &&
    typeof record.configRevision === "string" &&
    /^[a-f0-9]{64}$/i.test(record.configRevision) &&
    (record.forceRestart === undefined || typeof record.forceRestart === "boolean");
}

function isLiveTokenRateSnapshotMessage(
  message: unknown
): message is { activeRequests: number; tokensPerSecond: number } {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return false;
  }
  const record = message as Record<string, unknown>;
  return record.type === ccrLiveTokenRateSnapshotMessageType &&
    record.protocolVersion === 1 &&
    typeof record.activeRequests === "number" && Number.isFinite(record.activeRequests) &&
    typeof record.tokensPerSecond === "number" && Number.isFinite(record.tokensPerSecond);
}

function isStreamMetricsMessage(message: unknown): message is CcrStreamMetricsMessage {
  if (!message || typeof message !== "object" || Array.isArray(message)) return false;
  const record = message as Record<string, unknown>;
  if (record.type !== ccrStreamMetricsMessageType || record.protocolVersion !== 1 ||
    typeof record.requestId !== "string" || !record.requestId.trim() || record.requestId.length > 256 ||
    (record.clientRequestId !== undefined && (typeof record.clientRequestId !== "string" ||
      !record.clientRequestId.trim() || record.clientRequestId.length > 256)) ||
    !record.streamMetrics || typeof record.streamMetrics !== "object" || Array.isArray(record.streamMetrics)) return false;
  const metrics = record.streamMetrics as Record<string, unknown>;
  const optionalNumbers = [metrics.activeOutputMs, metrics.maxInterEventGapMs, metrics.p95InterEventGapMs,
    metrics.responseHeadersMs, metrics.tailMs, metrics.timeToFirstSignalMs, metrics.timeToFirstTextMs,
    metrics.upstreamTimeToFirstSignalMs];
  const statuses: RequestStreamMetrics["sampleStatus"][] = ["complete", "partial", "usage_missing",
    "insufficient_tokens", "unsupported_protocol", "hidden_reasoning", "batched_output"];
  return typeof metrics.estimatedOutputTokens === "number" && Number.isFinite(metrics.estimatedOutputTokens) &&
    metrics.estimatedOutputTokens >= 0 && optionalNumbers.every((value) => value === undefined ||
      (typeof value === "number" && Number.isFinite(value) && value >= 0)) &&
    typeof metrics.reasoningObserved === "boolean" && typeof metrics.textObserved === "boolean" &&
    typeof metrics.toolObserved === "boolean" &&
    statuses.includes(metrics.sampleStatus as RequestStreamMetrics["sampleStatus"]);
}

function withCoreRuntimeEndpoint(config: AppConfig, host: string, port: number): AppConfig {
  return {
    ...config,
    gateway: {
      ...config.gateway,
      coreHost: host,
      corePort: port
    }
  };
}

export const gatewayService = new GatewayService();

export function singleGatewayRuntimeBlockersForTest(
  config: AppConfig,
  options: SingleGatewayRuntimeBlockerOptions = {}
): string[] {
  return singleGatewayRuntimeBlockers(config, options);
}
