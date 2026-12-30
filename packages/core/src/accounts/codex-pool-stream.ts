import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { parseSseEventBlock } from "@miwu/core/gateway/features/hosted-web-search/sse";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { streamLimit } from "@miwu/core/plugins/built-ins/account-scheduler/outcome";

const preamble = new Set(["response.created", "response.queued", "response.in_progress", "codex.rate_limits", "ping"]);
const failures = new Set(["error", "response.error", "response.failed", "response.incomplete"]);

function quotaError(event: Record<string, unknown>) {
  const response = isRecord(event.response) ? event.response : undefined;
  const details = isRecord(response?.incomplete_details) ? response.incomplete_details : undefined;
  const error: Record<string, unknown> = isRecord(event.error) ? event.error : isRecord(response?.error) ? response.error :
    details ? { code: details.reason } : event;
  const code = error.code ?? error.type;
  if (code === "model_rate_limit_exceeded") return false;
  return code === "insufficient_quota" || streamLimit({ error }, Date.now())?.scope === "account" ||
    event.status === 429 || event.status_code === 429 || error.status === 429;
}

// Hold only the opening metadata. Once the CLI has seen an item, only the
// CLI knows which tools have run and what their results were.
export async function relayCodexStream<T>(body: ReadableStream<Uint8Array>, res: ServerResponse,
  signal: AbortSignal, start: () => void, switchAccount: () => Promise<T | undefined>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const calls = new Set<string>();
  let pending = "", opening = "";
  let inspect = true;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });

  async function send(text: string) {
    if (!res.headersSent) start();
    if (!res.write(text)) await once(res, "drain", { signal });
  }
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (signal.aborted) return;
      pending += decoder.decode(value, { stream: !done });
      let offset = 0;
      for (const match of pending.matchAll(/\r?\n\r?\n/g)) {
        if (!inspect) break;
        const end = match.index + match[0].length;
        const block = pending.slice(offset, end);
        offset = end;
        const { data, event } = parseSseEventBlock(block);
        const type = isRecord(data) && typeof data.type === "string" ? data.type : event ?? "";
        if (!res.headersSent && opening.length + block.length <= 65536 &&
            (preamble.has(type) || block.split(/\r?\n/).every(line => !line || line.startsWith(":")))) {
          opening += block;
          continue;
        }
        if (failures.has(type) && isRecord(data) && quotaError(data)) {
          const next = await switchAccount();
          if (next) {
            if (!res.headersSent) return { retry: next };
            // Codex and Pi reconnect from their own history when the stream
            // ends without a terminal event. Never invent completion or replay tools.
            res.end();
            return { reconnect: calls };
          }
        }
        if ((type === "response.output_item.added" || type === "response.output_item.done") &&
            isRecord(data) && isRecord(data.item)) {
          const item = data.item;
          if (item.type === "function_call" || item.type === "custom_tool_call") {
            if (type === "response.output_item.done") {
              if (typeof item.call_id === "string" && item.call_id) calls.add(item.call_id);
              else inspect = false;
            }
          } else if (item.type !== "message" && item.type !== "reasoning") {
            // An unrecognized server-side action may already have side effects.
            inspect = false;
          }
        }
        if (failures.has(type) || type === "response.completed" || type === "response.cancelled") inspect = false;
        await send(opening + block);
        opening = "";
      }
      pending = pending.slice(offset);
      // Pass oversized or unknown streams through without unbounded buffering.
      if (pending.length > 256 * 1024) inspect = false;
      if (!inspect || done) {
        if (opening || pending) await send(opening + pending);
        opening = pending = "";
      }
      if (done) {
        if (!res.headersSent) start();
        res.end();
        return;
      }
    }
  } finally {
    signal.removeEventListener("abort", abort);
    abort();
  }
}
