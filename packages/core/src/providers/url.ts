import type { GatewayProviderProtocol } from "@miwu/core/contracts/app";

export type ParsedProviderBaseUrl = {
  anthropicBaseUrl: string;
  anthropicBaseUrlCandidates: string[];
  geminiBaseUrl: string;
  normalizedInputBaseUrl: string;
  openaiBaseUrl: string;
  openaiBaseUrlCandidates: string[];
  raw: string;
  rootBaseUrl: string;
};

export function parseProviderBaseUrl(value: string): ParsedProviderBaseUrl {
  const raw = value.trim();
  if (!raw) {
    throw new Error("Base URL is required.");
  }

  const url = parseProviderUrl(raw);
  const normalizedInputBaseUrl = compactProviderUrl(url);
  const geminiKeepsVersion = isNestedVersionedGeminiPath(url.pathname);
  const rootBaseUrl = stripProviderApiVersion(normalizedInputBaseUrl);
  const anthropicBaseUrl = rootBaseUrl;
  const anthropicBaseUrlCandidates = shouldProbeAnthropicPrefixFallback(anthropicBaseUrl)
    ? uniqueProviderUrls([anthropicBaseUrl, appendProviderPathSegment(anthropicBaseUrl, "anthropic")])
    : [anthropicBaseUrl];
  const openaiBaseUrl = normalizedInputBaseUrl;
  const openaiBaseUrlCandidates = shouldProbeOpenAiV1Fallback(openaiBaseUrl)
    ? uniqueProviderUrls([openaiBaseUrl, ensureProviderApiVersion(rootBaseUrl, "v1")])
    : [openaiBaseUrl];

  return {
    anthropicBaseUrl,
    anthropicBaseUrlCandidates,
    geminiBaseUrl: geminiKeepsVersion ? normalizedInputBaseUrl : rootBaseUrl,
    normalizedInputBaseUrl,
    openaiBaseUrl,
    openaiBaseUrlCandidates,
    raw,
    rootBaseUrl
  };
}

export function normalizeProviderBaseUrl(value: string, protocol?: GatewayProviderProtocol): string {
  const raw = value.trim();
  if (!raw) {
    return "";
  }

  try {
    // Runtime routing only needs one base. Reserve probe URLs and candidate arrays for discovery.
    const url = parseProviderUrl(raw);
    const normalized = compactProviderUrl(url);
    if (!protocol || protocol === "openai_responses" || protocol === "openai_chat_completions") {
      return normalized;
    }
    return protocol !== "anthropic_messages" && isNestedVersionedGeminiPath(url.pathname)
      ? normalized
      : stripProviderApiVersion(normalized);
  } catch {
    return normalizeProviderBaseUrlText(raw, protocol);
  }
}

export function providerBaseUrlForProtocol(parsed: ParsedProviderBaseUrl, protocol: GatewayProviderProtocol): string {
  if (protocol === "openai_responses" || protocol === "openai_chat_completions") {
    return parsed.openaiBaseUrl;
  }

  if (protocol === "anthropic_messages") {
    return parsed.anthropicBaseUrl;
  }

  return parsed.geminiBaseUrl;
}

export function providerUrlWithDefaultScheme(value: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    return value;
  }

  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(value)) {
    return `http://${value}`;
  }

  return `https://${value}`;
}

