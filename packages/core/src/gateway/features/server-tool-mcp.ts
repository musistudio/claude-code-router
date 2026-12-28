import { createHash, randomUUID } from "node:crypto";
import type { AppConfig, GatewayMcpRemoteServerConfig } from "@miwu/core/contracts/app";
import { hostedMcpServers } from "@miwu/core/contracts/mcp";
import { createMcpClient, type McpClient, type ToolDefinition } from "@miwu/core/mcp/mcp-client";
import { GatewayHookError } from "../core-runtime/restai-lifecycle";
import { isRecord, stringValue } from "../internal/value";
import type { ServerToolTranscript } from "./server-tool-results";

type Json = Record<string, unknown>;
type Pending = { scope: string; name: string; args: Json; expires: number };
type Session = {
  client: McpClient;
  tools: Promise<ToolDefinition[]>;
  expires: number;
  active: number;
  idle?: NodeJS.Timeout;
};
const invalid = (message: string): never => { throw new GatewayHookError(message, 400); };
const enabled = (value: unknown) => {
  if (value == null) return {};
  if (!isRecord(value) || Object.entries(value).some(([key, v]) =>
      !["enabled", "defer_loading"].includes(key) || typeof v !== "boolean")) return invalid("Invalid MCP tool configuration.");
  return value;
};

function names(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(v => !stringValue(v))) return invalid("Invalid MCP tool list.");
  return value;
}

function filter(value: unknown) {
  if (isRecord(value)) {
    if (Object.keys(value).some(key => !["tool_names", "read_only"].includes(key)) ||
        (value.read_only != null && typeof value.read_only !== "boolean")) return invalid("Unsupported MCP tool filter.");
    const allowed = value.tool_names == null ? undefined : names(value.tool_names);
    return (tool: ToolDefinition) => (!allowed || allowed.includes(tool.name)) &&
      (value.read_only == null || tool.annotations?.readOnlyHint === value.read_only);
  }
  const allowed = names(value);
  return (tool: ToolDefinition) => allowed.includes(tool.name);
}

export function remoteDeclaration(config: AppConfig, server: Json, toolset?: Json) {
  const claude = !!toolset;
  const label = stringValue(claude ? server.name : server.server_label);
  const url = stringValue(claude ? server.url : server.server_url);
  const configured = hostedMcpServers(config).find(s => s.name === label);
  if (!label || !configured || configured.transport === "stdio" || !url || !URL.canParse(url) ||
      !URL.canParse(configured.url) || new URL(url).href !== new URL(configured.url).href ||
      !/^https?:$/.test(new URL(url).protocol) || new URL(url).username || new URL(url).password ||
      server.connector_id != null || (claude && server.type !== "url")) {
    throw new GatewayHookError("Remote MCP requires an enabled server with a matching name and URL.", 403);
  }
  // The registered endpoint controls transport, timeouts and headers. A caller
  // may supply a bearer credential, never a different origin or proxy headers.
  const remote: GatewayMcpRemoteServerConfig = { ...configured, headers: { ...configured.headers } };
  if (server.headers != null || server.tool_configuration != null || server.allowed_callers != null)
    return invalid("Unsupported remote MCP headers or policy.");
  const auth = claude ? server.authorization_token : server.authorization;
  if (auth != null) {
    if (!stringValue(auth) || typeof auth !== "string" || auth.length > 8192 || /[\r\n]/.test(auth))
      return invalid("Invalid MCP authorization.");
    remote.headers = { Authorization: "Bearer " + auth };
    delete remote.apiKey;
    delete remote.apiKeyEnv;
  }
  const defaults = enabled(toolset?.default_config);
  const overrides = new Map<string, Json>();
  if (toolset?.configs != null) {
    if (!isRecord(toolset.configs)) return invalid("Invalid MCP configuration.");
    for (const [name, value] of Object.entries(toolset.configs)) overrides.set(name, enabled(value));
  }
  const allowed = server.allowed_tools != null ? filter(server.allowed_tools) : () => true;
  const rule = server.require_approval ?? "always";
  if (!claude && rule !== "always" && rule !== "never" &&
      (!isRecord(rule) || Object.keys(rule).some(k => k !== "always" && k !== "never")))
    return invalid("Invalid MCP approval policy.");
  const never = isRecord(rule) && rule.never != null ? filter(rule.never) : () => false;
  const always = isRecord(rule) && rule.always != null ? filter(rule.always) : () => false;
  return {
    label, remote,
    permits: (tool: ToolDefinition) => allowed(tool) && (overrides.get(tool.name)?.enabled ?? defaults.enabled ?? true) === true,
    deferred: (tool: ToolDefinition) => (overrides.get(tool.name)?.defer_loading ?? defaults.defer_loading ?? server.defer_loading) === true,
    approval: (tool: ToolDefinition) => !claude && rule !== "never" && (always(tool) || !never(tool))
  };
}

export type RemoteTool = { scope: string; label: string; call: (args: Json) => Promise<unknown>; definition: ToolDefinition; approval: boolean; deferred: boolean };

// Per running gateway. An approval is an opaque, single-use reference to the
// original call. Neither replayed model output nor new arguments authorize it.
export class RemoteMcpRuntime {
  private readonly sessions = new Map<string, Session>();
  private readonly pending = new Map<string, Pending>();

  private closed = false;

