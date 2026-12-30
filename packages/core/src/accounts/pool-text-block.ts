import { isRecord } from "@miwu/core/gateway/internal/value";

type Event = Record<string, unknown>;
export type BlockProtocol = "anthropic_messages" | "openai_responses";

// Only for catalog CLIs without a native reconnect adapter. These protocols
// wrap deltas in a single text block and repeat the text in final snapshots.
export class PoolTextBlock {
  private response?: string;
  private item?: string;
  private sequence = -1;
  private opened = false;

  constructor(readonly protocol: BlockProtocol) {}

  read(event: Event): string | undefined {
    if (event.type === "ping") return "";
    if (this.protocol === "anthropic_messages") {
      if (event.type === "message_start" && !this.opened && emptyMessage(event.message)) return "";
      if (event.index !== 0) return;
      if (event.type === "content_block_start" && !this.opened && emptyText(event.content_block, "text")) {
        this.opened = true;
        return "";
      }
      if (event.type === "content_block_delta" && this.opened && isRecord(event.delta) &&
          event.delta.type === "text_delta" && typeof event.delta.text === "string") return event.delta.text;
      return;
    }
    if (typeof event.sequence_number === "number") this.sequence = event.sequence_number;
    if (event.type === "response.created" || event.type === "response.in_progress") {
      const response = event.response;
      if (!this.item && isRecord(response) && typeof response.id === "string" &&
          (!response.output || Array.isArray(response.output) && !response.output.length)) {
        this.response = response.id;
        return "";
      }
      return;
    }
    if (!this.response || event.output_index !== 0) return;
    if (event.type === "response.output_item.added" && !this.item && emptyMessage(event.item) && typeof event.item.id === "string") {
      this.item = event.item.id;
      return "";
    }
    if (!this.item || event.item_id !== this.item || event.content_index !== 0) return;
    if (event.type === "response.content_part.added" && !this.opened && emptyText(event.part, "output_text")) {
      this.opened = true;
      return "";
    }
    if (event.type === "response.output_text.delta" && this.opened && typeof event.delta === "string") return event.delta;
  }

  // Drop duplicate opening events, keep the original IDs, and only complete
  // when the replacement server actually completes its own text response.
  join(event: Event, prefix: string): "send" | "skip" | undefined {
    if (event.type === "ping") return "skip";
    if (this.protocol === "anthropic_messages") {
      if (event.type === "message_start" && emptyMessage(event.message)) return "skip";
      if (event.type === "content_block_start" && event.index === 0 && emptyText(event.content_block, "text")) return "skip";
      if (event.type === "content_block_delta" && this.read(event) !== undefined ||
          event.type === "content_block_stop" && event.index === 0 ||
          event.type === "message_delta" || event.type === "message_stop") return "send";
      return;
    }
    if (event.type === "response.created" || event.type === "response.in_progress") return "skip";
    if (event.type === "response.completed") {
      const response = event.response;
      if (!isRecord(response) || !Array.isArray(response.output) || response.output.length !== 1 ||
          !this.joinItem(response.output[0], prefix)) return;
      response.id = this.response;
    } else {
      if (event.output_index !== 0) return;
      if (event.type === "response.output_item.added" && emptyMessage(event.item)) return "skip";
      if (event.type === "response.output_item.done") {
        if (!this.joinItem(event.item, prefix)) return;
      } else {
        if (event.content_index !== 0) return;
        event.item_id = this.item;
        if (event.type === "response.content_part.added" && emptyText(event.part, "output_text")) return "skip";
        if (event.type === "response.content_part.done") {
          if (!joinPart(event.part, prefix)) return;
        } else if (event.type === "response.output_text.done" && typeof event.text === "string") {
          event.text = prefix + event.text;
        } else if (event.type !== "response.output_text.delta" || typeof event.delta !== "string") return;
      }
    }
    if (this.sequence >= 0) event.sequence_number = ++this.sequence;
    return "send";
  }

  private joinItem(item: unknown, prefix: string) {
    if (!isRecord(item) || item.type !== "message" || item.role !== "assistant" ||
        !Array.isArray(item.content) || item.content.length !== 1 || !joinPart(item.content[0], prefix)) return false;
    item.id = this.item;
    return true;
  }
}

function emptyMessage(item: unknown): item is Event {
  return isRecord(item) && item.type === "message" && item.role === "assistant" && Array.isArray(item.content) && !item.content.length;
}
function emptyText(part: unknown, type: string) {
  return isRecord(part) && part.type === type && part.text === "";
}
function joinPart(part: unknown, prefix: string) {
  if (!isRecord(part) || part.type !== "output_text" || typeof part.text !== "string") return false;
  part.text = prefix + part.text;
  return true;
}
