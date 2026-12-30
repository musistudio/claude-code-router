import { Button } from "@/components/ui/button";
import {
  AppConfig, applyTrayThemePreference, createSourceTabs, DEFAULT_TRAY_WIDGETS, defaultTrayWidgetVariant, emptySnapshots, formatCompactNumber, formatProviderName,
  formatPercent, formatUpdated, formatUsdCost, normalizeTrayWidgets, ProviderAccountSnapshot, rangeLabel,
  SnapshotMap, SourceTab, TrayComponentVariants, TrayWidgetConfig, UsageComparisonRow, UsageStatsRange, UsageTotals, useCallback, useEffect,
  useMemo, useState, useTrayErrorText, useTrayText, useTrayThemePreference
} from "./shared";
import {
  AccountSummaryPanel, AnimatedUsageChart, ChartShell, HealthPulsePanel, LiveTokenRatePanel, ModelPerformancePanel, ModelShareChart, RequestHeatmapPanel, RingMetrics,
  RouteFlowPanel, SourceGrid, StatsGrid, TokenActivityPanel, TokenMixPanel, TrayStatusStrip, type TrayLiveTokenRate
} from "./components/index";
import { memo, useRef } from "react";
import { preserveEqualPollingSnapshot, startVisiblePolling } from "../home/shared/polling";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { isGatewayProviderEnabled } from "@miwu/core/contracts/app";
import { useWindowAppearance } from "@/theme/session";
import { readTrayUsage, type TrayUsageRevision } from "./usage-polling";

type TrayHeaderRange = Exclude<UsageStatsRange, "today">;

const trayHeaderRanges: TrayHeaderRange[] = ["24h", "7d", "30d"];
const StatusStrip = memo(TrayStatusStrip);
const ProviderTabs = memo(SourceGrid);

