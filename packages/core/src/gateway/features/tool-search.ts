import { createHash } from "node:crypto";
import type { AppConfig, GatewayProviderProtocol } from "@miwu/core/contracts/app";
import { agentMcpMode, clientOwnsDiscovery, gatewayToolSearch, mergeGlobalMcpServers, serverImageModel } from "@miwu/core/contracts/mcp";
import { rankTools } from "@miwu/core/mcp/tool-search";
import { isRecord, stringValue } from "../internal/value";
import { withoutDeferredToolFlags } from "./deferred-tools";

type Json = Record<string, unknown>;
const rows = (value: unknown): Json[] => Array.isArray(value) ? value.filter(isRecord) : [];
const querySchema = {
  type: "object", properties: { query: { type: "string", description: "Task, tool name or keywords" } },
  required: ["query"], additionalProperties: false
};

export type ToolSearchPlan = {
  body: Json;
  // Only the synthetic search is handled here. Real calls always go back to the client.
  local?: { name: string; resolve: (args: Json) => string };
  restore?: (event: Json) => boolean | null;
  discovered?: Json[];
};

function normalizeClaudeHistory(body: Json, loaded: Set<string>) {
  const reference = (part: unknown) => {
    if (!isRecord(part) || part.type !== "tool_reference" || typeof part.tool_name !== "string") return part;
    loaded.add(part.tool_name);
    return { type: "text", text: "Loaded tool: " + part.tool_name };
  };
  for (const message of rows(body.messages)) {
    if (!Array.isArray(message.content)) continue;
    message.content = message.content.map((block: unknown) => {
      if (!isRecord(block)) return block;
      if (block.type === "tool_use" && typeof block.name === "string") loaded.add(block.name);
      if (block.type === "tool_result" && Array.isArray(block.content)) return { ...block, content: block.content.map(reference) };
      if (block.type === "tool_search_tool_result") {
        const refs = isRecord(block.content) ? rows(block.content.tool_references) : [];
        return { type: "text", text: JSON.stringify(refs.map(reference)) };
      }
      if (block.type === "server_tool_use" && String(block.name).startsWith("tool_search_tool_")) {
        return { type: "text", text: "Tool search: " + JSON.stringify(block.input) };
      }
      return reference(block);
    });
  }
}

// Responses namespaces don't exist in Chat or Messages. Use a stable wire
// name even when two servers export the same function or the name is long.
function responseNames(reserved: Set<string>) {
  const aliases = new Map<string, { namespace: string; name: string }>();
  function flatten(namespace: string, name: string) {
    const key = JSON.stringify([namespace, name]);
    const label = (namespace + "__" + name).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 12);
    const alias = uniqueName(reserved, label + "_" + hash);
    aliases.set(alias, { namespace, name });
    return alias;
  }
  return { aliases, flatten };
}

function responseRestorer(aliases: ReturnType<typeof responseNames>["aliases"], search?: string) {
  const searchIndices = new Set<number>();
  function restore(item: Json) {
    if (item.type !== "function_call" || typeof item.name !== "string") return false;
    if (search && item.name === search) {
      let args = item.arguments;
      if (typeof args === "string") {
        try { args = JSON.parse(args || "{}"); } catch { return false; }
      }
      delete item.name;
      Object.assign(item, { type: "tool_search_call", execution: "client", arguments: args });
      return true;
    }
    const original = aliases.get(item.name);
    if (!original) return false;
    Object.assign(item, original);
    return true;
  }
  return (event: Json) => {
    const index = Number(event.output_index);
    if (searchIndices.has(index) && String(event.type).startsWith("response.function_call_arguments.")) return null;
    let changed = false;
    if (isRecord(event.item)) {
      changed = restore(event.item);
      if (event.item.type === "tool_search_call") searchIndices.add(index);
    }
    const response = isRecord(event.response) ? event.response : event;
    for (const item of rows(response.output)) if (restore(item)) changed = true;
    return changed;
  };
}

function uniqueName(names: Set<string>, base: string) {
  let name = base;
  for (let i = 2; names.has(name); i++) name = base + "_" + i;
  return name;
}

