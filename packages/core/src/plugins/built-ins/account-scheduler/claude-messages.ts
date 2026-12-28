import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { digest } from "./strategies";

type Json = Record<string, unknown>;
export class InvalidMessages extends Error {}

// This helper advertises the foreground's declarations only. It has no
// dispatcher, project path or permission to execute the client's tools.
const declarations = String.raw`
const tools = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "tools.json"), "utf8"));
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {id,method,params} = JSON.parse(line);
  if (id === undefined) return;
  const reply = method === "initialize" ? { result: {
    protocolVersion:params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:"miwu",version:"1"}
  }} : method === "tools/list" ? {result:{tools}} : method === "ping" ? {result:{}} :
    {error:{code:-32601,message:"Only the foreground Claude Code can run tools."}};
  console.log(JSON.stringify({jsonrpc:"2.0",id,...reply}));
});
`;

function textBlocks(value: unknown) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.filter(p => p?.type === "text" && typeof p.text === "string" &&
    !p.text.startsWith("x-anthropic-billing-header:")).map(p => p.text).join("\n\n");
}

function toolName(name: string) {
  const short = name.length <= 52 && !name.startsWith("miwu_hash_") ? name : "miwu_hash_" + digest(name).slice(0, 40);
  return "mcp__miwu__" + short;
}

function write(dir: string, file: string, data: string) {
  const target = path.join(dir, file);
  writeFileSync(target, data, { mode: 0o600, flag: "wx" });
  return target;
}

// One private, throwaway input for one model call. Never open or append to
// the user's live transcript. No paths or executable commands come from HTTP.
export function prepareMessages(body: Json, dir: string) {
  const { model, messages } = body;
  if (typeof model !== "string" || !/^(?:claude-[\w.-]+|sonnet|opus|haiku)(?:\[1m\])?$/i.test(model) ||
      !Array.isArray(messages) || !messages.length || (body.tools != null && !Array.isArray(body.tools)))
    throw new InvalidMessages();
  const args = ["--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--include-partial-messages", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--disable-slash-commands", "--max-turns", "1", "--no-session-persistence",
    "--permission-prompt-tool", "stdio", "--model", model];
  const aliases = new Map<string, string>();
  const tools = (Array.isArray(body.tools) ? body.tools : []).map(tool => {
    if (!isRecord(tool) || typeof tool.name !== "string" || !/^[a-zA-Z0-9_-]{1,256}$/.test(tool.name) ||
        !isRecord(tool.input_schema)) throw new InvalidMessages();
    const alias = toolName(tool.name);
    if (aliases.has(alias)) throw new InvalidMessages();
    aliases.set(alias, tool.name);
    return { name: alias.slice("mcp__miwu__".length), description: typeof tool.description === "string" ? tool.description : "",
      inputSchema: tool.input_schema };
  });
  if (tools.length) {
    write(dir, "tools.json", JSON.stringify(tools));
    const helper = write(dir, "declarations.cjs", declarations);
    const server = { type: "stdio", command: process.execPath, args: [helper],
      ...(process.versions.electron ? { env: { ELECTRON_RUN_AS_NODE: "1" } } : {}) };
    args.push("--mcp-config", JSON.stringify({ mcpServers: { miwu: server } }));
  }
  const system = [textBlocks(body.system)];
  if (tools.length) system.push("Use the mcp__miwu__ versions of the requested tools. Only the foreground client executes them.");
  if (system.some(Boolean)) args.push("--system-prompt-file", write(dir, "system.txt", system.join("\n\n")));
  const effort = isRecord(body.output_config) && body.output_config.effort;
  if (typeof effort === "string" && ["low","medium","high","xhigh","max"].includes(effort)) args.push("--effort", effort);

  const history: { role: "user" | "assistant"; content: Json[] }[] = [];
  const outstanding = new Set<string>();
  for (const m of messages) {
    if (!isRecord(m) || !["user", "assistant", "system"].includes(String(m.role))) throw new InvalidMessages();
    const content = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    if (!Array.isArray(content)) throw new InvalidMessages();
    const blocks = content.map(part => {
      if (!isRecord(part) || typeof part.type !== "string") throw new InvalidMessages();
      const { cache_control, ...block } = part;
      if (block.type === "tool_use") {
        if (m.role !== "assistant" || typeof block.id !== "string" || typeof block.name !== "string" ||
            outstanding.has(block.id)) throw new InvalidMessages();
        outstanding.add(block.id);
        block.name = toolName(block.name);
      } else if (block.type === "tool_result") {
        if (m.role !== "user" || typeof block.tool_use_id !== "string" || !outstanding.delete(block.tool_use_id))
          throw new InvalidMessages();
      }
      return block;
    });
    // Recent Claude Code versions send inline system reminders.
    const role = m.role === "assistant" ? "assistant" : "user";
    const previous = history.at(-1);
    if (previous?.role === role) previous.content.push(...blocks);
    else history.push({ role, content: blocks });
  }
  const last = history.at(-1);
  if (outstanding.size || last?.role !== "user" || !last.content.length) throw new InvalidMessages();
  // A resume ending with an unmatched tool_use causes the CLI to insert
  // its own interruption result. Keep each pair in the same input instead.
  const results = last.content.some(b => b.type === "tool_result");
  const content = results ? "Continue from the supplied tool results. Do not repeat completed actions." : history.pop()!.content;
  if (history.length) {
    const sessionId = randomUUID();
    let parentUuid: string | null = null;
    const transcript = history.map(m => {
      const uuid = randomUUID();
      const message = m.role === "assistant" ? { ...m, type: "message", model, id: "msg_" + uuid } : m;
      const line = JSON.stringify({ type: m.role, message, uuid, parentUuid, sessionId, timestamp: new Date().toISOString() });
      parentUuid = uuid;
      return line;
    }).join("\n") + "\n";
    args.push("--resume", write(dir, sessionId + ".jsonl", transcript), "--allow-account-switch");
  }
  const input = JSON.stringify({ type: "user", session_id: "", parent_tool_use_id: null, message: { role: "user", content } }) + "\n";
  return { args, input, aliases };
}
