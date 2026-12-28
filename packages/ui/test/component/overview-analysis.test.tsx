import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildFlow, buildMatrix } from "@miwu/ui/lib/overview-analysis.ts";
import { DEFAULT_OVERVIEW_WIDGETS, LEGACY_DEFAULT_OVERVIEW_WIDGETS } from "@miwu/core/contracts/app.ts";
import { normalizeOverviewCharts, OVERVIEW_CHART_TYPES } from "@miwu/core/contracts/overview.ts";
import { OverviewView } from "@miwu/ui/pages/home/components/dashboard.tsx";
import { installBrowserGlobals, usageStats } from "../fixtures/index.ts";

installBrowserGlobals();

const points = Array.from({ length: 28 }, (_, i) => ({
  bucket: i % 2 ? "2026-06-19" : "2026-06-20",
  client: "agent-" + i, model: "model-" + (i % 8), provider: "provider-" + (i % 7),
  requestCount: 2, successCount: 1, errorCount: 1, costUsd: i / 8, totalTokens: i * 2, durationMs: 20
}));

test("overview aggregates sparse times and keeps overflow in both axes and all three flow metrics", () => {
  for (const dimension of ["provider", "model"] as const) {
    const { rows, columns } = buildMatrix(usageStats("7d", { routeSeries: points }), dimension);
    assert.equal(rows.length, 6);
    assert.equal(rows.at(-1)?.name, "");
    assert.equal(columns[0].bucket, "2026-06-19");
    assert.equal(columns.at(-1)?.total.requestCount, 0);
    assert.equal(columns.flatMap(c => c.cells).reduce((sum, cell) => sum + cell.requestCount, 0), 56);
  }
  for (const metric of ["requestCount", "totalTokens", "costUsd"] as const) {
    const { paths, axes, total } = buildFlow(points, metric);
    assert.equal(total, points.reduce((sum, p) => sum + p[metric], 0));
    axes.forEach((axis, col) => axis.nodes.forEach((node, i) => {
      assert.equal(paths.filter(p => p.indices[col] === i).reduce((sum, p) => sum + p.value, 0), node[metric]);
    }));
  }
});

