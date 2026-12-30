import { useId, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChartColumn, ChevronLeft, ChevronRight, List, Search } from "lucide-react";
import type { PluginPageBlock, PluginPageColumn, PluginPageMetric, PluginPageTable } from "@miwu/core/contracts/plugin-page";
import { Badge, Button, cn } from "../shared/index";
import { Tooltip } from "@/components/ui/tooltip";
import { OverviewCardHeading } from "./overview-cards";
import { DiagnosticsCopyButton, DiagnosticsEmptyState, DiagnosticsKpiCell, DiagnosticsSearchInput } from "./diagnostics-primitives";
import { usePageKit } from "./plugin-page-kit";
import { PageButton } from "./plugin-page-controls";

export function PageMetrics({ items }: { items: PluginPageMetric[] }) {
  const { t, format } = usePageKit();
  if (!items.length) return null;
  return <div className={cn("grid shrink-0 gap-3", items.length > 1 && "grid-cols-2",
    items.length === 3 && "sm:grid-cols-3", items.length === 4 && "sm:grid-cols-4")}>
    {items.map((m, i) => <DiagnosticsKpiCell key={i} className="rounded-xl border border-border/80 bg-card shadow-card"
      label={t(m.label)} value={format(m.value, m.format)} sub={m.sub && t(m.sub)} />)}
  </div>;
}

export function PageProgress({ value, label }: { value: number; label: string }) {
  const { format } = usePageKit();
  const width = Math.min(100, Math.max(0, value));
  return <div className="flex min-w-28 items-center justify-end gap-3">
    <div aria-label={label} role="progressbar" aria-valuenow={width}
      className="h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-(--chart-primary)" style={{ width: width + "%" }} />
    </div>
    <span className="min-w-12 text-right font-mono tabular-nums">{format(value, "percent")}</span>
  </div>;
}

function TableCell({ column, value, label }: { column: PluginPageColumn; value: number | string; label: string }) {
  const { t } = usePageKit();
  if (column.type === "progress" && typeof value === "number") return <PageProgress label={t(column.label)} value={value} />;
  const content = column.type === "badge" ? <Badge variant={column.tone ?? "secondary"}>{label}</Badge>
    : <span className={cn("min-w-0 truncate", (column.type === "code" || typeof value === "number") && "font-mono")} title={label}>{label}</span>;
  return column.copyable
    ? <div className="flex items-center gap-2">{content}<DiagnosticsCopyButton text={String(value)} /></div>
    : content;
}

const isNumeric = (c: PluginPageColumn) => ["progress","number","percent","duration"].includes(c.type ?? "");

