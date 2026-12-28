import { loadPersistedAppSetting, replacePersistedAppSetting } from "../config/config-repository";
import { saveAppThemePreference } from "../config/config";
import { appearanceSettingKey as key, defaultAppearance } from "./contracts";
import { validateAppearance } from "./resolver";

export async function loadAppearance() {
  const value = await loadPersistedAppSetting(key);
  if (value === undefined) return defaultAppearance;
  try {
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
