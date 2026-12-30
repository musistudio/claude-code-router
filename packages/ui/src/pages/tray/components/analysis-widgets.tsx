import { Button } from "@/components/ui/button";
import { usePlotWidth } from "./use-plot-width";
import { TrayMiniSwitch } from "./mini-switch";
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from "react";
import type { UsageComparisonRow, UsageRoutePoint, UsageSeriesPoint, UsageStatsSnapshot, UsageTotals } from "@miwu/core/contracts/app";
import { buildFlow, buildMatrix, ranked, type Metric } from "@/lib/overview-analysis";
import {
  buildSmoothLinePath, formatCompactNumber, formatDuration, formatPercent, formatUsdCost,
  TRAY_CHART_PALETTE, useTrayText
} from "../shared";

export type TrayLiveTokenRate = {
  activeRequests: number;
  tokensPerSecond: number;
};

const HEAT_COLORS = ["#38d6c7", "#82df8d", "#ffbf47", "#ff754c"] as const;
const FLOW_METRICS: Array<{ key: Metric; label: string }> = [
  { key: "totalTokens", label: "Tokens" },
  { key: "requestCount", label: "Attempts" },
  { key: "costUsd", label: "Cost" }
];

function formatRateValue(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 0;
  if (safe === 0) return "0";
  if (safe >= 100) return Math.round(safe).toString();
  return safe.toFixed(1);
}

function failureRateOf(successCount: number, errorCount: number): number | null {
  const finished = successCount + errorCount;
  return finished > 0 ? errorCount / finished : null;
}

function heatToneColor(rate: number | null): string {
  if (rate === null) return "var(--tray-track)";
  if (rate < 0.01) return HEAT_COLORS[0];
  if (rate < 0.02) return HEAT_COLORS[1];
  if (rate < 0.05) return HEAT_COLORS[2];
  return HEAT_COLORS[3];
}

function formatMetricAmount(value: number, metric: Metric): string {
  return metric === "costUsd" ? formatUsdCost(value) : formatCompactNumber(value);
}

export function LiveTokenRatePanel({
  liveRate,
  samples
}: {
  liveRate: TrayLiveTokenRate;
  samples: number[];
}) {
  const t = useTrayText();
  const active = liveRate.activeRequests > 0;
  const gradient = useId();
  const lineColor = "var(--mw-series, var(--tray-teal))";
  const series = samples.length ? samples : [0, liveRate.tokensPerSecond];
  const peak = Math.max(...series, liveRate.tokensPerSecond, 0);
  const scaleMax = Math.max(peak, 10);

  const width = 100;
  const height = 38;
  const top = 4;
  const bottom = height - 3;
  const points = series.map((value, index) => ({
    x: series.length === 1 ? width : index / (series.length - 1) * width,
    y: bottom - (Math.max(0, value) / scaleMax) * (bottom - top)
  }));
  const linePath = buildSmoothLinePath(points, { bottom, left: 0, right: width, top });
  const areaPath = linePath
    ? `${linePath} L ${width} ${bottom} L 0 ${bottom} Z`
    : "";
  const lastPoint = points[points.length - 1];

  return (
    <div className="tray-panel min-w-0 px-3 py-2.5">
      <div className="mb-1.5 flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`tray-live-dot ${active ? "tray-live-dot-active" : ""}`}
          />
          <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Live Stream")}</h3>
        </div>
        <span className="tray-num tray-text-secondary shrink-0 text-[10.5px]">
          {active
            ? `${liveRate.activeRequests} ${t(liveRate.activeRequests === 1 ? "active stream" : "active streams")}`
            : t("Idle")}
        </span>
      </div>

      <div className="mb-1.5 flex min-w-0 items-baseline justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1">
          <span className="tray-num tray-text text-[19px] font-semibold leading-none tracking-[-0.03em]">
            {formatRateValue(liveRate.tokensPerSecond)}
          </span>
          <span className="tray-text-muted text-[10.5px] font-medium">tok/s</span>
        </div>
        {peak > 0 ? (
          <span className="tray-num tray-text-muted shrink-0 text-[10px]">
            {t("Peak")} {formatRateValue(peak)} tok/s
          </span>
        ) : null}
      </div>

      <div className="px-0.75">
        <svg aria-label={t("Live Stream")} className="tray-live-plot block h-[38px] w-full overflow-visible" role="img">
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={lineColor} stopOpacity={active ? "0.28" : "0.10"} />
              <stop offset="1" stopColor={lineColor} stopOpacity="0" />
            </linearGradient>
          </defs>
          <line stroke="var(--tray-hairline)" strokeWidth="1" x1="0" x2="100%" y1={bottom} y2={bottom} />
          {/* Stretch only the plot coordinates. Keep the endpoint circular at any panel width. */}
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" overflow="visible">
            {points.length > 1 && <path d={areaPath} fill={`url(#${gradient})`} />}
            <path d={linePath} fill="none" vectorEffect="non-scaling-stroke"
              stroke={active ? lineColor : "var(--tray-slate)"}
              strokeLinecap="round" strokeLinejoin="round" strokeOpacity={active ? 1 : 0.5} strokeWidth="1.75" />
          </svg>
          {active && lastPoint ? (
            <circle cx="100%" cy={lastPoint.y} fill={lineColor} r="2.75" />
          ) : null}
        </svg>
      </div>
    </div>
  );
}

