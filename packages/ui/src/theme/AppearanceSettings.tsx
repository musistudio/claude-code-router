import { useContext, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { availableThemes } from "@miwu/core/theme/plugins";
import { MAX_THEME_BYTES, type Appearance, type Scheme, type Theme } from "@miwu/core/theme/contracts";
import { combineThemes, themeSource } from "@miwu/core/theme/resolver";
import { Button } from "@/components/ui/button";
import { Select, type SelectOption } from "@/components/ui/select";
import { useResolvedAppLanguage } from "@/pages/home/shared/i18n";
import { download, exportTheme, importTheme } from "./package";
import { ThemeContext } from "./session";

function withoutTheme(value: Appearance, id: string): Appearance {
  const installed = { ...value.installed };
  const overrides = { ...value.overrides };
  delete installed[id];
  delete overrides[id];
  return {
    ...value,
    installed,
    overrides,
    light: value.light === id ? "miwu.light" : value.light,
    dark: value.dark === id ? "miwu.dark" : value.dark,
    trayLight: value.trayLight === id ? undefined : value.trayLight,
    trayDark: value.trayDark === id ? undefined : value.trayDark
  };
}

export function AppearanceSettings() {
  const session = useContext(ThemeContext);
  const zh = useResolvedAppLanguage() === "zh";
  const t = (en: string, cn: string) => (zh ? cn : en);
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<Record<string, Theme>>();
  if (!session?.ready) return <div aria-busy="true">…</div>;
  const { value, preference, commit, system } = session;
  const active = value[preference === "system" ? system : preference];
  const source = themeSource(value, active);
  const portable = value.overrides[active] ? combineThemes(source, value.overrides[active]) : source;
  const library = availableThemes(value);
  const options = (scheme: Scheme) =>
    Object.entries(library)
      .filter(([, theme]) => theme.base.endsWith("." + scheme))
      .map(([id, theme]) => ({ value: id, label: theme.name }));
  const modes = [
    { value: "light", label: t("Light", "浅色") },
    { value: "dark", label: t("Dark", "深色") }
  ];
  const follow = { value: "", label: t("Use main window theme", "使用主窗口主题") };

  async function run(action: () => Promise<unknown>) {
    setPending(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  function install(theme: Theme, id = "user-" + crypto.randomUUID()) {
    if (!library[theme.base]) {
      throw Error(
        t("Install and enable the theme plugin in Extensions first", "请先在扩展中安装并启用主题插件") +
          " · " +
          theme.base.split(".")[0]
      );
    }
    const previous = value.installed[id];
    const next = previous && previous.base !== theme.base ? withoutTheme(value, id) : value;
    const mode = theme.base.endsWith(".dark") ? "dark" : "light";
    return commit({ value: { ...next, [mode]: id, installed: { ...next.installed, [id]: theme } }, mode });
  }
  const save = (change: Partial<Appearance>) => run(() => commit({ value: { ...value, ...change }, mode: preference }));
  const field = (label: string, selected: string, choices: SelectOption[], change: (id: string) => void) => (
    <div className="grid min-w-0 gap-2 text-[13px]">
      <span>{label}</span>
      <Select aria-label={label} disabled={pending} options={choices} value={selected} onValueChange={change} />
    </div>
  );

  return (
    <section data-theme-settings="" className="grid min-w-0 grid-cols-1 gap-5">
      <h3 className="text-base font-semibold">{t("Appearance", "外观")}</h3>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        {field(
          t("Color mode", "颜色模式"),
          preference,
          [{ value: "system", label: t("Follow system", "跟随系统") }, ...modes],
          (mode) => run(() => commit({ value, mode: mode as typeof preference }))
        )}
        {field(
          t("Icon style", "图标样式"),
          value.iconStyle ?? "default",
          [
            { value: "default", label: t("Default", "默认") },
            { value: "thin", label: t("Thin", "细线") },
            { value: "bold", label: t("Bold", "粗线") },
            { value: "square", label: t("Square", "方角") }
          ],
          (iconStyle) => save({ iconStyle: iconStyle as Appearance["iconStyle"] })
        )}
        {field(t("Light theme", "浅色主题"), value.light, options("light"), (light) => save({ light }))}
        {field(t("Dark theme", "深色主题"), value.dark, options("dark"), (dark) => save({ dark }))}
      </div>
      <details className="border-t pt-4">
        <summary className="cursor-pointer text-[13px] font-semibold">{t("Tray appearance", "托盘外观")}</summary>
        <div className="mt-4 grid min-w-0 gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            {field(
              t("Tray mode", "托盘颜色模式"),
              value.trayMode ?? "follow",
              [{ value: "follow", label: t("Follow main window", "跟随主窗口") }, ...modes],
              (trayMode) => save({ trayMode: trayMode as Appearance["trayMode"] })
            )}
          </div>
          {field(t("Light tray theme", "托盘浅色主题"), value.trayLight ?? "", [follow, ...options("light")], (id) =>
            save({ trayLight: id || undefined })
          )}
          {field(t("Dark tray theme", "托盘深色主题"), value.trayDark ?? "", [follow, ...options("dark")], (id) =>
            save({ trayDark: id || undefined })
          )}
        </div>
      </details>
      <div className="grid min-w-0 gap-3 border-t pt-4">
        <h4 className="text-[13px] font-semibold">{t("Themes", "主题")}</h4>
        <p className="text-xs text-muted-foreground">
          {t(
            "Add theme plugins in Extensions → Install → Theme plugins, then enable them in Extensions.",
            "在「扩展 → 安装 → 主题插件」中添加插件，再到扩展列表中启用。"
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInput}
            hidden
            type="file"
            accept=".json,.miwu-theme"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file)
                void run(async () => {
                  if (file.size > MAX_THEME_BYTES) throw Error(t("Theme exceeds 2 MiB", "主题不能超过 2 MiB"));
                  if (file.name.endsWith(".miwu-plugin.json")) {
                    throw Error(
                      t(
                        "Use Extensions → Install → Theme plugins to install this file.",
                        "请在「扩展 → 安装 → 主题插件」中安装此文件。"
                      )
                    );
                  }
                  await install(importTheme(new Uint8Array(await file.arrayBuffer())));
                });
            }}
          />
          <Button type="button" size="sm" disabled={pending} onClick={() => fileInput.current?.click()}>
            <Upload size={14} />
            {t("Import theme", "导入主题")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => download(portable.name + ".miwu-theme", exportTheme(portable))}
          >
            <Download size={14} />
            {t("Export theme", "导出主题")}
          </Button>
          {window.miwu?.getThemeMarketplace && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => run(async () => setCatalog(await window.miwu?.getThemeMarketplace?.()))}
            >
              {t("Marketplace", "主题市场")}
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="break-words text-destructive">
            {error}
          </p>
        )}
        {Object.entries(value.installed).map(([id, theme]) => (
          <div className="flex min-w-0 items-center gap-2 text-[13px]" key={id}>
            <span className="flex-1 truncate">
              {theme.name}
              {!library[id] && (
                <span className="ml-2 text-xs text-muted-foreground">
                  {t("Requires plugin", "需要启用插件")} · {theme.base.split(".")[0]}
                </span>
              )}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => {
                if (window.confirm(t("Remove theme", "移除主题") + " “" + theme.name + "”?"))
                  void run(() => commit({ value: withoutTheme(value, id), mode: preference }));
              }}
            >
              {t("Remove", "移除")}
            </Button>
          </div>
        ))}
        {catalog &&
          (Object.keys(catalog).length ? (
            Object.entries(catalog).map(([id, theme]) => (
              <div className="flex min-w-0 items-center gap-2 text-[13px]" key={id}>
                <span className="flex-1 truncate">
                  {theme.name} {theme.version}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => run(() => install(theme, id))}
                >
                  {value.installed[id] ? t("Update", "更新") : t("Install", "安装")}
                </Button>
              </div>
            ))
          ) : (
            <p className="text-muted-foreground">{t("No community themes available.", "暂无可用的社区主题。")}</p>
          ))}
      </div>
    </section>
  );
}
