import { useId } from "react";
import { DEFAULT_TRAY_COMPONENT_VARIANTS, type TrayComponentVariants, type TrayWidgetConfig } from "@miwu/core/contracts/app";
import { AccountMeters, AccountSnapshotBlock, useAccountTiles } from "../../tray/components/account-panel";
import { accountMetersForDisplay, formatAccountMeterTitle, isAccountManualResetMeter, TrayI18nContext, trayText, useTrayText } from "../../tray/shared";
import { useResolvedAppLanguage } from "../shared/i18n";
import { formatCompactNumber, formatPercent, formatUsdCost } from "../shared/usage";
import { AnalysisChart, TrafficLink } from "./overview-analysis";
import { OverviewLayoutEditor } from "./overview-layout-editor";
import { OverviewGrid, type SaveOverviewLayout } from "./overview-grid";
import { isOverviewBalance, normalizeOverviewCharts, overviewItems } from "@miwu/core/contracts/overview";
import type { OverviewChartConfig } from "@miwu/core/contracts/app";
import { OverviewCardHeading } from "./overview-cards";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";
import {
  AnimatePresence, AnimatedDisclosure, AnimatedIconSwap,
  Badge, Button,
  Card, CardContent,
  ChevronDown, ChevronRight, cn,
  compareProviderAccountSnapshots,
  Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  formatProviderAccountDetailDate,
  LoaderCircle,
  normalizeOverviewWidgets,
  OverviewWidgetConfig, OverviewWidgetSize,
  OverviewWidgetVariant,
  isGatewayProviderEnabled,
  providerAccountSnapshotKey, providerAccountSnapshotLabel,
  ProviderAccountMeter, ProviderAccountSnapshot, RefreshCw, Select,
  Trash2, usageRangeOptions,
  GatewayProviderConfig, UsageStatsRange, UsageStatsSnapshot, useAppText,
  useEffect, useMemo, useRef,
  useState, X
} from "../shared/index";
import {
  Inbox,
  LayoutDashboard,
  WalletCards,
} from "lucide-react";

type OverviewUsageFilters = {
  modelFilter: string;
  providerFilter: string;
  providers: GatewayProviderConfig[];
  setModelFilter: (model: string) => void;
  setProviderFilter: (provider: string) => void;
};

const emptyOverviewProviders: GatewayProviderConfig[] = [];

function UsageSummary({ totals }: { totals: UsageStatsSnapshot["totals"] }) {
  const t = useAppText();
  if (!totals.requestCount || totals.clientRequestCount === undefined) return null;
  const items = [
    [t("Client requests"), formatCompactNumber(totals.clientRequestCount)],
    [t("Upstream attempts"), formatCompactNumber(totals.attemptCount ?? totals.requestCount)],
    [t("First attempt failures"), formatCompactNumber(totals.firstAttemptFailureCount ?? 0)],
    [t("Recovered requests"), formatCompactNumber(totals.recoveredRequestCount ?? 0)],
    [t("Final success rate"), totals.successCount || totals.errorCount ? formatPercent(totals.successRate) : "—"],
    [t(totals.costStatus === "partial" ? "Known cost" : "Estimated cost"),
      totals.costStatus === "unknown" ? t("Unknown") : formatUsdCost(totals.costUsd)]
  ];
  if (totals.unpricedAttemptCount) items.push([t("Unpriced attempts"), formatCompactNumber(totals.unpricedAttemptCount)]);
  return <dl data-usage-summary="" className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
    {items.map(([label, value]) => <div className="flex items-baseline gap-1.5" key={label}>
      <dt>{label}</dt><dd className="font-medium tabular-nums text-foreground">{value}</dd>
    </div>)}
  </dl>;
}

