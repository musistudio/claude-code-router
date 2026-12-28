import type { GatewayProviderProtocol } from "@miwu/core/contracts/app";
import { randomUUID } from "node:crypto";
import { isRecord } from "../internal/value";
import { anthropicWebSearchProtocolBlocks, anthropicWebSearchSseEventsForBlock } from "./hosted-web-search/evidence";
import { parseSseEvents, serializeSseEvent, sseEventFromValue } from "./hosted-web-search/sse";
import type { WebOutcome } from "./server-tool-web";

type Json = Record<string, unknown>;

export class ServerToolTranscript {
  private readonly blocks: Json[] = [];
  private readonly sources = new Map<string, string>();
  private readonly usage: Record<string, number> = {};
  private emitted = 0;
  waitingForApproval = false;
  onApproval?: (response: Json) => void;
  private readonly queries: string[] = [];
  private readonly imageQueries: string[] = [];
  private readonly imageChunks: Json[] = [];
  constructor(private readonly protocol: GatewayProviderProtocol, private readonly request: Json) {}
  private get claude() { return this.protocol === "anthropic_messages"; }

  restoreDeclarations(event: Json) {
    if (this.claude) return false;
    const response = isRecord(event.response) ? event.response : event;
    let changed = false;
    // Some Responses providers echo the full translated catalog. Only the
    // original declarations should be visible to the agent or its history.
    if (Array.isArray(response.tools)) {
      response.tools = Array.isArray(this.request.tools) ? this.request.tools.map(tool => {
        if (!isRecord(tool) || tool.type !== "mcp") return tool;
        const { authorization, headers, ...safe } = tool;
        return safe;
      }) : this.request.tools;
      changed = true;
    }
    if (isRecord(response.tool_choice) && /^miwu_(?:web_|image_search|find_in_page|image_generation|mcp_)/.test(String(response.tool_choice.name))) {
      response.tool_choice = this.request.tool_choice ?? "auto";
      changed = true;
    }
    return changed;
  }

  add({ kind, input, pattern, results, error }: WebOutcome) {
    const id = randomUUID().replaceAll("-", "");
    const images = kind === "image_search";
    const search = kind === "web_search" || images;
    if (!this.claude) {
      if (!images || this.protocol === "openai_responses") {
        for (const result of results) this.sources.set(result.url, result.title);
      }
      if (this.protocol !== "openai_responses") {
        if (!error && images) {
          this.imageQueries.push(input);
          for (const item of results) this.imageChunks.push({ image: {
            imageUri: item.imageUrl, sourceUri: item.url === item.imageUrl ? undefined : item.url, title: item.title
          } });
        } else if (!error) this.queries.push(input);
        return;
      }
      const action = search ? { type: "search", query: input, sources: results.map(({ url }) => ({ type: "url", url })) }
        : kind === "find_in_page" ? { type: "find_in_page", url: input, pattern } : { type: "open_page", url: input };
      const options = Array.isArray(this.request.tools) && this.request.tools.find(item => isRecord(item) && item.image_settings)?.image_settings;
      const include = Array.isArray(this.request.include) && this.request.include.includes("web_search_call.results");
      const items = images && include ? results.map(item => ({
        type: "image_result", image_url: item.imageUrl, thumbnail_url: item.thumbnailUrl,
        source_website_url: item.url === item.imageUrl ? undefined : item.url,
        caption: options?.caption === false ? undefined : item.title
      })) : undefined;
      this.blocks.push({ type: "web_search_call", id: "ws_" + id, status: error ? "failed" : "completed", action,
        ...(items && { results: items }) });
      return;
    }
    const counter = kind + "_requests";
    this.usage[counter] = (this.usage[counter] ?? 0) + 1;
    if (search && !error) {
      this.blocks.push(...anthropicWebSearchProtocolBlocks([{
        completedAtMs: Date.now(), engine: "toolhub", query: input, results, searchUrl: "", toolName: kind
      }], id));
      return;
    }
    const toolId = "srvtoolu_" + id;
    const content = error
      ? { type: kind + "_tool_result_error", error_code: error === "cache_miss" ? "unavailable" : error }
      : { type: "web_fetch_result", url: input, retrieved_at: new Date().toISOString(), content: {
        type: "document", title: results[0].title, source: { type: "text", media_type: "text/plain", data: results[0].content }
      } };
    this.blocks.push({ type: "server_tool_use", name: kind, id: toolId, input: { [search ? "query" : "url"]: input } },
      { type: kind + "_tool_result", tool_use_id: toolId, content });
  }

  addImage(prompt: string, result: string | undefined, edit: boolean, format?: string) {
    this.blocks.push({ type: "image_generation_call", id: "ig_" + randomUUID().replaceAll("-", ""),
      status: result ? "completed" : "failed", action: edit ? "edit" : "generate",
      revised_prompt: prompt, result: result ?? null, output_format: format });
  }

  listRemote(label: string, tools: Json[]) {
    if (!this.claude) this.blocks.push({ type: "mcp_list_tools", id: "mcpl_" + randomUUID().replaceAll("-", ""),
      server_label: label, tools, error: null });
  }

  requestApproval(block: Json) {
    this.waitingForApproval = true;
    this.blocks.push(block);
  }

  addRemote(label: string, name: string, input: Json, content: Json[], output: string, error?: string, approval?: string) {
    const id = "mcptoolu_" + randomUUID().replaceAll("-", "");
    if (this.claude) {
      this.blocks.push({ type: "mcp_tool_use", id, name, server_name: label, input },
        { type: "mcp_tool_result", tool_use_id: id, content, is_error: !!error });
    } else {
      this.blocks.push({ type: "mcp_call", id: "mcp_" + randomUUID().replaceAll("-", ""),
        server_label: label, name, arguments: JSON.stringify(input), approval_request_id: approval ?? null,
        status: error ? "failed" : "completed", output, error: error ?? null });
    }
  }

