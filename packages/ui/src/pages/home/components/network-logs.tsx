import { drawerHeader, drawerTab, drawerTabBar, RightDrawer } from "./right-drawer";
import { backdropMotion, dialogMotion, fadeMotion } from "@/motion/presets";
import { AnimatePresence, useReducedMotion } from "motion/react";
import { prepareLogBodyForWorker, logBodyFullTextLimit } from "../shared/log-body-worker-protocol";
import { memo } from "react";
import { preserveEqualPollingSnapshot } from "../shared/polling";
import { LogDetailCache, type LogSelection } from "../shared/log-detail-cache";
import { recordedSelection, RequestRouteDiagnostics } from "./request-route-diagnostics";
import { compareRequestHeaders, RequestHeaderComparison } from "./request-header-comparison";
import { requestLogOutcome, requestLogProtocol } from "@miwu/core/contracts/app";
import { ArrowRight, Maximize2, Route, X } from "lucide-react";
import type { RequestRouteTrace, RequestRouteTraceChange, RequestRouteTraceHop } from "@miwu/core/contracts/app";
import { Tooltip } from "@/components/ui/tooltip";
import {
  Badge, Button, ChevronLeft, ChevronRight, cn,
  createLogBodyPreviewText, Database, formatBytes,
  formatCompactLogTime, formatCompactNumber, formatDuration,
  formatLogDateTime, formatRouteTracePath, formatUsdCost,
  FormattedLogBody,
  isJsonContainer, isLargeLogBody, jsonChildPath, logRequestModel,
  LogBodyFormatMode, logBodyLargeTextThreshold, logBodyPreviewTextLimit, LogBodyWorkerResponse,
  logResolvedRouteModel, logSelectOptions, motion,
  networkHeaderRows,
  ReactNode, RequestLogBody, RequestLogBodyChunk, RequestLogEntry, RequestLogListFilter,
  RequestLogPage, requestLogPageSizeOptions, RequestLogStatusFilter, requestLogStatusOptions, Select,
  Tabs, TabsList, TabsTrigger,
  translateOptions, useAppNumberLocale, useAppText, useCallback, useEffect, useMemo, useRef,
  useResolvedAppLanguage, useState
} from "../shared/index";
import {
  DiagnosticsAlertBanner,
  DiagnosticsCopyButton,
  DiagnosticsEmptyState,
  DiagnosticsJsonTree,
  DiagnosticsKpiCell,
  DiagnosticsKpiStrip,
  DiagnosticsRefreshButton,
  DiagnosticsSearchInput,
  DiagnosticsSegmentedSwitch,
  DiagnosticsSkeletonRows,
  DiagnosticsTabMotion,
  jsonContainerEntryCount
} from "./diagnostics-primitives";

const logJsonAutoExpandEntryLimit = 60;
const logJsonAutoExpandTextLimit = 160 * 1024;
const logBodyAutoLoadJsonBytes = 2 * 1024 * 1024;
const logBodyWorkerFilterDebounceMs = 180;
const logBodyWorkerIdleMs = 5000;

const hiddenLegacyRouteHopNames = new Set([
  "agent-enricher.claude-code",
  "builtins.claude-code-request-enrichment",
  "enrichment.claude-code-request"
]);

const logColumns = "grid grid-cols-[76px_76px_minmax(150px,1fr)_minmax(104px,0.45fr)_108px_minmax(196px,0.58fr)_64px_64px_66px] items-center gap-2 px-3";

function LogProtocol({ item }: { item: RequestLogEntry }) {
  const t = useAppText();
  const separator = useResolvedAppLanguage() === "zh" ? "" : " ";
  return <span>{requestLogProtocol(item)}{separator}{t(item.isStream ? "Streaming" : "Non-streaming")}</span>;
}

function logTtft(item: RequestLogEntry) {
  return item.timeToFirstSignalMs === undefined ? "—" : formatDuration(item.timeToFirstSignalMs);
}

function retryCount(item: RequestLogEntry) {
  // Both counts include the initial request, even if the final attempt failed.
  return Math.max(0, item.routeAttemptCount - 1, item.retryAttempts.length - 1);
}

function matchesListItem(selection: LogSelection, item: RequestLogEntry) {
  return preserveEqualPollingSnapshot(selection.item, item) === selection.item;
}