export function compactProviderUrl(url: URL): string {
  const value = url.toString();
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

// Most preset URLs use a lowercase HTTPS domain and no explicit port. Skip parsing
// obvious mismatches, but always let URL validate a possible match or unusual syntax.
export function providerUrlMayMatchOrigin(value: string, origin: string): boolean {
  return typeof value !== "string" || value.startsWith(origin) || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/.test(value);
}

function parseProviderUrl(raw: string): URL {
  const url = new URL(providerUrlWithDefaultScheme(raw));
  if (url.username) url.username = "";
  if (url.password) url.password = "";
  // A bare ? or # is preserved in href even when the corresponding getter returns "".
  if (url.href.includes("#")) url.hash = "";
  if (url.href.includes("?")) url.search = "";
  const path = stripNestedProviderApiVersion(stripProviderEndpointPath(url.pathname));
  if (path !== url.pathname) url.pathname = path;
  return url;
}

const providerEndpointPathRules: Array<[RegExp, string]> = [
  [/\/v1\/chat\/completions$/i, "/v1"],
  [/\/chat\/completions$/i, ""],
  [/\/v1\/responses$/i, "/v1"],
  [/\/responses$/i, ""],
  [/\/v1\/messages$/i, "/v1"],
  [/\/messages$/i, ""],
  [/\/v1beta\/models\/[^/]+:(generateContent|streamGenerateContent)$/i, "/v1beta"],
  [/\/v1\/models\/[^/]+:(generateContent|streamGenerateContent)$/i, "/v1"],
  [/\/v1beta\/interactions(?:\/[^/]+(?:\/cancel)?)?$/i, "/v1beta"],
  [/\/v1\/interactions(?:\/[^/]+(?:\/cancel)?)?$/i, "/v1"],
  [/\/interactions(?:\/[^/]+(?:\/cancel)?)?$/i, ""],
  [/\/v1beta\/models$/i, "/v1beta"],
  [/\/v1\/models$/i, "/v1"],
  // Only treat a trailing /models as the model-list endpoint when it sits at the root or
  // directly under an API version segment; custom base paths like /platform/models are kept.
  [/^((?:.*\/v[0-9][a-z0-9-]*)?)\/models$/i, "$1"]
];

function stripProviderEndpointPath(pathname: string): string {
  const pathnameWithoutSlash = pathname.replace(/\/+$/, "") || "/";
  for (const [pattern, replacement] of providerEndpointPathRules) {
    if (pattern.test(pathnameWithoutSlash)) {
      const next = pathnameWithoutSlash.replace(pattern, replacement);
      return next || "/";
    }
  }

  return pathnameWithoutSlash;
}

function stripProviderApiVersion(value: string): string {
  const url = new URL(value);
  url.pathname = url.pathname.replace(/\/(v1|v1beta)$/i, "") || "/";
  return compactProviderUrl(url);
}

function isNestedVersionedGeminiPath(pathname: string): boolean {
  // Includes versioned Vertex bypass paths. A bare /v1 or /v1beta is stripped.
  return /^\/+[^/].*\/(?:v1|v1beta)\/*$/i.test(pathname);
}

function stripNestedProviderApiVersion(pathname: string): string {
  return pathname.replace(/(\/v[0-9][a-z0-9-]*)\/v1$/i, "$1") || "/";
}

function shouldProbeOpenAiV1Fallback(value: string): boolean {
  const url = new URL(value);
  const pathname = url.pathname.replace(/\/+$/, "");
  return !/\/v[0-9][a-z0-9-]*$/i.test(pathname);
}

function shouldProbeAnthropicPrefixFallback(value: string): boolean {
  const url = new URL(value);
  const segments = url.pathname
    .split("/")
    .map((segment) => segment.trim().toLowerCase())
    .filter(Boolean);
  return !segments.includes("anthropic");
}

function ensureProviderApiVersion(value: string, version: "v1"): string {
  const url = new URL(value);
  const pathname = url.pathname.replace(/\/+$/, "");
  if (new RegExp(`/${version}$`, "i").test(pathname)) {
    return compactProviderUrl(url);
  }
  url.pathname = `${pathname}/${version}`.replace(/\/{2,}/g, "/");
  return compactProviderUrl(url);
}

function appendProviderPathSegment(value: string, segment: string): string {
  const url = new URL(value);
  const pathname = url.pathname.replace(/\/+$/, "");
  url.pathname = `${pathname}/${segment}`.replace(/\/{2,}/g, "/");
  return compactProviderUrl(url);
}

function uniqueProviderUrls(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

function normalizeProviderBaseUrlText(value: string, protocol?: GatewayProviderProtocol): string {
  const normalized = value
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");

  if (protocol === "openai_chat_completions") {
    return normalized.replace(/\/chat\/completions$/i, "").replace(/\/responses$/i, "");
  }
  if (protocol === "openai_responses") {
    return normalized.replace(/\/responses$/i, "").replace(/\/chat\/completions$/i, "");
  }
  if (protocol === "anthropic_messages") {
    return normalized.replace(/\/v1\/messages$/i, "").replace(/\/messages$/i, "").replace(/\/v1$/i, "");
  }
  if (protocol === "gemini_generate_content" || protocol === "gemini_interactions") {
    return normalized
      .replace(/\/v1beta\/models\/[^/]+:(generateContent|streamGenerateContent)$/i, "")
      .replace(/\/v1\/models\/[^/]+:(generateContent|streamGenerateContent)$/i, "")
      .replace(/\/v1beta\/interactions(?:\/[^/]+(?:\/cancel)?)?$/i, "")
      .replace(/\/v1\/interactions(?:\/[^/]+(?:\/cancel)?)?$/i, "")
      .replace(/\/interactions(?:\/[^/]+(?:\/cancel)?)?$/i, "")
      .replace(/\/v1beta\/models$/i, "")
      .replace(/\/v1\/models$/i, "")
      .replace(/\/v1beta$/i, "")
      .replace(/\/v1$/i, "");
  }

  return normalized;
}