export function OverviewView({
  active = true,
  onConfigureProviderAccounts,
  onSaveLayout,
  overviewCharts,
  overviewLayout,
  overviewWidgets,
  trayWidgets,
  providerAccounts,
  providerAccountRefreshing = false,
  refreshProviderAccounts,
  resetOverviewStatistics,
  setUsageRange,
  usageFilters,
  usageLoading = false,
  usageRange,
  usageStats
}: {
  active?: boolean;
  onConfigureProviderAccounts?: () => void;
  onSaveLayout?: SaveOverviewLayout;
  overviewCharts?: OverviewChartConfig[];
  overviewLayout?: string[];
  overviewWidgets: OverviewWidgetConfig[];
  trayWidgets?: TrayWidgetConfig[];
  providerAccounts: ProviderAccountSnapshot[];
  providerAccountRefreshing?: boolean;
  refreshProviderAccounts?: () => void | Promise<void>;
  resetOverviewStatistics?: () => void | Promise<void>;
  setUsageRange: (range: UsageStatsRange) => void;
  usageFilters?: OverviewUsageFilters;
  usageLoading?: boolean;
  usageRange: UsageStatsRange;
  usageStats: UsageStatsSnapshot;
}) {
  const t = useAppText();
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [editingLayout, setEditingLayout] = useState(false);
  const items = useMemo(() => {
    const widgets = normalizeOverviewWidgets(overviewWidgets);
    return overviewItems(overviewCharts ?? normalizeOverviewCharts(undefined, widgets), widgets, overviewLayout);
  }, [overviewCharts, overviewLayout, overviewWidgets]);
  const filterProviders = usageFilters?.providers ?? emptyOverviewProviders;
  const providerFilter = usageFilters?.providerFilter ?? "";
  const modelFilter = usageFilters?.modelFilter ?? "";
  const providerOptions = useMemo(() => overviewProviderFilterOptions(filterProviders, t), [filterProviders, t]);
  const modelOptions = useMemo(() => overviewModelFilterOptions(filterProviders, providerFilter, t), [filterProviders, providerFilter, t]);

  function changeProviderFilter(provider: string) {
    usageFilters?.setProviderFilter(provider);
    if (modelFilter && provider && !overviewProviderHasModel(filterProviders, provider, modelFilter)) {
      usageFilters?.setModelFilter("");
    }
  }

  function changeModelFilter(model: string) {
    usageFilters?.setModelFilter(model);
  }

  function openResetDialog() {
    setResetError("");
    setResetDialogOpen(true);
  }

  async function confirmResetStatistics() {
    if (resetBusy) {
      return;
    }
    if (!resetOverviewStatistics) {
      setResetError(t("Overview statistics reset is unavailable."));
      return;
    }

    setResetBusy(true);
    setResetError("");
    try {
      await resetOverviewStatistics();
      setResetDialogOpen(false);
    } catch (error) {
      setResetError(formatDialogError(error));
    } finally {
      setResetBusy(false);
    }
  }

  if (usageLoading) {
    return <div role="status" className="flex h-full items-center justify-center text-muted-foreground">{t("Loading")}</div>;
  }

  const accountsUnconfigured = !providerAccounts.length && !filterProviders.some(p => p.account?.enabled || p.credentials?.some(c => c.account?.enabled));
  const widgetGrid = active && items.some(item => item.enabled) && (
    <div className="overview-analysis">
      <TrafficLink key={JSON.stringify([usageStats.range, modelFilter, providerFilter])}>
        <OverviewGrid items={items} onSave={onSaveLayout}>{item => {
          if (!isOverviewBalance(item)) return <AnalysisChart key={[item.type, item.variant, item.metric, item.dimension].join("/")}
            chart={item} stats={usageStats} />;
          if (accountsUnconfigured) return <div className="oa-panel items-center justify-center text-center">
            <span className="text-muted-foreground">{t("No account balance connectors configured")}</span>
            {onConfigureProviderAccounts && <Button onClick={onConfigureProviderAccounts} size="sm" variant="outline">{t("Configure account usage")}</Button>}
          </div>;
          return <div className="overview-widget-frame h-full min-h-0 min-w-0" data-overview-widget-id={item.id}>
            <ProviderAccountsOverview
              accountCardOrder={item.accountCardOrder}
              accountProviders={overviewWidgetAccountProviderValues(item)}
              accounts={providerAccounts}
              dimensions={overviewWidgetDimensions(item.size)}
              providers={filterProviders}
              refreshing={providerAccountRefreshing}
              trayWidgets={item.variant === "cards" ? trayWidgets : undefined}
              variant={overviewAccountVariant(item.variant)}
              onRefresh={refreshProviderAccounts}
            />
          </div>;
        }}</OverviewGrid>
      </TrafficLink>
    </div>
  );

  return (
    <div className="overview-view space-y-4">
      <div className="overview-toolbar flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <OverviewUsageRangeSelector range={usageRange} setRange={setUsageRange} />
          <Select
            aria-label={t("Provider")}
            className="h-8 w-[164px] text-[12px]"
            onValueChange={changeProviderFilter}
            options={providerOptions}
            value={providerFilter}
          />
          <Select
            aria-label={t("Model")}
            className="h-8 w-[212px] text-[12px]"
            onValueChange={changeModelFilter}
            options={modelOptions}
            value={modelFilter}
          />
        </div>
        <div className="flex items-center gap-2">
          {onSaveLayout && <Button size="sm" variant="outline" onClick={() => setEditingLayout(true)}>
            <LayoutDashboard className="h-3.5 w-3.5" />{t("Customize layout")}
          </Button>}
          <Button
            className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={openResetDialog}
            size="sm"
            title={t("Reset statistics")}
            type="button"
            variant="outline"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t("Reset statistics")}
          </Button>
        </div>
      </div>
      <UsageSummary totals={usageStats.totals} />
      {widgetGrid}
      {editingLayout && onSaveLayout && <OverviewLayoutEditor items={items} widgets={overviewWidgets}
        accounts={providerAccounts} providers={filterProviders}
        onSave={onSaveLayout} onClose={() => setEditingLayout(false)} />}
      <OverviewStatisticsResetDialog
        busy={resetBusy}
        error={resetError}
        open={resetDialogOpen}
        onClose={() => {
          if (!resetBusy) {
            setResetDialogOpen(false);
          }
        }}
        onConfirm={() => void confirmResetStatistics()}
      />
    </div>
  );
}

