import { Button } from "@/components/ui/button";
import { usePlotWidth } from "./use-plot-width";
import { TrayMiniSwitch } from "./mini-switch";
import { animate, useReducedMotion } from "motion/react";
import { uiTransition } from "@/motion/tokens";
import { useEffect, useRef, useState } from "react";
import {
  buildSmoothCurve, formatCompactNumber, formatPercent, formatUsdCost, rangeLabel, ranges, ReactNode,
  TRAY_CHART_PALETTE, TrayComponentVariants, UsageComparisonRow, UsageStatsRange, UsageStatsSnapshot, UsageTotals, useTrayText
} from "../shared";
import { Tooltip } from "@/components/ui/tooltip";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { buildTokenActivity, type TokenActivityCell } from "../../../lib/usage-activity";

type FlowMetric = "costUsd" | "requestCount" | "totalTokens";

const FLOW_METRICS: Array<{ color: string; key: FlowMetric; label: string }> = [
  { color: "var(--tray-blue)", key: "totalTokens", label: "Tokens" },
  { color: "var(--tray-teal)", key: "requestCount", label: "Requests" },
  { color: "var(--tray-amber)", key: "costUsd", label: "Cost" }
];

export function RangeSwitch({ range, onChange }: { range: UsageStatsRange; onChange: (range: UsageStatsRange) => void }) {
  const t = useTrayText();
  const groupRef = useRef<HTMLDivElement>(null);
  const { animate, indicatorStyle, ready } = useSlidingIndicator(groupRef, '[data-active="true"]', range);

  return (
    <div className="tray-segmented flex" data-sliding-ready={ready ? "true" : undefined} ref={groupRef}>
      {ready && indicatorStyle ? (
        <span
          aria-hidden="true"
          className="ui-sliding-pill tray-segmented-pill"
          data-animate={animate ? "true" : undefined}
          style={indicatorStyle}
        />
      ) : null}
      {ranges.map((item) => (
        <Button unstyled
          className="tray-segmented-item tray-focusable h-6 cursor-pointer px-2.5 text-[11px] font-medium"
          data-active={range === item}
          key={item}
          type="button"
          onPointerDown={(event) => {
            if (event.button === 0) {
              onChange(item);
            }
          }}
          onClick={() => onChange(item)}
        >
          {rangeLabel(item, t)}
        </Button>
      ))}
    </div>
  );
}

export function ChartShell({
  children,
  meta,
  title
}: {
  children: ReactNode;
  meta?: string;
  title: string;
}) {
  return (
    <div className="tray-panel min-w-0 overflow-hidden px-3 py-2.5">
      <div className="mb-1.5 flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{title}</h3>
        {meta ? <span className="tray-text-muted max-w-[140px] shrink-0 truncate text-[10.5px]">{meta}</span> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function StatsGrid({
  items,
  variant
}: {
  items: Array<{ label: string; ratio?: number; value: string }>;
  variant: TrayComponentVariants["stats"];
}) {
  if (variant === "compact") {
    return (
      <div className="tray-panel divide-y divide-[var(--tray-hairline)] px-3 py-1">
        {items.map((item) => (
          <div className="flex min-w-0 items-center justify-between gap-2 py-1.5 text-[11px]" key={item.label}>
            <span className="tray-text-secondary truncate">{item.label}</span>
            <span className="tray-stat-value tray-num tray-text shrink-0 font-semibold" key={item.value}>{item.value}</span>
          </div>
        ))}
      </div>
    );
  }

  if (variant === "pills") {
    return (
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <div
            className="tray-stat-cell inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px]"
            key={item.label}
          >
            <span className="tray-text-secondary">{item.label}</span>
            <span className="tray-stat-value tray-num tray-text font-semibold" key={item.value}>{item.value}</span>
          </div>
        ))}
      </div>
    );
  }

  // Single sheer glass 2x2 bento panel with crisp hairline dividers (no double-alpha seams).
  return (
    <div className="tray-panel grid grid-cols-2 overflow-hidden">
      {items.map((item, index) => (
        <StatChip
          className={[
            index % 2 === 1 ? "border-l border-[var(--tray-hairline)]" : "",
            index >= 2 ? "border-t border-[var(--tray-hairline)]" : ""
          ].filter(Boolean).join(" ")}
          key={item.label}
          label={item.label}
          ratio={item.ratio}
          value={item.value}
        />
      ))}
    </div>
  );
}