export function TrayApp() {
  const t = useTrayText();
  const formatError = useTrayErrorText();
  useTrayThemePreference();
  useWindowAppearance(window.miwu, "tray");
  useEffect(() => {
    document.title = `miwu · ${t("Usage Overview")}`;
  }, [t]);
  const [monthlyModels, setMonthlyModels] = useState(emptySnapshots["30d"].models);
  const [configuredProviders, setConfiguredProviders] = useState<AppConfig["Providers"]>([]);
  const [usageError, setUsageError] = useState("");
  const [configError, setConfigError] = useState("");
  const [accountError, setAccountError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>();
  const [snapshots, setSnapshots] = useState<SnapshotMap>(emptySnapshots);
  const [updatedAt, setUpdatedAt] = useState<Partial<Record<TrayHeaderRange, string>>>({});
  const usageRevisions = useRef<Partial<Record<TrayHeaderRange, TrayUsageRevision>>>({});
  const monthRevision = useRef<TrayUsageRevision>();
  const [accountSnapshots, setAccountSnapshots] = useState<ProviderAccountSnapshot[]>([]);
  const [accountRefreshing, setAccountRefreshing] = useState(false);
  const [trayWidgets, setTrayWidgets] = useState<TrayWidgetConfig[]>(DEFAULT_TRAY_WIDGETS);
  const [selectedRange, setSelectedRange] = useState<TrayHeaderRange>("30d");
  const [scrollFade, setScrollFade] = useState<{ bottom: boolean; top: boolean }>({ bottom: false, top: false });
  const [liveRate, setLiveRate] = useState<TrayLiveTokenRate>({ activeRequests: 0, tokensPerSecond: 0 });
  const [liveRateSamples, setLiveRateSamples] = useState<number[]>(() => Array(24).fill(0));

  const shellRef = useRef<HTMLElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const hasProviderSwitcher = trayWidgets.some((widget) => widget.type === "source-tabs");
  const hasAccountWidget = trayWidgets.some((widget) => widget.type === "account");
  const hasLiveRateWidget = trayWidgets.some((widget) => widget.type === "live-rate");
  const error = usageError || configError || (hasAccountWidget && accountError);
  const accountRequest = useRef(0);

  // Configuration and account connectors can be slow. Neither should delay
  // the active chart when the user opens the tray or changes the range.
  useEffect(() => {
    const miwu = window.miwu;
    if (!miwu) return;
    let cancelled = false;
    const poll = startVisiblePolling(async () => {
      try {
        const config = await miwu.getConfig();
        if (cancelled) return;
        const providers = config.Providers.filter((provider) => isGatewayProviderEnabled(provider) && provider.name.trim());
        const widgets = normalizeTrayWidgets(config.trayWidgets, config.trayWindowModules, config.trayComponentVariants);
        setConfiguredProviders((current) => preserveEqualPollingSnapshot(current, providers));
        setTrayWidgets((current) => preserveEqualPollingSnapshot(current, widgets));
        if (!miwu.getAppearance) applyTrayThemePreference(config.theme);
        setConfigError("");
      } catch (reason) {
        if (!cancelled) setConfigError(formatError(reason));
      }
    }, 30000);
    return () => {
      cancelled = true;
      poll.stop();
    };
  }, [formatError]);

  useEffect(() => {
    const miwu = window.miwu;
    if (!miwu) return;
    let cancelled = false;
    const allProvidersMonth = !selectedProvider && selectedRange === "30d";
    const poll = startVisiblePolling(async (foreground) => {
      if (foreground) setLoading(true);
      try {
        const previous = usageRevisions.current[selectedRange];
        // A combined read may skip its payload only if both views already have it.
        const canReuse = !allProvidersMonth || previous?.revision === monthRevision.current?.revision;
        const result = await readTrayUsage(miwu, selectedRange, selectedProvider, canReuse ? previous : undefined);
        if (cancelled) return;
        usageRevisions.current[selectedRange] = result.cursor;
        const stats = result.snapshot;
        if (stats) setSnapshots((current) => ({ ...current, [selectedRange]: stats }));
        // Unchanged polls advance the header's clock without rebuilding every chart.
        setUpdatedAt((current) => ({ ...current, [selectedRange]: result.generatedAt }));

        // The switcher always ranks all providers across 30 days, independent
        // of which provider and range the charts currently display.
        if (allProvidersMonth) {
          monthRevision.current = result.cursor;
          if (stats) setMonthlyModels((current) => preserveEqualPollingSnapshot(current, stats.models));
        } else if (hasProviderSwitcher) {
          const month = await readTrayUsage(miwu, "30d", undefined, monthRevision.current);
          if (cancelled) return;
          monthRevision.current = month.cursor;
          const models = month.snapshot?.models;
          if (models) setMonthlyModels((current) => preserveEqualPollingSnapshot(current, models));
        }
        if (!cancelled) setUsageError("");
      } catch (reason) {
        if (!cancelled) setUsageError(formatError(reason));
      } finally {
        if (!cancelled && foreground) setLoading(false);
      }
    }, 5000);
    return () => {
      cancelled = true;
      poll.stop();
    };
  }, [formatError, hasProviderSwitcher, selectedProvider, selectedRange]);

  const loadAccounts = useCallback(async (forceRefresh: boolean) => {
    if (!window.miwu) return;
    const id = ++accountRequest.current;
    if (forceRefresh) setAccountRefreshing(true);
    try {
      const accounts = await window.miwu.getProviderAccountSnapshots(selectedProvider, forceRefresh ? { forceRefresh } : undefined);
      if (id === accountRequest.current) {
        setAccountSnapshots((current) => preserveEqualPollingSnapshot(current, accounts));
        setAccountError("");
      }
    } catch (reason) {
      if (id === accountRequest.current) setAccountError(formatError(reason));
    } finally {
      if (id === accountRequest.current) setAccountRefreshing(false);
    }
  }, [formatError, selectedProvider]);

  useEffect(() => {
    if (!hasAccountWidget) return;
    const poll = startVisiblePolling(() => loadAccounts(false), 30000);
    return () => {
      accountRequest.current += 1;
      poll.stop();
    };
  }, [hasAccountWidget, loadAccounts]);

  useEffect(() => {
    if (!hasLiveRateWidget || !window.miwu) return;
    let cancelled = false;
    const recordSample = (snapshot: TrayLiveTokenRate) => {
      if (cancelled) return;
      setLiveRate(snapshot);
      setLiveRateSamples((current) => [...current.slice(-23), Math.max(0, snapshot.tokensPerSecond)]);
    };
    const unsubscribe = window.miwu.onLiveTokenRateChanged?.(recordSample);
    const poll = startVisiblePolling(async () => {
      const snapshot = await window.miwu?.getLiveTokenRate?.();
      if (snapshot) {
        recordSample(snapshot);
      }
    }, 500);
    return () => {
      cancelled = true;
      unsubscribe?.();
      poll.stop();
    };
  }, [hasLiveRateWidget]);

  useEffect(() => {
    document.body.classList.add("tray-window");
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void window.miwu?.closeTray();
      }
    };
    // Prevent Chromium from auto-focusing the first button (showing a blue focus ring)
    // whenever Electron activates the popover via mouse click. Keyboard Tab still works.
    const suppressInitialButtonFocus = () => {
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement) {
        active.blur();
      }
      shellRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("focus", suppressInitialButtonFocus);
    return () => {
      document.body.classList.remove("tray-window");
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("focus", suppressInitialButtonFocus);
    };
  }, []);

  const syncScrollFade = useCallback(() => {
    const scroller = scrollAreaRef.current;
    if (!scroller) return;
    const top = scroller.scrollTop > 4;
    const bottom = scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4;
    setScrollFade((current) => (current.top === top && current.bottom === bottom ? current : { bottom, top }));
  }, []);

  // Keep the BrowserWindow tightly fitted to active tray widgets (up to maxHeight).
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const strip = stripRef.current;
    const scroller = scrollAreaRef.current;
    const content = contentRef.current;
    if (!strip || !scroller || !content) {
      return;
    }

    let frame = 0;
    let reportedHeight = 0;
    const measureAndReport = () => {
      frame = 0;
      const desiredHeight = Math.ceil(strip.getBoundingClientRect().height + content.getBoundingClientRect().height + 2);
      if (desiredHeight > 0 && desiredHeight !== reportedHeight) {
        reportedHeight = desiredHeight;
        void window.miwu?.resizeTray?.(desiredHeight);
      }
      syncScrollFade();
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(measureAndReport);
    };

    schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(strip);
    observer.observe(content);
    observer.observe(scroller);
    scroller.addEventListener("scroll", syncScrollFade, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer.disconnect();
      scroller.removeEventListener("scroll", syncScrollFade);
    };
  }, [syncScrollFade]);

  const tabs = useMemo(() => hasProviderSwitcher ? createSourceTabs(monthlyModels, configuredProviders) : [],
    [hasProviderSwitcher, monthlyModels, configuredProviders]);
  const activeStats = snapshots[selectedRange];
  const activeTotals = activeStats.totals;
  const topModel = activeStats.models[0];
  const hasAnyVisibleModule = trayWidgets.length > 0;

  useEffect(() => {
    if (!hasProviderSwitcher && selectedProvider) {
      setSelectedProvider(undefined);
    }
  }, [hasProviderSwitcher, selectedProvider]);

  useEffect(() => {
    if (!selectedProvider) {
      return;
    }
    const stillAvailable = tabs.some((tab) => tab.provider === selectedProvider);
    if (!stillAvailable) {
      setSelectedProvider(undefined);
    }
  }, [selectedProvider, tabs]);

  return (
    <main className="h-screen w-screen overflow-hidden bg-transparent">
      <aside className="tray-shell flex h-full min-h-0 flex-col overflow-hidden outline-none" ref={shellRef} tabIndex={-1}>
        <div ref={stripRef}>
          <StatusStrip loading={loading} range={selectedRange} totalTokens={activeTotals.totalTokens} />
        </div>

        <div
          className="tray-scroll-area min-h-0 flex-1 overflow-y-auto"
          data-scroll-fade-bottom={scrollFade.bottom ? "true" : undefined}
          data-scroll-fade-top={scrollFade.top ? "true" : undefined}
          ref={scrollAreaRef}
        >
          <div className="flex flex-col gap-2 px-2.5 pb-3 pt-2.5" ref={contentRef}>
            {error ? (
              <div className="tray-error-banner px-3 py-2 text-[11px] font-medium leading-4">
                {error}
              </div>
            ) : null}

            <section className="flex flex-col gap-2">
              {trayWidgets.map((widget, index) => (
                <div key={`${widget.id}-${index}`} className="contents" data-widget={widget.type} data-theme-instance={widget.id}>
                <TrayRuntimeWidget
                  accountSnapshots={accountSnapshots}
                  accountRefreshing={accountRefreshing}
                  activeStats={activeStats}
                  activeTotals={activeTotals}
                  configuredProviders={configuredProviders}
                  index={index}
                  liveRate={liveRate}
                  liveRateSamples={liveRateSamples}
                  selectedRange={selectedRange}
                  selectedProvider={selectedProvider}
                  tabs={tabs}
                  topModel={topModel}
                  updatedAt={updatedAt[selectedRange]}
                  widget={widget}
                  onChangeRange={setSelectedRange}
                  onRefreshAccount={() => loadAccounts(true)}
                  onSelectProvider={setSelectedProvider}
                />
                </div>
              ))}
            </section>

            {!hasAnyVisibleModule && !error ? (
              <div className="tray-panel-subtle flex min-h-[140px] items-center justify-center px-4 text-center text-[11.5px] font-medium tray-text-muted">
                {t("No tray modules enabled")}
              </div>
            ) : null}
          </div>
        </div>
      </aside>
    </main>
  );
}

