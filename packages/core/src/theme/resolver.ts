import { builtins } from "./builtin";
import { availableThemes, migrateLegacyAppearance, themeBases, themePluginCatalog, themeProvider } from "./plugins";
import { MAX_THEME_BYTES, type Theme, type Appearance, type Scheme, type ThemePluginManifest } from "./contracts";
import { choices, colorTokens, limits, parseTarget, sidebarWidthRange, themePaths, states } from "./registry";

function expect(ok: unknown, key: string): asserts ok {
  if (!ok) throw new Error("Invalid theme field · " + key);
}
function object(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}
function fields(value: unknown, allowed: string[], where: string): asserts value is Record<string, unknown> {
  expect(object(value), where);
  for (const key of Object.keys(value)) expect(allowed.includes(key), where + "." + key);
}
const hex = "^#(?:[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$";
const color = (v: unknown) => typeof v === "string" && new RegExp(hex).test(v);
const styleValue = (k: string, v: unknown) => {
  if (Object.hasOwn(limits, k)) return typeof v === "number" && v >= limits[k][0] && v <= limits[k][1];
  if (Object.hasOwn(choices, k)) return typeof v === "string" && choices[k].includes(v);
  return color(v);
};
export function validateTheme(value: unknown): Theme {
  fields(value, ["$schema", "name", "base", "version", "colors", "typography", "styles", "icons", "font"], "theme");
  expect(JSON.stringify(value).length <= MAX_THEME_BYTES, "2 MB");
  expect(typeof value.name === "string" && value.name.trim() && value.name.length <= 80, "name");
  expect(typeof value.base === "string" && themeBases.includes(value.base), "base");
  for (const k of ["version", "$schema"])
    if (k in value) expect(typeof value[k] === "string" && value[k].length < 300, k);
  if ("colors" in value) {
    fields(value.colors, colorTokens, "colors");
    for (const [k, v] of Object.entries(value.colors)) expect(color(v), "colors." + k);
  }
  if ("typography" in value) {
    fields(value.typography, ["fontFamily", "monoFamily", "fontSize"], "typography");
    for (const [k, v] of Object.entries(value.typography)) {
      expect(
        k === "fontSize"
          ? typeof v === "number" && v >= 10 && v <= 22
          : typeof v === "string" && /^[\p{L}\p{N} ,'"_-]{1,180}$/u.test(v),
        "typography." + k
      );
    }
  }
  if ("styles" in value) {
    expect(object(value.styles) && Object.keys(value.styles).length <= 512, "styles");
    for (const [k, v] of Object.entries(value.styles)) {
      const entry = parseTarget(k);
      expect(entry, k);
      fields(v, entry.fields, k);
      for (const [prop, val] of Object.entries(v)) {
        expect(styleValue(prop, val), k + "." + prop);
        if (entry.path === "sidebar" && !entry.children && prop === "width")
          expect(Number(val) >= sidebarWidthRange[0] && Number(val) <= sidebarWidthRange[1], "sidebar.width");
      }
    }
  }
  if ("icons" in value) {
    fields(value.icons, iconKeys, "icons");
    for (const [key, data] of Object.entries(value.icons)) {
      expect(
        typeof data === "string" &&
          data.length < 180000 &&
          /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(data),
        "icons." + key
      );
      const binary = atob(data.split(",")[1]);
      expect(binary.length <= 130000, "PNG size");
      const header = binary.slice(0, 24);
      expect(header.length === 24 && header.slice(12, 16) === "IHDR", "PNG header");
      const view = new DataView(Uint8Array.from(header, (c) => c.charCodeAt(0)).buffer);
      for (const offset of [16, 20])
        expect(view.getUint32(offset) > 0 && view.getUint32(offset) <= 512, "PNG dimensions");
    }
  }
  if ("font" in value) {
    expect(
      typeof value.font === "string" && /^data:font\/woff2;base64,d09GM[g-v][a-zA-Z0-9+/]+={0,2}$/.test(value.font),
      "font"
    );
    const raw = atob(value.font.split(",")[1]);
    const header = new DataView(Uint8Array.from(raw.slice(0, 20), (c) => c.charCodeAt(0)).buffer);
    expect(
      raw.length >= 48 &&
        raw.startsWith("wOF2") &&
        header.getUint32(8) === raw.length &&
        header.getUint32(16) <= 16 * 1024 * 1024,
      "WOFF2 header"
    );
  }
  return value as unknown as Theme;
}
export const iconKeys = [
  "tray.icon",
  ...["overview", "providers", "logs", "api-keys", "toolhub", "extensions", "cloud", "observability"].map(
    (id) => "sidebar." + id
  )
];
const httpUrl = (v: unknown) => {
  if (typeof v !== "string" || !v.trim() || v.length > 300) return false;
  try {
    const parsed = new URL(v.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};
export function validateThemePlugin(value: unknown): ThemePluginManifest {
  fields(value, ["kind", "id", "name", "version", "author", "repository", "homepage", "themes"], "plugin");
  expect(value.kind === "miwu.theme.v1", "plugin.kind");
  expect(typeof value.id === "string" && Object.hasOwn(themePluginCatalog, value.id), "plugin.id");
  expect(typeof value.name === "string" && value.name.trim() && value.name.length <= 80, "plugin.name");
  expect(typeof value.version === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value.version), "plugin.version");
  if ("author" in value) expect(typeof value.author === "string" && value.author.trim() && value.author.length <= 80, "plugin.author");
  if ("repository" in value) expect(httpUrl(value.repository), "plugin.repository");
  if ("homepage" in value) expect(httpUrl(value.homepage), "plugin.homepage");
  fields(value.themes, ["light", "dark"], "plugin.themes");
  for (const mode of ["light", "dark"] as const) {
    const theme = validateTheme(value.themes[mode]);
    expect(theme.base === "miwu." + mode, "plugin.base");
    const defaults = themePluginCatalog[value.id].manifest.themes[mode];
    for (const key of Object.keys(defaults.colors ?? {}))
      expect(theme.colors && Object.hasOwn(theme.colors, key), "plugin.colors." + key);
  }
  expect(JSON.stringify(value).length <= MAX_THEME_BYTES, "plugin size");
  return value as unknown as ThemePluginManifest;
}
export function validateAppearance(value: unknown): Appearance {
  fields(
    value,
    ["light", "dark", "trayLight", "trayDark", "trayMode", "installed", "overrides", "iconStyle", "themePlugins"],
    "appearance"
  );
  expect(JSON.stringify(value).length <= 6 * 1024 * 1024, "library size");
  expect(object(value.installed) && Object.keys(value.installed).length <= 80, "installed");
  for (const [id, theme] of Object.entries(value.installed)) {
    expect(/^user-[a-z0-9-]{1,64}$/.test(id), id);
    validateTheme(theme);
  }
  if (value.themePlugins !== undefined) {
    fields(value.themePlugins, Object.keys(themePluginCatalog), "themePlugins");
    for (const [id, entry] of Object.entries(value.themePlugins)) {
      fields(entry, ["manifest", "enabled", "previous", "previousManifest"], "themePlugins." + id);
      expect(typeof entry.enabled === "boolean" && validateThemePlugin(entry.manifest).id === id, id);
      if (entry.previousManifest !== undefined) expect(validateThemePlugin(entry.previousManifest).id === id, id);
      if (entry.previous !== undefined) {
        fields(entry.previous, ["light", "dark"], "plugin.previous");
        for (const row of [entry.previous.light, entry.previous.dark])
          expect(
            typeof row === "string" && (themeBases.includes(row) || /^user-[a-z0-9-]{1,64}$/.test(row)),
            "plugin.previous"
          );
      }
    }
  }
  expect(object(value.overrides), "overrides");
  for (const [id, theme] of Object.entries(value.overrides)) {
    expect(
      (themeBases.includes(id) || Object.hasOwn(value.installed, id)) &&
        validateTheme(theme).base === (themeBases.includes(id) ? id : (value.installed[id] as Theme).base),
      id
    );
    if (Object.hasOwn(value.installed, id)) validateTheme(combineThemes(value.installed[id] as Theme, theme as Theme));
  }
  const appearance = migrateLegacyAppearance(value as unknown as Appearance);
  const library = availableThemes(appearance);
  for (const prop of ["light", "dark", "trayLight", "trayDark"]) {
    const id = value[prop];
    if (prop.startsWith("tray") && id === undefined) continue;
    expect(
      typeof id === "string" &&
        Object.hasOwn(library, id) &&
        library[id].base.endsWith(prop.toLowerCase().includes("dark") ? ".dark" : ".light"),
      prop
    );
  }
  expect(["follow", "light", "dark", undefined].includes(value.trayMode as string), "trayMode");
  expect(["default", "thin", "bold", "square", undefined].includes(value.iconStyle as string), "iconStyle");
  return appearance;
}
export function themeId(a: Appearance, scheme: Scheme, tray = false) {
  const mode = tray && a.trayMode && a.trayMode !== "follow" ? a.trayMode : scheme;
  return (tray && (mode === "light" ? a.trayLight : a.trayDark)) || a[mode];
}
export function combineThemes(base: Theme, overlay: Theme): Theme {
  const styles = { ...base.styles };
  for (const [key, patch] of Object.entries(overlay.styles ?? {})) styles[key] = { ...styles[key], ...patch };
  return {
    ...base,
    ...overlay,
    colors: { ...base.colors, ...overlay.colors },
    typography: { ...base.typography, ...overlay.typography },
    icons: { ...base.icons, ...overlay.icons },
    styles
  };
}
export function themeSource(a: Appearance, id: string): Theme {
  if (Object.hasOwn(a.installed, id)) return a.installed[id];
  const base = builtins[id] ?? themeProvider(a, id)?.definition;
  if (!base) throw Error("Unavailable theme · " + id);
  return { base: id, name: base.name };
}
export function resolveTheme(a: Appearance, id: string) {
  const source = themeSource(a, id);
  const changes = a.overrides[id] ? combineThemes(source, a.overrides[id]) : source;
  const plugin = themeProvider(a, source.base);
  const base = plugin
    ? combineThemes(plugin.renderer.surfaces(plugin.definition, changes), plugin.definition)
    : builtins[source.base];
  if (!base) throw Error("Unavailable theme · " + source.base);
  return combineThemes(base, changes);
}

// Keep component completion, state/instance validation and distribution in sync.
export function themeSchema() {
  const properties = (names: string[], field: (k: string) => object) => ({
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(names.map((k) => [k, field(k)]))
  });
  const value = (k: string) =>
    limits[k]
      ? { type: "number", minimum: limits[k][0], maximum: limits[k][1] }
      : choices[k]
        ? { enum: choices[k] }
        : { type: "string", pattern: hex };
  const groups = new Map<string, string[]>();
  for (const key of themePaths) {
    const fields = parseTarget(key)!.fields.join(",");
    const group = key === "sidebar" ? "sidebar" : fields;
    const keys = groups.get(group) ?? [];
    keys.push(key);
    groups.set(group, keys);
  }
  const definitions: Record<string, object> = {};
  const aliases: Record<string, string> = {};
  const patterns: Record<string, object> = {};
  const instance = "(?:@[a-zA-Z0-9_-]{1,96})?";
  const state = "(?::(?:" + Object.keys(states).join("|") + "))?";
  const keysPattern = (paths: string[]) => "^(?:" + paths.join("|").replaceAll(".", "\\.") + ")";
  let index = 0;
  for (const [fields, paths] of groups) {
    const name = "style" + ++index;
    for (const key of paths) aliases[key] = name;
    definitions[name] = properties(parseTarget(paths[0])!.fields, (k) =>
      fields === "sidebar" && k === "width"
        ? { type: "number", minimum: sidebarWidthRange[0], maximum: sidebarWidthRange[1] }
        : value(k)
    );
    patterns[keysPattern(paths) + "(?:\\.(?:" + Object.keys(states).join("|") + ")|" + instance + state + ")$"] = {
      $ref: "#/$defs/" + name
    };
  }
  definitions.element = properties(parseTarget("window/1")!.fields, value);
  patterns[keysPattern(themePaths) + instance + "(?:/[1-9][0-9]{0,3}){1,24}" + state + "$"] = {
    $ref: "#/$defs/element"
  };
  const font = { type: "string", minLength: 1, maxLength: 180 };
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "miwu",
    type: "object",
    required: ["name", "base"],
    additionalProperties: false,
    $defs: definitions,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 80, pattern: "\\S" },
      version: { type: "string", maxLength: 299 },
      base: { enum: themeBases },
      $schema: { type: "string", maxLength: 299 },
      colors: properties(colorTokens, value),
      typography: {
        type: "object",
        additionalProperties: false,
        properties: {
          fontSize: { type: "number", minimum: 10, maximum: 22 },
          fontFamily: font,
          monoFamily: font
        }
      },
      styles: {
        ...properties(themePaths, (k) => ({ $ref: "#/$defs/" + aliases[k] })),
        maxProperties: 512,
        patternProperties: patterns
      },
      icons: properties(iconKeys, () => ({
        type: "string",
        pattern: "^data:image/png;base64,iVBORw0KGgo",
        maxLength: 179999
      })),
      font: { type: "string", pattern: "^data:font/woff2;base64,d09GM[g-v]" }
    }
  };
}
