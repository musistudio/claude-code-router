import { providerPresets } from "@miwu/core/providers/presets";
import { providerPresetIconUrls } from "@miwu/ui/pages/home/shared/options.ts";
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AccountSummaryPanel,
  AnimatedUsageChart,
  ChartShell,
  HealthPulsePanel,
  LiveTokenRatePanel,
  ModelPerformancePanel,
  ModelShareChart,
  RadialMetric,
  RangeSwitch,
  RequestHeatmapPanel,
  RingMetrics,
  RouteFlowPanel,
  SourceGrid,
  StatsGrid,
  TokenActivityPanel,
  TokenMixPanel,
  TrayStatusStrip
} from "@miwu/ui/pages/tray/components/index.ts";
import { accountIconColor, fallbackAccountColor } from "@miwu/ui/pages/tray/components/account-color.ts";
import { TrayApp, TrayRuntimeWidget } from "@miwu/ui/pages/tray/TrayApp.tsx";
import {
  applyTrayThemePreference, resolveTrayProviderIcon, calculateMeterPace, createSourceTabs, DEFAULT_TRAY_COMPONENT_VARIANTS,
  DEFAULT_TRAY_WIDGETS, normalizeTrayWidgets, trayWidgetsFromModules, trayWidgetVariantOptions, TRAY_WINDOW_MODULE_IDS
} from "@miwu/ui/pages/tray/shared.tsx";
import { accountSnapshots, installBrowserGlobals, usageRow, usageStats, usageTotals } from "../fixtures/index.ts";

installBrowserGlobals();

test("Tray and overview share preset artwork and respect custom icons", () => {
  const rasterPresets = new Set(["claudeapi", "code0", "infistar-ai", "runapi", "unity2"]);
  for (const { id, name } of providerPresets) {
    const icon = resolveTrayProviderIcon({ id, name, models: [] });
    assert.ok(icon, id);
    assert.equal(icon, providerPresetIconUrls[id], id);
    if (!rasterPresets.has(id)) assert.match(icon, /\.svg$/, id);
    assert.equal(resolveTrayProviderIcon({ id, name, models: [], icon: "/custom.png" }), "/custom.png");
  }
});

test("Tray theme follows the explicit app preference and resets to system", () => {
  applyTrayThemePreference("dark");
  assert.equal(document.documentElement.dataset.theme, "dark");

  applyTrayThemePreference("light");
  assert.equal(document.documentElement.dataset.theme, "light");

  applyTrayThemePreference("system");
  assert.equal(document.documentElement.dataset.theme, undefined);
});

test("TrayStatusStrip renders open and quit actions", () => {
  const html = renderToStaticMarkup(<TrayStatusStrip totalTokens={12500} />);

  assert.match(html, /aria-label="Open miwu"/);
  assert.match(html, /title="Open miwu"/);
  assert.match(html, /12\.5K tokens/);
  assert.match(html, /miwu/);
  assert.match(html, /aria-label="Quit"/);
});