type UsageWidgetProps = {
  activeStats: SnapshotMap["30d"];
  activeTotals: UsageTotals;
  index: number;
  selectedRange: TrayHeaderRange;
  topModel?: UsageComparisonRow;
  widget: TrayWidgetConfig;
};

export function TrayRuntimeWidget({
  accountSnapshots,
  accountRefreshing,
  activeStats,
  activeTotals,
  configuredProviders,
  index,
  liveRate,
  liveRateSamples,
  selectedRange,
  selectedProvider,
  tabs,
  topModel,
  updatedAt,
  widget,
  onChangeRange,
  onRefreshAccount,
  onSelectProvider
}: UsageWidgetProps & {
  accountSnapshots: ProviderAccountSnapshot[];
  accountRefreshing: boolean;
  configuredProviders: AppConfig["Providers"];
  liveRate: TrayLiveTokenRate;
  liveRateSamples: number[];
  selectedProvider?: string;
  tabs: SourceTab[];
  updatedAt?: string;
  onChangeRange: (range: TrayHeaderRange) => void;
  onRefreshAccount: () => void | Promise<void>;
  onSelectProvider: (provider?: string) => void;
}) {
  const t = useTrayText();
  const accountProviders = useMemo(() => widget.type === "account" ? trayWidgetAccountProviderValues(widget) : undefined, [widget]);

  if (widget.type === "source-tabs") {
    return <ProviderTabs selectedProvider={selectedProvider} tabs={tabs} onSelect={onSelectProvider} />;
  }

  // Frameless native macOS section header — sits directly on the frosted canvas, avoiding nested card clutter.
  if (widget.type === "header") {
    return (
      <div className="flex min-w-0 items-center justify-between gap-2 px-1 py-0.5">
        <div className="min-w-0">
          <h1 className="tray-text truncate text-[12.5px] font-semibold leading-tight tracking-[-0.01em]">
            {selectedProvider ? formatProviderName(selectedProvider) : t("Usage Overview")}
          </h1>
          <p className="tray-text-muted mt-0.5 truncate text-[10.5px] font-normal leading-none">
            {formatUpdated(updatedAt ?? activeStats.generatedAt, t)}
          </p>
        </div>
        <TrayHeaderRangeSwitch range={selectedRange} onChange={onChangeRange} />
      </div>
    );
  }

  if (widget.type === "live-rate") {
    return <LiveTokenRatePanel liveRate={liveRate} samples={liveRateSamples} />;
  }

  if (widget.type === "account") {
    return (
      <AccountSummaryPanel
        accountProviders={accountProviders}
        configuredProviders={configuredProviders}
        refreshing={accountRefreshing}
        snapshots={accountSnapshots}
        variant={(widget.variant ?? defaultTrayWidgetVariant("account")) as TrayComponentVariants["account"]}
        onRefresh={onRefreshAccount}
      />
    );
  }

  return (
    <UsageWidget activeStats={activeStats} activeTotals={activeTotals} index={index}
      selectedRange={selectedRange} topModel={topModel} widget={widget} />
  );
}

