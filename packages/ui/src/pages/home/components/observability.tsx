import { SessionTokenPanel } from "./session-token-outline";
import { drawerHeader, DrawerTabs, RightDrawer } from "./right-drawer";
import { drawerSlideMotion } from "@/motion/presets";
import { Tooltip } from "@/components/ui/tooltip";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { memo, useCallback } from "react";
import {
  Activity, ArrowLeft, ChevronsDownUp, ChevronsUpDown, ExternalLink, Layers, Wrench
} from "lucide-react";
import {
  agentAnalysisRangeOptions, AgentAnalysisSessionSelection, AgentAnalysisSnapshot,
  AgentAnalysisTracePayloadFullResult, AgentAnalysisTracePayloadRequest, AgentAnalysisTraceRun,
  agentFilterOptions, AgentFilterValue, agentKindLabel, AgentLogo, agentSelectOption,
  Badge, Button, ChevronRight, cn, compactId,
  DialogHeader, DialogTitle,
  formatBytes, formatCompactLogTime, formatCompactNumber, formatDuration, formatLogDateTime,
  formatPercentFixed, formatUsdCost, LoaderCircle,
  normalizeAgentFilterValue, RequestLogEntry, Select,
  Tabs, TabsList, TabsTrigger, translateOptions, UsageStatsRange, useAppText,
  useEffect, useMemo, useState, X
} from "../shared/index";
import { LogExpandedDetails, MonitorDisabledView } from "./network-logs";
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
  DiagnosticsTabMotion
} from "./diagnostics-primitives";

type AgentSessionDetail = NonNullable<AgentAnalysisSnapshot["selectedSession"]>;
type AgentTraceDetail = AgentSessionDetail["trace"];
type AgentConversationTurn = AgentSessionDetail["conversation"][number];
type AgentConversationItem = NonNullable<AgentConversationTurn["messages"]>[number];
type TracePayloadPreviewValue = NonNullable<NonNullable<AgentAnalysisTraceRun["tool"]>["input"]>;
type AgentSyntheticTrajectoryNodeKind = "tool-result";
type AgentTrajectoryNodeKind = AgentAnalysisTraceRun["kind"] | AgentConversationItem["role"] | AgentSyntheticTrajectoryNodeKind;
type AgentTrajectoryDetailTab = "preview" | "raw";
type AgentSessionDetailTab = "outline" | "requests" | "trace" | "trajectory";
type TrajectoryRoleFilter = "all" | "messages" | "tools";

type AgentTrajectoryNode = {
  children: AgentTrajectoryNode[];
  content: string;
  costUsd?: number;
  createdAt: string;
  durationMs: number;
  error?: string;
  id: string;
  kind: AgentTrajectoryNodeKind;
  model?: string;
  offsetMs: number;
  provider?: string;
  requestId?: string;
  requestLogId?: number;
  run?: AgentAnalysisTraceRun;
  message?: AgentConversationItem;
  sourcePreview?: boolean;
  sourceTruncated?: boolean;
  status: AgentAnalysisTraceRun["status"];
  statusCode?: number;
  stepIndex: number;
  title: string;
  totalTokens: number;
  truncated?: boolean;
  turn?: AgentConversationTurn;
  turnIndex?: number;
};

type AgentTrajectoryVisibleRow = {
  level: number;
  node: AgentTrajectoryNode;
};

const sessionPageSize = 100;
const filterOptions = agentFilterOptions.map(option =>
  option.value === "all" || option.value === "unknown" ? option : agentSelectOption(option.value, option)
);

