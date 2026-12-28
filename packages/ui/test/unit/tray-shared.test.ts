import { formatTrayText, normalizeTrayText, remainingBalance, trayBalanceMeter } from "@miwu/core/contracts/tray-text";
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_TRAY_COMPONENT_VARIANTS } from "@miwu/core/contracts/app.ts";
import { readTrayUsage } from "@miwu/ui/pages/tray/usage-polling.ts";
import { usageStats } from "../fixtures/index.ts";
import {
  buildSmoothCurve,
  normalizeTrayComponentVariants,
  normalizeTrayWidgets,
  normalizeTrayWindowModules
} from "@miwu/ui/pages/tray/shared.tsx";

test("tray usage reads reuse only the matching range and provider and advance the header clock", async () => {
  const calls: unknown[] = [];
  const snapshot = usageStats("30d");
  const miwu = {
    getUsageStats: async () => assert.fail("unexpected full read"),
    pollUsageStats: async (range: string, filter: object, revision?: string) => {
      calls.push([range, filter, revision]);
      return revision
        ? { generatedAt: "later", revision }
        : { generatedAt: snapshot.generatedAt, revision: "r1", snapshot };
    }
  };
  const month = await readTrayUsage(miwu, "30d", undefined);
  assert.equal(month.snapshot, snapshot);
  const hit = await readTrayUsage(miwu, "30d", undefined, month.cursor);
  assert.equal(hit.snapshot, undefined);
  assert.equal(hit.generatedAt, "later");
  const provider = await readTrayUsage(miwu, "30d", "lab", hit.cursor);
  await readTrayUsage(miwu, "24h", "lab", provider.cursor);
  await readTrayUsage(miwu, "30d", "lab", provider.cursor);
  assert.deepEqual(calls, [
    ["30d", { includeProxy: true }, undefined],
    ["30d", { includeProxy: true }, "r1"],
    ["30d", { provider: "lab" }, undefined],
    ["24h", { provider: "lab" }, undefined],
    ["30d", { provider: "lab" }, "r1"]
  ]);
});

test("tray supports older bridges and recovers when an unknown revision has no payload", async () => {
  const snapshot = usageStats("7d");
  const bridge = { getUsageStats: async () => snapshot };
  assert.equal((await readTrayUsage(bridge, "7d", undefined)).snapshot, snapshot);
  const unknown = await readTrayUsage({
    ...bridge,
    pollUsageStats: async () => ({ generatedAt: "later", revision: "unknown" })
  }, "7d", undefined);
  assert.equal(unknown.snapshot, snapshot);
  assert.equal(unknown.generatedAt, snapshot.generatedAt);
  assert.equal(unknown.cursor.revision, undefined);
});

test("tray window modules reject unknown values and remove duplicates without reordering", () => {
  assert.deepEqual(
    normalizeTrayWindowModules(["stats", "unknown", "header", "stats", "footer"]),
    ["stats", "header", "footer"]
  );
});

test("tray component variants retain valid values and fall back independently", () => {
  assert.deepEqual(
    normalizeTrayComponentVariants({
      account: "arc",
      modelShare: "invalid",
      rings: "gauges",
      stats: "pills",
      tokenFlow: "sparkline",
      tokenMix: "donut"
    }),
    {
      account: "arc",
      modelShare: DEFAULT_TRAY_COMPONENT_VARIANTS.modelShare,
      rings: "gauges",
      stats: "pills",
      tokenFlow: "sparkline",
      tokenMix: "donut"
    }
  );
  assert.deepEqual(normalizeTrayComponentVariants(null), DEFAULT_TRAY_COMPONENT_VARIANTS);
});

test("tray widgets normalize ids and variants, pin top widgets, and dedupe singletons", () => {
  const widgets = normalizeTrayWidgets([
    { accountProvider: "openai::primary", accountProviders: ["anthropic::secondary", "openai::primary", " "], id: " custom-account ", type: "account", variant: "arc" },
    { id: "", type: "header", variant: "ignored" },
    { id: "duplicate-header", type: "header" },
    { type: "source-tabs" },
    { id: "invalid-variant", type: "stats", variant: "unknown" },
    { type: "not-a-widget" },
    null
  ]);

  assert.deepEqual(widgets, [
    { id: "header", type: "header" },
    { id: "source-tabs", type: "source-tabs" },
    { accountProviders: ["anthropic::secondary", "openai::primary"], id: "custom-account", type: "account", variant: "arc" },
    { id: "invalid-variant", type: "stats", variant: DEFAULT_TRAY_COMPONENT_VARIANTS.stats }
  ]);
});