// Keep the live stream, wall-clock labels and account meters ticking independently
// of the charts. Chart-local hover, range, language and resize updates still render.
const UsageWidget = memo(function UsageWidget({
  activeStats, activeTotals, index, selectedRange, topModel, widget
}: UsageWidgetProps) {
  const t = useTrayText();
  if (widget.type === "health-pulse") {
    return <HealthPulsePanel series={activeStats.series} totals={activeTotals} />;
  }

  if (widget.type === "token-flow") {
    return (
      <ChartShell
        meta={topModel?.label ?? t("No model yet")}
        title={`${rangeLabel(selectedRange, t)} ${t("Token Flow")}`}
      >
        <AnimatedUsageChart
          chartId={`overview-flow-${index}`}
          series={activeStats.series}
          variant={(widget.variant ?? defaultTrayWidgetVariant("token-flow")) as TrayComponentVariants["tokenFlow"]}
        />
      </ChartShell>
    );
  }

  if (widget.type === "request-heatmap") {
    return <RequestHeatmapPanel stats={activeStats} />;
  }

  if (widget.type === "model-performance") {
    return <ModelPerformancePanel fallbackModels={activeStats.models} points={activeStats.routeSeries ?? []} />;
  }

  if (widget.type === "route-flow") {
    return <RouteFlowPanel points={activeStats.routeSeries ?? []} />;
  }

  if (widget.type === "activity") {
    return <TokenActivityPanel generatedAt={activeStats.generatedAt} range={activeStats.range} series={activeStats.series} />;
  }

  if (widget.type === "stats") {
    return (
      <StatsGrid
        items={[
          { label: `${rangeLabel(selectedRange, t)} ${t("tokens")}`, value: formatCompactNumber(activeTotals.totalTokens) },
          { label: `${rangeLabel(selectedRange, t)} ${t("requests")}`, value: formatCompactNumber(activeTotals.clientRequestCount ?? activeTotals.requestCount) },
          { label: `${rangeLabel(selectedRange, t)} ${t(activeTotals.costStatus === "partial" ? "Known cost" : "Cost")}`,
            value: activeTotals.costStatus === "unknown" ? t("Unknown") : formatUsdCost(activeTotals.costUsd) },
          { label: t("Success rate"), ratio: activeTotals.successRate, value: formatPercent(activeTotals.successRate) }
        ]}
        variant={(widget.variant ?? defaultTrayWidgetVariant("stats")) as TrayComponentVariants["stats"]}
      />
    );
  }

  if (widget.type === "token-mix") {
    return <TokenMixPanel totals={activeTotals} variant={(widget.variant ?? defaultTrayWidgetVariant("token-mix")) as TrayComponentVariants["tokenMix"]} />;
  }

  if (widget.type === "rings") {
    return <RingMetrics totals={activeTotals} variant={(widget.variant ?? defaultTrayWidgetVariant("rings")) as TrayComponentVariants["rings"]} />;
  }

  return <ModelShareChart rows={activeStats.models} variant={(widget.variant ?? defaultTrayWidgetVariant("model-share")) as TrayComponentVariants["modelShare"]} />;
});

