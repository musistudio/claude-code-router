import { Checkbox } from "@/components/ui/checkbox";
import { availableUpdates, marketManaged, pluginUpdate, sameReleaseKind } from "@miwu/core/plugins/versions";
import type { PluginCatalog } from "@miwu/core/contracts/app";
import type { ExtensionInstallTarget, PluginPageId } from "../shared/types";
import type { ReactNode } from "react";
import { Select } from "@/components/ui/select";
import { AppWindow, ArrowUpRight, Pin, PinOff, Plug, Puzzle, RefreshCw, RotateCcw } from "lucide-react";
import { extensionCardMotion, iconMotion } from "@/motion/presets";
import { ThemePluginRow, useInstalledThemePlugins } from "@/theme/ThemePlugins";
import { SchedulerExtension, type SaveScheduler } from "./account-scheduler";
import { ExtensionCard, ExtensionChip, ExtensionIconTile } from "./extension-card";
import { providerAvatarUrl } from "./provider-avatar";
import { migrateSchedulerPlugin, schedulerId } from "@miwu/core/contracts/account-scheduler";
import { GATEWAY_PLUGIN_SURFACE_IDS, type GatewayPluginConfig, type GatewayProviderConfig } from "@miwu/core/contracts/app";
import { parsePluginPermissionsSettingsText, slugValue } from "../shared/extensions";
import { useResolvedAppLanguage } from "../shared/i18n";
import {
  AnimatedDisclosure, AnimatePresence, AppConfig, Badge, Braces, buildExtensionList, Button,
  Card, CardContent, CardHeader, Check, ChevronDown, Dialog,
  DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, ExtensionListItem,
  cn, extensionMatchesQuery, ExtensionSource, Field, FolderOpen, Globe, Input,
  LayoutGroup, motion, Play, PluginSettingsDraft, Plus,
  Search, Server, Settings, ShieldCheck, Tabs, TabsList, TabsTrigger, TextAreaControl, Toggle,
  Trash2, useAppText, useEffect, useMemo, useReducedMotion, useState, X
} from "../shared/index";
import { availableGatewayModelIds } from "@miwu/core/contracts/app";

type ExtensionStatusFilter = "all" | "enabled" | "disabled";

const schedulerSearchKeywords =
  "多账号调度 account scheduler account-scheduler musistudio 内置 built in built-in oauth codex claude code 登录 额度 并发 限制 网关 gateway quota concurrency limits";

type ReleaseActions = {
  pinExtension?: (id: string) => void;
  pluginCatalog?: PluginCatalog;
  reviewRelease?: (target: ExtensionInstallTarget) => void;
};

