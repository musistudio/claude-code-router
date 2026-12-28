import type { ServerToolPlan } from "../features/server-tools";
import { parseSseEvents } from "../features/hosted-web-search/sse";
import { isRecord } from "../internal/value";
import { runGatewayTools } from "./restai-virtual";

type Json = Record<string, unknown>;

// A Responses socket is already authenticated and pinned to an upstream.
// Treat each response.create as an SSE turn for the same bounded loop as HTTP.
export class SocketToolTurn {
  private readonly cancel = new AbortController();
  private stream?: ReadableStreamDefaultController<Uint8Array>;
  constructor(private readonly send: (frame: string) => void) {}

  receive(event: Json) {
    if (!this.stream) return;
    this.stream.enqueue(Buffer.from("data: " + JSON.stringify(event) + "\n\n"));
    if (["response.completed", "response.failed", "response.incomplete", "response.cancelled", "error"].includes(String(event.type))) {
      this.stream.close();
      this.stream = undefined;
    }
  }

  abort() { this.cancel.abort(); }

  async run(frame: Json, plan: ServerToolPlan, connection: AbortSignal, timeout: number) {
    const signal = AbortSignal.any([connection, this.cancel.signal, AbortSignal.timeout(timeout)]);
    const abort = () => this.stream?.error(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    try {
      const response = await runGatewayTools(frame, "openai_responses", signal, async turn => {
        const stream = new ReadableStream<Uint8Array>({ start: controller => { this.stream = controller; } });
        this.send(JSON.stringify(turn));
        return new Response(stream, { headers: { "content-type": "text/event-stream" } });
      }, undefined, plan);
      signal.throwIfAborted();
      if (!response.ok) throw new Error("Incomplete server tool turn");
      return parseSseEvents(await response.text()).flatMap(event => isRecord(event.data) ? [event.data] : []);
    } finally {
      signal.removeEventListener("abort", abort);
      this.stream = undefined;
    }
  }
}
