import { createHash, randomBytes } from "node:crypto";
import { CODEX_NATIVE_IMAGE_GENERATION_HEADER, CODEX_NATIVE_IMAGE_GENERATION_MARKER } from "@ccr/core/contracts/app";
import { applyMetaTokenFloor } from "@ccr/core/gateway/core-runtime/meta-token-floor";
import {
  applyResponsesSessionAffinity,
  inboundMetadataUserId,
  metadataUserIdSessionId,
  readHeaderValue,
  resolveResponsesSessionKey
} from "@ccr/core/gateway/core-runtime/responses-session-affinity";
import type { ResponsesSessionAffinityInput } from "@ccr/core/gateway/core-runtime/responses-session-affinity";
import { applyResponsesToolStrictness } from "@ccr/core/gateway/core-runtime/responses-tool-strictness";
import type { ResponsesToolStrictnessInput } from "@ccr/core/gateway/core-runtime/responses-tool-strictness";
import {
  normalizeDeepSeekCacheUsage,
  normalizeDeepSeekCacheUsageStream
} from "@ccr/core/gateway/features/opencode-cache-usage";
import { sdkCompatibleTokenHeaderNames } from "@ccr/core/gateway/internal/shared";

type UpstreamRequest = {
  body: unknown;
  bodyEncoding?: "bytes" | "form" | "json" | "none" | "text";
  headers: Record<string, string>;
  method?: string;
  url: string;
};

type ProviderPluginRequestInput = {
  config?: {
    anthropicBaseUrl?: string;
  };
  request?: {
    body?: unknown;
    id?: string;
    headers?: Record<string, string | string[] | undefined>;
  };
  targetProviderConfig?: {
    apikey?: string;
    baseurl?: string;
    type?: string;
  };
  upstreamRequest: UpstreamRequest;
};

type ProviderPluginResponseInput = {
  targetProviderConfig?: {
    baseurl?: string;
  };
  upstreamPayload: unknown;
  upstreamRequest: UpstreamRequest;
};

type GatewayPluginStreamInput = {
  targetProviderConfig?: {
    baseurl?: string;
  };
  upstreamRequest?: UpstreamRequest;
  upstreamResponse: Response;
};

const ccrAuthHeaderNames = new Set([
  "x-auth-api-key-id",
  "x-auth-sub"
]);

const ccrRoutingHeaderNames = new Set([
  "x-gateway-target-provider",
  "x-gateway-target-provider-name",
  "x-target-model",
  "x-target-provider",
  "x-target-providers"
]);

const clientAuthHeaderNames = new Set<string>([
  ...sdkCompatibleTokenHeaderNames,
  "cookie"
]);

const proxyMetadataHeaderNames = new Set([
  "cdn-loop",
  "forwarded",
  "true-client-ip",
  "via",
  "x-real-ip"
]);

const transportHeaderNames = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "expect",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade"
]);

function openCodeSessionId(input: ProviderPluginRequestInput, configured: string | undefined): string {
  const headers = input.request?.headers;
  const explicit = readHeaderValue(headers, "x-opencode-session")
    || configured?.trim()
    || resolveResponsesSessionKey(headers, undefined);
  if (explicit) return explicit;

  // Hash body metadata instead of exposing arbitrary client data as an HTTP header.
  const userId = inboundMetadataUserId(input.request?.body);
  const key = metadataUserIdSessionId(userId) ?? userId ?? input.request?.id;
  const suffix = key
    ? createHash("sha256").update(key).digest("hex").slice(0, 32)
    : randomBytes(16).toString("hex");
  return `ses_${suffix}`;
}

function isOfficialOpenCodeGoUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return (
      url.origin === "https://opencode.ai" &&
      /^\/(?:zen|inference)\/go(?:\/|$)/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

function isOfficialOpenCodeGoChatUrl(value: string | undefined): boolean {
  if (!value || !isOfficialOpenCodeGoUrl(value)) return false;
  const url = new URL(value);
  return /^\/zen\/go\/v1\/chat\/completions\/?$/.test(url.pathname);
}

function isOfficialOpenCodeGoChatRequest(
  upstreamUrl: string | undefined,
  configuredBaseUrl: string | undefined
): boolean {
  if (isOfficialOpenCodeGoChatUrl(upstreamUrl)) return true;
  if (!upstreamUrl || !isOfficialOpenCodeGoUrl(configuredBaseUrl)) return false;
  try {
    return /^\/zen\/go\/v1\/chat\/completions\/?$/.test(new URL(upstreamUrl).pathname);
  } catch {
    return false;
  }
}

/**
 * Removes CCR-owned routing, authentication and observability metadata at the
 * final provider boundary. Provider credentials and non-CCR custom X-Auth
 * headers are deliberately preserved.
 */
export function sanitizeUpstreamProviderHeaders(headers: Record<string, string>): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const normalized = name.trim().toLowerCase();
    if (normalized.startsWith("x-ccr-") || ccrAuthHeaderNames.has(normalized) || isCodexNativeImageGenerationMarker(normalized, value)) continue;
    sanitized[name] = value;
  }
  return sanitized;
}

/**
 * Restores client headers after the core protocol adapter has rebuilt the
 * provider request, excluding client auth, cookies and proxy metadata (including
 * Cloudflare headers). The Go session is resolved separately for its destination.
 * Explicit provider headers win on name collisions and may
 * supply their own cookies or Cloudflare credentials. Transport and CCR-owned
 * headers remain excluded.
 */
export function mergeUpstreamProviderHeaders(
  requestHeaders: Record<string, string | string[] | undefined> | undefined,
  upstreamHeaders: Record<string, string>
): Record<string, string> {
  const connectionHeaders = new Set(transportHeaderNames);
  for (const value of headerValues(requestHeaders?.connection)) {
    for (const name of value.split(",")) {
      const normalized = name.trim().toLowerCase();
      if (normalized) connectionHeaders.add(normalized);
    }
  }

  const merged: Record<string, string> = {};
  for (const [name, value] of Object.entries(requestHeaders ?? {})) {
    const normalized = name.trim().toLowerCase();
    const headerValue = Array.isArray(value) ? value.join(",") : value;
    if (
      !normalized ||
      headerValue === undefined ||
      normalized === "x-opencode-session" ||
      normalized.startsWith("x-ccr-") ||
      ccrAuthHeaderNames.has(normalized) ||
      ccrRoutingHeaderNames.has(normalized) ||
      clientAuthHeaderNames.has(normalized) ||
      isCodexNativeImageGenerationMarker(normalized, headerValue) ||
      proxyMetadataHeaderNames.has(normalized) ||
      normalized.startsWith("cf-") ||
      normalized.startsWith("x-forwarded-") ||
      connectionHeaders.has(normalized)
    ) {
      continue;
    }
    merged[normalized] = headerValue;
  }

  for (const [name, value] of Object.entries(sanitizeUpstreamProviderHeaders(upstreamHeaders))) {
    const normalized = name.trim().toLowerCase();
    if (!normalized || connectionHeaders.has(normalized)) continue;
    merged[normalized] = value;
  }
  return merged;
}

function isCodexNativeImageGenerationMarker(name: string, value: string): boolean {
  return name === CODEX_NATIVE_IMAGE_GENERATION_HEADER
    && value.split(",").some((token) => token.trim() === CODEX_NATIVE_IMAGE_GENERATION_MARKER);
}

export function rewriteUpstreamProviderUrl(
  upstreamUrl: string,
  targetProviderConfig: ProviderPluginRequestInput["targetProviderConfig"],
  config: ProviderPluginRequestInput["config"]
): string {
  const providerType = targetProviderConfig?.type?.trim().toLowerCase();
  if (providerType !== "anthropic_messages" && providerType !== "anthropic") {
    return upstreamUrl;
  }

  return rewriteUrlBase(upstreamUrl, config?.anthropicBaseUrl, targetProviderConfig?.baseurl);
}