export function AgentAnalysisView({
  agentFilter,
  outlineWindow,
  enabled = true,
  error,
  loading,
  onEnable,
  onEnableRequestLogs,
  range,
  refreshAnalysis,
  requestLogsEnabled = true,
  selectedSession,
  setAgentFilter,
  setRange,
  setSelectedSession,
  snapshot
}: {
  agentFilter: AgentFilterValue;
  outlineWindow?: number;
  enabled?: boolean;
  error: string;
  loading: boolean;
  onEnable?: () => void;
  onEnableRequestLogs?: () => void;
  range: UsageStatsRange;
  refreshAnalysis: () => void;
  requestLogsEnabled?: boolean;
  selectedSession?: AgentAnalysisSessionSelection;
  setAgentFilter: (value: AgentFilterValue) => void;
  setRange: (range: UsageStatsRange) => void;
  setSelectedSession: (value?: AgentAnalysisSessionSelection) => void;
  snapshot: AgentAnalysisSnapshot;
}) {
  const t = useAppText();
  const reduced = useReducedMotion();
  const [searchQuery, setSearchQuery] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(sessionPageSize);

  useEffect(() => {
    setVisibleLimit(sessionPageSize);
  }, [agentFilter, errorsOnly, range, searchQuery]);

  const sessions = snapshot?.sessions ?? [];
  const errorSessions = useMemo(
    () => sessions.filter((session) => session.errorCount > 0),
    [sessions]
  );
  const sessionsWithErrors = errorSessions.length;

  useEffect(() => {
    if (errorsOnly && sessionsWithErrors === 0) {
      setErrorsOnly(false);
    }
  }, [errorsOnly, sessionsWithErrors]);

  const inSessionDetail = Boolean(selectedSession || snapshot?.selectedSession);
  const query = searchQuery.trim().toLowerCase();
  const searching = !inSessionDetail && query.length > 0;
  const candidates = errorsOnly ? errorSessions : sessions;
  const searchIndex = useMemo(() => searching ? candidates.map((session) => [
    session.id,
    session.title,
    session.agent,
    session.client,
    ...session.models,
    ...session.providers,
    ...session.topTools.map((item) => item.name)
  ].join(" ").toLowerCase()) : undefined, [candidates, searching]);
  const filteredSessions = useMemo(() => searchIndex
    ? candidates.filter((_, index) => searchIndex[index].includes(query))
    : candidates, [candidates, query, searchIndex]);

  // Allow Escape to return to sessions list when no dialog is open
  useEffect(() => {
    if (!inSessionDetail) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector("[data-ui-dialog-root], .network-json-fullscreen")) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      setSelectedSession(undefined);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [inSessionDetail, setSelectedSession]);

  if (!enabled) {
    return (
      <MonitorDisabledView
        actionLabel="Enable request logs"
        description="Enable request logs to analyze agent sessions, call chains, and tool trajectories."
        icon={<Activity className="h-7 w-7" />}
        onEnable={onEnable}
        title="Request logs are off"
      />
    );
  }

  const hasSummaryData = snapshot.scannedRequestCount > 0 || snapshot.totals.requestCount > 0;
  // Compact timestamps switch format at local midnight, even when the snapshot is unchanged.
  const today = new Date().setHours(0, 0, 0, 0);
  const {
    sessionCount: totalSessions,
    requestCount: totalRequests,
    toolCallCount: totalTools,
    subagentCallCount: totalSubagents,
    errorCount: totalErrors,
    costUsd: totalCost,
    totalTokens,
    cacheRatio: effectiveCacheRatio,
    avgDurationMs: effectiveAvgDuration
  } = snapshot.totals;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <AnimatePresence initial={false} mode="wait">
        {inSessionDetail ? (
          <motion.div
            {...drawerSlideMotion(reduced, "right")}
            className="flex h-full min-h-0 min-w-0 flex-col"
            key={`session-detail:${selectedSession?.id ?? snapshot.selectedSession?.session.id ?? "active"}`}
          >
            <AgentSessionWorkspace
              clearSession={() => setSelectedSession(undefined)}
              detail={snapshot.selectedSession}
              outlineWindow={outlineWindow}
              error={error}
              loading={loading}
              onEnableRequestLogs={onEnableRequestLogs}
              onRefresh={refreshAnalysis}
              requestLogsEnabled={requestLogsEnabled}
              requestScanLimit={snapshot.requestScanLimit}
              requestScanTruncated={snapshot.requestScanTruncated}
              selectedSession={selectedSession}
            />
          </motion.div>
        ) : (
          <motion.div
            {...drawerSlideMotion(reduced, "left")}
            className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-card"
            key="sessions-list"
          >
            {/* Control toolbar */}
            <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-border/80 bg-surface-subtle/60 px-3 py-2">
              <DiagnosticsSearchInput
                aria-label={t("Search")}
                className="min-w-[160px] flex-1"
                onChange={setSearchQuery}
                placeholder={t("Search sessions, models, tools")}
                value={searchQuery}
              />

              {sessionsWithErrors > 0 ? (
                <Button
                  aria-pressed={errorsOnly}
                  className={cn(
                    "h-7 shrink-0 gap-1.5 rounded-md px-2.5 text-[11px]",
                    errorsOnly && "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive"
                  )}
                  onClick={() => setErrorsOnly((current) => !current)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
                  <span>{t("Errors")}</span>
                  <span className="font-mono text-[10px]">{sessionsWithErrors}</span>
                </Button>
              ) : null}

              <Select
                aria-label={t("Filter agent")}
                className="h-7 w-[144px] shrink-0 px-2 text-[12px]"
                onValueChange={(value) => setAgentFilter(normalizeAgentFilterValue(value))}
                options={translateOptions(filterOptions, t)}
                value={agentFilter}
              />

              <DiagnosticsSegmentedSwitch
                aria-label={t("Range")}
                onChange={setRange}
                options={agentAnalysisRangeOptions.map((option) => ({
                  label: t(option.label),
                  value: option.value
                }))}
                value={range}
              />

              <DiagnosticsRefreshButton
                aria-label={t("Refresh observability")}
                loading={loading}
                onClick={refreshAnalysis}
                title={t("Refresh observability")}
              />
            </div>

            {/* Error & Truncation Notices */}
            <AnimatePresence initial={false}>
              {error ? (
                <DiagnosticsAlertBanner className="mx-3 mt-2.5" key="obs-error" variant="error">
                  {error}
                </DiagnosticsAlertBanner>
              ) : null}
              {snapshot.hasArchivedRequests ? (
                <DiagnosticsAlertBanner className="mx-3 mt-2.5" key="obs-history" variant="info">
                  {t("Older requests include metadata only. Bodies, tool details and full logs expire daily.")}
                </DiagnosticsAlertBanner>
              ) : null}
              {snapshot.requestScanTruncated ? (
                <DiagnosticsAlertBanner className="mx-3 mt-2.5" key="obs-truncated" variant="warning">
                  {t("Analysis is limited to the newest")} {formatCompactNumber(snapshot.requestScanLimit)} {t("requests in the selected range.")}
                </DiagnosticsAlertBanner>
              ) : null}
            </AnimatePresence>

            {/* Level 1: Compact Telemetry Summary Strip */}
            {hasSummaryData ? (
              <DiagnosticsKpiStrip columns={5}>
                <DiagnosticsKpiCell
                  label={t("Sessions")}
                  sub={`${formatCompactNumber(totalRequests)} ${t("Requests")}`}
                  value={formatCompactNumber(totalSessions)}
                />
                <DiagnosticsKpiCell
                  label={t("Tools")}
                  sub={totalSubagents > 0 ? `${formatCompactNumber(totalSubagents)} ${t("Subagents")}` : undefined}
                  value={formatCompactNumber(totalTools)}
                />
                <DiagnosticsKpiCell
                  label={t("Cache rate")}
                  sub={totalTokens > 0 ? `${formatCompactNumber(totalTokens)} ${t("Token")}` : undefined}
                  value={formatPercentFixed(effectiveCacheRatio)}
                />
                <DiagnosticsKpiCell
                  accent={totalErrors > 0 ? "danger" : undefined}
                  label={t("Duration")}
                  sub={totalErrors > 0
                    ? `${formatCompactNumber(totalErrors)} ${t("Errors")}`
                    : snapshot.totals.p95DurationMs > 0
                      ? `P95 ${formatDuration(snapshot.totals.p95DurationMs)}`
                      : undefined}
                  value={formatDuration(effectiveAvgDuration)}
                />
                <DiagnosticsKpiCell
                  className="col-span-2 sm:col-span-1"
                  label={t("Cost")}
                  value={formatUsdCost(totalCost)}
                />
              </DiagnosticsKpiStrip>
            ) : null}

            {/* Level 2: Clean 6-Column Zero-Horizontal-Scroll Sessions List */}
            <div className="min-h-0 flex-1 overflow-auto">
              {sessions.length === 0 ? (
                loading ? (
                  <DiagnosticsSkeletonRows label={t("Loading")} rows={6} variant="sessions" />
                ) : (
                  <DiagnosticsEmptyState
                    className="h-[260px]"
                    icon={<Activity className="h-5 w-5" />}
                    title={t("No session activity")}
                  />
                )
              ) : filteredSessions.length === 0 ? (
                <DiagnosticsEmptyState
                  action={(
                    <Button
                      onClick={() => {
                        setSearchQuery("");
                        setErrorsOnly(false);
                      }}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      {t("Clear filters")}
                    </Button>
                  )}
                  className="h-[220px]"
                  title={t("No matching events")}
                />
              ) : (
                <div className="min-w-0">
                  <div className="sticky top-0 z-10 hidden h-9 grid-cols-[minmax(190px,1.4fr)_minmax(145px,1.1fr)_minmax(135px,0.95fr)_124px_104px_92px] items-center gap-2 border-b border-border/80 bg-surface-subtle/90 px-3.5 text-[11px] font-medium text-muted-foreground backdrop-blur md:grid">
                    <div className="min-w-[64px] whitespace-nowrap truncate">{t("Session")}</div>
                    <div className="min-w-[64px] whitespace-nowrap truncate">{t("Models")}</div>
                    <div className="min-w-[64px] whitespace-nowrap truncate">{t("Requests")} / {t("Tools")}</div>
                    <div className="min-w-[64px] whitespace-nowrap truncate text-right">{t("Cache rate")}</div>
                    <div className="min-w-[64px] whitespace-nowrap truncate text-right">{t("Duration")}</div>
                    <div className="min-w-[64px] whitespace-nowrap truncate text-right">{t("Cost")}</div>
                  </div>
                  <div className="divide-y divide-border/50">
                    {filteredSessions.slice(0, visibleLimit).map((session) => (
                      <SessionListRow
                        key={`${session.agent}:${session.id}`}
                        onSelect={setSelectedSession}
                        session={session}
                        today={today}
                      />
                    ))}
                  </div>
                  {filteredSessions.length > visibleLimit ? (
                    <div className="flex justify-center border-t border-border/50 py-2">
                      <Button
                        onClick={() => setVisibleLimit((limit) => limit + sessionPageSize)}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        {t("Load more sessions")} ({visibleLimit} / {filteredSessions.length})
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const SessionListRow = memo(function SessionListRow({
  onSelect,
  session,
  today
}: {
  onSelect: (value: AgentAnalysisSessionSelection) => void;
  session: AgentAnalysisSnapshot["sessions"][number];
  today: number;
}) {
  const t = useAppText();
  const primaryModel = session.models[0] || "-";
  const extraModels = Math.max(0, session.models.length - 1);
  const providersLabel = session.providers.join(", ") || "-";
  const cachePercent = Math.round(Math.max(0, Math.min(1, session.cacheRatio)) * 100);
  const hasErrors = session.errorCount > 0;

  return (
    <Button unstyled
      className={cn(
        "ui-selection-row group grid w-full cursor-pointer grid-cols-1 gap-2 px-3.5 py-2.5 text-left transition-colors duration-(--ui-duration-feedback) hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35 md:grid-cols-[minmax(190px,1.4fr)_minmax(145px,1.1fr)_minmax(135px,0.95fr)_124px_104px_92px] md:items-center",
        hasErrors && "bg-danger/[0.025] hover:bg-danger/[0.055]"
      )}
      onClick={() => onSelect({ agent: session.agent, id: session.id })}
      type="button"
    >
      {/* 1. Session Identity */}
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          className={cn(
            "mt-1.5 h-2 w-2 shrink-0 rounded-full",
            hasErrors ? "bg-danger" : "bg-success"
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <Badge className="shrink-0 px-1.5 py-0 text-[10px]" variant="secondary">
              {session.agent !== "unknown" && <AgentLogo agent={session.agent} className="size-3.5" />}
              {t(agentKindLabel(session.agent))}
            </Badge>
            <span className="min-w-0 truncate text-[12px] font-medium text-foreground" title={[session.title, session.id].filter(Boolean).join("\n")}>
              {session.title || compactId(session.id)}
            </span>
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="font-mono tabular-nums" title={formatLogDateTime(session.lastSeenAt)}>
              {formatCompactLogTime(session.lastSeenAt, new Date(today))}
            </span>
            {session.client && session.client.toLowerCase() !== session.agent.toLowerCase() ? (
              <span className="truncate">· {session.client}</span>
            ) : null}
          </div>
        </div>
      </div>

      {/* 2. Models & Providers */}
      <div className="min-w-0 pl-4 md:pl-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-[12px] font-medium text-foreground" title={session.models.join(", ")}>
            {primaryModel}
          </span>
          {extraModels > 0 ? (
            <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[9px] font-medium text-muted-foreground">
              +{extraModels}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 truncate text-[10px] text-muted-foreground" title={providersLabel}>
          {providersLabel}
        </div>
      </div>

      {/* 3. Activity: Requests · Tools · Subagents */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 pl-4 text-[11px] tabular-nums text-muted-foreground md:pl-0">
        <span className="whitespace-nowrap">
          <strong className="font-mono font-semibold text-foreground">{formatCompactNumber(session.requestCount)}</strong>{" "}
          {t("Requests")}
        </span>
        {session.toolCallCount > 0 ? (
          <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
            <Wrench aria-hidden="true" className="h-3 w-3 opacity-70" />
            <strong className="font-mono font-semibold text-foreground">{formatCompactNumber(session.toolCallCount)}</strong>
          </span>
        ) : null}
        {session.subagentCallCount > 0 ? (
          <span className="inline-flex items-center gap-0.5 whitespace-nowrap" title={t("Subagents")}>
            <Layers aria-hidden="true" className="h-3 w-3 opacity-70" />
            <strong className="font-mono font-semibold text-foreground">{formatCompactNumber(session.subagentCallCount)}</strong>
            <span className="text-[10px]">{t("Subagents")}</span>
          </span>
        ) : null}
      </div>

      {/* 4. Cache Rate & Tokens */}
      <div className="min-w-0 pl-4 md:pl-0 md:text-right">
        <div className="flex items-center gap-2 md:justify-end">
          <div className="h-1.5 w-10 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-success/80 transition-[width] duration-(--ui-duration-morph) ease-(--ui-ease-out)"
              style={{ width: `${cachePercent}%` }}
            />
          </div>
          <span className="font-mono text-[11px] font-medium tabular-nums text-foreground">
            {formatPercentFixed(session.cacheRatio)}
          </span>
        </div>
        <div className="mt-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
          {formatCompactNumber(session.totalTokens)} {t("Token")}
        </div>
      </div>

      {/* 5. Duration & Errors */}
      <div className="min-w-0 pl-4 md:pl-0 md:text-right">
        <div className="font-mono text-[12px] font-medium tabular-nums text-foreground">
          {formatDuration(session.durationMs)}
        </div>
        {hasErrors ? (
          <div className="mt-0.5">
            <span className="inline-flex items-center rounded bg-danger/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-danger">
              {formatCompactNumber(session.errorCount)} {t("Errors")}
            </span>
          </div>
        ) : null}
      </div>

      {/* 6. Cost + Affordance Chevron */}
      <div className="flex items-center justify-between pl-4 md:justify-end md:gap-1.5 md:pl-0">
        <span className="font-mono text-[12px] font-semibold tabular-nums text-foreground">
          {formatUsdCost(session.costUsd)}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50 transition-transform duration-(--ui-duration-feedback) group-hover:translate-x-0.5 group-hover:text-foreground"
        />
      </div>
    </Button>
  );
});

function AgentSessionWorkspace({
  clearSession,
  outlineWindow,
  detail,
  error,
  loading,
  onEnableRequestLogs,
  onRefresh,
  requestLogsEnabled = true,
  requestScanLimit = 0,
  requestScanTruncated = false,
  selectedSession
}: {
  clearSession: () => void;
  outlineWindow?: number;
  detail?: AgentSessionDetail;
  error?: string;
  loading: boolean;
  onEnableRequestLogs?: () => void;
  onRefresh: () => void;
  requestLogsEnabled?: boolean;
  requestScanLimit?: number;
  requestScanTruncated?: boolean;
  selectedSession?: AgentAnalysisSessionSelection;
}) {
  const t = useAppText();
  const [detailTab, setDetailTab] = useState<AgentSessionDetailTab>("trace");
  const [requestLogDialogId, setRequestLogDialogId] = useState<number>();

  const session = detail?.session;
  const sessionId = session?.id ?? selectedSession?.id ?? "";
  const sessionAgent = session?.agent ?? selectedSession?.agent;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-card">
        {/* Top Breadcrumb Bar */}
        <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-surface-subtle/60 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              className="group h-7 gap-1 px-2 text-[12px]"
              onClick={clearSession}
              size="sm"
              type="button"
              variant="ghost"
            >
              <ArrowLeft className="h-3.5 w-3.5 transition-transform duration-(--ui-duration-feedback) group-hover:-translate-x-0.5" />
              <span>{t("Sessions")}</span>
            </Button>
            <span aria-hidden="true" className="text-border">/</span>
            {sessionAgent ? (
              <Badge className="shrink-0 px-1.5 py-0 text-[10px]" variant="secondary">
                {sessionAgent !== "unknown" && <AgentLogo agent={sessionAgent} className="size-3.5" />}
                {t(agentKindLabel(sessionAgent))}
              </Badge>
            ) : null}
            {session?.title && <strong className="max-w-[32vw] truncate text-xs" title={session.title}>{session.title}</strong>}
            {sessionId ? (
              <DiagnosticsCopyButton
                label={compactId(sessionId)}
                text={sessionId}
                title={`${t("Copy")} ${sessionId}`}
              />
            ) : null}
            {session ? (
              <span className="hidden truncate font-mono text-[10px] text-muted-foreground lg:inline">
                {formatCompactLogTime(session.startedAt)} → {formatCompactLogTime(session.lastSeenAt)}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {session?.models.slice(0, 2).map((model) => (
              <Badge className="hidden max-w-[160px] truncate px-2 py-0.5 text-[10px] xl:inline-flex" key={model} variant="outline">
                {model}
              </Badge>
            ))}
            <DiagnosticsRefreshButton
              aria-label={t("Refresh observability")}
              loading={loading}
              onClick={onRefresh}
              title={t("Refresh observability")}
            />
          </div>
        </div>

        <AnimatePresence initial={false}>
          {error ? (
            <DiagnosticsAlertBanner className="mx-3 mt-2.5" key="ws-error" variant="error">
              {error}
            </DiagnosticsAlertBanner>
          ) : null}
          {detail?.requests.some((request) => request.archived) ? (
            <DiagnosticsAlertBanner className="mx-3 mt-2.5" key="ws-history" variant="info">
              {t("Older requests include metadata only. Bodies, tool details and full logs expire daily.")}
            </DiagnosticsAlertBanner>
          ) : null}
          {requestScanTruncated ? (
            <DiagnosticsAlertBanner className="mx-3 mt-2.5" key="ws-truncated" variant="warning">
              {t("Analysis is limited to the newest")} {formatCompactNumber(requestScanLimit)} {t("requests in the selected range.")}
            </DiagnosticsAlertBanner>
          ) : null}
        </AnimatePresence>

        {!detail ? (
          loading ? (
            <div className="min-h-0 flex-1 overflow-auto">
              <DiagnosticsSkeletonRows label={t("Loading session metrics")} rows={5} variant="sessions" />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 items-center justify-center p-6">
              <DiagnosticsEmptyState
                icon={<Activity className="h-5 w-5" />}
                title={t("Session not found or outside the selected range")}
              />
            </div>
          )
        ) : (
          <>
            {/* Session Summary KPI Bar */}
            <DiagnosticsKpiStrip columns={5}>
              <DiagnosticsKpiCell
                accent={detail.session.errorCount > 0 ? "danger" : undefined}
                label={t("Duration")}
                sub={detail.session.errorCount > 0
                  ? `${formatCompactNumber(detail.session.errorCount)} ${t("Errors")}`
                  : `${formatCompactNumber(detail.session.requestCount)} ${t("Requests")}`}
                value={formatDuration(detail.session.durationMs)}
              />
              <DiagnosticsKpiCell
                label={t("Tools")}
                sub={`${formatCompactNumber(detail.session.subagentCallCount)} ${t("Subagents")}`}
                value={formatCompactNumber(detail.session.toolCallCount)}
              />
              <DiagnosticsKpiCell
                label={t("Cache rate")}
                sub={`${formatCompactNumber(detail.session.cacheReadTokens)} ${t("Cache")}`}
                value={formatPercentFixed(detail.session.cacheRatio)}
              />
              <DiagnosticsKpiCell
                label={t("Token")}
                sub={`${formatCompactNumber(detail.session.inputTokens)} ${t("入")} · ${formatCompactNumber(detail.session.outputTokens)} ${t("出")}`}
                value={formatCompactNumber(detail.session.totalTokens)}
              />
              <DiagnosticsKpiCell
                className="col-span-2 sm:col-span-1"
                label={t("Cost")}
                sub={detail.session.providers.join(", ") || undefined}
                value={formatUsdCost(detail.session.costUsd)}
              />
            </DiagnosticsKpiStrip>

            {/* Session Detail Tabs (with sliding indicator) */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-surface-subtle/40 px-3.5 py-1.5">
              <Tabs
                className="inline-flex max-w-full overflow-x-auto"
                onValueChange={(value) => setDetailTab(value as AgentSessionDetailTab)}
                value={detailTab}
              >
                <TabsList aria-label={t("Trace Detail")}>
                  <TabsTrigger className="h-6 gap-1.5 px-2.5 text-[11px]" value="trace">
                    <span>{t("Call chain")}</span>
                    <span className="font-mono text-[10px] opacity-65">{detail.trace.runCount}</span>
                  </TabsTrigger>
                  <TabsTrigger className="h-6 gap-1.5 px-2.5 text-[11px]" value="trajectory">
                    <span>{t("Session Trajectory")}</span>
                    <span className="font-mono text-[10px] opacity-65">{detail.conversation.length}</span>
                  </TabsTrigger>
                  <TabsTrigger className="h-6 gap-1.5 px-2.5 text-[11px]" value="requests">
                    <span>{t("Session Records")}</span>
                    <span className="font-mono text-[10px] opacity-65">{detail.requests.length}</span>
                  </TabsTrigger>
                  <TabsTrigger className="h-6 px-2.5 text-[11px]" value="outline">{t("Token distribution")}</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {/* Active Panel with smooth crossfade */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <DiagnosticsTabMotion tabKey={detailTab}>
                {detailTab === "outline" && <SessionTokenPanel usage={detail.totals} configuredWindow={outlineWindow} outline={detail.tokenOutline} />}
                {detailTab === "trace" ? (
                  <AgentTraceWaterfall
                    onOpenRequestLog={setRequestLogDialogId}
                    trace={detail.trace}
                  />
                ) : null}
                {detailTab === "trajectory" ? (
                  <AgentSessionTrajectoryPanel detail={detail} />
                ) : null}
                {detailTab === "requests" ? (
                  <AgentSessionRequestsPanel
                    detail={detail}
                    onOpenRequestLog={setRequestLogDialogId}
                    today={new Date().setHours(0, 0, 0, 0)}
                  />
                ) : null}
              </DiagnosticsTabMotion>
            </div>
          </>
        )}
      </div>

      <AnimatePresence>
        {typeof requestLogDialogId === "number" ? (
          <AgentSessionRequestLogDialog
            onClose={() => setRequestLogDialogId(undefined)}
            onEnableRequestLogs={onEnableRequestLogs}
            requestLogId={requestLogDialogId}
            requestLogsEnabled={requestLogsEnabled}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab 1: Call Chain Waterfall + Run Inspector Drawer                         */
/* -------------------------------------------------------------------------- */

const AgentTraceWaterfall = memo(function AgentTraceWaterfall({
  onOpenRequestLog,
  trace
}: {
  onOpenRequestLog: (requestLogId: number) => void;
  trace: AgentTraceDetail;
}) {
  const t = useAppText();
  const durationMs = Math.max(trace.durationMs, 1);
  const runs = useMemo(() => [...trace.runs].sort(compareTraceRunsByTime), [trace.runs]);
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const selectedRun = runs.find(run => run.id === selectedRunId);
  const closeRun = () => setSelectedRunId(undefined);

  if (runs.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <DiagnosticsEmptyState title={t("No trace runs")} />
      </div>
    );
  }

  return (
    <>
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="sticky top-0 z-10 grid h-8 grid-cols-[minmax(180px,1.3fr)_minmax(140px,1fr)_78px_72px] items-center gap-2 border-b border-border/70 bg-surface-subtle/90 px-3 text-[11px] font-medium text-muted-foreground backdrop-blur">
          <div className="min-w-[64px] whitespace-nowrap truncate">{t("Run")}</div>
          <div className="min-w-[64px] whitespace-nowrap truncate">{t("Timeline")}</div>
          <div className="min-w-[64px] whitespace-nowrap truncate text-right">{t("Duration")}</div>
          <div className="min-w-[64px] whitespace-nowrap truncate text-right">{t("Cost")}</div>
        </div>
        <div className="divide-y divide-border/40">
          {runs.map((run, index) => (
            <TraceRunRow
              durationMs={durationMs}
              index={index}
              key={run.id}
              onSelect={setSelectedRunId}
              run={run}
              selected={selectedRun?.id === run.id}
            />
          ))}
        </div>
      </div>

      <AnimatePresence>
        {selectedRun ? (
          <RightDrawer key={selectedRun.id} label={selectedRun.name} onClose={closeRun}>
            <TraceRunInspector onClose={closeRun} onOpenRequestLog={onOpenRequestLog} run={selectedRun} />
          </RightDrawer>
        ) : null}
      </AnimatePresence>
    </>
  );
});

const TraceRunRow = memo(function TraceRunRow({
  durationMs,
  index,
  onSelect,
  run,
  selected
}: {
  durationMs: number;
  index: number;
  onSelect: (id: string) => void;
  run: AgentAnalysisTraceRun;
  selected: boolean;
}) {
  const t = useAppText();
  return (
    <Button unstyled
      aria-haspopup="dialog"
      aria-expanded={selected}
      className={cn(
        "ui-selection-row grid w-full cursor-pointer grid-cols-[minmax(180px,1.3fr)_minmax(140px,1fr)_78px_72px] items-center gap-2 px-3 py-2 text-left text-[11px] transition-colors duration-(--ui-duration-feedback) hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35",
        run.status === "error" && "bg-danger/[0.04] hover:bg-danger/[0.08]",
        run.status === "partial" && "bg-warning/[0.04] hover:bg-warning/[0.08]",
        selected && "bg-primary/[0.07] hover:bg-primary/[0.09]"
      )}
      data-selected={selected ? "true" : undefined}
      onClick={() => onSelect(run.id)}
      type="button"
    >
      {/* Run Name + Depth */}
      <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: `${Math.min(run.depth, 6) * 14}px` }}>
        <span className={cn("h-2 w-2 shrink-0 rounded-full", traceRunDotClass(run))} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-foreground" title={run.name}>{run.name}</div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="font-mono uppercase">{t(traceRunKindLabel(run.kind))}</span>
            {run.status !== "success" ? (
              <Badge className={cn("border px-1 py-0 text-[9px] leading-3.5", traceRunStatusBadgeClass(run.status))} variant="outline">
                {t(traceRunStatusLabel(run.status))}
              </Badge>
            ) : null}
            {run.totalTokens > 0 ? (
              <span className="truncate font-mono">{formatCompactNumber(run.totalTokens)} tok</span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Proportional Animated Gantt Bar */}
      <div className="min-w-0">
        <div className="relative h-4 w-full rounded bg-muted/55">
          <div
            className={cn("ui-waterfall-bar absolute top-1/2 h-2 -translate-y-1/2 rounded-full", traceRunBarClass(run))}
            style={{
              ...traceRunBarStyle(run, durationMs),
              animationDelay: `${Math.min(index, 12) * 18}ms`
            }}
            title={`${formatDuration(run.durationMs)} | +${formatDuration(run.offsetMs)}`}
          />
        </div>
      </div>

      {/* Duration */}
      <div className="truncate text-right font-mono text-[11px] tabular-nums text-foreground">
        {formatDuration(run.durationMs)}
      </div>

      {/* Cost */}
      <div className="truncate text-right font-mono text-[11px] tabular-nums text-muted-foreground">
        {run.costUsd !== undefined ? formatUsdCost(run.costUsd) : "-"}
      </div>
    </Button>
  );
});

function TraceRunInspector({
  onClose,
  onOpenRequestLog,
  run
}: {
  onClose: () => void;
  onOpenRequestLog: (requestLogId: number) => void;
  run: AgentAnalysisTraceRun;
}) {
  const t = useAppText();
  const tool = run.tool;
  const [toolTab, setToolTab] = useState<"input" | "result">("input");

  const inputRequest = tool && run.requestLogId
    ? { callId: tool.callId, part: "tool-input" as const, requestLogId: run.requestLogId }
    : undefined;
  const resultRequest = tool?.resultRequestLogId
    ? { callId: tool.callId, part: "tool-result" as const, requestLogId: tool.resultRequestLogId }
    : undefined;

  const cacheTotal = run.cacheReadTokens + run.cacheWriteTokens;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Run Header */}
      <div className={drawerHeader}>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={cn("h-2 w-2 shrink-0 rounded-full", traceRunDotClass(run))} />
            <span className="truncate text-[12px] font-semibold text-foreground" title={run.name}>
              {run.name}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge className={cn("border", traceRunStatusBadgeClass(run.status))} variant="outline">
              {t(traceRunStatusLabel(run.status))}
            </Badge>
            <Tooltip content={t("Collapse details")}>
              <Button aria-label={t("Collapse details")} onClick={onClose} size="iconSm" type="button" variant="ghost">
                <X className="h-3.5 w-3.5" />
              </Button>
            </Tooltip>
          </div>
        </div>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
          <span className="font-mono uppercase">{t(traceRunKindLabel(run.kind))}</span>
          <span>· {formatDuration(run.durationMs)}</span>
          <span>· +{formatDuration(run.offsetMs)}</span>
          {run.requestId ? (
            <span className="truncate font-mono" title={run.requestId}>· {compactId(run.requestId)}</span>
          ) : null}
        </div>
      </div>

      {run.error ? (
        <DiagnosticsAlertBanner className="rounded-none border-x-0 border-t-0 py-2 text-[11px]" variant="error">
          {run.error}
        </DiagnosticsAlertBanner>
      ) : null}

      {/* Compact Run Metadata */}
      <div className="grid shrink-0 grid-cols-2 gap-x-3 gap-y-2 border-b border-border/70 bg-card px-3.5 py-2.5 text-[11px] sm:grid-cols-3">
        <div className="min-w-0">
          <div className="text-[10px] text-muted-foreground">{t("Target")}</div>
          <div className="mt-0.5 truncate font-mono font-medium text-foreground" title={traceRunTarget(run)}>
            {traceRunTarget(run)}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] text-muted-foreground">{t("Token")}</div>
          <div className="mt-0.5 truncate font-mono font-medium tabular-nums text-foreground">
            {run.totalTokens > 0 ? formatCompactNumber(run.totalTokens) : "-"}
            {cacheTotal > 0 ? ` (${formatCompactNumber(cacheTotal)} ${t("Cache")})` : ""}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] text-muted-foreground">{t("Cost")}</div>
          <div className="mt-0.5 truncate font-mono font-medium tabular-nums text-foreground">
            {run.costUsd !== undefined ? formatUsdCost(run.costUsd) : "-"}
          </div>
        </div>
      </div>

      {/* Inline Tool Payloads or Request Log Link */}
      {run.kind === "tool" && tool ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-surface-subtle/40 px-3 py-1.5">
            <DiagnosticsSegmentedSwitch
              onChange={setToolTab}
              options={[
                { label: t("Parameters"), value: "input" as const },
                { label: t("Result"), value: "result" as const }
              ]}
              size="xs"
              value={toolTab}
            />
            {typeof run.requestLogId === "number" ? (
              <Button
                className="h-6 gap-1 px-2 text-[10px]"
                onClick={() => onOpenRequestLog(run.requestLogId!)}
                size="sm"
                type="button"
                variant="ghost"
              >
                <ExternalLink className="h-3 w-3" />
                {t("Request Log")}
              </Button>
            ) : null}
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
            <DiagnosticsTabMotion tabKey={toolTab}>
              {toolTab === "input" ? (
                <TracePayloadPane
                  fallback={tool.input}
                  label={t("Parameters")}
                  request={inputRequest}
                />
              ) : (
                <TracePayloadPane
                  fallback={tool.result}
                  label={t("Result")}
                  request={resultRequest}
                />
              )}
            </DiagnosticsTabMotion>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-3.5 text-[11px]">
          <div className="space-y-2.5">
            <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
              <div className="text-muted-foreground">{t("Started")}</div>
              <div className="font-mono text-foreground">{formatLogDateTime(run.startedAt)}</div>
              {run.routeReason ? (
                <>
                  <div className="text-muted-foreground">{t("Route")}</div>
                  <div className="truncate font-mono text-foreground">{formatRouteReason(run.routeReason)}</div>
                </>
              ) : null}
              {run.statusCode ? (
                <>
                  <div className="text-muted-foreground">{t("Status")}</div>
                  <div className="font-mono text-foreground">HTTP {run.statusCode}</div>
                </>
              ) : null}
              {run.concurrentRequests > 1 ? (
                <>
                  <div className="text-muted-foreground">{t("Concurrency")}</div>
                  <div className="font-mono text-foreground">{formatCompactNumber(run.concurrentRequests)}</div>
                </>
              ) : null}
            </div>
            {typeof run.requestLogId === "number" ? (
              <div className="pt-1">
                <Button
                  className="gap-1.5"
                  onClick={() => onOpenRequestLog(run.requestLogId!)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t("View details")} · #{run.requestLogId}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab 2: Session Trajectory                                                  */
/* -------------------------------------------------------------------------- */

const AgentSessionTrajectoryPanel = memo(function AgentSessionTrajectoryPanel({ detail }: { detail: AgentSessionDetail }) {
  const t = useAppText();
  const trajectory = useMemo(() => buildAgentTrajectoryTree(detail), [detail]);
  const expandableNodeIds = useMemo(
    () => trajectory.flat.filter(trajectoryNodeHasVisibleChildren).map((node) => node.id),
    [trajectory.flat]
  );
  const initiallyExpanded = useMemo(() => new Set(expandableNodeIds), [expandableNodeIds]);
  const [expandedNodeIds, setExpandedNodeIds] = useState(initiallyExpanded);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<TrajectoryRoleFilter>("all");
  const [selectedNodeId, setSelectedNodeId] = useState<string>();

  const visibleRows = useMemo(
    () => visibleTrajectoryRows(trajectory.roots, expandedNodeIds, query, roleFilter),
    [expandedNodeIds, query, roleFilter, trajectory.roots]
  );
  const listNodes = useMemo(() => trajectory.flat.filter(isTrajectoryListNode), [trajectory.flat]);
  const selectedNode = listNodes.find((node) => node.id === selectedNodeId);
  const allExpanded = expandableNodeIds.length > 0 && expandableNodeIds.every((id) => expandedNodeIds.has(id));

  useEffect(() => {
    setExpandedNodeIds(initiallyExpanded);
  }, [initiallyExpanded]);

  const toggleNode = useCallback((nodeId: string) => {
    setExpandedNodeIds((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {/* Trajectory Toolbar */}
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-border/70 bg-card px-3 py-2">
        <DiagnosticsSearchInput
          aria-label={t("Search")}
          className="min-w-[150px] max-w-[260px] flex-1"
          onChange={setQuery}
          placeholder={t("Search")}
          size="xs"
          value={query}
        />

        <DiagnosticsSegmentedSwitch
          aria-label={t("Session Trajectory")}
          onChange={setRoleFilter}
          options={[
            { label: t("All"), value: "all" as const },
            { label: t("Messages"), value: "messages" as const },
            { label: t("Tools"), value: "tools" as const }
          ]}
          size="xs"
          value={roleFilter}
        />

        {expandableNodeIds.length > 0 ? (
          <Button
            aria-label={t(allExpanded ? "Collapse" : "Expand")}
            className="ml-auto h-6 gap-1 px-2 text-[11px]"
            onClick={() => setExpandedNodeIds(allExpanded ? new Set() : initiallyExpanded)}
            size="sm"
            type="button"
            variant="ghost"
          >
            {allExpanded ? <ChevronsDownUp className="h-3 w-3" /> : <ChevronsUpDown className="h-3 w-3" />}
            <span>{t(allExpanded ? "Collapse" : "Expand")}</span>
          </Button>
        ) : null}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div className="min-h-0 min-w-0 flex-1 overflow-auto">
          {listNodes.length === 0 ? (
            <DiagnosticsEmptyState title={t("No trajectory events")} />
          ) : visibleRows.length === 0 ? (
            <DiagnosticsEmptyState title={t("No matching events")} />
          ) : (
            <div className="divide-y divide-border/40">
              {visibleRows.map(({ level, node }) => (
                <AgentTrajectoryNodeRow
                  expanded={expandedNodeIds.has(node.id)}
                  key={node.id}
                  level={level}
                  node={node}
                  selected={selectedNode?.id === node.id}
                  onSelect={setSelectedNodeId}
                  onToggle={toggleNode}
                />
              ))}
            </div>
          )}
        </div>
        <AnimatePresence initial={false}>
          {selectedNode ? (
            <RightDrawer key="trajectory-detail-drawer" label={trajectoryNodeTitle(selectedNode, t)} onClose={() => setSelectedNodeId(undefined)}>
              <AgentTrajectoryDetailPanel node={selectedNode} onClose={() => setSelectedNodeId(undefined)} />
            </RightDrawer>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
});

const AgentTrajectoryNodeRow = memo(function AgentTrajectoryNodeRow({
  expanded,
  level,
  node,
  onSelect,
  onToggle,
  selected
}: {
  expanded: boolean;
  level: number;
  node: AgentTrajectoryNode;
  onSelect: (nodeId: string) => void;
  onToggle: (nodeId: string) => void;
  selected: boolean;
}) {
  const t = useAppText();
  const preview = trajectoryNodePreview(trajectoryNodeListContent(node, t));
  const hasChildren = trajectoryNodeHasVisibleChildren(node);

  return (
    <div
      className={cn(
        "ui-selection-row flex w-full min-w-0 cursor-pointer items-center gap-2 px-2.5 py-2 text-left transition-colors duration-(--ui-duration-feedback) [contain-intrinsic-size:36px] [content-visibility:auto] hover:bg-muted/35",
        selected && "bg-primary/[0.07] hover:bg-primary/[0.09]"
      )}
      data-selected={selected ? "true" : undefined}
      onClick={() => onSelect(node.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(node.id);
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2" style={{ paddingLeft: `${Math.min(level, 8) * 16}px` }}>
        {hasChildren ? (
          <Button unstyled
            aria-label={t(expanded ? "Collapse" : "Expand")}
            className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={(event) => {
              event.stopPropagation();
              onToggle(node.id);
            }}
            title={t(expanded ? "Collapse" : "Expand")}
            type="button"
          >
            <ChevronRight
              className={cn(
                "h-3 w-3 transition-transform duration-(--ui-duration-popover)",
                expanded && "rotate-90"
              )}
            />
          </Button>
        ) : (
          <span className="h-4 w-4 shrink-0" />
        )}
        <span className={cn("min-w-[74px] shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-[9px] font-semibold uppercase", trajectoryNodeBadgeClass(node))}>
          {trajectoryNodeRoleTag(node.kind)}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-foreground/90" title={preview || trajectoryNodeTitle(node, t)}>
          {preview || trajectoryNodeTitle(node, t)}
        </span>
      </div>
      {node.durationMs > 0 ? (
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
          {formatDuration(node.durationMs)}
        </span>
      ) : null}
    </div>
  );
});

function AgentTrajectoryDetailPanel({
  node,
  onClose
}: {
  node: AgentTrajectoryNode;
  onClose: () => void;
}) {
  const t = useAppText();
  const [tab, setTab] = useState<AgentTrajectoryDetailTab>("preview");

  const copyPayload = useMemo(() => tab === "raw" ? trajectoryNodeRawJson(node) : node.content, [node, tab]);

  return (
    <aside className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background">
      <div className={cn(drawerHeader, "flex items-center justify-between gap-2")}>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={cn("rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase", trajectoryNodeBadgeClass(node))}>
              {trajectoryNodeRoleTag(node.kind)}
            </span>
            <span className="truncate text-[12px] font-semibold text-foreground" title={trajectoryNodeTitle(node, t)}>
              {trajectoryNodeTitle(node, t)}
            </span>
          </div>
          <div className="mt-0.5 text-[10px] text-muted-foreground">
            {node.turnIndex ? `${t("Round")} ${node.turnIndex} · ` : ""}{t("Step")} {node.stepIndex}
            {node.durationMs > 0 ? ` · ${formatDuration(node.durationMs)}` : ""}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {copyPayload ? (
            <DiagnosticsCopyButton aria-label={t("Copy")} size="xs" text={copyPayload} title={t("Copy")} />
          ) : null}
          <Tooltip content={t("Collapse details")}>
            <Button aria-label={t("Collapse details")} onClick={onClose} size="iconSm" type="button" variant="ghost">
              <X className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
        </div>
      </div>

      <DrawerTabs
        label={t("Details")}
        tabs={[{ id: "preview", label: t("Preview") }, { id: "raw", label: t("Raw") }]}
        value={tab}
        onChange={setTab}
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <DiagnosticsTabMotion className="overflow-auto" tabKey={`${node.id}:${tab}`}>
          {tab === "preview" ? <AgentTrajectoryNodePreview node={node} /> : null}
          {tab === "raw" ? <TracePayloadContent content={copyPayload} kind="json" /> : null}
        </DiagnosticsTabMotion>
      </div>
    </aside>
  );
}

function AgentTrajectoryNodePreview({ node }: { node: AgentTrajectoryNode }) {
  const t = useAppText();
  const run = node.run;
  const tool = run?.tool;
  const inputRequest = tool && run?.requestLogId
    ? { callId: tool.callId, part: "tool-input" as const, requestLogId: run.requestLogId }
    : undefined;
  const resultRequest = tool?.resultRequestLogId
    ? { callId: tool.callId, part: "tool-result" as const, requestLogId: tool.resultRequestLogId }
    : undefined;

  if (node.kind === "tool-result") {
    return <TracePayloadContent content={node.content} kind={node.content.trim() ? "text" : "empty"} />;
  }

  if (run?.kind === "tool") {
    return (
      <div className="space-y-3 p-3">
        <TracePayloadPane fallback={tool?.input} label={t("Tool parameters")} request={inputRequest} />
        <TracePayloadPane fallback={tool?.result} label={t("Tool result")} request={resultRequest} />
      </div>
    );
  }

  if (isConversationRoleNodeKind(node.kind)) {
    return <TracePayloadContent content={node.content} kind={node.content.trim() ? "text" : "empty"} />;
  }

  return (
    <div className="space-y-4 p-3.5 text-[12px]">
      <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[11px]">
        <div className="text-muted-foreground">{t("Source")}</div>
        <div>{t(trajectoryNodeKindLabel(node.kind))}</div>
        <div className="text-muted-foreground">{t("Status")}</div>
        <div>{t(traceRunStatusLabel(node.status))}{node.statusCode ? ` (${node.statusCode})` : ""}</div>
        <div className="text-muted-foreground">{t("Target")}</div>
        <div className="truncate font-mono" title={run ? traceRunTarget(run) : undefined}>{run ? traceRunTarget(run) : "-"}</div>
        <div className="text-muted-foreground">{t("Model")}</div>
        <div className="truncate font-mono" title={node.provider && node.model ? `${node.provider}/${node.model}` : node.model}>
          {node.provider && node.model ? `${node.provider}/${node.model}` : node.model || "-"}
        </div>
        <div className="text-muted-foreground">{t("Token")}</div>
        <div className="font-mono">{node.totalTokens > 0 ? formatCompactNumber(node.totalTokens) : "-"}</div>
        <div className="text-muted-foreground">{t("Cost")}</div>
        <div className="font-mono">{node.costUsd !== undefined ? formatUsdCost(node.costUsd) : "-"}</div>
        <div className="text-muted-foreground">{t("Total duration")}</div>
        <div className="font-mono">{formatDuration(node.durationMs)}</div>
      </div>

      {node.content.trim() ? (
        <div>
          <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">{t("Preview")}</div>
          <div className="overflow-hidden rounded-lg border border-border/70 bg-surface-subtle/40">
            <TracePayloadContent content={node.content} kind="text" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab 3: Session Records                                                     */
/* -------------------------------------------------------------------------- */

const AgentSessionRequestsPanel = memo(function AgentSessionRequestsPanel({
  detail,
  onOpenRequestLog,
  today
}: {
  detail: AgentSessionDetail;
  onOpenRequestLog: (requestLogId: number) => void;
  today: number;
}) {
  const t = useAppText();
  const now = new Date(today);
  const requests = useMemo(() => [...detail.requests].sort(compareSessionRequestsByTime), [detail.requests]);

  if (requests.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <DiagnosticsEmptyState title={t("No session records")} />
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="sticky top-0 z-10 hidden h-8 grid-cols-[100px_72px_minmax(0,1.4fr)_84px_112px_92px] items-center gap-2 border-b border-border/70 bg-surface-subtle/90 px-3.5 text-[11px] font-medium text-muted-foreground backdrop-blur md:grid">
        <div className="min-w-[64px] whitespace-nowrap truncate">{t("Time")}</div>
        <div className="min-w-[64px] whitespace-nowrap truncate">{t("Status")}</div>
        <div className="min-w-[64px] whitespace-nowrap truncate">{t("Model")}</div>
        <div className="min-w-[64px] whitespace-nowrap truncate text-right">{t("Tools")}</div>
        <div className="min-w-[64px] whitespace-nowrap truncate text-right">{t("Token")}</div>
        <div className="min-w-[64px] whitespace-nowrap truncate text-right">{t("Duration")}</div>
      </div>
      <div className="divide-y divide-border/45">
        {requests.map((request) => {
          const isError = !request.ok || request.statusCode >= 400;
          return (
            <Button unstyled
              className={cn(
                "ui-selection-row group grid w-full cursor-pointer disabled:cursor-default grid-cols-1 gap-1.5 px-3.5 py-2 text-left text-[12px] transition-colors duration-(--ui-duration-feedback) hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/35 md:grid-cols-[100px_72px_minmax(0,1.4fr)_84px_112px_92px] md:items-center md:gap-2",
                isError && "bg-danger/[0.03] hover:bg-danger/[0.06]"
              )}
              disabled={request.archived}
              title={request.archived ? t("Only session metadata is available") : undefined}
              key={request.id}
              onClick={() => onOpenRequestLog(request.id)}
              type="button"
            >
              <div className="truncate font-mono text-[11px] tabular-nums text-muted-foreground" title={formatLogDateTime(request.createdAt)}>
                {formatCompactLogTime(request.createdAt, now)}
              </div>
              <div className="flex items-center gap-1.5">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", isError ? "bg-danger" : "bg-success")} />
                <span className={cn("font-mono text-[11px] font-semibold tabular-nums", isError ? "text-destructive" : "text-foreground")}>
                  {request.statusCode || "-"}
                </span>
              </div>
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground" title={`${request.provider}/${request.model}`}>
                  {request.model || "-"}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                  {[request.provider, formatRouteReason(request.routeReason) !== "-" ? formatRouteReason(request.routeReason) : undefined]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <div className="text-right font-mono text-[11px] tabular-nums text-muted-foreground" title={request.tools.join(", ")}>
                {request.toolCallCount > 0 ? formatCompactNumber(request.toolCallCount) : "-"}
              </div>
              <div className="text-right tabular-nums">
                <div className="font-mono text-[11px] font-medium text-foreground">{formatCompactNumber(request.totalTokens)}</div>
                <div className="font-mono text-[10px] text-muted-foreground">{formatUsdCost(request.costUsd ?? 0)}</div>
              </div>
              <div className="flex items-center justify-end gap-1 font-mono text-[11px] tabular-nums text-foreground">
                <span>{formatDuration(request.durationMs)}</span>
                <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground/50 transition-transform duration-(--ui-duration-feedback) group-hover:translate-x-0.5 group-hover:text-foreground" />
              </div>
            </Button>
          );
        })}
      </div>
    </div>
  );
});

/* -------------------------------------------------------------------------- */
/* Single Request Log Detail Dialog (never nested!)                           */
/* -------------------------------------------------------------------------- */

function AgentSessionRequestLogDialog({
  onClose,
  onEnableRequestLogs,
  requestLogId,
  requestLogsEnabled = true
}: {
  onClose: () => void;
  onEnableRequestLogs?: () => void;
  requestLogId: number;
  requestLogsEnabled?: boolean;
}) {
  const t = useAppText();
  const [entry, setEntry] = useState<RequestLogEntry>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setEntry(undefined);
    setError("");
    setLoading(true);

    if (!window.miwu?.getRequestLogDetail) {
      setError(t("Request log detail is unavailable."));
      setLoading(false);
      return () => { active = false; };
    }

    void window.miwu.getRequestLogDetail({ id: requestLogId })
      .then((detail) => {
        if (!active) return;
        if (detail) {
          setEntry(detail);
        } else {
          setError(t("Request log not found."));
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : String(requestError));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [requestLogId, t]);

  return (
    <RightDrawer label={t("Request Log")} onClose={() => {
      if (!document.querySelector(".network-json-fullscreen")) onClose();
    }}>
      {!entry ? (
        <DialogHeader className={drawerHeader}>
          <div className="min-w-0">
            <DialogTitle>{t("Request Log")}</DialogTitle>
            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">#{requestLogId}</div>
          </div>
          <Button aria-label={t("Close")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-3.5 w-3.5" />
          </Button>
        </DialogHeader>
      ) : null}
      {entry ? (
        <LogExpandedDetails detailError={error} detailLoading={loading} entry={entry} onClose={onClose} />
      ) : (
        <div className="flex min-h-[320px] flex-1 items-center justify-center px-4 py-8 text-center text-[12px] text-muted-foreground">
          {loading ? (
            <div className="flex items-center gap-2">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              <span>{t("Loading full payload...")}</span>
            </div>
          ) : !requestLogsEnabled ? (
            <div className="max-w-[400px] space-y-3 rounded-lg border bg-muted/20 px-4 py-4">
              <div className="font-semibold text-foreground">{t("Request logs are off")}</div>
              <div className="text-[12px] leading-5 text-muted-foreground">
                {t("Enable request logs to capture and inspect full request payloads for future sessions.")}
              </div>
              {onEnableRequestLogs ? (
                <Button onClick={onEnableRequestLogs} size="sm" type="button">
                  {t("Enable request logs")}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className={cn("rounded-lg border px-4 py-3 font-medium", error && "border-danger/25 bg-danger/10 text-danger")}>
              {error || t("Request log not found.")}
            </div>
          )}
        </div>
      )}
    </RightDrawer>
  );
}

/* -------------------------------------------------------------------------- */
/* Payload Viewer (reusing unified DiagnosticsJsonTree)                       */
/* -------------------------------------------------------------------------- */

function TracePayloadPane({
  fallback,
  label,
  request
}: {
  fallback?: TracePayloadPreviewValue;
  label: string;
  request?: AgentAnalysisTracePayloadRequest;
}) {
  const t = useAppText();
  const requestCallId = request?.callId;
  const requestLogId = request?.requestLogId;
  const requestPart = request?.part;
  const [full, setFull] = useState<AgentAnalysisTracePayloadFullResult>();
  const [loading, setLoading] = useState(Boolean(request));
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFull(undefined);
    setLoadFailed(false);

    if (typeof requestLogId !== "number" || !requestPart || !window.miwu?.getAgentTracePayload) {
      setLoading(false);
      return () => { cancelled = true; };
    }

    setLoading(true);
    window.miwu.getAgentTracePayload({ callId: requestCallId, part: requestPart, requestLogId })
      .then((result) => {
        if (!cancelled) {
          setFull(result);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
          setLoading(false);
        }
      });

    return () => { cancelled = true; };
  }, [requestCallId, requestLogId, requestPart]);

  const fullPayload = full?.found ? full : undefined;
  const content = fullPayload?.content ?? fallback?.preview ?? "";
  const kind = fullPayload?.kind ?? fallback?.kind ?? "empty";
  const sizeBytes = fullPayload?.sizeBytes ?? fallback?.sizeBytes ?? 0;
  const truncated = fullPayload?.sourceTruncated ?? fallback?.truncated ?? false;
  const previewOnly = !fullPayload && Boolean(fallback);
  const unavailable = !loading && Boolean(request) && full !== undefined && !full.found;

  return (
    <section className="flex min-h-[140px] flex-1 flex-col overflow-hidden rounded-lg border border-border/70 bg-surface-subtle/30">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-card px-3 py-1.5">
        <div className="text-[11px] font-semibold text-foreground">{label}</div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 text-[10px] text-muted-foreground">
          {loading ? <Badge className="px-1.5 py-0 text-[10px]" variant="outline">{t("Loading")}</Badge> : null}
          {sizeBytes > 0 ? <span className="font-mono">{formatBytes(sizeBytes)}</span> : null}
          {previewOnly && !loading ? <Badge className="px-1.5 py-0 text-[10px]" variant="outline">{t("Preview")}</Badge> : null}
          {truncated ? <Badge className="px-1.5 py-0 text-[10px]" variant="warning">{t("Source truncated")}</Badge> : null}
          {loadFailed || unavailable ? <Badge className="px-1.5 py-0 text-[10px]" variant="danger">{t("Full content unavailable")}</Badge> : null}
          {content ? (
            <DiagnosticsCopyButton aria-label={t("Copy")} size="xs" text={content} title={t("Copy")} />
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !content ? (
          <div className="space-y-2 p-3">
            <div className="provider-skeleton-shimmer h-3 w-3/4 rounded" />
            <div className="provider-skeleton-shimmer h-3 w-1/2 rounded" />
            <div className="provider-skeleton-shimmer h-3 w-2/3 rounded" />
          </div>
        ) : (
          <TracePayloadContent content={content} kind={kind} />
        )}
      </div>
    </section>
  );
}

function TracePayloadContent({
  content,
  kind
}: {
  content: string;
  kind: AgentAnalysisTracePayloadFullResult["kind"];
}) {
  const t = useAppText();
  const parsed = useMemo<{ value: unknown } | undefined>(() => {
    if (kind !== "json") return undefined;
    try {
      return { value: JSON.parse(content) };
    } catch {
      return undefined;
    }
  }, [content, kind]);

  if (!content.trim() || kind === "empty") {
    return <div className="px-3 py-4 text-[11px] text-muted-foreground">{t("No data")}</div>;
  }

  if (parsed) {
    return <DiagnosticsJsonTree className="p-3" defaultExpandRoot value={parsed.value} />;
  }

  return (
    <pre className="min-h-full whitespace-pre-wrap break-words p-3 font-mono text-[11px] leading-[1.6] text-foreground">
      <code>{content}</code>
    </pre>
  );
}

/* -------------------------------------------------------------------------- */
/* Trajectory & Trace Pure Helpers                                            */
/* -------------------------------------------------------------------------- */

function compareSessionRequestsByTime(left: AgentSessionDetail["requests"][number], right: AgentSessionDetail["requests"][number]): number {
  return sortableTimestamp(left.createdAt) - sortableTimestamp(right.createdAt) || left.id - right.id;
}

function compareConversationTurnsByTime(left: AgentConversationTurn, right: AgentConversationTurn): number {
  return sortableTimestamp(left.createdAt) - sortableTimestamp(right.createdAt) || left.id - right.id;
}

function compareTraceRunsByTime(left: AgentAnalysisTraceRun, right: AgentAnalysisTraceRun): number {
  return (
    sortableTimestamp(left.startedAt) - sortableTimestamp(right.startedAt) ||
    left.offsetMs - right.offsetMs ||
    left.depth - right.depth ||
    left.id.localeCompare(right.id)
  );
}

function sortableTimestamp(value: string | undefined): number {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? time : 0;
}

function buildAgentTrajectoryTree(detail: AgentSessionDetail): { flat: AgentTrajectoryNode[]; roots: AgentTrajectoryNode[] } {
  const sortedRuns = [...detail.trace.runs].sort(compareTraceRunsByTime);
  const requestRunsByRequestId = new Map<string, AgentAnalysisTraceRun[]>();
  const requestByRequestId = new Map(detail.requests.map((request) => [request.requestId, request]));
  const roots: AgentTrajectoryNode[] = [];
  const handledRunIds = new Set<string>();

  for (const run of sortedRuns) {
    if (run.requestId && !(run.kind === "agent" && run.id === detail.trace.rootRunId)) {
      const requestRuns = requestRunsByRequestId.get(run.requestId) ?? [];
      requestRuns.push(run);
      requestRunsByRequestId.set(run.requestId, requestRuns);
    }
  }

  const traceStartMs = sortableTimestamp(detail.trace.startedAt);
  [...detail.conversation].sort(compareConversationTurnsByTime).forEach((turn, index) => {
    const requestRuns = requestRunsByRequestId.get(turn.requestId) ?? [];
    const request = requestByRequestId.get(turn.requestId);
    const status = turn.statusCode >= 400 ? "error" : "success";
    const turnStartMs = sortableTimestamp(turn.createdAt);
    const offsetMs = Math.max(0, turnStartMs - traceStartMs);
    const messageNodes = conversationItemsForTurn(turn).map((message, messageIndex) =>
      conversationTrajectoryNode({
        content: message.content,
        id: `conversation:${turn.id}:${message.id}`,
        index,
        kind: message.role,
        message,
        offsetMs: offsetMs + messageIndex * 0.001,
        requestTokens: message.role === "assistant"
          ? request?.outputTokens ?? 0
          : message.role === "user"
            ? request?.inputTokens ?? 0
            : 0,
        sourcePreview: message.sourcePreview,
        sourceTruncated: message.sourceTruncated,
        status,
        title: trajectoryRoleTitle(message.role),
        truncated: message.truncated,
        turn
      })
    );

    roots.push(...messageNodes);

    const operationParent =
      messageNodes.findLast((node) => node.kind === "user") ??
      messageNodes.find((node) => node.kind !== "assistant") ??
      messageNodes[0];

    appendRunNodesToTrajectory({
      handledRunIds,
      parent: operationParent,
      roots,
      runs: requestRuns
    });
  });

  appendRunNodesToTrajectory({
    handledRunIds,
    roots,
    runs: sortedRuns.filter((run) => !(run.kind === "agent" && run.id === detail.trace.rootRunId) && !handledRunIds.has(run.id))
  });

  sortTrajectoryNodes(roots);
  const flat: AgentTrajectoryNode[] = [];
  let stepIndex = 1;
  const collect = (node: AgentTrajectoryNode) => {
    node.stepIndex = stepIndex;
    stepIndex += 1;
    flat.push(node);
    node.children.forEach(collect);
  };
  roots.forEach(collect);
  return { flat, roots };
}

function appendRunNodesToTrajectory({
  handledRunIds,
  parent,
  roots,
  runs
}: {
  handledRunIds: Set<string>;
  parent?: AgentTrajectoryNode;
  roots: AgentTrajectoryNode[];
  runs: AgentAnalysisTraceRun[];
}) {
  const runByRunId = new Map(runs.map((run) => [run.id, run]));
  const runNodeByRunId = new Map<string, AgentTrajectoryNode>();
  for (const run of runs) {
    if (handledRunIds.has(run.id)) continue;
    handledRunIds.add(run.id);
    if (!isTrajectoryTraceRunVisible(run)) continue;
    const node = traceRunTrajectoryNode(run);
    runNodeByRunId.set(run.id, node);
  }

  for (const run of runs) {
    const node = runNodeByRunId.get(run.id);
    if (!node) continue;
    const parentNode = findVisibleTrajectoryRunParent(run, runByRunId, runNodeByRunId);
    if (parentNode) {
      parentNode.children.push(node);
    } else if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
}

function findVisibleTrajectoryRunParent(
  run: AgentAnalysisTraceRun,
  runByRunId: Map<string, AgentAnalysisTraceRun>,
  runNodeByRunId: Map<string, AgentTrajectoryNode>
): AgentTrajectoryNode | undefined {
  let parentId = run.parentId;
  while (parentId) {
    const visibleParent = runNodeByRunId.get(parentId);
    if (visibleParent) return visibleParent;
    parentId = runByRunId.get(parentId)?.parentId;
  }
  return undefined;
}

function isTrajectoryTraceRunVisible(run: AgentAnalysisTraceRun): boolean {
  return run.kind === "subagent" || run.kind === "tool";
}

function traceRunTrajectoryNode(run: AgentAnalysisTraceRun): AgentTrajectoryNode {
  const node: AgentTrajectoryNode = {
    children: [],
    content: trajectoryRunContent(run),
    costUsd: run.costUsd,
    createdAt: run.startedAt,
    durationMs: run.durationMs,
    error: run.error,
    id: `run:${run.id}`,
    kind: run.kind,
    model: run.model,
    offsetMs: run.offsetMs,
    provider: run.provider,
    requestId: run.requestId,
    requestLogId: run.requestLogId,
    run,
    status: run.status,
    statusCode: run.statusCode,
    stepIndex: 0,
    title: run.kind === "tool" ? run.toolName || run.name : run.name,
    totalTokens: run.totalTokens
  };
  if (run.kind === "tool") {
    const resultNode = toolResultTrajectoryNode(run);
    if (resultNode) node.children.push(resultNode);
  }
  return node;
}

function toolResultTrajectoryNode(run: AgentAnalysisTraceRun): AgentTrajectoryNode | undefined {
  const result = run.tool?.result?.preview.trim();
  if (!result) return undefined;
  return {
    children: [],
    content: result,
    createdAt: run.endedAt,
    durationMs: 0,
    error: run.error,
    id: `run:${run.id}:tool-result`,
    kind: "tool-result",
    offsetMs: run.offsetMs + run.durationMs + 0.001,
    requestId: run.tool?.resultRequestId ?? run.requestId,
    requestLogId: run.tool?.resultRequestLogId ?? run.requestLogId,
    run,
    status: run.status,
    statusCode: run.statusCode,
    stepIndex: 0,
    title: "Tool result",
    totalTokens: 0
  };
}

function conversationItemsForTurn(turn: AgentConversationTurn): AgentConversationItem[] {
  const messages = turn.messages?.filter((message) => message.content.trim()) ?? [];
  if (messages.length > 0) return messages;
  const items: AgentConversationItem[] = [];
  if (turn.user?.content.trim()) {
    items.push({ ...turn.user, id: "legacy:user", role: "user" });
  }
  if (turn.assistant?.content.trim()) {
    items.push({ ...turn.assistant, id: "legacy:assistant", role: "assistant" });
  }
  return items;
}

function conversationTrajectoryNode({
  content,
  id,
  index,
  kind,
  message,
  offsetMs,
  requestTokens,
  sourcePreview,
  sourceTruncated,
  status,
  title,
  truncated,
  turn
}: {
  content: string;
  id: string;
  index: number;
  kind: AgentConversationItem["role"];
  message?: AgentConversationItem;
  offsetMs: number;
  requestTokens: number;
  sourcePreview: boolean;
  sourceTruncated: boolean;
  status: AgentAnalysisTraceRun["status"];
  title: string;
  truncated: boolean;
  turn: AgentConversationTurn;
}): AgentTrajectoryNode {
  return {
    children: [],
    content,
    createdAt: turn.createdAt,
    durationMs: kind === "assistant" ? turn.durationMs : 0,
    id,
    kind,
    message,
    model: turn.model,
    offsetMs,
    provider: turn.provider,
    requestId: turn.requestId,
    requestLogId: turn.id,
    sourcePreview,
    sourceTruncated,
    status,
    statusCode: turn.statusCode,
    stepIndex: 0,
    title,
    totalTokens: requestTokens,
    truncated,
    turn,
    turnIndex: index + 1
  };
}

function trajectoryRoleTitle(role: AgentConversationItem["role"]): string {
  if (role === "assistant") return "Assistant";
  if (role === "context") return "Context";
  if (role === "developer") return "Developer";
  if (role === "system") return "System";
  if (role === "tool") return "Tool";
  return "User";
}

function sortTrajectoryNodes(nodes: AgentTrajectoryNode[]): void {
  nodes.sort(compareTrajectoryNodes);
  for (const node of nodes) {
    sortTrajectoryNodes(node.children);
  }
}

function compareTrajectoryNodes(left: AgentTrajectoryNode, right: AgentTrajectoryNode): number {
  return left.offsetMs - right.offsetMs || trajectoryNodePriority(left.kind) - trajectoryNodePriority(right.kind) || left.title.localeCompare(right.title);
}

function trajectoryNodePriority(kind: AgentTrajectoryNodeKind): number {
  if (kind === "agent") return 0;
  if (kind === "user") return 1;
  if (kind === "subagent") return 2;
  if (kind === "route") return 3;
  if (kind === "llm") return 4;
  if (kind === "tool") return 5;
  if (kind === "tool-result") return 6;
  return 7;
}

function trajectoryNodeMatchesRoleFilter(node: AgentTrajectoryNode, filter: TrajectoryRoleFilter): boolean {
  if (filter === "all") return true;
  if (filter === "tools") return node.kind === "tool" || node.kind === "tool-result" || node.kind === "subagent";
  return node.kind === "user" || node.kind === "assistant" || node.kind === "system" || node.kind === "developer" || node.kind === "context";
}

function visibleTrajectoryRows(
  nodes: AgentTrajectoryNode[],
  expandedNodeIds: Set<string>,
  query: string,
  roleFilter: TrajectoryRoleFilter
): AgentTrajectoryVisibleRow[] {
  const normalizedQuery = query.trim().toLowerCase();
  const rows: AgentTrajectoryVisibleRow[] = [];
  const visit = (node: AgentTrajectoryNode, level: number): boolean => {
    const visible = isTrajectoryListNode(node) && trajectoryNodeMatchesRoleFilter(node, roleFilter);
    if (visible) rows.push({ level, node });
    let matches = !normalizedQuery;
    if (normalizedQuery || roleFilter !== "all" || !visible || expandedNodeIds.has(node.id)) {
      for (const child of node.children) {
        if (visit(child, visible ? level + 1 : level)) matches = true;
      }
    }
    // Propagate matches even through hidden roles. If no descendant matched,
    // the current row is still last so we can drop it without rescanning the tree.
    if (!matches) matches = trajectoryNodeSearchText(node).includes(normalizedQuery);
    if (visible && !matches) rows.pop();
    return matches;
  };
  nodes.forEach((node) => visit(node, 0));
  return rows;
}

function isTrajectoryListNode(node: AgentTrajectoryNode): boolean {
  return node.kind !== "agent" && node.kind !== "llm" && node.kind !== "route";
}

function trajectoryNodeHasVisibleChildren(node: AgentTrajectoryNode): boolean {
  return node.children.some((child) => isTrajectoryListNode(child) || trajectoryNodeHasVisibleChildren(child));
}

function trajectoryNodeSearchText(node: AgentTrajectoryNode): string {
  return [
    node.title,
    node.content,
    node.requestId,
    node.model,
    node.provider,
    node.error,
    trajectoryNodeKindLabel(node.kind)
  ].filter(Boolean).join(" ").toLowerCase();
}

function traceRunTarget(run: AgentAnalysisTraceRun): string {
  if (run.kind === "tool") return run.toolName || run.name;
  if (run.provider && run.model) return `${run.provider}/${run.model}`;
  if (run.routeReason) return run.routeReason;
  return run.path || "-";
}

function traceRunKindLabel(kind: AgentAnalysisTraceRun["kind"]): string {
  if (kind === "agent") return "Agent";
  if (kind === "llm") return "LLM";
  if (kind === "route") return "Route";
  if (kind === "subagent") return "Subagent";
  return "Tool";
}

function traceRunBarStyle(run: AgentAnalysisTraceRun, traceDurationMs: number): { left: string; width: string } {
  const left = Math.max(0, Math.min(99.2, (run.offsetMs / traceDurationMs) * 100));
  const rawWidth = (run.durationMs / traceDurationMs) * 100;
  const minWidth = run.kind === "tool" ? 0.9 : 1.5;
  const width = Math.max(minWidth, Math.min(100 - left, rawWidth));
  return { left: `${left}%`, width: `${width}%` };
}

function traceRunDotClass(run: AgentAnalysisTraceRun): string {
  if (run.status === "error") return "bg-danger";
  if (run.status === "partial") return "bg-warning";
  if (run.kind === "agent") return "bg-primary";
  if (run.kind === "route") return "bg-cyan";
  if (run.kind === "subagent") return "bg-warning";
  if (run.kind === "tool") return "bg-success";
  return "bg-info";
}

function traceRunBarClass(run: AgentAnalysisTraceRun): string {
  return traceRunDotClass(run);
}

function traceRunStatusBadgeClass(status: AgentAnalysisTraceRun["status"]): string {
  if (status === "error") return "border-danger/25 bg-danger/10 text-danger";
  if (status === "partial") return "border-warning/25 bg-warning/10 text-warning";
  return "border-success/25 bg-success/10 text-success";
}

function traceRunStatusLabel(status: AgentAnalysisTraceRun["status"]): string {
  if (status === "error") return "Error";
  if (status === "partial") return "Partial failure";
  return "Success";
}

function trajectoryNodeTitle(node: AgentTrajectoryNode, t: (value: string) => string): string {
  if (node.kind === "user") return t("User sent");
  if (node.kind === "assistant") return t("Model reply");
  if (node.kind === "context") return t("Context");
  if (node.kind === "developer") return t("Developer");
  if (node.kind === "system") return t("System");
  if (node.kind === "tool-result") return t("Tool result");
  return node.title;
}

function trajectoryNodeListContent(node: AgentTrajectoryNode, t: (value: string) => string): string {
  const content = node.content.trim();
  if (node.kind === "tool-result") return content;
  if (node.run?.kind === "tool") {
    const input = trajectoryNodePreview(node.run.tool?.input?.preview ?? "");
    return [node.run.toolName || node.run.name, input].filter(Boolean).join(" ");
  }
  if (isConversationRoleNodeKind(node.kind)) return content;
  if (node.kind === "llm") return node.error ? node.error : t("Request");
  if (node.kind === "route") return content || node.run?.routeReason || node.title;
  return content || node.title;
}

function isConversationRoleNodeKind(kind: AgentTrajectoryNodeKind): kind is AgentConversationItem["role"] {
  return kind === "assistant" || kind === "context" || kind === "developer" || kind === "system" || kind === "tool" || kind === "user";
}

function trajectoryNodeKindLabel(kind: AgentTrajectoryNodeKind): string {
  if (kind === "user") return "User";
  if (kind === "assistant") return "Assistant";
  if (kind === "context") return "Context";
  if (kind === "developer") return "Developer";
  if (kind === "system") return "System";
  if (kind === "tool-result") return "Tool Result";
  return traceRunKindLabel(kind);
}

function trajectoryNodeRoleTag(kind: AgentTrajectoryNodeKind): string {
  return trajectoryNodeKindLabel(kind).toUpperCase();
}

function trajectoryNodeBadgeClass(node: AgentTrajectoryNode): string {
  if (node.status === "error") return "bg-danger/10 text-danger";
  if (node.kind === "context" || node.kind === "tool-result" || node.kind === "subagent") return "bg-success/10 text-success";
  if (node.kind === "developer") return "bg-indigo/10 text-indigo";
  if (node.kind === "user") return "bg-info/10 text-info";
  if (node.kind === "assistant") return "bg-violet/10 text-violet";
  if (node.kind === "tool") return "bg-warning/10 text-warning";
  if (node.kind === "route") return "bg-cyan/10 text-cyan";
  if (node.kind === "agent") return "bg-primary/15 text-primary";
  return "bg-muted-foreground/10 text-muted-foreground";
}

export function trajectoryNodePreview(value: string): string {
  // A short slice of a normalized message can retain its entire backing string.
  // Grow the prefix only if whitespace leaves too little text to decide on "...".
  for (let end = 256; ; end *= 2) {
    const compact = value.slice(0, end).replace(/\s+/g, " ").trim();
    if (compact.length > 180) {
      const preview = compact.slice(0, 180);
      // With no whitespace, replace() may return a slice of the original
      // message. Copy just the displayed code units for large inputs.
      return (value.length > 4096 ? preview.split("").join("") : preview) + "...";
    }
    if (end >= value.length) return compact;
  }
}

function trajectoryRunContent(run: AgentAnalysisTraceRun): string {
  if (run.kind === "tool") {
    const input = run.tool?.input?.preview.trim();
    const result = run.tool?.result?.preview.trim();
    return [
      input ? `Input\n${input}` : "",
      result ? `Result\n${result}` : "",
      run.error ? `Error\n${run.error}` : ""
    ].filter(Boolean).join("\n\n");
  }
  return [
    run.routeReason ? `Route: ${run.routeReason}` : "",
    run.error ? `Error: ${run.error}` : ""
  ].filter(Boolean).join("\n");
}

function trajectoryNodeRawJson(node: AgentTrajectoryNode): string {
  return JSON.stringify({
    content: node.content,
    costUsd: node.costUsd,
    durationMs: node.durationMs,
    error: node.error,
    kind: node.kind,
    model: node.model,
    offsetMs: node.offsetMs,
    provider: node.provider,
    requestId: node.requestId,
    requestLogId: node.requestLogId,
    sourcePreview: node.sourcePreview,
    sourceTruncated: node.sourceTruncated,
    status: node.status,
    statusCode: node.statusCode,
    stepIndex: node.stepIndex,
    title: node.title,
    totalTokens: node.totalTokens,
    truncated: node.truncated,
    turnIndex: node.turnIndex
  }, null, 2);
}

function formatRouteReason(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return "-";
  return trimmed.toLowerCase() === "inline-model" ? "none" : trimmed;
}
