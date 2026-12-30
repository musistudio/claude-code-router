import { SessionTokenPanel } from "@miwu/ui/pages/home/components/session-token-outline.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentAnalysisSessionRow, AgentAnalysisTraceRun, RequestLogEntry, RequestLogPage } from "@miwu/core/contracts/app.ts";
import { AgentAnalysisView } from "@miwu/ui/pages/home/components/observability.tsx";
import {
  DiagnosticsCopyButton,
  DiagnosticsJsonTree,
  DiagnosticsSearchInput,
  DiagnosticsSegmentedSwitch,
  DiagnosticsSkeletonRows
} from "@miwu/ui/pages/home/components/diagnostics-primitives.tsx";
import { createInitialVisibleJsonPaths, LogExpandedDetails, LogsView } from "@miwu/ui/pages/home/components/network-logs.tsx";
import { compareRequestHeaders, RequestHeaderComparison } from "@miwu/ui/pages/home/components/request-header-comparison.tsx";
import { trajectoryNodePreview } from "@miwu/ui/pages/home/components/observability.tsx";
import { RequestRouteDiagnostics } from "@miwu/ui/pages/home/components/request-route-diagnostics.tsx";
import { AppI18nContext, appCopy } from "@miwu/ui/pages/home/shared/i18n.tsx";
import { createEmptyAgentAnalysis } from "@miwu/ui/pages/home/shared/usage.ts";
import { logJsonPreview } from "@miwu/ui/pages/home/shared/log-json-preview.ts";

const emptyLogPage: RequestLogPage = {
  generatedAt: "2026-07-23T00:00:00.000Z",
  items: [],
  options: {
    credentials: [],
    models: [],
    providers: []
  },
  page: 1,
  pageSize: 25,
  total: 0,
  totalPages: 1
};

const sampleRequestLogEntry: RequestLogEntry = {
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  client: "claude-code",
  costUsd: 0.01,
  createdAt: "2026-07-23T00:00:00.000Z",
  credentialChain: [],
  credentialSaturated: false,
  durationMs: 120,
  id: 1,
  inputTokens: 100,
  isStream: true,
  method: "POST",
  model: "claude-sonnet-4",
  ok: true,
  outputTokens: 50,
  path: "/v1/messages",
  provider: "anthropic",
  reasoningTokens: 0,
  requestBody: { encoding: "utf8", sizeBytes: 2, text: "{}", truncated: false },
  requestHeaders: {},
  requestId: "req-token-copy",
  routeAttemptCount: 1,
  routeHopCount: 1,
  routeTraceTruncated: false,
  retryAttempts: [],
  responseBody: { encoding: "utf8", sizeBytes: 2, text: "{}", truncated: false },
  responseHeaders: {},
  statusCode: 200,
  totalTokens: 150,
  url: "/v1/messages"
};

test("request header comparison accounts for mixed case, removed, overridden, empty and redacted values", () => {
  const agent = { "User-Agent": "client/1", "X-List": ["one", "two"], "X-Empty": "",
    Authorization: "Bearer private-local", Cookie: "private-cookie", "x-miwu-peer": "private-host" };
  const snapshot = { method: "POST", url: "/v1/responses", bodySizeBytes: 0, bodyTruncated: false,
    headers: { "user-agent": "provider/2", "x-list": "one, two", "X-New": "value",
      authorization: "Bearer private-upstream", "X-Other": "Bearer private-value", "x-api-key": "private-key" } };
  const result = compareRequestHeaders(agent, { ...snapshot, headerSource: "upstream" });
  assert.deepEqual(Object.fromEntries(result.rows.map(row => [row.name, row.change])), {
    "user-agent": "changed", "x-list": "forwarded", "x-new": "added", "x-empty": "removed",
    authorization: "masked", cookie: "removed", "x-other": "added", "x-api-key": "added"
  });
  const render = (comparison: typeof result) => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <RequestHeaderComparison comparison={comparison} tabs={null} websocket />
    </AppI18nContext.Provider>
  );
  const html = render(result);
  for (const text of ["Agent 原始请求头", "上游 WS 握手请求头", "只看差异", "已改写", "已透传", "未透传", "已新增", "已脱敏", "[redacted]"]) {
    assert.ok(html.includes(text), text);
  }
  assert.doesNotMatch(html + JSON.stringify(result), /private-/);
  const legacy = compareRequestHeaders(agent, snapshot);
  assert.equal(legacy.available, false);
  assert.ok(legacy.rows.every(row => row.change === undefined));
  assert.match(render(legacy), /未记录上游请求头/);
  assert.doesNotMatch(render(legacy), /provider\/2|已透传|未透传/);
});

