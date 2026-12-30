import { Button } from "@/components/ui/button";
import { animate, useReducedMotion } from "motion/react";
import { ChartNoAxesColumn } from "lucide-react";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { durationScale, uiTransition } from "@/motion/tokens";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type PointerEvent } from "react";
import type { OverviewChartConfig, UsageRoutePoint, UsageStatsSnapshot } from "@miwu/core/contracts/app";
import { OVERVIEW_CHART_TYPES } from "@miwu/core/contracts/overview";
import { buildFlow, buildMatrix, ranked, summarize, type Metric } from "@/lib/overview-analysis";
import { formatCompactNumber, formatPercentFixed, formatUsdCost } from "../shared/usage";
import { formatDuration } from "../shared/network";
import { useAppText } from "../shared/i18n";

const palette = ["var(--mw-series, #608cff)", "var(--mw-secondary-series, #aa81fa)", "var(--mw-tertiary, #32c7a6)", "var(--mw-warning, #ffb955)", "var(--mw-danger, #ee7ea7)", "var(--mw-cache, #8794a8)"];
const heat = ["var(--mw-series, #38d6c7)", "var(--mw-tertiary, #82df8d)", "var(--mw-warning, #ffbf47)", "var(--mw-danger, #ff754c)"];
const metricKeys: Metric[] = ["requestCount", "totalTokens", "costUsd"];
function labelsForPoints(points: UsageRoutePoint[]) {
  return ["Attempts", "Tokens", points.some(point => point.unpricedAttemptCount) ? "Known cost" : "Estimated cost"];
}
const fmt = (n: number, metric: Metric) => metric === "costUsd" ? formatUsdCost(n) : formatCompactNumber(n);
const percent = (ratio: number) => formatPercentFixed(ratio, 1);

function ChartEmpty({ children }: { children: ReactNode }) {
  return <div className="oa-empty">
    <ChartNoAxesColumn aria-hidden="true" className="hidden" />
    {children}
  </div>;
}

function ChartNumber({ value, metric }: { value: number; metric?: Metric }) {
  const reduced = useReducedMotion();
  const current = useRef(metric && !reduced ? 0 : value);
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    if (reduced || current.current === value) {
      current.current = value;
      setDisplay(value);
      return;
    }
    const animation = animate(current.current, value, {
      ...(metric ? { duration: .65 * durationScale, ease: (t: number) => 1 - (1 - t) ** 3 } : uiTransition("slide")),
      onUpdate(next) {
        current.current = next;
        setDisplay(metric === "costUsd" ? next : Math.round(next));
      }
    });
    return () => animation.stop();
  }, [value, reduced, metric]);
  return <>{fmt(reduced ? value : display, metric ?? "requestCount")}</>;
}

function Toggle({ labels, index, onChange }: { labels: string[]; index: number; onChange: (index: number) => void }) {
  const t = useAppText();
  const group = useRef<HTMLDivElement>(null);
  const { animate, ready, indicatorStyle } = useSlidingIndicator(group, '[aria-pressed="true"]', index);
  return <div className="oa-switch" ref={group} data-ready={ready}>
    {ready && <span aria-hidden="true" className="ui-sliding-pill" data-animate={animate} style={indicatorStyle} />}
    {labels.map((label, i) => <Button unstyled key={label} type="button" aria-pressed={index === i}
      onClick={() => onChange(i)}>{t(label)}</Button>)}
  </div>;
}

function Panel({ title, controls, children, className = "" }: {
  title: string; controls?: ReactNode; children: ReactNode; className?: string;
}) {
  const t = useAppText();
  return <section className={`oa-panel ${className}`}>
    <header><h3>{t(title)}</h3>{controls}</header>
    {children}
  </section>;
}

function Legend({ colors, labels }: { colors: string[]; labels: string[] }) {
  return <div className="oa-legend">{labels.map((label, i) =>
    <span key={i} title={label}><i style={{ background: colors[i] }} />{label}</span>)}</div>;
}

