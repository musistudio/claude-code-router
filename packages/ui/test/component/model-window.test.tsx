import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelMultiSelector } from "@miwu/ui/pages/home/components/model-selector.tsx";
import { computePipelineSankeyLayout } from "@miwu/ui/pages/home/shared/route-map.ts";
import { appConfigFixture } from "../fixtures/index.ts";

const models = Array.from({ length: 1000 }, (_, index) => `model-${String(index).padStart(3, "0")}`);
const config = appConfigFixture();
config.Providers = [{ name: "Local", models }];

test("the routing canvas only expands a searchable page of unused models on demand", () => {
  const layout = (query?: string) => computePipelineSankeyLayout([], undefined, false, undefined, config.Providers, "",
    query === undefined ? undefined : { provider: "Local", query, page: 0 });
  assert.deepEqual(layout().modelNodes, []);
  const expanded = layout("");
  assert.equal(expanded.catalogPage?.total, models.length);
  assert.equal(expanded.modelNodes.length, 6);
  assert.equal(expanded.modelNodes[0].target.key, "Local/model-000");
  assert.deepEqual(layout("999").modelNodes.map(row => row.target.key), ["Local/model-999"]);
});

test("offscreen selections stay valid in a windowed model picker", () => {
  const html = renderToStaticMarkup(
    <ModelMultiSelector providers={config.Providers} value={["Local/model-999"]} onChange={() => undefined} />
  );
  assert.match(html, /model-000/);
  assert.doesNotMatch(html, /model-999|Unavailable selected models/);
  assert.ok(new Set(html.match(/model-\d+/g)).size < 60);
});