test("LogsView keeps disabled request logs discoverable with an enable action", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <LogsView
        enabled={false}
        error=""
        filter={{ page: 1, pageSize: 25, status: "all" }}
        loading={false}
        onEnable={() => undefined}
        page={emptyLogPage}
        refreshLogs={() => undefined}
        updateFilter={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /请求日志已关闭/);
  assert.match(html, /启用请求日志/);
});

test("LogsView explains filtered empty results and translates page sizes", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <LogsView
        error=""
        filter={{ page: 1, pageSize: 25, query: "missing", status: "all" }}
        loading={false}
        page={emptyLogPage}
        refreshLogs={() => undefined}
        updateFilter={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /No request logs match the current filters\./);
  assert.match(html, /Clear filters/);
  assert.match(html, /25 \/ page/);
  assert.doesNotMatch(html, /\/ 页/);
});

test("LogsView shows Chinese log headers and combines protocol and streaming mode", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <LogsView
        error=""
        filter={{ page: 1, pageSize: 25, status: "all" }}
        loading={false}
        page={{ ...emptyLogPage, items: [{ ...sampleRequestLogEntry, apiKeyName: "开发" }], total: 1 }}
        refreshLogs={() => undefined}
        updateFilter={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  for (const label of ["Token", "API Key / 档案", "开发", "协议", "HTTP流式", "耗时", "花费"]) {
    assert.ok(html.includes(">" + label + "<"), label);
  }
  assert.doesNotMatch(html, />(令牌|模式|持续时间|成本)</);
});

test("compact logs show the key name and combined non-streaming protocol", () => {
  const entry = { ...sampleRequestLogEntry, apiKeyName: "团队测试", isStream: false };
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <LogsView compact error="" filter={{}} loading={false}
        page={{ ...emptyLogPage, items: [entry], total: 1 }}
        refreshLogs={() => undefined} updateFilter={() => undefined} />
    </AppI18nContext.Provider>
  );
  assert.match(html, /API Key \/ Profile · 团队测试/);
  assert.match(html, />HTTP非流式</);
});