type Cell = ReturnType<typeof summarize> | UsageStatsSnapshot["series"][number];
function failureRate(cell: Cell) {
  if ("successRate" in cell) return cell.errorCount || cell.successRate ? 1 - cell.successRate : null;
  const finished = cell.successCount + cell.errorCount;
  return finished ? cell.errorCount / finished : null;
}

function heatColor(cell: Cell) {
  const rate = failureRate(cell);
  return rate === null ? "var(--muted)" : heat[rate < .01 ? 0 : rate < .02 ? 1 : rate < .05 ? 2 : 3];
}

function ChartTable({ headings, rows }: { headings: string[]; rows: (string | number)[][] }) {
  return <div className="oa-table"><table>
    <thead><tr>{headings.map((heading, i) => <th key={i} scope="col">{heading}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}>{row.map((value, j) => <td key={j}>{value}</td>)}</tr>)}</tbody>
  </table></div>;
}

type TrafficSelection = { bucket: string; row?: string };
const TrafficContext = createContext<[TrafficSelection, (selection: TrafficSelection) => void]>([{ bucket: "" }, () => {}]);

// Keep heatmaps and request bars linked without re-rendering unrelated charts on hover.
export function TrafficLink({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<TrafficSelection>({ bucket: "" });
  const select = useCallback((next: TrafficSelection) => {
    setSelection(current => current.bucket === next.bucket && current.row === next.row ? current : next);
  }, []);
  return <TrafficContext.Provider value={[selection, select]}>{children}</TrafficContext.Provider>;
}

// Moving between cells changes at most two columns. Keep the remaining
// buttons, their accessible descriptions and their handlers intact.
const HeatmapColumn = memo(function HeatmapColumn({
  col, rows, labels, activeRow, select, describe, flat, peak, tick
}: {
  col: { bucket: string; label: string; cells: Cell[] };
  rows: { name: string }[];
  labels: string[];
  activeRow: number;
  select: (selection: TrafficSelection) => void;
  describe: (cell: Cell) => string;
  flat: number;
  peak: number;
  tick: boolean;
}) {
  return <div className="oa-column" data-active={activeRow >= 0}>
    {col.cells.map((cell, j) => {
      const pick = () => select({ bucket: col.bucket, row: rows[j].name });
      const description = `${labels[j]} · ${col.bucket} · ${describe(cell)}`;
      return <Button unstyled key={j} type="button" aria-label={description}
        aria-pressed={j === activeRow} onMouseEnter={pick} onClick={pick} onFocus={pick}>
        {flat ? <span aria-hidden="true" style={{ backgroundColor: heatColor(cell) }} /> : cell.requestCount ? <i style={{ height: 5 + cell.requestCount / peak * 80 + "%", backgroundColor: heatColor(cell) }} /> : <em />}
      </Button>;
    })}
    <small>{tick ? col.label : ""}</small>
  </div>;
});

function Traffic({ stats, chart }: { stats: UsageStatsSnapshot; chart: OverviewChartConfig }) {
  const t = useAppText();
  const countLabel = t(stats.totals.attemptCount == null ? "Requests" : "Upstream attempts");
  const isHeatmap = chart.type === "request-heatmap";
  const [dimension, setDimension] = useState(chart.dimension === "provider" ? 1 : 0);
  const [flat, setFlat] = useState(chart.variant === "flat" ? 1 : 0);
  const [selection, select] = useContext(TrafficContext);
  const aggregate = !stats.routeSeries?.length && stats.totals.requestCount > 0;
  const { columns, rows, peak } = useMemo(() => {
    if (!aggregate) return buildMatrix(stats, dimension ? "provider" : "model");
    // These buckets have no model or provider attribution.
    const series = stats.series.length ? stats.series : [{ ...stats.totals, bucket: stats.range, label: stats.range }];
    return {
      rows: [{ name: "" }],
      columns: series.map(total => ({ bucket: total.bucket, label: total.label, cells: [total], total })),
      peak: Math.max(1, ...series.map(cell => cell.requestCount))
    };
  }, [stats, dimension, aggregate]);
  const timeline = useRef<HTMLDivElement>(null);
  const showTimeline = isHeatmap && chart.variant !== "table" && rows.length > 0;
  useEffect(() => {
    const el = timeline.current;
    if (!el || !showTimeline) return;
    let followLatest = true;
    const scrollToLatest = () => {
      if (followLatest) el.scrollLeft = el.scrollWidth;
    };
    const onScroll = () => {
      followLatest = el.scrollWidth - el.clientWidth - el.scrollLeft <= 1;
    };
    scrollToLatest();
    const observer = new ResizeObserver(scrollToLatest);
    observer.observe(el);
    el.addEventListener("scroll", onScroll);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, [showTimeline, stats.range, columns.length, flat]);
  const labels = useMemo(() => rows.map(row => aggregate ? t("All models") : row.name || t("Other")), [aggregate, rows, t]);
  const describe = useCallback((cell: Cell) => {
    const rate = failureRate(cell);
    return `${countLabel} ${cell.requestCount} · ${t("Errors")} ${cell.errorCount} · ${t("Failure rate")} ${rate === null ? "—" : percent(rate)}`;
  }, [countLabel, t]);
  if (chart.variant === "table") {
    return <Panel title="Requests and failures" className="oa-bars">
      {rows.length ? <ChartTable headings={[t("Time"), countLabel, t("Errors"), t("Failure rate"), ...labels]}
        rows={columns.map(({ label, total, cells }) => {
          const rate = failureRate(total);
          return [label, total.requestCount, total.errorCount, rate === null ? "—" : percent(rate), ...cells.map(cell => cell.requestCount)];
        })} /> : <ChartEmpty>{t("No requests yet")}</ChartEmpty>}
    </Panel>;
  }
  if (!rows.length) {
    return isHeatmap ?
      <Panel title="Request heatmap" className="oa-heat" controls={
        <Toggle labels={["Model", "Provider"]} index={dimension} onChange={setDimension} />
      }>
        <ChartEmpty>{t("No requests yet")}</ChartEmpty>
      </Panel> :
      <Panel title="Requests and failures" className="oa-bars">
        <div className="oa-detail"><strong>0</strong> {t("Requests")}</div>
        <div className="oa-histogram" aria-hidden="true">
          {columns.map(col => <div key={col.bucket} className="oa-idle-column" />)}
        </div>
        <footer>{columns[0]?.label} – {columns.at(-1)?.label}</footer>
      </Panel>;
  }
  const current = columns.find(col => col.bucket === selection.bucket)
    ?? columns.reduce((a, b) => b.total.errorCount > a.total.errorCount ||
      (a.total.errorCount === b.total.errorCount && b.total.requestCount >= a.total.requestCount) ? b : a);
  const chosen = rows.findIndex(row => row.name === selection.row);
  const rowIndex = chosen >= 0 ? chosen : current.cells.reduce((best, cell, i) =>
    cell.errorCount > current.cells[best].errorCount ||
    (cell.errorCount === current.cells[best].errorCount && cell.requestCount > current.cells[best].requestCount) ? i : best, 0);
  const maxRequests = Math.max(1, ...columns.map(col => col.total.requestCount));
  const maxErrors = Math.max(1, ...columns.map(col => col.total.errorCount));
  const stride = Math.max(1, Math.ceil(columns.length / 6));
  const tick = (i: number) => i % stride === 0 || i === columns.length - 1 && i % stride >= stride / 2;
  const currentIndex = columns.findIndex(col => col === current);
  const position = (currentIndex + .5) / columns.length;
  // Keep the readout on the roomier side, clear of the selected bar.
  const edge = (currentIndex + (position < .5 ? 1 : 0)) / columns.length;
  const offset = position < .5 ? 73 : -73;
  function scrub(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse") return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - bounds.left) * columns.length / bounds.width);
    const col = columns[Math.max(0, Math.min(columns.length - 1, index))];
    if (col && col !== current) select({ bucket: col.bucket, row: rows[rowIndex].name });
  }
  return isHeatmap ?
    <Panel title="Request heatmap" className="oa-heat" controls={<>
      {!aggregate && <Toggle labels={["Model", "Provider"]} index={dimension} onChange={i => {
        setDimension(i);
        select({ bucket: current.bucket });
      }} />}
      <Toggle labels={["3D", "Flat"]} index={flat} onChange={setFlat} />
    </>}>
      <div className="oa-detail"><b>{labels[rowIndex]}</b> · {current.bucket} · {describe(current.cells[rowIndex])}</div>
      <div className="oa-matrix">
        <div className="oa-axis">{labels.map((label, i) => <span title={label} key={i}>{label}</span>)}</div>
        <div ref={timeline} className="oa-scroll" data-flat={Boolean(flat)}>
          {columns.map((col, i) => <HeatmapColumn key={col.bucket} col={col} rows={rows} labels={labels}
            activeRow={col === current ? rowIndex : -1} select={select} describe={describe}
            flat={flat} peak={peak} tick={tick(i)} />)}
        </div>
      </div>
      <footer>{t("Failure rate")} <Legend labels={["<1%", "1–2%", "2–5%", "≥5%"]} colors={heat} />
        <span>{!flat && <>{t("Bar height: requests")} · </>}{t("Max")} {peak}</span></footer>
    </Panel> :
    <Panel title="Requests and failures" className="oa-bars" controls={<small>{t("Independent scales")}</small>}>
      <div className="oa-detail"><strong>{formatCompactNumber(stats.totals.requestCount)}</strong> {countLabel}
        <b className="oa-fail">{t("Errors")} {stats.totals.errorCount}</b></div>
      <Legend labels={labels} colors={palette} />
      <div className="oa-histogram" onPointerMove={scrub} onPointerDown={scrub}>{columns.map((col, i) => {
        const pick = () => select({ bucket: col.bucket, row: rows[rowIndex].name });
        return <Button unstyled type="button" key={col.bucket} aria-pressed={col === current}
          aria-label={col.bucket + " · " + describe(col.total)} onClick={pick} onMouseEnter={pick} onFocus={pick}>
          <span>{col.cells.map((cell, j) => cell.requestCount > 0 &&
            <i key={j} style={{ background: palette[j], height: cell.requestCount / maxRequests * 100 + "%" }} />)}</span>
          <em><i style={{ height: col.total.errorCount / maxErrors * 100 + "%" }} /></em>
          <small>{tick(i) ? col.label : ""}</small>
        </Button>;
      })}
        <div className="oa-callout" aria-hidden="true" style={{ left: `clamp(65px, ${edge * 100}% + ${offset}px, 100% - 65px)` }}>
          <b>{current.label}</b>
          <div>{countLabel} <strong><ChartNumber value={current.total.requestCount} /></strong></div>
          <div>{t("Errors")} <b className="oa-fail">{current.total.errorCount}</b></div>
        </div>
      </div>
      <footer><b>{current.label}</b>{current.cells.map((c, i) => <span key={i} title={labels[i]}>{labels[i]} {c.requestCount}</span>)}
        <span className="oa-fail">{t("Errors")} {current.total.errorCount}</span></footer>
    </Panel>;
}

const dialTicks = 45;

function ModelDial({ ticks, value, label, metric }: {
  ticks: { color: string; dim: boolean }[];
  value: number;
  label: string;
  metric: Metric;
}) {
  const [pointer, setPointer] = useState<number>();
  const reduced = useReducedMotion();
  function track(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * 232 / bounds.width - 116;
    const y = 116 - (event.clientY - bounds.top) * 124 / bounds.height;
    const radius = Math.hypot(x, y);
    if (y < -6 || radius < 48 || radius > 128) {
      setPointer(undefined);
      return;
    }
    setPointer(Math.atan2(Math.max(0, y), -x) / Math.PI * (dialTicks - 1));
  }

  return <div className="oa-meter">
    <svg viewBox="0 0 232 124" aria-hidden="true" onPointerMove={track} onPointerDown={track}
      onPointerLeave={() => setPointer(undefined)} onPointerCancel={() => setPointer(undefined)}
      onPointerUp={event => { if (event.pointerType !== "mouse") setPointer(undefined); }}>
      {ticks.map(({ color, dim }, i) => {
        // Nearby ticks follow the pointer continuously between tick centers.
        const strength = pointer === undefined ? 0 : Math.exp(-Math.pow((i - pointer) / 2.8, 2));
        const lift = reduced ? 0 : strength;
        return <g key={i} transform={`rotate(${-90 + 180 * i / (dialTicks - 1)} 116 116)`} opacity={dim ? .22 : 1}>
          <rect x="114.65" y="17.5" width="2.7" height="17" rx=".4" style={{
            transform: `translateY(${-2.4 * lift}px) scale(${1 + lift * .31}, ${1 + lift * .565})`,
            fill: `color-mix(in srgb, ${color}, var(--foreground) ${strength * 32}%)`
          }} />
        </g>;
      })}
    </svg>
    <div><small title={label}>{label}</small>
      <strong aria-label={fmt(value, metric)}><ChartNumber metric={metric} value={value} /></strong>
    </div>
  </div>;
}

type ChartProps = { chart: OverviewChartConfig; points: UsageRoutePoint[] };

function initialMetric(chart: OverviewChartConfig, points: UsageRoutePoint[]) {
  if (chart.metric === "auto") return points.some(point => point.costUsd > 0) ? 2 : 0;
  return chart.metric === "cost" ? 2 : chart.metric === "tokens" ? 1 : 0;
}

function Distribution({ chart, points }: ChartProps) {
  const t = useAppText();
  const metricLabels = useMemo(() => labelsForPoints(points), [points]);
  const [selection, setIndex] = useState<number>();
  const index = useMemo(() => selection ?? initialMetric(chart, points), [chart, points, selection]);
  const [highlight, setHighlight] = useState<string>();
  const metric = metricKeys[index];
  // Use the request ranking for color identity even when the legend is
  // sorted by spend. Assign unused colors to newly visible top models.
  const modelOrder = useMemo(() => ranked(points, "model", "requestCount", 6), [points]);
  const rows = useMemo(() => {
    const ordered = metric === "requestCount" ? modelOrder : ranked(points, "model", metric, 6);
    const unused = palette.filter((_, i) => !ordered.some(row => modelOrder[i]?.name === row.name));
    return ordered.map(row => ({
      ...row,
      color: palette[modelOrder.findIndex(model => model.name === row.name)] ?? unused.shift()
    }));
  }, [points, metric, modelOrder]);
  const total = rows.reduce((sum, row) => sum + row[metric], 0);
  if (metric === "costUsd" && rows.length && rows.every(row => row.unpricedAttemptCount === row.requestCount)) {
    return <Panel title="Model mix" className="oa-mix" controls={<Toggle labels={metricLabels} index={index} onChange={setIndex} />}>
      <ChartEmpty>{t("Estimated cost")} · {t("Unknown")}</ChartEmpty>
    </Panel>;
  }
  const active = rows.find(row => row.name === highlight && row[metric] > 0);
  const stops: number[] = [];
  let end = 0;
  rows.forEach(row => { end += row[metric]; stops.push(end); });
  const ticks = Array.from({ length: dialTicks }, (_, i) => {
    const owner = rows[stops.findIndex(stop => stop > total * (i + .5) / dialTicks)];
    return { color: owner?.color ?? "var(--muted)", dim: !!active && owner !== active };
  });
  return <Panel title="Model mix" className="oa-mix" controls={<Toggle labels={metricLabels} index={index} onChange={setIndex} />}>
    {chart.variant === "dial" ? <ModelDial key={metric} metric={metric} ticks={ticks} value={active?.[metric] ?? total}
      label={active ? active.name || t("Other") : t(metricLabels[index])} /> :
      <div className={chart.variant === "donut" ? "oa-donut" : "oa-total"}>
        {chart.variant === "donut" && <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="52" stroke="var(--muted)" />
          {total > 0 && rows.map((row, i) => <circle key={row.name} cx="60" cy="60" r="52"
            pathLength="100" stroke={row.color} opacity={!active || row === active ? 1 : .3}
            strokeDasharray={row[metric] / total * 100 + " 100"} strokeDashoffset={-(stops[i - 1] ?? 0) / total * 100}
            onMouseEnter={() => setHighlight(row.name)} onMouseLeave={() => setHighlight(undefined)} />)}
        </svg>}
        <strong><ChartNumber value={active?.[metric] ?? total} metric={metric} /></strong>
        <small>{active ? active.name || t("Other") : t(metricLabels[index])}</small>
      </div>}
    {rows.map(row => {
      const share = total ? row[metric] / total : 0;
      return <div key={row.name} className="oa-rank" tabIndex={0}
        onMouseEnter={() => setHighlight(row.name)} onMouseLeave={() => setHighlight(undefined)}
        onFocus={() => setHighlight(row.name)} onBlur={() => setHighlight(undefined)}>
        <span title={row.name}><i style={{ background: row.color }} />{row.name || t("Other")}</span>
        <div><div style={{ width: share * 100 + "%", background: row.color }} /></div>
        {metric === "costUsd" && row.unpricedAttemptCount === row.requestCount
          ? <><b>{t("Unknown")}</b><small>—</small></>
          : <><b>{fmt(row[metric], metric)}</b><small>{total ? percent(share) : "—"}</small></>}
      </div>;
    })}
    {!total && <small>{t("No data for this metric")}</small>}
  </Panel>;
}

function Performance({ chart, points }: ChartProps) {
  const t = useAppText();
  const [focus, setFocus] = useState<string>();
  const models = useMemo(() => ranked(points, "model", "requestCount", 6).map(row => ({
    ...row, duration: row.durationMs / row.requestCount, cost: row.costUsd * 1000 / row.requestCount
  })), [points]);
  if (!models.length) return <Panel title="Model performance" className="oa-performance">
    <ChartEmpty>{t("No requests yet")}</ChartEmpty>
  </Panel>;
  // Missing prices have no valid position on the cost axis.
  if (chart.variant === "table" || models.some(row => row.unpricedAttemptCount)) {
    return <Panel title="Model performance" className="oa-performance">
      <ChartTable headings={["Model", "Attempts", "Avg latency", "Cost per 1K attempts", "Success rate"].map(label => t(label))}
        rows={models.map(row => {
          const rate = failureRate(row);
          return [row.name || t("Other"), row.requestCount, formatDuration(row.duration), row.unpricedAttemptCount ? t("Unknown") : formatUsdCost(row.cost),
            rate === null ? "—" : percent(1 - rate)];
        })} />
    </Panel>;
  }
  const active = models.find(row => row.name === focus) ?? models[0];
  const cost = Math.max(...models.map(row => row.cost));
  const duration = Math.max(...models.map(row => row.duration));
  const rate = failureRate(active);
  const cx = (row: typeof active) => 96 + 270 * row.duration / (duration || 1);
  const cy = (row: typeof active) => 145 - 120 * row.cost / (cost || 1);
  const radius = (row: typeof active) => 16 * Math.sqrt(row.requestCount / models[0].requestCount);
  return <Panel title="Model performance" className="oa-performance" controls={<small>{t("Bubble area: attempts")}</small>}>
    <small>{t("Cost per 1K attempts")}</small>
    <svg viewBox="0 0 400 183">
      {[0, .5, 1].map(f => <g key={f}>
        <path d={`M80 ${145 - 120*f}H390`} stroke="var(--border)" strokeDasharray="3 4" />
        <text x="0" y={149 - 120*f}>{cost || !f ? formatUsdCost(cost * f) : ""}</text>
        <text x={96 + f*270} y="175" textAnchor="middle">{duration || !f ? formatDuration(duration*f) : ""}</text>
      </g>)}
      <path className="oa-guide" d="M0 0V145" style={{ transform: `translateX(${cx(active)}px)` }}
        stroke="var(--muted-foreground)" strokeDasharray="3 4" opacity=".45" />
      {models.map((row, i) => (
        <circle key={row.name} onMouseEnter={() => setFocus(row.name)} onClick={() => setFocus(row.name)}
          cx={cx(row)} cy={cy(row)} r={radius(row)} fill={palette[i]} fillOpacity={row === active ? .85 : .42} stroke={palette[i]}>
          <title>{row.name || t("Other")}</title>
        </circle>
      ))}
      <circle className="oa-focus" cx={cx(active)} cy={cy(active)} r={radius(active) + 4}
        fill="none" stroke={palette[models.indexOf(active)]} strokeDasharray="3 2" />
    </svg>
    <small className="oa-right">{t("Avg latency")} →</small>
    <div className="oa-choices">{models.map((row, i) => <Button unstyled type="button" title={row.name} key={row.name}
      aria-pressed={active === row} onMouseEnter={() => setFocus(row.name)} onFocus={() => setFocus(row.name)} onClick={() => setFocus(row.name)}>
      <i style={{ background: palette[i] }} />{row.name || t("Other")}</Button>)}</div>
    <footer><b>{active.name || t("Other")}</b> {active.requestCount} {t("Attempts")} · {formatDuration(active.duration)}
      · {formatUsdCost(active.cost)} / 1K · {t("Success rate")} {rate === null ? "—" : percent(1-rate)}</footer>
  </Panel>;
}

function RouteFlow({ chart, points }: ChartProps) {
  const t = useAppText();
  const metricLabels = useMemo(() => labelsForPoints(points), [points]);
  const [index, setIndex] = useState(() => initialMetric(chart, points));
  type NodeSelection = { column: number; name: string } | null;
  const [selected, setSelected] = useState<NodeSelection>(null);
  const [preview, setPreview] = useState<NodeSelection>(null);
  const metric = metricKeys[index];
  const { axes, paths, total } = useMemo(() => buildFlow(points, metric), [points, metric]);
  const allUnpriced = useMemo(() => metric === "costUsd" && points.length > 0 &&
    points.every(point => point.unpricedAttemptCount === point.requestCount), [metric, points]);
  if (allUnpriced) {
    return <Panel className="oa-flow" title="Route flow" controls={<Toggle labels={metricLabels} index={index} onChange={setIndex} />}>
      <ChartEmpty>{t("Estimated cost")} · {t("Unknown")}</ChartEmpty>
    </Panel>;
  }
  if (chart.variant === "table") {
    return <Panel className="oa-flow" title="Route flow" controls={<Toggle labels={metricLabels} index={index} onChange={setIndex} />}>
      {total > 0 ? <ChartTable headings={["Client", "Provider", "Model", metricLabels[index]].map(label => t(label))}
        rows={[...paths].sort((a, b) => b.value - a.value).map(({ indices, value }) => [
          ...indices.map((node, col) => axes[col].nodes[node].name || t("Other")), fmt(value, metric)
        ])} /> : <ChartEmpty>{t(points.length ? "No data for this metric" : "No requests yet")}</ChartEmpty>}
    </Panel>;
  }
  const activeIndex = selected ? axes[selected.column].index.get(selected.name) : undefined;
  const active = activeIndex !== undefined && selected ? axes[selected.column].nodes[activeIndex] : undefined;
  const previewIndex = preview && !active ? axes[preview.column].index.get(preview.name) : undefined;
  const count = Math.max(1, ...axes.map(axis => axis.nodes.length));
  const height = Math.max(215, count * 70);
  const scale = (height - 44 * (count - 1)) / (total || 1);
  const layout = axes.map(({ nodes }) => {
    const gap = (height - total * scale) / Math.max(1, nodes.length - 1);
    let y = nodes.length === 1 ? (height - total * scale) / 2 : 0;
    return nodes.map(node => {
      const size = node[metric] * scale;
      const result = { y, size, cursor: y, value: 0 };
      y += size + gap;
      return result;
    });
  });
  const x = [188, 470, 752];
  const ribbons = paths.map(({ indices, value }) => {
    const width = value * scale;
    const highlighted = !selected || !active || indices[selected.column] === activeIndex;
    const visible = highlighted && (!preview || previewIndex === undefined || indices[preview.column] === previewIndex);
    const y = indices.map((node, col) => {
      const box = layout[col][node];
      const center = box.cursor + width / 2;
      box.cursor += width;
      if (highlighted) box.value += value;
      return center;
    });
    const d = `M188 ${y[0]} C329 ${y[0]} 329 ${y[1]} 470 ${y[1]} S611 ${y[2]} 752 ${y[2]}`;
    return <g key={indices.join("-")} opacity={visible ? 1 : .09} fill="none" stroke={palette[indices[1]]}>
      <title>{indices.map((node, col) => axes[col].nodes[node].name || t("Other")).join(" → ")} · {fmt(value, metric)}</title>
      <path d={d} strokeWidth={width} strokeOpacity=".38" />
      {visible && width > 1 && <path className="oa-stream" d={d} strokeWidth={Math.min(width, 2)} />}
    </g>;
  });
  return <Panel className="oa-flow" title="Route flow" controls={<Toggle labels={metricLabels} index={index}
    onChange={i => { setIndex(i); setSelected(null); setPreview(null); }} />}>
    <div className="oa-detail"><b>{active ? active.name || t("Other") : t("All routes")}</b>
      {" · "}{fmt(active?.[metric] ?? total, metric)} {active && percent(active[metric] / total)}
      {active && <Button unstyled type="button" onClick={() => setSelected(null)}>{t("Reset")}</Button>}</div>
    {total > 0 ? <div className="oa-flow-scroll">
      <div className="oa-canvas" style={{ height: height + 75 }}>
        <svg viewBox={`0 0 940 ${height}`} preserveAspectRatio="none" style={{ height }} aria-hidden="true">{ribbons}</svg>
        {axes.map(({ dimension, nodes }, col) => <div key={dimension} className={`oa-stage oa-stage-${col}`}
          style={{ left: x[col] / 940 * 100 + "%" }}>
          <b>{t(["Client", "Provider", "Model"][col])}</b>
          {nodes.map((node, i) => {
            const box = layout[col][i];
            const name = node.name || t("Other");
            const chosen = selected?.column === col && activeIndex === i;
            return <div key={node.name} style={{ top: box.y, height: box.size, opacity: box.value ? 1 : .42 }}>
              <i style={{ background: col === 1 ? palette[i] : "var(--muted-foreground)" }} />
              <Button unstyled type="button" aria-pressed={chosen} title={name}
                onMouseEnter={() => setPreview({ column: col, name: node.name })}
                onMouseLeave={() => setPreview(null)}
                onFocus={() => setPreview({ column: col, name: node.name })}
                onBlur={() => setPreview(null)}
                onClick={() => { setPreview(null); setSelected(chosen ? null : { column: col, name: node.name }); }}>
                <span>{name}</span><small>{fmt(box.value, metric)}</small>
              </Button>
            </div>;
          })}
        </div>)}
      </div>
    </div> : <ChartEmpty>{t(points.length ? "No data for this metric" : "No requests yet")}</ChartEmpty>}
    <footer>{t("Ribbon width")} · {t(metricLabels[index])}　{t("Select a node to highlight its routes.")}</footer>
  </Panel>;
}

export const AnalysisChart = memo(function AnalysisChart({ chart, stats }: { chart: OverviewChartConfig; stats: UsageStatsSnapshot }) {
  const points = stats.routeSeries ?? [];
  const t = useAppText();
  if (chart.type === "request-heatmap" || chart.type === "requests-failures") return <Traffic chart={chart} stats={stats} />;
  if (!points.length && stats.totals.requestCount > 0) {
    const def = OVERVIEW_CHART_TYPES.find(entry => entry.type === chart.type)!;
    return <Panel title={def.title}><ChartEmpty>{t("Route details unavailable")}</ChartEmpty></Panel>;
  }
  if (chart.type === "model-mix") return <Distribution chart={chart} points={points} />;
  if (chart.type === "model-performance") return <Performance chart={chart} points={points} />;
  return <RouteFlow chart={chart} points={points} />;
});