export function ExtensionsView({
  pinExtension,
  pluginCatalog,
  reviewRelease,
  checkingPlugins,
  catalogFailed,
  checkPluginUpdates,
  rollbackExtension,
  configureExtension,
  config,
  installExtension,
  openExtensionApp,
  pluginPages,
  openPluginPage,
  removeExtension,
  saveScheduler,
  setExtensionEnabled
}: ReleaseActions & {
  checkingPlugins?: boolean;
  catalogFailed?: boolean;
  checkPluginUpdates?: () => void;
  saveScheduler?: SaveScheduler;
  pluginPages?: { id: PluginPageId; pluginId: string; label: string }[];
  openPluginPage?: (id: PluginPageId) => void;
  rollbackExtension?: (index: number) => void;
  configureExtension: (source: ExtensionSource, index: number) => void;
  config: AppConfig;
  installExtension: () => void;
  openExtensionApp: (index: number, appId?: string) => void;
  removeExtension: (source: ExtensionSource, index: number) => void;
  setExtensionEnabled: (source: ExtensionSource, index: number, enabled: boolean) => void;
}) {
  const t = useAppText();
  const zh = useResolvedAppLanguage() === "zh";
  const reduced = useReducedMotion();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ExtensionStatusFilter>("all");
  const normalizedQuery = query.trim().toLowerCase();

  const allThemePlugins = useInstalledThemePlugins("");
  const queryThemePlugins = useInstalledThemePlugins(normalizedQuery);
  const schedulerEntry = config.plugins.find((plugin) => plugin.id === schedulerId);
  const schedulerEnabled = Boolean(schedulerEntry && migrateSchedulerPlugin(schedulerEntry).enabled !== false);
  function pageAction(pluginId: string) {
    const entries = pluginPages?.filter(page => page.pluginId === pluginId);
    if (!entries?.length || !openPluginPage) return null;
    const label = zh ? "打开页面" : "Open page";
    if (entries.length === 1) return <Button onClick={() => openPluginPage(entries[0].id)}
      size="sm" type="button" variant="ghost" title={entries[0].label}>
      {label} <ArrowUpRight className="size-3.5" />
    </Button>;
    return <Select aria-label={label} value="" className="h-7 w-28 text-xs"
      options={[{ value: "", label, disabled: true }, ...entries.map(page => ({ value: page.id, label: page.label }))]}
      onValueChange={id => {
        const entry = entries.find(page => page.id === id);
        if (entry) openPluginPage(entry.id);
      }} />;
  }
  const queryMatchesScheduler = Boolean(saveScheduler && schedulerSearchKeywords.includes(normalizedQuery));

  const extensions = useMemo(
    () => buildExtensionList(config).filter((e) => e.source !== "plugins" || config.plugins[e.index]?.id !== schedulerId),
    [config.plugins, config.providerPlugins]
  );
  const queryExtensions = useMemo(
    () => extensions.filter((extension) =>
      extensionMatchesQuery(extension, normalizedQuery)
      || (extension.source === "plugins" && (config.plugins[extension.index]?.author ?? "").toLowerCase().includes(normalizedQuery))
    ),
    [config.plugins, extensions, normalizedQuery]
  );

  const counts = useMemo(() => {
    const total = (queryMatchesScheduler ? 1 : 0) + queryThemePlugins.length + queryExtensions.length;
    const enabled =
      (queryMatchesScheduler && schedulerEnabled ? 1 : 0) +
      queryThemePlugins.filter((plugin) => plugin.enabled).length +
      queryExtensions.filter((extension) => extension.enabled).length;
    return { disabled: total - enabled, enabled, total };
  }, [queryExtensions, queryMatchesScheduler, queryThemePlugins, schedulerEnabled]);

  const matchesStatus = (enabled: boolean) =>
    statusFilter === "all" || (statusFilter === "enabled" ? enabled : !enabled);

  const showScheduler = queryMatchesScheduler && matchesStatus(schedulerEnabled);
  const visibleThemePlugins = useMemo(
    () => queryThemePlugins.filter((plugin) => matchesStatus(plugin.enabled)),
    [queryThemePlugins, statusFilter]
  );
  const visibleExtensions = useMemo(
    () => queryExtensions.filter((extension) => matchesStatus(extension.enabled)),
    [queryExtensions, statusFilter]
  );

  const hasAnyInstalled = Boolean(saveScheduler) || allThemePlugins.length > 0 || extensions.length > 0;
  const visibleCount = (showScheduler ? 1 : 0) + visibleThemePlugins.length + visibleExtensions.length;
  const cardMotion = extensionCardMotion(reduced);
  const updates = availableUpdates(config.plugins, pluginCatalog?.entries ?? []);
  const hasMarketPlugins = config.plugins.some(marketManaged);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <Card className="flex h-full min-h-0 min-w-0 flex-col overflow-visible rounded-none border-0 bg-transparent shadow-none">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 border-0 px-0 pb-3.5 pt-0">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            <div className="relative w-full max-w-[300px] min-w-[180px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 z-[1] h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label={t("Search extensions")}
                className={cn("pl-8", query && "pr-8")}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("Search extensions")}
                value={query}
              />
              <AnimatePresence initial={false}>
                {query ? (
                  <motion.button
                    {...iconMotion(reduced)}
                    aria-label={t("Clear search")}
                    className="absolute right-1.5 top-1/2 z-[1] flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    key="clear-extension-search"
                    onClick={() => setQuery("")}
                    title={t("Clear")}
                    type="button"
                  >
                    <X className="h-3 w-3" />
                  </motion.button>
                ) : null}
              </AnimatePresence>
            </div>

            {hasAnyInstalled ? (
              <Tabs
                onValueChange={(value) => setStatusFilter(value as ExtensionStatusFilter)}
                value={statusFilter}
              >
                <TabsList aria-label={t("Filter extensions")}>
                  <TabsTrigger className="gap-1.5 px-2.5" value="all">
                    <span>{t("All")}</span>
                    <span className="text-[11px] font-normal tabular-nums opacity-65">{counts.total}</span>
                  </TabsTrigger>
                  <TabsTrigger className="gap-1.5 px-2.5" value="enabled">
                    <span>{zh ? "已启用" : "Enabled"}</span>
                    <span className="text-[11px] font-normal tabular-nums opacity-65">{counts.enabled}</span>
                  </TabsTrigger>
                  <TabsTrigger className="gap-1.5 px-2.5" value="disabled">
                    <span>{zh ? "未启用" : "Disabled"}</span>
                    <span className="text-[11px] font-normal tabular-nums opacity-65">{counts.disabled}</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {checkPluginUpdates && hasMarketPlugins && <>
              <span className="text-xs text-muted-foreground" role="status">
                {checkingPlugins ? (zh ? "检查中…" : "Checking…") :
                  catalogFailed || pluginCatalog?.offline ? (zh ? "市场离线" : "Marketplace offline") :
                  pluginCatalog && !updates.length ? (zh ? "暂无可用更新" : "No updates available") : null}
              </span>
              <Button disabled={checkingPlugins} onClick={() => checkPluginUpdates()} type="button" variant="outline">
                <RefreshCw className={cn("size-3.5", checkingPlugins && "animate-spin")} />
                {t("Check for updates")}
              </Button>
              {updates.length > 0 && reviewRelease && <Button type="button" variant="secondary" disabled={checkingPlugins}
                onClick={() => reviewRelease("updates")}>
                {zh ? "全部更新" : "Update all"} ({updates.length})
              </Button>}
            </>}
            <Button aria-label={t("Install extension")} onClick={installExtension} title={t("Install extension")} type="button">
              <Plus className="h-4 w-4" />
              {t("Install")}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          {!hasAnyInstalled ? (
            <div className="my-2 flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-surface-subtle/60 px-4 py-14 text-center">
              <div className="overview-empty-state-icon mb-3 size-10 rounded-xl">
                <Braces className="h-5 w-5" />
              </div>
              <div className="text-[13px] font-medium text-foreground">{t("No extensions installed")}</div>
              <div className="mt-1 text-[12px] text-muted-foreground">{t("Click Install to add one")}</div>
              <Button className="mt-4" onClick={installExtension} size="sm" type="button" variant="outline">
                <Plus className="h-3.5 w-3.5" />
                {t("Install extension")}
              </Button>
            </div>
          ) : visibleCount === 0 ? (
            <div className="my-2 flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-surface-subtle/60 px-4 py-12 text-center">
              <div className="overview-empty-state-icon mb-3 size-10 rounded-xl">
                <Search className="h-4 w-4" />
              </div>
              <div className="text-[13px] font-medium text-foreground">
                {normalizedQuery
                  ? t("No matching extensions")
                  : statusFilter === "enabled"
                    ? (zh ? "暂无已启用的扩展" : "No enabled extensions")
                    : (zh ? "暂无未启用的扩展" : "No disabled extensions")}
              </div>
              <div className="mt-1 text-[12px] text-muted-foreground">
                {normalizedQuery
                  ? (zh ? "尝试更换搜索词或切换状态筛选" : "Try a different search term or reset filters")
                  : (zh ? "切换状态筛选查看全部已安装扩展" : "Switch filters to view all installed extensions")}
              </div>
              {(normalizedQuery || statusFilter !== "all") ? (
                <Button
                  className="mt-4"
                  onClick={() => {
                    setQuery("");
                    setStatusFilter("all");
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {zh ? "重置筛选" : "Reset filters"}
                </Button>
              ) : null}
            </div>
          ) : (
            <LayoutGroup id="extensions-grid">
              <div
                className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,336px),1fr))] gap-3.5 pb-4 pt-0.5"
                data-extensions-grid=""
              >
                <AnimatePresence initial={false} mode="popLayout">
                  {visibleThemePlugins.map(({ manifest }) => (
                    <motion.div
                      {...cardMotion}
                      className="flex min-w-0"
                      key={`theme-${manifest.id}`}
                      layout={reduced ? false : "position"}
                    >
                      <ThemePluginRow id={manifest.id} />
                    </motion.div>
                  ))}

                  {showScheduler && saveScheduler ? (
                    <motion.div
                      {...cardMotion}
                      className="flex min-w-0"
                      key="builtin-account-scheduler"
                      layout={reduced ? false : "position"}
                    >
                      <SchedulerExtension config={config} save={saveScheduler}
                        pageAction={pageAction(schedulerId)} />
                    </motion.div>
                  ) : null}

                  {visibleExtensions.map((extension) => (
                    <motion.div
                      {...cardMotion}
                      className="flex min-w-0"
                      key={`${extension.source}-${extension.index}`}
                      layout={reduced ? false : "position"}
                    >
                      <ExtensionGridCard
                        pluginCatalog={pluginCatalog}
                        reviewRelease={reviewRelease}
                        pinExtension={pinExtension}
                        config={config}
                        configureExtension={configureExtension}
                        extension={extension}
                        pageAction={extension.source === "plugins" && pageAction(config.plugins[extension.index].id)}
                        openExtensionApp={openExtensionApp}
                        removeExtension={removeExtension}
                        rollbackExtension={rollbackExtension}
                        setExtensionEnabled={setExtensionEnabled}
                      />
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </LayoutGroup>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ExtensionGridCard({
  pluginCatalog,
  pinExtension,
  reviewRelease,
  config,
  configureExtension,
  extension,
  pageAction,
  openExtensionApp,
  removeExtension,
  rollbackExtension,
  setExtensionEnabled
}: ReleaseActions & {
  config: AppConfig;
  configureExtension: (source: ExtensionSource, index: number) => void;
  extension: ExtensionListItem;
  pageAction?: ReactNode;
  openExtensionApp: (index: number, appId?: string) => void;
  removeExtension: (source: ExtensionSource, index: number) => void;
  rollbackExtension?: (index: number) => void;
  setExtensionEnabled: (source: ExtensionSource, index: number, enabled: boolean) => void;
}) {
  const t = useAppText();
  const zh = useResolvedAppLanguage() === "zh";
  const isWrapperPlugin = extension.source === "plugins";
  const plugin: GatewayPluginConfig | undefined = isWrapperPlugin ? config.plugins[extension.index] : undefined;
  const appId = isWrapperPlugin ? openablePluginAppId(config, extension.index) : undefined;
  const isAppPlugin = Boolean(appId || plugin?.runtime === "application-v1" || (plugin?.apps?.length ?? 0) > 0);
  const matchedProvider = !isWrapperPlugin ? findMatchingProvider(config.Providers, extension.target) : undefined;

  const chips = isWrapperPlugin
    ? buildWrapperPluginChips(plugin, extension, zh)
    : buildMiddlewareChips(extension);

  const subtitleIcon = isWrapperPlugin
    ? (plugin?.module ? <FolderOpen className="size-3" /> : <Globe className="size-3" />)
    : <Server className="size-3" />;

  const update = plugin && !plugin.versionPinned && pluginUpdate(plugin, pluginCatalog?.entries ?? []);
  const catalogEntry = plugin
    ? (pluginCatalog?.entries.find((entry) => entry.id === plugin.id && (!plugin.version || entry.version === plugin.version))
      ?? pluginCatalog?.entries.find((entry) => entry.id === plugin.id))
    : undefined;
  const hasReleases = plugin && pluginCatalog?.entries.some(entry => sameReleaseKind(plugin, entry));
  const pinLabel = plugin?.versionPinned ? (zh ? "解除版本锁定" : "Unpin version") : (zh ? "锁定版本" : "Pin version");
  const titleSuffix = isWrapperPlugin && plugin?.integrity ? (
    <span className="inline-flex items-center gap-0.5 text-success">
      <ShieldCheck className="size-3" />
      {zh ? "摘要已固定" : "Pinned digest"}
    </span>
  ) : undefined;

  return (
    <ExtensionCard
      author={plugin?.author ?? catalogEntry?.author}
      homepage={plugin?.homepage ?? catalogEntry?.homepage}
      repository={plugin?.repository ?? catalogEntry?.repository}
      version={plugin?.version}
      actions={
        <>
          {appId ? (
            <Button
              aria-label={`${t("Open")} ${extension.name}`}
              onClick={() => openExtensionApp(extension.index, appId)}
              size="sm"
              title={t("Open plugin app")}
              type="button"
              variant="secondary"
            >
              <Play className="h-3 w-3" />
              {t("Open")}
            </Button>
          ) : null}
          {extension.canConfigure ? (
            <Button
              aria-label={`${t("Configure")} ${extension.name}`}
              onClick={() => configureExtension(extension.source, extension.index)}
              size="sm"
              title={t("Configure plugin")}
              type="button"
              variant="outline"
            >
              <Settings className="h-3.5 w-3.5" />
              {t("Configure")}
            </Button>
          ) : null}
          {pageAction}
          {isWrapperPlugin && plugin?.previousRelease && rollbackExtension ? (
            <Button
              aria-label={`${t("Roll back")} ${extension.name}`}
              onClick={() => rollbackExtension(extension.index)}
              size="iconSm"
              title={t("Roll back")}
              type="button"
              variant="ghost"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          ) : null}
          <Button
            aria-label={`${t("Remove")} ${extension.name}`}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={() => removeExtension(extension.source, extension.index)}
            size={extension.canConfigure || appId || pageAction ? "iconSm" : "sm"}
            title={t("Remove extension")}
            type="button"
            variant="ghost"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {!extension.canConfigure && !appId ? t("Remove") : null}
          </Button>
        </>
      }
      badge={
        <Badge variant="secondary">
          {isWrapperPlugin
            ? (isAppPlugin ? (zh ? "应用" : "App") : t("Plugin"))
            : (zh ? "中间件" : "Middleware")}
        </Badge>
      }
      meta={plugin && marketManaged(plugin) && reviewRelease && <div className="flex flex-wrap items-center gap-2">
        {plugin.integrity && pluginCatalog?.revokedSha256.includes(plugin.integrity) &&
          <ExtensionChip tone="warning">{zh ? "当前版本已撤回" : "Release withdrawn"}</ExtensionChip>}
        {hasReleases && <Button size="sm" type="button" variant={update ? "default" : "outline"}
          onClick={() => reviewRelease({ id: plugin.id })}>
          {update ? (zh ? "更新至 " : "Update to ") + update.version : (zh ? "管理版本" : "Manage versions")}
        </Button>}
        {pinExtension && <Button type="button" size="sm" variant="ghost" title={pinLabel} aria-pressed={!!plugin.versionPinned}
          onClick={() => pinExtension(plugin.id)}>
          {plugin.versionPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}{pinLabel}
        </Button>}
      </div>}
      chips={chips.length > 0 ? chips.map((chip) => (
        <ExtensionChip key={chip.key} title={chip.title} tone={chip.tone}>
          {chip.label}
        </ExtensionChip>
      )) : undefined}
      enabled={extension.enabled}
      footerEnd={extension.canToggle ? (
        <Toggle
          ariaLabel={`${t(extension.enabled ? "Disable" : "Enable")} ${extension.name}`}
          checked={extension.enabled}
          onChange={(enabled) => setExtensionEnabled(extension.source, extension.index, enabled)}
        />
      ) : null}
      icon={
        isWrapperPlugin ? (
          <ExtensionIconTile active={extension.enabled} tone={isAppPlugin ? "blue" : "default"}>
            {isAppPlugin ? <AppWindow className="size-4.5" /> : <Puzzle className="size-4.5" />}
          </ExtensionIconTile>
        ) : (
          <MiddlewareIcon active={extension.enabled} provider={matchedProvider} />
        )
      }
      subtitle={extension.target}
      subtitleIcon={subtitleIcon}
      subtitleMono={isWrapperPlugin || extension.target.includes("::")}
      subtitleTitle={extension.target}
      title={extension.name}
      titleSuffix={titleSuffix}
    />
  );
}

function MiddlewareIcon({ active, provider }: { active: boolean; provider?: GatewayProviderConfig }) {
  const iconUrl = provider ? providerAvatarUrl(provider) : "";
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [iconUrl]);

  if (iconUrl && !failed) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          "flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-background p-1.5 transition-[border-color,opacity,filter] duration-(--ui-duration-press)",
          active ? "border-border/80" : "border-border/60 opacity-55 grayscale"
        )}
      >
        <img
          alt=""
          className="h-full w-full object-contain"
          draggable={false}
          onError={() => setFailed(true)}
          src={iconUrl}
        />
      </div>
    );
  }

  return (
    <ExtensionIconTile active={active} tone="teal">
      <Plug className="size-4.5" />
    </ExtensionIconTile>
  );
}

function findMatchingProvider(providers: GatewayProviderConfig[], target: string): GatewayProviderConfig | undefined {
  const trimmed = target.trim();
  if (!trimmed) return undefined;
  const exact = providers.find((provider) => provider.name === trimmed || provider.id === trimmed);
  if (exact) return exact;
  const prefix = trimmed.includes("::") ? trimmed.split("::")[0] : trimmed;
  return providers.find(
    (provider) => provider.id === prefix || provider.name === prefix || slugValue(provider.name) === prefix
  );
}

type ChipSpec = {
  key: string;
  label: string;
  title?: string;
  tone?: "accent" | "neutral" | "success" | "warning";
};

function buildWrapperPluginChips(plugin: GatewayPluginConfig | undefined, extension: ExtensionListItem, zh: boolean): ChipSpec[] {
  if (!plugin) {
    return extension.capability
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((label, idx) => ({ key: `cap-${idx}`, label }));
  }

  const chips: ChipSpec[] = [];
  const activeSurfaces = GATEWAY_PLUGIN_SURFACE_IDS.filter((surface) => plugin.surfaces?.[surface] !== false);
  const surfaceLabels: Record<(typeof GATEWAY_PLUGIN_SURFACE_IDS)[number], string> = {
    apps: zh ? "应用" : "Apps",
    gateway: zh ? "网关" : "Gateway",
    provider: zh ? "供应商" : "Provider"
  };
  for (const surface of activeSurfaces) {
    chips.push({ key: `surface-${surface}`, label: surfaceLabels[surface], tone: "neutral" });
  }

  if (plugin.permissions?.includes("pages")) {
    chips.push({ key: "pages", label: zh ? "侧栏页面" : "Sidebar pages", tone: "accent" });
  }
  const appCount = plugin.apps?.length ?? 0;
  if (appCount > 0) {
    chips.push({
      key: "apps-count",
      label: zh ? `${appCount} 个应用` : `${appCount} ${appCount === 1 ? "app" : "apps"}`,
      tone: "accent"
    });
  }

  const permissions = plugin.permissions ?? [];
  if (permissions.includes("browser")) {
    const originsCount = plugin.browserGrant?.origins.length ?? 0;
    chips.push({
      key: "browser-access",
      label: originsCount > 0
        ? (zh ? `浏览器 · ${originsCount} 站点` : `Browser · ${originsCount} ${originsCount === 1 ? "site" : "sites"}`)
        : (zh ? "浏览器权限" : "Browser access"),
      title: plugin.browserGrant?.origins.join("\n"),
      tone: originsCount > 0 ? "success" : "neutral"
    });
  }

  if (permissions.length > 0) {
    chips.push({
      key: "permissions-count",
      label: zh ? `${permissions.length} 项权限` : `${permissions.length} ${permissions.length === 1 ? "permission" : "permissions"}`,
      title: permissions.join(", "),
      tone: "neutral"
    });
  }

  return chips;
}

function buildMiddlewareChips(extension: ExtensionListItem): ChipSpec[] {
  const parts = extension.capability
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && part !== "Provider middleware");

  const accentKeywords = ["OAuth", "thinking"];
  return parts.map((part, index) => ({
    key: `mw-${index}-${part}`,
    label: part,
    tone: accentKeywords.some((keyword) => part.includes(keyword)) ? "accent" : "neutral"
  }));
}

