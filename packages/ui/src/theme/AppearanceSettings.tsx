import { useContext, useState } from "react";
import { availableThemes } from "@miwu/core/theme/plugins";
import type { Appearance, Scheme } from "@miwu/core/theme/contracts";
import { Select } from "@/components/ui/select";
import { Field } from "@/pages/home/shared/controls";
import { useResolvedAppLanguage } from "@/pages/home/shared/i18n";
import { ThemeContext, type Preview } from "./session";

function useThemeSettings() {
  const session = useContext(ThemeContext);
  const zh = useResolvedAppLanguage() === "zh";
  const [pending, setPending] = useState(false);
  if (!session?.ready) return;
  const { value, preference, system, commit } = session;
  const library = availableThemes(value);
  const modes: { value: Scheme; label: string }[] = [
    { value: "light", label: zh ? "浅色" : "Light" },
    { value: "dark", label: zh ? "深色" : "Dark" }
  ];
  const options = (scheme: Scheme) =>
    Object.entries(library)
      .filter(([, theme]) => theme.base.endsWith("." + scheme))
      .map(([id, theme]) => ({ value: id, label: theme.name }));
  async function save(change: Partial<Appearance>, mode: Preview["mode"] = preference) {
    setPending(true);
    try {
      await commit({ value: { ...value, ...change }, mode });
    } finally {
      setPending(false);
    }
  }
  return { zh, value, preference, system, library, modes, options, pending, save };
}

export function ThemeSelector() {
  const settings = useThemeSettings();
  if (!settings) return <div aria-busy="true">…</div>;
  const { zh, value, preference, system, library, modes, options, pending, save } = settings;
  const label = zh ? "主题" : "Theme";
  return (
    <Field label={label}>
      <Select
        aria-label={label}
        disabled={pending}
        value={preference === "system" ? "system" : value[preference]}
        options={[
          { value: "system", label: (zh ? "跟随系统" : "Follow system") + " · " + library[value[system]].name },
          ...modes.flatMap(({ value: scheme, label }) =>
            options(scheme).map(option => ({ ...option, label: option.label + " · " + label }))
          )
        ]}
        onValueChange={id => {
          if (id === "system") return void save({}, "system");
          const mode = library[id].base.endsWith(".dark") ? "dark" : "light";
          void save({ [mode]: id }, mode);
        }}
      />
    </Field>
  );
}

export function TrayThemeSettings() {
  const settings = useThemeSettings();
  if (!settings) return <div aria-busy="true">…</div>;
  const { zh, value, modes, options, pending, save } = settings;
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
      {modes.map(({ value: scheme, label }) => {
        const key = scheme === "light" ? "trayLight" : "trayDark";
        const title = zh ? "托盘" + label + "主题" : label + " tray theme";
        return (
          <Field key={key} label={title}>
            <Select
              aria-label={title}
              disabled={pending}
              value={value[key] ?? ""}
              options={[follow, ...options(scheme)]}
              onValueChange={id => void save({ [key]: id || undefined })}
            />
          </Field>
        );
      })}
    </section>
  );
}
