import { app } from "electron";

let uiLanguagePreference: "system" | "en" | "zh" = "system";
const listeners = new Set<() => void>();

export function setDesktopLanguagePreference(language: string): void {
  const next = language === "en" || language === "zh" ? language : "system";
  if (next === uiLanguagePreference) {
    return;
  }
  uiLanguagePreference = next;
  for (const listener of listeners) {
    listener();
  }
}

export function onDesktopLanguageChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isZhLocale(): boolean {
  if (uiLanguagePreference === "zh") {
    return true;
  }
  if (uiLanguagePreference === "en") {
    return false;
  }
  return Boolean(app.getLocale?.()?.toLowerCase().startsWith("zh"));
}

export function desktopLanguage(): "en" | "zh" {
  return isZhLocale() ? "zh" : "en";
}

export function tr(en: string, zh: string): string {
  return isZhLocale() ? zh : en;
}
