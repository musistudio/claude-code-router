import {
  DEFAULT_OVERVIEW_WIDGETS, OVERVIEW_WIDGET_SIZE_VALUES, type AppConfig, type OverviewWidgetConfig, type OverviewChartConfig, type OverviewChartDimension,
  type OverviewChartMetric, type OverviewChartType, type OverviewChartVariant, type OverviewWidgetSize
} from "./app";

export type OverviewChartDefinition = {
  type: OverviewChartType;
  title: string;
  size: OverviewWidgetSize;
  variants: OverviewChartVariant[];
  metrics?: OverviewChartMetric[];
  dimensions?: OverviewChartDimension[];
};

// First option in each list is the default in both editors.
export const OVERVIEW_CHART_TYPES: OverviewChartDefinition[] = [
  { type: "request-heatmap", title: "Request heatmap", size: "2:2", variants: ["3d", "flat"], dimensions: ["model", "provider"] },
  { type: "model-mix", title: "Model mix", size: "2:2", variants: ["dial", "donut", "bars"], metrics: ["auto", "requests", "tokens", "cost"] },
  { type: "requests-failures", title: "Requests and failures", size: "2:2", variants: ["bars", "table"], dimensions: ["model", "provider"] },
  { type: "model-performance", title: "Model performance", size: "2:2", variants: ["bubble", "table"] },
  { type: "route-flow", title: "Route flow", size: "4:2", variants: ["sankey", "table"], metrics: ["requests", "tokens", "cost"] }
];

function chartId(type: string, taken: Set<string>) {
  let id: string = type;
  for (let i = 2; taken.has(id); i++) id = type + "-" + i;
  return id;
}

function chartDefaults(def: OverviewChartDefinition, id: string): OverviewChartConfig {
  return {
    id, type: def.type, enabled: true, size: def.size, variant: def.variants[0],
    ...(def.dimensions && { dimension: def.dimensions[0] }),
    ...(def.metrics && { metric: def.metrics[0] })
  };
}

export function createOverviewChart(def: OverviewChartDefinition, taken: { id: string }[]): OverviewChartConfig {
  return chartDefaults(def, chartId(def.type, new Set(taken.map(item => item.id))));
}

// The analytics board predates saved layouts. Only a missing setting means
// "use the built-in board". An explicitly empty array hides every chart.
export function normalizeOverviewCharts(value: unknown, widgets: { id: string }[] = []): OverviewChartConfig[] {
  const charts: OverviewChartConfig[] = [];
  const taken = new Set(widgets.map(widget => widget.id));
  for (const entry of Array.isArray(value) ? value : OVERVIEW_CHART_TYPES) {
    const def = OVERVIEW_CHART_TYPES.find(item => item.type === entry?.type);
    if (!def) continue;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const chart = chartDefaults(def, id && !taken.has(id) ? id : chartId(def.type, taken));
    taken.add(chart.id);
    chart.enabled = entry.enabled !== false;
    chart.size = OVERVIEW_WIDGET_SIZE_VALUES.find(size => size === entry.size) ?? chart.size;
    chart.variant = def.variants.find(variant => variant === entry.variant) ?? chart.variant;
    if (def.dimensions?.includes(entry.dimension)) chart.dimension = entry.dimension;
    if (def.metrics?.includes(entry.metric)) chart.metric = entry.metric;
    charts.push(chart);
  }
  return charts;
}
export type OverviewBalance = OverviewWidgetConfig & { type: "account-balance" };
export type OverviewItem = OverviewChartConfig | OverviewBalance;
export type OverviewSettings = Pick<AppConfig, "overviewCharts" | "overviewWidgets" | "overviewLayout">;

export function isOverviewBalance(item: OverviewWidgetConfig | OverviewChartConfig): item is OverviewBalance {
  return item.type === "account-balance";
}

