import { randomBytes } from "node:crypto";
import type { Server } from "node:https";
import { WebSocket, WebSocketServer } from "ws";

type Message = { id: string; role: string; content: { text: string } };
export type DotPage = { roomId: string; items: Message[] };
export type DotSubscription = { read: () => Promise<DotPage | null>; signal: AbortSignal };
const topics = new Set(["calpico-chatgpt-messaging", "calpico-chatgpt-messaging-all"]);

function serve(socket: WebSocket, source: DotSubscription) {
  const subscribed = new Set<string>();
  let previous: DotPage | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;
  const stop = () => socket.terminate();
  source.signal.addEventListener("abort", stop, { once: true });
  socket.on("error", stop);
  socket.once("close", () => {
    clearTimeout(timer);
    source.signal.removeEventListener("abort", stop);
  });

  function send(frame: unknown) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 1 << 20) return stop();
    socket.send(JSON.stringify([frame]));
  }

  async function poll() {
    if (polling || !subscribed.size || socket.readyState !== WebSocket.OPEN) return;
    polling = true;
    try {
      const page = await source.read();
      if (socket.readyState !== WebSocket.OPEN || source.signal.aborted) return;
      if (!page || previous && previous.roomId !== page.roomId) return socket.close(1011);
      if (previous) {
        const ids = new Set(previous.items.map(item => item.id));
        for (const message of page.items) {
          if (!message.id || ids.has(message.id)) continue;
          ids.add(message.id);
          for (const topic_id of subscribed) {
            send({ type: "message", topic_id, payload: { type: "calpico-message-add", payload: { room_id: page.roomId, message } } });
          }
        }
      }
      previous = page;
      if (subscribed.size) timer = setTimeout(poll, 15_000);
    } catch {
      socket.close(1011);
    } finally {
      polling = false;
    }
  }

  // Acknowledge only local control frames. Never relay writes, receipts or presence.
  socket.on("message", (raw, binary) => {
    try {
      if (binary) return socket.close(1003);
      const batch = JSON.parse(raw.toString());
      if (!Array.isArray(batch) || batch.length > 32) return socket.close(1008);
      for (const { id, command } of batch) {
        if (!Number.isSafeInteger(id) && !(typeof id === "string" && id.length <= 128)) return socket.close(1008);
        const { type, topic_id } = command;
        if (type === "connect" || type === "presence") send({ id, reply: { type } });
        else if (type === "unsubscribe" && topics.has(topic_id)) {
          subscribed.delete(topic_id);
          if (!subscribed.size) { clearTimeout(timer); previous = undefined; }
          send({ id, reply: { type, topic_id } });
        } else if (type === "subscribe" && topics.has(topic_id)) {
          const first = !subscribed.size;
          subscribed.add(topic_id);
          send({ id, reply: { type, topic_id, recovered: false } });
          if (first) void poll();
        } else send({ id, reply: null });
      }
    } catch { socket.close(1007); }
  });
}

// Tickets are local to this HTTPS listener and the authenticated launch.
// The native client caches websocket_url and may reuse it when reconnecting.
export function attachDotStream(server: Server) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16_384, perMessageDeflate: false });
  const tickets = new Map<string, DotSubscription>();
  server.on("upgrade", (request, socket, head) => {
    const ticket = request.url?.match(/^\/__miwu\/codex\/dot\/([\w-]{43})$/)?.[1];
    const source = ticket && tickets.get(ticket);
    const origin = request.headers.origin;
    if (!source || source.signal.aborted || request.method !== "GET" || sockets.clients.size >= 32 ||
        (origin && !/^app:\/\/(?:-|chatgpt|codex)$/.test(origin))) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, client => serve(client, source));
  });
  return {
    url(source: DotSubscription) {
      const address = server.address();
      if (!address || typeof address === "string" || source.signal.aborted) return;
      const base = "wss://localhost:" + address.port + "/__miwu/codex/dot/";
      for (const [ticket, current] of tickets) if (source === current) return base + ticket;
      const ticket = randomBytes(32).toString("base64url");
      tickets.set(ticket, source);
      source.signal.addEventListener("abort", () => tickets.delete(ticket), { once: true });
      return base + ticket;
    },
    close() {
      tickets.clear();
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
    }
  };
}