function normalizeResponses(body: Json, tools: Json[], loaded: Set<string>, clientSearch: Json | undefined, prior: Json[]) {
  const outputs = rows(body.input).filter(item => item.type === "tool_search_output");
  const reserved = new Set<string>();
  for (const tool of [...tools, ...prior, ...outputs.flatMap(item => rows(item.tools))]) {
    if (tool.type === "function" && typeof tool.name === "string") reserved.add(tool.name);
  }
  const { flatten, aliases } = responseNames(reserved);
  const search = uniqueName(reserved, "tool_search");
  function definitions(tool: Json): Json[] {
    if (tool.type !== "namespace" || typeof tool.name !== "string") return [tool];
    const namespace = tool.name;
    const members = rows(tool.tools);
    const functions: Json[] = members.filter(fn => fn.type === "function" && typeof fn.name === "string").map(fn => ({
      ...fn, name: flatten(namespace, String(fn.name)),
      defer_loading: tool.defer_loading === true || fn.defer_loading === true
    }));
    const other = members.filter(fn => fn.type !== "function");
    if (other.length) functions.push({ ...tool, tools: other });
    return functions;
  }
  const declarations = tools.flatMap(definitions);
  // Rebuild the catalog from this conversation only. A current declaration
  // always takes precedence over an older returned schema.
  const known = new Set(declarations.map(tool => tool.name));
  const discovered = new Map<string, Json>();
  function load(entries: Json[]) {
    const names: string[] = [];
    for (const entry of entries) {
      for (const fn of definitions(entry)) {
        if (fn.type !== "function" || typeof fn.name !== "string") continue;
        names.push(fn.name);
        loaded.add(fn.name);
        const original = aliases.get(fn.name);
        discovered.set(fn.name, original
          ? { type: "namespace", name: original.namespace, tools: [{ ...fn, name: original.name }] }
          : fn);
      }
    }
    return names;
  }
  load(prior);
  if (clientSearch) declarations.push({
    type: "function", name: search, strict: false,
    description: clientSearch.description || "Search deferred tools before calling them.",
    parameters: clientSearch.parameters ?? querySchema
  });
  if (Array.isArray(body.input)) body.input = body.input.map((item: unknown) => {
    if (!isRecord(item)) return item;
    if (item.type === "tool_search_call") {
      if (!item.call_id) return { role: "assistant", content: "Tool search: " + JSON.stringify(item.arguments) };
      return { type: "function_call", name: search, call_id: item.call_id,
        arguments: typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments ?? {}) };
    }
    if (item.type === "tool_search_output") {
      const names = load(rows(item.tools));
      const output = JSON.stringify({ loaded: names });
      return item.call_id ? { type: "function_call_output", call_id: item.call_id, output } : { role: "user", content: output };
    }
    if (item.type === "function_call" && typeof item.name === "string") {
      const { namespace, ...rest } = item;
      const name = typeof namespace === "string" ? flatten(namespace, item.name) : item.name;
      loaded.add(name);
      return { ...rest, name };
    }
    return item;
  });
  if (isRecord(body.tool_choice)) {
    const choice = body.tool_choice;
    if (choice.type === "tool_search" && clientSearch) body.tool_choice = { type: "function", name: search };
    else if (typeof choice.namespace === "string" && typeof choice.name === "string") {
      body.tool_choice = { type: "function", name: flatten(choice.namespace, choice.name) };
    }
  }
  for (const [name, entry] of discovered) {
    if (!known.has(name)) declarations.push(...definitions(entry));
  }
  return { declarations, discovered: [...discovered.values()], restore: responseRestorer(aliases, clientSearch ? search : undefined) };
}

