import { TRAY_WINDOW_MODULE_IDS } from "../contracts/app";

export const colorTokens = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "subtle-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "destructive-foreground",
  "border",
  "border-strong",
  "border-subtle",
  "input",
  "ring",
  "sidebar",
  "sidebar-foreground",
  "sidebar-active",
  "sidebar-hover",
  "surface-subtle",
  "surface-hover",
  "surface-active",
  "scrollbar-thumb",
  "scrollbar-thumb-hover",
  "scrollbar-thumb-active",
  "success",
  "danger",
  "warning",
  "info",
  "chart-primary",
  "chart-success",
  "chart-warning",
  "chart-cache",
  "chart-violet",
  "chart-danger",
  "tray-text",
  "tray-text-muted",
  "tray-text-secondary",
  "tray-shell-bg",
  "tray-card-bg",
  "tray-card-subtle-bg",
  "tray-card-hover-bg",
  "tray-border",
  "tray-hairline",
  "tray-track",
  "tray-blue",
  "tray-violet",
  "tray-teal",
  "tray-amber",
  "tray-rose",
  "tray-slate",
  "tray-accent-bg",
  "tray-segmented-bg",
  "tray-segmented-pill-bg",
  "tray-control-bg",
  "tray-control-hover-bg",
  "tray-shell-border",
  "tray-outer-ring",
  "tray-accent-border",
  "tray-accent-text",
  "tray-error-bg",
  "tray-error-border",
  "tray-ring",
  "tray-status-ok",
  "tray-status-warning",
  "tray-status-error",
  "tray-tooltip-bg",
  "tray-tooltip-border"
];
export const states: Record<string, string> = {
  selected:
    ':is([aria-current="page"],[aria-selected="true"],[aria-pressed="true"],[aria-checked="true"],[data-selected="true"],[data-selected=""],[data-active="true"],[data-state="active"],.tab.active,:checked)',
  hover: ":hover",
  focus: ":focus-within",
  active: ":active",
  loading: ':is([aria-busy="true"],[data-loading="true"],:has(.animate-spin))',
  disabled: ':is(:disabled,[aria-disabled="true"],:has(>input:disabled))'
};

export const sidebarWidthRange: [number, number] = [64, 320];

