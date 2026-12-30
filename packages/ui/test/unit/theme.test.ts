import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { builtins } from "@miwu/core/theme/builtin";
import { defaultAppearance } from "@miwu/core/theme/contracts";
import { parseTarget, themePaths } from "@miwu/core/theme/registry";
import {
  availableThemes,
  installThemePlugin,
  rollbackThemePlugin,
  setThemePluginEnabled,
  themePluginCatalog,
  uninstallThemePlugin
} from "@miwu/core/theme/plugins";
import {
  validateThemePlugin,
  resolveTheme,
  themeId,
  themeSchema,
  validateAppearance,
  validateTheme
} from "@miwu/core/theme/resolver";
import { DEFAULT_TRAY_WIDGETS } from "@miwu/core/contracts/app";
import { selectorFor, themeCSS } from "@miwu/ui/theme/runtime";

const studio = validateThemePlugin(themePluginCatalog.studio.manifest);
const installed = installThemePlugin(defaultAppearance, studio);
const enabled = setThemePluginEnabled(installed, studio.id, true);

test("Studio is opt-in, and disabled themes cannot be selected by either window", () => {
  for (const value of [defaultAppearance, installed]) {
    assert.equal(availableThemes(value)["studio.light"], undefined);
    assert.throws(() => validateAppearance({ ...value, light: "studio.light" }));
    assert.throws(() => validateAppearance({ ...value, trayDark: "studio.dark" }));
    assert.throws(() => resolveTheme(value, "studio.dark"));
  }
  assert.equal(builtins["studio.light"], undefined);
  assert.equal(availableThemes(enabled)["studio.dark"].name, "Studio Night");
  for (const mode of ["light", "dark"] as const) {
    assert.equal(themeId(enabled, mode), "studio." + mode);
    assert.equal(themeId(enabled, mode, true), "studio." + mode);
    validateTheme(resolveTheme(enabled, themeId(enabled, mode)));
  }
  assert.deepEqual(uninstallThemePlugin(enabled, "studio"), defaultAppearance);
});

test("disabling restores prior selections, retains user choices and hides dependent themes until re-enabled", () => {
  const before = {
    ...defaultAppearance, light: "user-sand", dark: "nord.dark", trayLight: "user-sand",
    installed: { "user-sand": { name: "Sand", base: "miwu.light" } }
  };
  const active = setThemePluginEnabled(installThemePlugin(before, studio), "studio", true);
  const dependent = { name: "Coral", base: "studio.light" };
  const after = validateAppearance({
    ...active,
    light: "user-coral",
    dark: "midnight.dark",
    trayDark: "studio.dark",
    installed: { ...active.installed, "user-coral": dependent },
    overrides: { "studio.light": dependent }
  });
  const disabled = validateAppearance(setThemePluginEnabled(after, "studio", false));
  assert.equal(disabled.light, before.light);
  assert.equal(disabled.dark, "midnight.dark");
  assert.equal(disabled.trayLight, before.trayLight);
  assert.equal(disabled.trayDark, undefined);
  assert.equal(availableThemes(disabled)["user-coral"], undefined);
  const removed = validateAppearance(uninstallThemePlugin(disabled, "studio"));
  assert.deepEqual(removed.themePlugins, {});
  const restored = setThemePluginEnabled(installThemePlugin(removed, studio), "studio", true);
  assert.deepEqual(availableThemes(restored)["user-coral"], dependent);
  assert.deepEqual(restored.overrides, after.overrides);
});

test("legacy Studio selections and imports migrate without changing either window", () => {
  const legacy = { ...defaultAppearance, themePlugins: undefined };
  assert.equal(validateAppearance(legacy).themePlugins?.studio, undefined);
  for (const overlay of [
    { light: "studio.light" },
    { trayDark: "studio.dark" },
    { installed: { "user-one": { base: "studio.light", name: "One" } } }
  ]) {
    const source = { ...legacy, ...overlay };
    const migrated = validateAppearance(source);
    assert.equal(migrated.themePlugins?.studio.enabled, true);
    assert.equal(migrated.light, source.light);
    assert.equal(migrated.dark, source.dark);
    assert.equal(migrated.trayDark, source.trayDark);
    assert.deepEqual(validateAppearance(migrated), migrated);
  }
});