// Keep item properties in their original arrays. A layout only references IDs,
// so old configs and provider renames never need a second copy of those properties.
export function overviewItems(charts: OverviewChartConfig[], widgets: OverviewWidgetConfig[], layout?: unknown): OverviewItem[] {
  const items = new Map<string, OverviewItem>();
  for (const item of [...charts, ...widgets.filter(isOverviewBalance)]) items.set(item.id, item);
  const ordered: OverviewItem[] = [];
  if (Array.isArray(layout)) {
    for (const id of layout) {
      const item = items.get(id);
      if (!item) continue;
      ordered.push(item);
      items.delete(id);
    }
  }
  return ordered.concat([...items.values()]);
}

export function overviewSettings(items: OverviewItem[], widgets: OverviewWidgetConfig[]): OverviewSettings {
  const balances = items.filter(isOverviewBalance);
  let index = 0;
  // Preserve legacy entries which the current board doesn't render.
  const overviewWidgets = widgets.flatMap(widget => {
    if (!isOverviewBalance(widget)) return [widget];
    return index < balances.length ? [balances[index++]] : [];
  });
  overviewWidgets.push(...balances.slice(index));
  return {
    overviewWidgets,
    overviewCharts: items.filter((item): item is OverviewChartConfig => !isOverviewBalance(item)),
    overviewLayout: items.map(item => item.id)
  };
}

export function normalizeOverviewSettings(charts: unknown, widgets: OverviewWidgetConfig[], layout: unknown): OverviewSettings {
  const ids = new Set<string>();
  const unique = widgets.map(widget => {
    const id = ids.has(widget.id) ? chartId(widget.type, ids) : widget.id;
    ids.add(id);
    return widget.id === id ? widget : { ...widget, id };
  });
  return overviewSettings(overviewItems(normalizeOverviewCharts(charts, unique), unique, layout), unique);
}

export function defaultOverviewSettings(): OverviewSettings {
  return normalizeOverviewSettings(undefined, structuredClone(DEFAULT_OVERVIEW_WIDGETS), undefined);
}

export function resetOverviewCharts(items: OverviewItem[], widgets: OverviewWidgetConfig[]): OverviewItem[] {
  const charts = normalizeOverviewCharts(undefined, [...widgets.filter(w => !isOverviewBalance(w)), ...items.filter(isOverviewBalance)]);
  const next: OverviewItem[] = [];
  let insertAt = 0;
  for (const item of items) {
    if (isOverviewBalance(item)) next.push(item);
    else if (charts.length) {
      next.push(charts.shift()!);
      insertAt = next.length;
    }
  }
  next.splice(insertAt, 0, ...charts);
  return next;
}

export function moveOverviewItem(items: OverviewItem[], from: number, to: number): OverviewItem[] {
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function overviewMinimumSize(item: OverviewItem) {
  return isOverviewBalance(item) && item.variant === "compact" && !item.accountProviders?.length && !item.accountProvider ? 2 : 1;
}

export function createOverviewBalance(taken: { id: string }[], provider?: string): OverviewBalance {
  return {
    id: chartId("account-balance", new Set(taken.map(item => item.id))),
    type: "account-balance", size: provider ? "2:1" : "4:2", variant: "cards", enabled: true,
    ...(provider && { accountProviders: [provider], accountProvider: provider })
  };
}

// Expand a provider group to the same per-credential keys used by the account tiles.
export function overviewSplitSelectors(panel: OverviewBalance, available: string[], selected = panel.accountProviders) {
  const keys = selected?.length ? selected.flatMap(name => {
    const credentials = available.filter(key => key.startsWith(name + "::"));
    return credentials.length ? credentials : [name];
  }) : available;
  return [...new Set([...(panel.accountCardOrder ?? []).filter(key => keys.includes(key)), ...keys])];
}

export function splitOverviewBalance(items: OverviewItem[], panel: OverviewBalance, selectors: string[], widgets: OverviewWidgetConfig[]) {
  const cards: OverviewBalance[] = [];
  for (const selector of new Set(selectors)) {
    const card = createOverviewBalance([...widgets, ...items, ...cards], selector);
    if (!cards.length) card.id = panel.id;
    card.enabled = panel.enabled;
    card.variant = panel.variant;
    card.size = panel.accountCardSizes?.[selector] ?? card.size;
    cards.push(card);
  }
  return items.flatMap(item => item.id === panel.id ? cards : [item]);
}
