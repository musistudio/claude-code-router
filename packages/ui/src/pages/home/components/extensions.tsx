import { ThemePluginRow, useInstalledThemePlugins } from "@/theme/ThemePlugins";
import { DirectAccountsButton } from "./scheduler-accounts";
import { SchedulerExtension, type SaveScheduler } from "./account-scheduler";
import { schedulerId } from "@miwu/core/contracts/account-scheduler";
import { parsePluginPermissionsSettingsText } from "../shared/extensions";
import {
  AnimatedDisclosure, AnimatedListItem, AnimatePresence, AppConfig, Braces, buildExtensionList, Button,
  Card, CardContent, CardHeader, Check, ChevronDown, Dialog,
  DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, ExtensionListItem,
  cn, extensionMatchesQuery, ExtensionSource, Field, Input,
  Play, PluginSettingsDraft, Plus,
  Search, Settings, TextAreaControl, Toggle,
  Trash2, useAppText, useMemo, useState, X
} from "../shared/index";
import { availableGatewayModelIds } from "@miwu/core/contracts/app";


export function ExtensionsView({
  rollbackExtension,
  configureExtension,
  config,
  installExtension,
  openExtensionApp,
  removeExtension,
  saveScheduler,
  setExtensionEnabled
}: {
  saveScheduler?: SaveScheduler;
  rollbackExtension?: (index: number) => void;
  configureExtension: (source: ExtensionSource, index: number) => void;
  config: AppConfig;
  installExtension: () => void;
  openExtensionApp: (index: number, appId?: string) => void;
  removeExtension: (source: ExtensionSource, index: number, groupIndexes: number[]) => void;
  setExtensionEnabled: (source: ExtensionSource, index: number, enabled: boolean, groupIndexes: number[]) => void;
}) {
  const t = useAppText();
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const themePlugins = useInstalledThemePlugins(normalizedQuery);
  const showScheduler = saveScheduler && ("多账号调度 account scheduler account-scheduler 内置 oauth codex claude code 登录 额度".includes(normalizedQuery));
  const extensions = useMemo(() => buildExtensionList(config).filter(e => e.source !== "plugins" || config.plugins[e.index]?.id !== schedulerId), [config.plugins, config.providerPlugins]);
  const visibleExtensions = useMemo(
    () => extensions.filter((extension) => extensionMatchesQuery(extension, normalizedQuery)),
    [extensions, normalizedQuery]
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <Card className="flex h-full min-h-0 min-w-0 flex-col border-0 bg-transparent shadow-none">
        <CardHeader className="flex-row items-center justify-between gap-3 border-0 px-0 pb-3 pt-0">
          <div className="relative w-full max-w-[340px] min-w-0">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 z-[1] h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={t("Search extensions")}
              className="pl-8"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search extensions")}
              value={query}
            />
          </div>
          <DirectAccountsButton config={config} />
          <Button aria-label={t("Install extension")} onClick={installExtension} title={t("Install extension")} type="button">
            <Plus className="h-4 w-4" />
            {t("Install")}
          </Button>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          {showScheduler && <SchedulerExtension config={config} save={saveScheduler} />}
          {themePlugins.map(({ manifest }) => <ThemePluginRow id={manifest.id} key={manifest.id} />)}
          {!showScheduler && !themePlugins.length && !normalizedQuery && extensions.length === 0 ? (
            <div className="m-4 rounded-lg border border-dashed bg-muted/30 px-3 py-10 text-center">
              <Braces className="mx-auto mb-2 h-7 w-7 text-muted-foreground/40" />
              <div className="text-[12px] text-muted-foreground">{t("No extensions installed")}</div>
              <div className="mt-1 text-[11px] text-muted-foreground/60">{t("Click Install to add one")}</div>
            </div>
          ) : null}
          {!showScheduler && !themePlugins.length && normalizedQuery && visibleExtensions.length === 0 ? (
            <div className="m-4 rounded-lg border border-dashed bg-muted/30 px-3 py-10 text-center text-[12px] text-muted-foreground">{t("No matching extensions")}</div>
          ) : null}
          {visibleExtensions.length > 0 ? (
            <div className="min-w-0">
              <div className="min-w-[720px]">
                <div className="sticky top-0 z-10 grid h-9 grid-cols-[minmax(180px,0.95fr)_minmax(220px,1.15fr)_minmax(240px,1.2fr)_116px_116px] items-center gap-3 border-b bg-background/95 px-2 text-[11px] font-medium text-muted-foreground">
                  <div className="truncate">{t("Name")}</div>
                  <div className="truncate">{t("Path")}</div>
                  <div className="truncate">{t("Capability")}</div>
                  <div className="truncate">{t("Status")}</div>
                  <div aria-hidden="true" />
                </div>
                <div className="divide-y divide-border/50">
                  {visibleExtensions.map((extension) => {
                    const appId = extension.source === "plugins" ? openablePluginAppId(config, extension.index) : undefined;
                    return (
                    <AnimatedListItem
                      className="group/row grid min-h-[56px] grid-cols-[minmax(180px,0.95fr)_minmax(220px,1.15fr)_minmax(240px,1.2fr)_116px_116px] items-center gap-3 rounded-md px-2 py-2.5 transition-colors duration-(--ui-duration-feedback) hover:bg-secondary/70"
                      key={`${extension.source}-${extension.index}`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium">{extension.name}</div>
                      </div>
                      <div className="min-w-0 truncate text-[11px] text-muted-foreground" title={extension.target}>
                        {extension.target}
                      </div>
                      <div className="min-w-0 truncate text-[11px] text-muted-foreground" title={extension.capability}>
                        {extension.capability}
                      </div>
                      <div className="flex min-w-0 items-center gap-2">
                        {extension.canToggle ? (
                          <Toggle checked={extension.enabled} onChange={(enabled) => setExtensionEnabled(extension.source, extension.index, enabled, extension.groupIndexes)} />
                        ) : null}
                      </div>
                      <div className="ui-hover-actions flex items-center justify-end gap-1">
                        {extension.source === "plugins" && config.plugins[extension.index]?.previousRelease && rollbackExtension &&
                          <Button variant="ghost" size="iconSm" title={t("Roll back")} onClick={() => rollbackExtension(extension.index)}>↶</Button>}
                        {appId ? (
                          <Button
                            aria-label={`${t("Open")} ${extension.name}`}
                            onClick={() => openExtensionApp(extension.index, appId)}
                            size="iconSm"
                            title={t("Open plugin app")}
                            type="button"
                            variant="ghost"
                          >
                            <Play className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                        <Button
                          aria-label={`${t("Configure")} ${extension.name}`}
                          disabled={!extension.canConfigure}
                          onClick={() => configureExtension(extension.source, extension.index)}
                          size="iconSm"
                          title={t("Configure plugin")}
                          type="button"
                          variant="ghost"
                        >
                          <Settings className="h-3.5 w-3.5" />
                        </Button>
                        <Button aria-label={`${t("Remove")} ${extension.name}`} onClick={() => removeExtension(extension.source, extension.index, extension.groupIndexes)} size="iconSm" title={t("Remove extension")} type="button" variant="ghost">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </AnimatedListItem>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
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
                <input type="checkbox" checked={!!draft.browserShared} onChange={e => onChange({ browserShared: e.target.checked })} />
                {t("Share built-in browser sessions. This plugin can act as you on allowed sites.")}
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={!!draft.browserScreenshots} onChange={e => onChange({ browserScreenshots: e.target.checked })} />
                {t("Allow page screenshots")}
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={!!draft.browserNetwork} onChange={e => onChange({ browserNetwork: e.target.checked })} />
                {t("Allow network metadata")}
              </label>
            </fieldset>}
            {draft.application && config && <div className="space-y-2">
              <Field label={t("Application gateway key")}>
                <select className="w-full rounded-lg border bg-background p-2" value={draft.keyId}
                    onChange={e => onChange({ keyId: e.target.value, allowedModels: [] })}>
                  <option value="">{t("No gateway access")}</option>
                  {config.APIKEYS.map(k => <option key={k.id} value={k.id}>{k.name || k.id}</option>)}
                </select>
              </Field>
              {draft.keyId && <div className="max-h-44 overflow-auto">
                <div>{t("Allowed models")}</div>
                {availableGatewayModelIds(config).map(model => <label key={model} className="flex items-center gap-2 p-1 text-xs">
                  <input type="checkbox" checked={draft.allowedModels?.includes(model) ?? false}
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
