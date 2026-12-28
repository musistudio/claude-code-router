import { randomUUID } from "node:crypto";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { parseSseEventBlock, serializeSseEvent } from "@miwu/core/gateway/features/hosted-web-search/sse";

type Json = Record<string, unknown>;
type Result = { id: string; name: string; text: string };
const objects = (value: unknown): Json[] => Array.isArray(value) ? value.filter(isRecord) : [];
const object = (value: unknown): Json => isRecord(value) ? value : {};

// A client-owned call ends the current HTTP request. Replace the internal
// calls in-place with visible text and keep the client's original call IDs.
export function renderMixedTurn(text: string, stream: boolean, results: Result[]): string {
  const outputs = new Map(results.map(r => [r.id, r.text]));
  const messageIds = new Map(results.map(r => [r.id, "msg_" + randomUUID()]));
  const gemini = [...results];
  const chatIndices = new Map<number, number | null>();
  const hiddenBlocks = new Set<number>();
  const responseIndices = new Map<number, string>();
  const responseMessage = (id: string, done: boolean) => ({
    type: "message", id: messageIds.get(id), role: "assistant", status: done ? "completed" : "in_progress",
    content: done ? [{ type: "output_text", text: outputs.get(id), annotations: [] }] : []
  });

  function rewrite(payload: Json) {
    if (Array.isArray(payload.content)) {
      payload.content = payload.content.map(block => isRecord(block) && block.type === "tool_use" && outputs.has(String(block.id))
        ? { type: "text", text: outputs.get(String(block.id)) } : block);
    }
    if (Array.isArray(payload.output)) {
      payload.output = payload.output.map(item => isRecord(item) && item.type === "function_call" && outputs.has(String(item.call_id))
        ? responseMessage(String(item.call_id), true) : item);
    }
    for (const candidate of objects(payload.candidates)) {
      const content = object(candidate.content);
      if (Array.isArray(content.parts)) content.parts = content.parts.map(part => {
        const name = object(object(part).functionCall).name;
        const i = gemini.findIndex(r => r.name === name);
        return i < 0 ? part : { text: gemini.splice(i, 1)[0].text };
      });
    }
    for (const choice of objects(payload.choices)) {
      const message = object(choice.message ?? choice.delta);
      const visible: Json[] = [];
      const content: string[] = [];
      for (const tool of objects(message.tool_calls)) {
        const index = Number(tool.index ?? 0);
        const result = outputs.get(String(tool.id));
        if (result !== undefined) {
          if (stream) chatIndices.set(index, null);
          content.push(result);
        } else if (!stream) visible.push(tool);
        else {
          if (!chatIndices.has(index)) chatIndices.set(index, [...chatIndices.values()].filter(n => n !== null).length);
          const next = chatIndices.get(index);
          if (next !== null) visible.push({ ...tool, index: next });
        }
      }
      if (visible.length) message.tool_calls = visible;
      else delete message.tool_calls;
      if (content.length) message.content = [message.content, ...content].filter(Boolean).join("\n");
    }
  }

  if (!stream) {
    const payload = JSON.parse(text);
    rewrite(payload);
    return JSON.stringify(payload);
  }

  return text.split(/\r?\n\r?\n/).flatMap(raw => {
    if (!raw.trim()) return [];
    const event = parseSseEventBlock(raw);
    const data = event.data;
    if (!isRecord(data)) return [raw];
    const index = Number(data.index);
    if (data.type === "content_block_start") {
      const block = object(data.content_block);
      const result = outputs.get(String(block.id));
      if (block.type === "tool_use" && result !== undefined) {
        hiddenBlocks.add(index);
        data.content_block = { type: "text", text: "" };
        return [serializeSseEvent(event), serializeSseEvent({ data: {
          type: "content_block_delta", index, delta: { type: "text_delta", text: result }
        } })];
      }
    }
    if (data.type === "content_block_delta" && hiddenBlocks.has(index)) return [];
    const item = object(data.item);
    const id = String(item.call_id);
    if (item.type === "function_call" && outputs.has(id)) {
      responseIndices.set(Number(data.output_index), id);
      data.item = responseMessage(id, data.type === "response.output_item.done");
    } else if (String(data.type).startsWith("response.function_call_arguments.")) {
      const hidden = responseIndices.get(Number(data.output_index));
      if (hidden) {
        if (data.type !== "response.function_call_arguments.done") return [];
        const type = "response.output_text.delta";
        return [serializeSseEvent({ event: type, data: { type, output_index: data.output_index,
          content_index: 0, sequence_number: data.sequence_number, item_id: messageIds.get(hidden), delta: outputs.get(hidden) } })];
      }
    }
    if (isRecord(data.response)) rewrite(data.response);
    rewrite(data);
    return [serializeSseEvent(event)];
  }).join("\n\n") + "\n\n";
}
