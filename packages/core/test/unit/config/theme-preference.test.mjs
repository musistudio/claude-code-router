import assert from "node:assert/strict";
import test from "node:test";
import { loadPersistedAppConfig, replacePersistedAppConfig, replacePersistedAppSetting } from "@miwu/core/config/config-repository.ts";
import { loadAppearance, saveAppearance } from "@miwu/core/theme/repository.ts";
import { installThemePlugin, setThemePluginEnabled, themePluginCatalog, uninstallThemePlugin } from "@miwu/core/theme/plugins.ts";
import { appearanceSettingKey, defaultAppearance } from "@miwu/core/theme/contracts.ts";
import { loadAppConfig, saveAppConfig, saveAppThemePreference } from "@miwu/core/config/config.ts";

test("theme preference persistence changes only the theme field", async () => {
  const current = await loadAppConfig();
  const markerHost = "theme-preference.test";
  await replacePersistedAppConfig({
    ...current,
    HOST: markerHost,
    theme: "system"
  });

  const savedTheme = await saveAppThemePreference("dark");
  const persisted = await loadPersistedAppConfig();

  assert.equal(savedTheme, "dark");
  assert.equal(persisted.theme, "dark");
  assert.equal(persisted.HOST, markerHost);
  assert.equal((await loadAppConfig()).theme, "dark");

  const staleConfig = {
    ...current,
    HOST: "theme-preference-stale-save.test",
    theme: "system"
  };
  await assert.rejects(saveAppConfig(staleConfig), /Configuration changed/);
  const savedConfig = await saveAppConfig({ ...await loadAppConfig(), HOST: staleConfig.HOST, theme: "system" });
  assert.equal(savedConfig.theme, "dark");
  assert.equal(savedConfig.HOST, staleConfig.HOST);
});

test("appearance and mode persist together and preserve the rest of the app config", async () => {
  await loadAppConfig();
  const current = await loadPersistedAppConfig();
  const installed = installThemePlugin(defaultAppearance, themePluginCatalog.studio.manifest);
  const custom = { ...setThemePluginEnabled(installed, "studio", true), trayMode: "dark", trayDark: "nord.dark" };
  await saveAppearance(custom, "light");
  assert.deepEqual(await loadAppearance(), custom);
  assert.deepEqual(await loadPersistedAppConfig(), { ...current, theme: "light" });
  await assert.rejects(saveAppearance({ ...custom, light: "invalid" }, "dark"), /Invalid theme field/);
  await assert.rejects(saveAppearance(defaultAppearance, "sepia"), /Invalid theme preference/);
  assert.deepEqual(await loadAppearance(), custom);
  assert.deepEqual(await loadPersistedAppConfig(), { ...current, theme: "light" });
});

test("migrated Studio presets stay uninstalled across reads and keep dependent themes", async () => {
  const current = await loadAppearance();
  const legacy = {
    light: "paper.light", dark: "miwu.dark", trayDark: "studio.dark",
    installed: { "user-coral": { base: "studio.light", name: "Coral" } }, overrides: {}
  };
  try {
    await replacePersistedAppSetting(appearanceSettingKey, legacy);
    const active = await loadAppearance();
    assert.equal(active.themePlugins.studio.enabled, true);
    assert.equal(active.trayDark, "studio.dark");
    await saveAppearance(uninstallThemePlugin(active, "studio"));
    const saved = await loadAppearance();
    assert.deepEqual(saved.themePlugins, {});
    assert.equal(saved.trayDark, undefined);
    assert.equal(saved.light, legacy.light);
    assert.deepEqual(saved.installed, legacy.installed);
  } finally {
    await saveAppearance(current);
  }
});

test("theme preference persistence rejects unsupported values", async () => {
  await assert.rejects(
    saveAppThemePreference("sepia"),
    /Invalid theme preference/
  );
});
