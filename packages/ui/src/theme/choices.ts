import { defaultAppearance, type Appearance } from "@miwu/core/theme/contracts";
import { availableThemes } from "@miwu/core/theme/plugins";
import type { AppCopy } from "@/pages/home/shared/i18n";

export function themeChoices(appearance: Appearance, settings: AppCopy["settings"]) {
  const library = Object.entries(availableThemes(appearance));
  return (["light", "dark"] as const).map(scheme => {
    const label = scheme === "light" ? settings.themeLight : settings.themeDark;
    const options = library
      .filter(([, theme]) => theme.base.endsWith("." + scheme))
      .map(([id, theme]) => {
        const isDefault = id === defaultAppearance[scheme];
        const name = isDefault ? `miwu ${label}` : theme.name;
        return { value: id, scheme, name, label: isDefault ? name : `${name} · ${label}` };
      });
    return { value: scheme, label, options };
  });
}
