import { useMemo, useState, type ReactNode } from "react";
import type { RequestRouteTraceSnapshot } from "@miwu/core/contracts/app";
import { safeLogHeaders } from "@miwu/core/observability/sensitive-headers";
import { cn, useAppText } from "../shared/index";
import { DiagnosticsCopyButton, DiagnosticsSearchInput } from "./diagnostics-primitives";

const changes = {
  forwarded: ["Forwarded header", "text-emerald-700 bg-emerald-500/10 dark:text-emerald-400"],
  changed: ["Rewritten header", "text-amber-700 bg-amber-500/10 dark:text-amber-400"],
  removed: ["Not forwarded", "text-muted-foreground bg-muted"],
  added: ["Added header", "text-blue-700 bg-blue-500/10 dark:text-blue-400"],
  masked: ["Redacted value", "text-muted-foreground bg-muted"]
} as const;

function safeFields(headers: Record<string, unknown>) {
  const result = new Map<string, string>();
  for (const [name, value] of Object.entries(safeLogHeaders(headers))) {
    result.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return result;
}

export function compareRequestHeaders(headers: Record<string, unknown>, final?: RequestRouteTraceSnapshot) {
  const agent = safeFields(headers);
  const upstream = final?.headerSource === "upstream" && final.headers ? safeFields(final.headers) : undefined;
  const names = new Set([...agent.keys(), ...(upstream?.keys() ?? [])]);
  const rows = [...names].sort().map(name => {
    const before = agent.get(name);
    const after = upstream?.get(name);
    const change: keyof typeof changes | undefined = !upstream ? undefined
      : before === undefined ? "added" : after === undefined ? "removed"
      : before === "[redacted]" || after === "[redacted]" ? "masked"
      : before === after ? "forwarded" : "changed";
    return { name, before, after, change };
  });
  return { available: Boolean(upstream), rows };
}

export function RequestHeaderComparison({ comparison, tabs, websocket }: {
  comparison: ReturnType<typeof compareRequestHeaders>;
  tabs: ReactNode;
  websocket: boolean;
}) {
  const t = useAppText();
  const [query, setQuery] = useState("");
  const [differences, setDifferences] = useState(false);
  const { available, rows } = comparison;
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return rows.filter(({ name, before, after, change }) => {
      if (available && differences && (change === "forwarded" || change === "masked")) return false;
      return !term || [name, before, after].some(field => field?.toLowerCase().includes(term));
    });
  }, [available, differences, query, rows]);
  const copy = JSON.stringify({
    agent: Object.fromEntries(filtered.filter(row => row.before !== undefined).map(row => [row.name, row.before])),
    upstream: available ? Object.fromEntries(filtered.filter(row => row.after !== undefined).map(row => [row.name, row.after])) : undefined
  }, null, 2);
  const value = (text?: string) => text === undefined ? <span className="text-muted-foreground/60">—</span>
    : text === "[redacted]" ? <span className="text-muted-foreground">[redacted]</span> : text || '""';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/70 bg-card px-3 py-1.5">
        {tabs}
        <DiagnosticsSearchInput aria-label={t("Filter headers")} className="min-w-[120px] flex-1"
          onChange={setQuery} placeholder={t("Filter headers")} size="xs" value={query} />
        {available && (
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
            <input className="size-3 accent-foreground" type="checkbox" checked={differences}
              onChange={event => setDifferences(event.currentTarget.checked)} />
            {t("Only differences")}
          </label>
        )}
        <DiagnosticsCopyButton aria-label={t("Copy request headers")} title={t("Copy request headers")} text={copy} />
      </div>
      {!available && (
        <div className="border-b border-border/50 bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
          {t("Upstream headers were not recorded for this request.")}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full table-fixed border-separate border-spacing-0 text-left text-[11px]">
          <thead className="sticky top-0 z-10 bg-card text-muted-foreground">
            <tr className="[&>th]:border-b [&>th]:border-border/70 [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
              <th scope="col" className="w-[30%]">{t("Key")}</th>
              <th scope="col">{t("Original agent headers")}</th>
              {available && <th scope="col">{t(websocket ? "Upstream WS handshake" : "Upstream request headers")}</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.map(({ name, before, after, change }) => (
              <tr key={name} className="align-top hover:bg-muted/30 [&>*]:border-b [&>*]:border-border/50 [&>*]:px-3 [&>*]:py-2 [&>*]:[overflow-wrap:anywhere]">
                <th scope="row" className="font-medium">
                  <div className="font-mono">{name}</div>
                  {change && <span className={cn("mt-1 inline-block rounded px-1.5 py-0.5 text-[10px]", changes[change][1])}>
                    {t(changes[change][0])}
                  </span>}
                </th>
                <td className="whitespace-pre-wrap font-mono text-foreground/80">{value(before)}</td>
                {available && <td className={cn("whitespace-pre-wrap border-l font-mono text-foreground/80",
                  change === "changed" && "bg-amber-500/5", change === "added" && "bg-blue-500/5")}>{value(after)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!filtered.length && <div className="px-4 py-10 text-center text-xs text-muted-foreground">
          {t(rows.length ? "No matching headers" : "No request headers")}
        </div>}
      </div>
    </div>
  );
}