test("theme plugins only accept registered profiles and validated data", () => {
  assert.equal(studio.author, "musistudio");
  assert.equal(studio.repository, "https://github.com/musistudio/miwu");
  assert.equal(studio.homepage, "https://usemiwu.dev");
  for (const patch of [
    { id: "constructor" },
    { id: "../studio" },
    { kind: "script" },
    { module: "remote.js" },
    { css: "*{}" },
    { homepage: "javascript:alert(1)" },
    { repository: "file:///etc/passwd" },
    { themes: { light: studio.themes.dark, dark: studio.themes.dark } }
  ]) {
    assert.throws(() => validateThemePlugin({ ...studio, ...patch }));
  }
  assert.throws(() =>
    validateAppearance({ ...installed, themePlugins: { studio: { manifest: studio, enabled: "yes" } } })
  );
});

test("every registered target, built-in and tray widget has a valid schema entry", () => {
  const schema = themeSchema();
  for (const id of themePaths) {
    assert.ok(parseTarget(id), id);
    const ref = schema.properties.styles.properties[id] as { $ref: string };
    assert.ok(schema.$defs[ref.$ref.slice("#/$defs/".length)], id);
  }
  for (const item of DEFAULT_TRAY_WIDGETS) assert.ok(parseTarget("tray." + item.type));
  for (const [id, item] of Object.entries(builtins)) {
    validateTheme(item);
    const css = themeCSS(resolveTheme(defaultAppearance, id), "home");
    assert.doesNotMatch(css, /undefined|NaN/);
  }
});
test("the public example and JSON Schema stay aligned with the registry", () => {
  const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(json("docs/public/schemas/miwu-theme.schema.json"), themeSchema());
  assert.equal(validateTheme(json("docs/public/themes/studio-coral.json")).base, "studio.light");
  assert.match(
    selectorFor(parseTarget("tray.live-rate@rate-2")!),
    /\[data-theme-instance="rate-2"\]\[data-widget="live-rate"\] > \*/
  );
});

test("the compact Studio sidebar is editable without changing the default theme", () => {
  const sidebar = (width: number) => ({ name: "Rail", base: "studio.light", styles: { sidebar: { width } } });
  for (const width of [64, 76, 96, 104, 120, 320]) validateTheme(sidebar(width));
  for (const width of [63, 321]) assert.throws(() => validateTheme(sidebar(width)), /sidebar.width/);
  for (const id of ["studio.light", "studio.dark"]) {
    assert.equal(resolveTheme(enabled, id).styles?.sidebar.width, 76);
  }
  assert.equal(resolveTheme(defaultAppearance, "miwu.light").styles?.sidebar, undefined);
});