export function HealthPulsePanel({
  series,
  totals
}: {
  series: UsageSeriesPoint[];
  totals: UsageTotals;
}) {
  const t = useTrayText();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const visibleSeries = series.slice(-30);

  useEffect(() => {
    const clear = () => setHoveredIndex(null);
    window.addEventListener("blur", clear);
    document.addEventListener("mouseleave", clear);
    return () => {
      window.removeEventListener("blur", clear);
      document.removeEventListener("mouseleave", clear);
    };
  }, []);

  const hovered = hoveredIndex !== null ? visibleSeries[hoveredIndex] : undefined;
  const uptimeColor = totals.requestCount === 0
    ? "var(--tray-text-muted)"
    : totals.successRate >= 0.98
      ? "var(--tray-teal)"
      : totals.successRate >= 0.94
        ? "var(--tray-amber)"
        : "var(--tray-rose)";

  return (
    <div className="tray-panel min-w-0 px-3 py-2.5">
      <div className="mb-2 flex min-w-0 items-baseline justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Health Pulse")}</h3>
          {totals.errorCount > 0 ? (
            <span className="tray-num shrink-0 text-[10px] font-medium" style={{ color: "var(--tray-rose)" }}>
              {t("Errors")} {totals.errorCount}
            </span>
          ) : null}
        </div>
        <span className="tray-num shrink-0 text-[12px] font-semibold" style={{ color: uptimeColor }}>
          {totals.requestCount > 0 ? formatPercent(totals.successRate) : "—"}
        </span>
      </div>

      <div
        aria-label={t("Health Pulse")}
        className="tray-pulse-track flex min-w-0 items-stretch"
        style={{ "--pulse-count": visibleSeries.length } as CSSProperties}
        role="group"
        onBlur={() => setHoveredIndex(null)}
        onMouseLeave={() => setHoveredIndex(null)}
      >
        {visibleSeries.map((point, index) => {
          const requests = point.clientRequestCount ?? point.requestCount;
          const successCount = point.successCount ?? Math.max(0, requests - point.errorCount);
          const rate = failureRateOf(successCount, point.errorCount);
          const color = heatToneColor(rate);
          const active = hoveredIndex === index;
          return (
            <Button unstyled
              aria-label={`${point.label}: ${requests} ${t("requests")}, ${point.errorCount} ${t("Errors")}`}
              className="tray-pulse-bar tray-focusable min-w-0 flex-1"
              data-active={active || undefined}
              key={`${point.bucket}-${index}`}
              style={{
                scale: hoveredIndex !== null && Math.abs(index - hoveredIndex) === 1 ? "1 1.07" : undefined,
                backgroundColor: color,
                opacity: rate === null ? 0.45 : hoveredIndex === null || active ? 0.95 : 0.48
              }}
              type="button"
              onFocus={() => setHoveredIndex(index)}
              onMouseEnter={() => setHoveredIndex(index)}
            />
          );
        })}
      </div>

      <div className="tray-text-muted mt-1.5 flex min-w-0 items-center justify-between gap-2 text-[10px]">
        {hovered ? (
          <span className="tray-num tray-text-secondary truncate">
            <strong className="tray-text font-medium">{hovered.label}</strong>
            {" · "}
            {formatCompactNumber(hovered.clientRequestCount ?? hovered.requestCount)} {t("requests")}
            {hovered.errorCount > 0 ? ` · ${t("Errors")} ${hovered.errorCount}` : ""}
            {hovered.avgDurationMs > 0 ? ` · ${formatDuration(hovered.avgDurationMs)}` : ""}
          </span>
        ) : (
          <span className="tray-num truncate">
            {formatCompactNumber(totals.clientRequestCount ?? totals.requestCount)} {t("requests")}
            {totals.avgDurationMs > 0 ? ` · ${t("Avg latency")} ${formatDuration(totals.avgDurationMs)}` : ""}
          </span>
        )}
        <span className="shrink-0 text-[9.5px]">{t("Uptime")}</span>
      </div>
    </div>
  );
}

