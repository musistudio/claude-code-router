import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_TRAY_COMPONENT_VARIANTS } from "@ccr/core/contracts/app.ts";
import {
  buildSmoothCurve,
  normalizeTrayComponentVariants,
  normalizeTrayIconPreference,
  normalizeTrayWidgets,
  normalizeTrayWindowModules
} from "@ccr/ui/pages/tray/shared.tsx";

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

test("tray icon preference accepts supported values and safely defaults", () => {
  for (const value of ["violet", "orange", "cyan", "progress", "random"] as const) {
    assert.equal(normalizeTrayIconPreference(value), value);
  }
  assert.equal(normalizeTrayIconPreference(undefined), "random");
  assert.equal(normalizeTrayIconPreference("unsupported" as never), "random");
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