export function prepareToolSearch(config: AppConfig, client: GatewayProviderProtocol, upstream: GatewayProviderProtocol,
  supported: boolean, request: Json, options: { socket?: boolean; previous?: () => Json[]; handlers?: ReadonlyMap<string, unknown> } = {}): ToolSearchPlan | undefined {
  if (client !== "anthropic_messages" && client !== "openai_responses") return;
  const claude = client === "anthropic_messages";
  const tools = rows(request.tools);
  const hostedDeferred = tools.some(tool => tool.defer_loading === true && options.handlers?.has(String(tool.name)));
  if (!gatewayToolSearch(config) && !hostedDeferred) {
    // Direct Codex MCP tools are namespaced even with discovery disabled.
    // Flatten the catalog when the managed namespace is present. Execution stays with Codex.
    if (claude || !serverImageModel(config) || (client === upstream && supported)) return;
    const media = tools.filter(t => t.type === "namespace" && /^mcp__miwu[-_]tools$/.test(String(t.name)));
    if (!media.length) return;
    const body = { ...request };
    const translated = normalizeResponses(body, tools, new Set(), undefined, []);
    body.tools = translated.declarations;
    return { body, restore: translated.restore };
  }
  const clientSearch = tools.find(t => claude ? t.name === "ToolSearch" && !String(t.type).startsWith("tool_search_tool_")
    : t.type === "tool_search" && t.execution === "client");
  const hosted = tools.find(t => claude ? String(t.type).startsWith("tool_search_tool_") : t.type === "tool_search" && t !== clientSearch);
  const servers = mergeGlobalMcpServers(config).filter(s => agentMcpMode(s, true) === "deferred" && clientOwnsDiscovery(config, s));
  const managed = (tool: Json) => servers.some(s => typeof tool.name === "string" &&
    (tool.name.startsWith("mcp__" + s.name + "__") || (tool.type === "namespace" && [s.name, "mcp__" + s.name].includes(tool.name))));
  const eagerMcp = !clientSearch && !hosted && tools.some(managed);
  if (!hostedDeferred && !eagerMcp && config.toolHub.searchMode !== "gateway" && client === upstream && supported) return;
  const prior = !claude && request.previous_response_id && clientSearch ? options.previous?.() ?? [] : [];
  const history = claude
    ? rows(request.messages).some(message => rows(message.content).some(block =>
        block.type === "tool_search_tool_result" || (block.type === "tool_result" && rows(block.content).some(p => p.type === "tool_reference"))))
    : rows(request.input).some(item => item.type === "tool_search_output" || item.type === "tool_search_call");
  if (!clientSearch && !hosted && !history && !eagerMcp && !tools.some(t => t.defer_loading === true || t.type === "namespace")) return;

  const body = { ...request };
  const loaded = new Set<string>();
  const plan: ToolSearchPlan = { body };
  let declarations = tools.filter(t => t !== hosted && (claude || t !== clientSearch))
    .map(t => eagerMcp && managed(t) ? { ...t, defer_loading: true } : t);
  if (claude) {
    if (Array.isArray(request.messages)) body.messages = request.messages.map(item => isRecord(item) ? { ...item } : item);
    normalizeClaudeHistory(body, loaded);
  } else {
    const translated = normalizeResponses(body, declarations, loaded, clientSearch, prior);
    if (translated.discovered.length) plan.discovered = translated.discovered;
    declarations = translated.declarations;
    plan.restore = translated.restore;
  }
  const forced = isRecord(body.tool_choice) ? body.tool_choice.name : undefined;
  const deferred = declarations.filter(t => t !== clientSearch && typeof t.name === "string" &&
    (claude || t.type === "function") && t.defer_loading === true && !loaded.has(t.name) && t.name !== forced);
  const forcedSearch = hosted && isRecord(body.tool_choice) &&
    ((hosted.name && body.tool_choice.name === hosted.name) || body.tool_choice.type === "tool_search");
  if (forcedSearch) delete body.tool_choice;
  const hidden = new Set(deferred);
  const visible = declarations.filter(t => !hidden.has(t));
  // When the client owns discovery, only load definitions it has returned.
  // Otherwise the host supplies a bounded search loop for clients with a flat catalog.
  // Client discovery cannot see a server-side MCP catalog.
  const searchable = clientSearch ? deferred.filter(t => options.handlers?.has(String(t.name))) : deferred;
  if (searchable.length) {
    if (options.socket || body.safeguards != null) visible.push(...searchable);
    else {
      const name = uniqueName(new Set(declarations.map(t => String(t.name))), "miwu_tool_search");
      const description = "Search available tools by task or tool name. Search first if a needed tool is missing. Then call the matching function directly.";
      visible.push(claude ? { name, description, input_schema: querySchema } : { type: "function", name, description, parameters: querySchema });
      if (forcedSearch) {
        body.tool_choice = { type: claude ? "tool" : "function", name };
      }
      plan.local = { name, resolve(args) {
        const query = stringValue(args.query)?.slice(0, 4096);
        if (!query) return "Provide a search query.";
        const hits = rankTools(searchable, query, t => ({ names: [String(t.name)], description: stringValue(t.description) }));
        const matches = hits[0]?.exact ? hits.filter(hit => hit.exact) : hits;
        const selected = matches.slice(0, Math.max(1, Math.min(20, config.toolHub.maxTools ?? 10)));
        for (const { tool } of selected) {
          if (hidden.delete(tool)) visible.push(tool);
        }
        body.tools = withoutDeferredToolFlags({ tools: visible }).tools;
        return JSON.stringify({ loaded: selected.map(hit => hit.tool.name) });
      } };
    }
  }
  body.tools = withoutDeferredToolFlags({ tools: visible }).tools;
  return plan;
}
