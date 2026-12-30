import type { GatewayProviderProbeProtocolResult } from "@miwu/core/contracts/app";
import { useAppText } from "../shared/i18n";

type ProbeFailure = Pick<GatewayProviderProbeProtocolResult, "endpoint" | "message" | "status">;

export function ProbeFailureDetails({ row }: { row: ProbeFailure }) {
  const t = useAppText();
  const status = row.status ? `HTTP ${row.status}` : t("No HTTP response");
  const message = row.message?.replace(/^HTTP \d{3}(?::\s*|$)/, "");
  return (
    <div className="mt-1 min-w-0 select-text space-y-1 rounded-md bg-muted/50 px-2 py-1.5 text-[11px] leading-4">
      <div className="break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
        <span className="font-semibold text-destructive">{status}</span>
        {" · "}{message ? t(message) : t("No error details returned.")}
      </div>
      {row.endpoint && <div className="break-all font-mono text-muted-foreground">{row.endpoint}</div>}
    </div>
  );
}