  // End the Responses turn before another model request. A later approval
  // response can only consume arguments saved by the gateway.
  approvalTurn(text: string, stream: boolean) {
    const events = stream ? parseSseEvents(text) : [];
    const final = events.find(e => isRecord(e.data) && e.data.type === "response.completed")?.data;
    const payload = stream && isRecord(final) ? final.response : JSON.parse(text);
    if (!isRecord(payload)) throw new Error("Missing approval response");
    payload.output = [];
    this.onApproval?.(this.responseSnapshot(payload));
    if (!stream) return JSON.stringify(payload);
    return events.filter(e => isRecord(e.data) && ["response.created", "response.in_progress", "response.completed"].includes(String(e.data.type)))
      .map(serializeSseEvent).join("\n\n") + "\n\n";
  }

  private annotate(part: Json) {
    const text = part.text;
    if (part.type !== "output_text" || typeof text !== "string") return;
    const annotations = Array.isArray(part.annotations) ? [...part.annotations] : [];
    for (const [url, title] of this.sources) {
      const start = text.indexOf(url);
      if (start < 0 || annotations.some(a => a.url === url)) continue;
      const end = start + url.length;
      if (end < text.length && !/[\s)\]>"'，。]/.test(text[end])) continue;
      annotations.push({ type: "url_citation", url, title, start_index: start, end_index: end });
    }
    part.annotations = annotations;
  }

  private annotateMessage(item: Json) {
    if (item.type === "message" && Array.isArray(item.content)) {
      for (const part of item.content) if (isRecord(part)) this.annotate(part);
    }
  }

  responseSnapshot(payload: Json) {
    if (!this.blocks.length || !Array.isArray(payload.output)) return payload;
    const items = structuredClone(payload.output);
    for (const item of items) if (isRecord(item)) this.annotateMessage(item);
    return { ...payload, output: [...this.blocks, ...items] };
  }

  updateUsage(payload: Json) {
    if (!this.claude || !this.blocks.length) return false;
    const usage = isRecord(payload.usage) ? payload.usage : {};
    payload.usage = { ...usage, server_tool_use: { ...(isRecord(usage.server_tool_use) ? usage.server_tool_use : {}), ...this.usage } };
    return true;
  }

  takeClaudeEvents(index: number) {
    const pending = this.blocks.slice(this.emitted);
    this.emitted = this.blocks.length;
    const events = pending.flatMap((block, i) => anthropicWebSearchSseEventsForBlock(block, index + i));
    return { text: events.map(event => serializeSseEvent(event) + "\n\n").join(""), count: pending.length };
  }

  // Responses streams have one sequence and output index space, including
  // the final response.completed snapshot. Keep both views identical.
  render(text: string, stream: boolean) {
    if (this.protocol === "gemini_generate_content" && (this.queries.length || this.imageQueries.length)) {
      const events = stream ? parseSseEvents(text) : [{ data: JSON.parse(text) }];
      for (const event of [...events].reverse()) {
        const item = event.data;
        const candidate = isRecord(item) && Array.isArray(item.candidates) && item.candidates[0];
        if (!isRecord(candidate)) continue;
        candidate.groundingMetadata ??= {
          webSearchQueries: this.queries,
          ...(this.imageQueries.length && { imageSearchQueries: this.imageQueries }),
          groundingChunks: [...[...this.sources].map(([uri, title]) => ({ web: { uri, title } })), ...this.imageChunks]
        };
        break;
      }
      return stream ? events.map(serializeSseEvent).join("\n\n") + "\n\n" : JSON.stringify(events[0].data);
    }
    if (!this.blocks.length) return text;
    if (!stream) {
      const payload = JSON.parse(text);
      if (this.claude) {
        this.updateUsage(payload);
        payload.content = [...this.blocks, ...payload.content];
      } else return JSON.stringify(this.responseSnapshot(payload));
      return JSON.stringify(payload);
    }
    const events = parseSseEvents(text);
    let inserted = false;
    let sequence = 0;
    const output = events.flatMap(event => {
      const item = event.data;
      if (!isRecord(item)) return [event];
      const prefix = [];
      if (!inserted && !["response.created", "response.in_progress", "response.queued"].includes(String(item.type))) {
        inserted = true;
        for (const [output_index, block] of this.blocks.entries()) {
          for (const done of [false, true]) {
            if (done && block.type !== "mcp_approval_request") {
              const states = block.type === "image_generation_call" ? ["in_progress", "generating"] :
                block.type === "web_search_call" ? ["in_progress", "searching"] : ["in_progress"];
              for (const state of [...states, block.status === "failed" ? "failed" : "completed"]) {
                prefix.push(sseEventFromValue({ type: "response." + block.type + "." + state, output_index,
                  sequence_number: sequence++, item_id: block.id }));
              }
            }
            const type = done ? "response.output_item.done" : "response.output_item.added";
            const item = done || block.type === "mcp_approval_request" ? block :
              { ...block, status: "in_progress", result: undefined, results: undefined, output: undefined, tools: undefined };
            prefix.push(sseEventFromValue({ type, output_index, sequence_number: sequence++, item }));
          }
        }
      }
      if (typeof item.output_index === "number") item.output_index += this.blocks.length;
      if (isRecord(item.item)) this.annotateMessage(item.item);
      if (isRecord(item.part)) this.annotate(item.part);
      if (isRecord(item.response) && ["response.completed", "response.incomplete"].includes(String(item.type)))
        item.response = this.responseSnapshot(item.response);
      item.sequence_number = sequence++;
      return [...prefix, event];
    });
    return output.map(serializeSseEvent).join("\n\n") + "\n\n";
  }
}
