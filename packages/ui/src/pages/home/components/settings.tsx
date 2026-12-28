import { ChevronRight, GripVertical } from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import miwuMark from "../../../../../../brand/miwu/mark.svg";
import { formatTrayText, remainingBalance, trayBalanceMeter, type TrayTextItem } from "@miwu/core/contracts/tray-text";
import { TRAY_LAYOUT_PRESETS, TRAY_MODULE_ORDER, trayWidgetsForTypes, type TrayLayoutPreset } from "@miwu/core/contracts/tray";
import { agentClawEnabled } from "@miwu/core/runtime/features";
import {
  Activity, AppConfig, AppCopy, AppInfo, AppLanguagePreference, Boxes, BotGatewayConfigDraft, botGatewayAuthSpecsForPlatform,
  botGatewayDefaultAuthType, botGatewayFieldsForAuth, botGatewayPickAuthFields, botGatewayPlatformLabel, botGatewayPlatformOptions,
  botGatewaySavedConfigFromDraft, BotGatewayQrLoginStartResult, BotGatewayQrLoginWaitResult, BotGatewayQrWindowOpenResult, BotGatewaySavedConfig, Button,
  Checkbox, ChevronDown, cn, compareProviderAccountSnapshots, Database, DEFAULT_TRAY_WIDGETS, Dialog, DialogBody, DialogContent,
  DialogFooter, DialogHeader, DialogTitle, endpointFromHostPort, Field, formatAppError, formatSystemOption, Gauge,
  copyTextToClipboard, createBotGatewayConfigDraft, Input, isBotGatewayConfigDraftSubmittable, languageDisplayName, LoaderCircle,
  normalizeBotGatewayAuthType, normalizeBotGatewayPlatform, normalizeProxyUpstreamConfig, Palette, Power, ProfileConfig, profileAgentLabel, profileAgentLogoUrl,
  ProviderAccountSnapshot, ReactNode, RefreshCw, ResolvedLanguage, ResolvedTheme, Select, SelectControl,
  Settings, SettingsPageId, themeDisplayName,
  TrayWidgetConfig, TrayWidgetType, TrayWidgetVariant,
  defaultTrayWidgetVariant, normalizeTrayWidgets, trayWidgetVariantOptions, Switch, Trash2, useAppText, useEffect, useMemo, useRef, useState,
  providerAccountSnapshotKey, providerAccountSnapshotLabel, uniqueStrings, X
} from "../shared/index";
import { AppearanceSettings } from "@/theme/AppearanceSettings";
import { SettingsSwitchRow } from "./settings-switch-row";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";

const settingsPageContentWidthClassName = "mx-auto w-full max-w-[900px]";

export function AppSettingsDialog({
  appInfo,
  botAddRequestKey,
  botConfigs,
  config,
  copy,
  initialPage = "general",
  onPageChange,
  languagePreference,
  launchAtLogin,
  onChangeBotConfigs,
  onChangeLaunchAtLogin,
  onChangeObservability,
  onChangeProxy,
  onChangeLanguage,
  onChangeTheme,
  onChangeTrayText,
  onChangeTrayShowTokenRate,
  onChangeTrayWidgets,
  onClose,
  observability,
  profiles,
  proxy,
  providerAccountSnapshots,
  systemLanguage,
  systemTheme,
  themePreference,
  traySupported,
  trayText,
  trayShowTokenRate,
  trayWidgets,
  updateConfig
}: {
  appInfo: AppInfo;
  botAddRequestKey?: number;
  botConfigs: BotGatewaySavedConfig[];
  config: AppConfig;
  copy: AppCopy;
  initialPage?: SettingsPageId;
  onPageChange?: (page: SettingsPageId) => void;
  languagePreference: AppLanguagePreference;
  launchAtLogin: boolean;
  onChangeBotConfigs: (configs: BotGatewaySavedConfig[]) => void;
  onChangeLaunchAtLogin: (checked: boolean) => void;
  onChangeObservability: (patch: Partial<AppConfig["observability"]>) => void;
  onChangeProxy: (patch: Partial<AppConfig["proxy"]>) => void;
  onChangeLanguage: (value: string) => void;
  onChangeTheme: (value: string) => void;
  onChangeTrayText: (value: AppConfig["trayText"]) => void;
  onChangeTrayShowTokenRate: (checked: boolean) => void;
  onChangeTrayWidgets: (widgets: TrayWidgetConfig[]) => void;
  onClose: () => void;
  observability: AppConfig["observability"];
  profiles: ProfileConfig[];
  proxy: AppConfig["proxy"];
  providerAccountSnapshots: ProviderAccountSnapshot[];
  systemLanguage: ResolvedLanguage;
  systemTheme: ResolvedTheme;
  themePreference: AppConfig["theme"];
  traySupported: boolean;
  trayText: AppConfig["trayText"];
  trayShowTokenRate: boolean;
  trayWidgets: TrayWidgetConfig[];
  updateConfig: (mutator: (config: AppConfig) => AppConfig) => void;
}) {
  return (
    <SettingsLayout
      copy={copy}
      initialPage={initialPage}
      onPageChange={onPageChange}
      onClose={onClose}
      renderPage={(activePage) => {
        if (activePage === "appearance") return <AppearanceSettings />;
        if (activePage === "general") {
          return (
            <GeneralSettingsPage
              appInfo={appInfo}
              config={config}
              copy={copy}
              languagePreference={languagePreference}
              launchAtLogin={launchAtLogin}
              launchAtLoginSupported={appInfo.launchAtLoginSupported}
              onChangeLanguage={onChangeLanguage}
              onChangeLaunchAtLogin={onChangeLaunchAtLogin}
              onChangeProxy={onChangeProxy}
              onChangeTheme={onChangeTheme}
              proxy={proxy}
              systemLanguage={systemLanguage}
              systemTheme={systemTheme}
              themePreference={themePreference}
              updateConfig={updateConfig}
            />
          );
        }
        if (activePage === "tray") {
          return (
            <TraySettingsPage
              copy={copy}
              onChangeTrayText={onChangeTrayText}
              onChangeTrayShowTokenRate={onChangeTrayShowTokenRate}
              onChangeTrayWidgets={onChangeTrayWidgets}
              providerAccountSnapshots={providerAccountSnapshots}
              trayText={trayText}
              trayShowTokenRate={trayShowTokenRate}
              trayWidgets={trayWidgets}
              isMac={appInfo.platform === "darwin"}
            />
          );
        }
        if (activePage === "observability") {
          return (
            <ObservabilitySettingsPage
              copy={copy}
              observability={observability}
              onChange={onChangeObservability}
            />
          );
        }
        if (agentClawEnabled && activePage === "bots") {
          return (
            <BotSettingsPage
              addRequestKey={botAddRequestKey}
              botConfigs={botConfigs}
              copy={copy}
              onChange={onChangeBotConfigs}
              profiles={profiles}
            />
          );
        }
        return null;
      }}
      traySupported={traySupported}
    />
  );
}