export const limits: Record<string, [number, number]> = {
  radius: [0, 60],
  height: [2, 180],
  width: [12, 480],
  gap: [0, 40],
  padding: [0, 48],
  borderWidth: [0, 6],
  fontSize: [9, 48],
  fontWeight: [100, 900],
  strokeWidth: [1, 10]
};
export const choices: Record<string, string[]> = {
  shadow: ["none", "soft", "raised", "inset", "floating", "dark", "outline"],
  material: ["system", "solid", "glass", "clear"],
  brand: ["auto", "theme"],
  fontType: ["system", "monospaced", "monospacedDigit"]
};
export const visualFields = [
  "background",
  "foreground",
  "borderColor",
  "borderWidth",
  "radius",
  "shadow",
  "fontSize",
  "fontWeight",
  "padding",
  "gap",
  "width",
  "height"
];
export const chartFields = ["series", "secondarySeries", "gridColor", "track", "strokeWidth"];
type Entry = { selector: string; fields: string[]; surface?: "tray" | "home" | "browser" };
export const registry: Record<string, Entry> = Object.create(null);
function add(id: string, selector: string, fields = visualFields, surface?: Entry["surface"]) {
  registry[id] = { selector, fields, surface };
}
const charts = [...visualFields, ...chartFields];
add("window", "[data-theme-surface]");
add("titlebar", "[data-ui-titlebar]");
add("workspace", "[data-ui-workspace]");
add("sidebar", ".app-sidebar");
add("sidebar.item", ".app-sidebar [data-sliding-item]");
add("sidebar.label", ".app-sidebar [data-nav-group]");
add("sidebar.indicator", ".app-sidebar .ui-sliding-pill:not(.sidebar-highlight)");
add("sidebar.icon", ".app-sidebar [data-sliding-item] svg");
add("button", "button");
for (const variant of ["primary", "secondary", "ghost", "outline", "destructive", "subtle", "icon"]) {
  add("button." + variant, '[data-button~="' + variant + '"]');
}
add("input", "input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=file],[type=hidden])");
add("textarea", "textarea");
add("select", ":is(select:not(.sr-only),[data-ui-select])");
add("select.option", '[role="option"]');
add("checkbox", "input[type=checkbox]:not([role=switch])");
add("switch", "input[role=switch] + span");
add("switch.thumb", "input[role=switch] + span > span");
add("label", "label");
add("badge", "[data-ui-badge]");
add("card", ":is([data-ui-card],.oa-panel,.tray-panel,.tray-panel-subtle)");
add("card.header", "[data-ui-card-header]");
add("card.title", "[data-ui-card-title]");
add("card.content", "[data-ui-card-content]");
add("tabs", '[role="tablist"]');
add("tab", '[role="tab"]');
add("dialog", '[role="dialog"]:not(#endpoint-info-panel)');
add("dialog.header", "[data-ui-dialog-header]");
add("drawer", '[data-placement="right"]');
add("popover", "[data-ui-popover]");
add("tooltip", ":is([role=tooltip],[data-ui-tooltip],.tray-activity-tooltip,.oa-tip)");
add("command", "[data-ui-command]");
add("command.item", "[data-command-index]");
add("icon", "svg.lucide", ["foreground", "strokeWidth", "width", "height"]);
add("table", "table");
add("table.row", "tr");
add("table.cell", ":is(th,td)");
add("heading", ":is(h1,h2,h3,h4)");
add("text", ":is(p,small,span)");
add("link", "a");
add("chart", ":is(.oa-panel,.tray-usage-plot,.tray-radial,[data-chart])", charts);
add("chart.legend", ".oa-legend");
add("chart.axis", ".oa-axis");
add("chart.value", ".oa-panel strong");
add("chart.heatmap", ":is(.oa-matrix,.tray-heat-cell,.tray-activity-cell)", charts);
add("chart.route", ":is(.oa-flow-scroll,[data-view=routing])", charts);
add("provider.card", '[data-sankey-node="provider"]');
add("agent.card", '[data-sankey-node="agent"]');
add("model.card", '[data-sankey-node="model"]');
add("logs.row", "[data-log-row]");
add("settings", "[data-ui-settings]");
add("settings.item", "[data-ui-settings] aside button");
add("settings.content", "[data-ui-settings] section");
for (const page of ["overview", "providers", "logs", "cloud", "api-keys", "toolhub", "extensions", "observability"]) {
  add("home." + page, '[data-ui-page="' + page + '"]', visualFields, "home");
}
add("home.widget", "[data-overview-item-id]", charts, "home");
for (const surface of ["home", "tray", "browser"] as const) {
  for (const name of [
    "button",
    "button.primary",
    "button.ghost",
    "button.icon",
    "input",
    "card",
    "icon",
    "text",
    "chart",
    "badge",
    "select"
  ]) {
    add(surface + "." + name, registry[name].selector, registry[name].fields, surface);
  }
}
add("home.header", "[data-ui-titlebar]", visualFields, "home");
add("home.header.title", "[data-ui-page-title]", visualFields, "home");
add("home.header.search", "[data-quick-jump]", visualFields, "home");
add("home.header.gateway", ".gateway-glass", visualFields, "home");
add("home.header.service", ".app-service-control", visualFields, "home");
add("home.header.endpoint", "#endpoint-info-panel", visualFields, "home");
add("home.usage.toolbar", ".overview-toolbar", visualFields, "home");
add("home.usage.range", ".overview-segmented", visualFields, "home");
add("home.usage.range.item", ".overview-segmented-item", visualFields, "home");
add("home.usage.summary", "[data-usage-summary]", visualFields, "home");
add("home.usage.summary.label", "[data-usage-summary] dt", visualFields, "home");
add("home.usage.summary.value", "[data-usage-summary] dd", visualFields, "home");
add("home.usage.chart", ".oa-panel", charts, "home");
add("home.usage.gauge", ".oa-meter", charts, "home");
add("home.usage.switch", ".oa-switch", visualFields, "home");
add("home.usage.switch.item", ".oa-switch button", visualFields, "home");
add("home.usage.empty", ".oa-empty", visualFields, "home");
add("browser.toolbar", ".toolbar", visualFields, "browser");
add("browser.tab", ".tabs-row .tab", visualFields, "browser");

