import assert from "node:assert/strict";
import test from "node:test";
import { replacePersistedAppConfig } from "@miwu/core/config/config-repository.ts";
import { loadAppConfig, saveAppConfig } from "@miwu/core/config/config.ts";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";

test("legacy overview configs get five charts, while empty and custom layouts survive reloads", async () => {
  const { overviewCharts, overviewLayout, ...legacy } = createDefaultAppConfig();
  const account = { ...legacy.overviewWidgets[0], variant: "ring", id: "route-flow" };
  await replacePersistedAppConfig({ ...legacy, overviewWidgets: [account] });
  const initial = await loadAppConfig();
  assert.equal(initial.overviewCharts.length, 5);
  assert.equal(initial.overviewCharts.at(-1).id, "route-flow-2");
  assert.equal(initial.overviewWidgets[0].id, "route-flow");
  assert.equal(overviewCharts.at(-1).id, "route-flow");
  const custom = [
    { ...overviewCharts[1], metric: "tokens", size: "1:3", variant: "donut", enabled: false },
    { ...overviewCharts[0], dimension: "provider", variant: "flat" }
  ];
  await saveAppConfig({ ...initial, overviewCharts: custom, overviewLayout: ["model-mix", "route-flow", "request-heatmap"] });
  const saved = await loadAppConfig();
  assert.deepEqual(saved.overviewCharts, custom);
  assert.deepEqual(saved.overviewLayout, ["model-mix", "route-flow", "request-heatmap"]);
  await assert.rejects(saveAppConfig({ ...initial, overviewCharts: [] }), { statusCode: 409 });
  await saveAppConfig({ ...saved, overviewCharts: [] });
  const cleared = await loadAppConfig();
  assert.deepEqual(cleared.overviewCharts, []);
  assert.deepEqual(cleared.overviewLayout, ["route-flow"]);
  assert.deepEqual(cleared.overviewWidgets, initial.overviewWidgets);
});
test("mixed overview layouts migrate separate arrays and repair stale IDs without losing hidden or legacy items", async () => {
  const { overviewCharts, overviewWidgets, overviewLayout, ...others } = createDefaultAppConfig();
  const panel = overviewWidgets[0];
  const legacy = { id: "legacy", type: "metric", metric: "requests", enabled: true, size: "1:1", variant: "card" };
  const charts = [overviewCharts[2], { ...overviewCharts[0], enabled: false }];
  await replacePersistedAppConfig({ ...others, overviewCharts: charts, overviewWidgets: [panel, legacy, { ...panel, id: "lab" }] });
  const loaded = await loadAppConfig();
  assert.deepEqual(loaded.overviewLayout, ["requests-failures", "request-heatmap", "account-balance", "lab"]);
  const saved = await saveAppConfig({ ...loaded, overviewLayout: ["lab", "missing", "lab", "request-heatmap", "account-balance"] });
  assert.deepEqual(saved.overviewLayout, ["lab", "request-heatmap", "account-balance", "requests-failures"]);
  assert.equal(saved.overviewCharts[0].enabled, false);
  assert.deepEqual(saved.overviewWidgets.map(item => item.id), ["lab", "legacy", "account-balance"]);
});
