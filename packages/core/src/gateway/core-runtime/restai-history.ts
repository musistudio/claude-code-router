import { isRecord } from "@miwu/core/gateway/internal/value";
import { GatewayHookError } from "./restai-lifecycle";

type Json = Record<string, unknown>;
type Entry = {
  owner: string;
  id: string;
  local: boolean;
  conversation?: string;
  expires: number;
  itemIds: Set<string>;
  data: string;
  bytes: number;
};
const maxEntryBytes = 2 * 1024 * 1024;
const maxTotalBytes = 32 * 1024 * 1024;
const maxEntries = 512;
const ttl = 15 * 60 * 1000;

function items(input: unknown): unknown[] {
  if (typeof input === "string") return [{ role: "user", content: input }];
  if (Array.isArray(input)) return input;
  throw new GatewayHookError("Expected Responses input as text or an item array.", 400);
}

function conversationId(value: unknown) {
  const id = isRecord(value) ? value.id : value;
  if (typeof id === "string" && id.length && id.length <= 512) return id;
}

function unpack(entry: Entry): { discovered?: Json[]; input: unknown[]; response: Json & { output: unknown[] } } {
  return JSON.parse(entry.data);
}

// Per-runtime history. Always use the authenticated key id, never a model,
// session header or client-supplied response id alone to identify the caller.
export class RestaiHistory {
  private readonly entries = new Set<Entry>();
  private bytes = 0;

  private forget(entry: Entry) {
    if (this.entries.delete(entry)) this.bytes -= entry.bytes;
  }

  private find(owner: string, match: (entry: Entry) => boolean) {
    const now = Date.now();
    let result: Entry | undefined;
    for (const entry of this.entries) {
      if (entry.expires <= now) this.forget(entry);
      else if (entry.owner === owner && match(entry)) result = entry;
    }
    return result;
  }

  hasLocalResponse(owner: string, id: string) {
    return !!this.find(owner, entry => entry.local && entry.id === id);
  }

  resolve(owner: string, body: Json): Json {
    const { previous_response_id: previous, conversation, ...request } = body;
    if (previous != null && conversation != null) {
      throw new GatewayHookError("Specify conversation or previous_response_id, not both.", 400);
    }
    if (request.background === true) {
      // A synchronous provider can only return an already-completed response.
      if (request.store === false) throw new GatewayHookError("Background responses require storage.", 400);
      delete request.background;
    }
    if (request.store === true) delete request.store;
    const missing = () =>
      new GatewayHookError("Responses history unavailable. Send the full input or use the native provider.", 400);
    const conversationKey = conversationId(conversation);
    if (conversation != null && !conversationKey) throw new GatewayHookError("Expected a conversation id.", 400);
    const parent =
      previous != null
        ? this.find(owner, (entry) => entry.id === previous)
        : conversationKey
          ? this.find(owner, (entry) => entry.conversation === conversationKey)
          : undefined;
    if (previous != null && !parent) throw missing();
    if (!parent && !Array.isArray(request.input)) return request;
    const history: unknown[] = [];
    if (parent) {
      const { input, response } = unpack(parent);
      for (const item of input) history.push(item);
      for (const item of response.output) history.push(item);
    }
    let expanded = parent?.bytes ?? 0;
    for (const item of items(request.input)) {
      const generated = isRecord(item) && item.type === "image_generation_call" && item.result == null && item.status == null;
      if (!isRecord(item) || (!generated && item.type !== "item_reference")) {
        history.push(item);
        continue;
      }
      const id = item.id;
      if (typeof id !== "string") throw missing();
      const entry = this.find(owner, (record) => record.itemIds.has(id));
      if (!entry) throw missing();
      expanded += entry.bytes;
      if (expanded > maxTotalBytes) throw new GatewayHookError("Responses history too large.", 413);
      const { input, response } = unpack(entry);
      const referenced = [...input, ...response.output].find(
        (v) => isRecord(v) && v.id === id && v.type !== "item_reference",
      );
      if (!referenced || (generated && (!isRecord(referenced) || referenced.type !== "image_generation_call"))) throw missing();
      history.push(referenced);
    }
    return { ...request, input: history };
  }

  discoveredTools(owner: string, id: unknown): Json[] {
    if (!owner || typeof id !== "string") return [];
    const entry = this.find(owner, record => record.id === id);
    return entry ? unpack(entry).discovered ?? [] : [];
  }

  remember(owner: string, original: Json, sent: Json, response: Json, local: boolean, discovered?: Json[]) {
    const id = response.id;
    if (
      !owner ||
      typeof id !== "string" ||
      !id ||
      id.length > 512 ||
      original.store === false ||
      sent.store === false ||
      (!local && response.store === false) ||
      !Array.isArray(response.output) ||
      (response.status && !["completed", "incomplete"].includes(String(response.status)))
    )
      return;
    if (!Array.isArray(sent.input) && typeof sent.input !== "string") return;
    const input = items(sent.input);
    // A stateless adapter reports store:false for the vendor. Only the host
    // knows whether its own bounded copy was admitted.
    const data = JSON.stringify({ input, discovered, response: local ? { ...response, store: true } : response });
    const bytes = Buffer.byteLength(data);
    if (bytes > maxEntryBytes) return;
    const existing = this.find(owner, (entry) => entry.id === id);
    if (existing) this.forget(existing);
    while (this.bytes + bytes > maxTotalBytes || this.entries.size >= maxEntries) {
      this.forget(this.entries.values().next().value!);
    }
    const itemIds = new Set<string>();
    for (const item of [...input, ...response.output]) {
      if (isRecord(item) && typeof item.id === "string" && item.type !== "item_reference") itemIds.add(item.id);
    }
    this.entries.add({
      owner,
      id,
      local,
      conversation: conversationId(original.conversation),
      expires: Date.now() + ttl,
      itemIds,
      data,
      bytes,
    });
    this.bytes += bytes;
    return true;
  }

  resource(owner: string, method: string, path: string) {
    const match = /^responses\/([\w.:-]+)(?:\/(input_items|cancel))?$/.exec(path);
    if (!match) return;
    const [, id, action] = match;
    const entry = this.find(owner, (item) => item.id === id);
    if (!entry) return;
    if (method === "DELETE" && !action && entry.local) {
      this.forget(entry);
      return Response.json({ id, object: "response.deleted", deleted: true });
    }
    if (!entry.local) return;
    if (method === "POST" && action === "cancel") {
      return Response.json({ error: { message: "This response has already completed." } }, { status: 409 });
    }
    if (method !== "GET" || action === "cancel") return new Response(null, { status: 405 });
    const { input, response } = unpack(entry);
    return Response.json(action ? { object: "list", data: input, has_more: false } : response);
  }

  deleted(owner: string, id: string) {
    const entry = this.find(owner, (item) => item.id === id);
    if (entry) this.forget(entry);
  }

  clear() {
    this.entries.clear();
    this.bytes = 0;
  }
}