export function PageTable({ table, full, tabs }: { table: PluginPageTable; full?: boolean; tabs?: ReactNode }) {
  const { t, tr, format } = usePageKit();
  const [sort, setSort] = useState<PluginPageTable["sort"]>();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const current = sort && table.columns.some(c => c.key === sort.key) ? sort : table.sort;
  const search = query.trim().toLowerCase();
  function display(column: PluginPageColumn, value: string | number) {
    const option = column.options?.find(item => item.value === value);
    return option ? t(option.label) : format(value, column.type);
  }
  const rows = table.rows.map((row, i) => ({row, i})).filter(({row}) => !search || table.columns.some(c =>
    String(row[c.key]).toLowerCase().includes(search) || display(c, row[c.key]).toLowerCase().includes(search)));
  if (current) {
    const column = table.columns.find(c => c.key === current.key)!;
    rows.sort((a,b) => {
      const x = a.row[current.key], y = b.row[current.key];
      const cmp = typeof x === "number" && typeof y === "number" ? x-y
        : display(column, x).localeCompare(display(column, y), undefined, { numeric: true });
      return current.direction === "asc" ? cmp : -cmp;
    });
  }
  const size = table.pageSize ?? (full ? 200 : 20);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(pages-1, index);
  const searchable = table.search ?? (table.rows.length > 8 || !!query);
  const placeholder = table.placeholder ? t(table.placeholder) : tr("搜索当前列表","Search this list");
  const title = t(table.title);
  const actions = table.rowActions ?? [];
  const input = searchable && <DiagnosticsSearchInput className="w-full max-w-64" aria-label={placeholder}
    placeholder={placeholder} value={query} onChange={v => {setQuery(v); setIndex(0);}} />;
  return <div className={cn("flex min-w-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card",
    full && "min-h-72 flex-1")}>
    {tabs || searchable ? <div className="network-toolbar flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
      {tabs ?? <h2 className="min-w-0 truncate px-1 font-medium">{title}</h2>}{input}
    </div> : <OverviewCardHeading icon={List} title={title} trailing={table.footer && <span className="text-[11px] text-muted-foreground">{t(table.footer)}</span>} />}
    <div className={cn("network-table-scroll min-h-0 overflow-auto", full ? "flex-1" : "max-h-[60vh]")}>
      {rows.length ? <table className="w-full whitespace-nowrap text-left tabular-nums" aria-label={title}>
        <thead className="network-table-header sticky top-0 z-10 border-b text-[11px]">
          <tr>{table.columns.map(c => {
            const direction = current?.key === c.key ? current.direction : undefined;
            const Icon = !direction ? ArrowUpDown : direction === "asc" ? ArrowUp : ArrowDown;
            return <th key={c.key} scope="col" aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : undefined}
              className={cn("h-9 px-3.5 font-medium", isNumeric(c) && "text-right", c.type === "progress" && "w-1/3")}>
              {c.sortable ?? isNumeric(c) ? <Button unstyled className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
                type="button" onClick={() => {
                  setSort({ key:c.key, direction:direction === "asc" ? "desc" : "asc" }); setIndex(0);
                }}>{t(c.label)}<Icon aria-hidden="true" size={12} /></Button> : t(c.label)}
            </th>;
          })}{!!actions.length && <th className="px-3 text-right font-medium">{tr("操作","Actions")}</th>}</tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {rows.slice(page*size,(page+1)*size).map(({row,i}) => <tr key={actions.length ? JSON.stringify([i,row]) : i} className="network-row">
            {table.columns.map(c => <td key={c.key} className={cn("h-10 max-w-56 truncate px-3.5", isNumeric(c) && "text-right",
              c.type === "progress" && "min-w-40")}><TableCell column={c} value={row[c.key]} label={display(c, row[c.key])} /></td>)}
            {!!actions.length && <td className="px-3"><div className="flex justify-end gap-1">
              {actions.map(action => <PageButton key={action.id} action={action} row={row} rowIndex={i} />)}
            </div></td>}
          </tr>)}
        </tbody>
      </table> : <DiagnosticsEmptyState className="h-full" icon={search ? <Search size={16}/> : <List size={16}/>}
        title={search ? tr("没有匹配的记录","No matching records") : table.empty ? t(table.empty) : tr("暂无记录","No records yet")} />}
    </div>
    {(full || searchable || pages > 1) && <div className="network-pagination flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3.5 py-2 text-[11px] text-muted-foreground">
      <span className="tabular-nums">{tr(`共 ${rows.length} 条`,`${rows.length} ${rows.length === 1 ? "record" : "records"}`)}</span>
      {table.footer && (tabs || searchable) && <span>{t(table.footer)}</span>}
      {pages > 1 && <div className="flex items-center gap-2">
        <Button aria-label={tr("上一页","Previous page")} variant="ghost" size="iconSm" disabled={!page} onClick={() => setIndex(page-1)}><ChevronLeft size={14}/></Button>
        {page+1} / {pages}
        <Button aria-label={tr("下一页","Next page")} variant="ghost" size="iconSm" disabled={page === pages-1} onClick={() => setIndex(page+1)}><ChevronRight size={14}/></Button>
      </div>}
    </div>}
  </div>;
}

const colors = ["primary","violet","cache","warning","success","danger"].map(name => "var(--chart-" + name + ")");
type Chart = Extract<PluginPageBlock, { type: "chart" }>;