function openablePluginAppId(config: AppConfig, index: number): string | undefined {
  const plugin = config.plugins[index];
  if (!plugin || plugin.enabled === false || plugin.surfaces?.apps === false) {
    return undefined;
  }
  if (plugin.runtime === "application-v1") return plugin.id;
  const configuredApp = plugin.apps?.find((app) => app.name?.trim() && app.url?.trim());
  if (configuredApp) {
    return configuredApp.id?.trim() || configuredApp.name.trim();
  }
  if (plugin.id === "claude-design") {
    return "claude-design";
  }
  if (plugin.id === "claude-ship") {
    return "claude-ship";
  }
  return undefined;
}

export function DeleteExtensionDialog({
  extension,
  onClose,
  onConfirm
}: {
  extension: ExtensionListItem;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useAppText();

  return (
    <Dialog onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Delete Extension")}</DialogTitle>
          </div>
          <Button aria-label={t("Close dialog")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>

        <DialogBody className="space-y-3">
          <p className="text-[13px] leading-relaxed text-foreground">
            {t("Delete this extension from the configuration?")}
          </p>
          <div className="space-y-1.5 rounded-lg bg-muted/55 px-3.5 py-2.5 text-[12px] text-muted-foreground">
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Name")}</span>
              <span className="min-w-0 truncate font-medium text-foreground" title={extension.name}>{extension.name}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Path")}</span>
              <span className="min-w-0 truncate font-mono text-[11px] text-foreground" title={extension.target}>{extension.target}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Capability")}</span>
              <span className="min-w-0 truncate text-foreground" title={extension.capability}>{extension.capability}</span>
            </div>
          </div>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {t("This action is applied immediately to the draft config and will auto-save with other changes.")}
          </p>
        </DialogBody>

        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          <Button onClick={onConfirm} type="button" variant="destructive">
            <Trash2 className="h-3.5 w-3.5" />
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PluginSettingsDialog({
  config,
  draft,
  error,
  extension,
  onChange,
  onClose,
  onSubmit
}: {
  config?: AppConfig;
  draft: PluginSettingsDraft;
  error: string;
  extension: ExtensionListItem;
  onChange: (patch: Partial<PluginSettingsDraft>) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const t = useAppText();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const permissions = parsePluginPermissionsSettingsText(draft.permissionsText);

  return (
    <Dialog onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Plugin Settings")}</DialogTitle>
          </div>
          <Button aria-label={t("Close dialog")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>

        <DialogBody>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[160px_1fr]">
              <Field label={t("Enabled")}>
                <Toggle checked={draft.enabled} onChange={(enabled) => onChange({ enabled })} />
              </Field>
              <Field label={t("Name")}>
                <Input readOnly value={extension.name} />
              </Field>
              <Field className="sm:col-span-2" label={t("Module path")}>
                <Input readOnly={draft.pinned || draft.application} value={draft.modulePath} onChange={(event) => onChange({ modulePath: event.target.value })} />
              </Field>
            </div>

            {permissions.ok && permissions.value?.includes("browser") && <fieldset className="space-y-2 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">{t("Browser access")}</legend>
              <Field label={t("Allowed origins")}>
                <TextAreaControl minHeight={70} value={draft.browserOrigins ?? ""} onChange={(browserOrigins) => onChange({ browserOrigins })} />
              </Field>
              <p className="text-xs text-muted-foreground">{t("One HTTPS origin per line, e.g. https://example.org. HTTP is allowed for loopback. Clear all sites to revoke access.")}</p>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={!!draft.browserShared} onChange={e => onChange({ browserShared: e.target.checked })} />
                {t("Share built-in browser sessions. This plugin can act as you on allowed sites.")}
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={!!draft.browserScreenshots} onChange={e => onChange({ browserScreenshots: e.target.checked })} />
                {t("Allow page screenshots")}
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={!!draft.browserNetwork} onChange={e => onChange({ browserNetwork: e.target.checked })} />
                {t("Allow network metadata")}
              </label>
            </fieldset>}
            {draft.application && config && <div className="space-y-2">
              <Field label={t("Application gateway key")}>
                <Select aria-label={t("Application gateway key")} value={draft.keyId}
                    onValueChange={keyId => onChange({ keyId, allowedModels: [] })}>
                  <option value="">{t("No gateway access")}</option>
                  {config.APIKEYS.map(k => <option key={k.id} value={k.id}>{k.name || k.id}</option>)}
                </Select>
              </Field>
              {draft.keyId && <div className="max-h-44 overflow-auto">
                <div>{t("Allowed models")}</div>
                {availableGatewayModelIds(config).map(model => <label key={model} className="flex items-center gap-2 p-1 text-xs">
                  <Checkbox checked={draft.allowedModels?.includes(model) ?? false}
                    onChange={e => onChange({ allowedModels: e.target.checked ? [...(draft.allowedModels ?? []), model] : draft.allowedModels?.filter(m => m !== model) })} />
                  {model}
                </label>)}
              </div>}
            </div>}
            <div className="overflow-hidden rounded-md border bg-background">
              <Button
                aria-expanded={advancedOpen}
                className="flex h-10 w-full items-center justify-between gap-3 px-3 text-left text-[12px] font-medium transition-colors hover:bg-muted/40"
                onClick={() => setAdvancedOpen((value) => !value)}
                type="button"
                unstyled
              >
                <span className="min-w-0 truncate">{t("Advanced settings")}</span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", advancedOpen && "rotate-180")} />
              </Button>
              <AnimatePresence initial={false}>
                {advancedOpen ? (
                  <AnimatedDisclosure key="plugin-settings-advanced">
                    <div className="space-y-4 border-t p-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <Field label={t("App surface")}>
                          <Toggle checked={draft.appsSurfaceEnabled} onChange={(appsSurfaceEnabled) => onChange({ appsSurfaceEnabled })} />
                        </Field>
                        <Field label={t("Gateway surface")}>
                          <Toggle checked={draft.gatewaySurfaceEnabled} onChange={(gatewaySurfaceEnabled) => onChange({ gatewaySurfaceEnabled })} />
                        </Field>
                        <Field label={t("Provider surface")}>
                          <Toggle checked={draft.providerSurfaceEnabled} onChange={(providerSurfaceEnabled) => onChange({ providerSurfaceEnabled })} />
                        </Field>
                      </div>

                      <Field label={t("Browser apps JSON")}>
                        <TextAreaControl minHeight={132} value={draft.appsText} onChange={(appsText) => onChange({ appsText })} />
                      </Field>

                      <Field label={t("Plugin permissions JSON")}>
                        <TextAreaControl minHeight={120} value={draft.permissionsText} onChange={(permissionsText) => onChange({ permissionsText })} />
                      </Field>

                      <Field label={t("Plugin core gateway JSON")}>
                        <TextAreaControl minHeight={132} value={draft.coreGatewayText} onChange={(coreGatewayText) => onChange({ coreGatewayText })} />
                      </Field>

                      <Field label={t("Plugin config JSON")}>
                        <TextAreaControl minHeight={160} value={draft.configText} onChange={(configText) => onChange({ configText })} />
                      </Field>
                    </div>
                  </AnimatedDisclosure>
                ) : null}
              </AnimatePresence>
            </div>

            {error ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">{t(error)}</div>
            ) : null}
          </div>
        </DialogBody>

        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          <Button onClick={onSubmit} type="button">
            <Check className="h-4 w-4" />
            {t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