export function OverviewStatisticsResetDialog({
  busy,
  error,
  onClose,
  onConfirm,
  open
}: {
  busy?: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
}) {
  const t = useAppText();

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen && !busy) onClose(); }}>
      <DialogContent size="md">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Reset overview statistics")}</DialogTitle>
          </div>
          <Button aria-label={t("Close dialog")} disabled={busy} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>

        <DialogBody className="space-y-2.5">
          <p className="text-[13px] font-medium leading-relaxed text-foreground">
            {t("Reset Overview statistics?")}
          </p>
          <div className="space-y-1 text-[12px] leading-relaxed text-muted-foreground">
            <p>{t("Overview statistics data will be deleted and cannot be recovered.")}</p>
            <p>{t("This clears the usage events used by the Overview page. Request logs and configuration are not deleted.")}</p>
          </div>
          {error ? <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error}</div> : null}
        </DialogBody>

        <DialogFooter>
          <Button disabled={busy} onClick={onClose} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          <Button disabled={busy} onClick={onConfirm} type="button" variant="destructive">
            {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            {busy ? t("Resetting") : t("Reset")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OverviewUsageRangeSelector({
  range,
  setRange
}: {
  range: UsageStatsRange;
  setRange: (range: UsageStatsRange) => void;
}) {
  const t = useAppText();
  const groupRef = useRef<HTMLDivElement>(null);
  const { animate, indicatorStyle, ready } = useSlidingIndicator(
    groupRef,
    '[data-active="true"]',
    range
  );

  return (
    <div
      aria-label={t("Usage over time")}
      className="overview-segmented flex"
      data-sliding-ready={ready ? "true" : undefined}
      ref={groupRef}
      role="group"
    >
      {ready && indicatorStyle ? (
        <span
          aria-hidden="true"
          className="ui-sliding-pill overview-segmented-pill"
          data-animate={animate ? "true" : undefined}
          style={indicatorStyle}
        />
      ) : null}
      {usageRangeOptions.map((option) => (
        <Button
          aria-pressed={range === option.value}
          className={cn(
            "overview-segmented-item h-7 cursor-pointer px-2.5 text-[11px] font-medium text-muted-foreground hover:text-foreground",
            range === option.value && "text-foreground"
          )}
          data-active={range === option.value}
          key={option.value}
          onPointerDown={(event) => {
            if (event.button === 0) {
              setRange(option.value);
            }
          }}
          onClick={() => setRange(option.value)}
          type="button"
          unstyled
        >
          {t(option.label)}
        </Button>
      ))}
    </div>
  );
}

function OverviewEmptyState({
  className,
  compact = false,
  label
}: {
  className?: string;
  compact?: boolean;
  label: string;
}) {
  return (
    <div className={cn(
      "overview-empty-state overview-nested-surface flex min-h-0 flex-col items-center justify-center border border-dashed px-4 text-center text-muted-foreground",
      compact ? "py-7" : "py-10",
      className
    )}>
      <span aria-hidden="true" className="overview-empty-state-icon">
        <Inbox className="h-4 w-4" />
      </span>
      <span className="mt-2 text-[12px] font-medium">{label}</span>
    </div>
  );
}

function overviewProviderFilterOptions(providers: GatewayProviderConfig[], translate: (value: string) => string): Array<{ label: string; value: string }> {
  const providerNames = new Set<string>();
  for (const provider of providers) {
    if (!isGatewayProviderEnabled(provider)) {
      continue;
    }
    const name = provider.name.trim();
    if (name) {
      providerNames.add(name);
    }
  }
  return [
    { label: translate("All providers"), value: "" },
    ...Array.from(providerNames).map((provider) => ({ label: provider, value: provider }))
  ];
}

function overviewModelFilterOptions(
  providers: GatewayProviderConfig[],
  providerFilter: string,
  translate: (value: string) => string
): Array<{ label: string; value: string }> {
  const models = new Set<string>();
  for (const provider of providers) {
    if (!isGatewayProviderEnabled(provider)) {
      continue;
    }
    if (providerFilter && provider.name !== providerFilter) {
      continue;
    }
    for (const rawModel of provider.models) {
      const model = rawModel.trim();
      if (model) {
        models.add(model);
      }
    }
  }
  return [
    { label: translate("All models"), value: "" },
    ...Array.from(models).map((model) => ({ label: model, value: model }))
  ];
}

function overviewProviderHasModel(providers: GatewayProviderConfig[], providerName: string, modelName: string): boolean {
  return providers.some((provider) =>
    isGatewayProviderEnabled(provider) &&
    provider.name === providerName &&
    provider.models.some((model) => model.trim() === modelName)
  );
}

function overviewWidgetAccountProviderValues(widget: OverviewWidgetConfig): string[] {
  return uniqueOverviewStrings([
    ...(widget.accountProviders ?? []),
    ...(widget.accountProvider ? [widget.accountProvider] : [])
  ]);
}

function uniqueOverviewStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const item = value.trim();
    if (!item || seen.has(item)) {
      continue;
    }
    seen.add(item);
    result.push(item);
  }
  return result;
}

