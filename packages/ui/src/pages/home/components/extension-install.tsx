import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { useState } from "react";
import { FolderOpen, LoaderCircle, X } from "lucide-react";
import { ThemePluginInstaller } from "@/theme/ThemePlugins";
import type { GatewayPluginConfig, PluginCatalog, PluginDirectorySelection, PluginMarketplaceEntry } from "@miwu/core/contracts/app";
import { applyPluginPlan, pluginModules, resolvePluginInstallPlan, type PluginInstallCandidate } from "@miwu/core/plugins/install";
import { availableUpdates, compareVersions, isPreview, recommendedRelease, releasesFor, sameReleaseKind } from "@miwu/core/plugins/versions";
import {
  Button, cn, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  type ExtensionInstallTarget, formatPluginDependencies, pluginSurfaceSummary, useAppText, useResolvedAppLanguage
} from "../shared/index";

function developerOnly(item: PluginInstallCandidate) {
  return item.runtime !== "application-v1" && !!(item.modulePath || item.dependencies.length);
}

export function InstallExtensionDialog({
  catalog, checking, failed, installed, target, onClose, onSubmit
}: {
  catalog?: PluginCatalog;
  checking: boolean;
  failed: boolean;
  installed: GatewayPluginConfig[];
  target: ExtensionInstallTarget;
  onClose: () => void;
  onSubmit: (plugins: GatewayPluginConfig[]) => void;
}) {
  const t = useAppText();
  const zh = useResolvedAppLanguage() === "zh";
  const [themes, setThemes] = useState(false);
  const [trust, setTrust] = useState("");
  const [developer, setDeveloper] = useState(false);
  const [selection, setSelection] = useState<PluginMarketplaceEntry | PluginDirectorySelection>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const entries = catalog?.entries ?? [];
  const browse = target === "install";
  const batch = target === "updates";
  const visible = browse && !developer ? entries.filter(item => !developerOnly(item)) : entries;
  const groups = new Map<string, PluginMarketplaceEntry[]>();
  for (const entry of visible) {
    const group = groups.get(entry.id) ?? [];
    group.push(entry);
    groups.set(entry.id, group);
  }
  const local = !!selection && "directory" in selection;
  const id = typeof target === "object" ? target.id : selection?.id;
  const current = installed.find(item => item.id === id);
  const releases = !local && id ? releasesFor(visible, id) : [];
  const selected = selection ?? recommendedRelease(releases, current) ?? releases[0];
  const roots = batch ? availableUpdates(installed, entries) : selected ? [selected] : [];
  const ids = new Set(roots.map(item => item.id));
  const plan = resolvePluginInstallPlan(roots, entries, installed.filter(item => !ids.has(item.id)));
  const executable = plan.items.some(item => item.modulePath);
  const requiresDeveloper = local || roots.some(developerOnly);
  const fingerprint = JSON.stringify([plan.items, installed.filter(item => ids.has(item.id)).map(item => [item.integrity, item.permissions])]);
  const downgrade = compareVersions(selected?.version, current?.version) === -1;
  let problem = "";
  if (selected && (!selected.id.trim() || (!selected.modulePath.trim() && !selected.apps?.length && !selected.pages?.length))) {
    problem = zh ? "插件需要声明入口文件、应用或页面。" : "Expected a plugin entry point, app or page.";
  } else if (selected && "compatible" in selected && selected.compatible === false) {
    problem = (zh ? "此版本需要 miwu " : "Requires miwu ") + selected.engines?.miwu;
  } else if (current && selected) {
    if (!sameReleaseKind(current, selected)) {
      problem = t("Already installed. Remove the current extension before changing runtime or source.");
    } else if (current.marketplaceApp ? current.version === selected.version : "integrity" in selected && current.integrity === selected.integrity) {
      problem = zh ? "已安装此版本" : "Already installed";
    } else if (compareVersions(selected.version, current.version) === 0) {
      problem = zh ? "同版本的摘要不同，请联系发布者。" : "Different digest for the same version. Contact the publisher.";
    }
  }
  if (!problem && plan.items.some(item => item.pages?.length && !item.permissions?.includes("pages"))) {
    problem = zh ? "插件必须声明 pages 权限才能注册侧栏页面。" : "Sidebar pages require the pages permission.";
  }
  if (!problem && plan.missing.length) problem = (zh ? "缺少依赖或依赖不兼容 " : "Missing or incompatible dependencies ") + plan.missing.join(", ");

  const canSubmit = !busy && !!roots.length && !problem && (!requiresDeveloper || developer) && (!executable || trust === fingerprint);

  function choose(item?: PluginDirectorySelection | PluginMarketplaceEntry) {
    setSelection(item);
    setTrust("");
    setError("");
  }

  async function chooseFolder() {
    if (!window.miwu?.selectPluginDirectory) return setError(t("Local plugin selection is available in the Electron app."));
    try {
      const item = await window.miwu.selectPluginDirectory();
      if (item) choose(item);
    } catch (e) {
      setError(String(e));
    }
  }

  async function submit() {
    if (!window.miwu || !canSubmit) return;
    setBusy(true);
    setError("");
    try {
      const plugins = applyPluginPlan(installed, plan.items);
      const request = pluginModules(plan.items);
      if (request.modules.length) await window.miwu.preparePluginModules(request);
      onSubmit(plugins);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const title = batch ? (zh ? "确认全部更新" : "Review all updates") : browse ? t("Install Extension") : (zh ? "管理版本" : "Manage versions");
  const action = batch ? (zh ? "全部更新" : "Update all") : !current ? t("Install") :
    downgrade ? (zh ? "降级" : "Downgrade") : (zh ? "更新" : "Update");

  return (
    <Dialog onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}{typeof target === "object" && " · " + target.id}</DialogTitle>
          <Button aria-label={t("Close dialog")} disabled={busy} onClick={onClose} size="iconSm" type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>
        <DialogBody>
          {browse && <div className="mb-4 flex gap-2">
            <Button disabled={busy} type="button" size="sm" variant={themes ? "ghost" : "secondary"} aria-pressed={!themes} onClick={() => setThemes(false)}>
              {zh ? "功能插件" : "Plugins"}
            </Button>
            <Button disabled={busy} type="button" size="sm" variant={themes ? "secondary" : "ghost"} aria-pressed={themes} onClick={() => setThemes(true)}>
              {zh ? "主题插件" : "Theme plugins"}
            </Button>
          </div>}
          {themes ? <ThemePluginInstaller onInstalled={onClose} /> : <fieldset disabled={busy} className="min-w-0 space-y-3 text-xs">
            {(failed || catalog?.offline) && <p className="text-warning" role="status">
              {zh ? "市场连接失败，仅可使用本机缓存。" : "Marketplace unavailable. Only cached releases can be used."}
            </p>}
            {(browse || requiresDeveloper) && <label className="flex items-center gap-2">
              <Checkbox checked={developer} onChange={e => {
                setDeveloper(e.target.checked);
                if (browse) choose();
                else setTrust("");
              }} />
              {t("Developer options · local folders and legacy plugins")}
            </label>}
            {browse && <div className="max-h-56 space-y-2 overflow-auto">
              {!groups.size && <div className="rounded-md border border-dashed py-6 text-center text-muted-foreground">
                {checking ? (zh ? "正在检查版本…" : "Checking versions…") : t("No marketplace extensions")}
              </div>}
              {[...groups].map(([key, group]) => {
                const entry = recommendedRelease(group) ?? group[0];
                return <Button unstyled key={key} type="button" onClick={() => choose(entry)}
                  className={cn("flex w-full min-w-0 flex-col gap-1 rounded-md border px-3 py-2 text-left",
                    !local && id === key ? "border-primary/50 bg-primary/5" : "bg-card hover:bg-muted/40")}>
                  <span className="font-semibold">{entry.name} {entry.version && " · " + entry.version}</span>
                  <span className="line-clamp-2 text-muted-foreground">{entry.description}</span>
                  {entry.capabilities.length > 0 && <span className="text-muted-foreground">{entry.capabilities.join(", ")}</span>}
                </Button>;
              })}
            </div>}
            {!!releases.length && <div className="flex items-center gap-3">
              <span>{zh ? "版本" : "Version"}</span>
              <Select className="flex-1" aria-label={zh ? "版本" : "Version"}
                value={selected?.version ?? ""} onValueChange={value => choose(releases.find(item => (item.version ?? "") === value))}>
                {releases.map(entry => <option key={entry.version ?? ""} value={entry.version ?? ""} disabled={entry.compatible === false}>
                  {entry.version ?? (zh ? "未标明版本" : "Unversioned")}
                  {isPreview(entry.version) && (zh ? " · 预发布" : " · Pre-release")}
                  {(entry.marketplaceApp ? current && current.version === entry.version : entry.integrity && entry.integrity === current?.integrity) && (zh ? " · 已安装" : " · Installed")}
                  {entry.engines && " · miwu " + entry.engines.miwu}
                  {entry.compatible === false && (zh ? " · 不兼容" : " · Incompatible")}
                </option>)}
              </Select>
            </div>}
            {plan.items.length > 0 && <>
              <h3 className="font-semibold">{t("Review installation")}</h3>
              {plan.items.map(item => {
                const prior = installed.find(p => p.id === item.id);
                const release = entries.find(p => p === item);
                const added = item.permissions?.filter(permission => !prior?.permissions?.includes(permission));
                return <div key={item.id} className="space-y-1.5 break-words rounded-lg border bg-muted/25 p-3">
                  <div className="font-semibold">{item.id} · {prior && (prior.version ?? prior.integrity?.slice(0, 10) ?? "—") + " → "}
                    {item.version ?? item.integrity?.slice(0, 10)} · {item.runtime ?? (item.modulePath ? t("Trusted code") : t("App"))}</div>
                  {release?.changelog && <p className="whitespace-pre-line">{release.changelog}</p>}
                  <div className="text-muted-foreground">{t("Surfaces")} · {pluginSurfaceSummary(item.surfaces)}</div>
                  {prior && <div className="text-muted-foreground">{t("Previous permissions")} · {prior.permissions?.join(", ") || "—"}</div>}
                  <div>{t("Permissions")} · {item.permissions?.join(", ") || "—"}</div>
                  {prior && !!added?.length && <div className="text-warning">{zh ? "新增权限" : "Added permissions"} · {added.join(", ")}</div>}
                  {item.dependencies.length > 0 && <div>{t("Dependencies")} · {formatPluginDependencies(item.dependencies)}</div>}
                  {item.pages?.map(page => <div key={page.id}>{zh ? "侧栏页面" : "Sidebar page"} · {typeof page.name === "string" ? page.name : zh ? page.name.zh : page.name.en}</div>)}
                  {item.apps?.map(app => <div key={app.id ?? app.url} className="break-all">{app.name} · {app.url}</div>)}
                  <div className="break-all font-mono text-[10px] text-muted-foreground">{item.integrity ? "SHA-256 " + item.integrity : item.modulePath}</div>
                </div>;
              })}
              {installed.some(item => ids.has(item.id) && (item.browserGrant || item.applicationGrant)) && <p className="text-warning">
                {zh ? "切换版本后需重新授权浏览器和模型访问。" : "Grant browser and model access again after switching versions."}
              </p>}
              {executable && <>
                <p className="text-warning">{t("Trusted code runs with local application privileges and may access files, credentials and the network.")}</p>
                <label className="flex items-center gap-2"><Checkbox disabled={!!problem || (requiresDeveloper && !developer)}
                  checked={trust === fingerprint} onChange={e => setTrust(e.target.checked ? fingerprint : "")} />{t("I trust this code and its dependencies")}</label>
              </>}
            </>}
            {(problem || error) && <p role="alert" className="break-words text-destructive">{problem || error}</p>}
          </fieldset>}
        </DialogBody>
        {!themes && <DialogFooter>
          {browse && developer && <Button disabled={busy} onClick={chooseFolder} type="button" variant="outline">
            <FolderOpen className="size-4" />{t("Choose folder")}
          </Button>}
          <Button disabled={busy} onClick={onClose} type="button" variant="outline">{t("Cancel")}</Button>
          <Button disabled={!canSubmit}
            onClick={submit} type="button">
            {busy && <LoaderCircle className="size-4 animate-spin" />}{action}
          </Button>
        </DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}