test("SourceGrid keeps provider tabs in a single scrollable row with the selected state", () => {
  const html = renderToStaticMarkup(
    <SourceGrid
      selectedProvider="openai"
      tabs={[
        { id: "all", label: "All" },
        { id: "provider:openai", iconUrl: "data:image/png;base64,AA==", label: "OpenAI", provider: "openai" },
        { id: "provider:anthropic", label: "Anthropic", provider: "anthropic" }
      ]}
      onSelect={() => undefined}
    />
  );

  assert.match(html, /tray-sources flex [^"]*flex-nowrap [^"]*overflow-x-auto/);
  assert.match(html, /tray-source-tab [^"]*shrink-0/);
  assert.match(html, /data-icon-kind="all"/);
  assert.match(html, /data-icon-kind="provider"/);
  assert.match(html, /data-icon-kind="fallback"/);
  assert.match(html, /class="tray-source-tab[^"]*"[^>]* data-active="true"/);
  assert.match(html, />All<\/span>/);
  assert.match(html, />OpenAI<\/span>/);
  assert.match(html, />Anthropic<\/span>/);
});

test("Tray source tabs resolve configured, preset, local, and fallback provider icons", () => {
  const tabs = createSourceTabs([], [
    { icon: "data:image/png;base64,custom", models: [], name: "Custom Provider" },
    { baseUrl: "https://generativelanguage.googleapis.com", models: [], name: "Google Gemini" },
    { baseUrl: "https://chatgpt.com/backend-api/codex", models: [], name: "Codex API" },
    { models: [], name: "unknown" }
  ]);
  const tabByProvider = new Map(tabs.map((tab) => [tab.provider, tab]));

  assert.equal(tabByProvider.get("Custom Provider")?.iconUrl, "data:image/png;base64,custom");
  assert.ok(tabByProvider.get("Google Gemini")?.iconUrl);
  assert.ok(tabByProvider.get("Codex API")?.iconUrl);
  assert.notEqual(tabByProvider.get("Google Gemini")?.iconUrl, tabByProvider.get("Codex API")?.iconUrl);
  assert.equal(tabByProvider.get("unknown")?.iconUrl, undefined);
});

test("tray ranks usage before resolving icons for the seven visible providers", () => {
  const resolved: string[] = [];
  const configured = Array.from({ length: 20 }, (_, index) => ({
    name: `p${index}`,
    models: [],
    get icon() {
      resolved.push(this.name);
      return `icon-${index}`;
    }
  }));
  const rows = ["p19", "p6", "p19", "p7"].map((provider, index) =>
    usageRow(String(index), provider, { provider, requestCount: 1, totalTokens: 1 }));
  const tabs = createSourceTabs(rows, configured);
  const expected = ["p19", "p6", "p7", "p0", "p1", "p2", "p3"];
  assert.deepEqual(tabs.map(tab => tab.provider), [undefined, ...expected]);
  assert.deepEqual(resolved, expected);
});

test("account colors follow opaque logo hues and adapt monochrome icons to the theme", () => {
  const orange = accountIconColor(new Uint8ClampedArray([
    255, 255, 255, 255, 0, 0, 255, 0, 217, 119, 87, 255
  ]));
  assert.match(orange, /hsl\(15 /);
  assert.match(accountIconColor(new Uint8ClampedArray([77, 107, 254, 255])), /hsl\(230 /);
  assert.equal(accountIconColor(new Uint8ClampedArray([0, 0, 0, 255])), "light-dark(#25272b, #e4e6eb)");
  assert.equal(fallbackAccountColor("Provider"), fallbackAccountColor(" provider "));
});

test("AccountSummaryPanel covers empty and metered account states", () => {
  const emptyHtml = renderToStaticMarkup(<AccountSummaryPanel snapshots={[]} variant="bar" />);
  const meteredHtml = renderToStaticMarkup(
    <AccountSummaryPanel snapshots={accountSnapshots()} variant="stacked" onRefresh={() => undefined} />
  );
  const selectedHtml = renderToStaticMarkup(
    <AccountSummaryPanel accountProviders={["anthropic::secondary"]} snapshots={accountSnapshots()} variant="compact" />
  );

  assert.match(emptyHtml, /No account data configured/);
  assert.match(meteredHtml, /openai \/ Primary Key/);
  assert.match(meteredHtml, /anthropic \/ Secondary Key/);
  assert.match(meteredHtml, /5h quota/);
  assert.doesNotMatch(meteredHtml, /\$12\.34|Cash balance/);
  assert.deepEqual([...meteredHtml.matchAll(/data-layer="(\w+)"/g)].map((match) => match[1]),
    ["outer", "inner", "center"]);
  assert.match(meteredHtml, /5h quota · 42%/);
  assert.match(meteredHtml, /Weekly quota · 62%/);
  assert.doesNotMatch(meteredHtml, /tray-progress-track|data-signal/);
  assert.match(selectedHtml, /anthropic \/ Secondary Key/);
  assert.doesNotMatch(selectedHtml, /openai \/ Primary Key/);
});

test("all account styles nest the five-hour window under weekly quota regardless of source order", () => {
  const [account] = accountSnapshots();
  for (const meters of [account.meters, [...account.meters].reverse()]) {
    for (const variant of ["bar", "compact", "ring", "arc", "stacked"] as const) {
      const html = renderToStaticMarkup(<AccountSummaryPanel snapshots={[{ ...account, meters }]} variant={variant} />);
      assert.match(html, /data-window="parent".*?>Weekly quota<.*data-window="child".*?>5h quota</);
      assert.match(html, /aria-label="Weekly quota › 5h quota · 42%"/);
      assert.match(html, /data-window="parent".*?tray-quota-branch.*?<i[ >].*?data-window="child".*?<i[ >]/);
    }
  }
  const single = { ...account, meters: account.meters.slice(0, 1) };
  assert.doesNotMatch(renderToStaticMarkup(<AccountSummaryPanel snapshots={[single]} variant="stacked" />), /data-window=/);
});

test("stacked quotas use independent rings and light one dot per available reset", () => {
  const [account] = accountSnapshots();
  for (const remaining of [0, 2]) {
    const meters = [...account.meters].reverse().concat([{
      id: "codex_manual_resets", kind: "requests" as const, label: "Manual resets",
      unit: "resets", window: "manual-reset", remaining
    }]);
    const html = renderToStaticMarkup(<AccountSummaryPanel snapshots={[{ ...account, meters }]} variant="stacked" />);
    assert.match(html, /data-layer="outer"[^>]*><title>Weekly quota · 62%/);
    assert.match(html, /data-layer="inner"[^>]*><title>5h quota · 42%/);
    assert.match(html, /data-layer="center"[^>]*><text[^>]*>42%/);
    assert.equal(html.match(/<circle [^>]*opacity="1"/g)?.length ?? 0, remaining);
    assert.equal(html.match(/<circle /g)?.length, 4);
    assert.match(html, />42%</);
    assert.match(html, />62%</);
    assert.doesNotMatch(html, /Cash balance/);
  }
});

test("all account styles convert request quotas to remaining percentages and retain balances", () => {
  for (const variant of ["bar", "compact", "ring", "arc", "stacked"] as const) {
    const html = renderToStaticMarkup(<AccountSummaryPanel snapshots={accountSnapshots()} variant={variant} />);
    assert.match(html, />42%</);
    assert.match(html, />62%</);
    assert.match(html, /tray-balance-amount/);
    assert.match(html, />\$88</);
    assert.doesNotMatch(html, /42 requests|310 requests|62% · 62%/);
  }
});

test("a long standalone balance keeps the full amount and gives up the decorative icon", () => {
  const account = accountSnapshots()[1];
  const remaining = 123456789.123456;
  const html = renderToStaticMarkup(
    <AccountSummaryPanel variant="stacked" snapshots={[{
      ...account, meters: [{ ...account.meters[0], remaining }]
    }]} />
  );
  assert.match(html, /data-long="true"/);
  assert.ok(html.includes("$" + remaining.toLocaleString(undefined, { maximumFractionDigits: 6 })));
  assert.equal(html.match(/<img /g)?.length, 1);
});

test("quota percentages handle used-only, missing limits, zero and native percentages", () => {
  const [snapshot] = accountSnapshots();
  const meter = snapshot.meters[0];
  const render = (fields: Partial<typeof meter>) => renderToStaticMarkup(
    <AccountSummaryPanel variant="bar" snapshots={[{ ...snapshot, meters: [{ ...meter, ...fields }] }]} />
  );
  assert.match(render({ remaining: undefined, used: 33, limit: 200 }), />83.5%</);
  assert.match(render({ limit: undefined }), />—</);
  assert.match(render({ limit: undefined, unit: "%", remaining: 72 }), />72%</);
  assert.match(render({ remaining: 0 }), /width:0%/);
  assert.match(render({ remaining: 200 }), />100%</);
});

test("reset credits show count and expiry without a validity bar alongside weekly quota", () => {
  const [account] = accountSnapshots();
  const expiresAt = new Date(Date.now() + 21 * 3600000).toISOString();
  const meters = [account.meters[1], {
    id: "codex_manual_resets", kind: "requests" as const, label: "Manual resets",
    unit: "resets", remaining: 1, resetAt: expiresAt,
    details: [{ effectiveAt: new Date(Date.now() - 3600000).toISOString(), expiresAt }]
  }];
  for (const variant of ["bar", "compact", "ring", "arc", "stacked"] as const) {
    const html = renderToStaticMarkup(<AccountSummaryPanel snapshots={[{ ...account, meters }]} variant={variant} />);
    assert.match(html, /Manual resets \(expires in 21h\)/);
    assert.match(html, />1 resets</);
    assert.match(html, />62%</);
    assert.equal(html.match(/tray-progress-track/g)?.length ?? 0, variant === "bar" || variant === "compact" ? 1 : 0);
  }
});

test("AccountSummaryPanel prioritizes Codex manual reset meter with expiration", () => {
  const resetAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const resetEffectiveAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const html = renderToStaticMarkup(
    <AccountSummaryPanel
      snapshots={[
        {
          meters: [
            {
              id: "codex_primary_quota",
              kind: "quota",
              label: "Primary quota",
              limit: 100,
              remaining: 66,
              resetAt,
              unit: "%",
              window: "5h"
            },
            {
              id: "codex_secondary_quota",
              kind: "quota",
              label: "Secondary quota",
              limit: 100,
              remaining: 80,
              unit: "%",
              window: "weekly"
            },
            {
              id: "codex_manual_resets",
              kind: "requests",
              label: "Manual resets",
              details: [
                {
                  effectiveAt: resetEffectiveAt,
                  expiresAt: resetAt,
                  id: "reset-1"
                }
              ],
              remaining: 2,
              resetAt,
              unit: "resets",
              window: "manual-reset"
            }
          ],
          provider: "Codex API",
          source: "http-json",
          status: "ok",
          updatedAt: new Date().toISOString()
        }
      ]}
      variant="bar"
    />
  );

  assert.match(html, /5h quota/);
  assert.match(html, /Manual resets/);
  assert.match(html, /expires in/);
  assert.match(html, /2 resets/);
  assert.match(html, /width:/);
  assert.match(html, /Weekly quota/);
});

test("RangeSwitch renders every usage range option", () => {
  const html = renderToStaticMarkup(<RangeSwitch range="7d" onChange={() => undefined} />);

  assert.match(html, />Today<\/button>/);
  assert.match(html, />24h<\/button>/);
  assert.match(html, /class="tray-segmented-item[^"]*"[^>]* data-active="true"/);
  assert.match(html, />7d<\/button>/);
  assert.match(html, />30d<\/button>/);
});

test("ChartShell renders title, meta, and children", () => {
  const html = renderToStaticMarkup(
    <ChartShell meta="gpt-4.1" title="Token Flow">
      <span>chart body</span>
    </ChartShell>
  );

  assert.match(html, /Token Flow/);
  assert.match(html, /gpt-4\.1/);
  assert.match(html, /chart body/);
});

test("StatsGrid renders cards, compact, and pill variants", () => {
  const items = [
    { label: "Tokens", value: "12K" },
    { label: "Requests", value: "128" }
  ];
  const cardsHtml = renderToStaticMarkup(<StatsGrid items={items} variant="cards" />);
  const compactHtml = renderToStaticMarkup(<StatsGrid items={items} variant="compact" />);
  const pillsHtml = renderToStaticMarkup(<StatsGrid items={items} variant="pills" />);

  assert.match(cardsHtml, /grid-cols-2/);
  assert.match(compactHtml, /py-1\.5/);
  assert.match(pillsHtml, /rounded-full/);
  assert.match(`${cardsHtml}${compactHtml}${pillsHtml}`, /Tokens/);
  assert.match(`${cardsHtml}${compactHtml}${pillsHtml}`, /12K/);
});

test("AnimatedUsageChart renders line, area, bar, and sparkline output", () => {
  const series = usageStats().series;
  const lineHtml = renderToStaticMarkup(<AnimatedUsageChart chartId="line-chart" series={series} variant="line" />);
  const areaHtml = renderToStaticMarkup(<AnimatedUsageChart chartId="area-chart" series={series} variant="area" />);
  const barHtml = renderToStaticMarkup(<AnimatedUsageChart chartId="bar-chart" series={series} variant="bar" />);
  const sparkHtml = renderToStaticMarkup(<AnimatedUsageChart chartId="spark-chart" series={series} variant="sparkline" />);

  assert.match(lineHtml, /aria-label="Usage chart"/);
  assert.match(lineHtml, /line-chart-primary-fill/);
  assert.match(lineHtml, /stroke="var\(--mw-series, var\(--tray-blue\)\)"/);
  assert.match(areaHtml, /fill="url\(#area-chart-primary-fill\)"/);
  assert.match(barHtml, /<rect /);
  assert.match(sparkHtml, /stroke-width="1\.6"/);
});

test("TokenActivityPanel renders summary, grid, and legend", () => {
  const html = renderToStaticMarkup(<TokenActivityPanel series={usageStats().series} />);

  assert.match(html, /Activity/);
  assert.match(html, /Longest streak/);
  assert.match(html, /aria-label="Activity Tokens"/);
  assert.match(html, /data-ui-tooltip-trigger/);
  assert.equal(html.match(/data-ui-tooltip-trigger/g)?.length, 210);
  assert.doesNotMatch(html, /tray-activity-tooltip/);
  assert.doesNotMatch(html, /bg-slate-950/);
  assert.match(html, /Less/);
  assert.match(html, /More/);
});

test("TokenMixPanel renders bars, stacked, and share chart variants", () => {
  const totals = usageTotals();
  const barsHtml = renderToStaticMarkup(<TokenMixPanel totals={totals} variant="bars" />);
  const stackedHtml = renderToStaticMarkup(<TokenMixPanel totals={totals} variant="stacked" />);
  const donutHtml = renderToStaticMarkup(<TokenMixPanel totals={totals} variant="donut" />);

  assert.match(barsHtml, /Token Mix/);
  assert.match(barsHtml, /Input/);
  assert.match(barsHtml, /tray-tick-track/);
  assert.match(stackedHtml, /background-color:var\(--tray-blue\)/);
  assert.match(donutHtml, /aria-label="Share chart"/);
});

test("RingMetrics and RadialMetric render accessible radial charts", () => {
  const ringsHtml = renderToStaticMarkup(<RingMetrics totals={usageTotals()} variant="gauges" />);
  const radialHtml = renderToStaticMarkup(
    <RadialMetric centerUnit="tokens" centerValue="12K" color="rgb(45,212,191)" label="Cache 24%" value={0.24} variant="ring" />
  );

  assert.match(ringsHtml, /Circular metrics/);
  assert.equal(ringsHtml.match(/role="img"/g)?.length, 2);
  assert.match(ringsHtml, /Success/);
  assert.match(ringsHtml, /Cache/);
  assert.match(radialHtml, /aria-label="Cache 24%"/);
  assert.match(radialHtml, /12K/);
  assert.match(radialHtml, /tokens/);
});

test("ModelShareChart renders populated variants and empty state", () => {
  const rows = usageStats().models;
  const barsHtml = renderToStaticMarkup(<ModelShareChart rows={rows} variant="bars" />);
  const listHtml = renderToStaticMarkup(<ModelShareChart rows={rows} variant="list" />);
  const donutHtml = renderToStaticMarkup(<ModelShareChart rows={rows} variant="donut" />);
  const emptyHtml = renderToStaticMarkup(<ModelShareChart rows={[]} variant="bars" />);

  assert.match(barsHtml, /Model Share/);
  assert.match(barsHtml, /tray-tick-track/);
  assert.match(barsHtml, /gpt-4\.1/);
  assert.match(listHtml, /1\. gpt-4\.1/);
  assert.match(listHtml, /62%/);
  assert.match(donutHtml, /aria-label="Share chart"/);
  assert.match(emptyHtml, /No usage captured yet/);
  assert.match(emptyHtml, /tray-panel-subtle/);
});

test("TrayApp renders its shell components without browser runtime", () => {
  const trayHtml = renderToStaticMarkup(<TrayApp />);

  assert.match(trayHtml, /Usage Overview/);
  assert.match(trayHtml, /Open miwu/);
});

test("calculateMeterPace and AccountSummaryPanel render CodexBar pace marker and burn-down ETA", () => {
  const now = Date.now();
  const fastMeter = {
    id: "5h_quota",
    kind: "quota" as const,
    label: "5h quota",
    limit: 100,
    remaining: 25,
    resetAt: new Date(now + 4 * 3_600_000).toISOString(),
    unit: "%"
  };
  const pace = calculateMeterPace(fastMeter, now);
  assert.ok(pace);
  assert.equal(pace.tone, "fast");
  assert.ok(pace.etaLabel);
  assert.equal(pace.idealRemainingPercent, 80);

  const html = renderToStaticMarkup(
    <AccountSummaryPanel
      snapshots={[
        {
          meters: [fastMeter],
          provider: "Codex API",
          source: "http-json",
          status: "warning",
          updatedAt: new Date(now).toISOString()
        }
      ]}
      variant="bar"
    />
  );
  assert.match(html, /tray-pace-marker/);
  assert.match(html, /Burning fast/);
  assert.match(html, /Est\. run-out/);
});

test("New Tray analysis widgets render live stream, health pulse, heatmap, performance, and route flow", () => {
  const stats = usageStats();
  const routePoints = [
    {
      bucket: stats.series[0]?.bucket ?? "2026-12-20",
      client: "claude-code",
      costUsd: 12.4,
      durationMs: 14000,
      errorCount: 1,
      model: "claude-sonnet-4.5",
      provider: "anthropic",
      requestCount: 10,
      successCount: 9,
      totalTokens: 120000
    },
    {
      bucket: stats.series[1]?.bucket ?? "2026-12-21",
      client: "codex",
      costUsd: 8.2,
      durationMs: 9500,
      errorCount: 0,
      model: "gpt-6.2-sol",
      provider: "openai",
      requestCount: 8,
      successCount: 8,
      totalTokens: 96000
    }
  ];
  const enrichedStats = { ...stats, routeSeries: routePoints };

  const liveHtml = renderToStaticMarkup(
    <LiveTokenRatePanel liveRate={{ activeRequests: 2, tokensPerSecond: 84.6 }} samples={[0, 24, 62, 84.6]} />
  );
  assert.match(liveHtml, /Live Stream/);
  assert.match(liveHtml, /2 active streams/);
  assert.match(liveHtml, /84\.6/);
  assert.match(liveHtml, /tray-live-dot-active/);
  assert.match(liveHtml, /preserveAspectRatio="none"/);
  assert.match(liveHtml, /vector-effect="non-scaling-stroke"/);
  assert.match(liveHtml, /<circle cx="100%"/);

  const pulseHtml = renderToStaticMarkup(<HealthPulsePanel series={stats.series} totals={stats.totals} />);
  assert.match(pulseHtml, /Health Pulse/);
  assert.match(pulseHtml, /tray-pulse-bar/);

  const heatHtml = renderToStaticMarkup(<RequestHeatmapPanel stats={enrichedStats} />);
  assert.match(heatHtml, /Request Heatmap/);
  assert.match(heatHtml, /claude-sonnet-4\.5/);
  assert.match(heatHtml, /tray-heat-cell/);

  const perfHtml = renderToStaticMarkup(<ModelPerformancePanel points={routePoints} />);
  assert.match(perfHtml, /Model Performance/);
  assert.match(perfHtml, /claude-sonnet-4\.5/);
  assert.match(perfHtml, /gpt-6\.2-sol/);

  const flowHtml = renderToStaticMarkup(<RouteFlowPanel points={routePoints} />);
  assert.match(flowHtml, /Route Flow/);
  assert.match(flowHtml, /claude-code/);
  assert.match(flowHtml, /anthropic/);
  assert.match(flowHtml, /gpt-6\.2-sol/);
});

test("pie shares draw a full disk for a single category and only the track when empty", () => {
  const rows = usageStats().models.slice(0, 1);
  const full = renderToStaticMarkup(<ModelShareChart rows={rows} variant="pie" />);
  assert.equal(full.match(/A22 22/g)?.length, 2);
  assert.match(full, /tray-share-key/);
  const empty = renderToStaticMarkup(<ModelShareChart rows={[{ ...rows[0], totalTokens: 0 }]} variant="pie" />);
  assert.doesNotMatch(empty, /tray-share-slice|NaN|Infinity/);
});

test("default tray includes the complete gallery while explicit layouts remain intact", () => {
  assert.deepEqual(normalizeTrayWidgets(undefined), DEFAULT_TRAY_WIDGETS);
  assert.deepEqual(DEFAULT_TRAY_WIDGETS.map(widget => widget.type), TRAY_WINDOW_MODULE_IDS.filter(id => id !== "footer"));
  assert.equal(DEFAULT_TRAY_WIDGETS.find(widget => widget.type === "account")?.variant, "ring");
  const saved = [{ id: "my-meter", type: "account", variant: "bar", accountProviders: ["a", "b"] }];
  assert.deepEqual(normalizeTrayWidgets(saved), saved);
  assert.deepEqual(normalizeTrayWidgets([]), []);
});

test("tray counts one recovered request and keeps unpriced costs unknown", () => {
  const totals = usageTotals({
    requestCount: 2, clientRequestCount: 1, successCount: 1, successRate: 1, errorCount: 0,
    costUsd: 0, costStatus: "unknown", unpricedAttemptCount: 2
  });
  const stats = usageStats("30d", { totals, series: [{ ...totals, bucket: "today", label: "Today" }] });
  const html = renderToStaticMarkup(<TrayRuntimeWidget
    widget={{ id: "stats", type: "stats" }} index={0} selectedRange="30d"
    activeStats={stats} activeTotals={totals} topModel={stats.models[0]}
    accountSnapshots={[]} accountRefreshing={false} configuredProviders={[]} tabs={[]}
    liveRate={{ activeRequests: 0, tokensPerSecond: 0 }} liveRateSamples={[]}
    onChangeRange={() => {}} onRefreshAccount={() => {}} onSelectProvider={() => {}}
  />);
  assert.match(html, />1</);
  assert.match(html, />Unknown</);
  assert.doesNotMatch(html, /\$0\.00|>2</);
  const pulse = renderToStaticMarkup(<HealthPulsePanel totals={totals} series={stats.series} />);
  assert.match(pulse, /Today: 1 requests, 0 Errors/);
  const rings = renderToStaticMarkup(<RingMetrics totals={totals} variant={DEFAULT_TRAY_COMPONENT_VARIANTS.rings} />);
  assert.match(rings, />1</);
  assert.doesNotMatch(rings, />2</);
});

test("every registered tray widget and variant renders through the runtime", () => {
  const stats = usageStats("30d", {
    routeSeries: [{
      bucket: "2026-06-20T00:00:00.000Z", client: "cli", provider: "openai", model: "test",
      requestCount: 4, errorCount: 1, successCount: 3, totalTokens: 1000, costUsd: .12, durationMs: 1800
    }]
  });
  const widgets = trayWidgetsFromModules([...TRAY_WINDOW_MODULE_IDS], DEFAULT_TRAY_COMPONENT_VARIANTS);
  assert.deepEqual(widgets.map(w => w.type), TRAY_WINDOW_MODULE_IDS.filter(id => id !== "footer"));
  for (const [index, widget] of widgets.entries()) {
    const variants = trayWidgetVariantOptions(widget.type).map(option => option.value);
    for (const variant of variants.length ? variants : [undefined]) {
      const html = renderToStaticMarkup(<TrayRuntimeWidget
        widget={{ ...widget, variant }} index={index} selectedRange="30d"
        activeStats={stats} activeTotals={stats.totals} topModel={stats.models[0]}
        accountSnapshots={accountSnapshots()} accountRefreshing={false}
        configuredProviders={[]} tabs={createSourceTabs(stats.models, [])}
        liveRate={{ activeRequests: 1, tokensPerSecond: 12 }} liveRateSamples={[2, 6, 12]}
        onChangeRange={() => {}} onRefreshAccount={() => {}} onSelectProvider={() => {}}
      />);
      assert.ok(html.includes("tray-"), widget.type);
      assert.doesNotMatch(html, /NaN|Infinity/, widget.type);
    }
  }
});
