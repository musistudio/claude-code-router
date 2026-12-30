import type { AgentAnalysisTotals, SessionTokenOutline } from "@miwu/core/contracts/app";
import { formatCompactNumber, formatLogDateTime, useAppText } from "../shared/index";

const initial = [
  ["system", "System prompt", "#65a553"],
  ["definitions", "Tool definitions", "#9381dc"],
  ["instructions", "Project and developer instructions", "#d5a039"],
  ["skills", "Skills", "#1597b8"]
] as const;

const conversation = [
  ["user", "User messages", "#36ac97"],
  ["assistant", "Replies", "#e77940"],
  ["reasoning", "Reasoning", "#b765ca"],
  ["calls", "Tool calls", "#d95353"],
  ["results", "Tool results", "#508dea"],
  ["summary", "Compacted history", "#d65b94"]
] as const;

function share(value: number, total: number) {
  const percent = value * 100 / total;
  return percent > 0 && percent < 1 ? "<1%" : Math.round(percent) + "%";
}

type Usage = Pick<AgentAnalysisTotals, "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens">;

function SessionUsage({ usage }: { usage: Usage }) {
  const t = useAppText();
  const rows = [
    [t("Uncached input"), usage.inputTokens, "#36ac97"],
    [t("Cache read"), usage.cacheReadTokens, "#508dea"],
    [t("Cache write"), usage.cacheWriteTokens, "#9381dc"],
    [t("Output tokens"), usage.outputTokens, "#e77940"]
  ] as const;
  const sum = rows.reduce((n, row) => n + row[1], 0);
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto max-w-2xl space-y-4 p-6 text-xs">
        {sum > 0 && <>
          <h3 className="font-semibold">{t("Cumulative session usage")} · {sum.toLocaleString()} Token</h3>
          <div aria-hidden="true" className="flex h-3 overflow-hidden rounded">
            {rows.map(([label, value, color]) => <span key={label} style={{ backgroundColor: color, flex: value }} />)}
          </div>
          {rows.map(([label, value, color]) => (
            <div key={label} className="flex items-center gap-2 tabular-nums">
              <i className="size-2.5 rounded-sm" style={{ backgroundColor: color }} />
              <span className="flex-1">{label}</span>{value.toLocaleString()}
              <span className="w-12 text-right text-muted-foreground">{share(value, sum)}</span>
            </div>
          ))}
        </>}
        <p className="leading-6 text-muted-foreground">
          {t("No complete context available. Check request body logging. Archived or incremental requests may lack history.")}
        </p>
      </div>
    </div>
  );
}

export function SessionTokenPanel({ outline, configuredWindow, usage }: {
  outline?: SessionTokenOutline;
  configuredWindow?: number;
  usage: Usage;
}) {
  const t = useAppText();
  if (!outline) return <SessionUsage usage={usage} />;
  const { total, tokens, contextWindow = configuredWindow, model, effort, tools } = outline;
  const capacity = Math.max(total, contextWindow ?? total);
  const cells = 200;
  let boundary = 0;
  const colors: string[] = [];
  for (const [key, , color] of [...initial, ...conversation]) {
    boundary += tokens[key];
    while (colors.length < Math.round(boundary * cells / capacity)) colors.push(color);
  }
  const counts = (value: number) => <>
    <span className="text-right tabular-nums" title={value.toLocaleString()}>{formatCompactNumber(value)}</span>
    <span className="text-right tabular-nums text-muted-foreground">{share(value, total)}</span>
  </>;
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <section className="mx-auto max-w-4xl space-y-5 p-5 text-xs">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
          <div className="min-w-0">
            <div className="mb-1 text-muted-foreground">{t("Request context")} · {formatLogDateTime(outline.createdAt)}</div>
            <strong className="break-all">{model}</strong>{effort && <span className="ml-2">{effort}</span>}
          </div>
          <div className="tabular-nums">
            <strong className="text-base">{outline.estimatedTotal && "≈ "}{total.toLocaleString()}</strong> Token
            {contextWindow && <span className="ml-2 text-muted-foreground">/ {formatCompactNumber(contextWindow)} · {share(total, contextWindow)}</span>}
          </div>
        </div>
        <div className="grid items-start gap-6 md:grid-cols-[minmax(180px,4fr)_minmax(280px,5fr)]">
          <div>
            <div aria-hidden="true" className="grid gap-0.5" style={{ gridTemplateColumns: "repeat(20, minmax(0, 1fr))" }}>
              {Array.from({ length: cells }, (_, i) => (
                <span key={i} className="aspect-square rounded-[3px] border border-border" style={{ backgroundColor: colors[i] }} />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap justify-between gap-1 text-[11px] text-muted-foreground">
              <span>{t("Tokens per cell")} ≈ {formatCompactNumber(capacity / cells)}</span>
              {contextWindow && <span>□ {t("Available context")} {formatCompactNumber(capacity - total)}</span>}
            </div>
          </div>
          <div className="space-y-4">
            {[initial, conversation].map((group, i) => (
              <div key={i} className="grid grid-cols-[1fr_auto_3rem] items-center gap-x-2 gap-y-2">
                <strong>{t(i ? "Conversation" : "Initial instructions and tools")}</strong>
                {counts(group.reduce((sum, [key]) => sum + tokens[key], 0))}
                {group.map(([key, label, color]) => (
                  <div className="contents" key={key}>
                    <span className="flex items-center gap-2"><i className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} />{t(label)}</span>
                    {counts(tokens[key])}
                  </div>
                ))}
              </div>
            ))}
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t("Shares are estimated from visible input length. Compaction and media can affect accuracy.")}
            </p>
          </div>
        </div>
        {tools.length > 0 && <div className="space-y-3 border-t border-border pt-4">
          <h3 className="font-semibold">{t("Tools by result size")}</h3>
          {tools.map(tool => (
            <div key={tool.name} className="grid grid-cols-[minmax(0,1fr)_auto_2fr_4rem_3rem] items-center gap-2">
              <span className="truncate font-mono" title={tool.name}>{tool.name || t("Unknown tool")}</span>
              <span className="text-muted-foreground">× {tool.count}</span>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-[#508dea]" style={{ width: (tool.tokens / Math.max(1, tools[0].tokens) * 100) + "%" }} />
              </div>
              {counts(tool.tokens)}
            </div>
          ))}
        </div>}
      </section>
    </div>
  );
}
