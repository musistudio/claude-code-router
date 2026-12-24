import {
  codexRemoteCliUrl, type CodexRemoteError, type CodexRemoteMarket,
  type CodexRemoteResult, type CodexRemoteSnapshot
} from "@ccr/core/contracts/codex-remote";
import {
  Button, Field, Input, LoaderCircle, Network, RefreshCw, Toggle,
  useAppText, useResolvedAppLanguage, useState
} from "../shared/index";

const titles: Record<CodexRemoteMarket, string> = {
  "created-by-me-remote": "Created by me",
  "shared-with-me": "Shared with me",
  "workspace-directory": "Workspace directory",
  shares: "Plugin shares"
};
const errors: Record<CodexRemoteError, string> = {
  invalid: "Check the WebSocket URL and token.",
  unauthorized: "The server rejected the WebSocket token.",
  loginRequired: "Sign in to Codex with ChatGPT on the remote server.",
  unsupported: "The remote CLI does not support this query.",
  unavailable: "Could not connect to the remote CLI.",
  timeout: "The remote CLI timed out.",
  protocol: "Unexpected Codex app-server response.",
  rejected: "Query failed. Check remote sign-in and permissions."
};

export function CodexRemoteSettings({ value, forward, appEnabled, onChange }: {
  value?: string;
  forward?: boolean;
  appEnabled: boolean;
  onChange: (value?: string, forward?: boolean) => void;
}) {
  const t = useAppText();
  const url = codexRemoteCliUrl(value);
  return (
    <div className="min-w-0 space-y-3 rounded-md border border-border bg-muted/20 px-3 py-2 sm:col-span-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[12px] font-medium">{t("Remote Codex CLI")}</div>
          <p className="text-[11px] text-muted-foreground">{t("Read account limits and private plugins on demand. Files and model routing stay local.")}</p>
        </div>
        <Toggle ariaLabel={t("Remote Codex CLI")} checked={value !== undefined} onChange={on => onChange(on ? "" : undefined)} />
      </div>
      {value !== undefined && (
        <>
          <Field label={t("WebSocket URL")} requirement="required" requirementLabel={t("Required")}>
            <Input value={value} type="url" spellCheck={false} autoComplete="off" placeholder="ws://127.0.0.1:4500"
              onChange={event => onChange(event.target.value, forward)} aria-invalid={!!value && !url} />
          </Field>
          <p className={value && !url ? "text-[11px] text-destructive" : "text-[11px] text-muted-foreground"}>
            {t("Use wss:// or a local ws:// tunnel. Omit credentials, query parameters and fragments.")}
          </p>
          {url && (
            <div className="flex items-center justify-between gap-3 border-t border-border pt-2">
              <div className="min-w-0">
                <div className="text-[12px] font-medium">{t("Use remote limits and private catalogs in ChatGPT")}</div>
                <p className="text-[11px] text-muted-foreground">{t(appEnabled
                  ? "Reopen ChatGPT from CCR to view Usage and Plugins. Private searches send the search term to the remote CLI. Failed reads fall back locally."
                  : "Choose an entry mode that includes App to enable forwarding.")}</p>
                {appEnabled && forward && <p className="break-words text-[11px] text-muted-foreground">{t("For authenticated connections, set CCR_CODEX_REMOTE_CLI_AUTH_FILE. The preview token is separate.")}</p>}
              </div>
              <Toggle ariaLabel={t("Use remote limits and private catalogs in ChatGPT")} checked={appEnabled && !!forward} disabled={!appEnabled}
                onChange={on => onChange(value, on)} />
            </div>
          )}
          {url && <QueryPanel key={url} url={url} />}
        </>
      )}
    </div>
  );
}

export function CodexRemotePreview({ url, forward }: { url: string; forward?: boolean }) {
  const t = useAppText();
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 pt-1">
      <Button type="button" variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Network className="h-3.5 w-3.5" />{t("Remote Codex CLI")}
      </Button>
      {forward && <div className="mt-1 text-[11px] text-muted-foreground">{t("ChatGPT reads remote limits and private catalogs")}</div>}
      {open && (
        <div className="mt-2 space-y-2 rounded-md border border-border bg-muted/20 p-2">
          <div className="truncate text-[11px] text-muted-foreground" title={url}>{url}</div>
          <QueryPanel key={url} url={url} />
        </div>
      )}
    </div>
  );
}

