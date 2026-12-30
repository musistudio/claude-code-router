import { logApiKeyName, nativeObservations, reportRoute, routeSelection } from "../core-runtime/restai-observation";
import { catalogClient } from "@miwu/core/contracts/agent-catalog";
import { profileConnections } from "@miwu/core/profiles/connection-status";
import { hookContext } from "../core-runtime/restai-lifecycle";
import { RestaiUpload, UploadError } from "../core-runtime/restai-upload";
import { resolveUsageModelAttribution } from "@miwu/core/usage/model-attribution";
import { type RestaiDispatch } from "@miwu/core/gateway/core-runtime/restai";
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { ApiKeyConfig, AppConfig, RequestRouteTraceChange, RequestStreamMetrics } from "@miwu/core/contracts/app";
import {
  createSseErrorDetector,
  markGatewayRequestLogDropped,
  recordGatewayRequestLog
} from "@miwu/core/observability/request-log-store";
import { requestLogRequestedModel, requestLogResponseModel } from "@miwu/core/observability/request-log-model";
import { recordGatewayUsageCapture, type UsageCaptureInput } from "@miwu/core/usage/store";
import { MiwuPlugin } from "@miwu/core/gateway/miwu-plugin";
import {
  codexCompactResponseStream,
  contextArchiveHandoffResponseStream,
  failContextArchiveRequest,
  finalizeContextArchiveRequest,
  prepareContextArchiveRequest,
  type ContextArchiveRecord,
  type ContextArchiveReplayInput,
  type ContextArchiveReplayResult
} from "@miwu/core/gateway/context-archive";
import {
  prepareCodexCompactCompatRequest,
  prepareContextArchiveToolContinuationRequest,
  resolveContextArchiveToolContinuation
} from "@miwu/core/gateway/features/context-archive-continuation";
import { isCodexResponsesCompactPath, type ContextArchiveResponseMode } from "@miwu/core/gateway/context-archive/protocol";
import { adaptRouteRequestBody, restoreRouteRequestBody } from "@miwu/core/routing/protocol-adapter";
import { reserveApiKeyLimits } from "@miwu/core/gateway/auth/api-key-authorizer";
import { recordProviderCredentialOutcome } from "@miwu/core/providers/credential-pool";
import { codexApplyPatchBridgeResponseStream, prepareCodexApplyPatchBridgeRequest } from "@miwu/core/gateway/features/codex-patch-bridge";
import { codexMultiAgentBridgeResponseStream, prepareCodexMultiAgentBridgeRequest } from "@miwu/core/gateway/features/codex-multi-agent-bridge";
import { rewriteAnthropicMessageStartModelStream, shouldRewriteAnthropicMessageStartModel } from "@miwu/core/gateway/features/anthropic-response-model";
import { prepareCursorOpenAICompatChatBody } from "@miwu/core/gateway/features/cursor-compat";
import { filteredResponseHeaders, formatError, formatUpstreamErrorForLog, forwardHeaders, inferGatewayClient, readRequestBody, sendJson, shouldCaptureGatewayUsage, shouldSendBody, stripLocalGatewayAuthHeaders } from "@miwu/core/gateway/http/io";
import { appendAggregateErrorAttemptSummary, shouldBufferAggregateErrorBody } from "@miwu/core/gateway/http/error-detail";
import { parseJsonObjectSafe, serializeJsonBody, takeJsonObject } from "@miwu/core/gateway/http/body";
import { createGatewayModelsResponse, prepareClaudeAppDiscoveredModelRequest, prepareClaudeCodeDiscoveredModelRequest, shouldServeGatewayModelsResponse } from "@miwu/core/gateway/features/model-discovery";
import { providerProtocolForClientProtocol, resolveProviderLogName, resolveResponseProviderProtocol, sanitizeHeaderValue } from "@miwu/core/providers/runtime-topology";
import { createBodySampler, requestLogSampled, shouldRecordRequestLogs } from "@miwu/core/observability/raw-trace-sync";
import { RequestRouteTraceRecorder } from "@miwu/core/observability/route-trace";
import { safeLogHeaders } from "@miwu/core/observability/sensitive-headers";
import { coreGatewayUsageAttributionConfig } from "@miwu/core/gateway/core-runtime/config-compiler";
import { providerModelPricingForUsage } from "@miwu/core/models/pricing-service";
import { clientClosedRequestStatusCode, clientDisconnectMessage, resolveStreamRequestLogOutcome, UpstreamRequestError } from "@miwu/core/gateway/internal/shared";
import type { BrowserWebSearchMcpIntegration, BrowserWebSearchProtocolRecord, UpstreamFetchResult } from "@miwu/core/gateway/internal/shared";
import { cancelResponseBody, destroyResponseStreams, fetchUpstreamWithFallback, mergeFallbackResponseHeaders, rewriteCapabilityResponseHeaders, uniqueStreams, upstreamResponseHeaders } from "@miwu/core/gateway/upstream/executor";
import { terminalErrorFrame } from "@miwu/core/gateway/request/sse-terminal";
import { requestProtocolForPath, shouldApplyGatewayRouting } from "@miwu/core/routing/protocol-endpoints";
import { modelRegistryForConfig } from "@miwu/core/routing/model-registry";
import { createClaudeCodeWebSearchContinuationContext, createHostedWebSearchProtocolContext, hostedWebSearchProtocolResponseStream, hostedWebSearchUnavailableMessage, prepareClaudeCodeWebSearchContinuationRequestBody, prepareHostedWebSearchProtocolRequestBody, selectClaudeCodeWebSearchContinuationRecords, selectHostedWebSearchProtocolRecords } from "@miwu/core/gateway/features/hosted-web-search/index";
import { profileDeniedModel, profileAllowedRouteFallback, profileForApiKey } from "@miwu/core/profiles/model-allowlist";
import { pluginService } from "@miwu/core/plugins/service";
import { finalizeOpenRouterDiscountProviderRouterSelection } from "@miwu/core/plugins/built-ins/openrouter-discount-provider-router";
import {
  miwuRouteHeaderNames,
  miwuRouteDiagnosticsHeader,
  miwuRouteReasonHeader,
  miwuRouteSourceHeader,
  miwuRoutedModelHeader,
} from "@miwu/core/gateway/core-runtime/router-plugin-contract";
import { combineStreamExperienceMetrics, createStreamExperienceMeter, monotonicNowMs } from "@miwu/core/observability/stream-experience";

export type GatewayRequestPipelineDependencies = {
  getBrowserWebSearchMcpIntegration: () => BrowserWebSearchMcpIntegration | undefined;
  getConfig: () => AppConfig | undefined;
  getCoreAuthToken: () => string;
  getRestai?: () => RestaiDispatch | undefined;
  getPlugin: () => MiwuPlugin | undefined;
  getStatus: () => { coreEndpoint: string; endpoint: string };
};

function reportedRouteChange(
  scope: RequestRouteTraceChange["scope"],
  path: string,
  before: unknown,
  after: unknown
): RequestRouteTraceChange | undefined {
  if (Object.is(before, after)) {
    return undefined;
  }
  return {
    ...(after === undefined ? {} : { after }),
    ...(before === undefined ? {} : { before }),
    operation: before === undefined ? "add" : after === undefined ? "remove" : "replace",
    path,
    scope
  };
}

function isReportedRouteChange(change: RequestRouteTraceChange | undefined): change is RequestRouteTraceChange {
  return change !== undefined;
}

/**
 * The transport phase already classified by `formatUpstreamErrorForLog`, read
 * back from its own structured field rather than re-inferring it here. The
 * result is a diagnostics token, never source text: an unreadable field yields
 * `undefined` and the client falls back to the generic sentence.
 */
function upstreamTransportCode(detail: string): string | undefined {
  return /(?:^|[;\s])phase=([a-z_]+)(?:[;\]]|$)/.exec(detail)?.[1];
}

