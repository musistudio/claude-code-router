import { palette } from "../../../theme/builtin";
import type { Theme, ThemePluginManifest } from "../../../theme/contracts";
import manifest from "./studio.miwu-plugin.json";

export const studioPlugin = {
  manifest: manifest as ThemePluginManifest,
  iconSidebar: true,
  surfaces: studioSurfaces
};

// Recompute the Studio surfaces from the user's palette before applying
// explicit component styles. Exported themes only store their own changes.
function studioSurfaces(definition: Theme, override: Theme): Theme {
  const colors = { ...definition.colors, ...override.colors };
  const page = colors.background;
  const face = colors.card;
  const ink = colors.foreground;
  const muted = colors["muted-foreground"];
  const primary = colors.primary ?? ink;
  const contrast = colors["primary-foreground"] ?? face;
  const selected = { background: primary, foreground: contrast, shadow: "dark", radius: 18 };
  const trayFace = colors["tray-shell-bg"] ?? face;
  const wash = colors.border;
  const accent = colors["chart-danger"];
  const theme = palette(definition.name, definition.base, page, face, ink, muted, primary, contrast);
  const raised = { background: face, radius: 26, shadow: "raised", borderWidth: 0 };
  const inset = { background: face, shadow: "inset", radius: 18, borderWidth: 0 };
  return {
    ...theme,
    colors: {
      ...theme.colors,
      sidebar: face,
      "tray-shell-bg": trayFace,
      "tray-card-bg": face,
      "tray-card-subtle-bg": face,
      "tray-segmented-bg": face,
      "tray-segmented-pill-bg": primary,
      "tray-tooltip-bg": face,
      "tray-rose": accent,
      "tray-slate": muted,
      "tray-violet": accent,
      "chart-danger": accent,
      "chart-violet": accent,
      "chart-success": muted,
      destructive: accent,
      ring: accent,
      "sidebar-active": primary,
      border: wash,
      "border-subtle": wash,
      muted: wash,
      accent: wash,
      secondary: wash
    },
    styles: {
      workspace: { background: page, shadow: "none", radius: 0 },
      sidebar: { ...raised, background: colors.sidebar ?? face },
      "sidebar.item.selected": { ...selected, background: colors["sidebar-active"] ?? primary },
      "settings.item.selected": selected,
      card: raised,
      dialog: { ...raised, shadow: "floating" },
      popover: { ...raised, background: colors.popover ?? face, radius: 15, shadow: "floating" },
      "button.primary": { ...selected, radius: 28 },
      "button.subtle": { radius: 18 },
      "button.outline": { ...raised, radius: 24, shadow: "soft" },
      "button.secondary": { ...raised, radius: 24, shadow: "soft" },
      "button.icon": { radius: 24 },
      "button.ghost.hover": { shadow: "soft", background: face },
      "button.secondary.active": { shadow: "inset" },
      "button.outline.active": { shadow: "inset" },
      badge: { radius: 20 },
      input: inset,
      textarea: inset,
      select: inset,
      tabs: inset,
      "tab.selected": selected,
      "chart.value": { fontWeight: 750 },
      "home.usage.switch.item.selected": selected,
      "account.card": { ...inset, brand: "theme" },
      "account.meter": { fill: primary, track: wash, height: 7, radius: 10, shadow: "inset" },
      "account.ring": { series: accent },
      "tray.window": { background: trayFace },
      "tray.card": { ...(colors["tray-card-bg"] ? { background: colors["tray-card-bg"] } : {}) },
      "tray.status-bar": { background: trayFace },
      "tray.segment.selected": { ...selected, background: colors["tray-segmented-pill-bg"] ?? primary, radius: 20 },
      "tray.live-rate.chart": { series: accent },
      "tray.rings.chart": { series: accent }
    }
  };
}