test("AgentAnalysisView keeps session headings horizontal and shows cache rate and cost", () => {
  const session: AgentAnalysisSessionRow = {
    agent: "claude-code",
    avgDurationMs: 420,
    cacheRatio: 0.375,
    cacheReadTokens: 300,
    cacheTokens: 300,
    cacheWriteTokens: 100,
    client: "claude-code",
    costUsd: 1.25,
    durationMs: 900,
    errorCount: 0,
    id: "session-cache-cost",
    title: "Implement the inspector",
    inputTokens: 500,
    lastSeenAt: "2026-07-23T00:01:00.000Z",
    maxConcurrentRequests: 1,
    maxDurationMs: 500,
    models: ["claude-sonnet-4"],
    outputTokens: 100,
    p50DurationMs: 420,
    p95DurationMs: 500,
    p99DurationMs: 500,
    providers: ["anthropic"],
    requestCount: 2,
    sessionCount: 1,
    startedAt: "2026-07-23T00:00:00.000Z",
    subagentCallCount: 1,
    successRate: 1,
    toolCallCount: 1,
    topTools: [{ count: 1, name: "Read" }],
    totalTokens: 1000
  };
  const snapshot = {
    ...createEmptyAgentAnalysis("24h"),
    scannedRequestCount: 2,
    selectedSession: {
      conversation: [{
        agent: session.agent,
        assistant: {
          content: "I inspected the repo and found the README.",
          sourcePreview: false,
          sourceTruncated: false,
          truncated: false
        },
        createdAt: session.startedAt,
        durationMs: 420,
        id: 42,
        model: "claude-sonnet-4",
        provider: "anthropic",
        requestId: "request-with-cost",
        sessionId: session.id,
        statusCode: 200,
        user: {
          content: "inspect repo",
          sourcePreview: false,
          sourceTruncated: false,
          truncated: false
        }
      }],
      endpoints: [],
      errors: [],
      models: [],
      requests: [{
        agent: session.agent,
        cacheReadTokens: 300,
        cacheWriteTokens: 100,
        client: session.client,
        concurrentRequests: 1,
        costUsd: 0.25,
        createdAt: session.startedAt,
        durationMs: 420,
        id: 42,
        inputTokens: 500,
        method: "POST",
        model: "claude-sonnet-4",
        ok: true,
        outputTokens: 100,
        path: "/v1/messages",
        provider: "anthropic",
        requestId: "request-with-cost",
        routeReason: "default",
        sessionId: session.id,
        statusCode: 200,
        toolCallCount: 1,
        tools: ["Read"],
        totalTokens: 1000
      }],
      routes: [],
      session,
      statusCodes: [],
      subagents: [],
      tools: [],
      totals: session,
      trace: {
        agent: session.agent,
        durationMs: session.durationMs,
        endedAt: session.lastSeenAt,
        errorCount: 1,
        id: `${session.agent}:${session.id}`,
        llmRunCount: 1,
        maxDepth: 3,
        rootRunId: `agent:${session.agent}:${session.id}`,
        runCount: 4,
        runs: [
          {
            agent: session.agent,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            concurrentRequests: 1,
            depth: 1,
            durationMs: 80,
            endedAt: session.lastSeenAt,
            id: "tool:42:Read",
            inputTokens: 0,
            kind: "tool",
            name: "Read repository file",
            offsetMs: 120,
            outputTokens: 0,
            parentId: "llm:42",
            requestId: "request-with-cost",
            requestLogId: 42,
            sessionId: session.id,
            startedAt: session.startedAt,
            status: "success",
            statusCode: 200,
            tool: {
              callId: "call-read",
              input: {
                kind: "json",
                preview: "{\"path\":\"README.md\"}",
                sizeBytes: 20,
                truncated: false
              },
              result: {
                kind: "json",
                preview: "{\"ok\":true,\"files\":[\"README.md\"]}",
                sizeBytes: 33,
                truncated: false
              },
              resultRequestLogId: 42
            },
            toolName: "Read",
            totalTokens: 0
          },
          {
            agent: session.agent,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            concurrentRequests: 1,
            depth: 2,
            durationMs: 340,
            endedAt: session.lastSeenAt,
            id: "llm:42",
            inputTokens: 500,
            kind: "llm",
            model: "claude-sonnet-4",
            name: "Model run: claude-sonnet-4",
            offsetMs: 80,
            outputTokens: 100,
            parentId: "subagent:42",
            provider: "anthropic",
            requestId: "request-with-cost",
            requestLogId: 42,
            sessionId: session.id,
            startedAt: session.startedAt,
            status: "success",
            statusCode: 200,
            totalTokens: 1000
          },
          {
            agent: session.agent,
            cacheReadTokens: 300,
            cacheWriteTokens: 100,
            concurrentRequests: 1,
            costUsd: 0.25,
            depth: 1,
            durationMs: 420,
            endedAt: session.lastSeenAt,
            id: "subagent:42",
            inputTokens: 500,
            kind: "subagent",
            model: "claude-sonnet-4",
            name: "Subagent: repo-inspector",
            offsetMs: 0,
            outputTokens: 100,
            parentId: `agent:${session.agent}:${session.id}`,
            provider: "anthropic",
            requestId: "request-with-cost",
            requestLogId: 42,
            sessionId: session.id,
            startedAt: session.startedAt,
            status: "success",
            statusCode: 200,
            totalTokens: 1000
          },
          {
            agent: session.agent,
            cacheReadTokens: session.cacheReadTokens,
            cacheWriteTokens: session.cacheWriteTokens,
            concurrentRequests: session.maxConcurrentRequests,
            costUsd: 0.75,
            depth: 0,
            durationMs: session.durationMs,
            endedAt: session.lastSeenAt,
            id: `agent:${session.agent}:${session.id}`,
            inputTokens: session.inputTokens,
            kind: "agent",
            name: "Claude Code session",
            offsetMs: 0,
            outputTokens: session.outputTokens,
            sessionId: session.id,
            startedAt: session.startedAt,
            status: "partial",
            totalTokens: session.totalTokens
          }
        ] satisfies AgentAnalysisTraceRun[],
        sessionId: session.id,
        startedAt: session.startedAt,
        subagentRunCount: 1,
        toolRunCount: 1
      }
    },
    sessions: [session]
  };

  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <AgentAnalysisView
        agentFilter="all"
        error=""
        loading={false}
        range="24h"
        refreshAnalysis={() => undefined}
        setAgentFilter={() => undefined}
        setRange={() => undefined}
        setSelectedSession={() => undefined}
        snapshot={snapshot}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /持续时间/);
  assert.match(html, /子代理/);
  assert.match(html, /缓存率/);
  assert.match(html, /37\.50%/);
  assert.match(html, /成本/);
  assert.match(html, /会话记录/);
  assert.match(html, /调用链路/);
  assert.match(html, /aria-haspopup="dialog" aria-expanded="false"/);
  assert.doesNotMatch(html, /data-ui-dialog-root|<aside|收起详情/);
  assert.match(html, /会话轨迹/);
  assert.match(html, /Implement the inspector/);
  assert.match(html, /Token 分布/);
  assert.ok(html.indexOf("调用链路") >= 0);
  assert.ok(html.indexOf("调用链路") < html.indexOf("会话轨迹"));
  assert.ok(html.indexOf("会话轨迹") < html.indexOf("会话记录"));
  assert.ok(html.indexOf("Claude Code session") < html.indexOf("Subagent: repo-inspector"));
  assert.ok(html.indexOf("Subagent: repo-inspector") < html.indexOf("Model run: claude-sonnet-4"));
  assert.ok(html.indexOf("Model run: claude-sonnet-4") < html.indexOf("Read repository file"));
  assert.match(html, /部分失败/);
  assert.match(html, /Token/);
  assert.doesNotMatch(html, /令牌/);
  assert.match(html, /\$1\.25/);
  assert.match(html, /\$0\.75/);
  assert.doesNotMatch(html, /会话详情仅展示最新的/);
  assert.doesNotMatch(html, /1 \/ 2 条请求/);
  assert.match(html, /border-warning\/25/);
  assert.match(html, /min-w-\[64px\]/);
  assert.match(html, /whitespace-nowrap/);
});

