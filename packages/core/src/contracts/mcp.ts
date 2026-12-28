import type { AppConfig, GatewayMcpServerConfig } from "./app";

export function dedupeMcpServers<T>(servers: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const server of servers) {
    const rawName = server && typeof server === "object" && "name" in server && typeof (server as { name?: unknown }).name === "string"
      ? (server as { name: string }).name.trim().toLowerCase()
      : "";
    if (rawName) {
      if (seen.has(rawName)) {
        continue;
      }
      seen.add(rawName);
    }
    result.push(server);
  }
  return result;
}

export function mergeGlobalMcpServers(
  config: Pick<AppConfig, "agent" | "toolHub"> | undefined
): GatewayMcpServerConfig[] {
  return dedupeMcpServers([
    ...(Array.isArray(config?.agent?.mcpServers) ? config.agent.mcpServers : []),
    ...(Array.isArray(config?.toolHub?.mcpServers) ? config.toolHub.mcpServers : [])
  ]);
}

// Keep pre-mode servers private to Fusion when discovery is off. Switching
// discovery off must never promote a previously hidden server to direct access.
export function agentMcpMode(server: GatewayMcpServerConfig, discovery: boolean) {
  if (server.mode === "direct") return "direct";
  if (server.mode === "fusion" || !discovery) return "fusion";
  return "deferred";
}