test("legacy tray modules migrate into widgets with current variant preferences", () => {
  assert.deepEqual(
    normalizeTrayWidgets(undefined, ["stats", "header", "footer", "source-tabs"], { stats: "pills" }),
    [
      { id: "header", type: "header" },
      { id: "source-tabs", type: "source-tabs" },
      { id: "stats", type: "stats", variant: "pills" }
    ]
  );
});

test("tray widgets support new analysis module types", () => {
  const widgets = normalizeTrayWidgets([
    { id: "live-rate", type: "live-rate" },
    { id: "health-pulse", type: "health-pulse" },
    { id: "request-heatmap", type: "request-heatmap" },
    { id: "model-performance", type: "model-performance" },
    { id: "route-flow", type: "route-flow" }
  ]);
  assert.deepEqual(
    widgets.map((widget) => widget.type),
    ["live-rate", "health-pulse", "request-heatmap", "model-performance", "route-flow"]
  );
});

test("tray text preserves legacy rate-only settings and allows the icon alone", () => {
  assert.deepEqual(normalizeTrayText(undefined), { order: ["rate", "tokens", "balance"], showTokens: true, style: "standard" });
  const rateOnly = normalizeTrayText(undefined, true);
  assert.equal(formatTrayText(rateOnly, 278, 0), "0 tok/s");
  assert.equal(formatTrayText(rateOnly, 278, undefined), "");
  assert.deepEqual(normalizeTrayText({ balance: { provider: "lab" }, style: "bad" }), normalizeTrayText(undefined));
});

test("tray text combines live speed, daily totals and a specific credential balance", () => {
  const config = normalizeTrayText({ balance: { provider: "lab", credentialId: "second", meterId: "credit" } });
  const credit = { id: "credit", label: "Credit", kind: "balance", unit: "USD", limit: 20, used: 12 } as const;
  const account = { provider: "lab", status: "ok", source: "standard", updatedAt: "" } as const;
  const meter = trayBalanceMeter([
    { ...account, meters: [{ ...credit, remaining: 0 }] },
    { ...account, credentialId: "second", meters: [credit] }
  ], config.balance);
  assert.equal(formatTrayText(config, 278, 12, meter), "12 tok/s · 278 tokens · $8");
  assert.equal(formatTrayText({ ...config, style: "compact" }, 12000, 12, meter), "12t/s 12Kt $8");
  assert.equal(formatTrayText(config, 0, undefined), "0 tokens · —");
  const reordered = normalizeTrayText({ ...config, order: ["balance", "balance", "unknown", "tokens"] });
  assert.deepEqual(reordered.order, ["balance", "tokens", "rate"]);
  assert.equal(formatTrayText(reordered, 278, 12, meter), "$8 · 278 tokens · 12 tok/s");
  assert.equal(formatTrayText({ ...reordered, showTokens: false, style: "compact" }, 278, 12, meter), "$8 12t/s");
  assert.equal(remainingBalance({ ...credit, remaining: 0 }), 0);
  assert.equal(remainingBalance({ ...credit, limit: undefined, unit: "%" }), 88);
});

test("usage cursor samples the same cubic as the plotted line without overshooting", () => {
  const bounds = { left: 0, right: 60, top: 0, bottom: 40 };
  const points = [{ x: 0, y: 40 }, { x: 30, y: 10 }, { x: 60, y: 35 }];
  const curve = buildSmoothCurve(points, bounds);
  points.forEach((point, index) => assert.deepEqual(curve.sample(index), point));
  assert.deepEqual(curve.sample(.5), { x: 15, y: 21.25 });
  for (let i = 0; i <= 200; i++) {
    const point = curve.sample(i / 100);
    assert.ok(point.y >= 10 && point.y <= (i <= 100 ? 40 : 35));
  }
  assert.deepEqual(buildSmoothCurve(points.slice(0, 1), bounds).sample(1), points[0]);
  assert.equal(buildSmoothCurve([], bounds).path, "");
});
