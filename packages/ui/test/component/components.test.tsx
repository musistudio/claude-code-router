import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge } from "@miwu/ui/components/ui/badge.tsx";
import { Button } from "@miwu/ui/components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@miwu/ui/components/ui/card.tsx";
import { Checkbox } from "@miwu/ui/components/ui/checkbox.tsx";
import { Dialog, DialogContent } from "@miwu/ui/components/ui/dialog.tsx";
import { Input } from "@miwu/ui/components/ui/input.tsx";
import { Label } from "@miwu/ui/components/ui/label.tsx";
import { PopoverPortal } from "@miwu/ui/components/ui/popover.tsx";
import { Select } from "@miwu/ui/components/ui/select.tsx";
import { Switch } from "@miwu/ui/components/ui/switch.tsx";
import { Tabs, TabsList, TabsTrigger } from "@miwu/ui/components/ui/tabs.tsx";
import { Textarea } from "@miwu/ui/components/ui/textarea.tsx";
import { Tooltip, TooltipPortal } from "@miwu/ui/components/ui/tooltip.tsx";
import { collapseSidebarToExpandInspectorMorph, playPauseMorph } from "@miwu/ui/lib/morph-icon.ts";

test("Button renders default button semantics and variant classes", () => {
  const html = renderToStaticMarkup(
    <Button className="extra-action" size="iconSm" variant="outline">
      Run
    </Button>
  );

  assert.match(html, /^<button /);
  assert.match(html, /type="button"/);
  assert.match(html, /border-input/);
  assert.match(html, /h-7/);
  assert.match(html, /w-7/);
  assert.match(html, /extra-action/);
  assert.match(html, />Run<\/button>$/);
});

test("Button unstyled mode keeps caller supplied styling only", () => {
  const html = renderToStaticMarkup(
    <Button className="plain-button" unstyled>
      Plain
    </Button>
  );

  assert.match(html, /class="plain-button"/);
  assert.match(html, /type="button"/);
  assert.doesNotMatch(html, /inline-flex/);
});

test("Select marks the control and native options for theme-aware rendering", () => {
  const html = renderToStaticMarkup(
    <Select options={[
      { label: "System", value: "system" },
      { label: "Dark", value: "dark" }
    ]} value="dark" />
  );

  assert.match(html, /theme-aware-select/);
  assert.equal((html.match(/theme-aware-select-option/g) ?? []).length, 2);
});

