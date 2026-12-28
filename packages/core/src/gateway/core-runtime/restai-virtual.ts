import { Readable } from "node:stream";
import { parseSseEventBlock, serializeSseEvent, shiftSseContentBlockIndex } from "@miwu/core/gateway/features/hosted-web-search/sse";
import { terminalErrorFrame } from "@miwu/core/gateway/request/sse-terminal";
import { randomUUID } from "node:crypto";
import type { GatewayProviderProtocol, VirtualModelProfileConfig } from "@miwu/core/contracts/app";
import { isRecord } from "@miwu/core/gateway/internal/value";
import type { RestaiPlugins } from "./restai-plugins";
import type { ServerToolPlan } from "../features/server-tools";
import type { ServerToolTranscript } from "../features/server-tool-results";
import { renderMixedTurn } from "./restai-mixed-tools";

type Json = Record<string, unknown>;
type Call = { name: string; id: string; args: Json; original: Json };
const objects = (value: unknown): Json[] => Array.isArray(value) ? value.filter(isRecord) : [];
const object = (value: unknown): Json => isRecord(value) ? value : {};

function decorate(body: Json, profile: VirtualModelProfileConfig, protocol: GatewayProviderProtocol, refs: Map<string, string>) {
  const instructions = profile.instructions ?? {};
  const content = (existing: unknown) => [instructions.prepend, instructions.replace ?? existing, instructions.append].filter(Boolean).join("\n\n");
  if (Object.keys(instructions).length) {
    if (protocol === "anthropic_messages") {
      body.system = Array.isArray(body.system) && !instructions.replace
        ? [...(instructions.prepend ? [{ type: "text", text: instructions.prepend }] : []), ...body.system,
          ...(instructions.append ? [{ type: "text", text: instructions.append }] : [])] : content(body.system);
    } else if (protocol === "openai_chat_completions") {
      const messages = objects(body.messages);
      const system = messages.find(m => m.role === "system");
      if (system) system.content = content(system.content);
      else messages.unshift({ role: "system", content: content("") });
      body.messages = messages;
    } else if (protocol === "gemini_generate_content") {
      body.systemInstruction = { parts: [{ text: content(objects(object(body.systemInstruction).parts).map(p => p.text).join("\n")) }] };
    } else body.instructions = content(body.instructions);
  }
  if (!profile.execution?.matchMultimodal) return;
  function replace(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(replace);
    if (!isRecord(value)) return value;
    const source = object(value.source);
    const raw = value.type === "image" ? source.data ?? source.url : value.type === "image_url" || value.type === "input_image"
      ? object(value.image_url).url ?? value.image_url : object(value.inlineData).data;
    if (typeof raw === "string") {
      const id = "[media_ref:" + randomUUID() + "]";
      const base64 = source.data || value.inlineData;
      const mime = source.media_type ?? object(value.inlineData).mimeType ?? "image/png";
      refs.set(id, base64 ? "data:" + mime + ";base64," + raw : raw);
      return { ...(value.inlineData ? {} : { type: value.type === "input_image" ? "input_text" : "text" }),
        text: id + " (" + (base64 ? "base64" : "url") + ")" };
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replace(v)]));
  }
  for (const field of ["messages", "input", "contents"]) if (Array.isArray(body[field])) body[field] = replace(body[field]);
}

function parseCalls(payload: Json): Call[] {
  const message = object(objects(payload.choices)[0]?.message);
  const calls = [...objects(payload.content), ...objects(message.tool_calls), ...objects(payload.output),
    ...objects(object(objects(payload.candidates)[0]?.content).parts)];
  return calls.flatMap(original => {
    const fn = object(original.function ?? original.functionCall ?? original);
    if (!(original.function || original.functionCall || original.type === "tool_use" || original.type === "function_call") || typeof fn.name !== "string") return [];
    const args = fn.arguments ?? fn.input ?? fn.args;
    return [{ name: fn.name, id: String(original.call_id ?? original.id ?? fn.name),
      args: object(typeof args === "string" ? JSON.parse(args || "{}") : args), original }];
  });
}