test("theme variants retain component defaults and scope overrides to one surface", () => {
  const value = validateAppearance({
    ...enabled,
    light: "studio.light",
    trayMode: "dark",
    trayDark: "midnight.dark",
    overrides: {
      "studio.light": {
        name: "Studio",
        base: "studio.light",
        styles: { "tray.account.meter": { fill: "#DEC917" }, "button.primary": { radius: 6 } }
      }
    }
  });
  assert.equal(themeId(value, "light", true), "midnight.dark");
  const theme = resolveTheme(value, themeId(value, "light"));
  assert.equal(theme.styles?.["button.primary"].radius, 6);
  assert.ok(theme.styles?.["button.primary"].shadow);
  assert.doesNotMatch(themeCSS(theme, "home"), /#DEC917/);
  const css = themeCSS(theme, "tray");
  assert.ok(css.indexOf("#DEC917") > css.indexOf("--mw-meter:#131317"));
  assert.equal(themeCSS(resolveTheme(defaultAppearance, "miwu.light"), "home"), "");
  assert.match(selectorFor(parseTarget("tray.account.meter@quota-2/1:hover")!), /quota-2.*:nth-child\(1\):hover/);
});
test("Studio palette updates inherited surfaces while component and instance overrides win", () => {
  for (const base of ["studio.light", "studio.dark"]) {
    const source = {
      name: "Custom Studio",
      base,
      colors: { primary: "#207A92", card: "#EEEFFF" },
      styles: { "button.primary": { background: "#172842" } }
    };
    const theme = resolveTheme(
      {
        ...enabled,
        installed: { custom: source },
        overrides: {
          custom: {
            name: source.name,
            base,
            colors: { primary: "#603912", "tray-card-bg": "#FEF9ED" },
            styles: { "sidebar.item@overview:selected": { background: "#894512" } }
          }
        }
      },
      "custom"
    );
    assert.equal(theme.styles?.["button.primary"].background, "#172842");
    assert.equal(theme.styles?.["sidebar.item.selected"].background, "#603912");
    assert.equal(theme.styles?.["account.meter"].fill, "#603912");
    assert.equal(theme.styles?.["tray.segment.selected"].background, "#603912");
    assert.equal(theme.styles?.["tray.card"].background, "#FEF9ED");
    assert.equal(theme.styles?.input.background, "#EEEFFF");
    assert.notEqual(resolveTheme(enabled, base).styles?.input.background, "#EEEFFF");
    assert.match(themeCSS(theme, "home"), /:has\(.*overview.*\.ui-sliding-pill.*background:#894512/);
  }
});

test("import rejects CSS and invalid manifest data before it can reach a renderer", () => {
  const valid = { name: "Custom", base: "miwu.light" };
  for (const bad of [
    { icons: { "tray.icon": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAA/AAAAABCAYAAAAfFcSJ" } },
    { font: "data:font/woff2;base64,d09GMgAAAA==" },
    { base: "constructor" },
    { base: "missing" },
    { base: "paper.light" },
    { colors: { primary: "red;background:url(https://example.org)" } },
    { typography: { fontFamily: "Arial;position:fixed" } },
    { styles: { "button:hover": { height: 200 } } },
    { styles: { "tray.window": { material: "url(x)" } } },
    { styles: { "button:not": { height: 5 } } },
    { styles: { "button@foo]": { width: 42 } } },
    { styles: { button: { transform: "scale(0)" } } },
    { styles: { sidebar: { width: 4 } } },
    { icons: { "tray.icon": "file:///tmp/icon.png" } },
    { font: "data:font/woff2;base64,123" },
    { script: "alert(1)" },
    JSON.parse('{"__proto__":{}}')
  ])
    assert.throws(() => validateTheme({ ...valid, ...bad }));
  assert.throws(() => validateAppearance({ ...defaultAppearance, light: "nord.dark" }));
});
test("previously installed themes with bundled icons remain available", () => {
  const theme = {
    name: "自定义",
    base: "studio.light",
    version: "1.0.0",
    styles: { "tray.status-bar": { radius: 18 } },
    icons: {
      "tray.icon":
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLNrwAAAABJRU5ErkJggg=="
    }
  };
  const saved = validateAppearance({ ...defaultAppearance, installed: { "user-example": theme },
    themePlugins: { studio: { enabled: true, manifest: studio } }, light: "user-example" });
  assert.deepEqual(saved.installed["user-example"], theme);
});

test("changing a theme release preserves enablement and previous appearance, and validates rollback data", () => {
  const newer = { ...studio, version: "1.1.0" };
  const updated = validateAppearance(installThemePlugin(enabled, newer));
  assert.equal(updated.themePlugins?.studio.manifest.version, "1.1.0");
  assert.equal(updated.themePlugins?.studio.enabled, true);
  assert.deepEqual(updated.themePlugins?.studio.previous, enabled.themePlugins?.studio.previous);
  assert.deepEqual(validateAppearance(rollbackThemePlugin(updated, "studio")), enabled);
  assert.throws(() => validateAppearance({ ...updated, themePlugins: { studio: { ...updated.themePlugins?.studio,
    previousManifest: { ...studio, module: "script.js" } } } }));
});
