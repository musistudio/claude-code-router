import { browserToolsEnabled } from "@miwu/core/runtime/features";
import type { AppConfig, GatewayMcpServerConfig } from "@miwu/core/contracts/app";

export const BROWSER_AUTOMATION_MCP_SERVER_NAME = "miwu-browser-automation";
export const BROWSER_AUTOMATION_MCP_PATH = "/__miwu/browser-automation/mcp";
export const BROWSER_AUTOMATION_HANDOFF_TIMEOUT_MS = 600000;

export function browserAutomationServers(
  config: AppConfig | undefined,
  options: {
    apiKey?: string;
  } = {}
): GatewayMcpServerConfig[] {
  if (!config || !browserAutomationMcpEnabled(config) || !hasGatewayEndpoint(config)) {
    return [];
  }

  return [
    {
      apiKey: options.apiKey || firstConfiguredApiKey(config),
      headers: {},
      name: BROWSER_AUTOMATION_MCP_SERVER_NAME,
      protocolVersion: "2024-11-05",
      requestTimeoutMs: BROWSER_AUTOMATION_HANDOFF_TIMEOUT_MS,
      startupTimeoutMs: 60000,
      transport: "streamable-http",
      url: `${gatewayEndpoint(config)}${BROWSER_AUTOMATION_MCP_PATH}`
    }
  ];
}

export function browserAutomationMcpEnabled(config: AppConfig | undefined): boolean {
  return browserToolsEnabled && Boolean(config?.toolHub?.browserAutomation);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function firstConfiguredApiKey(config: AppConfig): string | undefined {
  return (Array.isArray(config.APIKEYS) ? config.APIKEYS : [])
    .find((apiKey) => apiKey.key.trim())?.key.trim() || stringValue(config.APIKEY);
}

function gatewayEndpoint(config: AppConfig): string {
  return `http://${formatHost(clientGatewayHost(config.gateway.host))}:${config.gateway.port}`;
}

function hasGatewayEndpoint(config: AppConfig): boolean {
  const gateway = (config as Partial<AppConfig>).gateway;
  return Boolean(gateway && stringValue(gateway.host) && Number.isFinite(gateway.port));
}

function formatHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function clientGatewayHost(host: string): string {
  const value = stringValue(host) ?? "127.0.0.1";
  if (value === "0.0.0.0") {
    return "127.0.0.1";
  }
  if (value === "::" || value === "[::]") {
    return "::1";
  }
  return value;
}