const maxTurnBytes = 32 * 1024 * 1024;

async function readToolTurn(response: Response) {
  if (!response.body) throw new Error("Missing tool turn");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > maxTurnBytes) {
        await reader.cancel();
        throw new Error("Tool turn too large");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

// Reassemble only tool-call fragments. A final answer is forwarded byte for
// byte, retaining provider-specific fields, signatures and usage events.
function streamCalls(text: string, protocol: GatewayProviderProtocol): Call[] {
  const blocks = new Map<number, Json>();
  const args = new Map<number, string>();
  const calls: Call[] = [];
  let completed = false;
  for (const raw of text.split(/\r?\n\r?\n/)) {
    if (protocol === "openai_chat_completions" && /^data:\s*\[DONE\]\s*$/m.test(raw)) {
      completed = true;
      continue;
    }
    const { data: event } = parseSseEventBlock(raw);
    if (!isRecord(event)) continue;
    if (event.type === "error" || event.error || event.type === "response.failed" || event.type === "response.incomplete") {
      throw new Error("Upstream tool turn failed");
    }
    if (protocol === "anthropic_messages" && event.type === "message_stop") completed = true;
    if (protocol === "gemini_generate_content" && objects(event.candidates)[0]?.finishReason === "STOP") completed = true;
    const index = Number(event.index ?? 0);
    if (event.type === "content_block_start") blocks.set(index, object(event.content_block));
    if (event.type === "content_block_delta" && object(event.delta).partial_json) {
      args.set(index, (args.get(index) ?? "") + object(event.delta).partial_json);
    }
    if (protocol === "openai_responses" && event.type === "response.completed") {
      const response = object(event.response);
      if (Array.isArray(response.output)) {
        const completedCalls = parseCalls(response);
        return completedCalls.length ? completedCalls : calls;
      }
      completed = true;
    }
    if (event.type === "response.output_item.done") calls.push(...parseCalls({ output: [event.item] }));
    if (event.candidates) calls.push(...parseCalls(event));
    for (const item of objects(object(objects(event.choices)[0]?.delta).tool_calls)) {
      const index = Number(item.index ?? 0);
      const old = blocks.get(index);
      const fn = object(item.function);
      blocks.set(index, { type: "function", id: item.id ?? old?.id, function: {
        name: fn.name ?? object(old?.function).name, arguments: String(object(old?.function).arguments ?? "") + (fn.arguments ?? "")
      } });
    }
  }
  for (const [index, value] of args) {
    const block = blocks.get(index);
    if (block) block.input = JSON.parse(value);
  }
  const result = calls.concat(parseCalls({ content: Array.from(blocks.values()) }));
  if (result.length && !completed) throw new Error("Incomplete tool turn");
  return result;
}

function appendResults(body: Json, protocol: GatewayProviderProtocol, calls: Call[], outputs: string[]) {
  const originals = calls.map(c => c.original);
  if (protocol === "anthropic_messages") {
    body.messages = [...objects(body.messages), { role: "assistant", content: originals }, {
      role: "user", content: calls.map((c, i) => ({ type: "tool_result", tool_use_id: c.id, content: outputs[i] }))
    }];
  } else if (protocol === "openai_chat_completions") {
    body.messages = [...objects(body.messages), { role: "assistant", content: null, tool_calls: originals },
      ...calls.map((c, i) => ({ role: "tool", tool_call_id: c.id, content: outputs[i] }))];
  } else if (protocol === "gemini_generate_content") {
    body.contents = [...objects(body.contents), { role: "model", parts: originals }, {
      role: "user", parts: calls.map((c, i) => ({ functionResponse: { name: c.name, response: { output: outputs[i] } } }))
    }];
  } else {
    body.input = [...(typeof body.input === "string" ? [{ role: "user", content: body.input }] : objects(body.input)),
      ...originals, ...calls.map((c, i) => ({ type: "function_call_output", call_id: c.id, output: outputs[i] }))];
  }
  delete body.tool_choice;
}

// For Messages and Chat, relay visible text immediately. Hold tool events
// until the full arguments arrive, and expose only the final turn's stop.
async function* optimisticTurns(
  first: Response, protocol: GatewayProviderProtocol, internal: Set<string>,
  execute: (calls: Call[], text: string, stream: boolean) => Promise<string | undefined>, next: () => Promise<Response>,
  transcript?: ServerToolTranscript
): AsyncGenerator<Uint8Array> {
  let response = first;
  let started = false;
  let offset = 0;
  try {
    for (;;) {
      if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
        await response.body?.cancel();
        throw new Error("Expected an SSE continuation");
      }
      const source = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
      source.setEncoding("utf8");
      let pending = "";
      let held = "";
      let nextIndex = offset;
      for await (const chunk of source) {
        pending += chunk;
        const boundary = /\r?\n\r?\n/g;
        let start = 0;
        for (let match; (match = boundary.exec(pending));) {
          const raw = pending.slice(start, match.index);
          start = boundary.lastIndex;
          const event = parseSseEventBlock(raw);
          const data = object(event.data);
          if (data.type === "error" || data.error) {
            yield Buffer.from(raw + "\n\n");
            return;
          }
          if (data.type === "message_start") {
            if (started) continue;
            started = true;
          }
          const block = object(data.content_block);
          const chatCalls = objects(object(objects(data.choices)[0]?.delta).tool_calls);
          const tool = block.type === "tool_use" || chatCalls.length;
          if (!held && !tool && typeof data.index === "number") nextIndex = Math.max(nextIndex, offset + data.index + 1);
          const usage = data.type === "message_delta" && transcript?.updateUsage(data);
          const shifted = usage || offset && typeof data.index === "number" ? serializeSseEvent(shiftSseContentBlockIndex(event, 0, offset)) : raw;
          const packet = shifted + "\n\n";
          if (held || tool) {
            held += packet;
            if (held.length > maxTurnBytes) throw new Error("Tool turn too large");
          } else yield Buffer.from(packet);
        }
        pending = pending.slice(start);
        if (pending.length > 8 * 1024 * 1024) throw new Error("SSE event too large");
      }
      const calls = held ? streamCalls(held, protocol) : [];
      if (!calls.some(call => internal.has(call.name))) {
        if (held || pending) yield Buffer.from(held + pending);
        return;
      }
      if (pending.trim()) throw new Error("Incomplete tool turn");
      let mixed = await execute(calls, held, true);
      const blocks = transcript?.takeClaudeEvents(nextIndex);
      if (blocks?.count) {
        yield Buffer.from(blocks.text);
        nextIndex += blocks.count;
      }
      if (mixed !== undefined) {
        if (blocks?.count) {
          mixed = mixed.split(/\r?\n\r?\n/).filter(Boolean).map(raw => {
            const event = parseSseEventBlock(raw);
            if (isRecord(event.data) && event.data.type === "message_delta") transcript?.updateUsage(event.data);
            return serializeSseEvent(shiftSseContentBlockIndex(event, 0, blocks.count)) + "\n\n";
          }).join("");
        }
        yield Buffer.from(mixed);
        return;
      }
      offset = nextIndex;
      response = await next();
    }
  } catch {
    yield terminalErrorFrame(undefined, protocol);
  }
}

