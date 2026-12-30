import type { GatewayProviderConfig, GatewayProviderProtocol, GatewayProviderProbeProtocolResult } from "@miwu/core/contracts/app";
import { Button, cn, providerProtocolOptions, translatedProviderProtocolLabel, useAppText } from "../shared/index";

type Transport = GatewayProviderConfig["responsesTransport"];
const responses = "openai_responses";
const socket = "codex_ws";
const options = providerProtocolOptions.flatMap(({ value }) => value === responses ? [value, socket] : [value]);

// Both transports use the Responses payload, but either can be disabled independently.
export function ManualProtocols({ protocols, transport, onChange }: {
  protocols: GatewayProviderProtocol[];
  transport: Transport;
  onChange: (protocols: GatewayProviderProtocol[], transport: Transport) => void;
}) {
  const t = useAppText();
  const selected = new Set<string>(protocols);
  if (selected.has(responses)) {
    if (transport !== "http") selected.add(socket);
    if (transport === "websocket") selected.delete(responses);
  }
  return <div className="flex flex-wrap gap-1.5">
    {options.map(value => {
      const active = selected.has(value);
      return <Button unstyled key={value} type="button" aria-pressed={active}
        className={cn("rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
          active ? "border-primary bg-primary/10 text-primary" : "bg-background text-muted-foreground hover:text-foreground")}
        onClick={() => {
          const next = new Set(selected);
          if (active) next.delete(value);
          else next.add(value);
          if (!next.size) return;
          const ws = next.has(socket);
          const http = next.has(responses);
          const updated = protocols.filter(p => next.has(p) || (p === responses && ws));
          if (!active) {
            const protocol = value === socket ? responses : value as GatewayProviderProtocol;
            if (!updated.includes(protocol)) updated.push(protocol);
          }
          onChange(updated, ws ? (http ? "both" : "websocket") : http ? "http" : undefined);
        }}>
        {value === socket ? "Codex WS" : translatedProviderProtocolLabel(value, t)}
      </Button>;
    })}
  </div>;
}

export function socketProbeMode(transport: Transport) {
  return transport === "websocket" ? "only" : transport === "both";
}

export function manualTestResult(rows: GatewayProviderProbeProtocolResult[], transport: Transport) {
  if (transport !== "websocket" && transport !== "both") return rows.find(row => row.supported) ?? rows[0];
  const response = rows.find(row => row.protocol === responses);
  if (!response?.codexWs) return { supported: false, message: "Codex WS" };
  if (transport === "both" && !response.supported) return response;
  const ws = response.codexWs;
  return { supported: ws.supported, message: `Codex WS · ${ws.status ? "HTTP " + ws.status + " · " : ""}${ws.message}` };
}
