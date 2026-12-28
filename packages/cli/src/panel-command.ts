import {
  DEFAULT_OVERVIEW_WIDGETS, DEFAULT_TRAY_WIDGETS, OVERVIEW_WIDGET_SIZE_VALUES, TRAY_SINGLETON_WIDGET_TYPES,
  TRAY_TOP_WIDGET_TYPES, type AppConfig, type OverviewChartConfig, type OverviewWidgetConfig, type OverviewWidgetVariant, type TrayWidgetConfig
} from "@miwu/core/contracts/app";
import {
  createOverviewBalance, createOverviewChart, defaultOverviewSettings, isOverviewBalance, moveOverviewItem,
  OVERVIEW_CHART_TYPES, overviewItems, overviewMinimumSize, overviewSettings, overviewSplitSelectors, resetOverviewCharts, splitOverviewBalance, type OverviewItem
} from "@miwu/core/contracts/overview";
import { TRAY_LAYOUT_PRESETS, TRAY_MODULE_ORDER, trayWidgetsForTypes, trayWidgetVariantValues } from "@miwu/core/contracts/tray";
import { providerCredentialApiKey, providerCredentialRuntimeId } from "@miwu/core/providers/runtime-topology";
import { checkRevision, confirmed, edits, lookup, parse, persist, type Options } from "./edits";
import { invoke, loadSettings, owner } from "./management-client";
import { readJson } from "./inputs";

type Panel = "overview" | "tray";
type Widget = TrayWidgetConfig | OverviewWidgetConfig;
const variants: OverviewWidgetVariant[] = ["cards", "compact", "bars", "ring", "semicircle", "arc", "nested-rings"];
const textStyles = ["standard", "compact"] as const;
const pinned = (item: Widget) => TRAY_TOP_WIDGET_TYPES.some(type => type === item.type);

export const panelCatalog = {
  overview: {
    type: "account-balance", variants, sizes: OVERVIEW_WIDGET_SIZE_VALUES, defaults: DEFAULT_OVERVIEW_WIDGETS,
    charts: OVERVIEW_CHART_TYPES, defaultCharts: defaultOverviewSettings().overviewCharts,
    defaultOrder: defaultOverviewSettings().overviewLayout, columns: 4, indexBase: 0, includesDisabled: true
  },
  tray: {
    textStyles, pinned: TRAY_TOP_WIDGET_TYPES, singletons: TRAY_SINGLETON_WIDGET_TYPES,
    widgets: TRAY_MODULE_ORDER.map(type => ({ type, variants: trayWidgetVariantValues(type) })),
    presets: TRAY_LAYOUT_PRESETS, defaults: DEFAULT_TRAY_WIDGETS
  }
};

function list(config: AppConfig, panel: Panel): Widget[] {
  return panel === "tray" ? config.trayWidgets : config.overviewWidgets.filter(widget => widget.type === "account-balance");
}

export function panelState(config: AppConfig, panel: Panel) {
  const widgets = list(config, panel);
  if (panel === "overview") {
    const items = overviewItems(config.overviewCharts, config.overviewWidgets, config.overviewLayout);
    return { layout: items.map(({ id, size }) => ({ id, size })), charts: config.overviewCharts, widgets };
  }
  return { widgets, modules: config.trayWindowModules, text: config.trayText,
    tokenRate: config.trayShowTokenRate, targetTokens: config.trayProgressTargetTokens };
}

function accountKey(config: AppConfig, ref: string) {
  const exact = config.Providers.find(p => p.name === ref);
  if (exact) return exact.name;
  const index = ref.lastIndexOf("::");
  const provider = lookup(config.Providers, index < 0 ? ref : ref.slice(0, index), "provider");
  if (index < 0) return provider.name;
  const id = ref.slice(index + 2);
  if (!provider.credentials?.some(c => providerCredentialRuntimeId(provider, c) === id)) {
    throw new Error("Unknown credential. Use balance list for account selectors.");
  }
  return provider.name + "::" + id;
}

function selection(config: AppConfig, value: string) {
  if (value === "*") return [];
  const input = value.startsWith("[") ? readJson(value) : [value];
  if (!Array.isArray(input) || input.some(v => typeof v !== "string" || !v.trim())) throw new Error("Use an account name, JSON string array or '*'.");
  return [...new Set(input.map(v => accountKey(config, v.trim())))];
}

function setSelection(widget: Widget, providers: string[]) {
  delete widget.accountProvider;
  delete widget.accountProviders;
  if (providers.length) widget.accountProviders = providers;
  if (providers.length === 1) widget.accountProvider = providers[0];
}

