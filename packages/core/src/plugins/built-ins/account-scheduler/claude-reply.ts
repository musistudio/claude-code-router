import { isRecord } from "@miwu/core/gateway/internal/value";

type Json = Record<string, unknown>;

// Each attempt owns a fresh reply. A leading message_start or ping alone
// must not commit HTTP 200. After visible output the account is pinned.
export class ClaudeReply {
  private prefix: Json[] = [];
  private message?: Json;
  private blocks: Json[] = [];
  private json = new Map<number, string>();
  private ended = false;
  private emitted = false;
  private hasTool = false;

  private readonly encoder = new TextEncoder();
  private writer?: WritableStreamDefaultWriter<Uint8Array>;

  constructor(private readonly respond: (response: Response) => void, private readonly stream: boolean,
    private readonly aliases: Map<string, string>, private readonly cancel: AbortController) {}

  get toolTurn() { return this.hasTool && this.ended && this.message?.stop_reason === "tool_use"; }

  private async write(event: Json) {
    await this.writer!.write(this.encoder.encode("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n"));
  }

  async event(event: Json) {
    if (this.ended || event.type === "ping") return;
    const index = Number(event.index);
    let visible = false;
    switch (event.type) {
      case "message_start":
        if (!isRecord(event.message) || this.message) throw Error("Invalid message start");
        this.message = { ...event.message, content: this.blocks };
        break;
      case "content_block_start": {
        if (!this.message || !isRecord(event.content_block) || index !== this.blocks.length) throw Error("Invalid block");
        const block = { ...event.content_block };
        if (block.type === "tool_use") {
          const name = this.aliases.get(String(block.name));
          if (!name) throw Error("Undeclared tool");
          block.name = name;
          this.hasTool = true;
          visible = true;
        } else if (block.type !== "text" && block.type !== "thinking" && block.type !== "redacted_thinking") {
          throw Error("Unsupported block");
        }
        if (block.text || block.thinking || block.data) visible = true;
        event = { ...event, content_block: block };
        this.blocks.push({ ...block });
        break;
      }
      case "content_block_delta": {
        const delta = event.delta;
        const block = this.blocks[index];
        if (!isRecord(delta) || !block) throw Error("Invalid delta");
        visible = true;
        if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
          this.json.set(index, (this.json.get(index) ?? "") + delta.partial_json);
        } else if (delta.type === "citations_delta") {
          block.citations = [...(Array.isArray(block.citations) ? block.citations : []), delta.citation];
        } else {
          for (const key of ["text","thinking","signature"])
            if (typeof delta[key] === "string") block[key] = (block[key] ?? "") + delta[key];
        }
        break;
      }
      case "content_block_stop":
        if (this.json.has(index)) {
          this.blocks[index].input = JSON.parse(this.json.get(index)! || "{}");
          this.json.delete(index);
        }
        break;
      case "message_delta":
        if (!this.message || !isRecord(event.delta)) throw Error("Invalid message delta");
        Object.assign(this.message, event.delta);
        if (isRecord(event.usage)) this.message.usage = {
          ...(isRecord(this.message.usage) ? this.message.usage : {}), ...event.usage
        };
        break;
      case "message_stop":
        this.ended = true;
        return; // Release only after the CLI confirms the result.
      default:
        return;
    }
    if (!this.stream) return;
    if (!this.emitted && !visible) {
      if (this.prefix.length >= 128) throw Error("Invalid message prefix");
      this.prefix.push(event);
      return;
    }
    await this.start();
    await this.write(event);
  }

  private async start() {
    if (this.emitted) return;
    const channel = new TransformStream<Uint8Array, Uint8Array>();
    this.writer = channel.writable.getWriter();
    this.writer.closed.catch(() => this.cancel.abort());
    this.respond(new Response(channel.readable, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" }
    }));
    this.emitted = true;
    for (const event of this.prefix) await this.write(event);
    this.prefix.length = 0;
  }

  async finish() {
    if (!this.message || !this.ended || this.json.size) throw Error("Incomplete response");
    if (!this.stream) return this.respond(Response.json(this.message));
    await this.start();
    await this.write({ type: "message_stop" });
    await this.writer!.close();
  }

  abort() {
    void this.writer?.abort().catch(() => {});
  }

  async fail(status: number, retryAt?: number) {
    const type = status === 429 ? "rate_limit_error" : status === 401 ? "authentication_error" :
      status === 403 ? "permission_error" : status === 400 ? "invalid_request_error" : "api_error";
    const message = status === 429 ? "Claude Code usage limit reached." :
      status === 401 ? "Check the Claude Code login in miwu." :
      status === 400 ? "Unsupported Claude Code request or tool history." : "Claude Code could not complete the request.";
    const payload = { type: "error", error: { type, message } };
    if (!this.writer) {
      const headers = new Headers();
      if (retryAt) headers.set("retry-after", String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))));
      this.respond(Response.json(payload, { status, headers }));
      return;
    }
    await this.write(payload);
    await this.writer.close();
  }
}
