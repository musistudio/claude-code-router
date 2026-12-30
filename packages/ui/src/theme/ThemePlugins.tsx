import { compareVersions } from "@miwu/core/plugins/versions";
import { useContext, useRef, useState } from "react";
import { FileUp, Moon, RotateCcw, Sun, Trash2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { MAX_THEME_BYTES, type ThemePluginManifest } from "@miwu/core/theme/contracts";
import {
  installThemePlugin,
  rollbackThemePlugin,
  setThemePluginEnabled,
  themePluginCatalog,
  uninstallThemePlugin
} from "@miwu/core/theme/plugins";
import { validateThemePlugin } from "@miwu/core/theme/resolver";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { fadeMotion } from "@/motion/presets";
import { ExtensionCard, ExtensionChip } from "@/pages/home/components/extension-card";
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
      const current = value.themePlugins?.[manifest.id]?.manifest;
      if (current?.version === manifest.version) throw Error(zh ? "已安装此版本" : "This version is already installed");
      if (current && !window.confirm((zh ? "切换主题插件版本？" : "Change theme plugin version?") +
        "\n" + current.name + " " + current.version + " → " + manifest.version)) return;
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
        const installed = value.themePlugins?.[manifest.id];
        const update = installed && compareVersions(manifest.version, installed.manifest.version) === 1;
        const label = update ? (zh ? "更新" : "Update") : installed ? (zh ? "已安装" : "Installed") : zh ? "安装" : "Install";
        return (
          <div key={manifest.id} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-3">
            <PluginIdentity manifest={manifest} />
            <Button
              type="button"
              size="sm"
              aria-label={label + " " + manifest.name}
              disabled={busy || (!!installed && !update)}
              onClick={() => void install(manifest)}
            >
              {label}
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
    [manifest.name, manifest.id, manifest.author, manifest.themes.light.name, manifest.themes.dark.name, "theme 主题"]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(query)
  );
}

export function ThemePluginRow({ id }: { id: string }) {
  const session = useContext(ThemeContext);
  const zh = useResolvedAppLanguage() === "zh";
  const reduced = useReducedMotion();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const entry = session?.value.themePlugins?.[id];
  if (!entry || !session) return null;
  const { value, preference, commit } = session;
  const { manifest, enabled } = entry;
  const { light, dark } = manifest.themes;

  const bundled = themePluginCatalog[id].manifest;
  const update = compareVersions(bundled.version, manifest.version) === 1;

  async function change(next: boolean | "remove" | "update" | "rollback") {
    setBusy(true);
    try {
      const appearance = next === "remove" ? uninstallThemePlugin(value, id)
        : next === "update" ? installThemePlugin(value, bundled)
        : next === "rollback" ? rollbackThemePlugin(value, id) : setThemePluginEnabled(value, id, next);
      await commit({ value: appearance, mode: preference });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ExtensionCard
      actions={
        <AnimatePresence initial={false} mode="wait">
          {removing ? (
            <motion.div
              {...fadeMotion(reduced)}
              className="flex items-center gap-1.5"
              key="confirm-remove"
            >
              <Button disabled={busy} onClick={() => setRemoving(false)} size="sm" type="button" variant="ghost">
                {zh ? "取消" : "Cancel"}
              </Button>
              <Button disabled={busy} onClick={() => void change("remove")} size="sm" type="button" variant="destructive">
                {zh ? "确认卸载" : "Confirm uninstall"}
              </Button>
            </motion.div>
          ) : (
            <motion.div {...fadeMotion(reduced)} key="idle-remove">
              <Button
                aria-label={(zh ? "卸载 " : "Uninstall ") + manifest.name}
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                disabled={busy}
                onClick={() => setRemoving(true)}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {zh ? "卸载" : "Uninstall"}
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      }
      badge={<Badge variant="secondary">{zh ? "主题" : "Theme"}</Badge>}
      chips={
        <>
          <ExtensionChip>
            <span
              aria-hidden="true"
              className="inline-block size-2.5 shrink-0 rounded-full border border-black/15"
              style={{ backgroundColor: light.colors?.card ?? "#ffffff" }}
            />
            <span className="truncate">{light.name}</span>
          </ExtensionChip>
          <ExtensionChip>
            <span
              aria-hidden="true"
              className="inline-block size-2.5 shrink-0 rounded-full border border-white/20"
              style={{ backgroundColor: dark.colors?.card ?? "#141414" }}
            />
            <span className="truncate">{dark.name}</span>
          </ExtensionChip>
        </>
      }
      meta={(update || entry.previousManifest) && <div className="flex flex-wrap gap-2">
        {update && <Button type="button" size="sm" disabled={busy} onClick={() => void change("update")}>
          {zh ? "更新至 " : "Update to "}{bundled.version}
        </Button>}
        {entry.previousManifest && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void change("rollback")}>
          <RotateCcw className="size-3" />{zh ? "恢复至 " : "Restore "}{entry.previousManifest.version}
        </Button>}
      </div>}
      data-theme-plugin={id}
      description={zh ? "同时提供浅色与深色外观，启用后可在外观设置中选择。" : "Provides light and dark themes selectable in appearance settings."}
      enabled={enabled}
      footerEnd={!removing ? (
        <Switch
          aria-label={(zh ? "启用 " : "Enable ") + manifest.name}
          checked={enabled}
          disabled={busy}
          onCheckedChange={(checked) => void change(checked)}
        />
      ) : null}
      icon={
        <div
          aria-hidden="true"
          className={cn(
            "flex size-10 shrink-0 -rotate-3 overflow-hidden rounded-xl border shadow-sm transition-opacity duration-(--ui-duration-press) motion-reduce:rotate-0",
            !enabled && "opacity-70"
          )}
        >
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
      }
      author={manifest.author ?? bundled.author}
      homepage={manifest.homepage ?? bundled.homepage}
      repository={manifest.repository ?? bundled.repository}
      title={manifest.name}
      version={manifest.version}
    />
  );
}
