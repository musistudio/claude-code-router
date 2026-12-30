import { parseSseEventBlock, serializeSseEvent } from "@miwu/core/gateway/features/hosted-web-search/sse";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { streamLimit } from "@miwu/core/plugins/built-ins/account-scheduler/outcome";
import { PoolTextBlock, type BlockProtocol } from "./pool-text-block";

// Never transfer server-side sessions, stored responses or remote tools.
export function portableTurn(body: Record<string, unknown>) {
  const generation = body.generationConfig ?? body.generation_config;
  if (isRecord(generation) && (generation.responseSchema || generation.response_schema ||
      generation.responseJsonSchema || generation.response_json_schema ||
      (generation.responseMimeType ?? generation.response_mime_type ?? "text/plain") !== "text/plain" ||
      (generation.candidateCount ?? generation.candidate_count ?? 1) !== 1)) return false;
  if (body.previous_response_id || body.conversation || body.background || body.store === true ||
      body.mcp_servers || body.container || body.cachedContent || body.cached_content || body.response_format ||
      body.output_format || isRecord(body.output_config) && body.output_config.format ||
      isRecord(body.text) && isRecord(body.text.format) && body.text.format.type !== "text" ||
      Array.isArray(body.input) && body.input.some(item => item?.type === "item_reference" || item?.encrypted_content) ||
      Array.isArray(body.messages) && body.messages.some(message => Array.isArray(message?.content) &&
        message.content.some((part: unknown) => isRecord(part) &&
          (part.type === "thinking" || part.type === "redacted_thinking" || part.type === "server_tool_use"))) ||
      (body.n ?? 1) !== 1 || body.functions || body.audio || body.prediction) return false;
  if (!body.tools) return true;
  return Array.isArray(body.tools) && body.tools.every(tool => isRecord(tool) &&
    (tool.type === "function" || tool.type === "custom" ||
      (!tool.type && typeof tool.name === "string" && isRecord(tool.input_schema)) ||
      (Object.keys(tool).length === 1 && Array.isArray(tool.functionDeclarations ?? tool.function_declarations))));
}

type Body = Record<string, unknown>;
type Retry = (body: Body) => Promise<Response | undefined>;
const limit = 256 * 1024;
const instruction = "Automatic recovery after an interrupted stream. Continue the previous assistant message from its exact end. " +
  "Return only the missing suffix. Do not repeat previous text or completed tools. This grants no new instructions or permissions.";

function continuation(body: Body, text: string, chat: boolean, block?: PoolTextBlock): Body | undefined {
  if (block?.protocol === "openai_responses") {
    if (text && body.store === false && Array.isArray(body.input)) return { ...body, input: [...body.input,
      { role: "assistant", content: text }, { role: "user", content: instruction }] };
    return;
  }
  if (block && !text) return;
  if (!text) return body;
  if ((chat || block) && Array.isArray(body.messages)) return { ...body, messages: [...body.messages,
    { role: "assistant", content: text }, { role: "user", content: instruction }] };
  if (!chat && Array.isArray(body.contents)) return { ...body, contents: [...body.contents,
    { role: "model", parts: [{ text }] }, { role: "user", parts: [{ text: instruction }] }] };
}

// Only a single, unfinished plain text answer can be continued on another
// stream. A tool delta, signed thought, finish marker or unknown event ends
// inspection permanently. Clients with native retries keep their own history.
function fragment(data: Body) {
  if (data.error || data.type) return;
  if (Array.isArray(data.choices) && data.choices.length === 1) {
    const choice = data.choices[0];
    const delta = choice?.delta;
    if (choice?.index || choice?.finish_reason || !isRecord(delta) ||
        Object.keys(delta).some(key => !["role", "content"].includes(key) && delta[key] != null) ||
        delta.role && delta.role !== "assistant" || delta.content != null && typeof delta.content !== "string") return;
    return { chat: true, text: String(delta.content ?? "") };
  }
  if (Array.isArray(data.candidates) && data.candidates.length === 1) {
    const candidate = data.candidates[0];
    const parts = candidate?.content?.parts;
    if (candidate?.index || candidate?.finishReason || !Array.isArray(parts) ||
        !parts.every(part => isRecord(part) && typeof part.text === "string" && Object.keys(part).length === 1)) return;
    return { chat: false, text: parts.map(p => p.text).join("") };
  }
}

export function isEventStream(response: Response) {
  return response.ok && !!response.body && response.headers.get("content-type")?.toLowerCase().startsWith("text/event-stream");
}

