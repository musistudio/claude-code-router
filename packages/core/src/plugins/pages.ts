import type { ScheduledLogin } from "../contracts/account-pools";
import { configuredScheduler, migrateSchedulerPlugin, schedulerId, type SchedulerStatus } from "../contracts/account-scheduler";
import { knownGatewayPluginDefaultSurfaces, type GatewayPluginConfig, type GatewayPluginPage,
  type GatewayStatus, type RegisteredPluginPage } from "../contracts/app";
import { registerSchedulerPage } from "./built-ins/account-scheduler/page";
import type { PluginPageActionRequest, PluginPageHandler } from "../contracts/plugin-page";
import { cell, invalid, list, pageCommands, pageComponents, pageEvent, record, string, text, validId } from "./page-components";

// Rebuild each field. Never forward a module's object, callbacks, URLs or
// renderer selection to the UI. The owner is supplied by the host.
function parsePage(value: unknown): GatewayPluginPage {
  const input = record(value);
  const id = string(input.id);
  if (!validId.test(id)) invalid("id");
  const page: GatewayPluginPage = { id, name: text(input.name, 48) };
  if (input.description !== undefined) page.description = text(input.description, 512);
  Object.assign(page, pageComponents(input));
  if (input.metrics !== undefined) page.metrics = list(input.metrics, 4, item => {
    const metric = record(item);
    return { label: text(metric.label), value: cell(metric.value) };
  });
  if (input.sections !== undefined) page.sections = list(input.sections, 6, item => {
    const section = record(item);
    const columns = list(section.columns, 10, column => text(column));
    if (!columns.length) invalid("columns");
    const rows = list(section.rows, 200, item => {
      const row = list(item, columns.length, cell);
      if (row.length !== columns.length) invalid("row width");
      return row;
    });
    return { title: text(section.title), columns, rows,
      ...(section.empty === undefined ? {} : { empty: text(section.empty, 160) }) };
  });
  if (JSON.stringify(page).length > 65536) invalid("size");
  pageCommands(page);
  return page;
}

export function parsePluginPages(value: unknown) {
  if (value === undefined) return;
  const pages = list(value, 6, parsePage);
  if (new Set(pages.map(page => page.id)).size !== pages.length) invalid("duplicate id");
  return pages.length ? pages : undefined;
}

export function manifestPages(manifest?: Record<string, unknown>, pkg?: Record<string, unknown>) {
  for (const source of [manifest, manifest?.miwu, manifest?.miwuPlugin, pkg?.miwu, pkg?.miwuPlugin]) {
    if (source && typeof source === "object" && "pages" in source) return parsePluginPages(source.pages);
  }
}

function enabled(plugin: GatewayPluginConfig) {
  const surfaces = plugin.surfaces ?? knownGatewayPluginDefaultSurfaces(plugin.id);
  return plugin.enabled !== false && surfaces?.apps !== false;
}

export function canRegisterPages(plugin: GatewayPluginConfig) {
  return enabled(plugin) && plugin.permissions?.includes("pages") === true;
}

export function hasLivePages(plugin: GatewayPluginConfig) {
  return plugin.id === schedulerId ? enabled(migrateSchedulerPlugin(plugin)) : !!plugin.module && canRegisterPages(plugin);
}

export type RegisterPage = (page: GatewayPluginPage, onAction?: PluginPageHandler) => (next: GatewayPluginPage) => void;

// Reserved grants and editor handlers come from the host, never from the plugin manifest.
export type PageHost = {
  accounts: ScheduledLogin[];
  state: GatewayStatus["state"];
  failed?: boolean;
  readScheduler?: () => {
    activity: ReadonlyMap<string, { inFlight: number; sent: number; usage?: number }>;
    recent: SchedulerStatus["recent"];
  };
  live?: RegisteredPluginPage[];
  onSchedulerAction?: PluginPageHandler;
};

// Each activation owns its registry. Publish it only after successful setup.
// Update handles from an unloaded plugin can only change its detached map.
export function createPageRegistry(owner: GatewayPluginConfig, plugins: GatewayPluginConfig[], host?: PageHost) {
  const scheduler = owner.id === schedulerId ? configuredScheduler({ plugins }) : undefined;
  const plugin: GatewayPluginConfig = owner.id === schedulerId
    ? { id: schedulerId, enabled: !!scheduler && owner.enabled !== false, permissions: ["pages"], surfaces: owner.surfaces }
    : owner;
  const pages = new Map<string, GatewayPluginPage>();
  const allowed = canRegisterPages(plugin);
  const handlers = new Map<string, PluginPageHandler>();
  function registerPage(definition: GatewayPluginPage, onAction?: PluginPageHandler) {
    if (!allowed) throw Error("Registering pages requires the pages permission and the apps surface.");
    if (!validId.test(plugin.id) || pages.size >= 6) invalid("owner or page count");
    const page = parsePage(definition);
    if (pages.has(page.id)) invalid("duplicate id");
    if (onAction !== undefined) {
      if (typeof onAction !== "function") invalid("handler");
      handlers.set(page.id, onAction);
    }
    pages.set(page.id, page);
    return (next: GatewayPluginPage) => {
      const updated = parsePage(next);
      if (updated.id !== page.id) invalid("updated id");
      pages.set(page.id, updated);
    };
  }
  let refresh: (() => void) | undefined;
  if (scheduler && allowed) {
    refresh = registerSchedulerPage(registerPage, scheduler, host);
  } else if (enabled(plugin)) {
    const definitions = owner.module && host?.live
      ? host.live.filter(item => item.pluginId === plugin.id).map(item => item.page)
      : plugin.pages;
    for (const page of definitions ?? []) registerPage(page);
  }

  function snapshot(): RegisteredPluginPage[] {
    refresh?.();
    return [...pages.values()].map(page => ({
      pluginId: plugin.id, page, ...(handlers.has(page.id) ? { interactive: true } : {})
    }));
  }
  async function invoke(request: PluginPageActionRequest) {
    const page = pages.get(request.pageId);
    const handler = handlers.get(request.pageId);
    if (request.pluginId !== plugin.id || !page || !handler) throw Error("Plugin page action unavailable");
    await handler(pageEvent(page, request));
    return pages.get(page.id)!;
  }
  return { pages, handlers, registerPage, snapshot, invoke };
}