function syncModules(config: AppConfig) {
  config.trayWindowModules = [...new Set([...config.trayWidgets.map(w => w.type), "footer" as const])];
}

function newWidget(config: AppConfig, panel: Panel, type: string, id?: string) {
  const source = (panel === "tray" ? DEFAULT_TRAY_WIDGETS : DEFAULT_OVERVIEW_WIDGETS).find(item => item.type === type);
  if (!source) throw new Error("Unknown widget type. See " + panel + " types.");
  const items = panel === "tray" ? config.trayWidgets : [...config.overviewWidgets, ...config.overviewCharts];
  if (TRAY_SINGLETON_WIDGET_TYPES.some(t => t === type) && items.some(item => item.type === type)) {
    throw new Error("Only one " + type + " widget is allowed.");
  }
  const item = { ...source, id: id ?? type };
  if (id && items.some(w => w.id === id)) throw new Error("Widget ID already exists.");
  for (let i = 2; items.some(w => w.id === item.id); i++) item.id = type + "-" + i;
  if (panel === "tray") {
    const position = pinned(item) ? config.trayWidgets.filter(pinned).length : config.trayWidgets.length;
    config.trayWidgets.splice(position, 0, item as TrayWidgetConfig);
  } else {
    config.overviewWidgets.push(item as OverviewWidgetConfig);
    config.overviewLayout.push(item.id);
  }
  return item;
}

// An empty selection means all accounts. Never narrow it when adding a provider.
export function showAccount(config: AppConfig, panel: Panel, key: string) {
  const type = panel === "tray" ? "account" : "account-balance";
  const widgets = list(config, panel).filter(item => item.type === type && (!("enabled" in item) || item.enabled));
  const provider = key.split("::")[0];
  if (widgets.some(item => !item.accountProviders?.length || item.accountProviders.includes(key) || item.accountProviders.includes(provider))) return;
  const item = widgets[0] ?? newWidget(config, panel, type);
  setSelection(item, [...item.accountProviders ?? [], key]);
  if (panel === "tray") syncModules(config);
}

function editWidget(config: AppConfig, item: Widget, options: Options) {
  if (options.has("--metric") || options.has("--dimension")) throw new Error("Only charts support --metric or --dimension.");
  const providers = options.get("--providers");
  if (providers) {
    if (item.type !== "account" && item.type !== "account-balance") throw new Error("Only account widgets support --providers.");
    setSelection(item, selection(config, providers));
  }
  const variant = options.get("--variant");
  if (item.type === "account-balance") {
    const size = options.get("--size");
    const order = options.get("--order");
    if (order) item.accountCardOrder = selection(config, order);
    if (variant) {
      const valid = variants.find(v => v === variant);
      if (!valid) throw new Error("Unknown account variant. See overview types.");
      item.variant = valid;
    }
    if (size) {
      const valid = OVERVIEW_WIDGET_SIZE_VALUES.find(v => v === size);
      if (!valid) throw new Error("Use a width:height from overview types.");
      item.size = valid;
    }
  } else if (variant && !("enabled" in item)) {
    const valid = trayWidgetVariantValues(item.type).find(v => v === variant);
    if (!valid) throw new Error("Unsupported variant for " + item.type + ". See tray types.");
    item.variant = valid;
  }
}

function moveTrayWidget(items: TrayWidgetConfig[], item: TrayWidgetConfig, to: string) {
  const target = Number(to);
  if (!Number.isInteger(target) || target < 0 || target >= items.length) throw new Error("Position must be a zero-based visible widget index.");
  if (pinned(item) !== pinned(items[target])) throw new Error("source-tabs and header must stay at the top.");
  items.splice(items.indexOf(item), 1);
  items.splice(target, 0, item);
}

function editChart(item: OverviewChartConfig, options: Options) {
  if (options.has("--providers") || options.has("--order")) throw new Error("Only account panels support --providers or --order.");
  const def = OVERVIEW_CHART_TYPES.find(entry => entry.type === item.type)!;
  function choice<T extends string>(key: string, choices?: readonly T[]): T {
    const value = choices?.find(option => option === options.get(key));
    if (!value) throw new Error("Unsupported " + key + " for " + item.type + ". See overview types.");
    return value;
  }
  if (options.has("--size")) item.size = choice("--size", OVERVIEW_WIDGET_SIZE_VALUES);
  if (options.has("--variant")) item.variant = choice("--variant", def.variants);
  if (options.has("--metric")) item.metric = choice("--metric", def.metrics);
  if (options.has("--dimension")) item.dimension = choice("--dimension", def.dimensions);
}