function stripUntrustedMiwuRouteHeaders(headers: Record<string, string>): RequestRouteTraceChange[] {
  const changes: RequestRouteTraceChange[] = [];
  for (const headerName of miwuRouteHeaderNames) {
    const previous = headers[headerName];
    if (previous === undefined) {
      continue;
    }
    delete headers[headerName];
    changes.push({
      before: previous,
      operation: "remove",
      path: `/headers/${headerName}`,
      scope: "headers"
    });
  }
  return changes;
}

function methodIsClaudeMessages(request: IncomingMessage, path: string) {
  return request.method === "POST" && path === "/v1/messages" && !request.headers.origin &&
    !request.headers.forwarded && !request.headers["x-forwarded-for"] &&
    /\bclaude(?:-cli|-code| code)\b/i.test(request.headers["user-agent"] ?? "");
}

export class GatewayRequestPipeline {
  constructor(private readonly dependencies: GatewayRequestPipelineDependencies) {}

  private get browserWebSearchMcpIntegration() { return this.dependencies.getBrowserWebSearchMcpIntegration(); }
  private get config() { return this.dependencies.getConfig(); }
  private get coreAuthToken() { return this.dependencies.getCoreAuthToken(); }
  private get plugin() { return this.dependencies.getPlugin(); }
  private get status() { return this.dependencies.getStatus(); }

