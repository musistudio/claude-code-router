import type {
  RequestLogEntry, RequestRouteSelection, RequestRouteTraceOutcome, RequestRouteTraceTarget
} from "@miwu/core/contracts/app";
import { useAppText } from "../shared/i18n";
import { profileAgentLabel } from "../shared/profiles";

type Attempt = RequestRouteTraceTarget & RequestRouteTraceOutcome & { number: number };

export function recordedSelection(entry: RequestLogEntry): RequestRouteSelection | undefined {
  const trace = entry.routeTrace;
  // Older traces also contain rule evaluations that did not match. Only
  // recover a decision from the node that selected the route.
  return trace?.selection ?? trace?.hops.find(h => h.phase === "routing" && h.kind === "decision"
    && h.status !== "error" && h.decision?.source &&
    (h.name === "miwu" || h.name.endsWith("-decision") || h.name.startsWith("builtins.")))?.decision;
}

function targetName(provider?: string, model?: string) {
  if (provider && model?.startsWith(provider + "/")) return model;
  return [provider, model].filter(s => s && s !== "unknown").join("/");
}

function routeAttempts(entry: RequestLogEntry) {
  const attempts = new Map<number, Attempt>();
  // Native hops combine request and outcome. The host records them separately.
  for (const h of entry.routeTrace?.hops ?? []) {
    if (!h.attempt || (h.kind !== "attempt" && h.kind !== "outcome")) continue;
    const prev = attempts.get(h.attempt);
    attempts.set(h.attempt, { number: h.attempt, ...prev, ...h.target, ...h.outcome });
  }
  for (const a of entry.retryAttempts) {
    const prev = attempts.get(a.attempt);
    attempts.set(a.attempt, {
      number: a.attempt, statusCode: Number(a.status) || undefined,
      fallbackReason: a.final ? undefined : a.status, retryDelayMs: a.delayMs, ...prev
    });
  }
  return [...attempts.values()].sort((a, b) => a.number - b.number);
}

const sources: Record<string, string> = {
  default: "Default route", profile: "Profile rule", rule: "Global rule",
  custom: "Custom router", "custom-router": "Custom router", builtin: "Built-in route", plugin: "Plugin route"
};

function retryReason(attempt: Attempt, t: (s: string) => string) {
  const code = attempt.statusCode;
  if (attempt.fallbackReason === "network-error") return t("Network error");
  if (code === 429) return t("Rate limited");
  if (code === 401 || code === 403) return t("Upstream access denied");
  if (code === 408 || code === 504) return t("Upstream timeout");
  if (code === 503) return t("Upstream unavailable");
  if (code && code >= 500) return t("Upstream server error");
  if (code && code >= 400) return t("Upstream rejected the request");
  return attempt.fallbackReason || attempt.error || t("Reason not recorded");
}

function nextAction(attempt: Attempt, next: Attempt, t: (s: string) => string) {
  if ((attempt.model && next.model && attempt.model !== next.model) ||
      (attempt.provider && next.provider && attempt.provider !== next.provider)) return t("Model fallback");
  if (attempt.credentialId && next.credentialId && attempt.credentialId !== next.credentialId) return t("Credential switch");
  return t("Retry");
}

export function RequestRouteDiagnostics({ entry }: { entry: RequestLogEntry }) {
  const t = useAppText();
  const selection = recordedSelection(entry);
  const profile = selection?.profile;
  const ruleId = selection?.ruleId ?? (selection?.source === "builtin" ? selection.policyId : undefined);
  const rule = [selection?.source && t(sources[selection.source] ?? selection.source),
    selection?.ruleName, ruleId && ruleId !== selection?.ruleName && ruleId].filter(Boolean).join(" · ");
  const attempts = routeAttempts(entry);
  const last = attempts.at(-1);
  const finalTarget = targetName(entry.provider || last?.provider, entry.resolvedModel || last?.model || entry.model);
  const rows = [
    [t("Agent profile"), profile ? [profileAgentLabel(profile.agent), profile.name, profile.id].join(" · ")
      : entry.routeTrace?.selection ? t("No associated profile") : t("Not recorded")],
    [t("Matched route"), rule || t("Not recorded")],
    [t("Requested model"), entry.requestedModel || t("Not recorded")],
    [t("Final target"), entry.provider === "unknown" && !attempts.length ? t("No upstream attempt") : finalTarget || t("Not recorded")]
  ];
  return <section className="min-w-0 border-b border-border/80 px-4 py-3 text-[12px]">
    <h3 className="mb-2 font-semibold">{t("Route diagnostics")}</h3>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
      {rows.map(([label, value]) => <div key={label} className="contents">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="select-text break-all">{value}</dd>
      </div>)}
    </dl>
    {attempts.length > 0 && <ol className="mt-3 divide-y rounded-lg border px-3">
      {attempts.map((a, i) => {
        const next = attempts[i + 1];
        const target = targetName(a.provider, a.model);
        return <li key={a.number} className="space-y-1 py-2 text-[11px]">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-muted-foreground">#{a.number}</span>
            <span className="min-w-0 flex-1 select-text break-all font-medium">{target || (!next && finalTarget) || t("Not recorded")}</span>
            {a.statusCode && <span className={a.statusCode >= 400 ? "text-destructive" : "text-muted-foreground"}>{a.statusCode}</span>}
          </div>
          {next && <div className="break-words text-muted-foreground">
            {next.number === a.number + 1 ? <>
              {retryReason(a, t)} → {nextAction(a, next, t)}
              {a.retryDelayMs !== undefined && <> · {t("Wait")} {a.retryDelayMs} ms</>}
            </> : t("Some attempts were omitted")}
          </div>}
        </li>;
      })}
    </ol>}
  </section>;
}
