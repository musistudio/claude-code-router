import { useContext, useRef, useState } from "react";
import { FileUp, Moon, Sun, Trash2 } from "lucide-react";
import { MAX_THEME_BYTES, type ThemePluginManifest } from "@miwu/core/theme/contracts";
import {
  installThemePlugin,
  setThemePluginEnabled,
  themePluginCatalog,
  uninstallThemePlugin
} from "@miwu/core/theme/plugins";
import { validateThemePlugin } from "@miwu/core/theme/resolver";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useResolvedAppLanguage } from "@/pages/home/shared/i18n";
import { ThemeContext } from "./session";

function PluginIdentity({ manifest }: { manifest: ThemePluginManifest }) {
  const zh = useResolvedAppLanguage() === "zh";
  const { light, dark } = manifest.themes;
  return (
    <>
      <div aria-hidden="true" className="flex size-10 shrink-0 -rotate-6 overflow-hidden rounded-xl border shadow-sm">
        <span
          className="grid flex-1 place-items-center"
          style={{ backgroundColor: light.colors?.card, color: light.colors?.foreground }}
        >
          <Sun size={14} />
        </span>
        <span
          className="grid flex-1 place-items-center"
          style={{ backgroundColor: dark.colors?.card, color: dark.colors?.foreground }}
        >
          <Moon size={14} />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold">
          {manifest.name}
          <span className="ml-2 text-xs font-normal text-muted-foreground">v{manifest.version}</span>
        </div>
        <div className="mt-1 truncate text-xs text-muted-foreground">
          {zh ? "主题" : "Theme"} · {light.name} / {dark.name}
        </div>
      </div>
    </>
  );
}

export function ThemePluginInstaller({ onInstalled }: { onInstalled: () => void }) {
  const session = useContext(ThemeContext);
  const zh = useResolvedAppLanguage() === "zh";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  if (!session?.ready) return <div aria-busy="true">…</div>;
  const { value, preference, commit } = session;

  async function install(source: File | ThemePluginManifest) {
    setBusy(true);
    setError("");
    try {
      if (source instanceof File && source.size > MAX_THEME_BYTES)
        throw Error(zh ? "插件不能超过 2 MiB" : "Plugin exceeds 2 MiB");
      const manifest = validateThemePlugin(source instanceof File ? JSON.parse(await source.text()) : source);
      if (value.themePlugins?.[manifest.id]) throw Error(zh ? "该主题插件已安装" : "Theme plugin already installed");
      if (await commit({ value: installThemePlugin(value, manifest), mode: preference })) onInstalled();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-4 pb-3">
      <p className="text-xs leading-5 text-muted-foreground">
        {zh
          ? "安装后，在扩展列表中启用插件。浅色和深色主题会一起生效，托盘默认跟随主窗口。"
          : "After installation, turn on the plugin in Extensions to apply both themes. The tray follows the main window by default."}
      </p>
      {Object.values(themePluginCatalog).map(({ manifest }) => {
        const installed = !!value.themePlugins?.[manifest.id];
        return (
          <div key={manifest.id} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-3">
            <PluginIdentity manifest={manifest} />
            <Button
              type="button"
              size="sm"
              aria-label={(zh ? "安装 " : "Install ") + manifest.name}
              disabled={busy || installed}
              onClick={() => void install(manifest)}
            >
              {installed ? (zh ? "已安装" : "Installed") : zh ? "安装" : "Install"}
            </Button>
          </div>
        );
      })}
      <input
        hidden
        type="file"
        accept=".miwu-plugin.json,.json"
        ref={input}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void install(file);
        }}
      />
      <Button
        variant="outline"
        size="sm"
        type="button"
        className="justify-self-start"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <FileUp size={14} />
        {zh ? "从文件安装主题插件" : "Install theme plugin from file"}
      </Button>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function useInstalledThemePlugins(query: string) {
  const session = useContext(ThemeContext);
  return Object.values(session?.value.themePlugins ?? {}).filter(({ manifest }) =>
    [manifest.name, manifest.id, manifest.themes.light.name, manifest.themes.dark.name, "theme 主题"]
      .join(" ")
      .toLowerCase()
      .includes(query)
  );
}

export function ThemePluginRow({ id }: { id: string }) {
  const session = useContext(ThemeContext);
  const zh = useResolvedAppLanguage() === "zh";
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const entry = session?.value.themePlugins?.[id];
  if (!entry || !session) return null;
  const { value, preference, commit } = session;
  const { manifest, enabled } = entry;

  async function change(next: boolean | "remove") {
    setBusy(true);
    try {
      await commit({
        value: next === "remove" ? uninstallThemePlugin(value, id) : setThemePluginEnabled(value, id, next),
        mode: preference
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3 border-b px-2 py-3" data-theme-plugin={id}>
      <PluginIdentity manifest={manifest} />
      {removing ? (
        <div className="flex items-center gap-2">
          <Button variant="ghost" type="button" size="sm" disabled={busy} onClick={() => setRemoving(false)}>
            {zh ? "取消" : "Cancel"}
          </Button>
          <Button variant="destructive" type="button" size="sm" disabled={busy} onClick={() => void change("remove")}>
            {zh ? "确认卸载" : "Confirm uninstall"}
          </Button>
        </div>
      ) : (
        <>
          <span className="text-xs text-muted-foreground">
            {enabled ? (zh ? "已启用" : "Enabled") : zh ? "未启用" : "Disabled"}
          </span>
          <Switch
            aria-label={(zh ? "启用 " : "Enable ") + manifest.name}
            checked={enabled}
            disabled={busy}
            onCheckedChange={(checked) => void change(checked)}
          />
          <Button
            variant="ghost"
            type="button"
            size="iconSm"
            disabled={busy}
            aria-label={(zh ? "卸载 " : "Uninstall ") + manifest.name}
            onClick={() => setRemoving(true)}
          >
            <Trash2 size={14} />
          </Button>
        </>
      )}
    </div>
  );
}