  async proxyRequest(request: IncomingMessage, response: ServerResponse, path: string, apiKey?: ApiKeyConfig): Promise<void> {
      if (!this.config || !this.plugin) {
        sendJson(response, 503, { error: { message: "Gateway service is not configured." } });
        return;
      }
      const activeConfig = this.config;
      let restai = this.dependencies.getRestai?.();
      // The gateway bridge restores the authenticated original peer. A
      // forwarded header or caller-supplied route flag must not grant access.
      const authenticatedProfile = profileForApiKey(activeConfig, apiKey);
      if (restai && authenticatedProfile?.agent === "antigravity") restai = { ...restai, antigravity: true };
      const connectionSession = profileConnections;
      const peer = request.socket?.remoteAddress;
      if (restai && apiKey && (!authenticatedProfile || authenticatedProfile.agent === "claude-code") &&
          (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1") &&
          methodIsClaudeMessages(request, path)) restai = { ...restai, localClaude: true };

      let method = request.method ?? "GET";
      const requestStartedAtMonoMs = monotonicNowMs();
      const startedAt = Date.now();
      const startedAtIso = new Date(startedAt).toISOString();
      const observationId = restai && nativeObservations.get(request);
      const apiKeyName = authenticatedProfile?.name?.trim() || logApiKeyName(apiKey);
      let selection = routeSelection(authenticatedProfile);
      if (apiKey) reportRoute(request, response, selection, apiKeyName);
      const requestId = observationId ?? randomUUID();
      try {
        const upload = restai && await RestaiUpload.read(request, path);
        if (restai && upload) restai = { ...restai, upload };
      } catch (error) {
        if (!(error instanceof UploadError)) throw error;
        request.resume();
        sendJson(response, error.status, { error: { message: error.message } });
        return;
      }
      let requestBody = restai?.upload ? Buffer.from(JSON.stringify(restai.upload.fields)) : await readRequestBody(request);
      // Enter the regular routing, profile, quota and accounting pipeline with
      // the legacy SDK's standard Responses representation.
      const sourceAdapter = !restai?.upload && await restai?.plugins?.lifecycle.source(request, path, requestBody);
      if (sourceAdapter) {
        requestBody = Buffer.from(JSON.stringify(sourceAdapter.standardRequest));
        path = "/v1/responses";
        method = "POST";
      }
      const requestedModel = requestLogRequestedModel(requestBody, path);
      // Only an authenticated inference call counts. Discovery, token counting
      // and client-supplied profile headers cannot verify an installation.
      const observed = authenticatedProfile && shouldApplyGatewayRouting(method, path)
        ? connectionSession?.receive(authenticatedProfile, "http") : undefined;
      if (observed) {
        response.once("finish", () => { observed.statusCode = response.statusCode; });
        response.once("close", () => { observed.statusCode ??= clientClosedRequestStatusCode; });
      }
      const requestUrl = new URL(request.url || path, this.status.endpoint || "http://127.0.0.1").toString();
      const routeTrace = !observationId && shouldRecordRequestLogs(this.config)
        ? new RequestRouteTraceRecorder(startedAt)
        : undefined;
      routeTrace?.captureIngress();
      const agentHeaders = routeTrace && safeLogHeaders(request.headers);
      if (restai && routeTrace) restai = { ...restai, headerLog: {} };
      const headerNormalizationStartedAt = Date.now();
      const headers = forwardHeaders(request.headers);
      const strippedMiwuRouteHeaderChanges = stripUntrustedMiwuRouteHeaders(headers);
      const previousAuthorization = headers.authorization;
      const previousApiKey = headers["x-api-key"];
      const previousLegacyApiKey = headers["api-key"];
      const previousAuthApiKeyId = headers["x-auth-api-key-id"];
      const previousAuthSub = headers["x-auth-sub"];
      const previousClientRequestId = headers["x-client-request-id"];
      if (apiKey) {
        stripLocalGatewayAuthHeaders(headers);
        headers["x-auth-api-key-id"] = apiKey.id;
        headers["x-auth-sub"] = apiKey.id;
      } else {
        delete headers["x-auth-api-key-id"];
        delete headers["x-auth-sub"];
      }
      headers["x-client-request-id"] = requestId;
      routeTrace?.capture({
        changes: [
          ...strippedMiwuRouteHeaderChanges,
          ...(apiKey ? [
            reportedRouteChange("headers", "/headers/authorization", previousAuthorization, undefined),
            reportedRouteChange("headers", "/headers/x-api-key", previousApiKey, undefined),
            reportedRouteChange("headers", "/headers/api-key", previousLegacyApiKey, undefined),
            reportedRouteChange("headers", "/headers/x-auth-api-key-id", previousAuthApiKeyId, apiKey.id),
            reportedRouteChange("headers", "/headers/x-auth-sub", previousAuthSub, apiKey.id)
          ] : []),
          reportedRouteChange("headers", "/headers/x-client-request-id", previousClientRequestId, requestId)
        ].filter(isReportedRouteChange),
        durationMs: Date.now() - headerNormalizationStartedAt,
        kind: "mutation",
        name: "gateway.header-normalization",
        phase: "ingress",
        startedAtMs: headerNormalizationStartedAt
      });
      const client = (authenticatedProfile && catalogClient(authenticatedProfile.agent)?.name) ?? inferGatewayClient(apiKey, request.headers);
      if (restai && observationId) restai = { ...restai, observation: { id: observationId, client, requested: requestedModel } };
      const cursorCompatStartedAt = Date.now();
      const cursorCompatPreparation = prepareCursorOpenAICompatChatBody(this.config, client, method, path, requestBody);
      if (cursorCompatPreparation) {
        headers["x-miwu-cursor-openai-compat"] = sanitizeHeaderValue(cursorCompatPreparation.diagnostic);
      }
      let bodyToForward: Buffer | undefined = cursorCompatPreparation?.body ?? requestBody;
      if (cursorCompatPreparation) {
        routeTrace?.capture({
          changes: [
            { operation: "replace", path: "/body", scope: "body" },
            { after: headers["x-miwu-cursor-openai-compat"], operation: "add", path: "/headers/x-miwu-cursor-openai-compat", scope: "headers" }
          ],
          durationMs: Date.now() - cursorCompatStartedAt,
          kind: "mutation",
          name: "compatibility.cursor-openai",
          phase: "compatibility",
          startedAtMs: cursorCompatStartedAt
        });
      }
      let routeFallback = this.config.Router.fallback;
      let routedModel: string | undefined;
      let routedSessionId: string | undefined;
      let routedTokenCount: number | undefined;
      let codexApplyPatchBridgeActive = false;
      let codexMultiAgentBridgeActive = false;
      const pluginResponseHeaders = new Headers();
      let openRouterDiscountSelectionFinalized = false;
      let openRouterDiscountUsedMiwuFallback = false;
      const finalizeOpenRouterDiscountSelection = (ok: boolean) => {
        if (openRouterDiscountSelectionFinalized) {
          return;
        }
        openRouterDiscountSelectionFinalized = true;
        finalizeOpenRouterDiscountProviderRouterSelection(requestId, {
          ok,
          routedModel,
          usedMiwuFallback: openRouterDiscountUsedMiwuFallback
        });
      };
      const claudeModelRewriteStartedAt = Date.now();
      const claudeModelRewrite = prepareClaudeCodeDiscoveredModelRequest(this.config, request.headers, method, path, bodyToForward);
      if (claudeModelRewrite) {
        headers["x-miwu-claude-model-discovery"] = sanitizeHeaderValue(claudeModelRewrite.diagnostic);
        bodyToForward = claudeModelRewrite.body;
        routeTrace?.capture({
          changes: [
            { operation: "replace", path: "/body/model", scope: "body" },
            { after: headers["x-miwu-claude-model-discovery"], operation: "add", path: "/headers/x-miwu-claude-model-discovery", scope: "headers" }
          ],
          durationMs: Date.now() - claudeModelRewriteStartedAt,
          kind: "mutation",
          name: "model-discovery.claude-code",
          phase: "compatibility",
          startedAtMs: claudeModelRewriteStartedAt
        });
      }
      const claudeAppModelRewriteStartedAt = Date.now();
      const claudeAppModelRewrite = prepareClaudeAppDiscoveredModelRequest(this.config, method, path, bodyToForward, {
        profile: authenticatedProfile
      });
      if (claudeAppModelRewrite) {
        headers["x-miwu-claude-app-model-rewrite"] = sanitizeHeaderValue(claudeAppModelRewrite.diagnostic);
        bodyToForward = claudeAppModelRewrite.body;
        routedModel = claudeAppModelRewrite.routedModel;
        routeTrace?.capture({
          changes: [
            { after: routedModel, operation: "replace", path: "/body/model", scope: "body" },
            { after: headers["x-miwu-claude-app-model-rewrite"], operation: "add", path: "/headers/x-miwu-claude-app-model-rewrite", scope: "headers" }
          ],
          durationMs: Date.now() - claudeAppModelRewriteStartedAt,
          kind: "mutation",
          name: "model-discovery.claude-app",
          phase: "compatibility",
          startedAtMs: claudeAppModelRewriteStartedAt,
          target: routedModel ? { model: routedModel } : undefined
        });
      }
      const modelBeforeRouting = requestLogRequestedModel(bodyToForward ?? requestBody, path);
      const usageAttributionConfig = coreGatewayUsageAttributionConfig(this.config);
      const recordUsage = (input: Omit<UsageCaptureInput, "config">) => {
        restai?.plugins?.lifecycle.billing(input);
        if (observationId) return;
        void recordGatewayUsageCapture({ ...input, config: usageAttributionConfig, globalBilling: restai?.plugins?.billing });
      };
      const upstreamAbortController = new AbortController();
      let clientDisconnected = false;
      let responseCompleted = false;
      let onClientDisconnect: (() => void) | undefined;
      let onResponseFinish: (() => void) | undefined;
      let streamMetrics: RequestStreamMetrics | undefined;
      const handleClientDisconnect = () => {
        if (responseCompleted || response.writableEnded) {
          return;
        }
        if (!clientDisconnected) {
          clientDisconnected = true;
          upstreamAbortController.abort(new Error(clientDisconnectMessage));
        }
        onClientDisconnect?.();
      };

      response.once("finish", () => {
        responseCompleted = true;
        onResponseFinish?.();
      });
      response.once("close", handleClientDisconnect);
      response.on("error", () => {
        // Client-side write failures (EPIPE / ECONNRESET when the client closes
        // mid-stream, common during tool execution) must not crash the main
        // process as an Uncaught Exception. Swallow them here; the close handler
        // above already records the disconnect via writeStreamLog.
        handleClientDisconnect();
      });

      const writeRequestLog = (
        statusCode: number,
        responseHeaders: Headers,
        responseBodyText = "",
        responseBodyTruncated = false,
        error?: string,
        responseBodySizeBytes = Buffer.byteLength(responseBodyText)
      ) => {
        const config = this.config;
        if (observationId || !config || !shouldRecordRequestLogs(config)) {
          return;
        }
        const successful = statusCode >= 200 && statusCode < 400 && !error;
        const successSampleRate = config.observability.requestLogSuccessSampleRate ?? 1;
        if (successful && !requestLogSampled(requestId, successSampleRate)) {
          markGatewayRequestLogDropped(requestId, "sampled");
          restai?.plugins?.finishTrace(requestId, false);
          return;
        }
        const bodyCapture = config.observability.requestLogBodyCapture ?? "none";
        const captureBody = bodyCapture === "all" || (bodyCapture === "errors" && !successful);
        const trace = routeTrace?.finish({ captureBodyValues: captureBody, selection });
        const outbound = restai?.headerLog?.upstream;
        if (trace && outbound) {
          const bodySizeBytes = Number(outbound["content-length"]) || 0;
          trace.finalSnapshot = {
            method, url: path, bodySizeBytes, bodyTruncated: bodySizeBytes > 0,
            headers: safeLogHeaders(outbound), headerSource: "upstream"
          };
        }
        const admission = recordGatewayRequestLog({
          apiKeyName,
          agentAnalysis: config.observability.requestLogs,
          bodyCapturePolicy: bodyCapture,
          captureBody,
          client,
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAt,
          error,
          fallbackModel: routedModel,
          maxBodyBytes: config.observability.requestLogMaxBodyBytes,
          method,
          model: routedModel,
          path,
          providerName: resolveProviderLogName(responseHeaders, config, routedModel),
          pricing: providerModelPricingForUsage(
            config,
            resolveProviderLogName(responseHeaders, config, routedModel),
            resolveUsageModelAttribution(usageAttributionConfig, routedModel).model ?? routedModel,
            resolveResponseProviderProtocol(responseHeaders, config), restai?.plugins?.billing
          ),
          providerProtocol: resolveResponseProviderProtocol(responseHeaders, this.config),
          requestedModel,
          requestBody: shouldSendBody(method) ? bodyToForward ?? Buffer.alloc(0) : Buffer.alloc(0),
          requestHeaders: agentHeaders ?? headers,
          requestId,
          resolvedModel: routedModel,
          routeTrace: trace,
          streamMetrics,
          responseBodyText,
          responseBodySizeBytes,
          responseBodyTruncated,
          responseHeaders,
          responseModel: requestLogResponseModel(responseBodyText),
          startedAt: startedAtIso,
          statusCode,
          url: requestUrl
        });
        restai?.plugins?.finishTrace(requestId, admission.accepted);
      };

      const shouldCaptureUsage = shouldCaptureGatewayUsage(method, path);
      if (shouldServeGatewayModelsResponse(method, path)) {
        if (!reserveApiKeyLimits(apiKey, request, response, bodyToForward)) {
          return;
        }
        const responseText = `${JSON.stringify(createGatewayModelsResponse(this.config, request.headers, apiKey))}\n`;
        const modelHeaders = new Headers({
          "cache-control": "no-store, max-age=0",
          "content-length": String(Buffer.byteLength(responseText)),
          "content-type": "application/json; charset=utf-8",
          "expires": "0",
          "pragma": "no-cache"
        });
        response.writeHead(200, Object.fromEntries(filteredResponseHeaders(modelHeaders)));
        response.end(responseText);
        return;
      }

      const lifecycle = restai?.plugins?.lifecycle;
      let pluginFallback: string[] = [];
      if (lifecycle?.routesRequests && bodyToForward?.length) {
        const payload = parseJsonObjectSafe(bodyToForward);
        if (payload) {
          const context = hookContext(method, path, headers, payload);
          bodyToForward = serializeJsonBody(await lifecycle.route(context));
          pluginFallback = context.fallbackModels;
        }
      }
      if (shouldApplyGatewayRouting(method, path)) {
        const routeAdaptationStartedAt = Date.now();
        const adaptation = adaptRouteRequestBody(path, takeJsonObject(bodyToForward ?? requestBody));
        if (adaptation.modelLocation === "path") {
          routeTrace?.capture({
            changes: [{ after: adaptation.body.model, operation: "add", path: "/body/model", scope: "body" }],
            durationMs: Date.now() - routeAdaptationStartedAt,
            kind: "mutation",
            name: "protocol-adapter.route-input",
            phase: "routing",
            startedAtMs: routeAdaptationStartedAt
          });
        }
        const routed = await this.plugin.routeRequest({
          body: adaptation.body,
          bodyOwnership: "owned",
          headers: headers as Record<string, string | string[] | undefined>,
          method,
          trace: routeTrace,
          url: request.url ?? path
        });
        selection = routeSelection(authenticatedProfile, routed.decision);
        reportRoute(request, response, selection, apiKeyName);
        const serialized = serializeJsonBody(restoreRouteRequestBody(routed.body, adaptation));
        headers["content-type"] = "application/json";
        headers[miwuRouteReasonHeader] = sanitizeHeaderValue(routed.decision.reason);
        headers[miwuRouteSourceHeader] = routed.decision.source;
        if (routed.decision.diagnostics.length > 0) {
          headers[miwuRouteDiagnosticsHeader] = String(routed.decision.diagnostics.length);
        }
        routeFallback = routed.decision.fallback ?? routeFallback;
        routedSessionId = routed.decision.sessionId;
        routedTokenCount = routed.decision.tokenCount;
        if (routedTokenCount === 0 && pluginService.hasGatewayRequestTransforms({ includeBuiltIns: false })) {
          routedTokenCount = this.plugin.countTokens(routed.body).input_tokens;
        }
        if (routed.decision.model) {
          headers[miwuRoutedModelHeader] = sanitizeHeaderValue(routed.decision.model);
          routedModel = routed.decision.model;
        }
        bodyToForward = serialized;
        routeTrace?.capture({
          changes: [
            { operation: "replace", path: "/body", scope: "body" },
            { after: headers["content-type"], operation: "replace", path: "/headers/content-type", scope: "headers" },
            { after: headers[miwuRouteReasonHeader], operation: "add", path: `/headers/${miwuRouteReasonHeader}`, scope: "headers" },
            { after: headers[miwuRouteSourceHeader], operation: "add", path: `/headers/${miwuRouteSourceHeader}`, scope: "headers" },
            ...(routedModel ? [{ after: routedModel, operation: "add" as const, path: `/headers/${miwuRoutedModelHeader}`, scope: "headers" as const }] : [])
          ],
          decision: {
            diagnostics: routed.decision.diagnostics,
            reason: routed.decision.reason,
            source: routed.decision.source
          },
          kind: "mutation",
          name: "router.route-output",
          phase: "routing",
          target: routedModel ? { model: routedModel } : undefined
        });
      }

      if (pluginFallback.length) routeFallback = { mode: "model-chain", models: pluginFallback, retryCount: 0 };
      routeFallback = profileAllowedRouteFallback(activeConfig, authenticatedProfile, routeFallback);
      const effectiveModel = routedModel ?? requestLogRequestedModel(bodyToForward ?? requestBody, path);
      const deniedModel = profileDeniedModel(activeConfig, authenticatedProfile, modelBeforeRouting, effectiveModel);
      if (deniedModel) {
        sendJson(response, 403, {
          error: {
            code: "profile_model_not_allowed",
            message: `Model "${deniedModel}" is not allowed for this profile.`
          }
        });
        return;
      }
      if (!reserveApiKeyLimits(apiKey, request, response, bodyToForward, restai?.upload?.imageCount)) {
        return;
      }

      const skipCodexBridgeForNativeResponses = shouldBypassCodexBridgeForNativeResponsesTarget(
        this.config,
        bodyToForward,
        path,
        routedModel
      );
      const codexBridgeStartedAt = Date.now();
      const codexApplyPatchBridgeRequest = skipCodexBridgeForNativeResponses
        ? undefined
        : prepareCodexApplyPatchBridgeRequest({
            body: bodyToForward,
            config: this.config,
            headers: request.headers,
            method,
            path,
            routedModel
          });
      if (codexApplyPatchBridgeRequest) {
        bodyToForward = codexApplyPatchBridgeRequest.body;
        codexApplyPatchBridgeActive = true;
        headers["x-miwu-codex-patch-bridge"] = sanitizeHeaderValue(codexApplyPatchBridgeRequest.diagnostic);
        headers["content-type"] = "application/json";
        routeTrace?.capture({
          changes: [
            { operation: "replace", path: "/body", scope: "body" },
            { after: headers["x-miwu-codex-patch-bridge"], operation: "add", path: "/headers/x-miwu-codex-patch-bridge", scope: "headers" },
            { after: headers["content-type"], operation: "replace", path: "/headers/content-type", scope: "headers" }
          ],
          durationMs: Date.now() - codexBridgeStartedAt,
          kind: "mutation",
          name: "compatibility.codex-apply-patch",
          phase: "compatibility",
          startedAtMs: codexBridgeStartedAt
        });
      }

      const codexMultiAgentBridgeStartedAt = Date.now();
      const codexMultiAgentBridgeRequest = skipCodexBridgeForNativeResponses
        ? undefined
        : prepareCodexMultiAgentBridgeRequest({
            body: bodyToForward,
            config: this.config,
            headers: request.headers,
            method,
            path,
            routedModel
          });
      if (codexMultiAgentBridgeRequest) {
        bodyToForward = codexMultiAgentBridgeRequest.body;
        codexMultiAgentBridgeActive = true;
        headers["x-miwu-codex-multi-agent-bridge"] = sanitizeHeaderValue(codexMultiAgentBridgeRequest.diagnostic);
        headers["content-type"] = "application/json";
        routeTrace?.capture({
          changes: [
            { operation: "replace", path: "/body", scope: "body" },
            { after: headers["x-miwu-codex-multi-agent-bridge"], operation: "add", path: "/headers/x-miwu-codex-multi-agent-bridge", scope: "headers" },
            { after: headers["content-type"], operation: "replace", path: "/headers/content-type", scope: "headers" }
          ],
          durationMs: Date.now() - codexMultiAgentBridgeStartedAt,
          kind: "mutation",
          name: "compatibility.codex-multi-agent",
          phase: "compatibility",
          startedAtMs: codexMultiAgentBridgeStartedAt
        });
      }

      const hostedWebSearchProtocolContext = createHostedWebSearchProtocolContext({
        body: bodyToForward,
        config: this.config,
        method,
        path,
        requestId,
        routedModel,
        sinceMs: startedAt - 1_000
      });

      if (hostedWebSearchProtocolContext) {
        const records = await selectHostedWebSearchProtocolRecords(
          hostedWebSearchProtocolContext,
          this.browserWebSearchMcpIntegration,
          this.config
        ).catch((error) => {
          console.warn(`[gateway] Failed to prefetch hosted web search results: ${formatError(error)}`);
          return [] as BrowserWebSearchProtocolRecord[];
        });
        if (records.length > 0) {
          hostedWebSearchProtocolContext.records = records;
          const webSearchEnrichmentStartedAt = Date.now();
          const webSearchContextBody = prepareHostedWebSearchProtocolRequestBody(
            bodyToForward,
            records,
            hostedWebSearchProtocolContext
          );
          if (webSearchContextBody) {
            bodyToForward = webSearchContextBody;
            headers["content-type"] = "application/json";
            headers["x-miwu-hosted-web-search-context"] = hostedWebSearchProtocolContext.protocol;
            routeTrace?.capture({
              changes: [
                { operation: "replace", path: "/body/tools", scope: "body" },
                { after: headers["x-miwu-hosted-web-search-context"], operation: "add", path: "/headers/x-miwu-hosted-web-search-context", scope: "headers" }
              ],
              durationMs: Date.now() - webSearchEnrichmentStartedAt,
              kind: "mutation",
              name: "enrichment.hosted-web-search",
              phase: "enrichment",
              startedAtMs: webSearchEnrichmentStartedAt,
              target: { protocol: hostedWebSearchProtocolContext.protocol }
            });
          }
        }
        if (records.length === 0 && !this.browserWebSearchMcpIntegration) {
          const message = hostedWebSearchUnavailableMessage(this.config, hostedWebSearchProtocolContext.toolName);
          const responseHeaders = new Headers({ "content-type": "application/json; charset=utf-8" });
          const responseBody = JSON.stringify({ error: { message } });
          writeRequestLog(503, responseHeaders, responseBody, false, message);
          sendJson(response, 503, { error: { message } });
          return;
        }
      }

      const claudeCodeWebSearchContinuationContext = !hostedWebSearchProtocolContext && this.browserWebSearchMcpIntegration
        ? createClaudeCodeWebSearchContinuationContext({
            body: bodyToForward,
            config: this.config,
            method,
            path,
            routedModel,
            sinceMs: startedAt - 5 * 60_000
          })
        : undefined;
      if (claudeCodeWebSearchContinuationContext && this.browserWebSearchMcpIntegration) {
        const records = selectClaudeCodeWebSearchContinuationRecords(
          claudeCodeWebSearchContinuationContext,
          this.browserWebSearchMcpIntegration
        );
        const webSearchContinuationStartedAt = Date.now();
        const webSearchContinuationBody = prepareClaudeCodeWebSearchContinuationRequestBody(
          bodyToForward,
          records,
          claudeCodeWebSearchContinuationContext
        );
        if (webSearchContinuationBody) {
          bodyToForward = webSearchContinuationBody;
          headers["content-type"] = "application/json";
          headers["x-miwu-claude-code-web-search-continuation"] = records.length > 0 ? "in-app-browser-evidence" : "tool-result-evidence";
          routeTrace?.capture({
            changes: [
              { operation: "replace", path: "/body/messages", scope: "body" },
              { after: headers["x-miwu-claude-code-web-search-continuation"], operation: "add", path: "/headers/x-miwu-claude-code-web-search-continuation", scope: "headers" }
            ],
            durationMs: Date.now() - webSearchContinuationStartedAt,
            kind: "mutation",
            name: "enrichment.web-search-continuation",
            phase: "enrichment",
            startedAtMs: webSearchContinuationStartedAt
          });
        }
      }

      let upstreamPath = path;
      const requestProtocol = requestProtocolForPath(path) ?? (isCodexResponsesCompactPath(path) ? "openai_responses" : undefined);
      const contextArchiveToolContinuation = prepareContextArchiveToolContinuationRequest({
        apiKey,
        body: bodyToForward,
        config: this.config,
        method,
        path,
        protocol: requestProtocol
      });
      if (contextArchiveToolContinuation) {
        bodyToForward = contextArchiveToolContinuation.body;
        headers["content-type"] = "application/json";
        headers["x-miwu-context-archive-tool"] = "available";
        routeTrace?.capture({
          changes: [
            { operation: "replace", path: "/body", scope: "body" },
            { after: headers["x-miwu-context-archive-tool"], operation: "add", path: "/headers/x-miwu-context-archive-tool", scope: "headers" },
            { after: headers["content-type"], operation: "replace", path: "/headers/content-type", scope: "headers" }
          ],
          kind: "mutation",
          name: "enrichment.context-archive-tool-continuation",
          phase: "enrichment",
          target: { protocol: contextArchiveToolContinuation.protocol }
        });
      }

      let contextArchiveRecord: ContextArchiveRecord | undefined;
      let contextArchiveResponseContentType: string | undefined;
      let contextArchiveResponseMode: ContextArchiveResponseMode | undefined;
      let codexCompactCompatResponseMode: ContextArchiveResponseMode | undefined;
      const contextArchiveStartedAt = Date.now();
      const contextArchivePreparation = await prepareContextArchiveRequest({
        apiKey,
        body: bodyToForward,
        config: this.config,
        headers,
        method,
        path,
        protocol: requestProtocol,
        requestId
      });
      const contextArchiveRequestConfig = contextArchivePreparation?.config ?? this.config;
      if (contextArchivePreparation) {
        bodyToForward = contextArchivePreparation.body;
        contextArchiveRecord = contextArchivePreparation.record;
        contextArchiveResponseContentType = contextArchivePreparation.responseContentType;
        contextArchiveResponseMode = contextArchivePreparation.responseMode;
        upstreamPath = contextArchivePreparation.upstreamPath ?? upstreamPath;
        headers["content-type"] = "application/json";
        headers["x-miwu-context-archive"] = sanitizeHeaderValue(contextArchivePreparation.diagnostic);
        routeTrace?.capture({
          changes: [
            { operation: "replace", path: "/body", scope: "body" },
            ...(contextArchivePreparation.upstreamPath ? [{ before: path, after: upstreamPath, operation: "replace" as const, path: "/url/path", scope: "url" as const }] : []),
            { after: headers["x-miwu-context-archive"], operation: "add", path: "/headers/x-miwu-context-archive", scope: "headers" },
            { after: headers["content-type"], operation: "replace", path: "/headers/content-type", scope: "headers" }
          ],
          durationMs: Date.now() - contextArchiveStartedAt,
          kind: "mutation",
          name: "enrichment.context-archive",
          phase: "enrichment",
          startedAtMs: contextArchiveStartedAt
        });
      }

      const codexCompactCompatStartedAt = Date.now();
      const codexCompactCompatPreparation = contextArchivePreparation
        ? undefined
        : prepareCodexCompactCompatRequest({
            body: bodyToForward,
            method,
            path,
            protocol: requestProtocol
          });
      if (codexCompactCompatPreparation) {
        bodyToForward = codexCompactCompatPreparation.body;
        contextArchiveResponseContentType = codexCompactCompatPreparation.responseContentType;
        contextArchiveResponseMode = codexCompactCompatPreparation.responseMode;
        codexCompactCompatResponseMode = codexCompactCompatPreparation.responseMode;
        upstreamPath = codexCompactCompatPreparation.upstreamPath ?? upstreamPath;
        headers["content-type"] = "application/json";
        headers["x-miwu-codex-compact"] = sanitizeHeaderValue(codexCompactCompatPreparation.diagnostic);
        routeTrace?.capture({
          changes: [
            { operation: "replace", path: "/body", scope: "body" },
            ...(codexCompactCompatPreparation.upstreamPath ? [{ before: path, after: upstreamPath, operation: "replace" as const, path: "/url/path", scope: "url" as const }] : []),
            { after: headers["x-miwu-codex-compact"], operation: "add", path: "/headers/x-miwu-codex-compact", scope: "headers" },
            { after: headers["content-type"], operation: "replace", path: "/headers/content-type", scope: "headers" }
          ],
          durationMs: Date.now() - codexCompactCompatStartedAt,
          kind: "mutation",
          name: "compatibility.codex-compact",
          phase: "compatibility",
          startedAtMs: codexCompactCompatStartedAt
        });
      }

      const pluginTransformStartedAt = Date.now();
      const pluginTransform = await pluginService.applyGatewayRequestTransforms({
        body: parseJsonObjectSafe(bodyToForward),
        headers,
        method,
        path: upstreamPath,
        requestId,
        ...(routedModel ? { routedModel } : {}),
        ...(routedSessionId ? { sessionId: routedSessionId } : {}),
        ...(routedTokenCount !== undefined ? { tokenCount: routedTokenCount } : {}),
        url: request.url ?? path
      });
      if (pluginTransform.applied.length > 0) {
        if (pluginTransform.body) {
          bodyToForward = serializeJsonBody(pluginTransform.body);
        }
        for (const name of Object.keys(headers)) {
          delete headers[name];
        }
        Object.assign(headers, pluginTransform.headers);
        if (pluginTransform.body) {
          headers["content-type"] = "application/json";
        }
        routedModel = pluginTransform.routedModel ?? routedModel;
        for (const [name, value] of Object.entries(pluginTransform.responseHeaders)) {
          pluginResponseHeaders.set(name, value);
        }
        for (const applied of pluginTransform.applied) {
          routeTrace?.capture({
            changes: applied.changes,
            decision: {
              reason: `plugin:${applied.id}`,
              source: "plugin"
            },
            durationMs: Date.now() - pluginTransformStartedAt,
            kind: "mutation",
            name: `plugin.request-transform:${applied.pluginId}:${applied.id}`,
            phase: "routing",
            startedAtMs: pluginTransformStartedAt,
            target: pluginTransform.routedModel ? { model: pluginTransform.routedModel } : undefined
          });
        }
      }
      const effectiveModelAfterPlugin = routedModel ?? requestLogRequestedModel(bodyToForward ?? requestBody, path);
      const deniedPluginModel = profileDeniedModel(activeConfig, authenticatedProfile, modelBeforeRouting, effectiveModelAfterPlugin);
      if (deniedPluginModel) {
        finalizeOpenRouterDiscountSelection(false);
        sendJson(response, 403, {
          error: {
            code: "profile_model_not_allowed",
            message: `Model "${deniedPluginModel}" is not allowed for this profile.`
          }
        });
        return;
      }

      const contentLengthHeader = headers["content-length"];
      delete headers["content-length"];
      const upstreamPreparationChanges: RequestRouteTraceChange[] = contentLengthHeader === undefined
        ? []
        : [{ before: contentLengthHeader, operation: "remove", path: "/headers/content-length", scope: "headers" }];
      const upstreamRequestUrl = new URL(upstreamPath, this.status.coreEndpoint);
      upstreamRequestUrl.search = new URL(requestUrl).search;
      const upstreamUrl = upstreamRequestUrl.toString();
      let upstreamResult: UpstreamFetchResult;

      try {
        upstreamResult = await fetchUpstreamWithFallback({
          body: bodyToForward,
          config: this.config,
          fallback: routeFallback,
          headers,
          method,
          path: upstreamPath,
          profile: authenticatedProfile,
          sessionId: routedSessionId,
          preparationChanges: upstreamPreparationChanges,
          routedModel,
          coreAuthToken: this.coreAuthToken,
          restai,
          signal: upstreamAbortController.signal,
          trace: routeTrace,
          upstreamUrl
        });
      } catch (error) {
        finalizeOpenRouterDiscountSelection(false);
        failContextArchiveRequest(contextArchiveRecord, contextArchiveRequestConfig);
        const failedAttempts = error instanceof UpstreamRequestError ? error.failedAttempts : [];
        // A terminal network failure has no following retry.
        if (failedAttempts.length > 1) reportRoute(request, response, selection, apiKeyName, failedAttempts.slice(0, -1));
        const message = formatUpstreamErrorForLog(error, {
          attempts: Math.max(1, failedAttempts.length),
          elapsedMs: Date.now() - startedAt,
          fallbackFailures: Math.max(0, failedAttempts.length - 1),
          operation: "fetch",
          responseStarted: false,
          retryDelayMs: failedAttempts.reduce((total, attempt) => total + Math.max(0, attempt.delayMs ?? 0), 0)
        });
        if (error instanceof UpstreamRequestError) {
          bodyToForward = error.attempt?.body ?? bodyToForward;
          routedModel = error.attempt?.model ?? routedModel;
        }
        if (clientDisconnected || upstreamAbortController.signal.aborted) {
          writeRequestLog(clientClosedRequestStatusCode, new Headers(pluginResponseHeaders), "", false, clientDisconnectMessage);
          return;
        }
        const errorResponseHeaders = new Headers(pluginResponseHeaders);
        if (shouldCaptureUsage) {
          recordUsage({
            bodyText: "",
            client,
            durationMs: Date.now() - startedAt,
            fallbackModel: routedModel,
            method,
            path,
            providerName: resolveProviderLogName(errorResponseHeaders, this.config, routedModel),
            providerProtocol: resolveResponseProviderProtocol(errorResponseHeaders, this.config),
            requestId,
            responseHeaders: errorResponseHeaders,
            statusCode: 502
          });
        }
        writeRequestLog(502, errorResponseHeaders, "", false, message);
        throw error;
      }

      const clientVisibleResponseModel = requestedModel ?? routedModel;
      bodyToForward = upstreamResult.attempt.body ?? bodyToForward;
      routedModel = upstreamResult.attempt.model ?? routedModel;
      if (contextArchiveToolContinuation && upstreamResult.response.ok) {
        upstreamResult = await resolveContextArchiveToolContinuation({
          context: contextArchiveToolContinuation,
          coreAuthToken: this.coreAuthToken,
          restai,
          executor: (input: ContextArchiveReplayInput) => this.replayContextArchive(input),
          fallback: routeFallback,
          headers,
          method,
          path: upstreamPath,
          routedModel,
          signal: upstreamAbortController.signal,
          upstreamResult,
          upstreamUrl
        });
        bodyToForward = upstreamResult.attempt.body ?? bodyToForward;
        routedModel = upstreamResult.attempt.model ?? routedModel;
      }
      if (sourceAdapter) upstreamResult.response = await sourceAdapter.encode(upstreamResult.response);
      openRouterDiscountUsedMiwuFallback = upstreamResult.failedAttempts.length > 0;
      if (openRouterDiscountUsedMiwuFallback) reportRoute(request, response, selection, apiKeyName, upstreamResult.failedAttempts);
      const responseHeaders = rewriteCapabilityResponseHeaders(
        // Copy into a mutable Headers instance: upstream fetch Response.headers
        // can be immutable (TypeError: immutable on .delete/.set), and
        // mergeFallbackResponseHeaders returns the original object as-is when
        // no fallback occurred. Codex apply_patch / web-search paths call
        // .delete("content-length") below, which would otherwise throw and
        // surface as a 502.
        new Headers(mergeFallbackResponseHeaders(upstreamResponseHeaders(upstreamResult), upstreamResult)),
        this.config
      );
      pluginResponseHeaders.forEach((value, name) => responseHeaders.set(name, value));
      const upstreamResponse = upstreamResult.response;
      if (observed) {
        const target = resolveUsageModelAttribution(usageAttributionConfig, routedModel ?? requestedModel);
        observed.provider = upstreamResult.attempt.logicalProvider ?? target.provider;
        observed.model = target.model;
      }
      if (upstreamResponse.ok) {
        finalizeContextArchiveRequest(contextArchiveRecord, {
          credentialChain: upstreamResult.attempt.credentialChain,
          credentialIds: upstreamResult.attempt.credentialIds,
          logicalProvider: upstreamResult.attempt.logicalProvider,
          providerProtocol: upstreamResult.attempt.credentialProtocol,
          routedModel
        }, contextArchiveRequestConfig);
      } else {
        failContextArchiveRequest(contextArchiveRecord, contextArchiveRequestConfig);
      }
      if (clientDisconnected || upstreamAbortController.signal.aborted) {
        await cancelResponseBody(upstreamResponse);
        finalizeOpenRouterDiscountSelection(false);
        writeRequestLog(clientClosedRequestStatusCode, responseHeaders, "", false, clientDisconnectMessage);
        return;
      }
      const appendContextArchiveFooter = Boolean(contextArchiveRecord && upstreamResponse.ok);
      const transformCodexCompactResponse = Boolean(!contextArchiveRecord && codexCompactCompatResponseMode && upstreamResponse.ok);
      const contextArchiveSourceContentType = responseHeaders.get("content-type") ?? undefined;
      const responseProtocol = requestProtocolForPath(upstreamPath) ?? requestProtocol;
      const archiveResponseProtocol = responseProtocol ?? "anthropic_messages";
      if ((appendContextArchiveFooter || transformCodexCompactResponse) && contextArchiveResponseContentType) {
        responseHeaders.set("content-type", contextArchiveResponseContentType);
      }
      if (contextArchiveToolContinuation?.executedCalls) {
        responseHeaders.set("x-miwu-context-archive-tool-calls", String(contextArchiveToolContinuation.executedCalls));
      }
      const hostedWebSearchResponseContentType = responseHeaders.get("content-type")?.toLowerCase() ?? "";
      if (
        hostedWebSearchProtocolContext &&
        (hostedWebSearchResponseContentType.includes("application/json") ||
          hostedWebSearchResponseContentType.includes("text/event-stream")) &&
        (hostedWebSearchProtocolContext.records?.length ||
          this.browserWebSearchMcpIntegration?.recentBrowserWebSearchResults ||
          this.browserWebSearchMcpIntegration?.runBrowserWebSearch)
      ) {
        responseHeaders.delete("content-length");
      }
      const rewriteAnthropicResponseModel = upstreamResponse.ok && shouldRewriteAnthropicMessageStartModel({
        contentType: responseHeaders.get("content-type") ?? undefined,
        model: clientVisibleResponseModel,
        protocol: responseProtocol
      });
      if (codexApplyPatchBridgeActive || codexMultiAgentBridgeActive || appendContextArchiveFooter || transformCodexCompactResponse || rewriteAnthropicResponseModel) {
        responseHeaders.delete("content-length");
      }
      if (!restai?.plugins?.scheduler) {
        recordProviderCredentialOutcome(this.config, method, upstreamResult.attempt, upstreamResponse.status, responseHeaders);
      }
      if (clientDisconnected || response.destroyed) {
        await cancelResponseBody(upstreamResponse);
        finalizeOpenRouterDiscountSelection(false);
        writeRequestLog(clientClosedRequestStatusCode, responseHeaders, "", false, clientDisconnectMessage);
        return;
      }
      if (
        upstreamResponse.body &&
        !upstreamResponse.ok &&
        shouldBufferAggregateErrorBody(responseHeaders) &&
        !codexApplyPatchBridgeActive &&
        !codexMultiAgentBridgeActive &&
        !appendContextArchiveFooter &&
        !transformCodexCompactResponse &&
        !hostedWebSearchProtocolContext &&
        !rewriteAnthropicResponseModel
      ) {
        // Aggregate errors from the core gateway keep per-attempt root causes
        // in `error.attempts`, but clients that only render `error.message`
        // (e.g. Claude Code) cannot see them. Buffer the bounded JSON error
        // body and append a compact per-attempt summary to the message.
        let bufferedErrorText: string;
        try {
          bufferedErrorText = await upstreamResponse.text();
        } catch (error) {
          response.writeHead(upstreamResponse.status, Object.fromEntries(filteredResponseHeaders(responseHeaders)));
          finalizeOpenRouterDiscountSelection(false);
          writeRequestLog(upstreamResponse.status, responseHeaders, "", false, formatUpstreamErrorForLog(error, {
            attempts: upstreamResult.failedAttempts.length + 1,
            elapsedMs: Date.now() - startedAt,
            fallbackFailures: upstreamResult.failedAttempts.length,
            operation: "fetch",
            responseStarted: true
          }));
          response.end();
          return;
        }
        const outboundErrorText = appendAggregateErrorAttemptSummary(bufferedErrorText, upstreamResult.failedAttempts, {
          requestedModel: modelBeforeRouting,
          upstream: restai && upstreamResponse.status >= 500 ? {
            provider: resolveProviderLogName(responseHeaders, this.config, routedModel) ?? "upstream",
            status: upstreamResponse.status
          } : undefined,
          recoveryProfile: authenticatedProfile && authenticatedProfile.scope !== "miwu" && authenticatedProfile.scope !== "custom" && ["claude-code", "codex"].includes(authenticatedProfile.agent)
            ? authenticatedProfile.name || authenticatedProfile.id : undefined
        }) ?? bufferedErrorText;
        if (outboundErrorText !== bufferedErrorText) {
          responseHeaders.delete("content-length");
        }
        response.writeHead(upstreamResponse.status, Object.fromEntries(filteredResponseHeaders(responseHeaders)));
        finalizeOpenRouterDiscountSelection(false);
        if (shouldCaptureUsage) {
          recordUsage({
            bodyText: outboundErrorText,
            client,
            durationMs: Date.now() - startedAt,
            fallbackModel: routedModel,
            method,
            path,
            providerName: resolveProviderLogName(responseHeaders, this.config, routedModel),
            providerProtocol: resolveResponseProviderProtocol(responseHeaders, this.config),
            requestId,
            responseHeaders,
            statusCode: upstreamResponse.status
          });
        }
        writeRequestLog(upstreamResponse.status, responseHeaders, outboundErrorText);
        response.end(outboundErrorText);
        return;
      }
      response.writeHead(upstreamResponse.status, Object.fromEntries(filteredResponseHeaders(responseHeaders)));
      const responseHeadersAtMonoMs = monotonicNowMs();
      if (!upstreamResponse.body) {
        finalizeOpenRouterDiscountSelection(upstreamResponse.ok);
        if (shouldCaptureUsage) {
          recordUsage({
            bodyText: "",
            client,
            durationMs: Date.now() - startedAt,
            fallbackModel: routedModel,
            method,
            path,
            providerName: resolveProviderLogName(responseHeaders, this.config, routedModel),
            providerProtocol: resolveResponseProviderProtocol(responseHeaders, this.config),
            requestId,
            responseHeaders,
            statusCode: upstreamResponse.status
          });
        }
        writeRequestLog(upstreamResponse.status, responseHeaders);
        response.end();
        return;
      }

      const upstreamBodySource = Readable.fromWeb(upstreamResponse.body as unknown as import("node:stream/web").ReadableStream);
      const upstreamExperienceMeter = createStreamExperienceMeter({
        contentType: contextArchiveSourceContentType,
        protocol: responseProtocol
      });
      const upstreamBody = upstreamBodySource.pipe(upstreamExperienceMeter.stream);
      const patchedResponseBody = codexApplyPatchBridgeActive
        ? codexApplyPatchBridgeResponseStream(upstreamBody, responseHeaders)
        : upstreamBody;
      const multiAgentResponseBody = codexMultiAgentBridgeActive
        ? codexMultiAgentBridgeResponseStream(patchedResponseBody, responseHeaders)
        : patchedResponseBody;
      const hostedWebSearchResponseBody = hostedWebSearchProtocolContext
        ? hostedWebSearchProtocolResponseStream(
            multiAgentResponseBody,
            responseHeaders,
            hostedWebSearchProtocolContext,
            this.browserWebSearchMcpIntegration
          )
        : multiAgentResponseBody;
      const responseBody = appendContextArchiveFooter && contextArchiveRecord
        ? contextArchiveHandoffResponseStream(
            hostedWebSearchResponseBody,
            contextArchiveRecord,
            archiveResponseProtocol,
            contextArchiveSourceContentType,
            contextArchiveResponseMode
          )
        : transformCodexCompactResponse && codexCompactCompatResponseMode
          ? codexCompactResponseStream(
              hostedWebSearchResponseBody,
              archiveResponseProtocol,
              contextArchiveSourceContentType,
              codexCompactCompatResponseMode
            )
          : hostedWebSearchResponseBody;
      const clientResponseBody = rewriteAnthropicResponseModel && clientVisibleResponseModel
        ? rewriteAnthropicMessageStartModelStream(responseBody, clientVisibleResponseModel)
        : responseBody;
      const sampler = createBodySampler();
      const sseErrorDetector = createSseErrorDetector(responseHeaders.get("content-type") ?? undefined);
      // The Codex compact transform rewrites an SSE upstream into a JSON body,
      // so a terminal SSE frame would not belong to the client's protocol.
      const terminalFrameContentType = transformCodexCompactResponse && codexCompactCompatResponseMode
        ? undefined
        : responseHeaders.get("content-type") ?? undefined;
      let streamDetectedError: string | undefined;
      const clientExperienceMeter = createStreamExperienceMeter({
        contentType: responseHeaders.get("content-type") ?? undefined,
        onChunk: (chunk) => {
          sampler.append(chunk);
          streamDetectedError ??= sseErrorDetector.append(chunk);
        },
        protocol: responseProtocol,
        publishLiveRate: true,
        requestId
      });
      const meteredClientResponseBody = clientResponseBody.pipe(clientExperienceMeter.stream);
      const responseStreams = uniqueStreams([
        upstreamBodySource,
        upstreamExperienceMeter.stream,
        upstreamBody,
        patchedResponseBody,
        multiAgentResponseBody,
        hostedWebSearchResponseBody,
        responseBody,
        clientResponseBody,
        meteredClientResponseBody
      ]);
      let upstreamStreamEnded = false;
      let streamErrorHandled = false;
      let logRecorded = false;
      const writeStreamLog = (error?: string) => {
        if (logRecorded) {
          return;
        }
        logRecorded = true;
        const outcome = resolveStreamRequestLogOutcome({
          clientDisconnected,
          detectedError: streamDetectedError,
          streamError: error,
          terminalEventSeen: sseErrorDetector.hasTerminalEvent(),
          upstreamStatus: upstreamResponse.status
        });
        const clientExperience = clientExperienceMeter.snapshot();
        const upstreamExperience = upstreamExperienceMeter.snapshot();
        streamMetrics = clientExperience.active || upstreamExperience.active
          ? combineStreamExperienceMetrics({
              client: clientExperience,
              requestStartedAtMs: requestStartedAtMonoMs,
              responseHeadersAtMs: responseHeadersAtMonoMs,
              sampleStatus: outcome.error ? "partial" : "complete",
              upstream: upstreamExperience,
              upstreamAttemptStartedAtMs: upstreamResult.timing.attemptStartedAtMonoMs
            })
          : undefined;
        finalizeOpenRouterDiscountSelection(outcome.statusCode >= 200 && outcome.statusCode < 400 && !outcome.error);
        writeRequestLog(
          outcome.statusCode,
          responseHeaders,
          sampler.read(),
          sampler.isTruncated(),
          outcome.error,
          sampler.sizeBytes()
        );
      };
      onClientDisconnect = () => {
        upstreamExperienceMeter.finish();
        clientExperienceMeter.finish();
        streamDetectedError ??= sseErrorDetector.finish();
        writeStreamLog();
        meteredClientResponseBody.unpipe(response);
        destroyResponseStreams(responseStreams);
      };
      onResponseFinish = () => {
        if (upstreamStreamEnded) {
          writeStreamLog();
        }
      };
      const onResponseStreamError = (error: Error) => {
        if (streamErrorHandled) {
          return;
        }
        streamErrorHandled = true;
        failContextArchiveRequest(contextArchiveRecord, contextArchiveRequestConfig);
        upstreamExperienceMeter.finish();
        clientExperienceMeter.finish();
        streamDetectedError ??= sseErrorDetector.finish();
        const streamErrorDetail = formatUpstreamErrorForLog(error, {
          attempts: upstreamResult.failedAttempts.length + 1,
          elapsedMs: Date.now() - startedAt,
          fallbackFailures: upstreamResult.failedAttempts.length,
          operation: "stream",
          responseStarted: true,
          retryDelayMs: upstreamResult.failedAttempts.reduce(
            (total, attempt) => total + Math.max(0, attempt.delayMs ?? 0),
            0
          )
        });
        writeStreamLog(clientDisconnected ? clientDisconnectMessage : streamErrorDetail);
        // .pipe() does not end the client response when a stage errors, and a
        // bare socket kill leaves the client guessing whether the turn
        // completed. When no terminal event reached the client yet, report the
        // truncation in the client's own protocol, then end normally.
        //
        // The frame only reaches the client when it starts a new SSE event: an
        // upstream that died mid-line or mid-event leaves an unterminated tail
        // that would otherwise absorb the frame as more of its own data. The
        // client sees the fixed generic sentence plus, at most, the transport
        // phase's allowlisted token — never the upstream message or a URL.
        const sseContentType = (terminalFrameContentType ?? "").toLowerCase().includes("event-stream");
        const boundaryRepair = sseErrorDetector.boundaryRepair();
        const terminalFrameBytes =
          clientDisconnected ||
          terminalFrameContentType === undefined ||
          !sseContentType ||
          sseErrorDetector.hasTerminalEvent()
            ? undefined
            : terminalErrorFrame(
                {
                  pendingTerminator: boundaryRepair.pendingTerminator,
                  transportCode: upstreamTransportCode(streamErrorDetail)
                },
                responseProtocol
              );
        const terminalFrame =
          terminalFrameBytes === undefined || terminalFrameBytes.byteLength === 0
            ? undefined
            : Buffer.concat([Buffer.from(boundaryRepair.bytes, "utf8"), terminalFrameBytes]);
        if (terminalFrame !== undefined && !response.destroyed && !response.writableEnded) {
          // The log body keeps the frame so a recorded truncation reads like the
          // client saw it.
          sampler.append(terminalFrame);
          meteredClientResponseBody.unpipe(response);
          try {
            response.write(terminalFrame);
            destroyResponseStreams(responseStreams);
            response.end();
            return;
          } catch {
            // The client vanished mid-write; the socket kill below is the only
            // remaining option.
          }
        }
        // No protocol-native terminal applies (non-SSE body, a protocol without
        // an in-band error event, or a client that already left). Headers are
        // already sent; closing the socket is how a truncated stream fails.
        if (!response.destroyed) {
          response.destroy();
        }
      };
      for (const stream of responseStreams) {
        stream.on("error", onResponseStreamError);
      }
      meteredClientResponseBody.once("end", () => {
        upstreamStreamEnded = true;
        streamDetectedError ??= sseErrorDetector.finish();
        if (responseCompleted || response.writableEnded) {
          writeStreamLog();
        }
      });
      if (shouldCaptureUsage) {
        meteredClientResponseBody.once("end", () => {
          recordUsage({
            bodyText: sampler.read(),
            client,
            durationMs: Date.now() - startedAt,
            fallbackModel: routedModel,
            method,
            path,
            providerName: resolveProviderLogName(responseHeaders, this.config, routedModel),
            providerProtocol: resolveResponseProviderProtocol(responseHeaders, this.config),
            requestId,
            responseHeaders,
            statusCode: upstreamResponse.status
          });
        });
      }
      if (clientDisconnected || response.destroyed) {
        onClientDisconnect();
        return;
      }
      meteredClientResponseBody.pipe(response);
    }

  async replayContextArchive(input: ContextArchiveReplayInput): Promise<ContextArchiveReplayResult> {
    const config = this.config;
    if (!config || !this.coreAuthToken || !this.status.coreEndpoint) {
      throw new Error("ARCHIVE_REPLAY_UNAVAILABLE: Gateway runtime is not ready.");
    }
    const route = input.snapshot.route;
    if (!route) {
      throw new Error(`ARCHIVE_ROUTE_UNAVAILABLE: Archive ${input.snapshot.archiveId} has no finalized route.`);
    }

    const headers: Record<string, string> = {
      ...input.snapshot.replayHeaders,
      "content-type": "application/json",
      "x-miwu-context-archive-replay": input.snapshot.archiveId,
      "x-client-request-id": randomUUID()
    };
    if (route.credentialChain?.length) {
      headers["x-target-providers"] = route.credentialChain.join(",");
    } else if (route.logicalProvider) {
      headers["x-gateway-target-provider"] = route.logicalProvider;
    }

    const upstreamUrl = new URL(input.snapshot.path, this.status.coreEndpoint).toString();
    const result = await fetchUpstreamWithFallback({
      body: input.body,
      config,
      fallback: { mode: "off", models: [], retryCount: 1 },
      headers,
      method: input.snapshot.method,
      path: input.snapshot.path,
      routedModel: route.routedModel,
      coreAuthToken: this.coreAuthToken,
      restai: this.dependencies.getRestai?.(),
      signal: input.signal,
      upstreamUrl
    });
    const responseHeaders = upstreamResponseHeaders(result);
    return {
      body: Buffer.from(await result.response.arrayBuffer()),
      contentType: responseHeaders.get("content-type") ?? undefined,
      statusCode: result.response.status
    };
  }
}

function shouldBypassCodexBridgeForNativeResponsesTarget(
  config: AppConfig,
  body: Buffer | undefined,
  path: string,
  routedModel: string | undefined
): boolean {
  const protocol = requestProtocolForPath(path);
  if (protocol !== "openai_responses") {
    return false;
  }

  const model = routedModel ?? (body ? requestLogRequestedModel(body, path) : undefined);
  const resolved = modelRegistryForConfig(config).resolve(model);
  return resolved?.kind === "provider" &&
    providerProtocolForClientProtocol(resolved.provider, protocol, resolved.model) === "openai_responses";
}

export const profileDeniedModelForTest = profileDeniedModel;
export const profileAllowedRouteFallbackForTest = profileAllowedRouteFallback;
