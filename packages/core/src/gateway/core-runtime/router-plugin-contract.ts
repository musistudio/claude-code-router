import type { RouterFallbackConfig } from "@miwu/core/contracts/app";

export const miwuRouterPluginKey = "miwu-router";
export const miwuRouterRequestTransformKey = "miwu-router-request-transform";
export const miwuAnthropicReasoningResponseHookKey = "miwu-anthropic-reasoning-response-hook";
export const miwuCodexBridgeRequestTransformKey = "miwu-codex-bridge-request-transform";
export const miwuCodexBridgeResponseHookKey = "miwu-codex-bridge-response-hook";
export const miwuCodexBridgeStreamHookKey = "miwu-codex-bridge-stream-hook";
export const miwuOpenRouterDiscountFinalizeResponseHookKey = "miwu-openrouter-discount-finalize-response-hook";
export const miwuOpenRouterDiscountFinalizeStreamHookKey = "miwu-openrouter-discount-finalize-stream-hook";
export const miwuRouterRouteResolverKey = "miwu-router-route-resolver";
export const miwuRouterHttpRouteKey = "miwu-router-route";
export const miwuRouterHttpRoutePath = "/__miwu/route";
export const miwuRawTraceSyncAckRouteKey = "miwu-raw-trace-sync-ack";
export const miwuRuntimeConfigReloadMessageType = "miwu:runtime-config-reload";
export const miwuLiveTokenRateConfigMessageType = "miwu:live-token-rate-config";
export const miwuLiveTokenRateSnapshotMessageType = "miwu:live-token-rate-snapshot";
export const miwuLiveTokenRateStreamHookKey = "miwu-live-token-rate-stream-hook";

export type MiwuLiveTokenRateConfigMessage = {
  enabled: boolean;
  protocolVersion: 1;
  type: typeof miwuLiveTokenRateConfigMessageType;
};

export type MiwuLiveTokenRateSnapshotMessage = {
  activeRequests: number;
  protocolVersion: 1;
  tokensPerSecond: number;
  type: typeof miwuLiveTokenRateSnapshotMessageType;
};

export const miwuRouteStageHeader = "x-miwu-route-stage";
export const miwuRouteReasonHeader = "x-miwu-route-reason";
export const miwuRouteSourceHeader = "x-miwu-route-source";
export const miwuRouteDiagnosticsHeader = "x-miwu-route-diagnostics";
export const miwuRoutedModelHeader = "x-miwu-routed-model";
export const miwuRouteFallbackHeader = "x-miwu-route-fallback";
export const miwuRouteSessionIdHeader = "x-miwu-route-session-id";
export const miwuRouteTokenCountHeader = "x-miwu-route-token-count";
export const miwuCodexApplyPatchBridgeHeader = "x-miwu-codex-apply-patch-bridge";
export const miwuCodexMultiAgentBridgeHeader = "x-miwu-codex-multi-agent-bridge";
export const miwuOpenRouterDiscountRequestIdHeader = "x-miwu-openrouter-discount-request-id";
export const miwuRouteHeaderNames = [
  miwuCodexApplyPatchBridgeHeader,
  miwuCodexMultiAgentBridgeHeader,
  miwuOpenRouterDiscountRequestIdHeader,
  miwuRouteDiagnosticsHeader,
  miwuRouteFallbackHeader,
  miwuRouteReasonHeader,
  miwuRouteSessionIdHeader,
  miwuRouteSourceHeader,
  miwuRouteStageHeader,
  miwuRouteTokenCountHeader,
  miwuRoutedModelHeader
] as const;

export type MiwuRouterPluginRouteRequest = {
  body: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
  method?: string;
  path?: string;
  url?: string;
};

export type MiwuRouterPluginRouteResponse = {
  body: Record<string, unknown>;
  decision: {
    diagnostics: unknown[];
    fallback: RouterFallbackConfig;
    model?: string;
    reason: string;
    sessionId?: string;
    source: string;
    tokenCount: number;
  };
};

export function encodeMiwuRouteFallbackHeader(fallback: RouterFallbackConfig): string {
  return Buffer.from(JSON.stringify(fallback), "utf8").toString("base64url");
}

export function decodeMiwuRouteFallbackHeader(value: string | undefined): RouterFallbackConfig | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
    return isRouterFallbackConfig(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isRouterFallbackConfig(value: unknown): value is RouterFallbackConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const candidate = value as RouterFallbackConfig;
  return (
    (candidate.mode === "off" || candidate.mode === "retry" || candidate.mode === "model-chain") &&
    Array.isArray(candidate.models) &&
    candidate.models.every((model) => typeof model === "string") &&
    typeof candidate.retryCount === "number" &&
    Number.isFinite(candidate.retryCount)
  );
}
