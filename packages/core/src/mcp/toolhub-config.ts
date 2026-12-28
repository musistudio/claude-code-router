import { agentToolsName, agentToolsServer } from "./agent-tools-config";
import { agentMcpMode, clientOwnsDiscovery, mergeGlobalMcpServers } from "@miwu/core/contracts/mcp";
import { browserAutomationServers, BROWSER_AUTOMATION_MCP_SERVER_NAME } from "./browser-automation-config";
import { join as pathJoin } from "node:path";
import { CONFIGDIR } from "@miwu/core/config/constants";
import type { AppConfig, GatewayMcpServerConfig } from "@miwu/core/contracts/app";

export const TOOL_HUB_MCP_SERVER_NAME = "miwu-toolhub";
export const TOOL_HUB_MCP_RUNTIME_FILE_NAME = "toolhub-mcp.js";
export const TOOL_HUB_DEFAULT_REQUEST_TIMEOUT_MS = 60000;

export type ToolHubMcpRuntimeConfig = {
  args: string[];
  command: string;
  env: Record<string, string>;
};

export type ClaudeCodeMcpServerConfig = {
  args?: string[];
  command: string;
  cwd?: string;
  env?: Record<string, string>;
} | {
  headers?: Record<string, string>;
  type: "http" | "sse";
  url: string;
};

export type ToolHubClaudeCodeMcpConfig = {
  mcpServers: Record<string, ClaudeCodeMcpServerConfig>;
};

function managedServers(config: AppConfig | undefined) {
  return mergeGlobalMcpServers(config).filter(server =>
    ![TOOL_HUB_MCP_SERVER_NAME, BROWSER_AUTOMATION_MCP_SERVER_NAME, "miwu-context-archive"].includes(server.name.trim().toLowerCase())
  );
}

function toolHubBackendServers(config: AppConfig | undefined) {
  return managedServers(config).filter(server => agentMcpMode(server, !!config?.toolHub?.enabled) === "deferred" && !clientOwnsDiscovery(config, server));
}

export function toolHubMcpRuntimeConfig(
  config: AppConfig | undefined,
  backendServers?: unknown[],
  options: {
    command?: string;
    entryPath?: string;
    resolver?: {
      apiKey?: string;
      baseUrl?: string;
      model?: string;
    };
  } = {}
): ToolHubMcpRuntimeConfig | undefined {
  const toolHub = config?.toolHub;
  if (!toolHub?.enabled) {
    return undefined;
  }

  const resolvedBackendServers = backendServers ?? toolHubBackendServers(config);
  const normalizedBackendServers = resolvedBackendServers.filter(isToolHubBackendServer);
  if (normalizedBackendServers.length === 0) {
    return undefined;
  }
  const requestTimeoutMs = toolHubRequestTimeoutMs(config, normalizedBackendServers);
  const model = options.resolver?.model ?? toolHub.llm?.model ?? "";

  return {
    args: [options.entryPath ?? bundledToolHubMcpEntryPath()],
    command: options.command ?? process.execPath,
    env: {
      ELECTRON_RUN_AS_NODE: "1",
      TOOLHUB_CACHE_FILE: pathJoin(CONFIGDIR, "toolhub-cache.json"),
      TOOLHUB_MAX_TOOLS: String(toolHub.maxTools ?? 10),
      TOOLHUB_MCP_SERVERS_JSON: JSON.stringify(normalizedBackendServers),
      TOOLHUB_OPENAI_API_KEY: model ? options.resolver?.apiKey ?? toolHub.llm?.apiKey ?? "" : "",
      TOOLHUB_OPENAI_BASE_URL: options.resolver?.baseUrl ?? toolHub.llm?.baseUrl ?? "https://api.openai.com/v1",
      TOOLHUB_OPENAI_MODEL: model,
      TOOLHUB_REQUEST_TIMEOUT_MS: String(requestTimeoutMs)
    }
  };
}

export function toolHubRequestTimeoutMs(config: AppConfig | undefined, backendServers?: unknown[]): number {
  const configuredTimeout = positiveInteger(config?.toolHub?.requestTimeoutMs, TOOL_HUB_DEFAULT_REQUEST_TIMEOUT_MS);
  const backendTimeouts = (backendServers ?? toolHubBackendServers(config))
    .map((server) => isRecord(server) ? positiveInteger(server.requestTimeoutMs, 0) : 0);
  return Math.max(configuredTimeout, ...backendTimeouts);
}