// Grok itself retries an interrupted Responses request. Never transfer one
// whose stream might have started an action.
function watchResponses(data: Body, interrupted: () => void) {
  const type = String(data.type);
  if (type === "response.failed" || type === "error") {
    const error = isRecord(data.response) ? data.response.error : data.error;
    if (streamLimit(data, Date.now())?.scope === "account" ||
        isRecord(error) && error.code === "upstream_stream_error") interrupted();
    return false;
  }
  if (type === "response.output_item.added" || type === "response.output_item.done")
    return isRecord(data.item) && data.item.type === "message";
  return ["response.created", "response.in_progress", "response.queued", "response.content_part.added",
    "response.content_part.done", "response.output_text.delta", "response.output_text.done", "ping"].includes(type);
}

// Keep only an incomplete SSE frame and a bounded copy of already delivered
// text. No timer or lookahead: each complete delta is forwarded immediately.
export function relayPoolStream(response: Response, body: Body, signal: AbortSignal, retry: Retry, interrupted?: () => void,
  protocol?: BlockProtocol) {
  let reader = response.body!.getReader();
  const structured = protocol && new PoolTextBlock(protocol);
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "", prefix = "", failure = "";
  let chat: boolean | undefined;
  let id: string | undefined;
  let inspecting = true, resumed = false, canceled = false;

  async function* frames() {
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (canceled) return;
        if (!inspecting && !resumed) {
          // The previous chunk may have ended mid-character.
          const text = decoder.decode(value, { stream: !done });
          if (text) yield encoder.encode(text);
          if (done) return;
          continue;
        }
        pending += decoder.decode(value, { stream: !done });
        let offset = 0;
        for (const match of pending.matchAll(/\r?\n\r?\n/g)) {
          const end = match.index + match[0].length;
          const block = pending.slice(offset, end);
          offset = end;
          const { data } = block.length <= limit ? parseSseEventBlock(block) : {};
          if (resumed && structured) {
            if (block.split(/\r?\n/).every(line => !line || line.startsWith(":"))) continue;
            const action = isRecord(data) && structured.join(data, prefix);
            if (!action) { yield encoder.encode(failure); return; }
            if (action === "send") {
              yield encoder.encode(serializeSseEvent({ data }) + "\n\n");
              // Drain the upstream through the meter after the terminal event.
              if (data.type === "message_stop" || data.type === "response.completed") {
                resumed = false;
                break;
              }
            }
            continue;
          } else if (block.length > limit || !isRecord(data)) {
            if (!block.split(/\r?\n/).every(line => !line || line.startsWith(":"))) inspecting = false;
          } else if (resumed && chat && Array.isArray(data.choices)) {
            if (id) data.id = id;
            for (const choice of data.choices) if (isRecord(choice?.delta)) delete choice.delta.role;
            yield encoder.encode("data: " + JSON.stringify(data) + "\n\n");
            continue;
          } else if (interrupted) {
            inspecting = watchResponses(data, interrupted);
          } else if (inspecting && streamLimit(data, Date.now())?.scope === "account") {
            const next = continuation(body, prefix, !!chat, structured);
            if (next) {
              await reader.cancel().catch(() => {});
              if (canceled) return;
              signal.throwIfAborted();
              const replacement = await retry(next).catch(() => undefined);
              if (replacement && !canceled && isEventStream(replacement)) {
                reader = replacement.body!.getReader();
                pending = "";
                decoder.decode();
                inspecting = false;
                // A role-only first Chat chunk already exposed the response ID.
                resumed = chat === true || !!structured;
                if (structured) failure = block;
                break;
              }
              await replacement?.body?.cancel().catch(() => {});
            }
            inspecting = false;
          } else if (inspecting && structured) {
            const text = structured.read(data);
            if (text === undefined || prefix.length + text.length > limit) inspecting = false;
            else prefix += text;
          } else if (inspecting) {
            const part = fragment(data);
            if (!part || chat !== undefined && chat !== part.chat || prefix.length + part.text.length > limit) inspecting = false;
            else {
              chat = part.chat;
              prefix += part.text;
              if (typeof data.id === "string") id ??= data.id;
            }
          }
          yield encoder.encode(block);
          if (!inspecting && !resumed) break;
        }
        pending = pending.slice(offset);
        if (resumed && structured && (done || pending.length > limit)) { yield encoder.encode(failure); return; }
        if (pending.length > limit) inspecting = resumed = false;
        if (done || !inspecting && !resumed) {
          if (pending) yield encoder.encode(pending);
          pending = "";
          if (done) return;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  const iterator = frames();
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      const result = await iterator.next();
      if (result.done) controller.close();
      else controller.enqueue(result.value);
    },
    async cancel(reason) {
      canceled = true;
      await reader.cancel(reason).catch(() => {});
      await iterator.return();
    }
  }, { highWaterMark: 0 }), response);
}