test("AgentAnalysisView surfaces bounded analysis and missing session states", () => {
  const snapshot = {
    ...createEmptyAgentAnalysis("30d"),
    requestScanLimit: 5000,
    requestScanTruncated: true,
    scannedRequestCount: 5000
  };

  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <AgentAnalysisView
        agentFilter="all"
        error=""
        loading={false}
        range="30d"
        refreshAnalysis={() => undefined}
        selectedSession={{ agent: "codex", id: "missing-session" }}
        setAgentFilter={() => undefined}
        setRange={() => undefined}
        setSelectedSession={() => undefined}
        snapshot={snapshot}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /分析结果仅包含最新的/);
  assert.match(html, /5,000/);
  assert.match(html, /未找到该会话，或它不在当前时间范围内/);
  assert.doesNotMatch(html, /正在加载会话指标/);
});

test("#1801 LogsView shows missing HTTP status as neutral", () => {
  const entry = { ...sampleRequestLogEntry, ok: false, statusCode: 0 };
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <LogsView error="" filter={{ page: 1, pageSize: 25, status: "all" }} loading={false}
        page={{ ...emptyLogPage, items: [entry], total: 1 }} refreshLogs={() => undefined} updateFilter={() => undefined} />
    </AppI18nContext.Provider>
  );
  assert.match(html, /network-dot-unknown/);
  assert.doesNotMatch(html, /network-dot-error|network-state-pill-error/);
});

