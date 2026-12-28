import { DEFAULT_TRAY_WIDGETS, type TrayWidgetConfig, type TrayWidgetType, type TrayWidgetVariant } from "./app";

export type TrayLayoutPreset = {
  description: string;
  id: "analytics" | "balanced" | "full" | "minimal";
  label: string;
  types: TrayWidgetType[];
};

export const TRAY_MODULE_ORDER = DEFAULT_TRAY_WIDGETS.map(widget => widget.type);

export const TRAY_LAYOUT_PRESETS: TrayLayoutPreset[] = [
  {
    description: "Header and account balance only.",
    id: "minimal",
    label: "Minimal",
    types: ["header", "account"]
  },
  {
    description: "Header, account balance, key stats, and token trend.",
    id: "balanced",
    label: "Balanced",
    types: ["header", "account", "stats", "token-flow"]
  },
  {
    description: "Live stream, health pulse, heatmap, performance, and route flow.",
    id: "analytics",
    label: "Analytics",
    types: ["header", "live-rate", "account", "health-pulse", "token-flow", "request-heatmap", "model-performance", "route-flow"]
  },
  {
    description: "Provider tabs, live telemetry, balance, and all visual analytics.",
    id: "full",
    label: "Full layout",
    types: TRAY_MODULE_ORDER
  }
];

export function trayWidgetVariantValues(type: TrayWidgetType): TrayWidgetVariant[] {
  if (type === "account") return ["bar", "compact", "ring", "arc", "stacked"];
  if (type === "model-share") return ["bars", "list", "donut", "pie"];
  if (type === "rings") return ["rings", "arcs", "gauges"];
  if (type === "stats") return ["cards", "compact", "pills"];
  if (type === "token-flow") return ["line", "area", "bar", "sparkline"];
  if (type === "token-mix") return ["bars", "stacked", "donut", "pie"];
  return [];
}

export function trayWidgetsForTypes(types: readonly TrayWidgetType[], existing: TrayWidgetConfig[]): TrayWidgetConfig[] {
  return DEFAULT_TRAY_WIDGETS.filter(widget => types.includes(widget.type))
    .map(widget => ({ ...(existing.find(current => current.type === widget.type) ?? widget) }));
}
