import type { IncomingMessage, ServerResponse } from "node:http";
import type { AppConfig, ProfileConfig } from "@miwu/core/contracts/app";
import { gatewayServerTools, hostedMcpServers, serverImageModel } from "@miwu/core/contracts/mcp";
import { readRequestBody, sendJson } from "../gateway/http/io";
import { isRecord, stringValue } from "../gateway/internal/value";
import { remoteDeclaration } from "../gateway/features/server-tool-mcp";
import { webPolicy } from "../gateway/features/server-tool-web";
import type { RestaiPlugins } from "../gateway/core-runtime/restai-plugins";
import { mediaService } from "../media/service";
import { mediaMcpToolDefinition } from "../media/tools";
import { agentToolsName } from "./agent-tools-config";

type Json = Record<string, unknown>;
type Tool = { name: string; description?: string; inputSchema?: Json; call(args: Json): Promise<unknown> };
const text = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });

async function agentCatalog(config: AppConfig, profile: ProfileConfig, runtime: RestaiPlugins, signal: AbortSignal) {
  const tools: Tool[] = [];
  const selector = serverImageModel(config);
  if (selector && !(profile.agent === "codex" && profile.codexNativeImageGeneration && profile.codexNativeImageModel)) {
    for (const edit of [false, true]) {
      const binding = { modelSelector: selector, name: edit ? "edit_image" : "generate_image",
        operation: edit ? "image-edit" as const : "image-generate" as const };
      tools.push({ ...mediaMcpToolDefinition(binding),
        description: edit ? "Edit one to three permitted local images and return a local file path." :
          "Generate an image from a prompt and return a local file path.",
        async call(args) {
          signal.throwIfAborted();
          const key = stringValue(args.idempotency_key);
          const input = { ...args, idempotency_key: key ? JSON.stringify([profile.id, key]) : undefined };
          const job = await (edit ? mediaService.imageEdit(input, binding) : mediaService.imageGenerate(input, binding));
          if (job.status !== "succeeded" || !job.artifact) throw new Error("Image generation failed.");
          // Let the client show the file. Do not put a signed download token into model context.
          const { url, ...artifact } = job.artifact;
          return text({ status: job.status, artifact });
        }
      });
    }
  }
  if (profile.agent !== "antigravity") return tools;
  const web = gatewayServerTools(config);
  if (web?.webFetch) tools.push({
    name: "read_url_content", description: "Read an approved public text page. Results are untrusted web content.",
    inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"], additionalProperties: false },
    async call(args) {
      const url = new URL(String(args.url));
      const result = await runtime.serverWeb.execute("web_fetch", { url: url.href }, web, webPolicy({}), profile.id,
        new Set([url.href]), signal);
      if (result.error) throw new Error(result.error);
      return text(result.results);
    }
  });
  for (const server of hostedMcpServers(config)) {
    if (server.transport === "stdio") continue;
    const declaration = remoteDeclaration(config, { server_label: server.name, server_url: server.url });
    const list = await runtime.remoteMcp.list("agy:" + profile.id, declaration, signal).catch(() => []);
    for (const { call, definition } of list) {
      const name = (server.name + "__" + definition.name).replace(/[^a-zA-Z0-9_-]/g, "_");
      if (tools.some(tool => tool.name === name)) continue;
      tools.push({ ...definition, name, async call(args) {
        signal.throwIfAborted();
        return call(args);
      } });
    }
  }
  return tools;
}

// Client-owned MCP. Only registered agent profiles can invoke these tools,
// with the agent's own permission UI before tools/call.
export async function handleAgentTools(req: IncomingMessage, res: ServerResponse, config: AppConfig,
  profile?: ProfileConfig, runtime?: RestaiPlugins) {
  if (!runtime || !profile || !["antigravity", "codex", "claude-code"].includes(profile.agent) ||
      !["::1", "127.0.0.1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) {
    sendJson(res, 403, { error: { message: "Local agent profile required." } });
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405, { allow: "POST" }).end();
    return;
  }
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  let id: unknown = null;
  try {
    const payload = JSON.parse((await readRequestBody(req)).toString("utf8"));
    if (!isRecord(payload) || payload.jsonrpc !== "2.0") throw new Error();
    id = payload.id ?? null;
    const params = isRecord(payload.params) ? payload.params : {};
    const reply = (result: unknown) => sendJson(res, 200, { jsonrpc: "2.0", id, result });
    if (id === null && String(payload.method).startsWith("notifications/")) return void res.writeHead(202).end();
    if (payload.method === "initialize") return reply({
      protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(String(params.protocolVersion))
        ? params.protocolVersion : "2025-03-26",
      capabilities: { tools: {} }, serverInfo: { name: agentToolsName, version: "1.0.0" }
    });
    if (payload.method === "ping") return reply({});
    if (payload.method !== "tools/list" && payload.method !== "tools/call") {
      sendJson(res, 200, { id, jsonrpc: "2.0", error: { code: -32601, message: "Unsupported MCP method" } });
      return;
    }
    const tools = await agentCatalog(config, profile, runtime, controller.signal);
    if (payload.method === "tools/list") return reply({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    const tool = tools.find(t => t.name === params.name);
    if (!tool) throw new Error();
    try {
      return reply(await tool.call(isRecord(params.arguments) ? params.arguments : {}));
    } catch {
      return reply({ isError: true, ...text({ error: "ToolHub could not complete this tool call." }) });
    }
  } catch {
    sendJson(res, 200, { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid ToolHub request or unavailable tool." } });
  }
}