type OverviewWidgetDimensions = { height: 1 | 2 | 3 | 4; width: 1 | 2 | 3 | 4 };

function overviewWidgetDimensions(size: OverviewWidgetSize): OverviewWidgetDimensions {
  const [widthText, heightText] = size.split(":");
  const width = overviewWidgetDimensionValue(widthText);
  const height = overviewWidgetDimensionValue(heightText);
  return { height, width };
}

function overviewWidgetDimensionValue(value: string | undefined): 1 | 2 | 3 | 4 {
  if (value === "2") return 2;
  if (value === "3") return 3;
  if (value === "4") return 4;
  return 1;
}

type OverviewAccountVariant = TrayComponentVariants["account"];

function overviewAccountVariant(value: OverviewWidgetVariant): OverviewAccountVariant {
  if (value === "bars") return "bar";
  if (value === "semicircle" || value === "arc") return "arc";
  if (value === "nested-rings") return "stacked";
  if (value === "compact" || value === "ring") return value;
  return DEFAULT_TRAY_COMPONENT_VARIANTS.account;
}

function accountVariantForSnapshot(account: ProviderAccountSnapshot, matches: { widget: TrayWidgetConfig; providers: string[] }[], fallback: OverviewAccountVariant) {
  const key = providerAccountSnapshotKey(account);
  const match = matches.find(item => item.providers.includes(key))
    ?? matches.find(item => item.providers.includes(account.provider))
    ?? matches.find(item => !item.providers.length);
  if (!match) return fallback;
  const value = match.widget.variant;
  return value === "bar" || value === "compact" || value === "ring" || value === "arc" || value === "stacked"
    ? value : DEFAULT_TRAY_COMPONENT_VARIANTS.account;
}