function headerValues(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function rewriteUrlBase(upstreamUrl: string, fromBaseUrl: string | undefined, toBaseUrl: string | undefined): string {
  if (!fromBaseUrl || !toBaseUrl) {
    return upstreamUrl;
  }

  try {
    const upstream = new URL(upstreamUrl);
    const from = new URL(fromBaseUrl);
    const to = new URL(toBaseUrl);
    if (upstream.protocol !== from.protocol || upstream.host !== from.host) {
      return upstreamUrl;
    }

    const fromPath = basePath(from.pathname);
    if (fromPath && upstream.pathname !== fromPath && !upstream.pathname.startsWith(`${fromPath}/`)) {
      return upstreamUrl;
    }

    const remainderPath = fromPath ? upstream.pathname.slice(fromPath.length) || "/" : upstream.pathname;
    to.pathname = joinUrlPath(basePath(to.pathname), remainderPath);
    to.search = upstream.search;
    to.hash = upstream.hash;
    return to.toString();
  } catch {
    return upstreamUrl;
  }
}

function basePath(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, "");
  return normalized === "/" ? "" : normalized;
}

function joinUrlPath(base: string, remainder: string): string {
  const normalizedRemainder = remainder.replace(/^\/+/, "");
  if (!base) {
    return `/${normalizedRemainder}`;
  }
  if (!normalizedRemainder) {
    return base;
  }
  return `${base}/${normalizedRemainder}`;
}

export function createGatewayPlugin() {
  return {
    providerHooks: [{
      key: "ccr-upstream-header-sanitizer",
      transformRequest(input: ProviderPluginRequestInput) {
        const upstreamRequest = {
          ...input.upstreamRequest,
          headers: mergeUpstreamProviderHeaders(input.request?.headers, input.upstreamRequest.headers),
          url: rewriteUpstreamProviderUrl(input.upstreamRequest.url, input.targetProviderConfig, input.config)
        };
        const apiKey = input.targetProviderConfig?.apikey?.trim();
        if (isOfficialOpenCodeGoUrl(upstreamRequest.url)) {
          upstreamRequest.headers["x-opencode-session"] = openCodeSessionId(input, upstreamRequest.headers["x-opencode-session"]);
        }
        if (apiKey?.startsWith("AIza") && /^gemini(?:_|$)/.test(input.targetProviderConfig?.type ?? "")) {
          try {
            const url = new URL(upstreamRequest.url);
            if (url.hostname === "generativelanguage.googleapis.com") {
              if (upstreamRequest.headers.authorization === `Bearer ${apiKey}`) delete upstreamRequest.headers.authorization;
              upstreamRequest.headers["x-goog-api-key"] = apiKey;
              url.searchParams.set("key", apiKey);
              upstreamRequest.url = url.toString();
            }
          } catch {
            // Invalid URLs are reported by the upstream transport.
          }
        }
        return {
          ok: true as const,
          value: applyMetaTokenFloor(upstreamRequest)
        };
      },
      transformResponse(input: ProviderPluginResponseInput) {
        const transformed = isOfficialOpenCodeGoChatRequest(
          input.upstreamRequest.url,
          input.targetProviderConfig?.baseurl
        )
          ? normalizeDeepSeekCacheUsage(input.upstreamPayload)
          : { changed: false, value: input.upstreamPayload };
        return {
          ok: true as const,
          value: transformed.value
        };
      }
    }, {
      key: "ccr-responses-session-affinity",
      transformRequest(input: ResponsesSessionAffinityInput) {
        return {
          ok: true as const,
          value: applyResponsesSessionAffinity(input)
        };
      }
    }, {
      key: "ccr-responses-tool-strictness",
      transformRequest(input: ResponsesToolStrictnessInput) {
        return {
          ok: true as const,
          value: applyResponsesToolStrictness(input)
        };
      }
    }],
    streamHooks: [{
      key: "ccr-opencode-go-cache-usage-stream",
      transformResponse(input: GatewayPluginStreamInput) {
        if (!isOfficialOpenCodeGoChatRequest(
          input.upstreamRequest?.url,
          input.targetProviderConfig?.baseurl
        )) return undefined;
        return normalizeDeepSeekCacheUsageStream(input.upstreamResponse);
      }
    }]
  };
}