function StatChip({
  className = "",
  label,
  ratio,
  value
}: {
  className?: string;
  label: string;
  ratio?: number;
  value: string;
}) {
  const clampedRatio = ratio !== undefined && Number.isFinite(ratio)
    ? Math.max(0, Math.min(1, ratio))
    : undefined;

  return (
    <div className={`flex min-w-0 flex-col justify-between px-3 py-2.5 ${className}`}>
      <div className="tray-text-secondary truncate text-[10.5px] font-normal leading-tight">{label}</div>
      <div className="mt-1 flex min-w-0 items-baseline justify-between gap-2">
        <div
          key={value}
          className="tray-stat-value tray-num tray-text truncate text-[17px] font-semibold leading-tight tracking-[-0.025em]"
          title={value}
        >
          {value}
        </div>
      </div>
      {clampedRatio !== undefined ? (
        <div className="tray-progress-track mt-1.5 h-[3px]">
          {clampedRatio > 0 ? (
            <div
              className="tray-progress-fill"
              style={{
                backgroundColor: clampedRatio >= 0.9 ? "var(--tray-teal)" : clampedRatio >= 0.7 ? "var(--tray-amber)" : "var(--tray-rose)",
                width: `${Math.max(4, Math.round(clampedRatio * 100))}%`
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function formatFlowMetricValue(value: number, metric: FlowMetric): string {
  return metric === "costUsd" ? formatUsdCost(value) : formatCompactNumber(value);
}

function CurveCursor({ index, sample, color, top, bottom }: {
  index: number;
  sample: ReturnType<typeof buildSmoothCurve>["sample"];
  color: string;
  top: number;
  bottom: number;
}) {
  const reduced = useReducedMotion();
  const position = useRef(index);
  const [progress, setProgress] = useState(index);
  useEffect(() => {
    if (reduced || position.current === index) {
      position.current = index;
      setProgress(index);
      return;
    }
    const motion = animate(position.current, index, {
      ...uiTransition("popover"),
      onUpdate(next) {
        position.current = next;
        setProgress(next);
      }
    });
    return () => motion.stop();
  }, [index, reduced]);

  const { x, y } = sample(reduced ? index : progress);
  return <g pointerEvents="none" transform={`translate(${x} 0)`} className="tray-curve-cursor">
    <rect x="-8" y={top} width="16" height={bottom - top} fill={color} opacity=".08" rx="3" />
    <line y1={top} y2={bottom} stroke={color} strokeDasharray="2 3" opacity=".55" />
    <g transform={`translate(0 ${y})`}>
      <circle key={index} className="tray-point-wave" r="6" fill={color} opacity=".16" />
      <circle r="3" fill={color} stroke="var(--background)" strokeWidth="1.5" />
    </g>
  </g>;
}

export function AnimatedUsageChart({
  chartId,
  series,
  variant
}: {
  chartId: string;
  series: UsageStatsSnapshot["series"];
  variant: TrayComponentVariants["tokenFlow"];
}) {
  const t = useTrayText();
  const stageRef = useRef<HTMLDivElement>(null);
  const stageWidth = usePlotWidth(stageRef);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [metric, setMetric] = useState<FlowMetric>("totalTokens");

  useEffect(() => {
    const clearHover = () => setActiveIndex(null);
    window.addEventListener("blur", clearHover);
    document.addEventListener("mouseleave", clearHover);
    document.addEventListener("visibilitychange", clearHover);
    return () => {
      window.removeEventListener("blur", clearHover);
      document.removeEventListener("mouseleave", clearHover);
      document.removeEventListener("visibilitychange", clearHover);
    };
  }, []);

  const metricDef = FLOW_METRICS.find((item) => item.key === metric) ?? FLOW_METRICS[0];
  const activeMetricDef = { ...metricDef, color: `var(--mw-series, ${metricDef.color})` };
  const readPrimary = (point: UsageStatsSnapshot["series"][number]) =>
    Math.max(0, metric === "requestCount" ? point.clientRequestCount ?? point.requestCount : point[metric]);
  const showCacheSeries = metric === "totalTokens" && variant !== "sparkline";
  const hasErrors = series.some((point) => point.errorCount > 0);
  const showErrorStrip = variant === "bar" && hasErrors;

  const svgWidth = stageWidth || 316;
  const svgHeight = showErrorStrip ? 78 : 68;
  const padX = variant === "bar" ? 2 : 8;
  const top = 10;
  const bottom = showErrorStrip ? 58 : svgHeight - 4;
  const errorTop = 64;
  const errorHeight = 10;

  const rawMax = Math.max(
    ...series.map((point) => Math.max(readPrimary(point), showCacheSeries ? point.cacheTokens : 0)),
    0
  );
  const maxValue = Math.max(rawMax, 1);
  const maxErrors = Math.max(...series.map((point) => point.errorCount), 1);

  const buildGeometry = (readValue: (point: UsageStatsSnapshot["series"][number]) => number) => {
    const usableWidth = Math.max(1, svgWidth - padX * 2);
    const step = series.length <= 1 ? usableWidth : usableWidth / series.length;
    const barWidth = Math.max(3, Math.min(12, step * 0.64));
    const points = series.map((point, index) => {
      const x = series.length <= 1
        ? svgWidth / 2
        : padX + (index / (series.length - 1)) * usableWidth;
      const y = bottom - (Math.max(0, readValue(point)) / maxValue) * (bottom - top);
      return { x, y };
    });
    const { path: linePath, sample } = buildSmoothCurve(points, { bottom, left: padX, right: svgWidth - padX, top });
    const areaPath = linePath
      ? `${linePath} L ${(svgWidth - padX).toFixed(2)} ${bottom.toFixed(2)} L ${padX.toFixed(2)} ${bottom.toFixed(2)} Z`
      : "";
    const bars = series.map((point, index) => {
      const value = Math.max(0, readValue(point));
      const height = Math.max(value > 0 ? 3 : 1, (value / maxValue) * (bottom - top));
      const x = padX + index * step + (step - barWidth) / 2;
      return { height, width: barWidth, x, y: bottom - height };
    });
    return { areaPath, bars, linePath, sample };
  };

  const primaryGeometry = buildGeometry(readPrimary);
  const cacheGeometry = buildGeometry((point) => point.cacheTokens);
  const totalPrimary = series.reduce((sum, point) => sum + readPrimary(point), 0);
  const totalErrors = series.reduce((sum, point) => sum + point.errorCount, 0);
  const hoveredPoint = activeIndex !== null ? series[activeIndex] : undefined;
  const costPoints = metric === "costUsd" ? (hoveredPoint ? [hoveredPoint] : series).filter(point => point.requestCount) : [];
  const unknownCost = costPoints.length > 0 && costPoints.every(point => point.costStatus === "unknown");
  const partialCost = !unknownCost && costPoints.some(point => point.unpricedAttemptCount);
  const hoveredBar = activeIndex !== null ? primaryGeometry.bars[activeIndex] : undefined;
  const firstLabel = series[0]?.label ?? "";
  const lastLabel = series[series.length - 1]?.label ?? "";

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (series.length === 0 || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(0.9999, (event.clientX - rect.left) / rect.width));
    const fraction = Math.min(1, Math.max(0, (ratio * svgWidth - padX) / (svgWidth - padX * 2)));
    const nextIndex = variant === "bar"
      ? Math.min(series.length - 1, Math.floor(fraction * series.length))
      : Math.round(fraction * (series.length - 1));
    setActiveIndex(nextIndex);
  };

  const primaryAreaOpacity = variant === "area" ? "0.24" : "0.12";

  return (
    <div className="tray-usage-content min-w-0">
      {/* Overview-inspired summary detail + compact metric toggle (Tokens / Requests / Cost). */}
      <div className="tray-usage-summary mb-2 min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1.5 truncate">
          <span className="tray-num tray-text text-[15px] font-semibold leading-none tracking-[-0.025em]">
            {unknownCost ? t("Unknown") : formatFlowMetricValue(hoveredPoint ? readPrimary(hoveredPoint) : totalPrimary, metric)}
          </span>
          <span className="tray-text-muted truncate text-[10px]">
            {partialCost ? t("Known cost") : hoveredPoint?.label ?? t(activeMetricDef.label)}
          </span>
          {hoveredPoint && hoveredPoint.errorCount > 0 ? (
            <span className="tray-num text-[10px] font-medium" style={{ color: "var(--tray-rose)" }}>
              · {t("Errors")} {hoveredPoint.errorCount}
            </span>
          ) : !hoveredPoint && totalErrors > 0 ? (
            <span className="tray-num text-[10px] font-medium" style={{ color: "var(--tray-rose)" }}>
              · {t("Errors")} {totalErrors}
            </span>
          ) : null}
        </div>

        {variant !== "sparkline" ? (
          <TrayMiniSwitch value={metric}>
            {FLOW_METRICS.map((item) => (
              <Button unstyled
                aria-pressed={metric === item.key}
                className="tray-mini-switch-btn tray-focusable"
                key={item.key}
                type="button"
                onClick={() => setMetric(item.key)}
              >
                {t(item.label)}
              </Button>
            ))}
          </TrayMiniSwitch>
        ) : null}
      </div>

      <div
        className="relative min-w-0"
        ref={stageRef}
        onPointerLeave={() => setActiveIndex(null)}
        onPointerDown={handlePointerMove}
        onPointerCancel={() => setActiveIndex(null)}
        onPointerMove={handlePointerMove}
        style={{ touchAction: "pan-y" }}
      >
        {rawMax > 0 ? (
          <span
            aria-hidden="true"
            className="tray-num tray-text-muted pointer-events-none absolute right-0 top-0 text-[9.5px] leading-none"
          >
            {formatFlowMetricValue(rawMax, metric)}
          </span>
        ) : null}

        <svg
          aria-label={t("Usage chart")}
          className="tray-usage-plot block w-full overflow-visible"
          role="img"
          style={{ height: `${svgHeight}px` }}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        >
          <defs>
            <linearGradient id={`${chartId}-primary-fill`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={activeMetricDef.color} stopOpacity={primaryAreaOpacity} />
              <stop offset="1" stopColor={activeMetricDef.color} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${chartId}-secondary-fill`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--tray-violet)" stopOpacity="0.16" />
              <stop offset="1" stopColor="var(--tray-violet)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {[0.5, 1].map((fraction) => {
            const y = top + (bottom - top) * fraction;
            return (
              <line
                key={fraction}
                stroke="var(--tray-hairline)"
                strokeDasharray={fraction < 1 ? "2 4" : undefined}
                strokeWidth="1"
                x1={padX}
                x2={svgWidth - padX}
                y1={y}
                y2={y}
              />
            );
          })}

          {variant === "bar" ? (
            <>
              {primaryGeometry.bars.map((bar, idx) => (
                <rect
                  fill={activeMetricDef.color}
                  fillOpacity={activeIndex === null || activeIndex === idx ? 0.90 : 0.36}
                  height={bar.height}
                  key={`primary-${idx}`}
                  rx="2"
                  width={bar.width}
                  x={bar.x}
                  y={bar.y}
                />
              ))}
              {showCacheSeries ? cacheGeometry.bars.map((bar, idx) => (
                <rect
                  fill="var(--tray-violet)"
                  fillOpacity={activeIndex === null || activeIndex === idx ? 0.78 : 0.28}
                  height={bar.height}
                  key={`cache-${idx}`}
                  rx="1.5"
                  width={Math.max(2, bar.width * 0.48)}
                  x={bar.x + (bar.width - Math.max(2, bar.width * 0.48)) / 2}
                  y={bar.y}
                />
              )) : null}
              {/* Overview .oa-histogram inspired failure strip beneath bars when errors occur. */}
              {showErrorStrip ? primaryGeometry.bars.map((bar, idx) => {
                const errCount = series[idx]?.errorCount ?? 0;
                const h = errCount > 0 ? Math.max(2.5, (errCount / maxErrors) * errorHeight) : 0;
                return (
                  <g key={`err-${idx}`}>
                    <rect
                      fill="var(--tray-track)"
                      fillOpacity="0.45"
                      height={errorHeight}
                      rx="1.5"
                      width={bar.width}
                      x={bar.x}
                      y={errorTop}
                    />
                    {h > 0 ? (
                      <rect
                        fill="var(--tray-rose)"
                        fillOpacity={activeIndex === null || activeIndex === idx ? 0.92 : 0.45}
                        height={h}
                        rx="1.5"
                        width={bar.width}
                        x={bar.x}
                        y={errorTop}
                      />
                    ) : null}
                  </g>
                );
              }) : null}
            </>
          ) : null}

          {variant !== "bar" ? (
            <>
              <path d={primaryGeometry.areaPath} fill={`url(#${chartId}-primary-fill)`} />
              {variant === "area" && showCacheSeries ? (
                <path d={cacheGeometry.areaPath} fill={`url(#${chartId}-secondary-fill)`} />
              ) : null}
              <path
                className="tray-line-draw" pathLength={1}
                d={primaryGeometry.linePath}
                fill="none"
                stroke={activeMetricDef.color}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={variant === "sparkline" ? "1.6" : "1.85"}
              />
              {showCacheSeries ? (
                <path
                  className="tray-line-draw" pathLength={1}
                  d={cacheGeometry.linePath}
                  fill="none"
                  stroke="var(--tray-violet)"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeOpacity="0.65"
                  strokeWidth="1.25"
                />
              ) : null}
            </>
          ) : null}

          {hoveredPoint && activeIndex !== null && variant !== "bar" ? (
            <CurveCursor index={activeIndex} sample={primaryGeometry.sample} top={top} bottom={bottom} color={activeMetricDef.color} />
          ) : null}

          {hoveredBar && variant === "bar" ? (
            <line
              stroke="var(--tray-hairline)"
              strokeWidth="1"
              x1={hoveredBar.x + hoveredBar.width / 2}
              x2={hoveredBar.x + hoveredBar.width / 2}
              y1={top}
              y2={showErrorStrip ? errorTop + errorHeight : bottom}
            />
          ) : null}
        </svg>
      </div>

      <div className="tray-text-muted mt-1.5 flex min-w-0 items-center justify-between gap-2 text-[10px]">
        {hoveredPoint ? (
          <span className="tray-num tray-text-secondary truncate">
            {hoveredPoint.label} · {formatCompactNumber(hoveredPoint.clientRequestCount ?? hoveredPoint.requestCount)} {t("requests")}
            {showCacheSeries && hoveredPoint.cacheTokens > 0
              ? ` · ${t("Cache")} ${formatCompactNumber(hoveredPoint.cacheTokens)}`
              : ""}
          </span>
        ) : (
          <span className="tray-num truncate">
            {firstLabel && lastLabel && firstLabel !== lastLabel ? `${firstLabel} – ${lastLabel}` : firstLabel}
          </span>
        )}
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-xs" style={{ backgroundColor: activeMetricDef.color }} />
            <span>{t(activeMetricDef.label)}</span>
          </span>
          {showCacheSeries ? (
            <span className="inline-flex items-center gap-1">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-xs opacity-80" style={{ backgroundColor: "var(--tray-violet)" }} />
              <span>{t("Cache")}</span>
            </span>
          ) : null}
          {showErrorStrip ? (
            <span className="inline-flex items-center gap-1">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-xs" style={{ backgroundColor: "var(--tray-rose)" }} />
              <span>{t("Errors")}</span>
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function TokenActivityPanel({
  generatedAt,
  range,
  series
}: {
  generatedAt?: string;
  range?: UsageStatsRange;
  series: UsageStatsSnapshot["series"];
}) {
  const t = useTrayText();
  const activity = buildTokenActivity(series, { maxWeeks: 30, minWeeks: 30, now: generatedAt, range });

  return (
    <div className="tray-panel min-w-0 px-3 py-2.5">
      <div className="mb-2 flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Activity")}</h3>
        <span className="tray-text-muted shrink-0 text-[10.5px]">{t("Tokens")}</span>
      </div>

      <div className="tray-divider-top mb-2.5 grid grid-cols-4 divide-x divide-[var(--tray-hairline)] border-b border-[var(--tray-hairline)] py-1.5">
        <TokenActivityStat label={t("Longest streak")} value={formatCompactNumber(activity.longestStreak)} unit={t(activity.longestStreak === 1 ? "day" : "days")} />
        <TokenActivityStat label={t("Avg / day")} value={formatCompactNumber(Math.round(activity.avgPerDay))} />
        <TokenActivityStat label={t("Avg / week")} value={formatCompactNumber(Math.round(activity.avgPerWeek))} />
        <TokenActivityStat label={t("Total")} value={formatCompactNumber(activity.totalTokens)} />
      </div>

      <TokenActivityGrid activity={activity} />

      <div className="tray-text-muted mt-2 flex min-w-0 items-center justify-end gap-1 text-[10px]">
        <span>{t("Less")}</span>
        {[0, 1, 2, 3, 4].map((intensity) => (
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-xs"
            key={intensity}
            style={{ backgroundColor: trayActivityColor(intensity as TokenActivityCell["intensity"], true) }}
          />
        ))}
        <span>{t("More")}</span>
      </div>
    </div>
  );
}

function TokenActivityStat({
  label,
  unit,
  value
}: {
  label: string;
  unit?: string;
  value: string;
}) {
  return (
    <div className="min-w-0 px-1.5 first:pl-0 last:pr-0">
      <div className="tray-text-muted truncate text-[9.5px]">{label}</div>
      <div className="mt-0.5 flex min-w-0 items-baseline gap-0.5">
        <span className="tray-num tray-text truncate text-[12px] font-semibold">{value}</span>
        {unit ? <span className="tray-text-muted shrink-0 text-[9.5px]">{unit}</span> : null}
      </div>
    </div>
  );
}

function TokenActivityGrid({
  activity
}: {
  activity: ReturnType<typeof buildTokenActivity>;
}) {
  const t = useTrayText();
  const dayLabels = [t("M"), "", t("W"), "", t("F"), "", ""];
  const cellGap = 2;
  const gridTemplateColumns = `12px repeat(${activity.weekCount}, minmax(0, 1fr))`;

  return (
    <div className="min-w-0 overflow-visible">
      <div
        className="tray-text-muted mb-1 grid text-[9.5px] leading-none"
        style={{
          columnGap: `${cellGap}px`,
          gridTemplateColumns
        }}
      >
        <span aria-hidden="true" />
        {activity.months.map((month) => (
          <span
            className="truncate"
            key={`${month.label}-${month.weekIndex}`}
            style={{ gridColumn: `${month.weekIndex + 2} / span ${Math.min(4, activity.weekCount - month.weekIndex)}` }}
          >
            {month.label}
          </span>
        ))}
      </div>
      <div
        aria-label={`${t("Activity")} ${t("Tokens")}`}
        className="grid"
        role="img"
        style={{
          gap: `${cellGap}px`,
          gridTemplateColumns,
          gridTemplateRows: "repeat(7, auto)"
        }}
      >
        {dayLabels.map((label, index) => (
          <span
            className="tray-text-muted self-center text-[9.5px] leading-[0]"
            key={`${label}-${index}`}
            style={{ gridColumn: 1, gridRow: index + 1 }}
          >
            {label}
          </span>
        ))}
        {activity.cells.map((cell) => (
          <Tooltip
            aria-label={`${cell.dateLabel}: ${formatActivityTokenCount(cell.totalTokens)} ${t("tokens")}`}
            align={cell.weekIndex <= 1 ? "start" : cell.weekIndex >= activity.weekCount - 2 ? "end" : "center"}
            className="tray-activity-cell rounded-xs"
            content={(
              <>
                <span className="block font-semibold">{cell.dateLabel}</span>
                <span className="tray-activity-tooltip-detail tray-num mt-0.5 block">
                  {formatActivityTokenCount(cell.totalTokens)} {t("tokens")}
                </span>
              </>
            )}
            contentClassName="tray-activity-tooltip min-w-[96px] border px-2 py-1 text-left text-[10.5px] font-normal"
            gap={6}
            key={cell.dateKey}
            side={cell.dayIndex <= 1 ? "bottom" : "top"}
            style={{
              backgroundColor: trayActivityColor(cell.intensity, cell.inObservedRange),
              gridColumn: cell.weekIndex + 2,
              gridRow: cell.dayIndex + 1,
              width: "100%",
              aspectRatio: "1",
              maxHeight: "16px"
            }}
          />
        ))}
      </div>
    </div>
  );
}

let activityTokenFormatter: Intl.NumberFormat | undefined;

function formatActivityTokenCount(value: number): string {
  activityTokenFormatter ??= new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
  return activityTokenFormatter.format(Math.round(Math.max(0, value)));
}

function trayActivityColor(intensity: TokenActivityCell["intensity"], inRange: boolean): string {
  if (!inRange) return "color-mix(in srgb, var(--tray-track) 55%, transparent)";
  if (intensity === 0) return "var(--tray-track)";
  if (intensity === 1) return "color-mix(in srgb, var(--tray-teal) 34%, transparent)";
  if (intensity === 2) return "color-mix(in srgb, var(--tray-teal) 56%, transparent)";
  if (intensity === 3) return "color-mix(in srgb, var(--tray-teal) 78%, transparent)";
  return "var(--tray-teal)";
}

export function TokenMixPanel({
  totals,
  variant
}: {
  totals: UsageTotals;
  variant: TrayComponentVariants["tokenMix"];
}) {
  const t = useTrayText();
  const rows: ShareChartRow[] = [
    { color: "var(--tray-blue)", label: t("Input"), value: totals.inputTokens },
    { color: "var(--tray-amber)", label: t("Output"), value: totals.outputTokens },
    { color: "var(--tray-violet)", label: t("Cache"), value: totals.cacheTokens }
  ];
  const total = rows.reduce((sum, row) => sum + Math.max(0, row.value), 0);

  return (
    <div className="tray-panel min-w-0 px-3 py-2.5">
      <div className="mb-2 flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Token Mix")}</h3>
        <span className="tray-num tray-text-muted shrink-0 text-[10.5px]">{formatCompactNumber(totals.totalTokens)}</span>
      </div>

      {variant === "donut" || variant === "pie" ? (
        <ShareBreakdown rows={rows} total={total} variant={variant} />
      ) : null}

      {variant === "stacked" ? (
        <div className="space-y-2">
          <StackedShareBar rows={rows} />
          <ShareLegend rows={rows} total={total} />
        </div>
      ) : null}

      {/* Overview .oa-rank segmented tick progress bars */}
      {variant === "bars" ? (
        <div className="tray-share-bars">
          {rows.map((row) => {
            const share = total > 0 ? row.value / total : 0;
            const widthPercent = row.value > 0 ? Math.max(4, share * 100) : 0;
            return (
              <div className="tray-share-row grid min-w-0 items-center text-[10.5px]" key={row.label}>
                <span className="flex min-w-0 items-center gap-1.5">
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-xs" style={{ backgroundColor: row.color }} />
                  <span className="tray-text-secondary truncate">{row.label}</span>
                </span>
                <div className="tray-tick-track">
                  <div className="tray-tick-fill" style={{ backgroundColor: row.color, width: `${widthPercent}%` }} />
                </div>
                <span className="tray-num tray-text shrink-0 text-right font-medium">{formatCompactNumber(row.value)}</span>
                <span className="tray-num tray-text-muted shrink-0 text-right">{total > 0 ? `${Math.round(share * 100)}%` : "—"}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function RingMetrics({
  totals,
  variant
}: {
  totals: UsageTotals;
  variant: TrayComponentVariants["rings"];
}) {
  const t = useTrayText();
  const successRequests = totals.successCount ?? Math.round((totals.clientRequestCount ?? totals.requestCount) * Math.max(0, Math.min(1, totals.successRate)));

  return (
    <div className="tray-panel min-w-0 overflow-hidden">
      <div className="px-3 pb-1.5 pt-2.5">
        <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Circular metrics")}</h3>
      </div>
      <div className="tray-ring-grid tray-divider-top grid grid-cols-2 divide-x divide-[var(--tray-hairline)]">
        <RingMetric
          centerUnit={t("requests")}
          centerValue={formatCompactNumber(successRequests)}
          color={totals.successRate >= 0.9 ? "var(--tray-teal)" : totals.successRate >= 0.7 ? "var(--tray-amber)" : "var(--tray-rose)"}
          label={t("Success")}
          value={totals.successRate}
          variant={variant}
        />
        <RingMetric
          centerUnit={t("tokens")}
          centerValue={formatCompactNumber(totals.cacheTokens)}
          color="var(--tray-violet)"
          label={t("Cache")}
          value={totals.cacheRatio}
          variant={variant}
        />
      </div>
    </div>
  );
}

function RingMetric({
  centerUnit,
  centerValue,
  color,
  label,
  value,
  variant
}: {
  centerUnit: string;
  centerValue: string;
  color: string;
  label: string;
  value: number;
  variant: TrayComponentVariants["rings"];
}) {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <div className="tray-ring-item flex min-w-0 items-center py-2.5">
      <div className="tray-ring-dial shrink-0">
        <RadialMetric
          centerValue={formatPercent(clamped)}
          color={color}
          label={`${label} ${formatPercent(clamped)}, ${centerValue} ${centerUnit}`}
          value={clamped}
          variant={variant === "rings" ? "ring" : variant === "arcs" ? "arc" : "gauge"}
        />
      </div>
      <div className="min-w-0">
        <div className="tray-text-secondary truncate text-[10.5px] leading-tight">{label}</div>
        <div className="tray-num tray-text mt-0.5 truncate text-[14.5px] font-semibold leading-tight tracking-[-0.02em]">
          {centerValue}
        </div>
        <div className="tray-text-muted mt-0.5 truncate text-[10px] leading-none">{centerUnit}</div>
      </div>
    </div>
  );
}

export function ModelShareChart({
  rows,
  variant
}: {
  rows: UsageComparisonRow[];
  variant: TrayComponentVariants["modelShare"];
}) {
  const t = useTrayText();

  if (rows.length === 0) {
    return (
      <div className="tray-panel-subtle px-3 py-6 text-center text-[11px] tray-text-muted">
        {t("No usage captured yet")}
      </div>
    );
  }

  const visibleRows = rows.slice(0, 4);
  const chartRows: ShareChartRow[] = visibleRows.map((row, index) => ({
    color: TRAY_CHART_PALETTE[index % TRAY_CHART_PALETTE.length],
    label: row.label,
    value: row.totalTokens
  }));
  const totalTokens = chartRows.reduce((sum, row) => sum + Math.max(0, row.value), 0);

  return (
    <div className="tray-panel min-w-0 px-3 py-2.5">
      <div className="mb-2 flex min-w-0 items-baseline justify-between gap-2">
        <h3 className="tray-text truncate text-[11.5px] font-semibold tracking-[-0.01em]">{t("Model Share")}</h3>
        <span className="tray-num tray-text-muted shrink-0 text-[10.5px]">{formatCompactNumber(totalTokens)}</span>
      </div>

      {variant === "donut" || variant === "pie" ? (
        <ShareBreakdown rows={chartRows} total={totalTokens} variant={variant} />
      ) : null}

      {variant === "list" ? (
        <div className="space-y-1.5">
          {visibleRows.map((row, index) => (
            <div className="tray-model-line flex min-w-0 items-center justify-between gap-2 text-[11px]" key={row.key}>
              <span className="flex min-w-0 items-center gap-1.5">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-xs" style={{ backgroundColor: chartRows[index].color }} />
                <span className="tray-text min-w-0 truncate">{index + 1}. {row.label}</span>
              </span>
              <span className="tray-num tray-text-secondary shrink-0 font-medium">{formatPercent(row.maxShare)}</span>
            </div>
          ))}
        </div>
      ) : null}

      {/* Overview .oa-rank segmented tick bars */}
      {variant === "bars" ? (
        <div className="tray-share-bars tray-model-bars">
          {visibleRows.map((row, index) => (
            <div className="tray-share-row grid min-w-0 items-center text-[10.5px]" key={row.key}>
              <span className="flex min-w-0 items-center gap-1.5">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-xs" style={{ backgroundColor: chartRows[index].color }} />
                <span className="tray-text min-w-0 truncate font-medium" title={row.label}>{row.label}</span>
              </span>
              <div className="tray-tick-track">
                <div
                  className="tray-tick-fill"
                  style={{
                    backgroundColor: chartRows[index].color,
                    width: `${Math.max(4, row.maxShare * 100)}%`
                  }}
                />
              </div>
              <span className="tray-num tray-text shrink-0 text-right font-medium">{formatCompactNumber(row.totalTokens)}</span>
              <span className="tray-num tray-text-muted shrink-0 text-right">{formatPercent(row.maxShare)}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type ShareChartRow = {
  color: string;
  label: string;
  value: number;
};

function ShareBreakdown({ rows, variant, total }: {
  rows: ShareChartRow[];
  variant: "donut" | "pie";
  total: number;
}) {
  const [hover, setHover] = useState<number>();
  const [focus, setFocus] = useState<number>();
  const selected = hover ?? focus;
  const active = selected !== undefined && rows[selected] && total > 0 ? selected : undefined;

  function locate(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const dx = (event.clientX - box.left) / box.width - .5;
    const dy = (event.clientY - box.top) / box.height - .5;
    const distance = Math.hypot(dx, dy);
    if (distance > .5 || (variant === "donut" && distance < .29)) return setHover(undefined);
    // Hit-test the original circle so gaps and animated edges cannot flicker.
    const angle = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
    let remaining = angle * total;
    const index = rows.findIndex(row => {
      remaining -= Math.max(0, row.value);
      return remaining < 0;
    });
    setHover(index < 0 ? undefined : index);
  }

  return <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-3" onPointerLeave={() => setHover(undefined)}>
    <div onPointerMove={locate} onPointerDown={locate} onPointerLeave={() => setHover(undefined)}>
      <ShareChart rows={rows} total={total} variant={variant} active={active} />
    </div>
    <ShareLegend rows={rows} total={total} active={active} onHover={setHover} onFocus={setFocus} />
  </div>;
}

function ShareChart({ rows, total, variant, active }: {
  rows: ShareChartRow[];
  total: number;
  variant: "donut" | "pie";
  active?: number;
}) {
  const t = useTrayText();
  if (variant === "donut") {
    const tickCount = 48;
    const stops: number[] = [];
    let end = 0;
    for (const row of rows) {
      end += Math.max(0, row.value);
      stops.push(end);
    }

    return (
      <div className="relative h-[72px] w-[72px] shrink-0">
        <svg aria-label={t("Share chart")} className="h-full w-full overflow-visible" role="img" viewBox="0 0 80 80">
          {Array.from({ length: tickCount }, (_, index) => {
            const owner = stops.findIndex(value => value > total * (index + .5) / tickCount);
            const color = rows[owner]?.color ?? "var(--tray-track)";
            const major = index % 4 === 0;
            return (
              <rect
                className="tray-share-slice"
                data-active={active === undefined ? undefined : active === owner}
                fill={color}
                height={major ? 9.5 : 7}
                key={index}
                rx="1"
                style={{ rotate: `${(360 / tickCount) * (index + .5)}deg` }}
                width="2"
                x="39"
                y="4"
              />
            );
          })}
        </svg>
        <div className="tray-share-center pointer-events-none absolute inset-0 flex items-center justify-center px-2.5 text-center">
          <span className="tray-num tray-text truncate text-[10.5px] font-semibold leading-none" key={active ?? "total"}>
            {active === undefined ? formatCompactNumber(total) : `${Math.round(rows[active].value / total * 100)}%`}
          </span>
        </div>
      </div>
    );
  }

  const edge = (turn: number) => {
    const angle = turn * 2 * Math.PI;
    return `${22 + 22 * Math.sin(angle)} ${22 - 22 * Math.cos(angle)}`;
  };
  let cursor = 0;
  return (
    <div className="relative h-[72px] w-[72px] shrink-0">
      <svg aria-label={t("Share chart")} className="h-full w-full overflow-visible" role="img" viewBox="0 0 44 44">
        <circle cx="22" cy="22" r="22" fill="var(--tray-track)" />
        {rows.map((row, index) => {
          if (total <= 0 || row.value <= 0) return null;
          const share = row.value / total;
          const start = cursor;
          cursor += share;
          // Two arcs also cover a single category spanning the entire circle.
          const arc = (turn: number) => `A22 22 0 0 1 ${edge(turn)}`;
          return <path
            className="tray-share-slice"
            data-active={active === undefined ? undefined : active === index}
            key={`${row.label}-${index}`}
            fill={row.color}
            d={`M22 22 L${edge(start)} ${arc(start + share / 2)} ${arc(cursor)} Z`}
          />;
        })}
      </svg>
    </div>
  );
}

function ShareLegend({ rows, total, active, onHover, onFocus }: {
  rows: ShareChartRow[];
  total?: number;
  active?: number;
  onHover?: (index?: number) => void;
  onFocus?: (index?: number) => void;
}) {
  return (
    <div className="min-w-0 space-y-1">
      {rows.map((row, index) => {
        const share = total && total > 0 ? Math.round((Math.max(0, row.value) / total) * 100) : undefined;
        return (
          <div className="tray-share-key flex min-w-0 items-center gap-1.5 text-[10.5px]" key={row.label}
            tabIndex={onFocus ? 0 : undefined} data-active={active === undefined ? undefined : active === index}
            onPointerEnter={() => onHover?.(index)} onPointerLeave={() => onHover?.()}
            onFocus={() => onFocus?.(index)} onBlur={() => onFocus?.()}>
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-xs" style={{ backgroundColor: row.color }} />
            <span className="tray-text-secondary min-w-0 flex-1 truncate" title={row.label}>{row.label}</span>
            <span className="tray-num tray-text shrink-0 font-medium">{formatCompactNumber(row.value)}</span>
            {share !== undefined ? (
              <span className="tray-num tray-text-muted w-7 shrink-0 text-right">{share}%</span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function StackedShareBar({ rows }: { rows: ShareChartRow[] }) {
  const total = rows.reduce((sum, row) => sum + Math.max(0, row.value), 0);
  const fallbackWidth = rows.length > 0 ? 100 / rows.length : 100;

  return (
    <div className="tray-tick-track flex h-2.5 gap-[1.5px]">
      {rows.map((row) => {
        const width = total > 0 ? Math.max(2, (Math.max(0, row.value) / total) * 100) : fallbackWidth;
        return (
          <div
            className="tray-stack-segment h-full"
            title={`${row.label} · ${formatCompactNumber(row.value)}`}
            key={row.label}
            style={{ backgroundColor: row.color, width: `${width}%` }}
          />
        );
      })}
    </div>
  );
}

// Overview .oa-meter inspired precision radial tick dial (360° ring, 250° arc, 200° gauge).
export function RadialMetric({
  centerUnit,
  centerValue,
  color,
  label,
  showCenter = true,
  value,
  variant
}: {
  centerUnit?: string;
  centerValue?: string;
  color: string;
  label: string;
  showCenter?: boolean;
  value: number;
  variant: "arc" | "gauge" | "ring";
}) {
  const clamped = Math.max(0, Math.min(1, value));
  const tickCount = variant === "ring" ? 40 : variant === "arc" ? 32 : 26;
  const sweepDegrees = variant === "ring" ? 360 : variant === "arc" ? 250 : 200;
  const startAngle = variant === "ring" ? 0 : -sweepDegrees / 2;
  const angleStep = variant === "ring" ? 360 / tickCount : sweepDegrees / Math.max(1, tickCount - 1);
  const activeTicks = Math.round(clamped * tickCount);
  const [pointer, setPointer] = useState<number>();
  function track(event: React.PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left - bounds.width / 2;
    const y = event.clientY - bounds.top - bounds.height / 2;
    const distance = Math.hypot(x, y) / Math.min(bounds.width, bounds.height);
    setPointer(distance > .27 && distance < .56 ? Math.atan2(x, -y) * 180 / Math.PI : undefined);
  }

  return (
    <div className="relative h-full w-full min-w-0">
      <svg aria-label={label} data-radial={variant} className="tray-radial h-full w-full overflow-visible" role="img" viewBox="0 0 64 64"
        onPointerMove={track} onPointerLeave={() => setPointer(undefined)} onPointerCancel={() => setPointer(undefined)}>
        {Array.from({ length: tickCount }, (_, index) => {
          const lit = index < activeTicks;
          const major = index % 4 === 0;
          const angle = startAngle + index * angleStep;
          const delta = pointer === undefined ? Infinity : ((angle - pointer + 540) % 360) - 180;
          const lift = Math.exp(-Math.pow(delta / (angleStep * 2), 2));
          return (
            <g transform={`rotate(${angle} 32 32)`} key={index}>
              <rect
                fill={lit ? `var(--mw-series, ${color})` : "var(--tray-track)"}
                fillOpacity={lit ? 1 : 0.75}
                height={major ? 7.5 : 5.5}
                style={{ animationDelay: `calc(var(--ui-duration-morph) * ${index / tickCount})`,
                  transform: `scale(${1 + .3 * lift}, ${1 + .48 * lift})` }}
                rx="1" width="1.8" x="31.1" y="3.5"
              />
            </g>
          );
        })}
      </svg>
      {showCenter ? (
        <div className="pointer-events-none absolute inset-0 flex min-w-0 flex-col items-center justify-center px-1.5 text-center leading-none">
          <div className="tray-num tray-text max-w-full truncate text-[10.5px] font-semibold tracking-[-0.02em]">
            {centerValue ?? label}
          </div>
          {centerUnit ? (
            <div className="tray-text-muted mt-0.5 max-w-full truncate text-[8.5px] font-medium">
              {centerUnit}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
