import { type Appearance, type Scheme, type Theme, type ThemeStyle } from "@miwu/core/theme/contracts";
import { themeProvider } from "@miwu/core/theme/plugins";
import { resolveTheme, themeId } from "@miwu/core/theme/resolver";
import { parseTarget, states } from "@miwu/core/theme/registry";

export type Surface = "home" | "tray" | "browser";
const shadows: Record<string, string> = {
  none: "none",
  soft: "-3px -3px 6px var(--mw-highlight), 3px 4px 6px var(--mw-shade)",
  raised: "-7px -7px 14px var(--mw-highlight), 7px 9px 16px var(--mw-shade)",
  inset: "inset 4px 5px 9px var(--mw-shade), inset -5px -5px 10px var(--mw-highlight)",
  dark: "0 4px 9px #08081540, inset 0 1px 1px #ffffff22",
  floating: "0 18px 60px #08081545, inset 0 1px 1px #ffffff2b",
  outline: "0 0 0 1px var(--border-strong)"
};
const names: Record<string, string> = {
  radius: "border-radius",
  background: "background",
  foreground: "color",
  shadow: "box-shadow"
};
const variables: Record<string, string[]> = {
  gridColor: ["--tray-hairline", "--overview-chart-grid"],
  series: ["--mw-series", "--tray-blue", "--chart-primary", "--heat-accent"],
  secondarySeries: ["--mw-secondary-series", "--tray-violet", "--chart-violet"],
  track: ["--tray-track"]
};
function tokenName(key: string) {
  return "--" + (["success", "warning", "danger", "info"].includes(key) ? "color-" : "") + key;
}
function declarations(style: ThemeStyle, path: string) {
  const result: string[] = [];
  const set = (k: string, v: string | number) => result.push(`${k}:${v}!important;`);
  for (const [key, val] of Object.entries(style)) {
    if (["material", "tint", "fontType"].includes(key)) continue;
    if (key === "brand") {
      set("--tray-brand", val === "theme" ? "var(--primary)" : "var(--tray-auto-brand,var(--primary))");
      continue;
    }
    if (path === "sidebar" && key === "width") {
      set("--mw-sidebar-width", val + "px");
      continue;
    }
    if (key === "track" && path.endsWith(".meter")) {
      set("background", val);
      continue;
    }
    if (key === "fill" && path.endsWith(".meter")) {
      set("--mw-meter", val);
      continue;
    }

    if (variables[key]) {
      for (const v of variables[key]) set(v, val);
      continue;
    }
    if (key === "foreground" && path.startsWith("tray.")) set("--tray-text", val);
    const attr = names[key] ?? key.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
    const shadow = key === "shadow" ? `var(--mw-shadow-${val},${shadows[val]})` : undefined;
    set(attr, shadow ?? (typeof val === "number" && key !== "fontWeight" ? val + "px" : val));
  }
  return result.join("");
}

function priority(target: NonNullable<ReturnType<typeof parseTarget>>) {
  return (
    (target.instance ? 100 : 0) +
    (target.children ? 1000 : 0) +
    (target.surface ? 30 : 0) +
    target.path.split(".").length * 4 +
    (target.state ? 2 : 0) +
    (target.path.startsWith("account.") ? 2 : 0)
  );
}
export function selectorFor(entry: NonNullable<ReturnType<typeof parseTarget>>) {
  let sel = entry.selector;
  if (entry.instance) {
    const anchor = '[data-theme-instance="' + entry.instance + '"]';
    sel = sel.startsWith("[data-widget=") ? anchor + sel : ":is(" + anchor + " " + sel + ", " + sel + anchor + ")";
  }
  for (const part of entry.children.split("/").slice(1)) sel += " > :nth-child(" + part + ")";
  if (entry.state && !entry.children && entry.path.startsWith("switch")) {
    return sel.replace("input[role=switch]", "input[role=switch]" + states[entry.state]);
  }
  return sel + (entry.state ? states[entry.state] : "");
}
function matchingStyles(theme: Theme, surface: Surface) {
  return Object.entries(theme.styles ?? {})
    .flatMap(([key, style]) => {
      const entry = parseTarget(key);
      return !entry || (entry.surface && entry.surface !== surface) ? [] : [{ entry, style }];
    })
    .sort((a, b) => priority(a.entry) - priority(b.entry));
}
// Once measured, navigation and tab controls draw the selected surface on
// a moving sibling. Keep text and hit targets on the real button.
const slidingGroups: Record<string, string> = {
  "sidebar.item": ".app-sidebar nav",
  "settings.item": "[data-ui-settings] aside",
  tab: "[role=tablist]",
  "home.usage.range.item": ".overview-segmented"
};