function Trend({ chart }: { chart: Chart }) {
  const { t, format } = usePageKit();
  const id = useId();
  const items = chart.items;
  const unit = Math.max(1, ...items.map(p => Math.abs(p.value)));
  const low = Math.min(0, ...items.map(p => p.value / unit));
  const high = Math.max(0, ...items.map(p => p.value / unit)) || (low ? 0 : 1);
  const span = high - low;
  const x = (i: number) => items.length === 1 ? 50 : i * 100 / (items.length - 1);
  const y = (v: number) => (high - v / unit) / span * 100;
  const points = items.map((p,i) => x(i) + "," + y(p.value)).join(" ");
  return <div className="relative mb-6 ml-14 mr-6 mt-2 h-36" role="group" aria-label={t(chart.title)}>
    {[0, 1, 2, 3, 4].map(i => <div className="absolute w-full border-t border-dashed border-border/60"
      style={{ top: i * 25 + "%" }} key={i}>
      <span className="absolute right-full mr-2 -translate-y-1/2 font-mono text-[10px] text-muted-foreground">
        {format(Math.round((high - span * i / 4) * unit * 100) / 100)}
      </span>
    </div>)}
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
        <stop stopColor={colors[0]} stopOpacity=".15"/><stop offset="1" stopColor={colors[0]} stopOpacity="0"/>
      </linearGradient></defs>
      <polygon points={"0,100 " + points + " 100,100"} fill={"url(#" + id + ")"} />
      <polyline fill="none" stroke={colors[0]} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" points={points} />
    </svg>
    {items.map((p,i) => {
      const label = t(p.label) + " · " + format(p.value);
      const tick = i === items.length - 1 || i % Math.ceil(items.length / 6) === 0;
      return <div key={i} className="absolute inset-y-0" style={{ left: x(i) + "%" }}>
        <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{top: y(p.value) + "%"}}>
          <Tooltip content={label}>
            <span aria-label={label} role="img" tabIndex={0} className="block size-2 rounded-full border-2 border-card bg-(--chart-primary) ring-ring hover:ring-2 focus-visible:ring-2" />
          </Tooltip>
        </div>
        {tick && <span className={cn("absolute top-full mt-2 max-w-16 -translate-x-1/2 truncate text-[10px] text-muted-foreground",
          i !== 0 && i !== items.length - 1 && "max-sm:hidden")}>{t(p.label)}</span>}
      </div>;
    })}
  </div>;
}

export function PageChart({ chart }: { chart: Extract<PluginPageBlock,{ type:"chart" }> }) {
  const { t, tr, format } = usePageKit();
  const { items, kind } = chart;
  const title = t(chart.title);
  const peak = Math.max(1, ...items.map(i => Math.abs(i.value)));
  const low = Math.min(0,...items.map(i => i.value/peak));
  const total = items.reduce((sum,item) => sum + Math.max(0,item.value/peak),0);
  let offset = 0;
  return <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
    <OverviewCardHeading icon={ChartColumn} title={title} />
    {!items.length || (kind === "donut" && !total) ? <DiagnosticsEmptyState title={tr("暂无数据","No data yet")} />
      : <div className={cn("gap-4 p-4", kind === "donut" && "flex flex-wrap items-center")}>
        {kind === "line" && <Trend chart={chart} />}
        {kind === "donut" && <svg viewBox="0 0 100 100" role="img" aria-label={title} className="mx-auto size-32 -rotate-90">
          {items.map((p,i) => {
            const share = Math.max(0,p.value/peak)/total*100;
            const start = offset;
            offset += share;
            return <circle key={i} cx="50" cy="50" r="39" fill="none" stroke={colors[i%colors.length]} strokeWidth="15"
              pathLength="100" strokeDasharray={share+" "+(100-share)} strokeDashoffset={-start}>
              <title>{t(p.label)} · {format(p.value)}</title></circle>;
          })}
        </svg>}
        {kind !== "line" && <ul className="min-w-32 flex-1 space-y-2 overflow-auto max-h-60">
          {items.map((p,i) => <li key={i} className="flex items-center gap-2">
            {kind === "donut" && <span className="size-2 rounded-full" style={{background: colors[i%colors.length]}} />}
            <span className="min-w-0 flex-1 truncate" title={t(p.label)}>{t(p.label)}</span>
            {kind === "bar" && <div className="relative h-2 w-1/2 rounded-sm bg-muted">
              <div className="absolute h-full rounded-sm" style={{background: colors[0],
                left: (Math.min(0,p.value/peak)-low)/(1-low)*100+"%", width: Math.abs(p.value/peak)/(1-low)*100+"%"}}/>
            </div>}
            <span className="font-mono">{format(p.value)}</span>
          </li>)}
        </ul>}
      </div>}
  </div>;
}
