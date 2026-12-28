import type { Theme } from "./contracts";

export function palette(
  name: string,
  base: string,
  page: string,
  card: string,
  ink: string,
  muted: string,
  primary: string,
  contrast: string
): Theme {
  return {
    name,
    base,
    colors: {
      background: page,
      foreground: ink,
      card,
      "card-foreground": ink,
      popover: card,
      "popover-foreground": ink,
      primary,
      "primary-foreground": contrast,
      "secondary-foreground": ink,
      "muted-foreground": muted,
      "accent-foreground": ink,
      "surface-subtle": page,
      sidebar: page,
      "sidebar-foreground": ink,
      "sidebar-active": primary + "25",
      ring: primary,
      "chart-primary": primary,
      "tray-shell-bg": page + "E8",
      "tray-card-bg": card,
      "tray-card-subtle-bg": card,
      "tray-text": ink,
      "tray-text-muted": muted,
      "tray-text-secondary": muted,
      "tray-blue": primary
    }
  };
}

export const builtins: Record<string, Theme> = {
  "miwu.light": { name: "miwu Light", base: "miwu.light" },
  "miwu.dark": { name: "miwu Dark", base: "miwu.dark" },
  "midnight.dark": palette(
    "Midnight Ocean",
    "miwu.dark",
    "#10141C",
    "#191F2B",
    "#E6EDF3",
    "#A6B6CD",
    "#7AA2F7",
    "#10141C"
  ),
  "nord.dark": palette("Nord", "miwu.dark", "#2E3440", "#3B4252", "#ECEFF4", "#CCD6E5", "#88C0D0", "#242933"),
  "paper.light": palette("Paper", "miwu.light", "#F6F0E2", "#FFFBF1", "#392F26", "#75634C", "#94562D", "#FFF8ED"),
  "contrast.dark": {
    ...palette("High Contrast", "miwu.dark", "#000000", "#000000", "#FFFFFF", "#FFFFFF", "#FFFF00", "#000000"),
    colors: {
      ...palette("", "", "#000000", "#000000", "#FFFFFF", "#FFFFFF", "#FFFF00", "#000000").colors,
      border: "#FFFFFF",
      input: "#FFFFFF",
      ring: "#00FFFF",
      "border-strong": "#FFFFFF"
    }
  }
};
