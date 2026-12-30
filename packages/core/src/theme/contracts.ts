export const appearanceSettingKey = "appearance.v1";
export type Scheme = "light" | "dark";
export type ThemeStyle = Record<string, string | number>;
export interface Theme {
  name: string;
  base: string;
  version?: string;
  $schema?: string;
  colors?: Record<string, string>;
  typography?: { fontFamily?: string; monoFamily?: string; fontSize?: number };
  styles?: Record<string, ThemeStyle>;
  icons?: Record<string, string>;
  font?: string;
}
export interface ThemePluginManifest {
  kind: "miwu.theme.v1";
  id: string;
  name: string;
  version: string;
  author?: string;
  repository?: string;
  homepage?: string;
  themes: Record<Scheme, Theme>;
}
export interface InstalledThemePlugin {
  manifest: ThemePluginManifest;
  previousManifest?: ThemePluginManifest;
  enabled: boolean;
  previous?: Record<Scheme, string>;
}
export type Appearance = {
  light: string;
  dark: string;
  trayLight?: string;
  trayDark?: string;
  trayMode?: "follow" | Scheme;
  iconStyle?: "default" | "thin" | "bold" | "square";
  themePlugins?: Record<string, InstalledThemePlugin>;
  installed: Record<string, Theme>;
  overrides: Record<string, Theme>;
};
export const defaultAppearance: Appearance = {
  light: "miwu.light",
  dark: "miwu.dark",
  installed: {},
  overrides: {},
  themePlugins: {}
};
export const MAX_THEME_BYTES = 2 * 1024 * 1024;
