import {
  AppConfig, applyTrayThemePreference, createSourceTabs, DEFAULT_TRAY_WIDGETS, defaultTrayWidgetVariant, emptySnapshots, formatCompactNumber, formatProviderName,
  formatPercent, formatUpdated, formatUsdCost, normalizeTrayWidgets, ProviderAccountSnapshot, rangeLabel,
  SnapshotMap, SourceTab, TrayComponentVariants, TrayWidgetConfig, UsageComparisonRow, UsageStatsFilter, UsageStatsRange, UsageTotals, useCallback, useEffect,
  useMemo, useState, useTrayErrorText, useTrayText, useTrayThemePreference
} from "./shared";
import {
  AccountSummaryPanel, AnimatedUsageChart, ChartShell, ModelShareChart, RingMetrics,
  SourceGrid, StatsGrid, TokenActivityPanel, TokenMixPanel, TrayStatusStrip
} from "./components/index";
import { useRef } from "react";
import { preserveEqualPollingSnapshot, startVisiblePolling } from "../home/shared/polling";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { isGatewayProviderEnabled } from "@ccr/core/contracts/app";

type TrayHeaderRange = Exclude<UsageStatsRange, "today">;

const trayHeaderRanges: TrayHeaderRange[] = ["24h", "7d", "30d"];

