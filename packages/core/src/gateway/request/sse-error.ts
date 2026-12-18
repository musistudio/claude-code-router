import { StringDecoder } from "node:string_decoder";
import { uniqueStrings } from "@ccr/core/gateway/internal/collections";
import { isRecord, stringValue } from "@ccr/core/gateway/internal/value";
import { createSseBoundaryTracker, type SseBoundaryRepair } from "@ccr/core/gateway/request/sse-terminal";

export type SseErrorDetector = {
  append: (chunk: Buffer | string) => string | undefined;
  /**
   * Bytes a writer must send before its own frame so that frame starts a new
   * SSE event instead of being absorbed by a partial line or an open event.
   */
  boundaryRepair: () => SseBoundaryRepair;
  finish: () => string | undefined;
  /**
   * True once a *complete*, blank-line-delimited terminal event was dispatched
   * to the client. A newline-terminated field or a flush-invented partial event
   * was never delivered, so it does not count.
   */
  hasTerminalEvent: () => boolean;
  read: () => string | undefined;
};

const terminalSseEventNames = new Set([
  "done",
  "error",
  "message_stop",
  "response.completed",
  "response.error",
  "response.failed",
  "response.incomplete"
]);
const terminalSseResponseStatuses = new Set([
  "cancelled",
  "completed",
  "error",
  "failed",
  "incomplete"
]);

export function detectSseError(text: string, contentType?: string): string | undefined {
  if (!text || (!contentTypeLooksSse(contentType) && !textLooksSse(text))) {
    return undefined;
  }
  const detector = createSseErrorDetector(contentType, true);
  detector.append(text);
  return detector.finish();
}

export function createSseErrorDetector(contentType?: string, force = false): SseErrorDetector {
  const active = force || contentTypeLooksSse(contentType);
  const decoder = new StringDecoder("utf8");
  const boundary = createSseBoundaryTracker();
  let currentEvent = "";
  let dataLines: string[] = [];
  let detectedError: string | undefined;
  let finished = false;
  let pendingLine = "";
  let terminalEventSeen = false;

  const read = () => detectedError;
  // `complete` is true only for a blank-line-delimited dispatch. A leftover
  // event that `finish()` flushes was never delivered to the client, so it can
  // report an error for the log but can never be an already-visible terminal.
  const flushEvent = (complete: boolean) => {
    const eventError = detectSseEventError(currentEvent, dataLines);
    if (complete) {
      terminalEventSeen ||= Boolean(eventError) || isSseTerminalEvent(currentEvent, dataLines);
    }
    detectedError ??= eventError;
    currentEvent = "";
    dataLines = [];
  };
  const processLine = (line: string, complete: boolean) => {
    if (!active || detectedError) {
      return;
    }
    if (line === "") {
      flushEvent(complete);
      return;
    }
    if (line.startsWith(":")) {
      return;
    }
    const separator = line.indexOf(":");
    const field = separator === -1 ? line : line.slice(0, separator);
    const rawValue = separator === -1 ? "" : line.slice(separator + 1);
    const value = rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue;
    if (field === "event") {
      currentEvent = value.trim();
    } else if (field === "data") {
      dataLines.push(value);
    }
  };
  const processText = (textChunk: string) => {
    pendingLine += textChunk;
    while (true) {
      const newlineIndex = pendingLine.indexOf("\n");
      if (newlineIndex === -1) {
        break;
      }
      const rawLine = pendingLine.slice(0, newlineIndex);
      pendingLine = pendingLine.slice(newlineIndex + 1);
      processLine(rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine, true);
    }
  };

  return {
    append(chunk: Buffer | string) {
      if (!active || finished) {
        return detectedError;
      }
      const text = Buffer.isBuffer(chunk) ? decoder.write(chunk) : chunk;
      // The boundary follows every byte the client is sent, including bytes
      // after the first detected error: a later writer still has to know where
      // the last real event ended.
      boundary.append(text);
      if (!detectedError) {
        processText(text);
      }
      return detectedError;
    },
    finish() {
      if (!active || finished) {
        return detectedError;
      }
      finished = true;
      const tail = decoder.end();
      boundary.append(tail);
      if (!detectedError) {
        processText(tail);
        if (pendingLine) {
          processLine(pendingLine.endsWith("\r") ? pendingLine.slice(0, -1) : pendingLine, false);
          pendingLine = "";
        }
        if (currentEvent || dataLines.length > 0) {
          flushEvent(false);
        }
      }
      return detectedError;
    },
    boundaryRepair: () => boundary.repair(),
    hasTerminalEvent() {
      return terminalEventSeen;
    },
    read
  };
}