test("Card uses the shared radius and shadow and accepts flat surface overrides", () => {
  const card = renderToStaticMarkup(<Card />);
  assert.match(card, /rounded-xl/);
  assert.match(card, /shadow-card/);
  const flat = renderToStaticMarkup(<Card className="rounded-none shadow-none" />);
  assert.match(flat, /rounded-none shadow-none/);
  assert.doesNotMatch(flat, /shadow-card|rounded-xl|style="box-shadow/);
});

test("Badge renders the selected visual variant", () => {
  const html = renderToStaticMarkup(
    <Badge className="status-badge" variant="warning">
      Delayed
    </Badge>
  );

  assert.match(html, /^<span /);
  assert.match(html, /text-warning/);
  assert.match(html, /bg-warning\/10/);
  assert.match(html, /border-warning\/25/);
  assert.match(html, /status-badge/);
  assert.match(html, />Delayed<\/span>$/);
});

test("Card primitives compose the expected document structure", () => {
  const html = renderToStaticMarkup(
    <Card className="settings-card">
      <CardHeader>
        <CardTitle>Provider settings</CardTitle>
      </CardHeader>
      <CardContent>Ready</CardContent>
    </Card>
  );

  assert.match(html, /^<div /);
  assert.match(html, /settings-card/);
  assert.match(html, /<h2 data-ui-card-title="" class="[^"]*text-\[13px\][^"]*">Provider settings<\/h2>/);
  assert.match(html, /<div data-ui-card-content="" class="p-4">Ready<\/div>/);
  assert.match(html, /shadow-card/);
  assert.doesNotMatch(html, /rgba\(255,255,255,0\.5\)/);
});

test("Switch renders accessible checked and disabled state", () => {
  const html = renderToStaticMarkup(
    <Switch aria-label="Enable provider" checked className="provider-switch" disabled />
  );

  assert.match(html, /provider-switch/);
  assert.match(html, /role="switch"/);
  assert.match(html, /aria-checked="true"/);
  assert.match(html, /aria-label="Enable provider"/);
  assert.match(html, /disabled=""/);
  assert.match(html, /translate-x-\[16px\]/);
});

test("Tabs render shadcn-style state and tab semantics", () => {
  const html = renderToStaticMarkup(
    <Tabs value="pool">
      <TabsList aria-label="Credential method">
        <TabsTrigger value="apiKey">API key</TabsTrigger>
        <TabsTrigger value="pool">Credential pool</TabsTrigger>
      </TabsList>
    </Tabs>
  );

  assert.match(html, /role="tablist"/);
  assert.equal((html.match(/role="tab"/g) ?? []).length, 2);
  assert.match(html, /<button[^>]*data-state="active"[^>]*>Credential pool<\/button>/);
  assert.match(html, /<button[^>]*aria-selected="true"[^>]*>Credential pool<\/button>/);
  assert.match(html, /<button[^>]*data-state="inactive"[^>]*>API key<\/button>/);
  assert.match(html, /<button[^>]*aria-selected="false"[^>]*>API key<\/button>/);
});

test("Tooltip renders only its trigger during server rendering", () => {
  const html = renderToStaticMarkup(
    <Tooltip content="Copy CLI command">
      <button type="button">Copy</button>
    </Tooltip>
  );
  const portalHtml = renderToStaticMarkup(
    <TooltipPortal>Copy CLI command</TooltipPortal>
  );

  assert.match(html, /data-ui-tooltip-trigger/);
  assert.match(html, /<button type="button">Copy<\/button>/);
  assert.doesNotMatch(html, /role="tooltip"/);
  assert.equal(portalHtml, "");
});

test("PopoverPortal renders outside the server tree", () => {
  const html = renderToStaticMarkup(
    <PopoverPortal>
      <div role="listbox">Options</div>
    </PopoverPortal>
  );

  assert.equal(html, "");
});

test("Dialog marks its root for top-level keyboard handling", () => {
  const html = renderToStaticMarkup(
    <Dialog>
      <DialogContent>Confirm action</DialogContent>
    </Dialog>
  );

  assert.match(html, /data-ui-dialog-root=""/);
  assert.match(html, /role="dialog"/);
});

test("form primitives preserve native semantics, state, and caller styling", () => {
  const checkboxHtml = renderToStaticMarkup(
    <Checkbox aria-label="Select provider" checked className="provider-checkbox" disabled />
  );
  const inputHtml = renderToStaticMarkup(
    <Input aria-label="Provider name" className="provider-input" placeholder="Example AI" readOnly />
  );
  const labelHtml = renderToStaticMarkup(
    <Label className="provider-label" htmlFor="provider-name">Provider</Label>
  );
  const textareaHtml = renderToStaticMarkup(
    <Textarea aria-label="Models" className="models-textarea" disabled placeholder="model-a" />
  );

  assert.match(checkboxHtml, /type="checkbox"/);
  assert.match(checkboxHtml, /aria-checked="true"/);
  assert.match(checkboxHtml, /provider-checkbox/);
  assert.match(checkboxHtml, /disabled=""/);

  assert.match(inputHtml, /^<input /);
  assert.match(inputHtml, /placeholder="Example AI"/);
  assert.match(inputHtml, /readonly=""/);
  assert.match(inputHtml, /provider-input/);

  assert.match(labelHtml, /^<label /);
  assert.match(labelHtml, /for="provider-name"/);
  assert.match(labelHtml, /provider-label/);
  assert.match(labelHtml, />Provider<\/label>$/);

  assert.match(textareaHtml, /^<textarea /);
  assert.match(textareaHtml, /placeholder="model-a"/);
  assert.match(textareaHtml, /models-textarea/);
  assert.match(textareaHtml, /disabled=""/);
});

test("control morph assets interpolate directly without loading keyframes", () => {
  for (const asset of [collapseSidebarToExpandInspectorMorph, playPauseMorph]) {
    assert.equal(asset.loading, undefined);
    assert.ok(asset.layers.length > 0);
    for (const layer of asset.layers) {
      assert.equal(layer.loading, undefined);
      assert.equal(layer.loadingOpacity, undefined);
    }
  }
});