export function themeCSS(theme: Theme, surface: Surface, iconStyle?: Appearance["iconStyle"]) {
  const globals: string[] = [],
    scoped: string[] = [],
    rules: string[] = [];
  for (const [name, value] of Object.entries(theme.colors ?? {})) {
    (name.startsWith("tray-") ? scoped : globals).push(tokenName(name) + ":" + value + "!important;");
  }
  const chartTokens = {
    primary: "series",
    violet: "secondary-series",
    success: "tertiary",
    warning: "warning",
    danger: "danger",
    cache: "cache"
  };
  const chartColors = Object.entries(chartTokens)
    .map(([token, variable]) => {
      const value = theme.colors?.["chart-" + token];
      return value ? "--mw-" + variable + ":" + value + ";" : "";
    })
    .join("");
  if (chartColors) rules.push(".oa-panel{" + chartColors + "}");
  const typo = theme.typography;
  if (theme.font)
    rules.push(`@font-face{font-family:miwu-custom;src:url("${theme.font}") format("woff2");font-display:swap}`);
  if (typo?.fontFamily || theme.font)
    globals.push(
      `--app-font-sans:${theme.font ? "miwu-custom," : ""}${typo?.fontFamily || "system-ui,sans-serif"};font-family:var(--app-font-sans);`
    );
  if (typo?.monoFamily) globals.push(`--app-font-mono:${typo.monoFamily};`);
  if (typo?.fontSize) {
    globals.push(`font-size:${(typo.fontSize / 13) * 100}%;`);
    // Fixed-size labels use Tailwind's arbitrary pixel classes.
    for (let n = 9; n <= 28; n += 0.5)
      rules.push(`:where([class~="text-[${n}px]"]){font-size:${(n * typo.fontSize) / 13}px!important}`);
  }
  if (surface === "browser" && globals.length)
    rules.push(".browser-shell,.tabs-row,.toolbar{background:var(--background);color:var(--foreground)}");
  if (scoped.length) rules.push(`body.tray-window,.overview-accounts{${scoped.join("")}}`);
  if (globals.length) rules.push(`:root{${globals.join("")}}`);
  if (iconStyle && iconStyle !== "default") {
    rules.push(
      iconStyle === "square"
        ? "svg.lucide{stroke-linejoin:miter;stroke-linecap:square}"
        : `svg.lucide{stroke-width:${iconStyle === "thin" ? 1.35 : 2.6}}`
    );
  }
  for (const [key, url] of Object.entries(theme.icons ?? {})) {
    const sel = key === "tray.icon" ? ".tray-header-action img" : '[data-nav-id="' + key.slice(8) + '"] svg';
    rules.push(`${sel}{content:url("${url}");object-fit:contain}`);
  }
  const targets = matchingStyles(theme, surface);
  // Paint implicit surfaces first so a dedicated indicator override wins.
  for (const { entry, style } of targets) {
    const group = slidingGroups[entry.path];
    if (!group || entry.children || entry.state !== "selected") continue;
    const selector =
      entry.path === "sidebar.item" || entry.path === "settings.item" ? "[data-sliding-item]" : entry.selector;
    const item = selectorFor({ ...entry, selector });
    const paint = Object.fromEntries(
      Object.entries(style).filter(([key]) => ["background", "radius", "shadow"].includes(key))
    );
    if (Object.keys(paint).length) {
      const sel = group + '[data-sliding-ready="true"]:has(' + item + ") > .ui-sliding-pill:not(.sidebar-highlight)";
      rules.push(`:where(${sel}){${declarations(paint, entry.path)}}`);
    }
  }
  for (const { entry, style } of targets) {
    const body = declarations(style, entry.children ? "" : entry.path);
    if (!body) continue;
    const sel = selectorFor(entry);
    rules.push(`:where(${sel}){${body}}`);
    if (style.strokeWidth && entry.fields.includes("series")) {
      rules.push(
        `:where(${sel} g > rect[fill-opacity]):where(.tray-radial rect){width:${style.strokeWidth}px!important;x:${32 - Number(style.strokeWidth) / 2}px!important}`
      );
      rules.push(
        `:where(${sel} :is(path,circle,line,polyline)[stroke]){stroke-width:${style.strokeWidth}px!important}`
      );
    }
    if (entry.path.endsWith(".meter") && !entry.children) {
      if (style.fill) rules.push(`:where(${sel} .tray-progress-fill){background:var(--mw-meter)!important}`);
      if (style.radius !== undefined) rules.push(`:where(${sel} .tray-progress-fill){border-radius:inherit!important}`);
    }
  }
  return rules.join("\n");
}

export function applyAppearance(doc: Document, a: Appearance, scheme: Scheme, surface: Surface) {
  const tray = surface === "tray";
  const mode = tray && a.trayMode && a.trayMode !== "follow" ? a.trayMode : scheme;
  const id = themeId(a, mode, tray);
  const theme = resolveTheme(a, id);
  doc.documentElement.dataset.theme = mode;
  doc.documentElement.dataset.colorTheme = id;
  // Only trusted plugin renderers supply layout CSS, including for derived themes.
  const renderer = themeProvider(a, theme.base)?.renderer;
  doc.documentElement.dataset.themeFamily = renderer?.manifest.id ?? theme.base.split(".")[0];
  const previous = doc.getElementById("miwu-theme-plugin");
  if (!renderer) previous?.remove();
  else if (previous?.getAttribute("data-plugin") !== renderer.manifest.id) {
    previous?.remove();
    const link = doc.createElement("link");
    link.id = "miwu-theme-plugin";
    link.dataset.plugin = renderer.manifest.id;
    link.rel = "stylesheet";
    link.href = `../../assets/theme-plugins/${renderer.manifest.id}.css`;
    doc.head.appendChild(link);
  }
  doc.body.dataset.themeSurface = surface;
  const css = themeCSS(theme, surface, a.iconStyle);
  let style = doc.getElementById("miwu-theme");
  if (!style) {
    style = doc.createElement("style");
    style.id = "miwu-theme";
    doc.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
}
