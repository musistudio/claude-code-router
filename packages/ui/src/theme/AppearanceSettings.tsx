import { useContext, useState } from "react";
import type { Appearance } from "@miwu/core/theme/contracts";
import { Select } from "@/components/ui/select";
import { Field } from "@/pages/home/shared/controls";
import { AppI18nContext, useResolvedAppLanguage } from "@/pages/home/shared/i18n";
import { themeChoices } from "./choices";
import { ThemeContext, type Preview } from "./session";

function useThemeSettings() {
  const session = useContext(ThemeContext);
  const { settings: copy } = useContext(AppI18nContext);
  const [pending, setPending] = useState(false);
  if (!session?.ready) return;
  const { value, preference, commit } = session;
  const modes = themeChoices(value, copy);
  async function save(change: Partial<Appearance>, mode: Preview["mode"] = preference) {
    setPending(true);
    try {
      await commit({ value: { ...value, ...change }, mode });
    } finally {
      setPending(false);
    }
  }
  return { copy, value, preference, modes, pending, save };
}

export function ThemeSelector() {
  const settings = useThemeSettings();
  if (!settings) return <div aria-busy="true">…</div>;
  const { copy, value, preference, modes, pending, save } = settings;
  const options = modes.flatMap(mode => mode.options);
  return (
    <Field label={copy.theme}>
      <Select
        aria-label={copy.theme}
        disabled={pending}
        value={preference === "system" ? "system" : value[preference]}
        options={[{ value: "system", label: copy.themeSystem }, ...options]}
        onValueChange={id => {
          if (id === "system") return void save({}, "system");
          const mode = options.find(option => option.value === id)?.scheme;
          if (mode) void save({ [mode]: id }, mode);
        }}
      />
    </Field>
  );
}

export function TrayThemeSettings() {
  const settings = useThemeSettings();
  const zh = useResolvedAppLanguage() === "zh";
  if (!settings) return <div aria-busy="true">…</div>;
  const { value, modes, pending, save } = settings;
  const label = zh ? "托盘颜色模式" : "Tray mode";
  const follow = { value: "", label: zh ? "使用主窗口主题" : "Use main window theme" };
  return (
    <section data-tray-theme-settings="" className="grid min-w-0 gap-3 rounded-md border bg-background p-4 sm:grid-cols-2">
      <Field className="sm:col-span-2" label={label}>
        <Select
          aria-label={label}
          disabled={pending}
          value={value.trayMode ?? "follow"}
          options={[{ value: "follow", label: zh ? "跟随主窗口" : "Follow main window" }, ...modes]}
          onValueChange={mode => void save({ trayMode: mode as Appearance["trayMode"] })}
        />
      </Field>
      {modes.map(({ value: scheme, label, options }) => {
        const key = scheme === "light" ? "trayLight" : "trayDark";
        const title = zh ? "托盘" + label + "主题" : label + " tray theme";
        return (
          <Field key={key} label={title}>
            <Select
              aria-label={title}
              disabled={pending}
              value={value[key] ?? ""}
              options={[follow, ...options.map(option => ({ value: option.value, label: option.name }))]}
              onValueChange={id => void save({ [key]: id || undefined })}
            />
          </Field>
        );
      })}
    </section>
  );
}
