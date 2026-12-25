import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildFlow, buildMatrix } from "@ccr/ui/lib/overview-analysis.ts";
import { DEFAULT_OVERVIEW_WIDGETS, LEGACY_DEFAULT_OVERVIEW_WIDGETS } from "@ccr/core/contracts/app.ts";
import { OverviewView } from "@ccr/ui/pages/home/components/dashboard.tsx";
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

test("saved overview settings always show analytics and flow together without layout controls", () => {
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
