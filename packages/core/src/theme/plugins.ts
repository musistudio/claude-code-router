import { studioPlugin } from "../plugins/themes/studio/theme";
import { builtins } from "./builtin";
import type { Appearance, InstalledThemePlugin, Scheme, Theme, ThemePluginManifest } from "./contracts";

// Only application-shipped renderers can supply CSS or layout behavior.
// An installed manifest contributes data, never a URL, script or stylesheet.
type ThemeRenderer = {
  manifest: ThemePluginManifest;
  iconSidebar: boolean;
  surfaces: (definition: Theme, override: Theme) => Theme;
};
export const themePluginCatalog: Record<string, ThemeRenderer> = {
  [studioPlugin.manifest.id]: studioPlugin
};

const schemes: Scheme[] = ["light", "dark"];
const providers = new Map<string, ThemeRenderer>();
for (const plugin of Object.values(themePluginCatalog)) {
  for (const scheme of schemes) providers.set(plugin.manifest.id + "." + scheme, plugin);
}
export const themeBases = [...Object.keys(builtins), ...providers.keys()];

export function themeProvider(value: Appearance, base: string) {
  const provider = providers.get(base);
  if (!provider) return;
  const entry = value.themePlugins?.[provider.manifest.id];
  if (!entry?.enabled) return;
  const scheme = base.endsWith(".dark") ? "dark" : "light";
  return { renderer: provider, definition: entry.manifest.themes[scheme] };
}

export function availableThemes(value: Appearance) {
  const library = { ...builtins };
  for (const base of providers.keys()) {
    const provider = themeProvider(value, base);
    if (provider) library[base] = provider.definition;
  }
  for (const [id, theme] of Object.entries(value.installed)) {
    if (Object.hasOwn(library, theme.base)) library[id] = theme;
  }
  return library;
}

export function installThemePlugin(value: Appearance, manifest: ThemePluginManifest): Appearance {
  const current = value.themePlugins?.[manifest.id];
  if (current?.manifest.version === manifest.version) return value;
  const entry: InstalledThemePlugin = current
    ? { ...current, previousManifest: current.manifest, manifest }
    : { enabled: false, manifest };
  return { ...value, themePlugins: { ...value.themePlugins, [manifest.id]: entry } };
}

export function rollbackThemePlugin(value: Appearance, id: string): Appearance {
  const current = value.themePlugins?.[id];
  if (!current?.previousManifest) return value;
  const { previousManifest: manifest, ...rest } = current;
  return { ...value, themePlugins: { ...value.themePlugins, [id]: { ...rest, manifest } } };
}

export function setThemePluginEnabled(value: Appearance, id: string, enabled: boolean): Appearance {
  const entry = value.themePlugins?.[id];
  if (!entry || enabled === entry.enabled) return value;
  const themePlugins = { ...value.themePlugins, [id]: { ...entry, enabled } };
  const next = { ...value, themePlugins };
  if (enabled) {
    themePlugins[id].previous = { light: value.light, dark: value.dark };
    next.light = id + ".light";
    next.dark = id + ".dark";
  } else {
    // Leave manual choices made after activation alone. A previous theme
    // might itself have been removed while the plugin was enabled.
    const library = availableThemes(next);
    for (const scheme of schemes) {
      const previous = entry.previous?.[scheme];
      if (!library[next[scheme]]) {
        next[scheme] = previous && library[previous]?.base.endsWith("." + scheme) ? previous : "miwu." + scheme;
      }
    }
    if (next.trayLight && !library[next.trayLight]) delete next.trayLight;
    if (next.trayDark && !library[next.trayDark]) delete next.trayDark;
    delete themePlugins[id].previous;
  }
  return next;
}

export function uninstallThemePlugin(value: Appearance, id: string): Appearance {
  const next = setThemePluginEnabled(value, id, false);
  const themePlugins = { ...next.themePlugins };
  delete themePlugins[id];
  return { ...next, themePlugins };
}

// Before plugin support, Studio could be selected in either window, or
// inherited by a custom theme. An explicit empty registry means uninstalled.
export function migrateLegacyAppearance(value: Appearance): Appearance {
  if (value.themePlugins !== undefined) return value;
  const references = [
    value.light,
    value.dark,
    value.trayLight,
    value.trayDark,
    ...Object.values(value.installed).map((theme) => theme.base),
    ...Object.keys(value.overrides)
  ];
  if (!references.some((id) => id === "studio.light" || id === "studio.dark")) return value;
  return { ...value, themePlugins: { studio: { manifest: themePluginCatalog.studio.manifest, enabled: true } } };
}
