import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelMultiSelector } from "@ccr/ui/pages/home/components/model-selector.tsx";
import { ModelsView } from "@ccr/ui/pages/home/components/providers.tsx";
import { appConfigFixture } from "../fixtures/index.ts";

const models = Array.from({ length: 1000 }, (_, index) => `model-${String(index).padStart(3, "0")}`);
const config = appConfigFixture();
config.Providers = [{ name: "Local", models }];

test("the catalog mounts only an initial window of a large model list", () => {
  const html = renderToStaticMarkup(<ModelsView config={config} updateModelDescription={() => undefined} />);
  assert.match(html, /model-000/);
  assert.doesNotMatch(html, /model-999/);
  assert.ok(new Set(html.match(/model-\d+/g)).size < 60);
});

test("offscreen selections stay valid in a windowed model picker", () => {
  const html = renderToStaticMarkup(
    <ModelMultiSelector providers={config.Providers} value={["Local/model-999"]} onChange={() => undefined} />
  );
  assert.match(html, /model-000/);
  assert.doesNotMatch(html, /model-999|Unavailable selected models/);
  assert.ok(new Set(html.match(/model-\d+/g)).size < 60);
});