function trayWidgetAccountProviderValues(widget: TrayWidgetConfig): string[] | undefined {
  const values = [
    ...(widget.accountProviders ?? []),
    ...(widget.accountProvider ? [widget.accountProvider] : [])
  ].map((value) => value.trim()).filter(Boolean);
  return values.length > 0 ? Array.from(new Set(values)) : undefined;
}

function TrayHeaderRangeSwitch({
  range,
  onChange
}: {
  range: TrayHeaderRange;
  onChange: (range: TrayHeaderRange) => void;
}) {
  const t = useTrayText();
  const groupRef = useRef<HTMLDivElement>(null);
  const { animate, indicatorStyle, ready } = useSlidingIndicator(groupRef, '[data-active="true"]', range);

  return (
    <div className="tray-segmented flex shrink-0" data-sliding-ready={ready ? "true" : undefined} ref={groupRef}>
      {ready && indicatorStyle ? (
        <span
          aria-hidden="true"
          className="ui-sliding-pill tray-segmented-pill"
          data-animate={animate ? "true" : undefined}
          style={indicatorStyle}
        />
      ) : null}
      {trayHeaderRanges.map((item) => (
        <Button unstyled
          className="tray-segmented-item tray-focusable h-[22px] cursor-pointer px-2 text-[10.5px] font-medium"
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