export function ProviderAccountsOverview({
  accountCardOrder,
  accountProviders,
  accounts,
  dimensions,
  onRefresh,
  providers,
  refreshing = false,
  trayWidgets = [],
  variant = DEFAULT_TRAY_COMPONENT_VARIANTS.account
}: {
  accountCardOrder?: string[];
  accountProviders?: string[];
  accounts: ProviderAccountSnapshot[];
  dimensions: OverviewWidgetDimensions;
  onRefresh?: () => void | Promise<void>;
  providers: GatewayProviderConfig[];
  refreshing?: boolean;
  trayWidgets?: TrayWidgetConfig[];
  variant?: OverviewAccountVariant;
}) {
  const t = useAppText();
  const selectedAccountProviders = new Set((accountProviders ?? []).map((provider) => provider.trim()).filter(Boolean));
  const sortedAccounts = accounts.map(providerAccountSnapshotForOverview).sort(compareProviderAccountSnapshots);
  const filteredAccounts = selectedAccountProviders.size > 0
    ? sortedAccounts.filter((account) => providerAccountSelectionMatches(account, selectedAccountProviders))
    : sortedAccounts
      .filter((account) => account.meters.length > 0 || account.status === "error");
  const visibleAccounts = providerAccountOrderAccounts(filteredAccounts, accountCardOrder);
  const tiles = useAccountTiles(visibleAccounts, providers);
  const accountWidgets = trayWidgets.filter(widget => widget.type === "account").map(widget => ({
    widget,
    providers: widget.accountProviders ?? (widget.accountProvider ? [widget.accountProvider] : [])
  }));
  const copy = trayText[useResolvedAppLanguage()];
  const showHeading = dimensions.height >= 2 && dimensions.width >= 2;

  return (
    <Card className="overview-card overview-accounts flex h-full min-h-0 min-w-0 flex-col">
      {showHeading && (
        <OverviewCardHeading icon={WalletCards} title={t("Account Balance")} tone="green"
          trailing={<Badge variant="outline">{tiles.length}</Badge>} />
      )}
      <CardContent className="min-h-0 flex-1 overflow-y-auto p-3">
        {tiles.length === 0 ? (
          <OverviewEmptyState className="h-full py-4" compact label={t("No account balance connectors configured")} />
        ) : (
          <TrayI18nContext.Provider value={value => copy[value] ?? t(value)}>
            <div className="grid gap-2.5" data-provider-account-grid="true"
              style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 268px), 1fr))" }}>
              {tiles.map(tile => (
                <OverviewAccountTile key={providerAccountSnapshotKey(tile.snapshot)} tile={tile}
                  variant={accountVariantForSnapshot(tile.snapshot, accountWidgets, variant)}
                  refreshing={refreshing} onRefresh={onRefresh} />
              ))}
            </div>
          </TrayI18nContext.Provider>
        )}
      </CardContent>
    </Card>
  );
}