export async function runVirtualModel(plugins: RestaiPlugins, profile: VirtualModelProfileConfig, protocol: GatewayProviderProtocol,
  request: Json, signal: AbortSignal | undefined, dispatch: (body: Json) => Promise<Response>): Promise<Response> {
  const refs = new Map<string, string>();
  const body = structuredClone(request);
  decorate(body, profile, protocol, refs);
  const tools = profile.tools ?? [];
  const internal = new Set(tools.filter(t => t.visibility === "internal").map(t => t.name));
  if (internal.size && protocol === "anthropic_messages" && Object.hasOwn(request, "safeguards")) {
    return Response.json({ error: { message: "Server safeguards require client-owned tool execution. Select a model without internal tools." } }, { status: 400 });
  }
  if (internal.size && profile.execution?.mode === "decorate_only") {
    return Response.json({ error: { message: "Internal tools require tool loop execution." } }, { status: 400 });
  }
  if (profile.execution?.clientToolsPolicy === "deny" && objects(body.tools).length) {
    return Response.json({ error: { message: "This virtual model does not allow client supplied tools." } }, { status: 400 });
  }
  const catalog = new Map<string, { client: RestaiPlugins["clients"][number]; definition: Json }>();
  if (internal.size) {
    for (const entry of await plugins.discoverTools()) {
      if (!catalog.has(entry.definition.name)) catalog.set(entry.definition.name, entry);
    }
  }
  const declared = tools.map(tool => {
    const definition = catalog.get(tool.name)?.definition;
    const description = tool.description ?? definition?.description ?? tool.name;
    const parameters = tool.inputSchema ?? definition?.inputSchema ?? { type: "object", properties: {} };
    const fn = { name: tool.name, description, parameters };
    if (protocol === "anthropic_messages") return { name: tool.name, description, input_schema: parameters };
    if (protocol === "openai_chat_completions") return { type: "function", function: fn };
    if (protocol === "gemini_generate_content") return { functionDeclarations: [fn] };
    return { type: "function", ...fn };
  });
  const existing = profile.execution?.clientToolsPolicy === "deny" ? [] : objects(body.tools).filter(t =>
    !tools.some(tool => tool.name === (t.name ?? object(t.function).name)));
  if (declared.length || body.tools) body.tools = existing.concat(declared);
  if (profile.execution?.clientToolsPolicy === "deny") delete body.tool_choice;
  if (profile.toolChoice) body.tool_choice = profile.toolChoice;
  async function execute(calls: Call[], text: string, stream: boolean) {
    const owned = calls.filter(call => internal.has(call.name));
    const mixed = owned.length !== calls.length;
    if (mixed) {
      const clientNames = new Set(objects(body.tools).flatMap(tool => [
        tool.name, object(tool.function).name, ...objects(tool.functionDeclarations).map(fn => fn.name)
      ]));
      if (calls.some(call => !clientNames.has(call.name))) throw new Error("Unknown tool in mixed turn");
    }
    const outputs: string[] = [];
    for (const call of owned) {
      signal?.throwIfAborted();
      const entry = catalog.get(call.name);
      if (!entry || !internal.has(call.name)) throw new Error("Unavailable internal MCP tool");
      const args = JSON.parse(JSON.stringify(call.args), (_key, value) => refs.get(value) ?? value);
      const emit = (type: string) => plugins.lifecycle?.emit("agent", { eventId: randomUUID(), type, toolName: call.name, id: call.id });
      emit("tool.start");
      let result: unknown;
      try {
        result = await entry.client.callTool(call.name, args);
      } catch (error) {
        emit("tool.error");
        throw error;
      }
      emit("tool.complete");
      const content = objects(object(result).content);
      outputs.push(content.length && content.every(item => item.type === "text") ? content.map(item => item.text).join("\n") : JSON.stringify(result));
    }
    if (mixed) return renderMixedTurn(text, stream, owned.map((call, i) => ({ ...call, text: outputs[i] })));
    appendResults(body, protocol, calls, outputs);
  }

  signal?.throwIfAborted();
  if (!internal.size || profile.execution?.mode !== "tool_loop") return dispatch(body);
  return runToolLoop(body, protocol, signal, dispatch, internal, execute, profile.execution.streamMode === "optimistic");
}