export function TrayApp() {
  const t = useTrayText();
  const formatError = useTrayErrorText();
  useTrayThemePreference();
  const [allSnapshots, setAllSnapshots] = useState<SnapshotMap>(emptySnapshots);
  const [configuredProviders, setConfiguredProviders] = useState<AppConfig["Providers"]>([]);
  const [usageError, setUsageError] = useState("");
  const [configError, setConfigError] = useState("");
  const [accountError, setAccountError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>();
  const [snapshots, setSnapshots] = useState<SnapshotMap>(emptySnapshots);
  const [accountSnapshots, setAccountSnapshots] = useState<ProviderAccountSnapshot[]>([]);
  const [accountRefreshing, setAccountRefreshing] = useState(false);
  const [trayWidgets, setTrayWidgets] = useState<TrayWidgetConfig[]>(DEFAULT_TRAY_WIDGETS);
  const [selectedRange, setSelectedRange] = useState<TrayHeaderRange>("30d");

  const hasProviderSwitcher = trayWidgets.some((widget) => widget.type === "source-tabs");
  const hasAccountWidget = trayWidgets.some((widget) => widget.type === "account");
  const error = usageError || configError || (hasAccountWidget && accountError);
  const accountRequest = useRef(0);

  // Configuration and account connectors can be slow. Neither should delay
  // the active chart when the user opens the tray or changes the range.
  useEffect(() => {
    const ccr = window.ccr;
    if (!ccr) return;
    let cancelled = false;
    const poll = startVisiblePolling(async () => {
      try {
        const config = await ccr.getConfig();
        if (cancelled) return;
        const providers = config.Providers.filter((provider) => isGatewayProviderEnabled(provider) && provider.name.trim());
        const widgets = normalizeTrayWidgets(config.trayWidgets, config.trayWindowModules, config.trayComponentVariants);
        setConfiguredProviders((current) => preserveEqualPollingSnapshot(current, providers));
        setTrayWidgets((current) => preserveEqualPollingSnapshot(current, widgets));
        applyTrayThemePreference(config.theme);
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
    const ccr = window.ccr;
    if (!ccr) return;
    let cancelled = false;
    const filter: UsageStatsFilter = selectedProvider ? { provider: selectedProvider } : { includeProxy: true };
    const poll = startVisiblePolling(async (foreground) => {
      if (foreground) setLoading(true);
      try {
        const stats = await ccr.getUsageStats(selectedRange, filter);
        if (cancelled) return;
        setSnapshots((current) => ({ ...current, [selectedRange]: stats }));
        if (!selectedProvider && selectedRange === "30d") {
          setAllSnapshots((current) => ({ ...current, "30d": stats }));
        } else if (hasProviderSwitcher) {
          const allMonth = await ccr.getUsageStats("30d", { includeProxy: true });
          if (!cancelled) setAllSnapshots((current) => ({ ...current, "30d": allMonth }));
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
    if (!window.ccr) return;
    const id = ++accountRequest.current;
    if (forceRefresh) setAccountRefreshing(true);
    try {
      const accounts = await window.ccr.getProviderAccountSnapshots(selectedProvider, forceRefresh ? { forceRefresh } : undefined);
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
    document.body.classList.add("tray-window");
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void window.ccr?.closeTray();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.classList.remove("tray-window");
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const tabs = useMemo(() => createSourceTabs(allSnapshots["30d"].models, configuredProviders), [allSnapshots, configuredProviders]);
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
    <main className="h-screen w-screen overflow-hidden bg-transparent text-slate-100">
      <aside className="tray-shell flex h-full min-h-0 flex-col overflow-y-auto p-3">
        <TrayStatusStrip totalTokens={activeTotals.totalTokens} />

        <section className="space-y-2">
          {trayWidgets.map((widget, index) => (
            <TrayRuntimeWidget
              accountSnapshots={accountSnapshots}
              accountRefreshing={accountRefreshing}
              activeStats={activeStats}
              activeTotals={activeTotals}
              index={index}
              key={`${widget.id}-${index}`}
              selectedRange={selectedRange}
              selectedProvider={selectedProvider}
              tabs={tabs}
              topModel={topModel}
              widget={widget}
              onChangeRange={setSelectedRange}
              onRefreshAccount={() => loadAccounts(true)}
              onSelectProvider={setSelectedProvider}
            />
          ))}
        </section>

        {loading ? <div className="mt-1.5 text-[11px] font-medium text-slate-300/55">{t("Syncing usage...")}</div> : null}

        {error ? <div className="mt-3 rounded-[12px] border border-rose-400/20 bg-rose-500/15 px-3 py-2 text-[12px] font-medium text-rose-100">{error}</div> : null}

        {!hasAnyVisibleModule && !error ? (
          <div className="tray-panel-subtle flex min-h-[260px] items-center justify-center px-4 text-center text-[12px] font-medium text-slate-400">
            {t("No tray modules enabled")}
          </div>
        ) : null}
      </aside>
    </main>
  );
}

function TrayRuntimeWidget({
  accountSnapshots,
  accountRefreshing,
  activeStats,
  activeTotals,
  index,
  selectedRange,
  selectedProvider,
  tabs,
  topModel,
  widget,
  onChangeRange,
  onRefreshAccount,
  onSelectProvider
}: {
  accountSnapshots: ProviderAccountSnapshot[];
  accountRefreshing: boolean;
  activeStats: SnapshotMap["30d"];
  activeTotals: UsageTotals;
  index: number;
  selectedRange: TrayHeaderRange;
  selectedProvider?: string;
  tabs: SourceTab[];
  topModel?: UsageComparisonRow;
  widget: TrayWidgetConfig;
  onChangeRange: (range: TrayHeaderRange) => void;
  onRefreshAccount: () => void | Promise<void>;
  onSelectProvider: (provider?: string) => void;
}) {
  const t = useTrayText();

  if (widget.type === "source-tabs") {
    return <SourceGrid selectedProvider={selectedProvider} tabs={tabs} onSelect={onSelectProvider} />;
  }

  if (widget.type === "header") {
    return (
      <div className="tray-panel flex min-w-0 items-start justify-between gap-2 px-3 py-2.5">
        <div className="min-w-0">
          <h1 className="truncate text-[13px] font-bold text-slate-50">{selectedProvider ? formatProviderName(selectedProvider) : t("Usage Overview")}</h1>
          <p className="mt-0.5 truncate text-[10px] font-medium text-slate-400">{formatUpdated(activeStats.generatedAt, t)}</p>
        </div>
        <TrayHeaderRangeSwitch range={selectedRange} onChange={onChangeRange} />
      </div>
    );
  }

  if (widget.type === "account") {
    return <AccountSummaryPanel accountProviders={trayWidgetAccountProviderValues(widget)} refreshing={accountRefreshing} snapshots={accountSnapshots} variant={(widget.variant ?? defaultTrayWidgetVariant("account")) as TrayComponentVariants["account"]} onRefresh={onRefreshAccount} />;
  }

  if (widget.type === "token-flow") {
    return (
      <ChartShell meta={topModel?.label ?? t("No model yet")} title={`${rangeLabel(selectedRange, t)} ${t("Token Flow")}`}>
        <AnimatedUsageChart chartId={`overview-flow-${index}`} series={activeStats.series} variant={(widget.variant ?? defaultTrayWidgetVariant("token-flow")) as TrayComponentVariants["tokenFlow"]} />
      </ChartShell>
    );
  }

  if (widget.type === "activity") {
    return <TokenActivityPanel generatedAt={activeStats.generatedAt} range={activeStats.range} series={activeStats.series} />;
  }

  if (widget.type === "stats") {
    return (
      <StatsGrid
        items={[
          { label: `${rangeLabel(selectedRange, t)} ${t("tokens")}`, value: formatCompactNumber(activeTotals.totalTokens) },
          { label: `${rangeLabel(selectedRange, t)} ${t("requests")}`, value: formatCompactNumber(activeTotals.requestCount) },
          { label: `${rangeLabel(selectedRange, t)} ${t("Cost")}`, value: formatUsdCost(activeTotals.costUsd) },
          { label: t("Success rate"), value: formatPercent(activeTotals.successRate) }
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
}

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
        <button
          className="tray-segmented-item h-5 cursor-pointer px-1.5 text-[10px] font-semibold"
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
        </button>
      ))}
    </div>
  );
}