function SettingsLayout({
  copy,
  initialPage,
  onPageChange,
  onClose,
  renderPage,
  traySupported
}: {
  copy: AppCopy;
  initialPage: SettingsPageId;
  onPageChange?: (page: SettingsPageId) => void;
  onClose: () => void;
  renderPage: (activePage: SettingsPageId) => ReactNode;
  traySupported: boolean;
}) {
  const [activePage, setLocalPage] = useState<SettingsPageId>(initialPage);
  function setActivePage(page: SettingsPageId) {
    setLocalPage(page);
    onPageChange?.(page);
  }
  const visiblePage = activePage === "tray" && !traySupported ? "general" : activePage;
  const sidebarRef = useRef<HTMLElement>(null);
  const sidebarIndicator = useSlidingIndicator(sidebarRef, '[data-sliding-item="true"][aria-current="page"]', visiblePage);

  useEffect(() => {
    setLocalPage(initialPage);
  }, [initialPage]);

  return (
    <Dialog onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-ui-settings="" className="h-[min(700px,calc(100dvh-2rem))] max-w-[1040px] bg-sidebar">
        <DialogHeader className="h-12 px-4 py-0">
          <DialogTitle className="text-[13px] font-medium text-muted-foreground">{copy.settings.title}</DialogTitle>
          <Button aria-label={copy.settings.close} onClick={onClose} size="iconSm" title={copy.settings.close} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>

        <DialogBody className="flex overflow-hidden p-0 max-[640px]:flex-col">
          <div className="hidden shrink-0 px-2 pb-2 max-[640px]:block">
            <Select
              aria-label={copy.settings.title}
              onChange={(event) => setActivePage(event.target.value as SettingsPageId)}
              options={[
                { label: copy.settings.general, value: "general" },
                { label: copy.settings.appearance, value: "appearance" },
                { label: copy.settings.observability, value: "observability" },
                ...(agentClawEnabled ? [{ label: copy.settings.bots, value: "bots" }] : []),
                ...(traySupported ? [{ label: copy.settings.tray, value: "tray" }] : [])
              ]}
              value={visiblePage}
            />
          </div>
          <aside
            className="relative flex w-[192px] shrink-0 flex-col overflow-y-auto p-2 max-[640px]:hidden"
            data-sliding-ready={sidebarIndicator.ready ? "true" : undefined}
            ref={sidebarRef}
          >
            {sidebarIndicator.ready && sidebarIndicator.indicatorStyle ? (
              <span
                aria-hidden="true"
                className="ui-sliding-pill rounded-md bg-sidebar-active"
                data-animate={sidebarIndicator.animate ? "true" : undefined}
                style={sidebarIndicator.indicatorStyle}
              />
            ) : null}
            <SettingsPageButton
              active={visiblePage === "general"}
              icon={Settings}
              label={copy.settings.general}
              onClick={() => setActivePage("general")}
            />
            <SettingsPageButton
              active={visiblePage === "appearance"}
              className="mt-1"
              icon={Palette}
              label={copy.settings.appearance}
              onClick={() => setActivePage("appearance")}
            />
            <SettingsPageButton
              active={visiblePage === "observability"}
              className="mt-1"
              icon={Activity}
              label={copy.settings.observability}
              onClick={() => setActivePage("observability")}
            />
            {agentClawEnabled && <SettingsPageButton
              active={visiblePage === "bots"}
              className="mt-1"
              icon={Boxes}
              label={copy.settings.bots}
              onClick={() => setActivePage("bots")}
            />}
            {traySupported ? (
              <SettingsPageButton
                active={visiblePage === "tray"}
                className="mt-1"
                icon={Gauge}
                label={copy.settings.tray}
                onClick={() => setActivePage("tray")}
              />
            ) : null}
          </aside>

          <section className="mb-2 mr-2 min-h-0 min-w-0 flex-1 overflow-auto rounded-xl bg-background p-5 ring-1 ring-border-subtle max-[640px]:ml-2 max-[640px]:p-3">
            <div className="ui-view-enter" key={visiblePage}>
              {renderPage(visiblePage)}
            </div>
          </section>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function SettingsPageButton({
  active,
  className,
  icon: Icon,
  label,
  onClick
}: {
  active: boolean;
  className?: string;
  icon: typeof Palette;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      className={cn(
        "group relative z-[1] flex h-8 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] font-medium outline-none transition-[background-color,color,transform] duration-(--ui-duration-feedback) focus-visible:ring-2 focus-visible:ring-ring/35",
        active
          ? "bg-sidebar-active text-foreground"
          : "text-muted-foreground hover:bg-sidebar-active/60 hover:text-foreground",
        className
      )}
      aria-current={active ? "page" : undefined}
      data-sliding-item="true"
      onPointerDown={(event) => {
        if (event.button === 0) {
          onClick();
        }
      }}
      onClick={onClick}
      type="button"
      unstyled
    >
      <Icon className={cn("h-4 w-4 shrink-0", active ? "text-foreground" : "text-muted-foreground/85 group-hover:text-foreground")} strokeWidth={active ? 2 : 1.75} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Button>
  );
}

function GeneralSettingsPage({
  appInfo,
  config,
  copy,
  languagePreference,
  launchAtLogin,
  launchAtLoginSupported,
  onChangeLanguage,
  onChangeLaunchAtLogin,
  onChangeProxy,
  onChangeTheme,
  proxy,
  systemLanguage,
  systemTheme,
  themePreference,
  updateConfig
}: {
  appInfo: AppInfo;
  config: AppConfig;
  copy: AppCopy;
  languagePreference: AppLanguagePreference;
  launchAtLogin: boolean;
  launchAtLoginSupported: boolean;
  onChangeLanguage: (value: string) => void;
  onChangeLaunchAtLogin: (checked: boolean) => void;
  onChangeProxy: (patch: Partial<AppConfig["proxy"]>) => void;
  onChangeTheme: (value: string) => void;
  proxy: AppConfig["proxy"];
  systemLanguage: ResolvedLanguage;
  systemTheme: ResolvedTheme;
  themePreference: AppConfig["theme"];
  updateConfig: (mutator: (config: AppConfig) => AppConfig) => void;
}) {
  const themeOptions = [
    { label: formatSystemOption(copy.settings.themeSystem, themeDisplayName(systemTheme, copy)), value: "system" },
    { label: copy.settings.themeLight, value: "light" },
    { label: copy.settings.themeDark, value: "dark" }
  ];
  const languageOptions = [
    { label: formatSystemOption(copy.settings.languageSystem, languageDisplayName(systemLanguage, copy)), value: "system" },
    { label: copy.settings.languageChinese, value: "zh" },
    { label: copy.settings.languageEnglish, value: "en" }
  ];

  return (
    <div className={cn(settingsPageContentWidthClassName, "grid grid-cols-1 gap-5")}>
      <h3 className="text-[15px] font-semibold text-foreground">{copy.settings.general}</h3>
      <div className="grid grid-cols-1 gap-3 rounded-md border bg-background p-4 sm:grid-cols-2">
        <Field label={copy.settings.theme}>
          <SelectControl onChange={onChangeTheme} options={themeOptions} value={themePreference} />
        </Field>
        <Field label={copy.settings.language}>
          <SelectControl onChange={onChangeLanguage} options={languageOptions} value={languagePreference} />
        </Field>
      </div>
      <ServerSettingsSection config={config} copy={copy} updateConfig={updateConfig} />
      {launchAtLoginSupported ? (
        <SettingsSwitchRow
          checked={launchAtLogin}
          description={copy.settings.launchAtLoginDescription}
          icon={Power}
          label={copy.settings.launchAtLogin}
          onChange={onChangeLaunchAtLogin}
        />
      ) : null}
      <ProxySettingsSection copy={copy} onChange={onChangeProxy} proxy={proxy} />
      {appInfo.desktop && appInfo.cliPath && <DesktopCliSettings cliPath={appInfo.cliPath} windows={appInfo.platform === "win32"} />}
      <DataSettingsSection appInfo={appInfo} copy={copy} />
    </div>
  );
}

function DesktopCliSettings({ cliPath, windows }: { cliPath: string; windows: boolean }) {
  const t = useAppText();
  const [copied, setCopied] = useState(false);
  const command = windows ? "& '" + cliPath.replaceAll("'", "''") + "'" : "'" + cliPath.replaceAll("'", "'\\''") + "'";
  const prompt = [
    t("Use miwu on this computer. Start by running this command to discover available command groups:"),
    windows ? "PowerShell:" : "",
    command + " help --json",
    "",
    t("1. If I haven’t specified a task, briefly summarize what miwu can do and ask what I need. Leave settings unchanged."),
    t("2. Reuse the executable path above. Choose only the relevant group from groups. Replace help --json with help <group> --json, then help <group> <action> --json to check arguments and data.schema. For example, use help agent --json, then help agent add --json. Skip the full catalog."),
    t("3. For desktop tasks, start with help desktop --json, then help desktop <topic> --json. Check help rpc <method> --json only if you need that method."),
    t("4. Inspect relevant state, then perform only the requested task. Preview changes with --dry-run when supported. Keep secrets hidden. Read back the result and report what changed."),
  ].join("\n");
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <section className="min-w-0 rounded-md border bg-background px-5 py-5">
      <h4 className="text-base font-semibold tracking-tight text-foreground">{t("Let AI use miwu")}</h4>
      <Button
        className="mt-4 h-9 gap-2.5 rounded-full border border-input bg-transparent pl-3 pr-4 shadow-none hover:bg-muted"
        onClick={() => void copyTextToClipboard(prompt).then(() => setCopied(true))}
        variant="outline"
      >
        <span aria-hidden="true" className="flex items-center gap-1">
          {(["claude-desktop", "codex", "cursor-local", "copilot"] as const).map(agent => (
            <img
              key={agent}
              alt=""
              className={cn("size-[18px] object-contain", (agent === "cursor-local" || agent === "copilot") && "dark:invert")}
              src={profileAgentLogoUrl(agent)}
            />
          ))}
        </span>
        <span aria-live="polite">{t(copied ? "Copied" : "Copy prompt")}</span>
      </Button>
      <details className="group mt-3">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-[12px] font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
          {t("Preview prompt")}
          <ChevronRight aria-hidden="true" className="size-3.5 transition-transform group-open:rotate-90" />
        </summary>
        <pre className="mt-2 select-text whitespace-pre-wrap rounded bg-muted p-3 font-sans text-[12px] leading-5 text-foreground [overflow-wrap:anywhere]">{prompt}</pre>
      </details>
    </section>
  );
}

function ServerSettingsSection({
  config,
  copy,
  updateConfig
}: {
  config: AppConfig;
  copy: AppCopy;
  updateConfig: (mutator: (config: AppConfig) => AppConfig) => void;
}) {
  const t = (value: string) => copy.text[value] ?? value;
  const [hostDraft, setHostDraft] = useState(config.HOST);
  const [portDraft, setPortDraft] = useState(String(config.PORT));

  useEffect(() => {
    setHostDraft(config.HOST);
  }, [config.HOST]);

  useEffect(() => {
    setPortDraft(String(config.PORT));
  }, [config.PORT]);

  const trimmedHost = hostDraft.trim();
  const parsedPort = Number(portDraft.trim());
  const portValid = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535;
  const hostValid = trimmedHost.length > 0;
  const dirty = trimmedHost !== config.HOST.trim() || (portValid && parsedPort !== config.PORT) || portDraft.trim() !== String(config.PORT);
  const canApply = dirty && hostValid && portValid;

  function applyServerSettings() {
    if (!canApply) {
      return;
    }
    updateConfig((next) => ({
      ...next,
      HOST: trimmedHost,
      PORT: parsedPort,
      gateway: { ...next.gateway, host: trimmedHost, port: parsedPort },
      routerEndpoint: endpointFromHostPort(trimmedHost, parsedPort)
    }));
  }

  return (
    <section className="grid grid-cols-1 gap-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[13px] font-semibold text-foreground">{t("Server")}</h4>
        {dirty ? (
          <Button disabled={!canApply} onClick={applyServerSettings} size="sm" type="button">
            {t("Apply")}
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-3 rounded-md border border-border/70 bg-card/70 p-3 md:grid-cols-2">
        <Field label={t("Host")}>
          <Input
            onChange={(event) => setHostDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyServerSettings();
              }
            }}
            value={hostDraft}
          />
        </Field>
        <Field label={t("Port")}>
          <Input
            max={65535}
            min={1}
            onChange={(event) => setPortDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyServerSettings();
              }
            }}
            type="number"
            value={portDraft}
          />
        </Field>
        {!hostValid || !portValid ? (
          <div className="text-[11px] text-destructive md:col-span-2">
            {!hostValid ? t("Host is required.") : t("Port must be between 1 and 65535.")}
          </div>
        ) : dirty ? (
          <div className="text-[11px] text-muted-foreground md:col-span-2">
            {t("Click Apply to save host and port changes.")}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ProxySettingsSection({
  copy,
  onChange,
  proxy
}: {
  copy: AppCopy;
  onChange: (patch: Partial<AppConfig["proxy"]>) => void;
  proxy: AppConfig["proxy"];
}) {
  const t = (value: string) => copy.text[value] ?? value;
  const upstream = normalizeProxyUpstreamConfig(proxy.upstream);
  const modeOptions = [
    { label: t("Do not use proxy"), value: "none" },
    { label: t("Use system proxy"), value: "system" },
    { label: t("Use custom proxy"), value: "custom" }
  ];

  const patchUpstream = (patch: Partial<AppConfig["proxy"]["upstream"]>) => {
    onChange({
      upstream: normalizeProxyUpstreamConfig({
        ...upstream,
        ...patch,
        custom: {
          ...upstream.custom,
          ...(patch.custom ?? {})
        }
      })
    });
  };
  const patchCustom = (custom: Partial<AppConfig["proxy"]["upstream"]["custom"]>) => {
    patchUpstream({
      custom: {
        ...upstream.custom,
        ...custom
      }
    });
  };

  return (
    <section className="grid grid-cols-1 gap-3">
      <h4 className="text-[13px] font-semibold text-foreground">{copy.settings.proxy}</h4>
      <div className="grid grid-cols-1 gap-3 rounded-md border border-border/70 bg-card/70 p-3 md:grid-cols-2">
        <Field className="md:col-span-2" label={t("Proxy source")}>
          <SelectControl
            onChange={(mode) => patchUpstream({ mode: mode as AppConfig["proxy"]["upstream"]["mode"] })}
            options={modeOptions}
            value={upstream.mode}
          />
        </Field>

        {upstream.mode === "custom" ? (
          <>
            <Field label={t("Proxy server")}>
              <Input
                onChange={(event) => patchCustom({ server: event.target.value })}
                placeholder="127.0.0.1"
                value={upstream.custom.server}
              />
            </Field>
            <Field label={t("Port")}>
              <Input
                max={65535}
                min={1}
                onChange={(event) => {
                  const port = Number(event.target.value);
                  if (Number.isFinite(port)) {
                    patchCustom({ port });
                  }
                }}
                type="number"
                value={String(upstream.custom.port)}
              />
            </Field>
            <Field label={t("Username")}>
              <Input
                autoComplete="off"
                onChange={(event) => patchCustom({ username: event.target.value })}
                value={upstream.custom.username}
              />
            </Field>
            <Field label={t("Password")}>
              <Input
                autoComplete="new-password"
                onChange={(event) => patchCustom({ password: event.target.value })}
                type="password"
                value={upstream.custom.password}
              />
            </Field>
          </>
        ) : null}
      </div>
    </section>
  );
}

function ObservabilitySettingsPage({
  copy,
  observability,
  onChange
}: {
  copy: AppCopy;
  observability: AppConfig["observability"];
  onChange: (patch: Partial<AppConfig["observability"]>) => void;
}) {
  const days = observability.requestLogRetentionDays ?? 1;
  const durations = [...new Set([1, 3, 7, 14, 30, days])].sort((a, b) => a - b);
  return (
    <div className={cn(settingsPageContentWidthClassName, "grid grid-cols-1 gap-5")}>
      <h3 className="text-[15px] font-semibold text-foreground">{copy.settings.observability}</h3>
      <div className="grid grid-cols-1 gap-3">
        <SettingsSwitchRow
          checked={observability.requestLogs}
          description={copy.settings.requestLogsDescription}
          icon={Database}
          label={copy.settings.requestLogs}
          onChange={(requestLogs) => onChange({ requestLogs })}
        />
        <label className="grid gap-2 rounded-md border bg-muted/20 p-3 text-sm">
          {copy.settings.requestLogRetention}
          <Select
            value={String(days)}
            options={durations.map(value => ({
              value: String(value),
              label: copy.settings.retentionDays(value)
            }))}
            onChange={event => onChange({ requestLogRetentionDays: Number(event.target.value) })}
          />
        </label>
        {observability.requestLogs && <label className="grid gap-2 rounded-md border bg-muted/20 p-3 text-sm">
          {copy.text["Request and response bodies"] ?? "Request and response bodies"}
          <Select value={observability.requestLogBodyCapture ?? "none"}
            options={([["none", "Metadata only"], ["errors", "Errors only"], ["all", "All requests"]] as const)
              .map(([value, key]) => ({ value, label: copy.text[key] ?? key }))}
            onChange={event => onChange({ requestLogBodyCapture: event.target.value as "none" | "errors" | "all" })} />
          <span className="text-xs text-muted-foreground">{copy.text["Bodies may contain private data."] ?? "Bodies may contain private data."}</span>
        </label>}
      </div>
    </div>
  );
}

function DataSettingsSection({
  appInfo,
  copy
}: {
  appInfo: AppInfo;
  copy: AppCopy;
}) {
  const t = (value: string) => copy.text[value] ?? value;
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [exportedFile, setExportedFile] = useState("");

  async function exportData() {
    if (exporting) {
      return;
    }
    if (!window.miwu?.exportData) {
      setError(t("Data export is only available in the Electron app."));
      return;
    }
    setExporting(true);
    setError("");
    setExportedFile("");
    try {
      const result = await window.miwu.exportData();
      if (!result.canceled) {
        setExportedFile(result.file || "");
      }
    } catch (exportError) {
      setError(formatAppError(copy, exportError));
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="grid grid-cols-1 gap-3">
      <div className="min-w-0">
        <h4 className="text-[13px] font-semibold text-foreground">{copy.settings.data}</h4>
      </div>

      <div className="grid gap-2 rounded-md border bg-background p-3">
        <DataPathRow label={t("Config database")} value={appInfo.configDbFile} />
        <DataPathRow label={t("Request log database")} value={appInfo.requestLogsDbFile} />
        <DataPathRow label={t("Usage database")} value={appInfo.usageDbFile} />
      </div>

      <div className="rounded-md border bg-muted/20 px-3 py-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Database className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-foreground">{t("Export data")}</div>
            <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
              {t("Export current configuration and SQLite data into a single JSON backup file. The export contains API keys and should be stored securely.")}
            </div>
          </div>
          <Button disabled={exporting} onClick={exportData} size="sm" type="button">
            {exporting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
            {exporting ? t("Exporting") : t("Export")}
          </Button>
        </div>
        {exportedFile ? (
          <div className="mt-3 rounded-md border border-success/25 bg-success/10 px-3 py-2 text-[11px] text-success">
            <span className="font-medium">{t("Exported")}:</span> <span className="break-all">{exportedFile}</span>
          </div>
        ) : null}
        {error ? (
          <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
            {error}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function DataPathRow({
  label,
  value
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="grid min-w-0 gap-1 rounded-md bg-muted/20 px-2 py-2 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-center">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className="min-w-0 break-all font-mono text-[11px] text-foreground">{value}</div>
    </div>
  );
}

function BotSettingsPage({
  addRequestKey = 0,
  botConfigs,
  copy,
  onChange,
  profiles
}: {
  addRequestKey?: number;
  botConfigs: BotGatewaySavedConfig[];
  copy: AppCopy;
  onChange: (configs: BotGatewaySavedConfig[]) => void;
  profiles: ProfileConfig[];
}) {
  const t = (value: string) => copy.text[value] ?? value;
  const [editor, setEditor] = useState<{ config?: BotGatewaySavedConfig; mode: "add" | "edit" }>();
  const [deleteTarget, setDeleteTarget] = useState<BotGatewaySavedConfig>();
  const lastAddRequestKey = useRef(0);

  useEffect(() => {
    if (addRequestKey === lastAddRequestKey.current) {
      return;
    }
    lastAddRequestKey.current = addRequestKey;
    setEditor({ mode: "add" });
  }, [addRequestKey]);

  function saveBotConfig(config: BotGatewaySavedConfig) {
    const exists = botConfigs.some((item) => item.id === config.id);
    onChange(exists
      ? botConfigs.map((item) => item.id === config.id ? config : item)
      : [...botConfigs, config]);
    setEditor(undefined);
  }

  function removeBotConfig(config: BotGatewaySavedConfig) {
    if (botConfigUsageProfiles(config, profiles).length > 0) {
      return;
    }
    onChange(botConfigs.filter((item) => item.id !== config.id));
    setDeleteTarget(undefined);
  }

  return (
    <div className={cn(settingsPageContentWidthClassName, "grid grid-cols-1 gap-5")}>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-foreground">{copy.settings.bots}</h3>
          <div className="mt-1 text-[12px] text-muted-foreground">{t("Manage bots used by agent profiles.")}</div>
        </div>
        <Button onClick={() => setEditor({ mode: "add" })} size="sm" type="button">
          {t("Add bot")}
        </Button>
      </div>

      <div className="grid gap-2">
        {botConfigs.length === 0 ? (
          <div className="rounded-md border border-dashed bg-muted/20 px-3 py-8 text-center text-[12px] text-muted-foreground">
            {t("No bots configured")}
          </div>
        ) : null}
        {botConfigs.map((config) => {
          const usedByProfiles = botConfigUsageProfiles(config, profiles);
          return (
            <div className="flex min-w-0 items-center justify-between gap-3 rounded-md border bg-background px-3 py-2.5" key={config.id}>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold text-foreground">{config.name}</div>
                <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {t(botGatewayPlatformLabel(config.botGateway.platform))}
                  {config.botGateway.authType ? ` / ${t(authMethodLabel(config.botGateway.platform, config.botGateway.authType))}` : ""}
                  {usedByProfiles.length > 0 ? ` · ${botUsageCountLabel(usedByProfiles.length, t)}` : ""}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button onClick={() => setEditor({ config, mode: "edit" })} size="sm" type="button" variant="outline">
                  {t("Edit")}
                </Button>
                <Button onClick={() => setDeleteTarget(config)} size="sm" type="button" variant="outline">
                  {t("Delete")}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {editor ? (
        <BotConfigDialog
          botConfigs={botConfigs}
          config={editor.config}
          copy={copy}
          mode={editor.mode}
          onClose={() => setEditor(undefined)}
          onSave={saveBotConfig}
        />
      ) : null}
      {deleteTarget ? (
        <DeleteBotDialog
          config={deleteTarget}
          copy={copy}
          onClose={() => setDeleteTarget(undefined)}
          onConfirm={() => removeBotConfig(deleteTarget)}
          usedByProfiles={botConfigUsageProfiles(deleteTarget, profiles)}
        />
      ) : null}
    </div>
  );
}

function botConfigUsageProfiles(config: BotGatewaySavedConfig, profiles: ProfileConfig[]): ProfileConfig[] {
  return profiles.filter((profile) => profile.botConfigId === config.id);
}

function botUsageProfileLabel(profile: ProfileConfig, t: (value: string) => string): string {
  const agent = t(profileAgentLabel(profile.agent));
  const name = profile.name.trim();
  return name && name !== agent ? `${agent} / ${name}` : agent;
}

function botUsageCountLabel(count: number, t: (value: string) => string): string {
  return t("{count} agent profiles use this bot").replace("{count}", String(count));
}

function DeleteBotDialog({
  config,
  copy,
  onClose,
  onConfirm,
  usedByProfiles
}: {
  config: BotGatewaySavedConfig;
  copy: AppCopy;
  onClose: () => void;
  onConfirm: () => void;
  usedByProfiles: ProfileConfig[];
}) {
  const t = (value: string) => copy.text[value] ?? value;
  const isBlocked = usedByProfiles.length > 0;
  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open>
      <DialogContent size="md">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Delete bot")}</DialogTitle>
          </div>
          <Button aria-label={copy.settings.close} onClick={onClose} size="iconSm" title={copy.settings.close} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <p className={cn("text-[13px] leading-relaxed", isBlocked ? "text-destructive" : "text-foreground")}>
            {isBlocked ? t("This bot is being used by the following agents and cannot be deleted.") : t("Delete this bot?")}
          </p>
          <div className="space-y-1.5 rounded-lg bg-muted/55 px-3.5 py-2.5 text-[12px] text-muted-foreground">
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Name")}</span>
              <span className="min-w-0 truncate font-medium text-foreground" title={config.name}>{config.name}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Platform")}</span>
              <span className="min-w-0 truncate text-foreground">{t(botGatewayPlatformLabel(config.botGateway.platform))}</span>
            </div>
            {isBlocked ? (
              <div className="space-y-1 pt-1.5">
                {usedByProfiles.map((profile) => (
                  <div className="truncate rounded-md bg-background/80 px-2.5 py-1 text-[11px] font-medium text-foreground" key={profile.id} title={botUsageProfileLabel(profile, t)}>
                    {botUsageProfileLabel(profile, t)}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          {!isBlocked ? (
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {t("After deletion, this bot data cannot be recovered.")}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          {isBlocked ? (
            <Button onClick={onClose} type="button">
              {copy.settings.close}
            </Button>
          ) : (
            <>
              <Button onClick={onClose} type="button" variant="outline">
                {t("Cancel")}
              </Button>
              <Button onClick={onConfirm} type="button" variant="destructive">
                <Trash2 className="h-3.5 w-3.5" />
                {t("Delete")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type BotQrDisplay =
  | { kind: "empty"; src: "" }
  | { kind: "image"; src: string }
  | { kind: "window"; src: string };

type BotQrLoginState = {
  display: BotQrDisplay;
  error: string;
  loading: boolean;
  message: string;
  savedConfig?: BotGatewaySavedConfig;
  start?: BotGatewayQrLoginStartResult;
  status: string;
  wait?: BotGatewayQrLoginWaitResult;
};

function BotConfigDialog({
  botConfigs,
  config,
  copy,
  mode,
  onClose,
  onSave
}: {
  botConfigs: BotGatewaySavedConfig[];
  config?: BotGatewaySavedConfig;
  copy: AppCopy;
  mode: "add" | "edit";
  onClose: () => void;
  onSave: (config: BotGatewaySavedConfig) => void;
}) {
  const t = (value: string) => copy.text[value] ?? value;
  const [draft, setDraft] = useState<BotGatewayConfigDraft>(() => createBotGatewayConfigDraft(config));
  const [error, setError] = useState("");
  const [qrLogin, setQrLogin] = useState<BotQrLoginState>(() => emptyBotQrLoginState());
  const [saving, setSaving] = useState(false);
  const qrMountedRef = useRef(false);
  const qrStartGenerationRef = useRef(0);
  const qrSessionRef = useRef("");
  const platform = normalizeBotGatewayPlatform(draft.botPlatform);
  const authType = normalizeBotGatewayAuthType(platform, draft.botAuthType);
  const authSpecs = botGatewayAuthSpecsForPlatform(platform);
  const authFields = botGatewayFieldsForAuth(platform, authType);
  const platformOptions = botGatewayPlatformOptions.map((option) => ({ ...option, label: t(option.label) }));
  const authOptions = authSpecs.map((option) => ({ label: t(option.label), value: option.value }));
  const qrLoginSupported = platform === "weixin-ilink" && authType === "qr_login";
  const streamRepliesSupported = platform !== "weixin-ilink";
  const busy = saving || qrLogin.loading;
  const shouldCompleteQrLoginOnSave = qrLoginSupported && !canReuseExistingQrConfig();

  function update(patch: Partial<BotGatewayConfigDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  }

  function updatePlatform(value: string) {
    const nextPlatform = normalizeBotGatewayPlatform(value);
    const nextAuthType = botGatewayDefaultAuthType(nextPlatform);
    update({
      botAuthFields: botGatewayPickAuthFields(draft.botAuthFields, nextPlatform, nextAuthType),
      botAuthType: nextAuthType,
      botPlatform: nextPlatform,
      ...(nextPlatform === "weixin-ilink" ? { botStreamReplies: false } : {})
    });
  }

  function updateAuthType(value: string) {
    const nextAuthType = normalizeBotGatewayAuthType(platform, value);
    update({
      botAuthFields: botGatewayPickAuthFields(draft.botAuthFields, platform, nextAuthType),
      botAuthType: nextAuthType
    });
  }

  async function save() {
    if (busy) {
      return;
    }
    if (!isBotGatewayConfigDraftSubmittable(draft)) {
      setError(t("Bot name, platform, and required authentication fields are required."));
      return;
    }
    const saved = botGatewaySavedConfigFromDraft(draft, botConfigs, config ?? qrLogin.savedConfig);
    if (shouldCompleteQrLoginOnSave) {
      await saveWithQrLogin(saved);
      return;
    }
    onSave(configWithQrLoginResult(saved, qrLogin.start));
  }

  function canReuseExistingQrConfig(): boolean {
    const bot = config?.botGateway;
    return Boolean(
      bot &&
      bot.platform === platform &&
      bot.authType === authType &&
      bot.integrationId?.trim() &&
      bot.stateDir?.trim()
    );
  }

  function configWithQrLoginResult(
    saved: BotGatewaySavedConfig,
    start?: BotGatewayQrLoginStartResult,
    wait?: BotGatewayQrLoginWaitResult
  ): BotGatewaySavedConfig {
    if (!start || saved.botGateway.platform !== "weixin-ilink") {
      return saved;
    }
    return {
      ...saved,
      botGateway: {
        ...saved.botGateway,
        integrationId: wait?.integrationId || start.integrationId,
        stateDir: wait?.stateDir || start.stateDir,
        tenantId: wait?.tenantId || start.tenantId
      }
    };
  }

  async function cancelQrSession(sessionId = qrSessionRef.current) {
    const normalized = sessionId.trim();
    if (!normalized) {
      return;
    }
    qrSessionRef.current = "";
    await closeQrWindow(normalized);
    await window.miwu?.cancelBotGatewayQrLogin?.({ sessionId: normalized }).catch(() => undefined);
  }

  async function discardQrSession(sessionId: string) {
    const normalized = sessionId.trim();
    if (!normalized) {
      return;
    }
    await window.miwu?.closeBotGatewayQrWindow?.({ sessionId: normalized }).catch(() => undefined);
    await window.miwu?.cancelBotGatewayQrLogin?.({ sessionId: normalized }).catch(() => undefined);
  }

  async function closeQrWindow(sessionId = qrSessionRef.current) {
    const normalized = sessionId.trim();
    if (!normalized) {
      return;
    }
    await window.miwu?.closeBotGatewayQrWindow?.({ sessionId: normalized }).catch(() => undefined);
  }

  async function openQrWindow(
    start: BotGatewayQrLoginStartResult,
    display: BotQrDisplay,
    waitForScan = false
  ): Promise<BotGatewayQrWindowOpenResult | undefined> {
    if (display.kind !== "window") {
      return undefined;
    }
    if (!window.miwu?.openBotGatewayQrWindow) {
      throw new Error(t("QR window is available in the Electron app."));
    }
    return window.miwu.openBotGatewayQrWindow({
      scanTimeoutMs: 5 * 60 * 1000,
      sessionId: start.sessionId,
      title: `${t("Weixin Login")} - ${draft.name.trim() || t("Bot")}`,
      url: display.src,
      waitForScan
    });
  }

  async function saveWithQrLogin(savedConfig: BotGatewaySavedConfig) {
    const generation = qrStartGenerationRef.current + 1;
    qrStartGenerationRef.current = generation;
    setSaving(true);
    setError("");
    try {
      const start = await startQrLogin(savedConfig, true, generation);
      const display = normalizeBotQrDisplay(start.qrCodeUrl);
      if (display.kind !== "window") {
        throw new Error(t("Weixin login requires a web login URL."));
      }
      const opened = await openQrWindow(start, display, true);
      if (!qrMountedRef.current || generation !== qrStartGenerationRef.current) {
        await discardQrSession(start.sessionId);
        return;
      }
      if (opened?.reason === "timeout") {
        throw new Error(t("QR scan timed out."));
      }
      if (opened?.reason === "error") {
        throw new Error(t(opened.message || "QR scan observation failed."));
      }
      if (display.kind === "window" && opened && !opened.observed) {
        throw new Error(t("QR scan observation failed."));
      }
      setQrLogin((current) => current.start?.sessionId === start.sessionId
        ? {
            ...current,
            error: "",
            loading: true,
            message: t("Weixin login window closed, confirming login status."),
            status: "scanned"
          }
        : current);
      const wait = await waitForQrLoginConfirmation(start.sessionId, generation);
      qrSessionRef.current = "";
      onSave(configWithQrLoginResult(savedConfig, start, wait));
    } catch (error) {
      if (qrMountedRef.current && generation === qrStartGenerationRef.current) {
        const message = formatAppError(copy, error);
        setError(message);
        setQrLogin((current) => ({
          ...current,
          error: message,
          loading: false,
          message: "",
          status: "failed"
        }));
        await cancelQrSession();
      }
    } finally {
      if (qrMountedRef.current && generation === qrStartGenerationRef.current) {
        setSaving(false);
      }
    }
  }

  async function startQrLogin(
    savedConfig: BotGatewaySavedConfig,
    force: boolean,
    generation: number
  ): Promise<BotGatewayQrLoginStartResult> {
    if (!window.miwu?.startBotGatewayQrLogin) {
      throw new Error(t("QR login is available in the Electron app."));
    }

    setQrLogin((current) => ({
      ...current,
      error: "",
      loading: true,
      message: t("Preparing Weixin login."),
      savedConfig,
      status: "starting"
    }));
    await cancelQrSession();
    if (!qrMountedRef.current || generation !== qrStartGenerationRef.current) {
      throw new Error(t("QR login canceled."));
    }
    const start = await window.miwu.startBotGatewayQrLogin({ config: savedConfig, force });
    if (!qrMountedRef.current || generation !== qrStartGenerationRef.current) {
      if (qrSessionRef.current !== start.sessionId) {
        await discardQrSession(start.sessionId);
      }
      throw new Error(t("QR login canceled."));
    }
    qrSessionRef.current = start.sessionId;
    const display = normalizeBotQrDisplay(start.qrCodeUrl);
    setQrLogin({
      display,
      error: "",
      loading: true,
      message: start.message || t("Scan with Weixin in the opened window."),
      savedConfig,
      start,
      status: "qr_pending"
    });
    return start;
  }

  async function waitForQrLoginConfirmation(
    sessionId: string,
    generation: number
  ): Promise<BotGatewayQrLoginWaitResult> {
    if (!window.miwu?.waitBotGatewayQrLogin) {
      throw new Error(t("QR login is available in the Electron app."));
    }
    while (qrMountedRef.current && generation === qrStartGenerationRef.current) {
      const wait = await window.miwu.waitBotGatewayQrLogin({ sessionId, timeoutMs: 5000 });
      if (!qrMountedRef.current || generation !== qrStartGenerationRef.current) {
        throw new Error(t("QR login canceled."));
      }
      setQrLogin((current) => current.start?.sessionId === sessionId
        ? {
            ...current,
            error: "",
            loading: true,
            message: wait.message || current.message,
            status: wait.status,
            wait
          }
        : current);
      if (wait.confirmed || wait.status === "confirmed") {
        return wait;
      }
      if (isTerminalBotQrLoginStatus(wait.status)) {
        throw new Error(wait.message || t(botQrLoginStatusLabel(wait.status)));
      }
    }
    throw new Error(t("QR login canceled."));
  }

  useEffect(() => {
    qrMountedRef.current = true;
    return () => {
      qrMountedRef.current = false;
      qrStartGenerationRef.current += 1;
      const sessionId = qrSessionRef.current;
      if (sessionId) {
        void window.miwu?.closeBotGatewayQrWindow?.({ sessionId }).catch(() => undefined);
        void window.miwu?.cancelBotGatewayQrLogin?.({ sessionId }).catch(() => undefined);
      }
    };
  }, []);

  function cancelAndClose() {
    qrStartGenerationRef.current += 1;
    void cancelQrSession();
    setSaving(false);
    setQrLogin(emptyBotQrLoginState());
    onClose();
  }

  return (
    <Dialog onOpenChange={(open) => !open && cancelAndClose()} open>
      <DialogContent className="max-h-[85dvh] max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{mode === "add" ? t("Add bot") : t("Edit bot")}</DialogTitle>
          <Button aria-label={copy.settings.close} onClick={cancelAndClose} size="iconSm" title={copy.settings.close} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>
        <DialogBody>
          <fieldset className="m-0 grid min-w-0 grid-cols-1 gap-3 border-0 p-0 sm:grid-cols-2" disabled={busy}>
            <Field className="sm:col-span-2" label={t("Name")}>
              <Input value={draft.name} onChange={(event) => update({ name: event.target.value })} />
            </Field>
            <Field label={t("Platform")}>
              <SelectControl onChange={updatePlatform} options={platformOptions} value={platform} />
            </Field>
            {authOptions.length > 0 ? (
              <Field label={t("Auth method")}>
                <SelectControl onChange={updateAuthType} options={authOptions} value={authType} />
              </Field>
            ) : null}
            {authFields.map((field) => (
              <Field
                key={field.key}
                label={field.required ? t(field.label) : `${t(field.label)} (${t("Optional")})`}
              >
                <Input
                  autoComplete="off"
                  placeholder={field.placeholder ?? ""}
                  type={field.type === "password" ? "password" : "text"}
                  value={draft.botAuthFields[field.key] ?? ""}
                  onChange={(event) => update({
                    botAuthFields: {
                      ...draft.botAuthFields,
                      [field.key]: event.target.value
                    }
                  })}
                />
              </Field>
            ))}
            <Field label={t("Bot language")}>
              <SelectControl
                onChange={(value) => update({ botLanguage: value as BotGatewayConfigDraft["botLanguage"] })}
                options={[
                  { label: t("Automatic"), value: "auto" },
                  { label: "English", value: "en" },
                  { label: "简体中文", value: "zh-CN" }
                ]}
                value={draft.botLanguage}
              />
            </Field>
            <Field label={t("Maximum turn time (minutes)")}>
              <Input min="1" max="60" type="number" value={draft.botMaxTurnMinutes} onChange={(event) => update({ botMaxTurnMinutes: event.target.value })} />
            </Field>
            <Field label={t("Session idle reset (minutes, 0 disables)")}>
              <Input min="0" max="43200" type="number" value={draft.botSessionIdleMinutes} onChange={(event) => update({ botSessionIdleMinutes: event.target.value })} />
            </Field>
            <Field label={t("Long message chunk size")}>
              <Input min="500" max="20000" type="number" value={draft.botMessageChunkChars} onChange={(event) => update({ botMessageChunkChars: event.target.value })} />
            </Field>
            <Field label={t("Maximum attachment size (MB)")}>
              <Input min="1" max="100" type="number" value={draft.botMaxAttachmentMb} onChange={(event) => update({ botMaxAttachmentMb: event.target.value })} />
            </Field>
            {streamRepliesSupported ? (
              <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                <span className="text-[12px] font-medium">{t("Stream replies and progress")}</span>
                <Switch checked={draft.botStreamReplies} onCheckedChange={(checked) => update({ botStreamReplies: checked })} />
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
              <span className="text-[12px] font-medium">{t("Send and receive attachments")}</span>
              <Switch checked={draft.botMediaEnabled} onCheckedChange={(checked) => update({ botMediaEnabled: checked })} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
              <div>
                <div className="text-[12px] font-medium">{t("Allow Agent shell tools")}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{t("Controls Agent tool permission; it does not add a Bot shell command.")}</div>
              </div>
              <Switch checked={draft.botShellEnabled} onCheckedChange={(checked) => update({ botShellEnabled: checked })} />
            </div>
          </fieldset>
          {qrLogin.status !== "idle" && qrLogin.status !== "failed" ? (
            <div className="mt-3 flex flex-col gap-2 rounded-md border border-primary/25 bg-primary/5 px-3 py-2.5 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium text-foreground">
                  {qrLogin.loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin text-primary" /> : null}
                  <span>{t(botQrLoginStatusLabel(qrLogin.status))}</span>
                </div>
                {qrLogin.display.kind === "window" && qrLogin.start ? (
                  <Button
                    onClick={() => void openQrWindow(qrLogin.start!, qrLogin.display, false)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t("Reopen QR window")}
                  </Button>
                ) : null}
              </div>
              {qrLogin.message ? (
                <div className="text-[11px] leading-4 text-muted-foreground">{qrLogin.message}</div>
              ) : null}
              {qrLogin.display.kind === "image" && qrLogin.display.src ? (
                <img
                  alt={t("Weixin Login")}
                  className="mx-auto mt-1 h-44 w-44 rounded-md border bg-white p-1.5 object-contain"
                  src={qrLogin.display.src}
                />
              ) : null}
            </div>
          ) : null}
          {error ? (
            <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
              {error}
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button onClick={cancelAndClose} type="button" variant="outline">{t("Cancel")}</Button>
          <Button disabled={busy} onClick={() => void save()} type="button">
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
            {t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function emptyBotQrLoginState(): BotQrLoginState {
  return {
    display: { kind: "empty", src: "" },
    error: "",
    loading: false,
    message: "",
    status: "idle"
  };
}

function normalizeBotQrDisplay(raw: string): BotQrDisplay {
  const value = raw.trim();
  if (!value) {
    return { kind: "empty", src: "" };
  }
  if (value.startsWith("http://") || value.startsWith("https://")) {
    return { kind: "window", src: value };
  }
  if (value.startsWith("data:")) {
    return { kind: "image", src: value };
  }
  if (value.startsWith("<svg")) {
    return { kind: "image", src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(value)}` };
  }
  return { kind: "image", src: `data:image/png;base64,${value}` };
}

function isTerminalBotQrLoginStatus(status: string): boolean {
  return ["already_bound", "confirmed", "expired", "failed"].includes(status);
}

function botQrLoginStatusLabel(status: string): string {
  switch (status) {
    case "starting":
      return "Waiting for QR code";
    case "qr_pending":
    case "pending":
      return "Waiting for scan";
    case "scanned":
      return "Scanned, confirm on phone";
    case "needs_verification":
      return "Verification required";
    case "confirmed":
      return "Connected";
    case "expired":
      return "QR code expired";
    case "already_bound":
      return "Already connected";
    case "failed":
      return "QR login failed";
    default:
      return "Waiting for QR code";
  }
}

function authMethodLabel(platform: string, authType: string): string {
  const normalized = normalizeBotGatewayAuthType(platform, authType);
  return botGatewayAuthSpecsForPlatform(platform).find((option) => option.value === normalized)?.label ?? normalized;
}


const TRAY_MODULE_META: Record<TrayWidgetType, { description: string; label: string }> = {
  "source-tabs": { description: "Quick provider filter tabs at the top.", label: "Provider tabs" },
  header: { description: "Title, last updated time, and range switcher.", label: "Overview header" },
  "live-rate": { description: "Real-time tok/s waveform and active stream count.", label: "Live stream" },
  account: { description: "Remaining quotas, reset credits, and account balances.", label: "Account balance" },
  "health-pulse": { description: "Uptime pulse strip showing errors and latency by bucket.", label: "Health pulse" },
  stats: { description: "2×2 summary of tokens, requests, cost, and success rate.", label: "Key metrics" },
  "token-flow": { description: "Interactive trend chart with Tokens / Requests / Cost switch.", label: "Token flow" },
  "request-heatmap": { description: "Model or provider failure-rate & volume matrix over time.", label: "Request heatmap" },
  "model-performance": { description: "Latency vs cost per 1K requests bubble quadrant.", label: "Model performance" },
  "route-flow": { description: "Interactive Client → Provider → Model Sankey flow.", label: "Route flow" },
  activity: { description: "30-week token activity heatmap and streaks.", label: "Activity calendar" },
  "token-mix": { description: "Input, output, and cache breakdown.", label: "Token mix" },
  rings: { description: "Radial tick gauges for success rate and cache ratio.", label: "Circular metrics" },
  "model-share": { description: "Top models ranked by token share.", label: "Model share" }
};

function TrayTextRow({ item, label, hint, children, onMove }: {
  item: TrayTextItem;
  label: string;
  hint: string;
  children: ReactNode;
  onMove: (direction: -1 | 1) => void;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item value={item} dragListener={false} dragControls={controls}
      className="relative flex min-h-11 items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-[13px]"
      whileDrag={{ zIndex: 1 }} layout="position">
      <button type="button" aria-label={label + " · " + hint} title={hint}
        className="touch-none cursor-grab rounded p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        onPointerDown={event => controls.start(event)}
        onKeyDown={event => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          onMove(event.key === "ArrowUp" ? -1 : 1);
        }}>
        <GripVertical className="size-4" />
      </button>
      <span className="flex-1">{label}</span>
      {children}
    </Reorder.Item>
  );
}

function TraySettingsPage({
  copy,
  onChangeTrayText,
  onChangeTrayShowTokenRate,
  onChangeTrayWidgets,
  providerAccountSnapshots,
  trayText,
  trayShowTokenRate,
  trayWidgets,
  isMac
}: {
  copy: AppCopy;
  onChangeTrayText: (value: AppConfig["trayText"]) => void;
  onChangeTrayShowTokenRate: (checked: boolean) => void;
  onChangeTrayWidgets: (widgets: TrayWidgetConfig[]) => void;
  providerAccountSnapshots: ProviderAccountSnapshot[];
  trayText: AppConfig["trayText"];
  trayShowTokenRate: boolean;
  trayWidgets: TrayWidgetConfig[];
  isMac: boolean;
}) {
  const widgets = useMemo(() => normalizeTrayWidgets(trayWidgets), [trayWidgets]);
  const enabledTypes = useMemo(() => new Set(widgets.map((widget) => widget.type)), [widgets]);
  const accountWidget = useMemo(() => widgets.find((widget) => widget.type === "account"), [widgets]);
  const selectedAccountProviderValues = accountWidget ? trayWidgetAccountProviderValues(accountWidget) : [];
  const accountDataOptions = useMemo(
    () => trayAccountDataOptions(providerAccountSnapshots, selectedAccountProviderValues),
    [providerAccountSnapshots, selectedAccountProviderValues]
  );
  const trayT = (value: string) => copy.text[value] ?? value;

  const balanceKey = (target: AppConfig["trayText"]["balance"]) =>
    target ? JSON.stringify([target.provider, target.credentialId, target.meterId]) : "off";
  const balances = providerAccountSnapshots.flatMap(account =>
    account.meters.filter(meter => remainingBalance(meter) !== undefined).map(meter => {
      const target = { provider: account.provider, credentialId: account.credentialId, meterId: meter.id };
      return { target, label: providerAccountSnapshotLabel(account) + " · " + trayT(meter.label), value: balanceKey(target) };
    })
  );
  const selectedBalance = balanceKey(trayText.balance);
  if (trayText.balance && !balances.some(item => item.value === selectedBalance)) {
    const { provider, credentialId, meterId } = trayText.balance;
    balances.push({ target: { provider, credentialId, meterId }, label: provider + " · " + meterId + " (—)", value: selectedBalance });
  }
  const labels = { rate: copy.settings.trayTokenRate, tokens: copy.settings.trayTokens, balance: copy.settings.trayBalance };
  function moveItem(index: number, direction: -1 | 1) {
    const order = [...trayText.order];
    const next = index + direction;
    if (next < 0 || next >= order.length) return;
    [order[index], order[next]] = [order[next], order[index]];
    onChangeTrayText({ ...trayText, order });
  }

  const preview = formatTrayText(trayText, 12450, trayShowTokenRate ? 24 : undefined,
    trayBalanceMeter(providerAccountSnapshots, trayText.balance));

  function applyPreset(preset: TrayLayoutPreset) {
    onChangeTrayWidgets(trayWidgetsForTypes(preset.types, widgets));
  }

  function resetToDefault() {
    onChangeTrayWidgets(DEFAULT_TRAY_WIDGETS.map((widget) => ({ ...widget })));
  }

  function toggleModule(type: TrayWidgetType, checked: boolean) {
    const nextTypes = checked
      ? [...enabledTypes, type]
      : [...enabledTypes].filter((item) => item !== type);
    onChangeTrayWidgets(trayWidgetsForTypes(nextTypes, widgets));
  }

  function changeModuleVariant(type: TrayWidgetType, variant: string) {
    onChangeTrayWidgets(
      normalizeTrayWidgets(
        widgets.map((widget) =>
          widget.type === type ? { ...widget, variant: variant as TrayWidgetVariant } : widget
        )
      )
    );
  }

  function changeAccountProviders(accountProviders: string[]) {
    if (!accountWidget) {
      return;
    }
    onChangeTrayWidgets(
      normalizeTrayWidgets(
        widgets.map((widget) =>
          widget.id === accountWidget.id
            ? {
                ...widget,
                accountProvider: accountProviders.length === 1 ? accountProviders[0] : undefined,
                accountProviders: accountProviders.length > 0 ? accountProviders : undefined
              }
            : widget
        )
      )
    );
  }

  const activePresetId = TRAY_LAYOUT_PRESETS.find(
    (preset) =>
      preset.types.length === enabledTypes.size &&
      preset.types.every((type) => enabledTypes.has(type))
  )?.id;

  return (
    <div className={cn(settingsPageContentWidthClassName, "grid grid-cols-1 gap-5")}>
      <h3 className="text-[15px] font-semibold text-foreground">{copy.settings.tray}</h3>

      {isMac ? (
        <div className="space-y-4 rounded-md border bg-background p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2">
            <span className="text-xs text-muted-foreground">{copy.settings.trayPreview}</span>
            <span className="flex items-center gap-1.5 text-sm tabular-nums">
              <img src={miwuMark} alt="miwu" className="size-4 dark:invert" />
              {preview}
            </span>
          </div>
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{copy.settings.trayReorder}</p>
            <Reorder.Group axis="y" values={trayText.order} className="space-y-2"
              onReorder={order => onChangeTrayText({ ...trayText, order })}>
              {trayText.order.map((item, index) => (
                <TrayTextRow key={item} item={item} label={labels[item]} hint={copy.settings.trayReorder}
                  onMove={direction => moveItem(index, direction)}>
                  {item === "balance" ? (
                    <div className="min-w-0 w-1/2">
                      <Select
                        aria-label={labels.balance}
                        value={selectedBalance}
                        options={[{ label: copy.settings.trayOff, value: "off" }, ...balances]}
                        onValueChange={value => onChangeTrayText({ ...trayText, balance: balances.find(item => item.value === value)?.target })}
                      />
                    </div>
                  ) : item === "rate" ? (
                    <Switch aria-label={labels.rate} checked={trayShowTokenRate} onCheckedChange={onChangeTrayShowTokenRate} />
                  ) : (
                    <Switch aria-label={labels.tokens} checked={trayText.showTokens}
                      onCheckedChange={showTokens => onChangeTrayText({ ...trayText, showTokens })} />
                  )}
                </TrayTextRow>
              ))}
            </Reorder.Group>
          </div>
          <Field label={copy.settings.trayStyle}>
            <Select
              value={trayText.style}
              options={[
                { label: copy.settings.trayStandard, value: "standard" },
                { label: copy.settings.trayCompact, value: "compact" }
              ]}
              onValueChange={style => onChangeTrayText({ ...trayText, style: style === "compact" ? style : "standard" })}
            />
          </Field>
          {!balances.length && <p className="text-xs text-muted-foreground">{copy.settings.trayHint}</p>}
        </div>
      ) : null}

      <div className="space-y-3 rounded-md border bg-background p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[13px] font-semibold text-foreground">{copy.settings.trayWindowModules}</div>
          <Button onClick={resetToDefault} size="sm" type="button" variant="outline">
            <RefreshCw className="h-3.5 w-3.5" />
            {trayT("Reset layout")}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {TRAY_LAYOUT_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                className={cn(
                  "flex flex-col rounded-md border p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/25",
                  active
                    ? "border-primary bg-primary/5 text-foreground"
                    : "bg-card/50 text-foreground hover:bg-muted/40"
                )}
                key={preset.id}
                onClick={() => applyPreset(preset)}
                type="button"
              >
                <div className="text-[12px] font-semibold">{trayT(preset.label)}</div>
                <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{trayT(preset.description)}</div>
              </button>
            );
          })}
        </div>

        <div className="space-y-2 border-t border-border/70 pt-3">
          <div className="text-[12px] font-semibold text-foreground">{trayT("Custom modules")}</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {TRAY_MODULE_ORDER.map((type) => {
              const meta = TRAY_MODULE_META[type];
              const existing = widgets.find((widget) => widget.type === type);
              const enabled = Boolean(existing);
              const variantOptions = trayWidgetVariantOptions(type);
              const activeVariant = existing?.variant ?? defaultTrayWidgetVariant(type) ?? "";
              return (
                <div
                  className={cn(
                    "flex min-w-0 items-center justify-between gap-2 rounded-md border px-2.5 py-2 transition-colors",
                    enabled ? "bg-card/70" : "border-border/60 bg-muted/20"
                  )}
                  key={type}
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                    <Checkbox
                      checked={enabled}
                      className="mt-0.5"
                      onCheckedChange={(checked) => toggleModule(type, checked)}
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] font-medium text-foreground">{trayT(meta.label)}</span>
                      <span className="mt-0.5 block truncate text-[10.5px] text-muted-foreground" title={trayT(meta.description)}>
                        {trayT(meta.description)}
                      </span>
                    </span>
                  </label>
                  {enabled && variantOptions.length > 0 ? (
                    <div className="w-[96px] shrink-0">
                      <Select
                        className="h-7 px-2 text-[11px]"
                        onValueChange={(value) => changeModuleVariant(type, value)}
                        options={variantOptions.map((option) => ({ label: trayT(option.label), value: option.value }))}
                        value={activeVariant}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {accountWidget && accountDataOptions.length > 1 && (
          <Field label={trayT("Account filter")}>
            <TrayAccountDataSelector options={accountDataOptions} value={selectedAccountProviderValues} onChange={changeAccountProviders} />
          </Field>
        )}
      </div>
    </div>
  );
}

function trayWidgetAccountProviderValues(widget: TrayWidgetConfig): string[] {
  return uniqueStrings([
    ...(widget.accountProviders ?? []),
    ...(widget.accountProvider ? [widget.accountProvider] : [])
  ]);
}

function trayAccountDataOptions(
  providerAccountSnapshots: ProviderAccountSnapshot[],
  selectedValues: string[]
): Array<{ label: string; value: string }> {
  const options = providerAccountSnapshots
    .filter((account) => account.provider)
    .sort(compareProviderAccountSnapshots)
    .map((account) => ({ label: providerAccountSnapshotLabel(account), value: providerAccountSnapshotKey(account) }));
  for (const selectedValue of selectedValues) {
    if (!options.some((option) => option.value === selectedValue)) {
      options.push({ label: selectedValue, value: selectedValue });
    }
  }
  return [{ label: "All accounts", value: "" }, ...options];
}

function TrayAccountDataSelector({
  onChange,
  options,
  value
}: {
  onChange: (value: string[]) => void;
  options: Array<{ label: string; value: string }>;
  value: string[];
}) {
  const t = useAppText();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = new Set(value);
  const accountOptions = options.filter((option) => option.value);
  const allSelected = selected.size === 0;
  const selectedLabels = accountOptions
    .filter((option) => selected.has(option.value))
    .map((option) => option.label);
  const summary = allSelected
    ? t("All accounts")
    : selected.size === 1
      ? selectedLabels[0] ?? value[0] ?? t("Select account")
      : `${selected.size} ${t("accounts selected")}`;

  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function toggleAccount(account: string, checked: boolean) {
    const next = new Set(selected);
    if (checked) {
      next.add(account);
    } else {
      next.delete(account);
    }
    onChange([...next]);
  }

  return (
    <div className="relative min-w-0" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-background px-3 text-left text-[12px] text-foreground shadow-recessed outline-none transition-[background-color,border-color,box-shadow,color] hover:border-muted-foreground/45 focus:border-primary/60 focus:ring-2 focus:ring-ring/25"
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        <span className="min-w-0 flex-1 truncate">{summary}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open ? (
        <div
          aria-multiselectable="true"
          className="absolute left-0 top-[calc(100%+4px)] z-50 max-h-56 w-full min-w-[220px] overflow-y-auto rounded-md border bg-popover p-1.5 text-popover-foreground shadow-card-elevated"
          role="listbox"
        >
          <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12px] font-medium transition-colors hover:bg-muted/50">
            <Checkbox checked={allSelected} onCheckedChange={(checked) => checked ? onChange([]) : undefined} />
            <span className="min-w-0 flex-1 truncate">{t("All accounts")}</span>
          </label>
          <div className="my-1 h-px bg-border/70" />
          {accountOptions.length > 0 ? (
            accountOptions.map((option) => (
              <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12px] transition-colors hover:bg-muted/50" key={option.value} role="option" aria-selected={selected.has(option.value)}>
                <Checkbox
                  checked={selected.has(option.value)}
                  onCheckedChange={(checked) => toggleAccount(option.value, checked)}
                />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
              </label>
            ))
          ) : (
            <div className="px-2 py-1.5 text-[12px] text-muted-foreground">{t("No account data configured")}</div>
          )}
        </div>
      ) : null}
    </div>
  );
}