export function runGatewayTools(body: Json, protocol: GatewayProviderProtocol, signal: AbortSignal,
  dispatch: (body: Json) => Promise<Response>, search?: { name: string; resolve: (args: Json) => string }, server?: ServerToolPlan) {
  const handlers = new Map(server?.handlers);
  if (search) handlers.set(search.name, { remaining: 4, run: async args => search.resolve(args) });
  const internal = new Set(handlers.keys());
  let remaining = server?.maxCalls ?? 0;
  return runToolLoop(body, protocol, signal, dispatch, internal, async (calls, text, stream) => {
    const owned = calls.filter(call => internal.has(call.name));
    // A guessed name must not execute a deferred or previously depleted tool.
    const visible = new Set(objects(body.tools).flatMap(t =>
      [t.name, object(t.function).name, ...objects(t.functionDeclarations).map(fn => fn.name)]));
    if (owned.some(call => !visible.has(call.name))) throw new Error("Tool was not available in this turn");
    const results = [];
    for (const call of owned) {
      signal.throwIfAborted();
      const handler = handlers.get(call.name)!;
      if (!handler.remaining || (call.name !== search?.name && remaining <= 0)) throw new Error("Tool call limit exceeded");
      handler.remaining--;
      if (call.name !== search?.name) remaining--;
      const output = await handler.run(call.args, signal);
      results.push({ ...call, text: output });
    }
    if (server?.transcript.waitingForApproval) return server.transcript.approvalTurn(text, stream);
    if (calls.length !== owned.length) return renderMixedTurn(text, stream, results.map(result =>
      result.name === search?.name ? result : { ...result, text: "See the server tool result." }));
    appendResults(body, protocol, owned, results.map(result => result.text));
    // Discovery can repopulate the tool list. Reapply depleted limits after
    // each turn so it cannot re-enable a previously exhausted server tool.
    body.tools = objects(body.tools).filter(t => {
      const name = t.name ?? object(t.function).name ?? objects(t.functionDeclarations)[0]?.name;
      const entry = handlers.get(String(name));
      return !entry || (entry.remaining > 0 && (name === search?.name || remaining > 0));
    });
    if (!objects(body.tools).length) delete body.tools;
  }, true, server?.transcript);
}

