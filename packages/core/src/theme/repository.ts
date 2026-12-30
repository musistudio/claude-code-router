import { loadPersistedAppSetting, replacePersistedAppSetting } from "../config/config-repository";
import { saveAppThemePreference } from "../config/config";
import { appearanceSettingKey as key, defaultAppearance, type Appearance } from "./contracts";
import { validateAppearance } from "./resolver";

// Only migrate freshly decoded settings. New themes and saves must use a supported base.
function migratePaperTheme(value: Partial<Appearance>) {
  const paper = "paper.light";
  if (value.light === paper) value.light = defaultAppearance.light;
  if (value.trayLight === paper) value.trayLight = defaultAppearance.light;
  for (const plugin of Object.values(value.themePlugins ?? {})) {
    if (plugin.previous?.light === paper) plugin.previous.light = defaultAppearance.light;
  }
  delete value.overrides?.[paper];
  for (const themes of [value.installed, value.overrides]) {
    for (const theme of Object.values(themes ?? {})) {
      if (theme.base === paper) theme.base = defaultAppearance.light;
    }
  }
}

export async function loadAppearance() {
  const value = await loadPersistedAppSetting(key);
  if (value === undefined) return defaultAppearance;
  try {
    migratePaperTheme(value as Partial<Appearance>);
    return validateAppearance(value);
  } catch (error) {
    console.warn("Using default appearance", error);
    return defaultAppearance;
  }
}
export async function saveAppearance(value: unknown, preference?: unknown) {
  const appearance = validateAppearance(value);
  if (preference === undefined) await replacePersistedAppSetting(key, appearance);
  else await saveAppThemePreference(preference, appearance);
  return appearance;
}