function QueryPanel({ url }: { url: string }) {
  const t = useAppText();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CodexRemoteResult<CodexRemoteSnapshot>>();
  async function refresh() {
    setBusy(true);
    setResult(undefined);
    try {
      const response = await window.ccr?.queryCodexRemoteCli({ url, token: token.trim() || undefined });
      setResult(response ?? { error: "unavailable" });
    } catch {
      setResult({ error: "unavailable" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 text-[12px]">
      <div className="flex flex-wrap items-end gap-2">
        <Field className="min-w-36 flex-1" label={t("WebSocket token (optional, not saved)")}>
          <Input type="password" autoComplete="off" value={token} disabled={busy}
            onChange={event => { setToken(event.target.value); setResult(undefined); }} />
        </Field>
        <Button type="button" size="sm" className="h-8" disabled={busy} onClick={() => void refresh()}>
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {t(busy ? "Loading" : result ? "Refresh" : "Query remote CLI")}
        </Button>
      </div>
      <div aria-live="polite" aria-busy={busy}>
        {result && ("error" in result
          ? <p className="text-destructive">{t(errors[result.error])} {t("Local work is unaffected.")}</p>
          : <CodexRemoteResults snapshot={result.data} />)}
      </div>
    </div>
  );
}

export function CodexRemoteResults({ snapshot }: { snapshot: CodexRemoteSnapshot }) {
  const t = useAppText();
  const locale = useResolvedAppLanguage() === "zh" ? "zh-CN" : "en-US";
  const { limits, catalogs } = snapshot;
  if ("error" in limits && catalogs.every(({ plugins }) => "error" in plugins && plugins.error === limits.error)) {
    return <p className="text-destructive">{t(errors[limits.error])} {t("Local work is unaffected.")}</p>;
  }
  function formatWindow(minutes: number) {
    const [unit, duration] = minutes % 1440 === 0 ? ["day", minutes / 1440]
      : minutes % 60 === 0 ? ["hour", minutes / 60] : ["minute", minutes];
    return new Intl.NumberFormat(locale, { style: "unit", unit }).format(duration);
  }
  return (
    <div className="max-h-80 space-y-2 overflow-auto border-t border-border pt-2">
      <h4 className="font-semibold">{t("Remote account limits")}</h4>
      {"error" in limits ? <p className="text-destructive">{t(errors[limits.error])}</p> : limits.data.map((limit, index) => (
        <div key={index} className="space-y-1 rounded border border-border bg-background p-2">
          <div className="flex flex-wrap justify-between gap-1">
            <span className="break-all font-medium">{limit.name}</span>
            {limit.unlimited ? t("Unlimited") : limit.balance != null && <span>{t("Credit balance")} · {limit.balance}</span>}
          </div>
          {!limit.windows.length && !limit.unlimited && !limit.balance && <span className="text-muted-foreground">{t("No data")}</span>}
          {limit.windows.map(({ usedPercent, minutes, resetsAt }, i) => (
            <div key={i} className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                <span>{minutes ? formatWindow(minutes) + " · " : ""}{t("{percent} remaining").replace("{percent}", Math.max(0, 100 - usedPercent) + "%")}</span>
                {resetsAt && <span className="text-muted-foreground">{t("Reset")} · {new Date(resetsAt * 1000).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>}
              </div>
              <div className="h-1 overflow-hidden rounded bg-muted">
                <div className="h-full bg-primary" style={{ width: Math.max(0, Math.min(100, 100 - usedPercent)) + "%" }} />
              </div>
            </div>
          ))}
        </div>
      ))}
      <h4 className="font-semibold">{t("Remote private plugins")}</h4>
      {catalogs.map(({ market, plugins }) => (
        <div key={market} className="border-t border-border pt-1.5">
          {"error" in plugins
            ? <div>{t(titles[market])} · <span className="text-destructive">{t(errors[plugins.error])}</span></div>
            : <details>
                <summary className="cursor-pointer">{t(titles[market])} · {plugins.data.length}</summary>
                <ul className="ml-3 mt-1 space-y-1 break-all text-muted-foreground">
                  {plugins.data.map(({ name, version }, i) => <li key={i}>{name}{version && " · " + version}</li>)}
                </ul>
              </details>}
        </div>
      ))}
    </div>
  );
}