function OverviewAccountTile({ tile, variant, refreshing, onRefresh }: {
  tile: ReturnType<typeof useAccountTiles>[number];
  variant: OverviewAccountVariant;
  refreshing: boolean;
  onRefresh?: () => void | Promise<void>;
}) {
  const t = useAppText();
  const trayTranslate = useTrayText();
  const account = tile.snapshot;
  const detailsId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detail, setDetail] = useState<CodexResetCreditDetail>();
  const displayed = accountMetersForDisplay(account, variant === "stacked" ? 3 : 2);
  const reset = displayed.find(isAccountManualResetMeter);
  const extras = account.meters.filter(meter => !displayed.some(item => item.id === meter.id)
    && (meter.kind !== "balance" || displayed.every(item => item.kind === "balance")));
  const actions = (
    <div className="ml-auto flex shrink-0 items-center">
      {reset?.details?.length ? (
        <Button unstyled type="button" aria-controls={detailsId} aria-expanded={detailsOpen}
          aria-label={`${t(detailsOpen ? "Collapse" : "Expand")} ${formatAccountMeterTitle(reset, trayTranslate)}`}
          className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-muted/70"
          onClick={() => setDetailsOpen(open => !open)}>
          <AnimatedIconSwap iconKey={detailsOpen}>
            {detailsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </AnimatedIconSwap>
        </Button>
      ) : null}
      <ProviderAccountRefreshButton account={account} refreshing={refreshing} onRefresh={onRefresh} />
    </div>
  );

  return (
    <AccountSnapshotBlock {...tile} showLabel variant={variant} meters={displayed} actions={actions}>
      {extras.length > 0 && (
        <div className="mt-2">
          <AccountMeters meters={extras} variant={variant === "stacked" ? "bar" : variant} />
        </div>
      )}
      <AnimatePresence initial={false}>
        {reset && detailsOpen && (
          <AnimatedDisclosure>
            <ProviderAccountMeterDetails detailsId={detailsId} meter={reset} onReset={setDetail} />
          </AnimatedDisclosure>
        )}
      </AnimatePresence>
      {reset && <CodexResetCreditDialog account={account} details={reset.details ?? []} detail={detail}
        open={Boolean(detail)} onClose={() => setDetail(undefined)} onResetComplete={onRefresh} />}
    </AccountSnapshotBlock>
  );
}

function ProviderAccountRefreshButton({
  account,
  className,
  iconClassName,
  onRefresh,
  refreshing = false
}: {
  account: ProviderAccountSnapshot;
  className?: string;
  iconClassName?: string;
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
}) {
  const t = useAppText();
  const label = refreshing ? t("Refreshing account") : t("Refresh account");
  return (
    <Button unstyled
      aria-label={label}
      className={cn("m-0 inline-flex h-6 w-6 shrink-0 appearance-none items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground shadow-none transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-45", className)}
      disabled={refreshing || !onRefresh}
      title={`${label} (${account.status}) · ${formatProviderAccountRefreshTime(account, t)}`}
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void onRefresh?.();
      }}
    >
      {refreshing ? <LoaderCircle className={cn("h-3.5 w-3.5 animate-spin", iconClassName)} /> : <RefreshCw className={cn("h-3.5 w-3.5", iconClassName)} />}
    </Button>
  );
}

function formatProviderAccountRefreshTime(account: ProviderAccountSnapshot, t: (value: string) => string): string {
  return `${t("Last updated")}: ${formatProviderAccountUpdatedAt(account.updatedAt) || "-"}`;
}