const account: Record<string, [string, string[]?]> = {
  card: [".tray-account-tile", [...visualFields, "brand"]],
  title: [".tray-account-name"],
  avatar: [":is(.tray-account-tile,.tray-panel[data-account-status]) img"],
  balance: [".tray-account-tile .tray-num"],
  meter: [".tray-account-tile .tray-progress-track", ["fill", "track", "height", "radius", "shadow"]],
  ring: [".tray-account-tile .tray-radial", charts],
  arc: [".tray-account-tile [data-radial=arc]", charts],
  stacked: [".tray-account-stack", charts],
  "refresh-button": [".tray-account-refresh"],
  tooltip: [".tray-account-tile [role=tooltip]"],
  alert: [".tray-account-alert"],
  reset: [".tray-quota-resets"],
  pace: [".tray-pace-marker"]
};
for (const [name, [selector, fields]] of Object.entries(account)) {
  add("account." + name, selector, fields);
  for (const surface of ["home", "tray"] as const) add(surface + ".account." + name, selector, fields, surface);
}
add("tray.icon", ".tray-header-action img", ["fontType"], "tray");
add(
  "tray.window",
  ".tray-shell",
  ["background", "foreground", "borderColor", "radius", "material", "tint", "shadow"],
  "tray"
);
add("tray.status-bar", ".tray-status-strip", visualFields, "tray");
add("tray.status-bar.title", ".tray-header-action .tray-text", visualFields, "tray");
add("tray.status-bar.tokens", ".tray-header-action .tray-num", visualFields, "tray");
add("tray.status-bar.quit", ".tray-status-strip .tray-icon-button", visualFields, "tray");
add("tray.status-bar.button", ".tray-status-strip button", visualFields, "tray");
add("tray.tab", ".tray-source-tab", visualFields, "tray");
add("tray.segment", ":is(.tray-segmented-item,.tray-mini-switch-btn)", visualFields, "tray");
add("tray.tooltip", ".tray-activity-tooltip", visualFields, "tray");
for (const name of TRAY_WINDOW_MODULE_IDS) {
  if (name === "footer") continue;
  const widget = '[data-widget="' + name + '"]';
  add("tray." + name, widget + " > *", charts, "tray");
  add("tray." + name + ".chart", widget, chartFields, "tray");
  add("tray." + name + ".button", widget + " button", visualFields, "tray");
}
export const themePaths = Object.keys(registry);

// Only registry keys and bounded DOM positions can address an element. No CSS is accepted from themes.
export function parseTarget(key: string) {
  const match = /^([a-z][a-z0-9.-]*)(?:@([a-zA-Z0-9_-]{1,96}))?((?:\/[1-9][0-9]{0,3}){0,24})(?::([a-z]+))?$/.exec(key);
  if (!match) return;
  let [, path, instance, children, state] = match;
  const last = path.split(".").pop()!;
  if (!state && Object.hasOwn(states, last)) {
    state = last;
    path = path.slice(0, -last.length - 1);
  }
  const entry = registry[path];
  if (!entry || (state && !Object.hasOwn(states, state))) return;
  return {
    ...entry,
    path,
    instance,
    children,
    state,
    fields: children ? [...visualFields, "fill", "stroke", "strokeWidth"] : entry.fields
  };
}