export function directMcpServers(config: AppConfig | undefined, apiKey?: string) {
  const servers = managedServers(config);
  const hosted = !servers.some(server => server.name.toLowerCase() === agentToolsName) && agentToolsServer(config, apiKey);
  return [
    ...(hosted ? [hosted] : []),
    ...browserAutomationServers(config, { apiKey }),
    ...servers.filter(server => {
      const mode = agentMcpMode(server, !!config?.toolHub?.enabled);
      return mode === "direct" || (mode === "deferred" && clientOwnsDiscovery(config, server));
    })
  ];
}

// Use native transport when possible. Older framing, environment-based
// credentials and legacy SSE need a stdio adapter on some clients.
export function directAgentServer(
  server: GatewayMcpServerConfig, agent: "claude" | "codex", entryPath: string, command = process.execPath
): ClaudeCodeMcpServerConfig {
  if (server.transport === "stdio") {
    if (server.stdioMessageMode !== "content-length" && (!server.cwd || agent === "codex")) {
      return { command: server.command, args: server.args, env: server.env, ...(server.cwd ? { cwd: server.cwd } : {}) };
    }
  } else if (!(server.apiKeyEnv && !server.apiKey) && (server.transport !== "sse" || agent === "claude")) {
    const headers = { ...server.headers };
    if (server.apiKey && !Object.keys(headers).some(k => k.toLowerCase() === "authorization")) {
      headers.Authorization = `Bearer ${server.apiKey}`;
    }
    return { type: server.transport === "sse" ? "sse" : "http", url: server.url, headers };
  }
  return {
    command, args: [entryPath, "--direct"],
    env: { ELECTRON_RUN_AS_NODE: "1", MIWU_DIRECT_MCP_SERVER: JSON.stringify(server) }
  };
}

export function toolHubClaudeCodeMcpConfig(
  config: AppConfig | undefined,
  options: Parameters<typeof toolHubMcpRuntimeConfig>[2] = {}
): ToolHubClaudeCodeMcpConfig | undefined {
  const runtime = toolHubMcpRuntimeConfig(config, undefined, options);
  const mcpServers = Object.fromEntries(directMcpServers(config, options.resolver?.apiKey)
    .map(server => [server.name, directAgentServer(server, "claude", options.entryPath ?? bundledToolHubMcpEntryPath(), options.command)]));
  if (runtime) mcpServers[TOOL_HUB_MCP_SERVER_NAME] = runtime;
  return Object.keys(mcpServers).length ? { mcpServers } : undefined;
}

export function bundledToolHubMcpEntryPath(): string {
  return pathJoin(__dirname, TOOL_HUB_MCP_RUNTIME_FILE_NAME);
}

export function bundledToolHubMcpEntryPathCandidates(): string[] {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  return uniqueStrings([
    bundledToolHubMcpEntryPath(),
    ...(resourcesPath
      ? [
          pathJoin(resourcesPath, "app.asar", "dist", "main", TOOL_HUB_MCP_RUNTIME_FILE_NAME),
          pathJoin(resourcesPath, "app", "dist", "main", TOOL_HUB_MCP_RUNTIME_FILE_NAME)
        ]
      : []),
    // Core tests bundle runtime entry points here without producing any
    // packages/*/dist artifacts. Do not prefer test artifacts in normal runs.
    ...(process.env.NODE_TEST_CONTEXT
      ? [pathJoin(process.cwd(), ".test-dist", "core", "runtime", TOOL_HUB_MCP_RUNTIME_FILE_NAME)]
      : []),
    pathJoin(process.cwd(), "packages", "electron", "dist", "main", TOOL_HUB_MCP_RUNTIME_FILE_NAME),
    pathJoin(process.cwd(), "packages", "cli", "dist", "main", TOOL_HUB_MCP_RUNTIME_FILE_NAME),
    pathJoin(process.cwd(), "packages", "core", "dist", "main", TOOL_HUB_MCP_RUNTIME_FILE_NAME),
    pathJoin(process.cwd(), "dist", "main", TOOL_HUB_MCP_RUNTIME_FILE_NAME)
  ]);
}

function isToolHubBackendServer(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && stringValue(value.name)?.toLowerCase() !== TOOL_HUB_MCP_SERVER_NAME;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback;
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    result.push(value);
  }
  return result;
}