function applyLayout(items: OverviewItem[], input: string) {
  const rows = readJson(input);
  if (!Array.isArray(rows) || rows.length !== items.length) throw new Error("Include every overview ID exactly once, including disabled items. See overview list.");
  const remaining = new Map(items.map(item => [item.id, item]));
  return rows.map(row => {
    const entry = typeof row === "string" ? { id: row } : row;
    const item = remaining.get(entry?.id);
    if (!item) throw new Error("Unknown or repeated overview ID. See overview list.");
    if (Object.keys(entry).some(key => key !== "id" && key !== "size")) throw new Error("Layout entries accept only id and size.");
    remaining.delete(item.id);
    if (entry.size !== undefined) {
      const size = OVERVIEW_WIDGET_SIZE_VALUES.find(size => size === entry.size);
      if (!size) throw new Error("Invalid size. See overview types.");
      item.size = size;
    }
    return item;
  });
}

function editOverview(config: AppConfig, action: string, ref: string, extra: string, options: Options) {
  if (action === "reset") {
    Object.assign(config, defaultOverviewSettings());
    return;
  }
  let items = overviewItems(config.overviewCharts, config.overviewWidgets, config.overviewLayout);
  if (action === "layout") items = applyLayout(items, ref);
  else if (action === "reset-charts") items = resetOverviewCharts(items, config.overviewWidgets);
  else {
    let item: OverviewItem;
    if (action === "add") {
      const taken = [...config.overviewWidgets, ...config.overviewCharts];
      const type = OVERVIEW_CHART_TYPES.find(entry => entry.type === ref);
      if (!type && ref !== "account-balance") throw new Error("Unknown widget type. See overview types.");
      item = type ? createOverviewChart(type, taken) : createOverviewBalance(taken);
      const id = options.get("--id");
      if (id?.startsWith("-")) throw new Error("Overview IDs cannot start with a dash.");
      if (id && taken.some(w => w.id === id)) throw new Error("Widget ID already exists.");
      if (id) item.id = id;
      items.push(item);
    } else item = lookup(items, ref, "overview item");
    if (action === "split") {
      if (!isOverviewBalance(item)) throw new Error("Only account panels can be split.");
      const input = options.get("--providers");
      const selected = input ? selection(config, input) : item.accountProviders;
      const available = config.Providers.flatMap(provider => {
        const credentials = provider.credentials?.filter(c => c.enabled !== false && providerCredentialApiKey(c) && (c.account ?? provider.account)?.enabled);
        if (credentials?.length) return credentials.map(c => provider.name + "::" + providerCredentialRuntimeId(provider, c));
        return provider.account?.enabled ? [provider.name] : [];
      });
      const ordered = overviewSplitSelectors(item, available, selected);
      if (ordered.length < 2) throw new Error("Splitting needs at least two accounts. Pass --providers with selectors from balance list.");
      items = splitOverviewBalance(items, item, ordered, config.overviewWidgets);
    } else if (action === "remove") items.splice(items.indexOf(item), 1);
    else if (action === "enable" || action === "disable") item.enabled = action === "enable";
    else if (action === "add" || action === "update") {
      if (isOverviewBalance(item)) editWidget(config, item, options);
      else editChart(item, options);
    }
    const position = action === "move" ? extra : options.get("--position");
    if (position !== undefined) {
      const index = Number(position);
      if (!Number.isInteger(index) || index < 0 || index >= items.length) throw new Error("Position must be a zero-based index in overview list.layout.");
      items = moveOverviewItem(items, items.indexOf(item), index);
    }
  }
  if (items.some(item => item.size.split(":").some(n => Number(n) < overviewMinimumSize(item)))) {
    throw new Error("Compact all-account panels require at least 2:2.");
  }
  Object.assign(config, overviewSettings(items, config.overviewWidgets));
}

