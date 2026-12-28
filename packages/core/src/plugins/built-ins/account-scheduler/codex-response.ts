import { isRecord } from "@miwu/core/gateway/internal/value";
import { parseSseEventBlock } from "@miwu/core/gateway/features/hosted-web-search/sse";
import { streamLimit } from "./outcome";

type Json = Record<string, unknown>;

// The Codex backend only streams Responses. For a JSON client, keep the
// terminal Responses object and let the existing native codec encode it.
export async function codexJson(response: Response, encode: (value: Json) => Promise<Json>) {
  if (!response.ok || !response.body) return response;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const items = new Map<number, Json>();
  let pending = "", size = 0;
  const invalid = () => Response.json({ error: { message: "Incomplete Codex response" } }, { status: 502 });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      size += value?.byteLength ?? 0;
      if (size > 64 * 1024 * 1024) return invalid();
      pending += decoder.decode(value, { stream: !done });
      const blocks = pending.split(/\r?\n\r?\n/);
      pending = done ? "" : blocks.pop()!;
      for (const block of blocks) {
        const { data } = parseSseEventBlock(block);
        if (!isRecord(data)) continue;
        const resource = isRecord(data.response) ? data.response : undefined;
        if (data.type === "response.output_item.done" && typeof data.output_index === "number" && isRecord(data.item))
          items.set(data.output_index, data.item);
        if (data.type === "error" || data.type === "response.failed") {
          const error = data.error ?? resource?.error;
          const limited = streamLimit({ error: isRecord(error) ? error : undefined }, Date.now());
          return Response.json({ error: error ?? { message: "Codex request failed" } }, { status: limited ? 429 : 400 });
        }
        if (resource && (data.type === "response.completed" || data.type === "response.incomplete")) {
          if (items.size && (!Array.isArray(resource.output) || !resource.output.length))
            resource.output = [...items].sort(([a],[b]) => a-b).map(([,item]) => item);
          const headers = new Headers(response.headers);
          headers.delete("content-length");
          headers.set("content-type", "application/json");
          return Response.json(await encode(resource), { headers });
        }
      }
      if (done) return invalid();
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
