import { Badge } from "@/components/ui/badge";
import type {
  AppConfig,
  GatewayStatus
} from "@miwu/core/contracts/app";
import {
  useAppText
} from "./i18n";

export function endpointFromHostPort(host: string, port: number): string {
  const trimmedHost = host.trim() || "127.0.0.1";
  const endpointHost = trimmedHost === "0.0.0.0" ? "127.0.0.1" : trimmedHost;
  const formattedHost = endpointHost.includes(":") && !endpointHost.startsWith("[") ? `[${endpointHost}]` : endpointHost;
  return `http://${formattedHost}:${port}`;
}

export function gatewayServiceMessage(status: GatewayStatus, stopped: boolean): string {
  if (stopped) {
    return "Service paused.";
  }
  if (status.state === "running") {
    if (status.profileConnections?.some(row => row.writeState === "failed")) {
      return "Gateway started. Some profile writes failed. Click the gateway address for details.";
    }
    return "Service started.";
  }
  return status.lastError || "Service did not start.";
}

export function endpointDetails(endpoint: string, config: AppConfig): { host: string; port: string } {
  try {
    const parsed = new URL(endpoint);
    return {
      host: parsed.hostname || config.gateway.host || "127.0.0.1",
      port: parsed.port || String(config.gateway.port)
    };
  } catch {
    return {
      host: config.gateway.host || "127.0.0.1",
      port: String(config.gateway.port)
    };
  }
}

export function StatusBadge({ state }: { state: GatewayStatus["state"] }) {
  const t = useAppText();
  return <Badge variant={state === "running" ? "success" : state === "error" ? "danger" : state === "starting" ? "warning" : "outline"}>{t(state)}</Badge>;
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