export function RequestHeatmapPanel({
  stats
}: {
  stats: UsageStatsSnapshot;
}) {
  const t = useTrayText();
  const [dimension, setDimension] = useState<"model" | "provider">("model");
  const [selection, setSelection] = useState<{ bucket: string; row?: string }>({ bucket: "" });

  const matrix = useMemo(() => buildMatrix(stats, dimension), [stats, dimension]);
  const rows = matrix.rows.slice(0, 4);
  const columns = matrix.columns.slice(-14);
  const peak = Math.max(
    1,
    ...columns.flatMap((col) => col.cells.slice(0, rows.length).map((cell) => cell.requestCount))
  );

  if (rows.length === 0 || columns.length === 0) {
    return (
      <div className="tray-panel min-w-0 px-3 py-2.5">
        <div className="mb-2 flex min-w-0 items-center justify-between gap-2">
          <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Request Heatmap")}</h3>
          <TrayMiniSwitch value={dimension}>
            {(["model", "provider"] as const).map((dim) => (
              <Button unstyled
                aria-pressed={dimension === dim}
                className="tray-mini-switch-btn tray-focusable"
                key={dim}
                type="button"
                onClick={() => setDimension(dim)}
              >
                {t(dim === "model" ? "Model" : "Provider")}
              </Button>
            ))}
          </TrayMiniSwitch>
        </div>
        <div className="tray-panel-subtle py-4 text-center text-[11px] tray-text-muted">{t("No requests yet")}</div>
      </div>
    );
  }

  const labels = rows.map((row) => row.name || t("Other"));
  const currentCol = columns.find((col) => col.bucket === selection.bucket)
    ?? columns.reduce((best, col) => (
      col.total.errorCount > best.total.errorCount ||
      (col.total.errorCount === best.total.errorCount && col.total.requestCount >= best.total.requestCount)
        ? col
        : best
    ), columns[columns.length - 1]);
  const chosenRow = rows.findIndex((row) => row.name === selection.row);
  const rowIndex = chosenRow >= 0
    ? chosenRow
    : currentCol.cells.slice(0, rows.length).reduce((best, cell, i) => (
      cell.errorCount > currentCol.cells[best].errorCount ||
      (cell.errorCount === currentCol.cells[best].errorCount && cell.requestCount > currentCol.cells[best].requestCount)
        ? i
        : best
    ), 0);
  const focusedCell = currentCol.cells[rowIndex] ?? { errorCount: 0, requestCount: 0, successCount: 0 };
  const focusedRate = failureRateOf(focusedCell.successCount, focusedCell.errorCount);

  return (
    <div className="tray-panel min-w-0 px-3 py-2.5">
      <div className="mb-1.5 flex min-w-0 items-center justify-between gap-2">
        <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Request Heatmap")}</h3>
        <TrayMiniSwitch value={dimension}>
          {(["model", "provider"] as const).map((dim) => (
            <Button unstyled
              aria-pressed={dimension === dim}
              className="tray-mini-switch-btn tray-focusable"
              key={dim}
              type="button"
              onClick={() => {
                setDimension(dim);
                setSelection({ bucket: currentCol.bucket });
              }}
            >
              {t(dim === "model" ? "Model" : "Provider")}
            </Button>
          ))}
        </TrayMiniSwitch>
      </div>

      <div className="tray-num tray-text-secondary mb-2 truncate text-[10px]">
        <strong className="tray-text font-semibold">{labels[rowIndex]}</strong>
        {" · "}{currentCol.label}
        {" · "}{formatCompactNumber(focusedCell.requestCount)} {t("Attempts")}
        {focusedCell.errorCount > 0 ? (
          <span style={{ color: "var(--tray-rose)" }}> · {t("Errors")} {focusedCell.errorCount}</span>
        ) : null}
        {focusedRate !== null ? ` · ${(focusedRate * 100).toFixed(1)}%` : ""}
      </div>

      <div className="space-y-1">
        {rows.map((row, rIdx) => (
          <div className="grid min-w-0 grid-cols-[78px_minmax(0,1fr)] items-center gap-2" key={row.name || `other-${rIdx}`}>
            <span className="tray-text-secondary truncate text-[10px]" title={labels[rIdx]}>{labels[rIdx]}</span>
            <div
              className="grid h-[18px] min-w-0 items-end gap-[2.5px]"
              style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
            >
              {columns.map((col) => {
                const cell = col.cells[rIdx];
                const rate = cell ? failureRateOf(cell.successCount, cell.errorCount) : null;
                const active = col.bucket === currentCol.bucket && rIdx === rowIndex;
                const barHeight = cell && cell.requestCount > 0
                  ? Math.max(22, Math.round((cell.requestCount / peak) * 100))
                  : 14;
                return (
                  <Button unstyled
                    aria-label={`${labels[rIdx]} · ${col.label} · ${cell?.requestCount ?? 0} ${t("Attempts")}`}
                    aria-pressed={active}
                    className="tray-heat-cell tray-focusable flex h-full w-full min-w-0 items-end"
                    data-active={active || undefined}
                    data-column={col === currentCol || undefined}
                    onFocus={() => setSelection({ bucket: col.bucket, row: row.name })}
                    key={`${col.bucket}-${rIdx}`}
                    type="button"
                    onClick={() => setSelection({ bucket: col.bucket, row: row.name })}
                    onMouseEnter={() => setSelection({ bucket: col.bucket, row: row.name })}
                  >
                    <span
                      className="block w-full"
                      aria-hidden="true"
                      style={{
                        backgroundColor: cell && cell.requestCount > 0 ? heatToneColor(rate) : "var(--tray-track)",
                        height: `${barHeight}%`,
                        borderRadius: `min(5px, 39cqw, ${barHeight * .39}cqh)`,
                        opacity: cell && cell.requestCount > 0 ? 0.95 : 0.42
                      }}
                    />
                  </Button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="tray-text-muted mt-2 flex min-w-0 items-center justify-between gap-2 text-[9.5px]">
        <div className="flex items-center gap-2">
          <span>{t("Failure rate")}</span>
          {["<1%", "1–2%", "2–5%", "≥5%"].map((label, i) => (
            <span className="inline-flex items-center gap-1" key={label}>
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-[1.5px]" style={{ backgroundColor: HEAT_COLORS[i] }} />
              <span>{label}</span>
            </span>
          ))}
        </div>
        <span className="tray-num shrink-0">{t("Max")} {peak}</span>
      </div>
    </div>
  );
}

function fallbackPerformanceRows(models: UsageComparisonRow[]): UsageRoutePoint[] {
  return models
    .filter((row) => row.requestCount > 0)
    .map((row) => ({
      bucket: "summary",
      client: row.client ?? "",
      costUsd: row.costUsd ?? 0,
      unpricedAttemptCount: row.unpricedAttemptCount,
      durationMs: (row.avgDurationMs ?? 0) * row.requestCount,
      errorCount: row.errorCount ?? 0,
      model: row.label,
      provider: row.provider ?? "",
      requestCount: row.requestCount,
      successCount: row.successCount ?? Math.max(0, row.requestCount - (row.errorCount ?? 0)),
      totalTokens: row.totalTokens
    }));
}

export function ModelPerformancePanel({
  fallbackModels = [],
  points
}: {
  fallbackModels?: UsageComparisonRow[];
  points: UsageRoutePoint[];
}) {
  const t = useTrayText();
  const [focus, setFocus] = useState<string>();
  const sourcePoints = points.length > 0 ? points : fallbackPerformanceRows(fallbackModels);
  const models = useMemo(
    () => ranked(sourcePoints, "model", "requestCount", 5)
      .filter((row) => row.requestCount > 0)
      .map((row) => ({
        ...row,
        costPer1k: (row.costUsd * 1000) / row.requestCount,
        duration: row.durationMs / row.requestCount
      })),
    [sourcePoints]
  );

  const plotRef = useRef<SVGSVGElement>(null);
  const width = usePlotWidth(plotRef, models.length > 0) || 320;
  if (models.length === 0) {
    return (
      <div className="tray-panel min-w-0 px-3 py-2.5">
        <div className="mb-2 flex min-w-0 items-baseline justify-between gap-2">
          <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Model Performance")}</h3>
          <span className="tray-text-muted shrink-0 text-[10px]">{t("Latency × Cost")}</span>
        </div>
        <div className="tray-panel-subtle py-4 text-center text-[11px] tray-text-muted">{t("No requests yet")}</div>
      </div>
    );
  }

  if (models.some(row => row.unpricedAttemptCount)) {
    return <div className="tray-panel min-w-0 px-3 py-2.5">
      <h3 className="tray-text mb-2 text-[11.5px] font-semibold">{t("Model Performance")}</h3>
      {models.map(row => <div className="tray-num tray-text-secondary flex justify-between gap-2 text-[10px]" key={row.name}>
        <span className="truncate">{row.name || t("Other")}</span>
        <span className="shrink-0">{formatDuration(row.duration)} · {row.unpricedAttemptCount ? t("Unknown") : formatUsdCost(row.costPer1k)}/1K</span>
      </div>)}
    </div>;
  }
  const active = models.find((row) => row.name === focus) ?? models[0];
  const maxCost = Math.max(...models.map((row) => row.costPer1k), 0);
  const maxDuration = Math.max(...models.map((row) => row.duration), 0);
  const maxReq = Math.max(...models.map((row) => row.requestCount), 1);
  const activeRate = failureRateOf(active.successCount, active.errorCount);
  const left = 64;
  const span = width - left - 20;
  const cx = (row: typeof active) => left + span * (maxDuration > 0 ? row.duration / maxDuration : 0.5);
  const cy = (row: typeof active) => 84 - (maxCost > 0 ? 64 * row.costPer1k / maxCost : 32);
  const radius = (row: typeof active) => 5 + 10 * Math.sqrt(row.requestCount / maxReq);

  return (
    <div className="tray-panel min-w-0 px-3 py-2.5">
      <div className="mb-1.5 flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Model Performance")}</h3>
        <span className="tray-text-muted shrink-0 text-[10px]">{t("Latency × Cost")}</span>
      </div>

      <svg aria-label={t("Model Performance")} className="tray-bubbles block h-[116px] w-full overflow-visible" role="img" ref={plotRef} viewBox={`0 0 ${width} 116`}>
        {[0, 0.5, 1].map((fraction) => {
          const y = 84 - 64 * fraction;
          const x = left + span * fraction;
          return (
            <g key={fraction}>
              <line stroke="var(--tray-hairline)" strokeDasharray="2 4" strokeWidth="1" x1="56" x2={width} y1={y} y2={y} />
              <text
                fill="var(--tray-text-muted)"
                fontSize="8.5"
                textAnchor="start"
                x="0"
                y={y + 3}
              >
                {maxCost > 0 || fraction === 0 ? formatUsdCost(maxCost * fraction) : ""}
              </text>
              <text
                fill="var(--tray-text-muted)"
                fontSize="8.5"
                textAnchor={fraction === 1 ? "end" : fraction === 0 ? "start" : "middle"}
                x={fraction === 1 ? width : x}
                y="110"
              >
                {maxDuration > 0 || fraction === 0 ? formatDuration(maxDuration * fraction) : ""}
              </text>
            </g>
          );
        })}

        <path d="M0 8V84" stroke="var(--tray-text-muted)" opacity=".45" strokeDasharray="2 3"
          style={{ transform: `translateX(${cx(active)}px)` }} />
        {models.map((row, index) => {
          const color = TRAY_CHART_PALETTE[index % TRAY_CHART_PALETTE.length];
          const isActive = row === active;
          return (
            <g
              className="cursor-pointer"
              key={row.name || `model-${index}`}
              onClick={() => setFocus(row.name)}
              onMouseEnter={() => setFocus(row.name)}
            >
              <title>{row.name || t("Other")}</title>
              <circle cx={cx(row)} cy={cy(row)} fill={color} fillOpacity={isActive ? .76 : .34}
                r={radius(row)} stroke={color} strokeWidth="1.25" />
            </g>
          );
        })}
        <circle cx={cx(active)} cy={cy(active)} fill="none" r={radius(active) + 3.5} pointerEvents="none"
          stroke={TRAY_CHART_PALETTE[models.indexOf(active) % TRAY_CHART_PALETTE.length]} strokeDasharray="2.5 2" strokeWidth="1.1" />
      </svg>

      <div className="mt-1.5 flex flex-wrap gap-1">
        {models.map((row, index) => {
          const isActive = row === active;
          const color = TRAY_CHART_PALETTE[index % TRAY_CHART_PALETTE.length];
          return (
            <Button unstyled
              aria-pressed={isActive}
              className="tray-flow-chip tray-focusable inline-flex max-w-[110px] items-center gap-1 px-1.5 py-0.5 text-[10px]"
              key={row.name || `chip-${index}`}
              title={row.name || t("Other")}
              type="button"
              onMouseEnter={() => setFocus(row.name)}
              onFocus={() => setFocus(row.name)}
              onClick={() => setFocus(row.name)}
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
              <span className="truncate">{row.name || t("Other")}</span>
            </Button>
          );
        })}
      </div>

      <div className="tray-num tray-text-secondary mt-1.5 truncate text-[10px]">
        <strong className="tray-text font-semibold">{active.name || t("Other")}</strong>
        {" · "}{formatCompactNumber(active.requestCount)} {t("Attempts")}
        {" · "}{formatDuration(active.duration)}
        {" · "}{formatUsdCost(active.costPer1k)}/1K
        {" · "}{activeRate === null ? "—" : formatPercent(1 - activeRate)}
      </div>
    </div>
  );
}

export function RouteFlowPanel({
  points
}: {
  points: UsageRoutePoint[];
}) {
  const t = useTrayText();
  const [metric, setMetric] = useState<Metric>("totalTokens");
  type RouteNode = { column: number; name: string } | null;
  const [selected, setSelected] = useState<RouteNode>(null);
  const [preview, setPreview] = useState<RouteNode>(null);

  const flow = useMemo(() => buildFlow(points, metric), [points, metric]);
  const { axes, paths, total } = flow;
  const unpriced = points.some(point => point.unpricedAttemptCount);
  const plotRef = useRef<SVGSVGElement>(null);
  const width = usePlotWidth(plotRef, total > 0) || 320;

  if (total <= 0) {
    return (
      <div className="tray-panel min-w-0 px-3 py-2.5">
        <div className="mb-2 flex min-w-0 items-center justify-between gap-2">
          <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Route Flow")}</h3>
          <TrayMiniSwitch value={metric}>
            {FLOW_METRICS.map((item) => (
              <Button unstyled
                aria-pressed={metric === item.key}
                className="tray-mini-switch-btn tray-focusable"
                key={item.key}
                type="button"
                onClick={() => {
                  setMetric(item.key);
                  setSelected(null);
                }}
              >
                {t(item.key === "costUsd" && unpriced ? "Known cost" : item.label)}
              </Button>
            ))}
          </TrayMiniSwitch>
        </div>
        <div className="tray-panel-subtle py-4 text-center text-[11px] tray-text-muted">
          {metric === "costUsd" && points.length ? (points.every(point => point.unpricedAttemptCount === point.requestCount)
            ? t("Unknown") : formatUsdCost(0)) : t("No route data yet")}
        </div>
      </div>
    );
  }

  const activeIndex = selected ? axes[selected.column].index.get(selected.name) : undefined;
  const activeNode = activeIndex !== undefined && selected ? axes[selected.column].nodes[activeIndex] : undefined;
  const previewIndex = preview && !activeNode ? axes[preview.column].index.get(preview.name) : undefined;
  function nodeEvents(column: number, name: string, chosen: boolean) {
    return {
      onMouseEnter: () => setPreview({ column, name }),
      onMouseLeave: () => setPreview(null),
      onFocus: () => setPreview({ column, name }),
      onBlur: () => setPreview(null),
      onClick: () => {
        setPreview(null);
        setSelected(chosen ? null : { column, name });
      }
    };
  }
  const svgHeight = 96;
  const nodeGap = 6;
  const maxNodes = Math.max(1, ...axes.map((axis) => axis.nodes.length));
  // Reserve space for tiny routes before positioning the nodes. Otherwise
  // rounding each ribbon up independently pushes the last ribbon past the plot.
  const available = svgHeight - nodeGap * (maxNodes - 1);
  const weights = paths.map(({ value }) => Math.max(1.2, value / total * available));
  const factor = available / weights.reduce((sum, value) => sum + value, 0);
  const sizes = axes.map(axis => axis.nodes.map(() => 0));
  paths.forEach(({ indices }, i) => {
    indices.forEach((index, col) => { sizes[col][index] += weights[i] * factor; });
  });

  const layout = sizes.map(column => {
    const gap = (svgHeight - available) / Math.max(1, column.length - 1);
    let y = column.length === 1 ? (svgHeight - available) / 2 : 0;
    return column.map(size => {
      const box = { cursor: y, size, value: 0, y };
      y += size + gap;
      return box;
    });
  });

  const stageX = [2.5, width / 2, width - 2.5];
  const leftControl = (stageX[0] + stageX[1]) / 2;
  const rightControl = width - leftControl;
  const ribbons = paths.map(({ indices, value }, i) => {
    const strokeWidth = weights[i] * factor;
    const highlighted = !selected || !activeNode || indices[selected.column] === activeIndex;
    const visible = highlighted && (!preview || previewIndex === undefined || indices[preview.column] === previewIndex);
    const ys = indices.map((nodeIdx, col) => {
      const box = layout[col][nodeIdx];
      const center = box.cursor + strokeWidth / 2;
      box.cursor += strokeWidth;
      if (highlighted) box.value += value;
      return center;
    });
    const d = `M ${stageX[0]} ${ys[0].toFixed(2)} C ${leftControl} ${ys[0].toFixed(2)} ${leftControl} ${ys[1].toFixed(2)} ${stageX[1]} ${ys[1].toFixed(2)} S ${rightControl} ${ys[2].toFixed(2)} ${stageX[2]} ${ys[2].toFixed(2)}`;
    const color = TRAY_CHART_PALETTE[indices[1] % TRAY_CHART_PALETTE.length];
    return (
      <path
        d={d}
        fill="none"
        key={indices.join("-")}
        opacity={visible ? 0.56 : 0.08}
        stroke={color}
        strokeWidth={strokeWidth}
      >
        <title>
          {`${indices.map((nodeIdx, col) => axes[col].nodes[nodeIdx].name || t("Other")).join(" → ")} · ${formatMetricAmount(value, metric)}`}
        </title>
      </path>
    );
  });

  const stageLabels = [t("Client"), t("Provider"), t("Model")];

  return (
    <div className="tray-panel min-w-0 px-3 py-2.5">
      <div className="mb-1.5 flex min-w-0 items-center justify-between gap-2">
        <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Route Flow")}</h3>
        <TrayMiniSwitch value={metric}>
          {FLOW_METRICS.map((item) => (
            <Button unstyled
              aria-pressed={metric === item.key}
              className="tray-mini-switch-btn tray-focusable"
              key={item.key}
              type="button"
              onClick={() => {
                setMetric(item.key);
                setSelected(null);
              }}
            >
              {t(item.key === "costUsd" && unpriced ? "Known cost" : item.label)}
            </Button>
          ))}
        </TrayMiniSwitch>
      </div>

      <div className="tray-num tray-text-secondary mb-1.5 flex min-w-0 items-center justify-between gap-2 text-[10px]">
        <span className="truncate">
          <strong className="tray-text font-semibold">
            {activeNode ? (activeNode.name || t("Other")) : t("All routes")}
          </strong>
          {" · "}
          {formatMetricAmount(activeNode ? activeNode[metric] : total, metric)}
          {activeNode ? ` (${formatPercent(activeNode[metric] / total)})` : ""}
        </span>
        {activeNode ? (
          <Button unstyled
            className="tray-flow-chip tray-focusable shrink-0 px-1.5 py-0.5 text-[9.5px]"
            type="button"
            onClick={() => setSelected(null)}
          >
            {t("Reset")}
          </Button>
        ) : null}
      </div>

      <div className="tray-text-muted mb-1 grid grid-cols-3 text-[9.5px] font-medium">
        <span>{stageLabels[0]}</span>
        <span className="text-center">{stageLabels[1]}</span>
        <span className="text-right">{stageLabels[2]}</span>
      </div>

      <svg aria-label={t("Route Flow")} className="tray-routes block h-[96px] w-full overflow-visible" role="img" ref={plotRef} viewBox={`0 0 ${width} ${svgHeight}`}>
        {ribbons}
        {axes.map(({ nodes }, col) => nodes.map((node, i) => {
          const box = layout[col][i];
          const chosen = selected?.column === col && activeIndex === i;
          const color = col === 1
            ? TRAY_CHART_PALETTE[i % TRAY_CHART_PALETTE.length]
            : "var(--tray-text-secondary)";
          return (
            <rect
              className="cursor-pointer"
              fill={color}
              height={Math.max(3, box.size)}
              key={`${col}-${node.name || i}`}
              opacity={box.value > 0 ? (chosen ? 1 : 0.88) : 0.25}
              rx="2"
              width="5"
              x={stageX[col] - 2.5}
              y={Math.min(box.y, svgHeight - 3)}
              {...nodeEvents(col, node.name, chosen)}
            >
              <title>{`${node.name || t("Other")} · ${formatMetricAmount(box.value, metric)}`}</title>
            </rect>
          );
        }))}
      </svg>

      {/* Interactive 3-column node legend beneath ribbons so names never collide at 368px width. */}
      <div className="tray-route-legend mt-2 grid grid-cols-3 gap-1.5">
        {axes.map(({ dimension, nodes }, col) => (
          <div className="min-w-0 space-y-1" key={dimension}>
            {nodes.slice(0, 3).map((node, i) => {
              const box = layout[col][i];
              const chosen = selected?.column === col && activeIndex === i;
              const label = node.name || t("Other");
              return (
                <Button unstyled
                  aria-pressed={chosen}
                  className="tray-flow-chip tray-focusable flex w-full min-w-0 justify-between text-left text-[9.5px]"
                  key={`${dimension}-${label}-${i}`}
                  style={{ opacity: box.value > 0 ? 1 : 0.45 }}
                  title={`${label} · ${formatMetricAmount(box.value, metric)}`}
                  type="button"
                  {...nodeEvents(col, node.name, chosen)}
                >
                  <span className="truncate">{label}</span>
                  <span className="tray-num tray-text-muted shrink-0">{formatMetricAmount(box.value, metric)}</span>
                </Button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