export function LogsView({
  active = true,
  compact = false,
  enabled = true,
  error,
  filter,
  focusedRequestId,
  loading,
  onEnable,
  onFocusedRequestHandled,
  page,
  refreshLogs,
  updateFilter
}: {
  active?: boolean;
  compact?: boolean;
  enabled?: boolean;
  error: string;
  filter: RequestLogListFilter;
  focusedRequestId?: number;
  loading: boolean;
  onEnable?: () => void;
  onFocusedRequestHandled?: () => void;
  page: RequestLogPage;
  refreshLogs: () => void;
  updateFilter: (patch: RequestLogListFilter, resetPage?: boolean) => void;
}) {
  const t = useAppText();
  const [selection, setSelection] = useState<LogSelection>();
  const selectedId = selection?.item.id;
  const [detailCache] = useState(() => new LogDetailCache());
  useEffect(() => {
    if (active) return;
    const timer = window.setTimeout(() => detailCache.clearCompleted(), 30_000);
    return () => window.clearTimeout(timer);
  }, [active, detailCache]);
  const firstItem = page.total === 0 ? 0 : (page.page - 1) * page.pageSize + 1;
  const lastItem = Math.min(page.total, page.page * page.pageSize);
  const hasAnyCredentialInfo = Boolean(filter.credential) ||
    page.options.credentials.length > 0 ||
    page.items.some(logHasCredentialInfo);
  const hasActiveFilters = logFilterHasActiveValues(filter);

  // Raw traces can refine an existing row. Reuse pending or completed reads only
  // while that row's metadata matches, regardless of unrelated page updates.
  const selectLog = useCallback((item: RequestLogEntry) => {
    const { id } = item;
    const cached = detailCache.get(id);
    if (cached && matchesListItem(cached, item)) {
      setSelection(cached);
      return;
    }
    if (!window.miwu?.getRequestLogDetail) {
      setSelection({ item });
      return;
    }
    const pending = { item, loading: true };
    detailCache.set(id, pending);
    setSelection(pending);

    const finish = (result: LogSelection) => {
      if (detailCache.get(id) !== pending) return;
      if (result.detail) detailCache.set(id, result);
      else detailCache.delete(id);
      setSelection((current) => current === pending ? result : current);
    };
    void window.miwu.getRequestLogDetail({ id })
      .then((detail) => finish(detail ? { item, detail } : { item, error: t("Request log not found.") }))
      .catch((error) => finish({ item, error: error instanceof Error ? error.message : String(error) }));
  }, [detailCache, t]);
  const closeLog = useCallback(() => setSelection(undefined), []);

  const selectedBaseItem = selectedId !== undefined ? page.items.find(item => item.id === selectedId) : undefined;
  const matchingSelection = selection && selectedBaseItem && matchesListItem(selection, selectedBaseItem)
    ? selection : undefined;
  const selectedEntry = matchingSelection?.detail ?? selectedBaseItem;

  useEffect(() => {
    if (selectedId === undefined || matchingSelection) return;
    if (selectedBaseItem) selectLog(selectedBaseItem);
    else setSelection(undefined);
  }, [matchingSelection, selectedBaseItem, selectedId, selectLog]);

  useEffect(() => {
    if (!focusedRequestId) return;
    const item = page.items.find(item => item.id === focusedRequestId);
    if (!item) return;
    selectLog(item);
    onFocusedRequestHandled?.();
  }, [focusedRequestId, onFocusedRequestHandled, page.items, selectLog]);

  // Keyboard navigation when inspecting rows (ArrowUp / ArrowDown)
  useEffect(() => {
    if (!active || selectedId === undefined || page.items.length === 0) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (event.defaultPrevented || document.querySelector(".network-json-fullscreen")) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const currentIndex = page.items.findIndex((item) => item.id === selectedId);
        if (currentIndex < 0) return;
        const nextIndex = event.key === "ArrowDown"
          ? Math.min(page.items.length - 1, currentIndex + 1)
          : Math.max(0, currentIndex - 1);
        if (nextIndex !== currentIndex) {
          event.preventDefault();
          selectLog(page.items[nextIndex]);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, page.items, selectLog, selectedId]);

  if (!enabled) {
    return (
      <MonitorDisabledView
        actionLabel="Enable request logs"
        description="Request logs record gateway requests and make payload inspection available."
        icon={<Database className="h-7 w-7" />}
        onEnable={onEnable}
        title="Request logs are off"
      />
    );
  }

  return (
    <div className="network-view min-w-0">
      <div className="network-shell flex min-h-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card">
        <div className="network-toolbar flex min-w-0 shrink-0 items-center gap-2 overflow-x-auto border-b px-3 py-2">
          <DiagnosticsSearchInput
            aria-label={t("Search request logs")}
            className="min-w-[148px] flex-1"
            onChange={(query) => updateFilter({ query })}
            placeholder={t("筛选日志、模型、请求或响应")}
            value={filter.query ?? ""}
          />
          <Select
            aria-label={t("Filter request log status")}
            className="h-7 w-[112px] min-w-[92px] shrink-0 px-2 text-[12px]"
            onValueChange={(value) => updateFilter({ status: value as RequestLogStatusFilter })}
            options={translateOptions(requestLogStatusOptions, t)}
            value={filter.status ?? "all"}
          />
          <Select
            aria-label={t("Filter request log protocol")}
            className="h-7 w-[116px] shrink-0 px-2 text-[12px]"
            onValueChange={(value) => updateFilter({ protocol: value === "HTTP" || value === "WebSocket" ? value : undefined })}
            options={[{ label: t("All protocols"), value: "" }, { label: "HTTP", value: "HTTP" }, { label: "WebSocket", value: "WebSocket" }]}
            value={filter.protocol ?? ""}
          />
          <Select
            aria-label={t("Filter request log streaming mode")}
            className="h-7 w-[136px] shrink-0 px-2 text-[12px]"
            onValueChange={(value) => updateFilter({ isStream: value === "" ? undefined : value === "streaming" })}
            options={[
              { label: t("All modes"), value: "" },
              { label: t("Streaming"), value: "streaming" },
              { label: t("Non-streaming"), value: "non-streaming" }
            ]}
            value={filter.isStream === undefined ? "" : filter.isStream ? "streaming" : "non-streaming"}
          />
          <Select
            aria-label={t("Filter request log provider")}
            className="h-7 w-[140px] min-w-[104px] shrink-0 px-2 text-[12px]"
            onValueChange={(value) => updateFilter({ provider: value || undefined })}
            options={logSelectOptions(t("全部供应商"), page.options.providers, filter.provider)}
            value={filter.provider ?? ""}
          />
          <Select
            aria-label={t("Filter request log model")}
            className="h-7 w-[160px] min-w-[108px] shrink-0 px-2 text-[12px]"
            onValueChange={(value) => updateFilter({ model: value || undefined })}
            options={logSelectOptions(t("全部模型"), page.options.models, filter.model)}
            value={filter.model ?? ""}
          />
          {hasAnyCredentialInfo ? (
            <Select
              aria-label={t("Filter request log credential")}
              className="h-7 w-[136px] min-w-[104px] shrink-0 px-2 text-[12px]"
              onValueChange={(value) => updateFilter({ credential: value || undefined })}
              options={logSelectOptions(t("All credentials"), page.options.credentials, filter.credential)}
              value={filter.credential ?? ""}
            />
          ) : null}
          {hasActiveFilters ? (
            <Button
              className="h-7 shrink-0 gap-1 rounded-md px-2 text-[11px]"
              onClick={() => updateFilter(clearRequestLogFilters())}
              size="sm"
              title={t("Clear filters")}
              type="button"
              variant="outline"
            >
              <X className="h-3 w-3" />
              <span className="hidden sm:inline">{t("Clear filters")}</span>
            </Button>
          ) : null}
          <DiagnosticsRefreshButton
            aria-label={t("Refresh request logs")}
            loading={loading}
            onClick={refreshLogs}
            title={t("Refresh")}
          />
        </div>

        <AnimatePresence initial={false}>
          {error ? (
            <DiagnosticsAlertBanner className="mx-3 mt-2.5" key="logs-error" variant="error">
              {error}
            </DiagnosticsAlertBanner>
          ) : null}
        </AnimatePresence>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="network-table-scroll min-h-0 flex-1 overflow-auto">
              <div className={compact ? "w-full" : "w-full min-w-[992px]"}>
                {!compact ? (
                  <div className={cn(logColumns, "network-table-header sticky top-0 z-10 h-9 border-b text-[11px] font-medium text-muted-foreground")}>
                    <div className="truncate">{t("时间")}</div>
                    <div className="truncate">{t("状态")}</div>
                    <div className="truncate">{t("模型")}</div>
                    <div className="truncate">{t("API Key / Profile")}</div>
                    <div className="truncate">{t("Protocol")}</div>
                    <div className="truncate text-right">{t("Token")}</div>
                    <div className="truncate text-right">TTFT</div>
                    <div className="truncate text-right">{t("耗时")}</div>
                    <div className="truncate text-right">{t("花费")}</div>
                  </div>
                ) : null}

                {page.items.length === 0 ? (
                  loading ? (
                    <DiagnosticsSkeletonRows label={t("正在加载日志")} rows={7} variant="logs" />
                  ) : (
                    <DiagnosticsEmptyState
                      action={hasActiveFilters ? (
                        <Button
                          onClick={() => updateFilter(clearRequestLogFilters())}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          {t("Clear filters")}
                        </Button>
                      ) : undefined}
                      className="h-[260px]"
                      description={t(hasActiveFilters
                        ? "Clear filters or broaden the search to find more request logs."
                        : "Send a request through miwu, then refresh this page to inspect it.")}
                      icon={<Database className="h-5 w-5" />}
                      title={t(hasActiveFilters ? "No request logs match the current filters." : "No request logs yet.")}
                    />
                  )
                ) : null}

                {page.items.length > 0 ? (
                  <div className={cn(compact ? "grid gap-1.5 p-2" : "divide-y divide-border/50")}>
                    {page.items.map((item) => {
                      const selected = selectedId === item.id;
                      if (compact) {
                        return (
                          <LogCompactItem
                            item={item}
                            key={item.id}
                            onSelect={selectLog}
                            selected={selected}
                          />
                        );
                      }
                      return (
                        <LogTableRow
                          item={item}
                          key={item.id}
                          onSelect={selectLog}
                          selected={selected}
                        />
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Pagination footer */}
            <div aria-busy={page.metadataPending} className="network-pagination flex shrink-0 items-center justify-between gap-2 border-t px-3 py-2">
              <span className="network-muted whitespace-nowrap text-[11px] font-medium tabular-nums">
                {firstItem}–{lastItem} / {page.metadataPending ? "…" : page.total}
              </span>
              <div className="flex items-center gap-1.5">
                <Select
                  aria-label={t("Request log page size")}
                  className="h-7 w-[92px] px-2 text-[11px]"
                  onValueChange={(value) => updateFilter({ pageSize: Number(value) })}
                  options={translateOptions(requestLogPageSizeOptions, t)}
                  value={String(page.pageSize)}
                />
                <Tooltip content={t("上一页")}>
                  <Button
                    aria-label={t("Previous page")}
                    className="h-7 w-7 rounded-md"
                    disabled={page.page <= 1}
                    onClick={() => updateFilter({ page: page.page - 1 }, false)}
                    size="iconSm"
                    type="button"
                    variant="outline"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                </Tooltip>
                <Tooltip content={t("下一页")}>
                  <Button
                    aria-label={t("Next page")}
                    className="h-7 w-7 rounded-md"
                    disabled={page.page >= page.totalPages}
                    onClick={() => updateFilter({ page: page.page + 1 }, false)}
                    size="iconSm"
                    type="button"
                    variant="outline"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </Tooltip>
              </div>
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {selectedEntry && (
          <RightDrawer
            key="request-log-drawer"
            label={t("Request Log")}
            onClose={() => {
              if (!document.querySelector(".network-json-fullscreen")) closeLog();
            }}
          >
            {/* Keep tab transitions independent of the drawer's exit lifecycle. */}
            <AnimatePresence initial={false}>
              <LogExpandedDetails
                detailError={matchingSelection?.error}
                detailLoading={matchingSelection?.loading}
                entry={selectedEntry}
                onClose={closeLog}
              />
            </AnimatePresence>
          </RightDrawer>
        )}
      </AnimatePresence>
    </div>
  );
}

export function MonitorDisabledView({
  actionLabel,
  description,
  icon,
  onEnable,
  title
}: {
  actionLabel: string;
  description: string;
  icon: ReactNode;
  onEnable?: () => void;
  title: string;
}) {
  const reduced = useReducedMotion();
  const t = useAppText();

  return (
    <motion.div
      {...fadeMotion(reduced, "popover")}
      className="network-view min-w-0"
    >
      <div className="network-shell flex min-h-[360px] items-center justify-center rounded-xl border px-4 py-8">
        <div className="max-w-[400px] text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border bg-muted/40 text-muted-foreground">
            {icon}
          </div>
          <div className="mt-4 text-[14px] font-semibold text-foreground">{t(title)}</div>
          <div className="mt-1.5 text-[12px] leading-5 text-muted-foreground">{t(description)}</div>
          {onEnable ? (
            <Button
              className="mt-4"
              onClick={onEnable}
              size="sm"
              type="button"
              variant="default"
            >
              {t(actionLabel)}
            </Button>
          ) : null}
        </div>
      </div>
    </motion.div>
  );
}

function LogTokenBreakdown({ item }: { item: RequestLogEntry }) {
  const t = useAppText();
  const locale = useAppNumberLocale();
  const label = [
    `${formatCompactNumber(item.inputTokens, locale)} ${t("入")}`,
    `${formatCompactNumber(item.outputTokens, locale)} ${t("出")}`,
    `${formatCompactNumber(item.cacheReadTokens, locale)} ${t("Cache")}`
  ].join(" · ");
  return <span className="truncate text-right text-[11px] tabular-nums" title={label}>{label}</span>;
}

const LogTableRow = memo(function LogTableRow({
  item,
  onSelect,
  selected
}: {
  item: RequestLogEntry;
  onSelect: (item: RequestLogEntry) => void;
  selected: boolean;
}) {
  const t = useAppText();
  const compactTime = useMemo(() => formatCompactLogTime(item.createdAt), [item.createdAt]);
  const fullTime = useMemo(() => formatLogDateTime(item.createdAt), [item.createdAt]);
  const requestModel = logRequestModel(item);
  const resolvedModel = logResolvedRouteModel(item);
  const retries = retryCount(item);
  const rerouted = requestModel !== resolvedModel && requestModel !== "unknown";
  const metaParts = [
    item.provider || undefined,
    item.client === item.apiKeyName ? undefined : item.client,
    logCredentialSummary(item)
  ].filter(Boolean);

  return (
    <Button unstyled
      aria-selected={selected}
      className={cn(
        logColumns,
        "network-row ui-selection-row group min-h-[48px] w-full cursor-pointer border-0 py-2 text-left text-[12px] outline-none transition-colors duration-(--ui-duration-feedback) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35",
        selected && "network-row-selected"
      )}
      data-log-row=""
      data-selected={selected ? "true" : undefined}
      onClick={() => onSelect(item)}
      type="button"
    >
      {/* Time */}
      <div className="truncate font-mono text-[11px] tabular-nums text-muted-foreground" title={fullTime}>
        {compactTime}
      </div>

      {/* Status */}
      <div className="flex min-w-0 items-center gap-1.5">
        <LogStatusDot entry={item} />
        <span className={cn(
          "font-mono text-[12px] font-semibold tabular-nums",
          requestLogOutcome(item) === "error" ? "text-destructive" : "text-foreground"
        )}>
          {item.statusCode || "-"}
        </span>
        {retries > 0 ? (
          <span
            className="network-service-paused shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-bold leading-none"
            title={`${t("Retry attempts")}: ${retries}`}
          >
            R{retries}
          </span>
        ) : null}
      </div>

      {/* Model & Route */}
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1 text-[12px] font-medium text-foreground">
          {rerouted ? (
            <>
              <span className="max-w-[44%] truncate text-muted-foreground" title={requestModel}>{requestModel}</span>
              <ArrowRight aria-hidden="true" className="h-3 w-3 shrink-0 text-muted-foreground/70" />
              <span className="min-w-0 truncate" title={resolvedModel}>{resolvedModel}</span>
            </>
          ) : (
            <span className="min-w-0 truncate" title={resolvedModel}>{resolvedModel}</span>
          )}
        </div>
        {metaParts.length > 0 || item.error ? (
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            {metaParts.length > 0 ? (
              <span className="truncate" title={metaParts.join(" · ")}>{metaParts.join(" · ")}</span>
            ) : null}
            {item.error ? (
              <span className="truncate text-destructive/85" title={item.error}>· {item.error}</span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="truncate" title={item.apiKeyName}>{item.apiKeyName || "—"}</div>
      <div className="text-[11px] text-muted-foreground"><LogProtocol item={item} /></div>

      <LogTokenBreakdown item={item} />

      <div className="text-right font-mono tabular-nums">{logTtft(item)}</div>
      <div className="min-w-0 text-right font-mono tabular-nums">
        <div>{formatDuration(item.durationMs)}</div>
        {item.outputTokensPerSecond !== undefined && (
          <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{formatTokenRate(item.outputTokensPerSecond)}</div>
        )}
      </div>
      <div className="text-right font-mono tabular-nums">{formatUsdCost(item.costUsd)}</div>
    </Button>
  );
});

const LogCompactItem = memo(function LogCompactItem({
  item,
  onSelect,
  selected
}: {
  item: RequestLogEntry;
  onSelect: (item: RequestLogEntry) => void;
  selected: boolean;
}) {
  const t = useAppText();
  const compactTime = useMemo(() => formatCompactLogTime(item.createdAt), [item.createdAt]);
  const resolvedModel = logResolvedRouteModel(item);

  return (
    <Button unstyled
      aria-selected={selected}
      className={cn(
        "network-row w-full cursor-pointer rounded-lg border border-border/70 px-3 py-2.5 text-left outline-none transition-colors duration-(--ui-duration-feedback) focus-visible:ring-2 focus-visible:ring-ring/30",
        selected && "network-row-selected border-primary/40"
      )}
      onClick={() => onSelect(item)}
      type="button"
    >
      <div className="flex min-w-0 items-center gap-2">
        <LogStatusDot entry={item} />
        <span className={cn(
          "font-mono text-[11px] font-semibold tabular-nums",
          requestLogOutcome(item) === "error" ? "text-destructive" : "text-foreground"
        )}>
          {item.statusCode || "-"}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">{resolvedModel}</span>
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
          {formatDuration(item.durationMs)}
        </span>
      </div>
      <div className="mt-1 flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="min-w-0 truncate">
          {[item.provider, item.client === item.apiKeyName ? undefined : item.client].filter(Boolean).join(" · ") || `${item.method} ${item.path}`}
        </span>
        <span className="shrink-0 font-mono text-[10px] tabular-nums">
          {compactTime}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="max-w-full truncate" title={item.apiKeyName}>API Key / Profile · {item.apiKeyName || "—"}</span>
        <LogProtocol item={item} />
        <span className="tabular-nums">TTFT {logTtft(item)}</span>
        <span className="ml-auto font-mono tabular-nums">{formatUsdCost(item.costUsd)}</span>
      </div>
      <div className="mt-1 flex min-w-0 items-center gap-2">
        <span className="text-[11px] text-muted-foreground">{t("Token")}</span>
        <LogTokenBreakdown item={item} />
      </div>
    </Button>
  );
});

type InspectorTabId = "request" | "response" | "route" | "metrics";

export const LogExpandedDetails = memo(function LogExpandedDetails({
  detailError,
  detailLoading,
  entry,
  onClose
}: {
  detailError?: string;
  detailLoading?: boolean;
  entry: RequestLogEntry;
  onClose?: () => void;
}) {
  const t = useAppText();
  const numberLocale = useAppNumberLocale();
  const [activeTab, setActiveTab] = useState<InspectorTabId>("response");

  const visibleHops = useMemo(
    () => entry.routeTrace ? visibleRouteTraceHops(entry.routeTrace) : [],
    [entry.routeTrace]
  );
  const hasRouteTab = Boolean(entry.routeTrace || entry.retryAttempts.length > 0);
  const selection = recordedSelection(entry);
  const retries = retryCount(entry);
  const requestModel = useMemo(() => logRequestModel(entry), [entry]);
  const resolvedModel = logResolvedRouteModel(entry);
  const rerouted = requestModel !== resolvedModel && requestModel !== "unknown";
  const outcome = requestLogOutcome(entry);

  useEffect(() => {
    if (activeTab === "route" && !hasRouteTab) {
      setActiveTab("response");
    }
  }, [activeTab, hasRouteTab]);

  const tokenSubtext = [
    `${formatCompactNumber(entry.inputTokens, numberLocale)} ${t("入")}`,
    `${formatCompactNumber(entry.outputTokens, numberLocale)} ${t("出")}`,
    entry.cacheReadTokens > 0 ? `${formatCompactNumber(entry.cacheReadTokens, numberLocale)} ${t("Cache")}` : undefined
  ].filter(Boolean).join(" · ");

  const durationSubtext = [
    entry.timeToFirstSignalMs !== undefined ? `TTFT ${formatDuration(entry.timeToFirstSignalMs)}` : undefined,
    entry.streamSpeedSampleStatus === "batched_output" ? t("Output window too short")
      : entry.outputTokensPerSecond !== undefined ? formatTokenRate(entry.outputTokensPerSecond) : undefined
  ].filter(Boolean).join(" · ");

  return (
    <div className="network-detail flex h-full min-h-0 min-w-0 flex-col bg-background">
      {/* Level 1: Identity & Outcome Header */}
      <div className={drawerHeader}>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={cn(
              "inline-flex shrink-0 items-center rounded-md px-2 py-0.5 font-mono text-[11px] font-bold uppercase tabular-nums",
              `network-state-pill-${outcome}`
            )}>
              HTTP {entry.statusCode || "-"}
            </span>
            <span className="min-w-0 truncate font-mono text-[12px] font-semibold text-foreground" title={entry.url}>
              {entry.method} {entry.path}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {entry.requestId ? (
              <DiagnosticsCopyButton
                label={entry.requestId}
                text={entry.requestId}
                title={`${t("Copy")} ${t("Request ID")}`}
              />
            ) : null}
            {onClose ? (
              <Tooltip content={t("Close")}>
                <Button
                  aria-label={t("Close")}
                  onClick={onClose}
                  size="iconSm"
                  type="button"
                  variant="ghost"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </Tooltip>
            ) : null}
          </div>
        </div>

        {/* Route & context line */}
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground/90">
            {rerouted ? `${requestModel} → ${resolvedModel}` : resolvedModel}
          </span>
          {entry.provider ? <span>· {entry.provider}</span> : null}
          {entry.client ? <span>· {entry.client}</span> : null}
          {(selection?.profile || selection?.ruleId) && <Button unstyled type="button" onClick={() => setActiveTab("route")}
            className="max-w-full truncate font-medium text-primary hover:underline" title={t("Route diagnostics")}>
            {[selection.profile?.name, selection.ruleName || selection.ruleId].filter(Boolean).join(" · ")}
          </Button>}
          <span className="font-mono text-[10px] tabular-nums">· {formatLogDateTime(entry.createdAt)}</span>
          {entry.isStream ? (
            <Badge className="px-1.5 py-0 text-[10px]" variant="outline">{t("Streaming")}</Badge>
          ) : null}
          {retries > 0 ? (
            <Badge className="px-1.5 py-0 text-[10px]" variant="warning">
              {t("Retry")} ×{retries}
            </Badge>
          ) : null}
        </div>
      </div>

      {/* Error / loading banner */}
      <AnimatePresence initial={false}>
        {entry.error || detailError || detailLoading ? (
          <DiagnosticsAlertBanner
            className="rounded-none border-x-0 border-t-0 px-4"
            key={entry.error || detailError ? "err" : "load"}
            variant={entry.error || detailError ? "error" : "info"}
          >
            {entry.error || detailError || t("Loading full payload...")}
          </DiagnosticsAlertBanner>
        ) : null}
      </AnimatePresence>

      {/* Level 2: Compact 4-Cell KPI Strip */}
      <DiagnosticsKpiStrip columns={4}>
        <DiagnosticsKpiCell
          label={t("耗时")}
          size="compact"
          sub={durationSubtext}
          value={formatDuration(entry.durationMs)}
        />
        <DiagnosticsKpiCell
          label={t("Token")}
          size="compact"
          sub={entry.totalTokens > 0 || entry.inputTokens > 0 || entry.outputTokens > 0 ? tokenSubtext : undefined}
          value={formatCompactNumber(entry.totalTokens, numberLocale)}
        />
        <DiagnosticsKpiCell
          label={t("花费")}
          size="compact"
          value={formatUsdCost(entry.costUsd ?? 0)}
        />
        <DiagnosticsKpiCell
          label={t("Provider")}
          size="compact"
          sub={entry.credentialId ? `${t("Credential")}: ${entry.credentialId}` : (entry.client || undefined)}
          value={entry.provider || "-"}
        />
      </DiagnosticsKpiStrip>

      {/* Level 3: Primary Tab Bar (with native sliding indicator via TabsList) */}
      <div className={drawerTabBar}>
        <Tabs onValueChange={(value) => setActiveTab(value as InspectorTabId)} value={activeTab}>
          <TabsList aria-label={t("Details")}>
            <TabsTrigger className={drawerTab} value="response">
              {t("响应")}
            </TabsTrigger>
            <TabsTrigger className={drawerTab} value="request">
              {t("请求")}
            </TabsTrigger>
            {hasRouteTab ? (
              <TabsTrigger className="h-6 gap-1 px-2.5 text-[11px]" value="route">
                <span>{t("Route trace")}</span>
                {visibleHops.length > 0 ? (
                  <span className="font-mono text-[10px] opacity-70">{visibleHops.length}</span>
                ) : null}
              </TabsTrigger>
            ) : null}
            <TabsTrigger className={drawerTab} value="metrics">
              {t("Technical details")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Level 4: Active Tab Workspace with smooth micro-transition */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <DiagnosticsTabMotion tabKey={`${entry.id}:${activeTab}`}>
          {activeTab === "response" ? (
            <LogPayloadPane
              body={entry.responseBody}
              headerEmptyLabel="No response headers"
              headers={entry.responseHeaders}
              requestLogId={entry.id}
              side="response"
              subtitle={`HTTP ${entry.statusCode || "-"}`}
              title={t("响应")}
            />
          ) : null}
          {activeTab === "request" ? (
            <LogPayloadPane
              body={entry.requestBody}
              headerEmptyLabel="No request headers"
              headers={entry.requestHeaders}
              finalSnapshot={entry.routeTrace?.finalSnapshot}
              websocket={requestLogProtocol(entry) === "WebSocket"}
              requestLogId={entry.id}
              side="request"
              title={t("请求")}
            />
          ) : null}
          {activeTab === "route" && hasRouteTab ? (
            <div className="min-h-0 flex-1 overflow-auto">
              <RequestRouteDiagnostics entry={entry} />
              {entry.routeTrace ? <LogRouteTraceInline trace={entry.routeTrace} /> : null}
            </div>
          ) : null}
          {activeTab === "metrics" ? (
            <div className="min-h-0 flex-1 overflow-auto p-4">
              <LogTechnicalMetrics entry={entry} />
            </div>
          ) : null}
        </DiagnosticsTabMotion>
      </div>
    </div>
  );
});

function LogTechnicalMetrics({ entry }: { entry: RequestLogEntry }) {
  const t = useAppText();
  const numberLocale = useAppNumberLocale();
  const hasCredentialInfo = logHasCredentialInfo(entry);

  const tokenRows: Array<[string, string]> = [
    [t("总计"), formatCompactNumber(entry.totalTokens, numberLocale)],
    [t("输入"), formatCompactNumber(entry.inputTokens, numberLocale)],
    [t("输出"), formatCompactNumber(entry.outputTokens, numberLocale)],
    ...(entry.reasoningTokens > 0 ? [[t("Thinking"), formatCompactNumber(entry.reasoningTokens, numberLocale)] as [string, string]] : []),
    ...(entry.cacheReadTokens > 0 ? [[t("缓存读取"), formatCompactNumber(entry.cacheReadTokens, numberLocale)] as [string, string]] : []),
    ...(entry.cacheWriteTokens > 0 ? [[t("缓存写入"), formatCompactNumber(entry.cacheWriteTokens, numberLocale)] as [string, string]] : []),
    [t("花费"), formatUsdCost(entry.costUsd ?? 0)]
  ];

  const timingRows: Array<[string, string]> = [
    [t("耗时"), formatDuration(entry.durationMs)],
    ...(entry.outputTokensPerSecond !== undefined ? [[t("Output speed"), formatTokenRate(entry.outputTokensPerSecond)] as [string, string]] : []),
    ...(entry.responseHeadersMs !== undefined ? [[t("Headers ready"), formatDuration(entry.responseHeadersMs)] as [string, string]] : []),
    ...(entry.timeToFirstSignalMs !== undefined ? [[t("First signal"), formatDuration(entry.timeToFirstSignalMs)] as [string, string]] : []),
    ...(entry.timeToFirstTextMs !== undefined ? [[t("First text"), formatDuration(entry.timeToFirstTextMs)] as [string, string]] : []),
    ...(entry.upstreamTimeToFirstSignalMs !== undefined ? [[t("Upstream first signal"), formatDuration(entry.upstreamTimeToFirstSignalMs)] as [string, string]] : []),
    ...(entry.upstreamSamplingMs !== undefined ? [[t("Upstream sampling window"), formatDuration(entry.upstreamSamplingMs)] as [string, string]] : []),
    ...(entry.activeOutputMs !== undefined ? [[t("Output window"), formatDuration(entry.activeOutputMs)] as [string, string]] : []),
    ...(entry.p95InterEventGapMs !== undefined ? [[t("P95 gap"), formatDuration(entry.p95InterEventGapMs)] as [string, string]] : []),
    ...(entry.maxInterEventGapMs !== undefined ? [[t("Max stall"), formatDuration(entry.maxInterEventGapMs)] as [string, string]] : []),
    ...(entry.tailMs !== undefined ? [[t("Tail wait"), formatDuration(entry.tailMs)] as [string, string]] : []),
    ...(entry.streamSpeedSampleStatus ? [[t("Speed sample"), t(streamSpeedSampleLabel(entry.streamSpeedSampleStatus))] as [string, string]] : [])
  ];

  const metaRows: Array<[string, string]> = [
    [t("Request ID"), entry.requestId || "-"],
    [t("Client"), entry.client || "-"],
    [t("Provider"), entry.provider || "-"],
    [t("Model"), entry.model || "-"],
    ...(entry.requestedModel && entry.requestedModel !== entry.model ? [[t("Requested model"), entry.requestedModel] as [string, string]] : []),
    ...(entry.resolvedModel && entry.resolvedModel !== entry.model ? [[t("Resolved model"), entry.resolvedModel] as [string, string]] : []),
    [t("Stream"), entry.isStream ? t("Streaming") : t("Non-streaming")],
    ...(entry.credentialId ? [[t("Credential"), entry.credentialId] as [string, string]] : []),
    ...(entry.credentialChain.length ? [[t("Credential chain"), entry.credentialChain.join(" > ")] as [string, string]] : []),
    ...(hasCredentialInfo ? [[t("Credential saturated"), entry.credentialSaturated ? t("Yes") : t("No")] as [string, string]] : []),
    ...(retryCount(entry) > 0 ? [[t("Retry attempts"), String(retryCount(entry))] as [string, string]] : [])
  ];

  return (
    <div className="space-y-4">
      <MetricGroup rows={tokenRows} title={t("Token")} />
      <MetricGroup rows={timingRows} title={t("Request Timing")} />
      <MetricGroup rows={metaRows} title={t("Summary")} />
    </div>
  );
}

function MetricGroup({
  rows,
  title
}: {
  rows: Array<[string, string]>;
  title: string;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-border/80 bg-card">
      <div className="border-b border-border/60 bg-surface-subtle/70 px-3 py-1.5 text-[11px] font-semibold text-muted-foreground">
        {title}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 p-3 sm:grid-cols-3">
        {rows.map(([label, value]) => (
          <div className="min-w-0" key={label}>
            <div className="truncate text-[10px] text-muted-foreground">{label}</div>
            <div className="mt-0.5 truncate font-mono text-[12px] font-medium text-foreground" title={value}>
              {value}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function visibleRouteTraceHops(trace: RequestRouteTrace): RequestRouteTraceHop[] {
  return trace.hops.filter((hop) => !hiddenLegacyRouteHopNames.has(hop.name));
}

function LogRouteTraceInline({ trace }: { trace: RequestRouteTrace }) {
  const t = useAppText();
  const hops = useMemo(() => visibleRouteTraceHops(trace), [trace]);
  const [activeHopSequence, setActiveHopSequence] = useState<number | undefined>(() =>
    hops.find((hop) => hop.status === "error")?.seq ??
    hops.find((hop) => hop.changes.length > 0 || hop.decision)?.seq ??
    hops[0]?.seq
  );

  useEffect(() => {
    if (activeHopSequence !== undefined && hops.some((hop) => hop.seq === activeHopSequence)) {
      return;
    }
    setActiveHopSequence(
      hops.find((hop) => hop.status === "error")?.seq ??
      hops.find((hop) => hop.changes.length > 0 || hop.decision)?.seq ??
      hops[0]?.seq
    );
  }, [activeHopSequence, hops]);

  const activeHopIndex = hops.findIndex((hop) => hop.seq === activeHopSequence);
  const activeHop = activeHopIndex >= 0 ? hops[activeHopIndex] : undefined;

  return (
    <div className="min-w-0">
      <div className="border-b border-border/80 bg-surface-subtle/40 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
            <Route aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
            <span>{t("Route graph")}</span>
          </div>
          <div className="text-[11px] text-muted-foreground">
            {hops.length} {t("hops")}
            {trace.truncated ? ` · ${t("truncated")}` : ""}
          </div>
        </div>
        {hops.length === 0 ? (
          <div className="mt-2 rounded-lg border border-dashed px-4 py-6 text-center text-[12px] text-muted-foreground">
            {t("No route activity")}
          </div>
        ) : (
          <div className="mt-2.5 overflow-x-auto pb-1">
            <div className="flex min-w-max items-center" role="list" aria-label={t("Route graph")}>
              {hops.map((hop, index) => {
                const active = activeHopSequence === hop.seq;
                return (
                  <div className="flex items-center" key={`${hop.seq}-${hop.name}`} role="listitem">
                    {index > 0 ? (
                      <div className="flex w-7 shrink-0 items-center text-border" aria-hidden="true">
                        <span className="h-px flex-1 bg-current" />
                        <ChevronRight className="-ml-1 h-3.5 w-3.5" />
                      </div>
                    ) : null}
                    <Button unstyled
                      aria-label={`${t("Route node")} ${index + 1}: ${routeHopDisplayName(hop.name, t)}`}
                      aria-pressed={active}
                      className={cn(
                        "ui-hop-card flex w-[156px] shrink-0 cursor-pointer flex-col rounded-lg border border-border/80 bg-card px-2.5 py-2 text-left outline-none hover:border-border-strong hover:shadow-card focus-visible:ring-2 focus-visible:ring-ring/40",
                        active && "border-primary/60 bg-primary/[0.04] shadow-card ring-1 ring-primary/15"
                      )}
                      onClick={() => setActiveHopSequence(hop.seq)}
                      type="button"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={cn(
                          "h-2 w-2 shrink-0 rounded-full",
                          hop.status === "error"
                            ? "network-dot-error"
                            : hop.status === "noop"
                              ? "network-service-muted"
                              : "network-dot-completed"
                        )} />
                        <span className="font-mono text-[10px] font-semibold text-muted-foreground">#{index + 1}</span>
                        {hop.attempt ? <span className="ml-auto font-mono text-[10px] text-muted-foreground">A{hop.attempt}</span> : null}
                      </span>
                      <span className="mt-1.5 line-clamp-2 min-h-[30px] break-words text-[11px] font-semibold leading-[15px] text-foreground">
                        {routeHopDisplayName(hop.name, t)}
                      </span>
                      <span className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                        <span>{hop.changes.length > 0 ? `${hop.changes.length} Δ` : ""}</span>
                        <span className="font-mono tabular-nums">{formatDuration(hop.durationMs)}</span>
                      </span>
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="p-4" id="route-hop-details">
        {activeHop ? (
          <DiagnosticsTabMotion className="overflow-visible" tabKey={activeHop.seq}>
            <LogRouteHopDetails hop={activeHop} index={activeHopIndex} />
          </DiagnosticsTabMotion>
        ) : (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center text-[12px] text-muted-foreground">
            {t("Select a route node to inspect its operations.")}
          </div>
        )}
      </div>
    </div>
  );
}

function LogRouteHopDetails({ hop, index }: { hop: RequestRouteTraceHop; index: number }) {
  const t = useAppText();
  const target = routeHopTargetSummary(hop);
  const outcome = routeHopOutcomeSummary(hop);
  const explanation = [hop.decision?.source, hop.decision?.ruleName ?? hop.decision?.ruleId, hop.decision?.reason]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] font-semibold text-muted-foreground">#{index + 1}</span>
            <Badge className="px-1.5 py-0 text-[10px] uppercase" variant="secondary">{t(hop.phase)}</Badge>
            <Badge
              className="px-1.5 py-0 text-[10px] uppercase"
              variant={hop.status === "error" ? "danger" : hop.status === "noop" ? "outline" : "success"}
            >
              {t(hop.status)}
            </Badge>
            {hop.attempt ? <span className="text-[10px] text-muted-foreground">{t("Attempt")} #{hop.attempt}</span> : null}
          </div>
          <div className="mt-1 break-words font-mono text-[12px] font-semibold text-foreground">{hop.name}</div>
        </div>
        <div className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
          {formatDuration(hop.durationMs)}
        </div>
      </div>

      {explanation || target || outcome ? (
        <div className="grid gap-2 text-[11px] sm:grid-cols-3">
          {explanation ? <RouteHopDetail label={t("Decision")} value={explanation} /> : null}
          {target ? <RouteHopDetail label={t("Target")} mono value={target} /> : null}
          {outcome ? <RouteHopDetail danger={hop.status === "error"} label={t("Result")} value={outcome} /> : null}
        </div>
      ) : null}

      <div>
        <div className="mb-1.5 text-[11px] font-semibold text-muted-foreground">{t("Routing operations")}</div>
        {hop.changes.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-border/80">
            {hop.changes.map((change, changeIndex) => (
              <LogRouteChange change={change} key={`${change.path}-${changeIndex}`} />
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed px-3 py-4 text-center text-[11px] text-muted-foreground">
            {t("No request fields changed")}
          </div>
        )}
        {hop.truncated ? <div className="network-service-paused mt-2 inline-block rounded px-2 py-0.5 text-[10px]">{t("This hop was truncated")}</div> : null}
      </div>
    </div>
  );
}

function RouteHopDetail({
  danger,
  label,
  mono,
  value
}: {
  danger?: boolean;
  label: string;
  mono?: boolean;
  value: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border/60 bg-surface-subtle/60 px-2.5 py-2">
      <div className="text-[10px] font-medium text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 break-words text-[11px]", mono && "font-mono", danger && "text-destructive")}>
        {value}
      </div>
    </div>
  );
}

function routeHopDisplayName(name: string, t: (value: string) => string): string {
  if (name.startsWith("router.rewrite:") || name.startsWith("customer.rewrite:")) return t("Apply request rewrite");
  if (
    name === "agent-enricher.claude-code" ||
    name === "builtins.claude-code-request-enrichment" ||
    name === "enrichment.claude-code-request"
  ) {
    return t("Enrich Claude Code request");
  }
  if (name.startsWith("agent-enricher.") || name.endsWith("-request-enrichment")) return t("Enrich agent request");
  if (
    (name.startsWith("builtins.") && (name.endsWith("-route") || name.includes(".builtin-agent-"))) ||
    name === "customer.custom-router-decision" ||
    name === "customer.rule-decision"
  ) return t("Select target model");
  const labels: Record<string, string> = {
    "compatibility.codex-apply-patch": "Convert apply_patch calls",
    "compatibility.cursor-openai": "Convert Cursor request",
    "custom-router": "Call custom router",
    "customer.custom-router": "Call custom router",
    "enrichment.hosted-web-search": "Inject web search results",
    "enrichment.web-search-continuation": "Inject web search continuation",
    "fallback.execution-plan": "Build model fallback chain",
    "gateway.content-length-normalization": "Remove content-length header",
    "gateway.header-normalization": "Rewrite gateway headers",
    "model-discovery.claude-app": "Resolve Claude App model",
    "model-discovery.claude-code": "Resolve Claude Code model",
    "protocol-adapter.route-input": "Read model from request path",
    "provider.capability-routing": "Match provider capabilities",
    "request.ingress": "Receive request",
    "router.model-selection": "Apply selected model",
    "router.policy": "Select target model",
    "router.route-output": "Write routing result",
    "upstream.attempt.outcome": "Record upstream result",
    "upstream.attempt.prepare": "Build upstream request"
  };
  return t(labels[name] ?? name);
}

function LogRouteChange({ change }: { change: RequestRouteTraceChange }) {
  const t = useAppText();
  const displayPath = formatRouteTracePath(change);
  return (
    <div className="grid min-w-[520px] grid-cols-[68px_minmax(140px,0.8fr)_minmax(0,1fr)_24px_minmax(0,1fr)] border-b border-border/60 bg-card text-[11px] last:border-b-0">
      <div className="border-r border-border/60 px-2 py-1.5 font-mono text-[10px] font-semibold uppercase text-muted-foreground">
        {t(change.operation)}
      </div>
      <div className="truncate border-r border-border/60 px-2 py-1.5 font-mono text-foreground" title={displayPath}>
        {displayPath}
      </div>
      <RouteTraceChangeValue change={change} side="before" />
      <div className="flex items-center justify-center border-r border-border/60 text-muted-foreground">→</div>
      <RouteTraceChangeValue change={change} side="after" />
    </div>
  );
}

function RouteTraceChangeValue({
  change,
  side
}: {
  change: RequestRouteTraceChange;
  side: "after" | "before";
}) {
  const t = useAppText();
  const hasRecordedValue = Object.prototype.hasOwnProperty.call(change, side);
  const value = change[side];
  const isAbsentValue = side === "before" && change.operation === "add" ||
    side === "after" && change.operation === "remove";
  const text = hasRecordedValue
    ? formatRouteTraceValue(value)
    : t(isAbsentValue ? "Not present" : "Not recorded");
  return (
    <div className="max-h-24 overflow-auto whitespace-pre-wrap break-all border-r border-border/60 px-2 py-1.5 font-mono text-[10px] text-foreground/90 last:border-r-0" title={text}>
      {text}
    </div>
  );
}

function routeHopTargetSummary(hop: RequestRouteTraceHop): string {
  const target = hop.target;
  if (!target) return "";
  return [
    target.provider ? `provider=${target.provider}` : "",
    target.model ? `model=${target.model}` : "",
    target.protocol ? `protocol=${target.protocol}` : "",
    target.credentialId ? `credential=${target.credentialId}` : "",
    target.credentialCandidates?.length ? `candidates=${target.credentialCandidates.join(" > ")}` : ""
  ].filter(Boolean).join(" · ");
}

function routeHopOutcomeSummary(hop: RequestRouteTraceHop): string {
  const outcome = hop.outcome;
  if (!outcome) return "";
  return [
    outcome.statusCode ? `HTTP ${outcome.statusCode}` : "",
    outcome.error ?? "",
    outcome.fallbackReason ? `fallback=${outcome.fallbackReason}` : "",
    outcome.retryDelayMs !== undefined ? `retry in ${formatDuration(outcome.retryDelayMs)}` : ""
  ].filter(Boolean).join(" · ");
}

function formatRouteTraceValue(value: unknown): string {
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value || '""';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function logFilterHasActiveValues(filter: RequestLogListFilter): boolean {
  return Boolean(
    filter.protocol ||
    filter.isStream !== undefined ||
    filter.query?.trim() ||
    filter.provider?.trim() ||
    filter.model?.trim() ||
    filter.credential?.trim() ||
    (filter.status && filter.status !== "all")
  );
}

function clearRequestLogFilters(): RequestLogListFilter {
  return {
    credential: undefined,
    isStream: undefined,
    protocol: undefined,
    model: undefined,
    page: 1,
    provider: undefined,
    query: "",
    status: "all"
  };
}

function logHasCredentialInfo(entry: RequestLogEntry): boolean {
  return Boolean(entry.credentialId || entry.credentialChain.length > 0 || entry.credentialSaturated);
}

function logCredentialSummary(entry: RequestLogEntry): string | undefined {
  return entry.credentialId || entry.credentialChain[0] || (entry.credentialSaturated ? "saturated" : undefined);
}

function formatTokenRate(value: number): string {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} tok/s`;
}

function streamSpeedSampleLabel(status: NonNullable<RequestLogEntry["streamSpeedSampleStatus"]>): string {
  switch (status) {
    case "complete": return "Complete speed sample";
    case "partial": return "Partial speed sample";
    case "usage_missing": return "Usage missing speed sample";
    case "insufficient_tokens": return "Insufficient tokens speed sample";
    case "unsupported_protocol": return "Unsupported protocol speed sample";
    case "hidden_reasoning": return "Hidden reasoning speed sample";
    case "batched_output": return "Batched output speed sample";
  }
}

function LogStatusDot({ entry }: { entry: RequestLogEntry }) {
  return (
    <span className={cn("h-2 w-2 shrink-0 rounded-full", `network-dot-${requestLogOutcome(entry)}`)} />
  );
}

type LogPayloadTab = "body" | "header";

type LogBodyPanelView = FormattedLogBody & {
  bodyKey: string;
  error: string;
  formattedTextLength: number;
  large: boolean;
  loading: boolean;
  mode: LogBodyFormatMode;
  preview: boolean;
  query: string;
  sourceSizeBytes: number;
  visible: string;
};

type LogBodyChunkPanelView = {
  bodyKey: string;
  chunk?: RequestLogBodyChunk;
  error: string;
  loading: boolean;
  previousOffsets: number[];
};

function useLogBodyWorkerView(
  body: RequestLogBody | undefined,
  bodyKey: string,
  mode: LogBodyFormatMode,
  query: string
): LogBodyPanelView {
  const debouncedQuery = useDebouncedValue(query, logBodyWorkerFilterDebounceMs);
  const latestQueryRef = useRef(debouncedQuery);
  const filterRef = useRef<(query: string, text: string) => void>();
  const formatRequestIdRef = useRef(0);
  const filterRequestIdRef = useRef(0);
  const [bodyView, setBodyView] = useState<LogBodyPanelView>(() => createInitialLogBodyPanelView(body, bodyKey, mode, query));

  useEffect(() => {
    latestQueryRef.current = debouncedQuery;
  }, [debouncedQuery]);

  useEffect(() => {
    const initial = createInitialLogBodyPanelView(body, bodyKey, mode, latestQueryRef.current);
    setBodyView(initial);

    if (isStaticLogBody(body)) {
      return;
    }

    if (typeof Worker === "undefined") {
      setBodyView({
        ...initial,
        error: "Body formatter worker is unavailable.",
        loading: false,
        visible: initial.visible || "Body formatter worker is unavailable."
      });
      return;
    }

    const formatRequestId = formatRequestIdRef.current + 1;
    formatRequestIdRef.current = formatRequestId;
    filterRequestIdRef.current += 1;
    let worker: Worker | undefined;
    let idleTimer: number | undefined;

    function releaseWorker() {
      window.clearTimeout(idleTimer);
      if (!worker) return;
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      worker = undefined;
    }

    const onMessage = (event: MessageEvent<LogBodyWorkerResponse>) => {
      const response = event.data;
      const formatting = response.kind === "format-result" || (response.kind === "error" && response.operation === "format");
      if (response.id !== (formatting ? formatRequestIdRef.current : filterRequestIdRef.current)) return;
      if (response.kind !== "error" && (response.bodyKey !== bodyKey || response.mode !== mode)) return;
      // Keeping the drawer mounted should not pin a second copy of the
      // formatted text or an entire worker isolate while nobody is searching.
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(releaseWorker, logBodyWorkerIdleMs);
      if (response.kind === "format-result") {
        setBodyView(logBodyPanelViewFromWorkerResult(response));
        return;
      }

      if (response.kind === "filter-result") {
        setBodyView((current) => current.bodyKey === bodyKey && current.mode === mode
          ? { ...current, query: response.query, visible: response.visible ?? current.text }
          : current);
        return;
      }

      setBodyView((current) => current.bodyKey === bodyKey && current.mode === mode
        ? { ...current, error: response.message, loading: false, visible: current.visible || response.message }
        : current);
    };

    const onError = (event: ErrorEvent) => {
      releaseWorker();
      setBodyView((current) => current.bodyKey === bodyKey && current.mode === mode
        ? { ...current, error: event.message || "Body formatter worker failed.", loading: false }
        : current);
    };

    function createWorker() {
      const next = createLogBodyFormatterWorker();
      next.onmessage = onMessage;
      next.onerror = onError;
      return next;
    }

    filterRef.current = (query, text) => {
      window.clearTimeout(idleTimer);
      const restoreText = worker ? undefined : text;
      worker ??= createWorker();
      worker.postMessage({
        bodyKey, id: ++filterRequestIdRef.current, kind: "filter", mode, query, text: restoreText
      });
    };

    worker = createWorker();
    worker.postMessage({
      body: prepareLogBodyForWorker(body, mode),
      bodyKey,
      id: formatRequestId,
      kind: "format",
      largeTextThreshold: logBodyLargeTextThreshold,
      mode,
      previewTextLimit: logBodyPreviewTextLimit,
      query: latestQueryRef.current
    });

    return () => {
      filterRef.current = undefined;
      releaseWorker();
    };
  }, [body, bodyKey, mode]);

  // This also picks up queries typed while formatting. Send one filter per change.
  useEffect(() => {
    if (bodyView.loading || bodyView.bodyKey !== bodyKey || bodyView.mode !== mode || bodyView.query === debouncedQuery) {
      return;
    }
    filterRef.current?.(debouncedQuery, bodyView.text);
  }, [bodyKey, bodyView.bodyKey, bodyView.loading, bodyView.mode, bodyView.query, bodyView.text, debouncedQuery, mode]);

  return bodyView;
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, value]);

  return debounced;
}

function createLogBodyFormatterWorker(): Worker {
  return new Worker(new URL("../../assets/log-body.worker.js", window.location.href), { type: "module" });
}

function createInitialLogBodyPanelView(
  body: RequestLogBody | undefined,
  bodyKey: string,
  mode: LogBodyFormatMode,
  query: string
): LogBodyPanelView {
  if (isStaticLogBody(body)) {
    return createStaticLogBodyPanelView(body, bodyKey, mode, query);
  }

  const large = isLargeLogBody(body, logBodyLargeTextThreshold);
  const preview = large && mode !== "full";
  const text = preview
    ? createLogBodyPreviewText(body, logBodyPreviewTextLimit)
    : "Loading body...";
  return {
    bodyKey,
    error: "",
    formattedTextLength: text.length,
    large,
    loading: true,
    mode,
    preview,
    query,
    sourceSizeBytes: body?.sizeBytes ?? 0,
    text,
    visible: text
  };
}

function createStaticLogBodyPanelView(
  body: RequestLogBody | undefined,
  bodyKey: string,
  mode: LogBodyFormatMode,
  query: string
): LogBodyPanelView {
  const text = body?.text || "No body";
  return {
    bodyKey,
    error: "",
    formattedTextLength: text.length,
    large: false,
    loading: false,
    mode,
    preview: false,
    query,
    sourceSizeBytes: body?.sizeBytes ?? 0,
    text,
    visible: filterStaticLogBodyText(text, query)
  };
}

function logBodyPanelViewFromWorkerResult(result: Extract<LogBodyWorkerResponse, { kind: "format-result" }>): LogBodyPanelView {
  return {
    bodyKey: result.bodyKey,
    error: "",
    formattedTextLength: result.formattedTextLength,
    json: result.json,
    large: result.large,
    loading: false,
    mode: result.mode,
    preview: result.preview,
    query: result.query,
    sourceSizeBytes: result.sourceSizeBytes,
    text: result.text,
    visible: result.visible ?? result.text
  };
}

function isStaticLogBody(body: RequestLogBody | undefined): boolean {
  return !body || (!body.text && body.sizeBytes === 0);
}

function filterStaticLogBodyText(text: string, query: string): string {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return text;
  }
  return text.toLowerCase().includes(normalized) ? text : "No matching lines";
}

const LogPayloadPane = memo(function LogPayloadPane({
  body,
  finalSnapshot,
  headerEmptyLabel = "No values",
  headers,
  requestLogId,
  side,
  subtitle,
  title,
  websocket = false
}: {
  body?: RequestLogBody;
  finalSnapshot?: RequestRouteTrace["finalSnapshot"];
  headerEmptyLabel?: string;
  headers?: Record<string, string | string[]>;
  requestLogId: number;
  side: "request" | "response";
  subtitle?: string;
  title: string;
  websocket?: boolean;
}) {
  const t = useAppText();
  const [selectedTab, setSelectedTab] = useState<LogPayloadTab>("body");
  const [preferTextBody, setPreferTextBody] = useState(false);
  const [bodyMode, setBodyMode] = useState<LogBodyFormatMode>("preview");
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [loadedBody, setLoadedBody] = useState<RequestLogBody>();
  const [chunkView, setChunkView] = useState<LogBodyChunkPanelView>();
  const [fullBodyLoading, setFullBodyLoading] = useState(false);
  const [fullBodyError, setFullBodyError] = useState("");
  const [query, setQuery] = useState("");
  const fullBodyLoadIdRef = useRef(0);

  const sourceBodyKey = useMemo(() => logBodyCacheKey(body), [body]);
  const effectiveBody = loadedBody && loadedBody.bodyRef && loadedBody.bodyRef === body?.bodyRef
    ? loadedBody
    : body;
  const bodyKey = useMemo(
    () => effectiveBody === body ? sourceBodyKey : logBodyCacheKey(effectiveBody),
    [body, effectiveBody, sourceBodyKey]
  );
  const bodyView = useLogBodyWorkerView(effectiveBody, bodyKey, bodyMode, query);
  const chunkViewActive = chunkView?.bodyKey === sourceBodyKey;
  const toolbarBodyView = fullBodyLoading || fullBodyError
    ? {
        ...bodyView,
        error: fullBodyError || bodyView.error,
        loading: fullBodyLoading || bodyView.loading,
        mode: fullBodyLoading ? "full" as const : bodyView.mode
      }
    : bodyView;
  const displayedToolbarBodyView = chunkViewActive
    ? {
        ...toolbarBodyView,
        error: chunkView.error || toolbarBodyView.error,
        loading: chunkView.loading,
        mode: "full" as const,
        preview: false
      }
    : toolbarBodyView;

  const formatted = bodyView.text;
  const visible = bodyView.visible;
  const comparison = useMemo(() => side === "request" ? compareRequestHeaders(headers ?? {}, finalSnapshot) : undefined,
    [side, headers, finalSnapshot]);
  const headerRows = useMemo(() => side === "response" ? networkHeaderRows(headers ?? {}) : [], [side, headers]);
  const filteredHeaderRows = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return headerRows;
    return headerRows.filter(([key, value]) =>
      key.toLowerCase().includes(normalized) || value.toLowerCase().includes(normalized)
    );
  }, [headerRows, query]);
  const [expandedJsonPaths, setExpandedJsonPaths] = useState<Set<string>>(() => createInitialVisibleJsonPaths(bodyView, side));
  const showJsonTree = bodyView.json !== undefined && query.trim() === "" && !preferTextBody;
  const canToggleJsonText = selectedTab === "body" && displayedToolbarBodyView.json !== undefined && query.trim() === "";

  useEffect(() => {
    fullBodyLoadIdRef.current += 1;
    setLoadedBody(undefined);
    setChunkView(undefined);
    setFullBodyLoading(false);
    setFullBodyError("");
    setPreferTextBody(false);
    setBodyMode("preview");
    return () => {
      fullBodyLoadIdRef.current += 1;
    };
  }, [sourceBodyKey]);

  useEffect(() => {
    setExpandedJsonPaths(createInitialVisibleJsonPaths(bodyView, side));
  }, [bodyView.bodyKey, bodyView.json, bodyView.text, side]);

  useEffect(() => {
    if (!fullscreenOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFullscreenOpen(false);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [fullscreenOpen]);

  const toggleJsonPath = useCallback((path: string) => {
    setExpandedJsonPaths((current) => {
      const next = new Set(current);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  async function loadBodyChunk(offset: number) {
    if (!effectiveBody?.bodyRef || !window.miwu?.getRequestLogBodyChunk) {
      setBodyMode("full");
      return;
    }
    const loadId = fullBodyLoadIdRef.current + 1;
    fullBodyLoadIdRef.current = loadId;
    setBodyMode("full");
    setChunkView((current) => ({
      bodyKey: sourceBodyKey,
      chunk: current?.bodyKey === sourceBodyKey ? current.chunk : undefined,
      error: "",
      loading: true,
      previousOffsets: nextChunkPreviousOffsets(current, sourceBodyKey, offset)
    }));
    try {
      const chunk = await window.miwu.getRequestLogBodyChunk({
        id: requestLogId,
        length: 1024 * 1024,
        offset,
        side
      });
      if (fullBodyLoadIdRef.current !== loadId) {
        return;
      }
      if (!chunk) {
        throw new Error(t("Request log body is not available."));
      }
      setChunkView({
        bodyKey: sourceBodyKey,
        chunk,
        error: "",
        loading: false,
        previousOffsets: nextChunkPreviousOffsets(chunkView, sourceBodyKey, offset)
      });
    } catch (error) {
      if (fullBodyLoadIdRef.current === loadId) {
        setChunkView((current) => ({
          bodyKey: sourceBodyKey,
          chunk: current?.bodyKey === sourceBodyKey ? current.chunk : undefined,
          error: error instanceof Error ? error.message : String(error),
          loading: false,
          previousOffsets: current?.bodyKey === sourceBodyKey ? current.previousOffsets : []
        }));
      }
    }
  }

  async function loadInlineFullBody() {
    if (!effectiveBody?.bodyRef || !window.miwu?.getRequestLogBodyChunk) {
      return;
    }
    const loadId = fullBodyLoadIdRef.current + 1;
    fullBodyLoadIdRef.current = loadId;
    setFullBodyLoading(true);
    setFullBodyError("");
    try {
      const chunks: string[] = [];
      let offset = 0;
      let lastChunk: RequestLogBodyChunk | undefined;
      while (fullBodyLoadIdRef.current === loadId) {
        const chunk = await window.miwu.getRequestLogBodyChunk({
          id: requestLogId,
          length: 1024 * 1024,
          offset,
          side
        });
        if (fullBodyLoadIdRef.current !== loadId) {
          return;
        }
        if (!chunk) {
          throw new Error(t("Request log body is not available."));
        }
        if (offset + chunk.length > logBodyFullTextLimit || chunk.sizeBytes > logBodyFullTextLimit) {
          await loadBodyChunk(0);
          return;
        }
        chunks.push(chunk.text);
        lastChunk = chunk;
        if (chunk.eof) {
          break;
        }
        offset = chunk.nextOffset ?? offset + chunk.length;
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      }
      if (fullBodyLoadIdRef.current !== loadId) return;
      setLoadedBody({
        ...effectiveBody,
        ...(lastChunk?.bodyRef ? { bodyRef: lastChunk.bodyRef } : {}),
        contentType: lastChunk?.contentType ?? effectiveBody.contentType,
        encoding: lastChunk?.encoding ?? effectiveBody.encoding,
        preview: false,
        sizeBytes: lastChunk?.sizeBytes ?? effectiveBody.sizeBytes,
        text: chunks.join(""),
        truncated: Boolean(lastChunk?.truncated)
      });
      setBodyMode("full");
    } catch (error) {
      if (fullBodyLoadIdRef.current === loadId) {
        setFullBodyError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (fullBodyLoadIdRef.current === loadId) setFullBodyLoading(false);
    }
  }

  useEffect(() => {
    if (
      !effectiveBody?.bodyRef ||
      (!effectiveBody.preview && effectiveBody.text.length <= logBodyFullTextLimit) ||
      loadedBody ||
      fullBodyLoading ||
      fullBodyError ||
      bodyMode !== "preview"
    ) {
      return;
    }
    if (effectiveBody.sizeBytes <= logBodyAutoLoadJsonBytes && isJsonLikeLogBody(effectiveBody)) {
      void loadInlineFullBody();
      return;
    }
    if (!chunkViewActive && !chunkView?.loading) {
      void loadBodyChunk(0);
    }
  }, [bodyMode, chunkView, chunkViewActive, effectiveBody, fullBodyError, fullBodyLoading, loadedBody]);

  const displayedCopyText = selectedTab === "header"
    ? headerRows.map(([k, v]) => `${k}: ${v}`).join("\n")
    : chunkViewActive
      ? chunkView.chunk?.text ?? ""
      : formatted;
  const displayedVisible = chunkViewActive
    ? filterStaticLogBodyText(chunkView.chunk?.text ?? "", query)
    : visible;
  const tabs = (
    <DiagnosticsSegmentedSwitch
      aria-label={title}
      onChange={setSelectedTab}
      options={[
        { label: t("body"), value: "body" as const },
        { count: comparison?.rows.length ?? headerRows.length,
          label: t(comparison ? "Compare headers" : "header"), value: "header" as const }
      ]}
      size="xs"
      value={selectedTab}
    />
  );
  if (selectedTab === "header" && comparison) {
    return <RequestHeaderComparison comparison={comparison} tabs={tabs} websocket={websocket} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Single consolidated payload toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/70 bg-card px-3 py-1.5">
        {tabs}

        <DiagnosticsSearchInput
          aria-label={`${t("Filter")} ${title}`}
          className="min-w-[120px] flex-1"
          onChange={setQuery}
          placeholder={t(selectedTab === "header" ? "Filter headers" : "筛选 JSON...")}
          size="xs"
          value={query}
        />

        <div className="flex shrink-0 items-center gap-1.5">
          {selectedTab === "body" && displayedToolbarBodyView.loading ? (
            <span className="text-[10px] text-muted-foreground">{t("Loading")}</span>
          ) : null}
          {selectedTab === "body" && displayedToolbarBodyView.sourceSizeBytes > 0 ? (
            <span className="hidden font-mono text-[10px] text-muted-foreground sm:inline">
              {formatBytes(displayedToolbarBodyView.sourceSizeBytes)}
            </span>
          ) : null}
          {selectedTab === "body" && effectiveBody?.truncated ? (
            <Badge className="px-1.5 py-0 text-[10px]" variant="warning">{t("truncated")}</Badge>
          ) : null}
          {canToggleJsonText ? (
            <Button
              className="h-6 rounded-sm px-2 text-[11px]"
              onClick={() => setPreferTextBody((current) => !current)}
              size="sm"
              type="button"
              variant="outline"
            >
              {preferTextBody ? "JSON" : t("Text")}
            </Button>
          ) : null}
          <DiagnosticsCopyButton
            aria-label={`${t("Copy")} ${title}`}
            size="xs"
            text={displayedCopyText}
            title={t("复制")}
          />
          {selectedTab === "body" ? (
            <Tooltip content={t("Open fullscreen JSON viewer")}>
              <Button
                aria-label={t("Open fullscreen JSON viewer")}
                className="h-6 w-6 rounded-sm"
                onClick={() => setFullscreenOpen(true)}
                size="iconSm"
                type="button"
                variant="outline"
              >
                <Maximize2 className="h-3 w-3" />
              </Button>
            </Tooltip>
          ) : null}
        </div>
      </div>

      {selectedTab === "body" && displayedToolbarBodyView.error ? (
        <DiagnosticsAlertBanner className="rounded-none border-x-0 border-t-0 py-1.5 text-[11px]" variant="error">
          {displayedToolbarBodyView.error}
        </DiagnosticsAlertBanner>
      ) : null}

      {/* Content with micro-transition on Body <-> Headers */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <DiagnosticsTabMotion tabKey={selectedTab}>
          {selectedTab === "body" ? (
            chunkViewActive ? (
              <LogBodyChunkContent chunkView={chunkView} onLoadChunk={loadBodyChunk} query={query} visible={displayedVisible} />
            ) : (
              <LogJsonBodyContent
                expandedJsonPaths={expandedJsonPaths}
                onToggleJsonPath={toggleJsonPath}
                showJsonTree={showJsonTree}
                value={bodyView.json}
                visible={visible}
              />
            )
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              <NetworkKeyValueTable emptyLabel={headerEmptyLabel} rows={filteredHeaderRows} />
            </div>
          )}
        </DiagnosticsTabMotion>
      </div>

      <AnimatePresence>
        {fullscreenOpen ? (
          <LogJsonFullscreenViewer
            body={effectiveBody}
            bodyView={displayedToolbarBodyView}
            chunkView={chunkViewActive ? chunkView : undefined}
            copyLabel={`${t("Copy")} ${title} ${t("body")}`}
            copyText={displayedCopyText}
            expandedJsonPaths={expandedJsonPaths}
            key="log-json-fullscreen"
            onClose={() => setFullscreenOpen(false)}
            onLoadChunk={loadBodyChunk}
            onQueryChange={setQuery}
            onToggleJsonPath={toggleJsonPath}
            onToggleTextBody={() => setPreferTextBody((current) => !current)}
            preferTextBody={preferTextBody}
            query={query}
            showJsonTree={showJsonTree}
            subtitle={subtitle}
            title={title}
            value={bodyView.json}
            visible={displayedVisible}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
});

const LogJsonBodyContent = memo(function LogJsonBodyContent({
  expandedJsonPaths,
  onToggleJsonPath,
  showJsonTree,
  value,
  visible
}: {
  expandedJsonPaths: Set<string>;
  onToggleJsonPath: (path: string) => void;
  showJsonTree: boolean;
  value: unknown;
  visible: string;
}) {
  return showJsonTree ? (
    <DiagnosticsJsonTree expandedPaths={expandedJsonPaths} onToggle={onToggleJsonPath} value={value} />
  ) : (
    <pre className="network-code min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-3.5 font-mono text-[11px] leading-[1.6]">
      {visible}
    </pre>
  );
});

function LogBodyChunkContent({
  chunkView,
  onLoadChunk,
  query,
  visible
}: {
  chunkView: LogBodyChunkPanelView;
  onLoadChunk: (offset: number) => void | Promise<void>;
  query: string;
  visible: string;
}) {
  const t = useAppText();
  const chunk = chunkView.chunk;
  const previousOffset = chunkView.previousOffsets.at(-1) ?? Math.max(0, (chunk?.offset ?? 0) - 1024 * 1024);
  const hasPrevious = Boolean(chunk && (chunkView.previousOffsets.length > 0 || chunk.offset > 0));
  const hasNext = Boolean(chunk && !chunk.eof && chunk.nextOffset !== undefined);
  const rangeLabel = chunk
    ? `${formatBytes(chunk.offset)}-${formatBytes(chunk.offset + chunk.length)} / ${formatBytes(chunk.sizeBytes)}`
    : "";
  const content = chunkView.loading && !chunk
    ? t("Loading full payload...")
    : chunkView.error && !chunk
      ? chunkView.error
      : visible || (query.trim() ? "No matching lines" : "");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-8 shrink-0 items-center gap-2 border-b border-border/70 bg-surface-subtle/60 px-3 py-1">
        <Button
          aria-label={t("Previous")}
          className="h-6 w-6 rounded-sm"
          disabled={!hasPrevious || chunkView.loading}
          onClick={() => void onLoadChunk(previousOffset)}
          size="iconSm"
          title={t("Previous")}
          type="button"
          variant="outline"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>
        <Button
          aria-label={t("Next")}
          className="h-6 w-6 rounded-sm"
          disabled={!hasNext || chunkView.loading}
          onClick={() => chunk?.nextOffset !== undefined && void onLoadChunk(chunk.nextOffset)}
          size="iconSm"
          title={t("Next")}
          type="button"
          variant="outline"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
        {rangeLabel ? <span className="truncate font-mono text-[11px] text-muted-foreground">{rangeLabel}</span> : null}
        {chunkView.loading ? <span className="shrink-0 text-[11px] text-muted-foreground">{t("Loading full payload...")}</span> : null}
        {chunkView.error ? <span className="network-error-box shrink-0 rounded px-2 py-0.5 text-[11px]">{chunkView.error}</span> : null}
      </div>
      <pre className="network-code min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-3.5 font-mono text-[11px] leading-[1.6]">
        {content}
      </pre>
    </div>
  );
}

function LogJsonFullscreenViewer({
  body,
  bodyView,
  chunkView,
  copyLabel,
  copyText,
  expandedJsonPaths,
  onClose,
  onLoadChunk,
  onQueryChange,
  onToggleJsonPath,
  onToggleTextBody,
  preferTextBody,
  query,
  showJsonTree,
  subtitle,
  title,
  value,
  visible
}: {
  body?: RequestLogBody;
  bodyView: LogBodyPanelView;
  chunkView?: LogBodyChunkPanelView;
  copyLabel: string;
  copyText: string;
  expandedJsonPaths: Set<string>;
  onClose: () => void;
  onLoadChunk: (offset: number) => void | Promise<void>;
  onQueryChange: (value: string) => void;
  onToggleJsonPath: (path: string) => void;
  onToggleTextBody: () => void;
  preferTextBody: boolean;
  query: string;
  showJsonTree: boolean;
  subtitle?: string;
  title: string;
  value: unknown;
  visible: string;
}) {
  const t = useAppText();
  const reduced = useReducedMotion();
  const canToggleJsonText = bodyView.json !== undefined && query.trim() === "";

  return (
    <motion.div
      {...backdropMotion(reduced)}
      aria-label={`${title} ${t("Fullscreen JSON viewer")}`}
      aria-modal="true"
      className="network-json-fullscreen fixed inset-0 z-[100] flex min-h-0"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
    >
      <motion.div
        {...dialogMotion(reduced, 0)}
        className="network-json-fullscreen-panel flex min-h-0 flex-1 flex-col overflow-hidden border"
      >
        <div className="network-json-fullscreen-header flex h-12 min-w-0 shrink-0 items-center gap-3 border-b px-4">
          <span className="network-pane-title min-w-0 truncate text-[14px] font-semibold">{title}</span>
          {subtitle ? <span className="font-mono text-[12px] text-muted-foreground">{subtitle}</span> : null}
          <DiagnosticsSearchInput
            aria-label={`${t("Filter")} ${title} JSON`}
            className="ml-2 max-w-[320px] flex-1"
            onChange={onQueryChange}
            placeholder={t("筛选 JSON...")}
            value={query}
          />
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {bodyView.sourceSizeBytes > 0 ? (
              <span className="font-mono text-[11px] text-muted-foreground">{formatBytes(bodyView.sourceSizeBytes)}</span>
            ) : null}
            {body?.truncated ? <Badge variant="warning">{t("truncated")}</Badge> : null}
            {canToggleJsonText ? (
              <Button
                className="h-7 rounded-md px-2.5 text-[11px]"
                onClick={onToggleTextBody}
                size="sm"
                type="button"
                variant="outline"
              >
                {preferTextBody ? "JSON" : t("Text")}
              </Button>
            ) : null}
            <DiagnosticsCopyButton
              aria-label={copyLabel}
              size="sm"
              text={copyText}
              title={t("复制")}
            />
            <Tooltip content={t("Close")}>
              <Button
                aria-label={t("Close fullscreen JSON viewer")}
                className="h-7 w-7 rounded-md"
                onClick={onClose}
                size="iconSm"
                type="button"
                variant="outline"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </Tooltip>
          </div>
        </div>
        <div className="network-json-fullscreen-body flex min-h-0 flex-1 flex-col">
          {chunkView ? (
            <LogBodyChunkContent chunkView={chunkView} onLoadChunk={onLoadChunk} query={query} visible={visible} />
          ) : (
            <LogJsonBodyContent
              expandedJsonPaths={expandedJsonPaths}
              onToggleJsonPath={onToggleJsonPath}
              showJsonTree={showJsonTree}
              value={value}
              visible={visible}
            />
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

function logBodyCacheKey(body: RequestLogBody | undefined): string {
  if (!body) {
    return "missing";
  }
  const text = body.text ?? "";
  return [
    body.bodyRef ?? "",
    body.encoding ?? "",
    body.contentType ?? "",
    body.sizeBytes,
    body.preview ? "preview" : "full",
    body.truncated ? "truncated" : "complete",
    text.length,
    text.slice(0, 96),
    text.slice(-96)
  ].join("\u001f");
}

function isJsonLikeLogBody(body: RequestLogBody | undefined): boolean {
  if (!body || body.encoding === "base64") {
    return false;
  }
  const contentType = body.contentType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (contentType === "application/json" || contentType.endsWith("+json")) {
    return true;
  }
  const first = body.text.trimStart().charAt(0);
  return first === "{" || first === "[";
}

function nextChunkPreviousOffsets(
  current: LogBodyChunkPanelView | undefined,
  bodyKey: string,
  nextOffset: number
): number[] {
  if (!current || current.bodyKey !== bodyKey || !current.chunk) {
    return [];
  }
  if (nextOffset > current.chunk.offset) {
    return [...current.previousOffsets, current.chunk.offset];
  }
  if (nextOffset < current.chunk.offset) {
    return current.previousOffsets.slice(0, -1);
  }
  return current.previousOffsets;
}

export function createInitialVisibleJsonPaths(bodyView: FormattedLogBody, side?: "request" | "response"): Set<string> {
  if (!isJsonContainer(bodyView.json)) {
    return new Set();
  }
  if (side === "request") {
    return new Set(["$"]);
  }
  if (
    bodyView.text.length > logJsonAutoExpandTextLimit ||
    jsonContainerEntryCount(bodyView.json, logJsonAutoExpandEntryLimit + 1) > logJsonAutoExpandEntryLimit
  ) {
    return new Set();
  }
  const paths = new Set(["$"]);
  if (!Array.isArray(bodyView.json) && isJsonContainer(bodyView.json.error)
    && jsonContainerEntryCount(bodyView.json.error, logJsonAutoExpandEntryLimit + 1) <= logJsonAutoExpandEntryLimit) {
    paths.add(jsonChildPath("$", "error"));
  }
  return paths;
}

function NetworkKeyValueTable({ emptyLabel = "No values", rows }: { emptyLabel?: string; rows: Array<[string, string]> }) {
  const t = useAppText();

  if (rows.length === 0) {
    return <div className="network-kv-empty px-4 py-10 text-center text-[12px]">{t(emptyLabel)}</div>;
  }

  return (
    <div className="divide-y divide-border/50">
      <div className="sticky top-0 z-10 grid h-8 grid-cols-[minmax(140px,0.75fr)_minmax(0,1.5fr)] items-center border-b border-border/70 bg-surface-subtle/80 px-3 text-[11px] font-medium text-muted-foreground backdrop-blur">
        <div className="truncate pr-2">{t("Key")}</div>
        <div className="truncate">{t("Value")}</div>
      </div>
      {rows.map(([key, value], index) => (
        <div
          className="grid grid-cols-[minmax(140px,0.75fr)_minmax(0,1.5fr)] items-start px-3 py-2 text-[11px] transition-colors duration-(--ui-duration-feedback) hover:bg-muted/30"
          key={`${key}-${index}`}
        >
          <div className="min-w-0 break-words pr-3 font-mono font-medium text-foreground/85">{key}</div>
          <div className="min-w-0 whitespace-pre-wrap break-words font-mono text-muted-foreground">{value}</div>
        </div>
      ))}
    </div>
  );
}
