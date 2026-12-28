import { createContext, useContext } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { catalogClient } from "@miwu/core/contracts/agent-catalog";
import type { ProfileConnectionStatus } from "@miwu/core/contracts/app";
import { cn } from "@/lib/utils";
import { useAppText, useResolvedAppLanguage } from "./i18n";

export const ProfileConnectionsContext = createContext<ProfileConnectionStatus[] | undefined>(undefined);

const writeLabels = {
  approval: "Waiting for approval in the client.", pending: "Not applied yet", skipped: "Skipped at startup",
  written: "Configuration written", unchanged: "Configuration up to date",
  failed: "Configuration write failed", disabled: "Disabled",
  "on-launch": "Configured at launch", managed: "Managed by the desktop app"
};
function writeLabel(row: ProfileConnectionStatus) {
  if (catalogClient(row.agent)?.mode === "managed" && ["written", "unchanged"].includes(row.writeState)) {
    return "Client configured";
  }
  return writeLabels[row.writeState];
}

const requestLabels = {
  waiting: "Waiting for a request", received: "Request received by gateway",
  unavailable: "Request tracking unavailable", disabled: "Disabled"
};

export function ProfileConnectionBadge({ rows }: { rows: ProfileConnectionStatus[] }) {
  const t = useAppText();
  const failed = rows.filter(row => row.writeState === "failed").length;
  const tracked = rows.filter(row => row.requestState === "waiting" || row.requestState === "received");
  if (failed) return <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-destructive"
    title={t("Configuration write failed")} role="status">
    <AlertTriangle className="size-3" aria-hidden="true" />{failed} {t(failed === 1 ? "profile write failed" : "profile writes failed")}
  </span>;
  if (!tracked.length) return null;
  const received = tracked.filter(row => row.requestState === "received").length;
  return <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground" title={t("Profiles with gateway requests")}>
    {t("Agents")} {received}/{tracked.length}
  </span>;
}

export function ProfileConnectionLine({ id }: { id: string }) {
  const t = useAppText();
  const row = useContext(ProfileConnectionsContext)?.find(item => item.profileId === id);
  if (!row || row.writeState === "disabled") return null;
  const failed = row.writeState === "failed";
  const code = row.lastRequest?.statusCode;
  return <span className={cn("block truncate text-[10px] leading-4 text-muted-foreground",
    failed || (code && code >= 400) ? "text-destructive" : row.lastRequest && "text-success")}
    title={[t(writeLabel(row)), row.error, t(requestLabels[row.requestState])].filter(Boolean).join(" · ")}>
    {failed || row.writeState === "approval" ? t(writeLabel(row)) : t(requestLabels[row.requestState])}{!failed && code ? ` · ${code}` : ""}
  </span>;
}

function ConnectionDetails({ row, compact, showId }: { row: ProfileConnectionStatus; compact?: boolean; showId?: boolean }) {
  const t = useAppText();
  const language = useResolvedAppLanguage();
  const failed = row.writeState === "failed";
  const request = row.lastRequest;
  const formatTime = (value: string) => new Date(value).toLocaleTimeString(language, { hour12: false });
  return <div className="min-w-0 space-y-1 text-[11px] leading-4">
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <span className="break-all font-semibold">{compact ? row.profileName : t("Gateway connection")}</span>
      <span className={cn("inline-flex items-center gap-1", failed ? "text-destructive" : "text-muted-foreground")}>
        {failed ? <AlertTriangle className="size-3" /> : ["written", "unchanged"].includes(row.writeState) &&
          <CheckCircle2 className="size-3 text-success" />}
        {t(writeLabel(row))}
      </span>
    </div>
    {showId && <p className="select-text break-all font-mono text-muted-foreground">{row.profileId}</p>}
    {row.error && <p className="select-text break-words text-destructive">{row.error}</p>}
    {row.path && (!compact || failed) && <p className="select-text break-all font-mono text-[10.5px] text-muted-foreground">{row.path}</p>}
    {!compact && row.appliedAt && <p className="text-muted-foreground">{t("Last configuration check")} · {formatTime(row.appliedAt)}</p>}
    {row.requestState !== "disabled" && <p className={cn("break-words", request ? "text-foreground" : "text-muted-foreground")}>
      {t(requestLabels[row.requestState])}
      {request && <> · {formatTime(request.receivedAt)}
        <span className={cn(request.statusCode && request.statusCode >= 400 && "text-destructive")}>
          {" · "}{request.transport === "http" ? "HTTP" : "WS"} {request.statusCode ?? t("In progress")}
        </span>
      </>}
    </p>}
    {request?.model && <p className="select-text break-all font-mono text-[11px]">{[request.provider, request.model].filter(Boolean).join("/")}</p>}
    {!compact && row.writeState === "approval" && row.agent === "grok-app" &&
      <p>{t("In Grok App, choose Use for miwu under Accounts → Custom providers.")}</p>}
    {!compact && row.writeState === "approval" && row.agent === "infinitary" &&
      <p>{t("Restart Infinitary and approve miwu in Settings → Intelligence.")}</p>}
    {!compact && row.requestState === "waiting" && !failed && row.writeState !== "approval" &&
      <p className="text-muted-foreground">{t(catalogClient(row.agent)?.mode === "managed"
        ? "Open or restart the client and send a message using miwu to verify the connection."
        : "Launch this profile and send a message. Direct connections bypass the gateway.")}</p>}
    {!compact && failed && <p className="text-muted-foreground">{t("Fix the configuration and restart the gateway to check again.")}</p>}
  </div>;
}

export function ProfileConnectionDetails({ id }: { id: string }) {
  const row = useContext(ProfileConnectionsContext)?.find(item => item.profileId === id);
  if (!row) return null;
  return <section className="rounded-lg border bg-muted/15 p-3" aria-live="polite">
    <ConnectionDetails row={row} />
  </section>;
}

export function ProfileConnectionList({ rows }: { rows: ProfileConnectionStatus[] }) {
  const t = useAppText();
  if (!rows.length) return null;
  const nameCounts = new Map<string, number>();
  for (const row of rows) nameCounts.set(row.profileName, (nameCounts.get(row.profileName) ?? 0) + 1);
  const sorted = [...rows].sort((a, b) => Number(b.writeState === "failed") - Number(a.writeState === "failed"));
  return <section className="mt-1 border-t px-2 pt-2">
    <h3 className="text-[11px] font-semibold">{t("Agent connections")}</h3>
    <p className="mt-1 text-[10.5px] text-muted-foreground">{t("Only requests since the gateway started are shown.")}</p>
    <ul className="divide-y">
      {sorted.map(row => <li key={row.profileId} className="py-2">
        <ConnectionDetails row={row} compact showId={nameCounts.get(row.profileName)! > 1} />
      </li>)}
    </ul>
  </section>;
}
