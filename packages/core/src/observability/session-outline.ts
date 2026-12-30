import type { SessionTokenOutline } from "../contracts/app";

type Category = keyof SessionTokenOutline["tokens"];
type Payload = Record<string, unknown>;

function record(value: unknown): Payload {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Payload : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

export function shortTitle(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  return value.slice(0, 512).replace(/\s+/g, " ").trim().slice(0, 120) || undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : typeof record(value).text === "string" ? String(record(value).text) : "";
}

function messages(body: Payload) {
  return list(body.messages ?? body.input ?? body.contents);
}

function specialCategory(value: string): Category | undefined {
  if (/^\s*(?:<summary>|This session is being continued from a previous conversation|A(nother)? language model started to solve this problem)/i.test(value)) return "summary";
  if (/^\s*(?:<(?:skills_instructions|available_skills|skills?)(?:\s|>)|#{1,4} (?:Available skills|Skills|SKILL\.md)\s*(?:\n|$)|Base directory for this skill:|(?:<system-reminder>\s*)?The following skills are available)/i.test(value)) return "skills";
  if (/^\s*(?:Current runtime context\.|This snapshot supersedes earlier runtime-context snapshots\.|<system-reminder>|<environment_context>|<user_instructions>|<instructions>|# (?:AGENTS|CLAUDE)\.md\b|<command-|<local-command-)/i.test(value)) return "instructions";
}

export function sessionLabels(payload: unknown) {
  const body = record(payload);
  const metadata = record(body.metadata);
  const title = shortTitle(metadata.session_title ?? metadata.sessionTitle ?? metadata.thread_name ?? metadata.title
    ?? body.session_title ?? body.sessionTitle ?? body.conversation_title ?? body.title);
  for (const item of messages(body)) {
    const message = record(item);
    if (typeof item !== "string" && message.role !== "user") continue;
    for (const part of list(message.content ?? message.parts ?? item)) {
      const value = text(part);
      if (value.trim() && !specialCategory(value)) return { title, prompt: shortTitle(value) };
    }
  }
  return { title };
}

// Relative weights, calibrated to the logged prompt count. Count non-ASCII
// characters separately so Chinese prose isn't treated as four letters per token.
function weight(value: unknown): number {
  if (value == null) return 0;
  const source = typeof value === "string" ? value : JSON.stringify(value);
  let units = 0;
  for (let i = 0; i < source.length; i++) units += source.charCodeAt(i) > 127 ? 4 : 1;
  return Math.ceil(units / 4);
}

function readsSkillFile(args: unknown): boolean {
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      return false;
    }
  }
  const path = record(args).file_path ?? record(args).path;
  return typeof path === "string" && /(?:^|[\\/])SKILL\.md$/i.test(path);
}

export function buildTokenOutline(
  payload: unknown, usage: { provider: string; model: string; createdAt: string; promptTokens: number }
): SessionTokenOutline | undefined {
  const body = record(payload);
  // A continuation only carries a delta. Its usage includes invisible history.
  if (body.previous_response_id || body.cachedContent || !messages(body).length) return;
  const tokens: SessionTokenOutline["tokens"] = {
    system: 0, definitions: 0, instructions: 0, skills: 0, user: 0,
    assistant: 0, reasoning: 0, calls: 0, results: 0, summary: 0
  };
  const names = new Map<string, string>();
  const skillReads = new Set<string>();
  const tools = new Map<string, SessionTokenOutline["tools"][number]>();

  // Some clients concatenate several instruction types or inline reasoning
  // in a single text block. Assign marked spans only once, retaining the rest.
  function addText(block: unknown, fallback: Category) {
    const value = text(block);
    const markers = fallback === "assistant"
      ? /<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi
      : /<(skills_instructions|available_skills|skills?)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi;
    const remainder = value.replace(markers, "");
    const size = weight(block);
    const category = fallback === "assistant" ? fallback : specialCategory(remainder) ?? fallback;
    if (remainder === value) {
      tokens[category] += size;
      return;
    }
    const remainingSize = remainder.trim() ? weight(remainder) : 0;
    tokens[fallback === "assistant" ? "reasoning" : "skills"] += size - remainingSize;
    tokens[category] += remainingSize;
  }

  for (const part of list(body.system ?? body.instructions ?? body.systemInstruction)) {
    for (const block of list(record(part).parts ?? part)) addText(block, "system");
  }
  tokens.definitions = list(body.tools ?? body.functions).reduce<number>((sum, tool) => sum + weight(tool), 0);
  for (const item of messages(body)) {
    const message = record(item);
    const role = message.role;
    const assistant = role === "assistant" || role === "model";
    const parts = message.content ?? message.parts;
    const calls = list(message.tool_calls ?? message.function_call);
    if (assistant) {
      tokens.reasoning += weight(message.reasoning_details ?? message.reasoning_content ?? message.reasoning ?? message.thinking);
    }
    // Typed Responses items can carry their own content array. Keep the
    // wrapper so the type and call ID survive classification.
    const blocks = role === "tool" || role === "function" || (message.type && message.type !== "message")
      ? [item] : parts != null ? list(parts) : assistant ? [] : [item];
    for (const [index, block] of [...blocks, ...calls].entries()) {
      const part = record(block);
      const call = record(part.functionCall ?? part.function);
      const result = record(part.functionResponse);
      const id = String(part.tool_use_id ?? part.tool_call_id ?? part.call_id ?? part.id ?? "");
      const name = shortTitle(part.name ?? call.name ?? result.name);
      const type = String(part.type ?? "");
      if (role === "tool" || role === "function" || part.functionResponse || /^(?:tool_result|.*_call_output)$/.test(type)) {
        const key = name || names.get(id) || "";
        const size = weight(block);
        if (/^skill$/i.test(key) || skillReads.has(id)) {
          tokens.skills += size;
          continue;
        }
        const tool = tools.get(key) ?? { name: key, count: 0, tokens: 0 };
        tool.count++;
        tool.tokens += size;
        tools.set(key, tool);
        tokens.results += size;
      } else if (type === "compaction" || type === "summary") {
        tokens.summary += weight(block);
      } else if (index >= blocks.length || part.functionCall || /^(?:tool_use|server_tool_use|.*_call)$/.test(type)) {
        if (id && name) {
          names.set(id, name);
          if (/^(?:read|read_file)$/i.test(name)) {
            const args = part.input ?? part.arguments ?? call.args ?? call.arguments;
            if (readsSkillFile(args)) skillReads.add(id);
          }
        }
        tokens.calls += weight(block);
      } else if (part.thought === true || /^(?:reasoning|reasoning_text|thinking|redacted_thinking)$/.test(type)) {
        tokens.reasoning += weight(block);
      } else if (type === "skill" || type === "skills") {
        tokens.skills += weight(block);
      } else {
        addText(block, assistant ? "assistant" : role === "system" ? "system" : role === "developer" ? "instructions" : "user");
      }
    }
  }
  const raw = Object.values(tokens).reduce((sum, value) => sum + value, 0);
  if (!raw) return;
  const total = usage.promptTokens || raw;
  // Round cumulative boundaries so categories and tools reconcile exactly.
  function allocator(from: number, to: number) {
    let seen = 0;
    let assigned = 0;
    return (value: number) => {
      seen += value;
      const next = Math.round(seen * to / (from || 1));
      const amount = next - assigned;
      assigned = next;
      return amount;
    };
  }
  const allocate = allocator(raw, total);
  const resultWeight = tokens.results;
  for (const key of Object.keys(tokens) as Category[]) tokens[key] = allocate(tokens[key]);
  const allocateTool = allocator(resultWeight, tokens.results);
  for (const tool of tools.values()) tool.tokens = allocateTool(tool.tokens);
  const limit = Number(body.context_window ?? body.contextWindow ?? record(body.metadata).context_window);
  return {
    createdAt: usage.createdAt, provider: usage.provider, model: usage.model, total, estimatedTotal: !usage.promptTokens,
    contextWindow: Number.isSafeInteger(limit) && limit > 0 ? limit : undefined,
    effort: shortTitle(record(body.reasoning).effort ?? body.reasoning_effort ?? record(body.output_config).effort),
    tokens, tools: [...tools.values()].sort((a, b) => b.tokens - a.tokens)
  };
}