async function runToolLoop(body: Json, protocol: GatewayProviderProtocol, signal: AbortSignal | undefined,
  dispatch: (body: Json) => Promise<Response>, internal: Set<string>,
  execute: (calls: Call[], text: string, stream: boolean) => Promise<string | undefined>, optimistic: boolean, transcript?: ServerToolTranscript) {
  for (;;) {
    signal?.throwIfAborted();
    const response = await dispatch(body);
    if (!response.ok) return response;
    const stream = response.headers.get("content-type")?.includes("text/event-stream");
    if (stream && optimistic && (protocol === "anthropic_messages" || protocol === "openai_chat_completions")) {
      const turns = optimisticTurns(response, protocol, internal, execute, () => dispatch(body), transcript);
      const output = Readable.toWeb(Readable.from(turns, { objectMode: false }));
      return new Response(output as ReadableStream<Uint8Array>, { status: response.status, headers: response.headers });
    }
    let text: string;
    let calls: Call[];
    try {
      text = await readToolTurn(response);
      calls = stream ? streamCalls(text, protocol) : parseCalls(JSON.parse(text));
    } catch {
      return Response.json({ error: { message: "Invalid or incomplete tool turn" } }, { status: 502 });
    }
    try {
      const final = calls.some(c => internal.has(c.name)) ? await execute(calls, text, Boolean(stream)) : text;
      if (final !== undefined) {
        const headers = new Headers(response.headers);
        headers.delete("content-length");
        return new Response(transcript?.render(final, Boolean(stream)) ?? final, { status: response.status, headers });
      }
    } catch {
      return Response.json({ error: { message: "Failed to execute internal tool" } }, { status: 502 });
    }
  }
}