function formatProviderAccountUpdatedAt(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "";
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

function ProviderAccountMeterDetails({
  detailsId,
  meter,
  onReset
}: {
  detailsId: string;
  meter: ProviderAccountMeter;
  onReset: (detail: NonNullable<ProviderAccountMeter["details"]>[number]) => void;
}) {
  const t = useAppText();
  const details = meter.details ?? [];

  return (
    <div className="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1" id={detailsId}>
      {details.map((detail, index) => {
        const label = providerAccountMeterDetailLabel(detail, index, t);
        const status = providerAccountMeterDetailStatusLabel(detail.status, t);
        return (
          <div className="min-w-0 rounded-md border border-border/70 bg-background/70 px-2.5 py-2 text-[10px] leading-tight text-muted-foreground" key={detail.id ?? `${meter.id}-${index}`}>
            <div className="flex min-w-0 items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-[11px] font-medium text-foreground/80" title={label}>{label}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {status ? <div className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] tracking-wide text-muted-foreground">{status}</div> : null}
                {detail.redeemable ? (
                  <Button
                    aria-label={`${t("Reset")} ${label}`}
                    className="h-5 px-1.5 text-[10px]"
                    onClick={(event) => {
                      event.stopPropagation();
                      onReset(detail);
                    }}
                    title={`${t("Reset")} ${label}`}
                    type="button"
                    variant="outline"
                  >
                    {t("Reset")}
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="mt-1.5 flex min-w-0 items-center justify-between gap-2">
              <div className="truncate">{t("Effective")}: {formatProviderAccountDetailDate(detail.effectiveAt)}</div>
              <div className="truncate text-right">{t("Expires")}: {formatProviderAccountDetailDate(detail.expiresAt)}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function providerAccountMeterDetailLabel(
  detail: NonNullable<ProviderAccountMeter["details"]>[number],
  index: number,
  t: (value: string) => string
): string {
  return detail.label ? formatProviderAccountMeterDetailLabel(detail.label, t) : `#${index + 1}`;
}

function formatProviderAccountMeterDetailLabel(value: string, t: (value: string) => string): string {
  const trimmed = value.trim();
  const fullResetMatch = /^full reset(?:\s*\(([^)]*)\))?$/i.exec(trimmed);
  if (fullResetMatch) {
    const qualifier = fullResetMatch[1] ? formatCodexResetCreditQualifier(fullResetMatch[1], t) : "";
    if (!qualifier) {
      return t("Full reset");
    }
    return appTextLooksTranslated(t)
      ? `${t("Full reset")}（${qualifier}）`
      : `${t("Full reset")} (${qualifier})`;
  }
  return t(trimmed);
}

function formatCodexResetCreditQualifier(value: string, t: (value: string) => string): string {
  return value
    .replace(/\bweekly\b/gi, t("Weekly"))
    .replace(/\bdaily\b/gi, t("Daily"))
    .replace(/\bmonthly\b/gi, t("Monthly"))
    .replace(/\byearly\b/gi, t("Yearly"))
    .replace(/\bhours?\b/gi, t("hour"))
    .replace(/\bhrs?\b/gi, t("hr"))
    .replace(/\bminutes?\b/gi, t("minute"))
    .replace(/\bmins?\b/gi, t("min"))
    .replace(/\bdays?\b/gi, t("day"))
    .replace(/\bweeks?\b/gi, t("week"))
    .replace(/\bmonths?\b/gi, t("month"))
    .replace(/\s*\+\s*/g, " + ")
    .trim();
}

function appTextLooksTranslated(t: (value: string) => string): boolean {
  return t("Manual reset credit") !== "Manual reset credit";
}

function providerAccountMeterDetailStatusLabel(status: string | undefined, t: (value: string) => string): string {
  const normalized = status?.trim().toLowerCase();
  if (!normalized) {
    return "";
  }
  if (normalized === "available") return t("Available");
  if (normalized === "active") return t("Active");
  if (normalized === "expired") return t("Expired");
  if (normalized === "used") return t("Used");
  return t(status ?? "");
}

type CodexResetCardStatus = "idle" | "resetting" | "complete";
type CodexResetCreditDetail = NonNullable<ProviderAccountMeter["details"]>[number];

function CodexResetCreditDialog({
  account,
  details,
  detail,
  onClose,
  onResetComplete,
  open
}: {
  account: ProviderAccountSnapshot;
  details: CodexResetCreditDetail[];
  detail: CodexResetCreditDetail | undefined;
  onClose: () => void;
  onResetComplete?: () => void | Promise<void>;
  open: boolean;
}) {
  const t = useAppText();
  const [selected, setSelected] = useState(detail?.id);
  const [status, setStatus] = useState<CodexResetCardStatus>("idle");
  const [error, setError] = useState("");
  const credits = details.filter(item => item.id);
  const activeDetail = credits.find(item => item.id === selected) ?? credits[0];

  useEffect(() => {
    if (!open) return;
    setSelected(detail?.id);
    setStatus("idle");
    setError("");
  }, [open]);

  async function resetCredit() {
    if (status !== "idle" || !activeDetail?.id || activeDetail.redeemable === false) {
      return;
    }
    if (!window.miwu?.resetCodexRateLimitCredit) {
      setError(t("Reset is unavailable."));
      return;
    }

    setError("");
    setStatus("resetting");
    try {
      await window.miwu.resetCodexRateLimitCredit({
        credentialId: account.credentialId,
        creditId: activeDetail.id,
        provider: account.provider
      });
      setStatus("complete");
    } catch (resetError) {
      setError(formatDialogError(resetError));
      setStatus("idle");
      return;
    }
    try {
      await onResetComplete?.();
    } catch (refreshError) {
      setError(formatDialogError(refreshError));
    }
  }

  const busy = status === "resetting";
  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{t("Manual reset credit")}</DialogTitle></DialogHeader>
        <DialogBody className="space-y-3 p-4">
          <p className="text-sm">{providerAccountSnapshotLabel(account)}</p>
          {status === "complete" ? <p role="status">{t("Reset complete")}</p> : <>
            <Select disabled={busy} aria-label={t("Choose a reset card")} value={activeDetail?.id ?? ""}
              options={credits.map((item, index) => ({ value: item.id!, label: providerAccountMeterDetailLabel(item, index, t) }))}
              onValueChange={id => { setSelected(id); setError(""); }} />
            <p className="text-xs text-muted-foreground">
              {providerAccountMeterDetailStatusLabel(activeDetail?.status, t)} · {t("Expires")} {formatProviderAccountDetailDate(activeDetail?.expiresAt)}
            </p>
          </>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={busy} variant="outline" onClick={onClose}>{t("Close")}</Button>
          {status !== "complete" && <Button disabled={busy || !activeDetail?.id || activeDetail.redeemable === false}
            onClick={() => void resetCredit()}>{t(busy ? "Resetting" : "Launch reset")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function formatDialogError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const providerAccountBalanceBreakdownMeterIds = new Set(["granted_balance", "topped_up_balance"]);

function providerAccountSnapshotForOverview(account: ProviderAccountSnapshot): ProviderAccountSnapshot {
  const hasTotalBalance = account.meters.some(
    (meter) => meter.kind === "balance" && meter.id.trim().toLowerCase() === "balance"
  );
  if (!hasTotalBalance) {
    return account;
  }
  const meters = account.meters.filter(
    (meter) => meter.kind !== "balance" || !providerAccountBalanceBreakdownMeterIds.has(meter.id.trim().toLowerCase())
  );
  return meters.length === account.meters.length ? account : { ...account, meters };
}

function providerAccountSelectionMatches(account: ProviderAccountSnapshot, values: ReadonlySet<string>): boolean {
  return values.has(providerAccountSnapshotKey(account)) || values.has(account.provider);
}

function providerAccountOrderAccounts(accounts: ProviderAccountSnapshot[], order: string[] | undefined): ProviderAccountSnapshot[] {
  const accountOrder = uniqueOverviewStrings(order ?? []);
  if (accountOrder.length === 0) {
    return accounts;
  }
  const accountsByKey = new Map(accounts.map((account) => [providerAccountSnapshotKey(account), account]));
  const used = new Set<string>();
  const orderedAccounts: ProviderAccountSnapshot[] = [];
  for (const accountKey of accountOrder) {
    const account = accountsByKey.get(accountKey);
    if (!account || used.has(accountKey)) {
      continue;
    }
    used.add(accountKey);
    orderedAccounts.push(account);
  }
  for (const account of accounts) {
    const accountKey = providerAccountSnapshotKey(account);
    if (!used.has(accountKey)) {
      orderedAccounts.push(account);
    }
  }
  return orderedAccounts;
}
