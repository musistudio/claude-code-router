import type { AppConfig, GatewayMcpRemoteServerConfig } from "@miwu/core/contracts/app";
import { gatewayServerTools, hostedMcpServers, serverImageModel } from "@miwu/core/contracts/mcp";
import { mediaToolsGatewayEndpoint } from "./grok-media-config";

export const agentToolsName = "miwu-tools";
export const agentToolsPath = "/__miwu/toolhub/mcp";

export function agentToolsServer(config?: AppConfig, apiKey?: string, agy = false): GatewayMcpRemoteServerConfig | undefined {
  if (!config || !apiKey || !config.gateway?.port) return;
  if (!serverImageModel(config) && !(agy && (gatewayServerTools(config)?.webFetch || hostedMcpServers(config).length))) return;
  return {
    name: agentToolsName, transport: "streamable-http", url: mediaToolsGatewayEndpoint(config) + agentToolsPath,
    protocolVersion: "2025-03-26", startupTimeoutMs: 60_000, requestTimeoutMs: (config.mediaTools?.jobTimeoutMs ?? 600_000) + 30_000,
    headers: { Authorization: "Bearer " + apiKey }
  };
}