test("LogsView shows only input, output and cache counts in both list layouts", () => {
  for (const compact of [false, true]) {
    const entry = { ...sampleRequestLogEntry, inputTokens: 7, outputTokens: 4, cacheReadTokens: 3, totalTokens: 14 };
    const html = renderToStaticMarkup(
      <AppI18nContext.Provider value={appCopy.zh}>
        <LogsView compact={compact} error="" filter={{ page: 1, pageSize: 25, status: "all" }} loading={false}
          page={{ ...emptyLogPage, items: [entry, { ...entry, id: 2, cacheReadTokens: 0 }], total: 2 }}
          refreshLogs={() => undefined} updateFilter={() => undefined} />
      </AppI18nContext.Provider>
    );
    assert.match(html, />7 入 · 4 出 · 3 缓存</);
    assert.match(html, />7 入 · 4 出 · 0 缓存</);
    assert.doesNotMatch(html, />14(?: · |<)/);
  }
});

test("LogsView deduplicates identical route models, shows provider context, and combines protocol and mode", () => {
  const reroutedEntry: RequestLogEntry = {
    ...sampleRequestLogEntry,
    id: 2,
    requestedModel: "claude-opus-4",
    resolvedModel: "anthropic/claude-sonnet-4",
    isStream: false,
    costUsd: 0.024
  };
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <LogsView
        error=""
        filter={{ page: 1, pageSize: 25, status: "all" }}
        loading={false}
        page={{ ...emptyLogPage, items: [{ ...sampleRequestLogEntry, requestHeaders: { upgrade: "websocket" }, timeToFirstSignalMs: 42 }, reroutedEntry], total: 2 }}
        refreshLogs={() => undefined}
        updateFilter={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  for (const label of ["Protocol", "HTTP Non-streaming", "WebSocket Streaming", "TTFT", "42 ms", "Cost", "$0.01"]) {
    assert.ok(html.includes(">" + label + "<"), label);
  }
  assert.doesNotMatch(html, /network-column-resize-handle/);
  // Shows provider & client context in row
  assert.match(html, /anthropic · claude-code/);
  // Rerouted entry displays both requested and resolved model
  assert.match(html, /claude-opus-4/);
  assert.match(html, /claude-sonnet-4/);
});

test("route diagnostics show profile, rule, real target and distinguish retries from fallback", () => {
  const entry: RequestLogEntry = {
    ...sampleRequestLogEntry, requestedModel: "alias", resolvedModel: "final", provider: "Backup",
    responseModel: "public-alias", routeAttemptCount: 3,
    routeTrace: {
      attemptCount: 3, complete: true, hopCount: 3, truncated: false, version: 2,
      selection: { source: "profile", ruleName: "对话规则", ruleId: "r-1", profile: { agent: "codex", name: "开发", id: "dev" } },
      hops: [429, 503, 200].map((statusCode, i) => ({
        kind: "attempt", phase: "attempt", name: "RestAI", seq: i + 1, attempt: i + 1,
        changes: [], durationMs: 10, startedOffsetMs: 0, status: statusCode === 200 ? "ok" : "error",
        target: i === 2 ? { provider: "Backup", model: "final" } : { provider: "Primary", model: "first" },
        outcome: { statusCode, retryDelayMs: 123 }
      }))
    }
  };
  const render = (e: RequestLogEntry) => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}><RequestRouteDiagnostics entry={e} /></AppI18nContext.Provider>
  );
  const html = render(entry);
  assert.match(html, /Codex · 开发 · dev/);
  assert.match(html, /档案规则 · 对话规则 · r-1/);
  assert.match(html, /Primary\/first.*429.*上游限流.*重试.*等待 123 ms/);
  assert.match(html, /503.*上游服务不可用.*降级到备用模型.*Backup\/final.*200/);
  assert.doesNotMatch(html, /public-alias/);
  assert.match(renderToStaticMarkup(<LogExpandedDetails entry={entry} />), /开发 · 对话规则/);
  const legacy = render({ ...sampleRequestLogEntry, client: "Profile: untrusted", requestHeaders: { "x-miwu-profile": "forged" } });
  assert.match(legacy, /未记录/);
  assert.doesNotMatch(legacy, /forged|untrusted|默认路由/);
});

