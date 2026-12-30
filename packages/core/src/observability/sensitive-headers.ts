import rules from "../../../../native/src/public/header-redaction.json";

export const sensitiveRequestLogHeaderNames: ReadonlySet<string> = new Set([
  "api-key",
  "authorization",
  "cookie",
  "ocp-apim-subscription-key",
  "proxy-authorization",
  "set-cookie",
  "x-api-key",
  "x-auth-api-key-id",
  "x-auth-sub",
  "x-goog-api-key"
]);

// Provider plugins may use arbitrary authentication header names. Match
// security-bearing name segments in addition to the compatibility allowlist
// so a newly introduced x-*-token/secret/key header is fail-closed by default.
const sensitiveRequestLogHeaderPattern =
  /(?:^|[-_.])(?:auth(?:orization)?|bearer|cookie|credential|csrf|jwt|key|pass(?:word|wd)?|secret|signature|token)(?:$|[-_.])/i;

export function isSensitiveRequestLogHeaderName(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return sensitiveRequestLogHeaderNames.has(normalized) || sensitiveRequestLogHeaderPattern.test(normalized);
}

// Mirror the native dispatch observer. Apply this again when presenting older
// logs so search and clipboard operations use the same safe values as the UI.
const privateHeader = new RegExp(rules.name, "i");
const secretValue = new RegExp(rules.value, "i");

export function redactLogHeader(name: string, value: string | string[]): string | string[] {
  if (/^x-gateway-billing-.*-tokens$/i.test(name) && typeof value === "string" && /^\d+$/.test(value)) return value;
  if (isSensitiveRequestLogHeaderName(name) || privateHeader.test(name) ||
      (Array.isArray(value) ? value.some(item => secretValue.test(item)) : secretValue.test(value))) {
    return "[redacted]";
  }
  return value;
}

export function safeLogHeaders(headers: Record<string, unknown>): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = Object.create(null);
  for (const [key, raw] of Object.entries(headers)) {
    const name = key.trim().toLowerCase();
    if (!name || name.startsWith("x-miwu-")) continue;
    if (typeof raw !== "string" && !(Array.isArray(raw) && raw.every(item => typeof item === "string"))) continue;
    result[name] = redactLogHeader(name, raw);
  }
  return result;
}
