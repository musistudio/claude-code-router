import type { RequestRouteTraceChange } from "@miwu/core/contracts/app";

export function formatRouteTracePath(change: Pick<RequestRouteTraceChange, "path" | "scope">): string {
  const segments = change.path
    .split("/")
    .filter(Boolean)
    .map(decodeJsonPointerSegment);
  const direction = segments[0] === "request" || segments[0] === "response"
    ? segments.shift() as "request" | "response"
    : "request";
  const area = change.scope === "headers"
    ? "header"
    : change.scope;
  if (
    segments[0] === area ||
    area === "header" && (segments[0] === "header" || segments[0] === "headers")
  ) {
    segments.shift();
  }
  return [direction, area, ...segments].filter(Boolean).join(".");
}

function decodeJsonPointerSegment(value: string): string {
  return value.replace(/~1/g, "/").replace(/~0/g, "~");
}

export function formatHeaderName(value: string): string {
  return value
    .split("-")
    .map((part) => part ? `${part.charAt(0).toUpperCase()}${part.slice(1)}` : part)
    .join("-");
}

export function networkHeaderRows(headers: Record<string, string | string[]>): Array<[string, string]> {
  return Object.entries(headers).map(([key, value]) => [formatHeaderName(key), Array.isArray(value) ? value.join(", ") : value]);
}

export function formatDuration(value: number | undefined): string {
  if (value === undefined) {
    return "pending";
  }
  if (value < 1000) {
    return `${value} ms`;
  }
  return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)} s`;
}

export function formatBytes(value: number): string {
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}