test("route diagnostics merge host attempt outcomes and ignore non-matching script evaluations", () => {
  const base = { changes: [], durationMs: 2, startedOffsetMs: 0, status: "ok" as const };
  const entry: RequestLogEntry = {
    ...sampleRequestLogEntry, routeTrace: {
      attemptCount: 2, complete: true, hopCount: 5, truncated: false, version: 2,
      hops: [
        { ...base, seq: 1, name: "router.script", kind: "decision", phase: "routing", decision: { source: "rule", ruleId: "missed" } },
        { ...base, seq: 2, name: "customer.rule-decision", kind: "decision", phase: "routing", decision: { source: "rule", ruleName: "chosen" } },
        { ...base, seq: 3, name: "prepare", kind: "attempt", phase: "attempt", attempt: 1, target: { model: "first", credentialId: "cred1" } },
        { ...base, seq: 4, name: "result", kind: "outcome", phase: "outcome", attempt: 1, outcome: { fallbackReason: "network-error", retryDelayMs: 80 } },
        { ...base, seq: 5, name: "prepare", kind: "attempt", phase: "attempt", attempt: 2, target: { model: "first", credentialId: "cred2" } }
      ]
    }
  };
  const html = renderToStaticMarkup(<AppI18nContext.Provider value={appCopy.en}>
    <RequestRouteDiagnostics entry={entry} /></AppI18nContext.Provider>);
  assert.match(html, /Global rule · chosen/);
  assert.match(html, /Network error.*Credential switch.*80 ms/);
  assert.doesNotMatch(html, /missed|cred1|cred2/);
});

test("LogExpandedDetails structures inspector with KPI strip, error banner, and tabbed payloads", () => {
  const failedEntry: RequestLogEntry = {
    ...sampleRequestLogEntry,
    error: "Upstream 429 rate limit exceeded",
    ok: false,
    statusCode: 429,
    routeTrace: {
      attemptCount: 1,
      complete: true,
      hopCount: 1,
      hops: [{
        changes: [],
        durationMs: 4,
        kind: "decision",
        name: "router.policy",
        phase: "routing",
        seq: 1,
        startedOffsetMs: 0,
        status: "ok"
      }],
      truncated: false,
      version: 2
    }
  };

  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <LogExpandedDetails entry={failedEntry} onClose={() => undefined} />
    </AppI18nContext.Provider>
  );

  assert.match(html, /HTTP 429/);
  assert.match(html, /Upstream 429 rate limit exceeded/);
  assert.match(html, /Response/);
  assert.match(html, /Request/);
  assert.match(html, /Route trace/);
  assert.match(html, /Technical details/);
});