  private async use<T>(key: string, session: Session, run: () => Promise<T>) {
    clearTimeout(session.idle);
    session.active++;
    try {
      return await run();
    } finally {
      session.active--;
      if (!session.active && this.sessions.get(key) === session) {
        session.idle = setTimeout(() => {
          this.sessions.delete(key);
          void session.client.close();
        }, 60_000).unref();
      }
    }
  }

  async list(owner: string, declaration: ReturnType<typeof remoteDeclaration>, signal: AbortSignal): Promise<RemoteTool[]> {
    if (this.closed) throw new GatewayHookError("MCP gateway stopped.", 503);
    const { remote, label } = declaration;
    const scope = createHash("sha256").update(JSON.stringify([owner, remote])).digest("hex");
    const now = Date.now();
    for (const [id, row] of this.pending) if (row.expires <= now) this.pending.delete(id);
    signal.throwIfAborted();
    let session = this.sessions.get(scope);
    if (!session) {
      if (this.sessions.size >= 64) throw new GatewayHookError("Too many active MCP sessions.", 429);
      const client = createMcpClient(remote);
      if (!client) return invalid("Invalid MCP server.");
      session = { client, tools: client.listTools(), expires: now + 60_000, active: 0 };
      this.sessions.set(scope, session);
    } else if (session.expires <= now && !session.active) {
      session.tools = session.client.listTools();
      session.expires = now + 60_000;
    }
    const current = session;
    let definitions: ToolDefinition[];
    try {
      definitions = await this.use(scope, current, () => current.tools);
    } catch {
      if (this.sessions.get(scope) === current) this.sessions.delete(scope);
      clearTimeout(current.idle);
      await current.client.close();
      throw new GatewayHookError("Remote MCP tool listing failed.", 502);
    }
    signal.throwIfAborted();
    const tools = definitions.filter(declaration.permits);
    if (tools.length > 256 || new Set(tools.map(t => t.name)).size !== tools.length)
      return invalid("Ambiguous or oversized MCP catalog.");
    return tools.map(definition => ({
      scope, label, definition, approval: declaration.approval(definition), deferred: declaration.deferred(definition),
      call: async (args: Json) => {
        signal.throwIfAborted();
        if (this.sessions.get(scope) !== current) {
          // Model inference can take longer than the MCP idle timeout.
          const latest = (await this.list(owner, declaration, signal)).find(t => t.definition.name === definition.name);
          if (!latest || latest.scope !== scope || latest.approval !== declaration.approval(definition))
            throw new Error("MCP permissions changed.");
          return latest.call(args);
        }
        return this.use(scope, current, () => current.client.callTool(definition.name, args));
      }
    }));
  }

  request(tool: RemoteTool, args: Json, transcript: ServerToolTranscript) {
    if (this.pending.size >= 256 || Buffer.byteLength(JSON.stringify(args)) > 65536)
      throw new GatewayHookError("Too many pending MCP arguments.", 429);
    const id = "mcpr_" + randomUUID().replaceAll("-", "");
    this.pending.set(id, { scope: tool.scope, name: tool.definition.name, args, expires: Date.now() + 600_000 });
    transcript.requestApproval({ type: "mcp_approval_request", id, name: tool.definition.name,
      server_label: tool.label, arguments: JSON.stringify(args) });
  }

  consume(response: Json, tools: RemoteTool[]) {
    const id = stringValue(response.approval_request_id);
    const pending = id && this.pending.get(id);
    const tool = pending && tools.find(t => t.scope === pending.scope && t.definition.name === pending.name);
    if (!id || !pending || !tool || pending.expires <= Date.now() || typeof response.approve !== "boolean")
      throw new GatewayHookError("Unknown, expired or invalid MCP approval.", 403);
    this.pending.delete(id);
    return { tool, id, args: pending.args, approve: response.approve };
  }

  async close() {
    this.closed = true;
    this.pending.clear();
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    for (const row of sessions) clearTimeout(row.idle);
    await Promise.allSettled(sessions.map(row => row.client.close()));
  }
}

export async function executeRemote(tool: RemoteTool, args: Json, signal: AbortSignal, transcript: ServerToolTranscript,
  approvalId?: string, denied = false) {
  const { label, definition } = tool;
  let error: string | undefined;
  let content: Json[] = [];
  signal.throwIfAborted();
  if (denied) error = "approval_denied";
  else try {
    const result = await tool.call(args);
    if (!isRecord(result)) throw new Error();
    if (result.isError) error = "mcp_tool_error";
    const parts = Array.isArray(result.content) ? result.content.filter(isRecord) : [];
    content = parts.filter(part => part.type === "text" && typeof part.text === "string")
      .map(part => ({ type: "text", text: part.text }));
    if (result.structuredContent != null)
      content.push({ type: "text", text: JSON.stringify(result.structuredContent) });
    if (!content.length && parts.length) error = "unsupported_mcp_content";
    if (Buffer.byteLength(JSON.stringify(content)) > 256 * 1024) {
      error = "mcp_output_too_large";
      content = [];
    }
  } catch { error = "mcp_call_failed"; }
  signal.throwIfAborted();
  if (error && !content.length) content = [{ type: "text", text: error }];
  const output = content.map(item => item.text).join("\n");
  transcript.addRemote(label, definition.name, args, content, output, error, approvalId);
  return JSON.stringify({ output, error, untrusted: true });
}