function isSseTerminalEvent(eventName: string, dataLines: string[]): boolean {
  const event = eventName.trim().toLowerCase();
  const data = dataLines.join("\n").trim();
  if (data === "[DONE]") {
    return true;
  }

  const payload = data ? parseJson(data) : undefined;
  const payloadType = isRecord(payload) ? stringValue(payload.type)?.toLowerCase() : undefined;
  const response = isRecord(payload) && isRecord(payload.response) ? payload.response : undefined;
  const responseStatus = stringValue(response?.status)?.toLowerCase();

  return (
    terminalSseEventNames.has(event) ||
    Boolean(payloadType && terminalSseEventNames.has(payloadType)) ||
    Boolean(responseStatus && terminalSseResponseStatuses.has(responseStatus))
  );
}

function detectSseEventError(eventName: string, dataLines: string[]): string | undefined {
  const event = eventName.trim().toLowerCase();
  const data = dataLines.join("\n").trim();
  const payload = data && data !== "[DONE]" ? parseJson(data) : undefined;
  if (event === "error") {
    return formatSseErrorPayload(payload, data || "SSE error event");
  }
  if (event === "response.failed" || event === "response.error") {
    return formatSseErrorPayload(payload, event);
  }
  if (isRecord(payload)) {
    const payloadType = stringValue(payload.type)?.toLowerCase();
    if (payloadType === "error" || payloadType === "response.failed" || payloadType === "response.error") {
      return formatSseErrorPayload(payload, payloadType);
    }
    if (payload.error !== undefined && payload.error !== null) {
      return formatSseErrorPayload(payload, event || "SSE error");
    }
    const response = isRecord(payload.response) ? payload.response : undefined;
    const responseStatus = stringValue(response?.status)?.toLowerCase();
    if (
      (responseStatus === "failed" || responseStatus === "error") &&
      response?.error !== undefined &&
      response.error !== null
    ) {
      return formatSseErrorPayload(response, responseStatus);
    }
  }
  return undefined;
}

function formatSseErrorPayload(payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    const response = isRecord(payload.response) ? payload.response : undefined;
    const error = payload.error ?? response?.error;
    const message = sseErrorMessage(error) ?? sseErrorMessage(payload);
    const type = sseErrorType(error) ?? sseErrorType(payload);
    const code = isRecord(error) ? stringValue(error.code) : undefined;
    const label = uniqueStrings([type, code]).join(" ");
    if (message && label && message !== label) {
      return `${label}: ${message}`;
    }
    if (message) {
      return message;
    }
    if (label) {
      return label;
    }
  }
  if (typeof payload === "string" && payload.trim()) {
    return payload.trim();
  }
  return fallback;
}

function sseErrorMessage(value: unknown): string | undefined {
  if (typeof value === "string") {
    return stringValue(value);
  }
  if (!isRecord(value)) {
    return undefined;
  }
  return (
    stringValue(value.message) ??
    stringValue(value.detail) ??
    stringValue(value.reason) ??
    stringValue(value.error_description) ??
    stringValue(value.error)
  );
}

function sseErrorType(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return stringValue(value.type) ?? stringValue(value.code) ?? stringValue(value.status);
}

function contentTypeLooksSse(contentType: string | undefined): boolean {
  return Boolean(contentType?.toLowerCase().includes("event-stream"));
}

function textLooksSse(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith("event:") || trimmed.startsWith("data:");
}

function parseJson(value: string): unknown | undefined {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}