test("AgentAnalysisView renders compact telemetry summary and clean session list without UA column", () => {
  const session: AgentAnalysisSessionRow = {
    agent: "claude-code",
    avgDurationMs: 420,
    cacheRatio: 0.45,
    cacheReadTokens: 450,
    cacheTokens: 450,
    cacheWriteTokens: 50,
    client: "claude-code",
    costUsd: 0.85,
    durationMs: 1200,
    errorCount: 1,
    id: "session-summary-check",
    inputTokens: 500,
    lastSeenAt: "2026-07-23T00:05:00.000Z",
    maxConcurrentRequests: 1,
    maxDurationMs: 600,
    models: ["claude-sonnet-4", "claude-haiku-3.5"],
    outputTokens: 200,
    p50DurationMs: 420,
    p95DurationMs: 600,
    p99DurationMs: 600,
    providers: ["anthropic"],
    requestCount: 4,
    sessionCount: 1,
    startedAt: "2026-07-23T00:00:00.000Z",
    subagentCallCount: 2,
    successRate: 0.75,
    toolCallCount: 6,
    topTools: [{ count: 4, name: "Read" }],
    totalTokens: 1200,
    userAgent: "claude-cli/1.0.0"
  };
  const snapshot = {
    ...createEmptyAgentAnalysis("7d"),
    scannedRequestCount: 4,
    sessions: [session],
    totals: {
      ...createEmptyAgentAnalysis("7d").totals,
      avgDurationMs: 420,
      cacheRatio: 0.45,
      costUsd: 0.85,
      errorCount: 1,
      p95DurationMs: 600,
      requestCount: 4,
      sessionCount: 1,
      subagentCallCount: 2,
      toolCallCount: 6,
      totalTokens: 1200
    }
  };

  const render = (value: typeof snapshot) => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <AgentAnalysisView
        agentFilter="all"
        error=""
        loading={false}
        range="7d"
        refreshAnalysis={() => undefined}
        setAgentFilter={() => undefined}
        setRange={() => undefined}
        setSelectedSession={() => undefined}
        snapshot={value}
      />
    </AppI18nContext.Provider>
  );

  const html = render(snapshot);
  const empty = render({ ...snapshot, sessions: [], scannedRequestCount: 105, totals: createEmptyAgentAnalysis("7d").totals });
  assert.match(empty, />0 Requests</);
  assert.doesNotMatch(empty, /105 Requests/);
  const many = render({
    ...snapshot,
    scannedRequestCount: 105,
    sessions: Array.from({ length: 105 }, (_, n) => ({ ...session, id: "paged-session-" + n })),
    totals: { ...snapshot.totals, sessionCount: 105, requestCount: 105 }
  });
  assert.match(many, />105</);
  assert.match(many, /Load more sessions/);
  assert.match(many, /paged-session-99/);
  assert.doesNotMatch(many, /paged-session-100/);

  // Clean zero-horizontal-scroll table omits UA column
  assert.doesNotMatch(html, /min-w-\[1420px\]/);
  assert.doesNotMatch(html, /claude-cli\/1\.0\.0/);
  // Shows summary metrics, model overflow count, cache rate, cost, and error filter
  assert.match(html, /45\.00%/);
  assert.match(html, /\$0\.85/);
  assert.match(html, /\+1/);
  assert.match(html, /Errors/);
  assert.match(html, /Subagents/);
});

test("trajectory previews preserve whitespace, unicode and truncation at prefix boundaries", () => {
  for (const value of [
    "", "  padded \n\t text", " ".repeat(2048), "a".repeat(180) + "\t".repeat(2048),
    "a".repeat(180) + "\t".repeat(2048) + "b", "\n".repeat(255) + "漢字🙂 ".repeat(350),
    "one  \t\n two".repeat(12000), "x".repeat(179) + "🙂"
  ]) {
    const compact = value.replace(/\s+/g, " ").trim();
    assert.equal(trajectoryNodePreview(value), compact.length > 180 ? compact.slice(0, 180) + "..." : compact);
  }
});

test("small response errors show the nested message immediately while large logs stay collapsed", () => {
  const json = { error: { message: "Unknown or ambiguous provider/model" } };
  const body = { json, text: JSON.stringify(json) };
  const paths = createInitialVisibleJsonPaths(body, "response");
  const markup = renderToStaticMarkup(
    <DiagnosticsJsonTree value={json} expandedPaths={paths} onToggle={() => undefined} />
  );
  assert.match(markup, /Unknown or ambiguous provider\/model/);
  assert.deepEqual([...paths], ["$", "$/error"]);
  assert.deepEqual([...createInitialVisibleJsonPaths(body, "request")], ["$"]);
  assert.equal(createInitialVisibleJsonPaths({ json, text: "x".repeat(200000) }, "response").size, 0);
});

