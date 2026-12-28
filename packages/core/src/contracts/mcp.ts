import type { AppConfig, GatewayMcpServerConfig, ProfileConfig, ToolHubServerTools } from "./app";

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

export function gatewayServerTools(config?: Partial<Pick<AppConfig, "toolHub">>) {
  const tools = config?.toolHub?.serverTools;
  return tools?.webSearch?.provider && (tools.mode === "auto" || tools.mode === "gateway") ? tools : undefined;
}

export function supportsImageSearch({ provider, env }: ToolHubServerTools["webSearch"]) {
  if (provider === "browser") return ["auto", "bing"].includes((env?.BROWSER_SEARCH_ENGINE || env?.SEARCH_ENGINE || "bing").toLowerCase());
  return provider === "brave" || provider === "tavily";
}

export function serverImageModel(config: AppConfig) {
  return config.mediaTools?.enabled ? config.toolHub?.serverTools?.imageModel?.trim() || undefined : undefined;
}

// An explicit per-profile native selection always wins over the shared model.
export function codexImageModel(config: AppConfig, profile?: ProfileConfig) {
  if (profile?.agent !== "codex") return;
  return (profile.codexNativeImageGeneration && profile.codexNativeImageModel?.trim()) || serverImageModel(config);
}

export function hostedMcpServers(config: AppConfig) {
  const names = config.toolHub?.serverTools?.remoteMcpServers ?? [];
  return mergeGlobalMcpServers(config).filter(server => server.transport !== "stdio" && names.includes(server.name));
}

// Access follows an existing endpoint. Reusing a name for a different URL
// or transport must require a new grant, including edits made via the CLI.
export function retainHostedMcpAccess(config: AppConfig, servers: GatewayMcpServerConfig[]) {
  const settings = config.toolHub?.serverTools;
  if (!settings?.remoteMcpServers?.length) return settings;
  const prior = hostedMcpServers(config);
  const remoteMcpServers = settings.remoteMcpServers.filter(name => servers.some(next =>
    next.name === name && next.transport !== "stdio" && prior.some(old =>
      old.name === name && old.transport !== "stdio" && old.url === next.url && old.transport === next.transport)));
  return { ...settings, remoteMcpServers };
}

export function gatewayImageSearch(config: Partial<Pick<AppConfig, "toolHub">>) {
  const tools = gatewayServerTools(config);
  return !!tools && supportsImageSearch(tools.webSearch);
}

export function gatewayToolSearch(config: AppConfig) {
  const hub = config.toolHub;
  const mode = hub?.searchMode ?? "auto";
  return !!hub?.enabled && (mode === "auto" || mode === "gateway");
}

// Explicitly deferred servers can be registered under their real names so
// Claude Code and Codex own execution and approvals. Preserve legacy proxies.
export function clientOwnsDiscovery(config: AppConfig | undefined, server: GatewayMcpServerConfig) {
  const mode = config?.toolHub?.searchMode ?? "auto";
  return mode === "native" || mode === "gateway" || (mode === "auto" && server.mode === "deferred");
}

// Keep pre-mode servers private to Fusion when discovery is off. Switching
// discovery off must never promote a previously hidden server to direct access.
export function agentMcpMode(server: GatewayMcpServerConfig, discovery: boolean) {
  if (server.mode === "direct") return "direct";
  if (server.mode === "fusion" || !discovery) return "fusion";
  return "deferred";
}
