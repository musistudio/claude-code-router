import { createHash } from "node:crypto";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { parseSseEventBlock } from "@miwu/core/gateway/features/hosted-web-search/sse";

type Json = Record<string, unknown>;

// Some Chat providers use IDs like "functions.Bash:0". Use the same
// deterministic value for the call and result, including transcript replay.
function toolId(id: string): string {
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : "toolu_miwu_" + createHash("sha256").update(id).digest("base64url");
}

function normalizeBlock(block: unknown): boolean {
  if (!isRecord(block)) return false;
  const field = block.type === "tool_use" ? "id" : block.type === "tool_result" ? "tool_use_id" : undefined;
  if (!field || typeof block[field] !== "string") return false;
  const before = block[field];
  block[field] = toolId(before);
  return block[field] !== before;
}

function normalizeContent(message: unknown) {
  if (!isRecord(message) || !Array.isArray(message.content)) return false;
  let changed = false;
  for (const block of message.content) if (normalizeBlock(block)) changed = true;
  return changed;
}

export function normalizeAnthropicHistory(body: Json) {
  if (Array.isArray(body.messages)) for (const item of body.messages) normalizeContent(item);
}

export function mapSse(source: ReadableStream<Uint8Array>, transform: (event: Json) => boolean | null) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  return source.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      const boundary = /\r?\n\r?\n/g;
      let start = 0;
      for (let match; (match = boundary.exec(pending));) {
        const raw = pending.slice(start, match.index);
        const { data } = parseSseEventBlock(raw);
        const result = isRecord(data) && transform(data);
        if (result === null) {
          start = boundary.lastIndex;
          continue;
        }
        if (result) {
          const metadata = raw.split(/\r?\n/).filter(line => !line.startsWith("data:"));
          controller.enqueue(encoder.encode([...metadata, "data: " + JSON.stringify(data)].join("\n") + "\n\n"));
        } else controller.enqueue(encoder.encode(pending.slice(start, boundary.lastIndex)));
        start = boundary.lastIndex;
      }
      pending = pending.slice(start);
      if (pending.length > 8 * 1024 * 1024) throw new Error("SSE event exceeds the configured limit");
    },
    flush(controller) {
      pending += decoder.decode();
      if (pending) controller.enqueue(encoder.encode(pending));
    }
  }));
}

export async function adaptRestaiResponse(response: Response, options: {
  anthropic: boolean;
  restore?: (event: Json) => boolean | null;
  remember?: (id: string, resource: Json) => boolean | void;
  transform?: (payload: unknown) => Promise<unknown>;
}) {
  if (!response.ok || !response.body || (!options.anthropic && !options.restore && !options.remember && !options.transform)) return response;
  const headers = new Headers(response.headers);
  const adjust = (value: Json) => {
    const restored = options.restore?.(value);
    if (restored === null) return null;
    if (options.remember) {
      const resource = isRecord(value.interaction) ? value.interaction : isRecord(value.response) ? value.response : value;
      if (typeof resource.id === "string" && options.remember(resource.id, resource)) return true;
    }
    return restored || options.anthropic && (normalizeContent(value) || normalizeBlock(value.content_block));
  };
  headers.delete("content-length");
  if (headers.get("content-type")?.includes("text/event-stream")) {
    return new Response(mapSse(response.body, adjust), { status: response.status, headers });
  }
  const original = await response.text();
  let result = original;
  if (original.includes("tool_use") || options.restore || options.remember || options.transform) {
    const value = JSON.parse(original);
    const changed = isRecord(value) && adjust(value);
    if (options.transform) result = JSON.stringify(await options.transform(value));
    else if (changed) result = JSON.stringify(value);
  }
  return new Response(result, { status: response.status, headers });
}