test("old account settings without a chart layout still show the five original analyses", () => {
  const previous = LEGACY_DEFAULT_OVERVIEW_WIDGETS
    .filter(widget => ["system-status", "metric", "account-balance"].includes(widget.type))
    .map(widget => widget.metric === "total-tokens"
      ? { ...widget, id: "metric-avg-latency", metric: "avg-latency" as const } : widget);
  for (const widgets of [DEFAULT_OVERVIEW_WIDGETS, previous, []]) {
    for (const routeSeries of [points, []]) {
      const html = renderToStaticMarkup(<OverviewView overviewWidgets={widgets}
        providerAccounts={[]} setUsageRange={() => {}} usageRange="7d" usageStats={usageStats("7d", { routeSeries })} />);
      for (const label of ["Request heatmap", "Route flow", "Model performance", "Requests and failures", "Model mix"]) {
        assert.ok(html.includes(label), label);
      }
      if (routeSeries.length) assert.match(html, /oa-stream/);
      assert.doesNotMatch(html, /Overview layout|>Compact<|>Detailed<|NaN|Infinity|data-overview-widget-id="(metric-|system-status)/);
    }
  }
});

test("overview distinguishes recovered requests and unpriced attempts from free usage", () => {
  const render = (costStatus: "unknown" | "partial" | "complete", costUsd: number, unpricedAttemptCount: number) => {
    const stats = usageStats("7d");
    stats.totals = {
      ...stats.totals, requestCount: 2, attemptCount: 2, clientRequestCount: 1, firstAttemptFailureCount: 1,
      recoveredRequestCount: 1, successCount: 1, successRate: 1, errorCount: 0, costStatus, costUsd, unpricedAttemptCount
    };
    stats.routeSeries = [{ ...points[0], errorCount: 0, costUsd, unpricedAttemptCount }];
    return renderToStaticMarkup(<OverviewView overviewWidgets={[]} overviewCharts={normalizeOverviewCharts([
      { type: "model-performance" }, { type: "model-mix", metric: "cost" }, { type: "route-flow", metric: "cost" }
    ])} providerAccounts={[]} setUsageRange={() => {}} usageRange="7d" usageStats={stats} />)
      .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  };
  const unknown = render("unknown", 0, 2);
  for (const label of ["Client requests 1", "Upstream attempts 2", "First attempt failures 1", "Recovered requests 1",
    "Final success rate 100%", "Estimated cost Unknown", "Unpriced attempts 2"]) {
    assert.ok(unknown.includes(label), label);
  }
  assert.doesNotMatch(unknown, /\$0\.00/);
  const partial = render("partial", 0.25, 1);
  assert.match(partial, /Known cost \$0\.25/);
  assert.match(partial, /Unpriced attempts 1/);
  assert.match(render("complete", 0, 0), /Estimated cost \$0\.00/);
});

test("aggregate-only responses keep bucket counts without inventing routes", () => {
  const stats = usageStats("7d");
  const html = renderToStaticMarkup(<OverviewView overviewWidgets={DEFAULT_OVERVIEW_WIDGETS}
    providerAccounts={[]} setUsageRange={() => {}} usageRange="7d" usageStats={stats} />);
  assert.match(html, /Route details unavailable/);
  assert.match(html, /oa-callout/);
  assert.doesNotMatch(html, /oa-stream|Usage Trend|System status/);
  for (const { bucket, requestCount, errorCount } of stats.series) {
    assert.ok(html.includes(`${bucket} · Requests ${requestCount} · Errors ${errorCount}`));
  }
});
test("chart layouts keep order, custom sizing, per-instance defaults and hidden state", () => {
  const render = (value: unknown) => renderToStaticMarkup(<OverviewView overviewWidgets={[]}
    overviewCharts={normalizeOverviewCharts(value)} onSaveLayout={async () => true}
    providerAccounts={[]} setUsageRange={() => {}} usageRange="7d" usageStats={usageStats("7d", { routeSeries: points })} />);
  const html = render([
    { type: "model-mix", variant: "donut", metric: "tokens", size: "1:3" },
    { type: "request-heatmap", variant: "flat", dimension: "provider", size: "3:3" },
    { type: "model-mix", variant: "bars", metric: "requests" },
    { type: "route-flow", enabled: false }
  ]);
  assert.deepEqual([...html.matchAll(/data-overview-chart-id="([^"]+)"/g)].map(match => match[1]),
    ["model-mix", "request-heatmap", "model-mix-2"]);
  assert.match(html, /data-size="1:3" style="grid-column-end:span 1;grid-row-end:span 3"/);
  assert.match(html, /oa-donut/);
  assert.match(html, /oa-total/);
  assert.match(html, /aria-pressed="true">Tokens/);
  assert.match(html, /data-flat="true"/);
  assert.match(html, /provider-\d/);
  assert.doesNotMatch(html, /Route flow|oa-stream|oa-meter|Model performance/);
  for (const empty of [[], [{ type: "route-flow", enabled: false }]]) {
    assert.doesNotMatch(render(empty), /oa-board|Route flow|Request heatmap/);
    assert.match(render(empty), /Customize layout/);
  }
});

test("each catalog style renders real data and invalid chart settings are normalized", () => {
  const charts = normalizeOverviewCharts(OVERVIEW_CHART_TYPES.flatMap(def => def.variants.map(variant => ({ type: def.type, variant }))));
  const html = renderToStaticMarkup(<OverviewView overviewWidgets={[]} overviewCharts={charts}
    providerAccounts={[]} setUsageRange={() => {}} usageRange="7d" usageStats={usageStats("7d", { routeSeries: points })} />);
  assert.equal((html.match(/<table>/g) ?? []).length, 3);
  assert.match(html, /oa-stream/);
  assert.match(html, /oa-histogram/);
  assert.match(html, /oa-meter/);
  assert.doesNotMatch(html, /NaN|Infinity/);
  assert.deepEqual(normalizeOverviewCharts([null, { type: "unknown" }, {
    id: "account-balance", type: "route-flow", size: "5:1", variant: "flat", metric: "auto", dimension: "model"
  }], DEFAULT_OVERVIEW_WIDGETS), [
    { id: "route-flow", type: "route-flow", enabled: true, size: "4:2", variant: "sankey", metric: "requests" }
  ]);
});
test("charts and balance cards occupy the same grid with move and resize handles in mixed order", () => {
  const html = renderToStaticMarkup(<OverviewView overviewWidgets={DEFAULT_OVERVIEW_WIDGETS}
    overviewCharts={normalizeOverviewCharts([{ type: "model-performance" }, { type: "route-flow" }])}
    overviewLayout={["route-flow", "account-balance", "model-performance"]} onSaveLayout={async () => true}
    providerAccounts={[]} setUsageRange={() => {}} usageRange="7d" usageStats={usageStats("7d", { routeSeries: points })} />);
  assert.deepEqual([...html.matchAll(/data-overview-item-id="([^"]+)"/g)].map(match => match[1]),
    ["route-flow", "account-balance", "model-performance"]);
  assert.equal((html.match(/data-handle="move"/g) ?? []).length, 3);
  assert.equal((html.match(/data-handle="resize"/g) ?? []).length, 3);
  assert.equal((html.match(/class="oa-board"/g) ?? []).length, 1);
});