test("worker previews preserve collapsed and expanded JSON tree markup across structured clone", () => {
  const full = {
    array: Array.from({ length: 300 }, (_, i) => i),
    object: { ["__proto__"]: "data", ...Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`key${i}`, i])) }
  };
  const preview = structuredClone(logJsonPreview(structuredClone(full)));
  for (const paths of [[], ["$"], ["$", "$/array", "$/object"]]) {
    const render = (value: unknown) => renderToStaticMarkup(
      <DiagnosticsJsonTree value={value} expandedPaths={new Set(paths)} onToggle={() => undefined} />
    );
    assert.equal(render(preview), render(full));
  }
});

test("Diagnostics primitives render accessible search, sliding switch, shimmer skeleton, and unified JSON tree", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <div>
        <DiagnosticsSearchInput aria-label="Filter items" onChange={() => undefined} value="claude" />
        <DiagnosticsSegmentedSwitch
          aria-label="Payload view"
          onChange={() => undefined}
          options={[
            { label: "Body", value: "body" },
            { count: 4, label: "Headers", value: "header" }
          ]}
          value="body"
        />
        <DiagnosticsCopyButton label="req-123" text="req-123" />
        <DiagnosticsSkeletonRows label="Loading rows" rows={3} variant="logs" />
        <DiagnosticsJsonTree value={{ model: "claude-sonnet-4", stream: true }} />
      </div>
    </AppI18nContext.Provider>
  );

  assert.match(html, /aria-label="Filter items"/);
  assert.match(html, /aria-label="Clear filters"/);
  assert.match(html, /data-active="true"/);
  assert.match(html, /data-sliding-item="true"/);
  assert.match(html, /req-123/);
  assert.match(html, /provider-skeleton-shimmer/);
  assert.match(html, /claude-sonnet-4/);
  assert.match(html, /ui-disclosure-enter/);
});

test("LogsView treats non-streaming as an active filter and shows the selected protocol", () => {
  for (const protocol of [undefined, "WebSocket"] as const) {
    const html = renderToStaticMarkup(
      <AppI18nContext.Provider value={appCopy.en}>
        <LogsView error="" filter={{ protocol, isStream: false }} loading={false} page={emptyLogPage}
          refreshLogs={() => undefined} updateFilter={() => undefined} />
      </AppI18nContext.Provider>
    );
    assert.match(html, protocol ? /WebSocket/ : /All protocols/);
    assert.match(html, /Non-streaming/);
    assert.match(html, /Clear filters/);
  }
});

test("Token distribution displays estimated shares and tool counts in Chinese", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <SessionTokenPanel usage={{ inputTokens: 1000, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }} configuredWindow={2000} outline={{
        provider: "test", model: "test-model", createdAt: new Date().toISOString(), total: 1000, estimatedTotal: false,
        tokens: { system: 100, definitions: 100, instructions: 60, skills: 40, user: 100, assistant: 50, reasoning: 30, calls: 20, results: 400, summary: 100 },
        tools: [{ name: "Read", count: 3, tokens: 400 }]
      }} />
    </AppI18nContext.Provider>
  );
  assert.match(html, /工具返回量排行/);
  for (const label of ["Skills", "回复", "推理", "工具调用"]) assert.ok(html.includes(">" + label + "</span>"));
  assert.match(html, /30%/);
  assert.match(html, /70%/);
  assert.doesNotMatch(html, /NaN/);
  assert.match(html, /Read/);
  assert.match(html, /40%/);
  assert.match(html, /50%/);
  assert.match(html, /剩余空间/);
});

test("Token distribution falls back to cumulative usage without bodies", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <SessionTokenPanel usage={{ inputTokens: 100, outputTokens: 20, cacheReadTokens: 70, cacheWriteTokens: 10 }} />
    </AppI18nContext.Provider>
  );
  assert.match(html, /会话累计用量/);
  assert.match(html, /35%/);
  assert.match(html, /缺少完整上下文/);
  assert.doesNotMatch(html, /工具返回量排行/);
});