function traySettings(config: AppConfig, options: Options) {
  const tokens = options.get("--tokens");
  const style = options.get("--style");
  const balance = options.get("--balance");
  const meterId = options.get("--meter");
  const rate = options.get("--token-rate");
  const target = options.get("--target-tokens");
  if (meterId && (!balance || balance === "off")) throw new Error("Supply --balance <account> with --meter.");
  if (!tokens && !style && !balance && !rate && !target) throw new Error("Supply tray settings. See help tray.");
  if (tokens) {
    if (!["true", "false"].includes(tokens)) throw new Error("Use --tokens true or false.");
    config.trayText.showTokens = tokens === "true";
  }
  if (style) {
    if (style !== "standard" && style !== "compact") throw new Error("Invalid style. See tray types.");
    config.trayText.style = style;
  }
  if (balance === "off") delete config.trayText.balance;
  else if (balance) {
    if (!meterId) throw new Error("Supply --meter <id> with --balance.");
    const key = accountKey(config, balance);
    const split = config.Providers.some(p => p.name === key) ? -1 : key.lastIndexOf("::");
    config.trayText.balance = split < 0 ? { provider: key, meterId }
      : { provider: key.slice(0, split), credentialId: key.slice(split + 2), meterId };
  }
  if (rate) {
    if (!["true", "false"].includes(rate)) throw new Error("Use --token-rate true or false.");
    config.trayShowTokenRate = rate === "true";
  }
  if (target) {
    const n = Number(target);
    if (!Number.isInteger(n) || n < 1000 || n > 1_000_000_000) throw new Error("Use --target-tokens from 1000 to 1000000000.");
    config.trayProgressTargetTokens = n;
  }
}

export async function panelCommand(panel: Panel, action: string, args: string[]) {
  if (action === "types") { parse(args, 0); return panelCatalog[panel]; }
  if (panel === "overview" && action === "stats") {
    const { values: [range = "24h"], options } = parse(args, 0, 1, ["--provider", "--model", "--credential"]);
    return invoke("getUsageStats", [range, Object.fromEntries([...options].map(([k, v]) => [k.slice(2), v]))]);
  }
  const edit = ["--variant", "--providers", ...(panel === "overview" ? ["--size", "--order", "--metric", "--dimension", "--position"] : [])];
  const commands: Record<string, [number, string[]]> = {
    list: [0, []], get: [1, []], add: [1, [...edits, ...edit, "--id"]], update: [1, [...edits, ...edit]],
    move: [2, edits], show: [1, edits], remove: [1, [...edits, "--confirm"]], reset: [0, [...edits, "--confirm"]]
  };
  if (panel === "tray") {
    commands.preset = [1, [...edits, "--confirm"]];
    commands.set = [0, [...edits, "--tokens", "--style", "--balance", "--meter", "--token-rate", "--target-tokens"]];
  } else {
    commands.layout = [0, edits];
    commands.split = [1, [...edits, "--providers", "--confirm"]];
    commands["reset-charts"] = [0, [...edits, "--confirm"]];
    commands.enable = [1, edits];
    commands.disable = [1, edits];
  }
  if (!Object.hasOwn(commands, action)) throw new Error("Unknown action. See help " + panel + ".");
  const [count, flags] = commands[action];
  const { values: [ref, extra], options } = parse(args, count, action === "layout" ? 1 : count, flags);
  if (flags.includes("--confirm")) confirmed(options);
  const config = await loadSettings();
  checkRevision(config, options);
  if (action === "list" || (action === "layout" && !ref)) return { owner: owner(), configRevision: config.configRevision, ...panelState(config, panel) };
  const chart = panel === "overview" ? config.overviewCharts.find(item => item.id === ref) : undefined;
  if (action === "get") return chart ?? lookup(list(config, panel), ref, "widget");
  if (action === "update" && !edit.some(key => options.has(key))) throw new Error("Supply widget options. See help " + panel + ".");
  if (action === "show") showAccount(config, panel, accountKey(config, ref));
  else if (panel === "overview") editOverview(config, action, ref, extra, options);
  else if (action === "reset") config.trayWidgets = structuredClone(DEFAULT_TRAY_WIDGETS);
  else if (action === "preset") {
    const preset = TRAY_LAYOUT_PRESETS.find(p => p.id === ref);
    if (!preset) throw new Error("Unknown preset. See tray types.");
    config.trayWidgets = trayWidgetsForTypes(preset.types, config.trayWidgets);
  } else if (action === "set") traySettings(config, options);
  else {
    const item = action === "add" ? newWidget(config, panel, ref, options.get("--id")) as TrayWidgetConfig : lookup(config.trayWidgets, ref, "widget");
    if (action === "move") moveTrayWidget(config.trayWidgets, item, extra);
    if (action === "remove") config.trayWidgets.splice(config.trayWidgets.indexOf(item), 1);
    if (action === "add" || action === "update") editWidget(config, item, options);
  }
  if (panel === "tray") syncModules(config);
  return persist(config, options, saved => panelState(saved, panel));
}
