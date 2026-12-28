import { randomBytes } from "node:crypto";

type Message = { id: string; role: string; content: { text: string } };
export type DotPage = { roomId: string; items: Message[] };
type Source = { profileId: string; read: () => Promise<DotPage | null>; signal: AbortSignal };
const subscriptions = new Map<string, Source>();

export function dotSubscription(profileId: string, read: Source["read"], signal: AbortSignal) {
  const ticket = randomBytes(32).toString("base64url");
  subscriptions.set(ticket, { profileId, read, signal });
  signal.addEventListener("abort", () => subscriptions.delete(ticket), { once: true });
  return ticket;
}

// Only the managed window holding the matching launch ticket can poll.
// The renderer cannot choose a destination, account or room.
export async function readDotSubscription(profileId: string, ticket: unknown) {
  const source = typeof ticket === "string" && subscriptions.get(ticket);
  if (!source || source.signal.aborted || source.profileId !== profileId) return null;
  try {
    const page = await source.read();
    return source.signal.aborted ? null : page;
  } catch { return null; }
}

// Embedded in the managed App page. The private scheme represents an in-process
// subscription, not a network socket. Leave all network URLs with Chromium.
function installDotStream() {
  const host = globalThis as typeof globalThis & {
    __miwuProviderUsageRequest(payload: string): void;
    __miwuDotStream?: { dispose(): void; receive(id: number, page: DotPage | null): void };
  };
  host.__miwuDotStream?.dispose();
  const original = host.WebSocket;
  const sockets = new Set<LocalStream>();
  let sequence = 0;
  class LocalStream extends EventTarget {
    readonly url: string;
    readyState = 0;
    private request = 0;
    private timer?: ReturnType<typeof setTimeout>;
    private previous?: DotPage;
    private topics = new Set<string>();
    constructor(url: string) {
      super();
      this.url = url;
      sockets.add(this);
      queueMicrotask(() => this.refresh());
    }
    refresh() {
      if (this.readyState >= 2) return;
      this.request = ++sequence;
      this.timer = setTimeout(() => this.close(), 14000);
      host.__miwuProviderUsageRequest(JSON.stringify({ kind: "dot-read", id: this.request, ticket: this.url.slice(this.url.lastIndexOf("/") + 1) }));
    }
    receive(id: number, page: DotPage | null) {
      if (id !== this.request || this.readyState >= 2) return;
      clearTimeout(this.timer);
      if (!page || this.previous && page.roomId !== this.previous.roomId) return this.close();
      const previous = this.previous;
      this.previous = page;
      if (!previous) {
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
      } else {
        const ids = new Set(previous.items.map(item => item.id));
        for (const message of [...page.items].reverse()) {
          if (ids.has(message.id)) continue;
          for (const topic_id of this.topics) {
            this.emit({ type: "message", topic_id, payload: { type: "calpico-message-add", payload: { room_id: page.roomId, message } } });
          }
        }
      }
      this.timer = setTimeout(() => this.refresh(), 15000);
    }
    emit(frame: unknown) {
      queueMicrotask(() => {
        if (this.readyState === 1) this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify([frame]) }));
      });
    }
    send(raw: string) {
      if (this.readyState !== 1) return;
      // Consume only local subscription control frames. No presence, receipt,
      // message or other renderer command can be sent to the upstream account.
      for (const { id, command } of JSON.parse(raw)) {
        const { type, topic_id } = command;
        if (type === "connect" || type === "presence") this.emit({ id, reply: { type } });
        else if (type === "unsubscribe") {
          this.topics.delete(topic_id);
          this.emit({ id, reply: { type, topic_id } });
        } else if (type === "subscribe" && ["calpico-chatgpt-messaging", "calpico-chatgpt-messaging-all"].includes(topic_id)) {
          this.topics.add(topic_id);
          this.emit({ id, reply: { type, topic_id, recovered: false } });
        } else this.emit({ id, reply: null });
      }
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      clearTimeout(this.timer);
      sockets.delete(this);
      this.dispatchEvent(new CloseEvent("close"));
    }
  }
  const adapter = new Proxy(original, {
    construct(target, args, newTarget) {
      const url = String(args[0]);
      if (/^miwu-dot:\/\/local\/[\w-]{43}$/.test(url)) return new LocalStream(url);
      return Reflect.construct(target, args, newTarget);
    }
  });
  host.WebSocket = adapter;
  host.__miwuDotStream = {
    receive(id, page) { for (const socket of sockets) socket.receive(id, page); },
    dispose() {
      if (host.WebSocket === adapter) host.WebSocket = original;
      for (const socket of sockets) socket.close();
      delete host.__miwuDotStream;
    }
  };
}

export function dotStreamScript() {
  return "(" + installDotStream.toString() + ")();";
}
