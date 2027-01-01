import { Button } from "@/components/ui/button";
import type { PluginCatalog, RequestLogPage } from "@miwu/core/contracts/app";
import { marketManaged } from "@miwu/core/plugins/versions";
import { checkPluginRequirements } from "@miwu/core/plugins/install";
import { isManagedAgent, setAgentHostPlatform } from "@miwu/core/contracts/agent-catalog";
import { claudeAccountId, codexAccountId, configuredScheduler, schedulerId, schedulerModelOptions } from "@miwu/core/contracts/account-scheduler";
import type { PluginPageEvent } from "@miwu/core/contracts/plugin-page";
import { applyScheduler } from "./components/scheduler-pool";
import { usePluginPages } from "./components/plugin-pages";
import { overviewSettings, type OverviewItem } from "@miwu/core/contracts/overview";
import { materializeProviderPluginTemplates, mergeProviderPlugins, providerNameSlug } from "@miwu/core/providers/plugin-templates";
import {
  AddApiKeyDraft, AddRoutingRuleDraft, AgentAnalysisSessionSelection, AgentFilterValue,
  ApiKeyConfig, AppConfig, appCopy, AppI18nContext, AppInfo, AppSaveConfigOptions, AppUpdateStatus,
  AppLanguagePreference, BotGatewaySavedConfig, buildExtensionList,
  cloneConfig, copyTextToClipboard, createApiKeyDraft, createApiKeyEditDraft,
  createApiKeyList, createEmptyAgentAnalysis,
  createEmptyRequestLogPage, createEmptyUsageStats, createGeneratedApiKey, createPluginSettingsDraft, createRoutingRuleDraft, createRoutingRuleDraftFromRule,
  createVirtualModelDraft, createVirtualModelDraftFromProfile, DEFAULT_TRAY_WIDGETS, detectSystemLanguage, detectSystemTheme,
  enforceSingleEnabledGlobalProfilePerAgent,
  ExtensionConfigTarget, ExtensionDeleteTarget, ExtensionInstallTarget, ExtensionSource, fallbackAgentAnalysis, fallbackConfig,
  fallbackGatewayStatus, fallbackInfo, fallbackRequestLogPage,
  fallbackUpdateStatus, fallbackUsageStats, formatAppError, GatewayMcpServerConfig, GatewayProviderConfig,
  fusionCustomMcpServerFromDraft,
  gatewayServiceMessage, GatewayStatus,
  isGatewayProviderEnabled, isMacPlatform, isPlainRecord,
  isRoutingRuleDraftSubmittable,
  isTraySupportedPlatform,
  mergedGlobalMcpServers,
  homeNavigation, isDiagnosticsView, NavigationId, normalizeApiKeys, normalizeBotGatewaySavedConfigs, normalizeConfig, normalizeLanguagePreference, normalizeObservabilityConfig, normalizeProxyConfig,
  normalizeProfileItem, normalizeRouterFallbackConfig, normalizeThemePreference, normalizeToolHubConfig,
  normalizeTrayWidgets, normalizeTrayWindowModules, normalizeVirtualModelDraftPatch,
  pluginConfigPatchFromSettingsDraft,
  persistLanguagePreference, PluginSettingsDraft,
  profileAgentOptionsForRuntime, ProfileConfig, ProfileOpenSurface, ProfileRuntimeStatus,
  profileOpenSurfaces, ProviderAccountSnapshot, ProviderDeepLinkPayload, ProviderDeepLinkRequest,
  readLanguagePreference, replaceGlobalMcpServers, RequestLogListFilter, ResolvedLanguage,
  ResolvedTheme, restorePinnedExtension, removeLocalAgentProviderPluginsForProvider, RouterRule, routingRuleFromDraft, SettingsPageId,
  setProviderPresets, translateAppErrorMessage, translateText, TrayWidgetConfig,
  updateApiKeyEditableConfig, UsageStatsFilter, UsageStatsRange, UsageStatsSnapshot, useEffect,
  useMemo, useReducedMotion, useRef, useState, validateVirtualModelDraft, ViewId,
  VirtualModelDraft, virtualModelProfileFromDraft, virtualModelProfilesUseMediaTools,
  toolRouteBindings, setToolRouteModel, detachModelTools, withMountedTool, fusionModelSelector, customFusionToolName,
} from "./shared/index";
import type { CloudRequest, CloudResult, CloudUser } from "@miwu/core/contracts/cloud";
import { CloudAvatarButton } from "./components/cloud-avatar";
import { lazy, Suspense, startTransition, useCallback, useLayoutEffect } from "react";
import { useMonitorSnapshot } from "./shared/use-monitor-snapshot";
import { shareConversationText } from "./shared/usage";
import { usePolledState } from "./shared/use-polled-state";
import { preserveEqualViewSnapshot, startVisiblePolling } from "./shared/polling";
import { restoreRouteEdit, routeUndo, type RouteUndo, configsEqual, createConfigSaveQueue, mergeSavedApiKeys, reconcileSavedConfig } from "./shared/config-persistence";
import { providerRemovalPlan, renameProviderReferences } from "./shared/provider-references";
import { AppDialogStack } from "./components/dialog-stack";
import { AppToastHost, FeedbackStack, PersistenceFeedback } from "./components/feedback";
import { CommandPaletteDialog } from "./components/command-palette";
import { MainLayout } from "./components/layout";
import type { QuickConnectAgentSelection } from "./components/quick-connect/connect-agent-sheet";
import type { QuickConnectProviderResult } from "./components/quick-connect/connect-provider-sheet";
import type { PipelineInspectorTarget } from "./components/provider-pipeline";
import { useDesktopHotkeys } from "./shared/hotkeys";
import { publishAppToast } from "./shared/toast-store";

const CloudSignIn = lazy(async () => ({ default: (await import("./components/cloud.js")).CloudSignIn }));

const PluginPageView = lazy(async () => ({ default: (await import("./components/plugin-page-view.js")).PluginPageView }));

const SchedulerDialog = lazy(async () => ({ default: (await import("./components/account-scheduler.js")).SchedulerDialog }));

type ProfileOpenDialogState = {
  busy?: "" | "cli" | "app";
  command?: string;
  error?: string;
  mode: "choose" | "cli";
  profile: ProfileConfig;
};

type ProfileActionBusy = {
  profileId: string;
  surface: ProfileOpenSurface;
};

type ConfigSaveFeedbackTarget = "global" | "form" | "silent";

function routingLogLoader() {
  let revision: string | undefined;
  return async (foreground: boolean) => {
    if (!window.miwu?.pollRoutingLogs) {
      return window.miwu?.getRequestLogs({ page: 1, pageSize: 100, status: "all" }) ?? fallbackRequestLogPage;
    }
    const result = await window.miwu.pollRoutingLogs(foreground ? undefined : revision);
    revision = result.revision;
    return result.snapshot;
  };
}

function requestLogLoader(filter: RequestLogListFilter) {
  let revision: string | undefined;
  return async (foreground: boolean, preview: (page: RequestLogPage) => void) => {
    const miwu = window.miwu;
    if (!miwu) return createEmptyRequestLogPage(filter);
    if (!miwu.pollRequestLogs) return miwu.getRequestLogs(filter);
    let result = await miwu.pollRequestLogs(filter, foreground ? undefined : revision, foreground && !revision);
    if (result.snapshot?.metadataPending) {
      preview(result.snapshot);
      result = await miwu.pollRequestLogs(filter);
    }
    revision = result.revision;
    return result.snapshot;
  };
}

function overviewUsageStatsFilter(range: UsageStatsRange, providerFilter: string, modelFilter: string): UsageStatsFilter {
  return {
    ...(range === "today" ? { includeProxy: true } : {}),
    ...(providerFilter ? { provider: providerFilter } : {}),
    ...(modelFilter ? { model: modelFilter } : {})
  };
}

async function loadProviderAccountSnapshots(forceRefresh = false): Promise<ProviderAccountSnapshot[]> {
  if (!window.miwu) {
    return [];
  }
  return window.miwu.getProviderAccountSnapshots(undefined, forceRefresh ? { forceRefresh: true } : undefined);
}

// Dialog drafts live in App. Give the page behind a dialog stable handlers
// without closing over the config or selections from an earlier render.
function usePageAction<Args extends unknown[], Result>(action: (...args: Args) => Result) {
  const latest = useRef(action);
  useLayoutEffect(() => { latest.current = action; }, [action]);
  return useCallback((...args: Args) => latest.current(...args), []);
}

import { ThemeContext, useAppearanceSession } from "@/theme/session";

function App() {
  const [cloudUser, setCloudUser] = usePolledState<CloudUser | undefined>(undefined);
  const cloudReturnView = useRef<ViewId>("providers");
  const [activeView = "providers", setActiveView] = useState<ViewId>();
  const [appInfo, setAppInfo] = useState<AppInfo>(fallbackInfo);
  const [draftConfig, setDraftConfig] = useState<AppConfig>(fallbackConfig);
  const [configLoaded, setConfigLoaded] = useState(() => !window.miwu);
  const [configLoadError, setConfigLoadError] = useState("");
  const [providerPresetsLoaded, setProviderPresetsLoaded] = useState(() => !window.miwu);
  const [gatewayStatus, setGatewayStatus] = usePolledState<GatewayStatus>(fallbackGatewayStatus);
  const [updateActionBusy, setUpdateActionBusy] = useState<"" | "check" | "download" | "install">("");
  const [updateActionError, setUpdateActionError] = useState("");
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [updateDialogStatus, setUpdateDialogStatus] = useState<AppUpdateStatus>(fallbackUpdateStatus);
  const [gatewayActionBusy, setGatewayActionBusy] = useState(false);
  const [gatewayActionTargetActive, setGatewayActionTargetActive] = useState<boolean>();
  const [, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [configSaveState, setConfigSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [configSaveError, setConfigSaveError] = useState("");
  const [autoSaveResumeRevision, setAutoSaveResumeRevision] = useState(0);
  const [runtimeDisconnected, setRuntimeDisconnected] = usePolledState(false);
  const [profileActionError, setProfileActionError] = useState("");
  const [profileAddOpen, setProfileAddOpen] = useState(false);
  const [profileDeleteIndex, setProfileDeleteIndex] = useState<number>();
  const [profileOpenDialog, setProfileOpenDialog] = useState<ProfileOpenDialogState>();
  const [profileActionBusy, setProfileActionBusy] = useState<ProfileActionBusy>();
  const [profileRuntimeStatus, setProfileRuntimeStatus] = usePolledState<ProfileRuntimeStatus>({ profiles: [] });
  const [externalInspect, setExternalInspect] = useState<{ key: number; target: PipelineInspectorTarget }>();
  const availableProfileAgentOptions = useMemo(() => profileAgentOptionsForRuntime(appInfo.desktop), [appInfo.desktop]);
  const [apiKeyAddOpen, setApiKeyAddOpen] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState<AddApiKeyDraft>(() => createApiKeyDraft());
  const [apiKeyEditDraft, setApiKeyEditDraft] = useState<AddApiKeyDraft>(() => createApiKeyDraft());
  const [apiKeyEditIndex, setApiKeyEditIndex] = useState<number>();
  const [apiKeyError, setApiKeyError] = useState("");
  const [createdApiKey, setCreatedApiKey] = useState<ApiKeyConfig>();
  const [providerAddOpen, setProviderAddOpen] = useState(false);
  const [providerRemoval, setProviderRemoval] = useState<{ index: number; disable: boolean }>();
  const providerDeleteIndex = providerRemoval?.index;
  const [providerImportOpen, setProviderImportOpen] = useState(false);
  const [providerImportPayload, setProviderImportPayload] = useState<ProviderDeepLinkPayload>();
  const [providerDeepLinkRequest, setProviderDeepLinkRequest] = useState<ProviderDeepLinkRequest>();
  const [providerDeepLinkBusy, setProviderDeepLinkBusy] = useState(false);
  const [providerDeepLinkError, setProviderDeepLinkError] = useState("");
  const [extensionInstallTarget, setExtensionInstallTarget] = useState<ExtensionInstallTarget>();
  const [extensionConfigTarget, setExtensionConfigTarget] = useState<ExtensionConfigTarget>();
  const [pluginSettingsDraft, setPluginSettingsDraft] = useState<PluginSettingsDraft>(() => createPluginSettingsDraft());
  const [pluginSettingsError, setPluginSettingsError] = useState("");
  const [extensionDeleteTarget, setExtensionDeleteTarget] = useState<ExtensionDeleteTarget>();
  const [virtualModelDialogOpen, setVirtualModelDialogOpen] = useState(false);
  const [virtualModelDraft, setVirtualModelDraft] = useState<VirtualModelDraft>(() => createVirtualModelDraft(fallbackConfig));
  const [virtualModelEditIndex, setVirtualModelEditIndex] = useState<number>();
  const [toolMount, setToolMount] = useState<{ model: string; tool?: string; routeId?: string; selected: string[] }>({ model: "", selected: [] });
  const toolBindings = useMemo(() => virtualModelDialogOpen
    ? toolRouteBindings(draftConfig, toolMount.model, virtualModelEditIndex) : [],
    [draftConfig, toolMount.model, virtualModelDialogOpen, virtualModelEditIndex]);
  const [virtualModelError, setVirtualModelError] = useState("");
  const [pluginCatalog, setPluginCatalog] = useState<PluginCatalog>();
  const [checkingPlugins, setCheckingPlugins] = useState(false);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [routingAddOpen, setRoutingAddOpen] = useState(false);
  const [routingDeleteIndex, setRoutingDeleteIndex] = useState<number>();
  const [routingEditIndex, setRoutingEditIndex] = useState<number>();
  const [routingRuleDraft, setRoutingRuleDraft] = useState<AddRoutingRuleDraft>(() => createRoutingRuleDraft());
  const [savedConfig, setSavedConfig] = useState<AppConfig>(fallbackConfig);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [commandSearch, setCommandSearch] = useState<string | null>(null);
  const commandPaletteOpen = commandSearch !== null;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialPage, setSettingsInitialPage] = useState<SettingsPageId>("general");
  const [settingsBotAddRequestKey, setSettingsBotAddRequestKey] = useState(0);
  const [compactLayout, setCompactLayout] = useState(() => window.matchMedia("(max-width: 720px)").matches);
  const [languagePreference, setLanguagePreference] = useState<AppLanguagePreference>(() => readLanguagePreference());
  const [themePreference, setThemePreference] = useState<AppConfig["theme"]>(() => fallbackConfig.theme || "system");
  const [systemLanguage, setSystemLanguage] = useState<ResolvedLanguage>(() => detectSystemLanguage());
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => detectSystemTheme());
  const [requestLogFilter, setRequestLogFilter] = useState<RequestLogListFilter>({
    page: 1,
    pageSize: 25,
    status: "all"
  });
  const [lastEdit, setLastEdit] = useState<RouteUndo>();
  const [agentAnalysisAgent, setAgentAnalysisAgent] = useState<AgentFilterValue>("all");
  const [agentAnalysisRange, setAgentAnalysisRange] = useState<UsageStatsRange>("7d");
  const [agentAnalysisSession, setAgentAnalysisSession] = useState<AgentAnalysisSessionSelection>();
  const [usageModelFilter, setUsageModelFilter] = useState("");
  const [usageProviderFilter, setUsageProviderFilter] = useState("");
  const [usageRange, setUsageRange] = useState<UsageStatsRange>(fallbackUsageStats.range);
  const [usageStats, setUsageStats] = usePolledState<UsageStatsSnapshot>(fallbackUsageStats, preserveEqualViewSnapshot);
  const [providerAccountSnapshots, setProviderAccountSnapshots] = usePolledState<ProviderAccountSnapshot[]>([]);
  const [providerAccountRefreshing, setProviderAccountRefreshing] = useState(false);
  const updateActionBusyRef = useRef(false);
  const usageStatsRequestId = useRef(0);
  const initialUsage = useRef<NonNullable<Window["desktopStartup"]>["usage"]>(undefined);
  const [usageLoading, setUsageLoading] = useState(false);
  const resolvedLanguage = languagePreference === "system" ? systemLanguage : languagePreference;
  useEffect(() => {
    window.miwu?.reportCliView?.(settingsOpen ? "settings." + settingsInitialPage : activeView, languagePreference);
  }, [activeView, languagePreference, settingsOpen, settingsInitialPage]);
  const copy = appCopy[resolvedLanguage];
  const [schedulerDialog, setSchedulerDialog] = useState<"accounts" | "policies">();
  const openSchedulerSettings = useCallback(({ actionId }: PluginPageEvent) => {
    if (actionId === "accounts" || actionId === "policies") setSchedulerDialog(actionId);
  }, []);
  const pluginPages = usePluginPages(draftConfig, resolvedLanguage, gatewayStatus.state, openSchedulerSettings);
  const requestLogsEnabled = configLoaded && draftConfig.observability.requestLogs;
  const { visibleNavigation, paletteNavigation } = useMemo(() => {
    const { sidebar, palette } = homeNavigation(requestLogsEnabled);
    return { visibleNavigation: [...sidebar, ...pluginPages], paletteNavigation: [...palette, ...pluginPages] };
  }, [pluginPages, requestLogsEnabled]);
  useEffect(() => {
    if (configLoaded && !requestLogsEnabled && isDiagnosticsView(activeView)) setActiveView("overview");
  }, [configLoaded, requestLogsEnabled, activeView]);
  const activePluginPage = pluginPages.find(page => page.id === activeView);
  const schedulerSettings = schedulerDialog && activePluginPage?.pluginId === schedulerId ? configuredScheduler(draftConfig) : undefined;
  useEffect(() => {
    if (activePluginPage?.pluginId !== schedulerId) setSchedulerDialog(undefined);
    if (configLoaded && activeView.startsWith("plugin:") && !activePluginPage) setActiveView("extensions");
  }, [configLoaded, activeView, activePluginPage]);
  const t = useMemo(() => (value: string) => translateText(copy, value), [copy]);
  const formatError = useMemo(() => (error: unknown) => formatAppError(copy, error), [copy]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 720px)");
    const updateCompactLayout = () => setCompactLayout(mediaQuery.matches);
    updateCompactLayout();
    mediaQuery.addEventListener("change", updateCompactLayout);
    return () => mediaQuery.removeEventListener("change", updateCompactLayout);
  }, []);

  const appearance = useAppearanceSession(themePreference, systemTheme, setThemePreference, setActionError);

  useEffect(() => {
    document.documentElement.lang = resolvedLanguage === "zh" ? "zh-CN" : "en";
  }, [resolvedLanguage]);

  useEffect(() => {
    const updateSystemLanguage = () => setSystemLanguage(detectSystemLanguage());
    window.addEventListener("languagechange", updateSystemLanguage);
    return () => window.removeEventListener("languagechange", updateSystemLanguage);
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const updateSystemTheme = () => setSystemTheme(mediaQuery.matches ? "dark" : "light");
    updateSystemTheme();
    mediaQuery.addEventListener("change", updateSystemTheme);
    return () => mediaQuery.removeEventListener("change", updateSystemTheme);
  }, []);

  useEffect(() => {
    if (!window.miwu) {
      return;
    }

    void window.miwu.getProviderPresets()
      .then(setProviderPresets)
      .catch(() => setProviderPresets([]))
      .finally(() => setProviderPresetsLoaded(true));
    const startup = window.desktopStartup;
    delete window.desktopStartup;
    void Promise.all([window.miwu.getAppInfo().catch(() => fallbackInfo), startup?.config ?? window.miwu.getConfig()])
      .then(([info, config]) => {
        setAgentHostPlatform(info.platform);
        setAppInfo(info);
        syncConfigState(config);
        // A provider deep link may have selected Configuration while loading.
        const initialView = info.desktop && config.Providers.length > 0 ? "overview" : "providers";
        initialUsage.current = startup?.usage;
        setUsageLoading(Boolean(startup?.usage));
        setActiveView(current => current ?? initialView);
        setConfigLoaded(true);
      })
      .catch((error) => setConfigLoadError(formatError(error)));
    const unsubscribeLanguage = window.miwu.onCliLanguageChanged?.(changeLanguagePreference);
    const unsubscribeNavigation = window.miwu.onCliNavigate?.(requestedPage => {
      const page = requestedPage === "settings.toolhub" ? "toolhub" : requestedPage;
      if (page.startsWith("settings.")) {
        setSettingsInitialPage(page.slice("settings.".length) as SettingsPageId);
        setSettingsOpen(true);
      } else {
        setSettingsOpen(false);
        setActiveView(page as NavigationId);
      }
    });
    let cliRequest = 0;
    const unsubscribeCli = window.miwu.onCliConfigChanged?.(() => {
      const request = ++cliRequest;
      const saved = currentSaved.current;
      void window.miwu!.getConfig().then(config => {
        // An in-flight edit owns its draft. The normal revision check guards its save.
        if (request === cliRequest && currentDraft.current === saved && currentSaved.current === saved) syncConfigState(config);
      }).catch(error => setConfigSaveError(formatError(error)));
    });
    const unsubscribeOpenSettings = window.miwu.onOpenSettingsRequest(openSettingsDialog);
    const unsubscribeOpenUpdate = window.miwu.onOpenUpdateRequest(openUpdateDialog);
    const unsubscribeGatewayStartup = window.miwu.onGatewayStartupFinished?.(setGatewayStatus);
    const poll = startVisiblePolling(async () => {
      try {
        const next = await window.miwu!.getGatewayStatus();
        setGatewayStatus(next);
        setRuntimeDisconnected(false);
      } catch {
        setRuntimeDisconnected(true);
      }
    }, 2000);
    return () => {
      poll.stop();
      unsubscribeGatewayStartup?.();
      unsubscribeLanguage?.();
      unsubscribeCli?.();
      unsubscribeNavigation?.();
      unsubscribeOpenSettings();
      unsubscribeOpenUpdate();
    };
  }, []);

  const checkPluginUpdates = usePageAction(async (refresh: boolean = true) => {
    if (!window.miwu || checkingPlugins) return;
    setCheckingPlugins(true);
    setCatalogFailed(false);
    try {
      setPluginCatalog(await window.miwu.getPluginCatalog(refresh));
    } catch {
      setCatalogFailed(true);
    } finally {
      setCheckingPlugins(false);
    }
  });
  const needsCatalog = activeView === "extensions" && (!!extensionInstallTarget || draftConfig.plugins.some(marketManaged));
  useEffect(() => {
    if (needsCatalog) void checkPluginUpdates(false);
  }, [needsCatalog, checkPluginUpdates]);

  const needsProfileStatus = Boolean(profileOpenDialog) || (configLoaded && draftConfig.profile.profiles.length > 0 &&
    (activeView === "providers" || activeView === "overview" || commandPaletteOpen));
  useEffect(() => {
    if (!needsProfileStatus || !window.miwu) return;
    return startVisiblePolling(refreshProfileRuntimeStatus, 2000).stop;
  }, [needsProfileStatus]);

  useEffect(() => {
    if (!window.miwu) {
      return;
    }

    let disposed = false;
    void window.miwu.getUpdateStatus()
      .then((status) => {
        if (!disposed) {
          setUpdateDialogStatus(status);
        }
      })
      .catch(() => {
        if (!disposed) {
          setUpdateDialogStatus(fallbackUpdateStatus);
        }
      });

    const unsubscribe = window.miwu.onUpdateStatusChanged((status) => {
      if (!disposed) {
        setUpdateDialogStatus(status);
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!window.miwu) {
      return;
    }

    const showProviderDeepLink = (request: ProviderDeepLinkRequest) => {
      setProviderAddOpen(false);
      setProviderImportOpen(false);
      setProviderImportPayload(undefined);
      setProviderDeepLinkRequest(request);
      setProviderDeepLinkError("");
      setProviderDeepLinkBusy(false);
      setActiveView("providers");
    };

    const unsubscribe = window.miwu.onProviderDeepLink(showProviderDeepLink);
    void window.miwu.getPendingProviderDeepLinks()
      .then((requests) => {
        for (const request of requests) {
          showProviderDeepLink(request);
        }
      })
      .catch(() => {
        // Deep links are opportunistic; normal app startup should continue.
      });

    return unsubscribe;
  }, []);

  useEffect(() => {
    const payload = providerDeepLinkRequest?.provider;
    if (!payload || !configLoaded || !providerPresetsLoaded) {
      return;
    }
    void openImportProviderDialog(payload);
  }, [configLoaded, providerDeepLinkRequest?.id, providerDeepLinkRequest?.provider, providerPresetsLoaded]);

  const overviewVisible = activeView === "overview" && configLoaded && !settingsOpen;
  // Preserve quick tab switches, but release inactive chart data and derived
  // series after a longer absence. Returning starts a fresh poll without a revision.
  const awayFromOverview = activeView !== "overview";
  useEffect(() => {
    if (!awayFromOverview || !usageStats.recentRequests.length && !usageStats.models.length && !usageStats.routeSeries?.length) return;
    const timer = window.setTimeout(() => setUsageStats(createEmptyUsageStats(usageStats.range)), 30_000);
    return () => window.clearTimeout(timer);
  }, [awayFromOverview, usageStats]);

  useEffect(() => {
    const prefetched = initialUsage.current;
    initialUsage.current = undefined;
    if (!overviewVisible) return;
    const miwu = window.miwu;
    if (!miwu) {
      setUsageStats(createEmptyUsageStats(usageRange));
      return;
    }

    const filter = overviewUsageStatsFilter(usageRange, usageProviderFilter, usageModelFilter);
    let first = usageRange === "24h" && !usageProviderFilter && !usageModelFilter ? prefetched : undefined;
    let revision: string | undefined;
    const poll = startVisiblePolling(async () => {
      const requestId = ++usageStatsRequestId.current;
      const pending = first;
      first = undefined;
      try {
        const cached = pending && await pending;
        if (requestId !== usageStatsRequestId.current) return;
        const result = cached ?? (miwu.pollUsageStats
          ? await miwu.pollUsageStats(usageRange, filter, revision)
          : { snapshot: await miwu.getUsageStats(usageRange, filter), revision: undefined });
        if (requestId !== usageStatsRequestId.current) return;
        revision = result.revision;
        const { snapshot } = result;
        if (snapshot) {
          if (pending) setUsageStats(snapshot);
          else startTransition(() => setUsageStats(snapshot));
        }
      } finally {
        if (requestId === usageStatsRequestId.current) setUsageLoading(false);
      }
    }, 5000);
    return () => {
      usageStatsRequestId.current += 1;
      poll.stop();
    };
  }, [overviewVisible, usageModelFilter, usageProviderFilter, usageRange]);

  useEffect(() => {
    if (!usageProviderFilter) {
      return;
    }
    if (!draftConfig.Providers.some((provider) => provider.name === usageProviderFilter)) {
      setUsageProviderFilter("");
    }
  }, [draftConfig.Providers, usageProviderFilter]);

  useEffect(() => {
    if (!usageModelFilter) {
      return;
    }
    const modelAvailable = draftConfig.Providers.some((provider) =>
      isGatewayProviderEnabled(provider) &&
      (!usageProviderFilter || provider.name === usageProviderFilter) &&
      provider.models.some((model) => model.trim() === usageModelFilter)
    );
    if (!modelAvailable) {
      setUsageModelFilter("");
    }
  }, [draftConfig.Providers, usageModelFilter, usageProviderFilter]);

  const needsAccounts = configLoaded && (overviewVisible || activeView === "providers" || settingsOpen);
  const accountRequestId = useRef(0);
  useEffect(() => {
    if (!needsAccounts) return;
    if (!window.miwu || !savedConfig.Providers.some((provider) => isGatewayProviderEnabled(provider) &&
      (provider.account?.enabled || provider.credentials?.some((credential) =>
        credential.account?.enabled || (credential.enabled !== false &&
          (codexAccountId(credential.authRef) || claudeAccountId(credential.authRef))))))) {
      setProviderAccountSnapshots([]);
      return;
    }
    const poll = startVisiblePolling(async () => {
      const requestId = ++accountRequestId.current;
      const snapshots = await loadProviderAccountSnapshots().catch(() => []);
      if (requestId === accountRequestId.current) {
        startTransition(() => setProviderAccountSnapshots(snapshots));
      }
    }, 30000);
    return () => {
      accountRequestId.current += 1;
      poll.stop();
    };
  }, [needsAccounts, savedConfig.Providers]);

  async function refreshProviderAccountsNow() {
    if (providerAccountRefreshing) {
      return;
    }
    const requestId = ++accountRequestId.current;
    setProviderAccountRefreshing(true);
    try {
      const snapshots = await loadProviderAccountSnapshots(true).catch(() => []);
      if (requestId === accountRequestId.current) setProviderAccountSnapshots(snapshots);
    } finally {
      setProviderAccountRefreshing(false);
    }
  }

  const loadAnalysis = useCallback(async () => window.miwu
    ? window.miwu.getAgentAnalysis({
        agent: agentAnalysisAgent,
        range: agentAnalysisRange,
        sessionAgent: agentAnalysisSession?.agent,
        sessionId: agentAnalysisSession?.id
      }).then(shareConversationText)
    : createEmptyAgentAnalysis(agentAnalysisRange), [agentAnalysisAgent, agentAnalysisRange, agentAnalysisSession]);
  const loadLogs = useMemo(() => requestLogLoader(requestLogFilter), [requestLogFilter]);
  const loadRoutingLogs = useMemo(routingLogLoader, []);
  const routingLogs = useMonitorSnapshot(
    activeView === "providers" && requestLogsEnabled && !settingsOpen,
    loadRoutingLogs, fallbackRequestLogPage, formatError, undefined, 200
  );
  const analysis = useMonitorSnapshot(
    activeView === "observability" && requestLogsEnabled && !settingsOpen,
    loadAnalysis, fallbackAgentAnalysis, formatError
  );
  const logs = useMonitorSnapshot(
    activeView === "logs" && requestLogsEnabled && !settingsOpen,
    loadLogs, fallbackRequestLogPage, formatError, requestLogFilter.query
  );

  const dirty = draftConfig !== savedConfig;
  const apiKeys = useMemo(() => createApiKeyList(draftConfig), [draftConfig.APIKEY, draftConfig.APIKEYS]);
  const apiKeyEditItem = apiKeyEditIndex === undefined ? undefined : apiKeys.find((apiKey) => apiKey.index === apiKeyEditIndex);
  const profileDeleteItem = profileDeleteIndex === undefined ? undefined : draftConfig.profile.profiles[profileDeleteIndex];
  const providerDeleteItem = providerDeleteIndex === undefined ? undefined : draftConfig.Providers[providerDeleteIndex];
  const routingDeleteRule = routingDeleteIndex === undefined ? undefined : draftConfig.Router.rules[routingDeleteIndex];
  const extensionDeleteItem = useMemo(() => {
    if (!extensionDeleteTarget) {
      return undefined;
    }
    return buildExtensionList(draftConfig).find((extension) =>
      extension.source === extensionDeleteTarget.source && extension.index === extensionDeleteTarget.index
    );
  }, [draftConfig.plugins, draftConfig.providerPlugins, extensionDeleteTarget]);
  const extensionConfigItem = useMemo(() => {
    if (!extensionConfigTarget) {
      return undefined;
    }
    return buildExtensionList(draftConfig).find((extension) =>
      extension.source === "plugins" && extension.index === extensionConfigTarget.index
    );
  }, [draftConfig.plugins, extensionConfigTarget]);
  const providers = useMemo(() => draftConfig.Providers.map((provider, index) => ({ provider, index })), [draftConfig.Providers]);
  const gatewayEndpoint = gatewayStatus.endpoint || draftConfig.routerEndpoint;
  const gatewayStartupError = gatewayStatus.state === "error"
    ? translateAppErrorMessage(copy, gatewayStatus.lastError || "Service did not start.")
    : "";
  const showingCloud = activeView === "cloud";
  const showingSignIn = showingCloud && !cloudUser;
  useEffect(() => {
    const invoke = window.miwu?.cloud;
    if (!invoke || (showingCloud && !showingSignIn)) return;
    let current = true;
    let loading = false;
    async function refreshIdentity() {
      if (loading || !invoke) return;
      loading = true;
      try {
        const result = await invoke({ action: "identity" });
        if (!current) return;
        if (result.ok) {
          setCloudUser(result.dashboard?.user);
        } else if (result.error === "expired") setCloudUser(undefined);
      } catch { /* Offline startup must not block local setup. */ }
      finally { loading = false; }
    }
    void refreshIdentity();
    window.addEventListener("focus", refreshIdentity);
    return () => { current = false; window.removeEventListener("focus", refreshIdentity); };
  }, [showingCloud, showingSignIn]);
  useEffect(() => {
    if (configSaveState !== "saved") return;
    const timer = window.setTimeout(() => setConfigSaveState("idle"), 3000);
    return () => window.clearTimeout(timer);
  }, [configSaveState]);

  const autoSaveRequestId = useRef(0);
  const autoSaveTimer = useRef<number>();
  const explicitConfigSaves = useRef(0);
  const configSaveQueue = useRef(createConfigSaveQueue());
  const apiKeySaveBusy = useRef(false);
  const currentDraft = useRef(draftConfig);
  const currentSaved = useRef(savedConfig);
  currentDraft.current = draftConfig;
  currentSaved.current = savedConfig;
  const themePreferenceRequestId = useRef(0);

  const shouldReduceMotion = useReducedMotion();
  const isMac = isMacPlatform(appInfo.platform);
  const traySupported = isTraySupportedPlatform(appInfo.platform);
  const canSubmitApiKey = Boolean(apiKeyDraft.name.trim()) && (apiKeyDraft.expirationPreset !== "custom" || Boolean(apiKeyDraft.expiresAt.trim()));
  const canSubmitApiKeyEdit = apiKeyEditDraft.expirationPreset !== "custom" || Boolean(apiKeyEditDraft.expiresAt.trim());
  const canSubmitRoutingRule = isRoutingRuleDraftSubmittable(routingRuleDraft);
  const virtualModelValidationError = useMemo(() => validateVirtualModelDraft(virtualModelDraft), [virtualModelDraft]);
  const translatedVirtualModelValidationError = useMemo(
    () => virtualModelValidationError ? translateAppErrorMessage(copy, virtualModelValidationError) : "",
    [copy, virtualModelValidationError]
  );
  const canSubmitVirtualModel = !virtualModelValidationError;
  useEffect(() => {
    if (!window.miwu || !configLoaded || !dirty || explicitConfigSaves.current > 0) {
      return;
    }

    const requestId = ++autoSaveRequestId.current;
    setConfigSaveState("saving");
    setConfigSaveError("");
    const timer = window.setTimeout(() => {
      autoSaveTimer.current = undefined;
      const configToSave = normalizeConfig({ ...draftConfig, theme: themePreference });
      void enqueueConfigSave(configToSave)
        .then(() => {
          if (autoSaveRequestId.current === requestId) {
            setActionError("");
            setConfigSaveState("saved");
          }
        })
        .catch((error) => {
          if (autoSaveRequestId.current === requestId) {
            setConfigSaveError(formatError(error));
            setConfigSaveState("error");
          }
        });
    }, 400);
    autoSaveTimer.current = timer;

    return () => {
      window.clearTimeout(timer);
      if (autoSaveTimer.current === timer) autoSaveTimer.current = undefined;
    };
  }, [configLoaded, dirty, draftConfig, themePreference, autoSaveResumeRevision]);

  function syncConfigState(config: AppConfig) {
    const normalized = normalizeConfig(config);
    setConfigSnapshots(normalized, normalized);
    setThemePreference(normalized.theme || "system");
  }

  function setConfigSnapshots(saved: AppConfig, draft: AppConfig) {
    if (saved.configRevision !== currentSaved.current.configRevision) {
      setLastEdit(edit => edit && restoreRouteEdit(saved, edit) ? edit : undefined);
    }
    const nextDraft = configsEqual(saved, draft) ? saved : draft;
    currentSaved.current = saved;
    currentDraft.current = nextDraft;
    setSavedConfig(saved);
    setDraftConfig(nextDraft);
  }

  function showToast(message: string) {
    publishAppToast(message);
  }

  async function resetOverviewStatistics() {
    if (!window.miwu?.resetOverviewStatistics) {
      throw new Error(t("Overview statistics reset is unavailable."));
    }

    usageStatsRequestId.current += 1;
    await window.miwu.resetOverviewStatistics();
    const requestId = ++usageStatsRequestId.current;
    const snapshot = await window.miwu.getUsageStats(
      usageRange,
      overviewUsageStatsFilter(usageRange, usageProviderFilter, usageModelFilter)
    );
    if (requestId === usageStatsRequestId.current) {
      setUsageStats(snapshot);
    }
    showToast(t("Overview statistics reset."));
  }

  function openUpdateDialog() {
    setUpdateDialogOpen(true);
    setUpdateActionError("");
    void checkForAppUpdate();
  }

  async function checkForAppUpdate() {
    if (updateActionBusyRef.current) {
      return;
    }
    if (!window.miwu?.updateCheck) {
      setUpdateDialogStatus({
        ...fallbackUpdateStatus,
        currentVersion: appInfo.version,
        lastError: t("Updates are only available in packaged builds."),
        state: "error"
      });
      return;
    }

    updateActionBusyRef.current = true;
    setUpdateActionBusy("check");
    setUpdateActionError("");
    try {
      setUpdateDialogStatus(await window.miwu.updateCheck());
    } catch (error) {
      setUpdateActionError(formatError(error));
    } finally {
      updateActionBusyRef.current = false;
      setUpdateActionBusy("");
    }
  }

  async function downloadAppUpdate() {
    if (updateActionBusyRef.current || !window.miwu?.updateDownload) {
      return;
    }

    updateActionBusyRef.current = true;
    setUpdateActionBusy("download");
    setUpdateActionError("");
    try {
      setUpdateDialogStatus(await window.miwu.updateDownload());
    } catch (error) {
      setUpdateActionError(formatError(error));
    } finally {
      updateActionBusyRef.current = false;
      setUpdateActionBusy("");
    }
  }

  async function installAppUpdate() {
    if (updateActionBusyRef.current || !window.miwu?.updateInstall) {
      return;
    }

    updateActionBusyRef.current = true;
    setUpdateActionBusy("install");
    setUpdateActionError("");
    try {
      await window.miwu.updateInstall();
    } catch (error) {
      setUpdateActionError(formatError(error));
      updateActionBusyRef.current = false;
      setUpdateActionBusy("");
    }
  }

  function updateConfig(mutator: (config: AppConfig) => AppConfig) {
    setConfigDraft(mutator(cloneConfig(currentDraft.current)));
  }

  function buildConfigUpdate(mutator: (config: AppConfig) => AppConfig): AppConfig {
    return normalizeConfig(mutator(cloneConfig(currentDraft.current)));
  }

  function setConfigDraft(config: AppConfig): AppConfig {
    const normalized = normalizeConfig(config);
    currentDraft.current = normalized;
    setDraftConfig(normalized);
    return normalized;
  }

  async function persistConfig(config: AppConfig, setError: (message: string) => void, options?: AppSaveConfigOptions, feedbackTarget: ConfigSaveFeedbackTarget = "global"): Promise<boolean> {
    const requestId = ++autoSaveRequestId.current;
    if (autoSaveTimer.current !== undefined) {
      window.clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = undefined;
    }
    const configWithTheme = normalizeConfig({
      ...config,
      theme: themePreference
    });
    if (!window.miwu) {
      syncConfigState(configWithTheme);
      return true;
    }

    explicitConfigSaves.current += 1;
    setError("");
    const showSaveFeedback = feedbackTarget !== "silent";
    if (showSaveFeedback) {
      setConfigSaveState("saving");
      setConfigSaveError("");
    } else {
      setConfigSaveState("idle");
      setConfigSaveError("");
    }
    let committed = false;
    try {
      await enqueueConfigSave(configWithTheme, options);
      committed = true;
      if (showSaveFeedback && (autoSaveRequestId.current === requestId || configsEqual(currentDraft.current, configWithTheme))) {
        setConfigSaveState("saved");
        setConfigSaveError("");
      }
      setError("");
      return true;
    } catch (error) {
      const message = formatError(error);
      setError(message);
      if (showSaveFeedback && autoSaveRequestId.current === requestId) {
        setConfigSaveError(message);
        setConfigSaveState(feedbackTarget === "form" ? "idle" : "error");
      }
      return false;
    } finally {
      explicitConfigSaves.current -= 1;
      // A failed form leaves the global draft untouched, so changing a ref alone
      // would never restart its cancelled autosave for unrelated pending edits.
      if (explicitConfigSaves.current === 0 && currentDraft.current !== currentSaved.current && (committed || feedbackTarget === "form")) {
        setAutoSaveResumeRevision((revision) => revision + 1);
      }
    }
  }

  function enqueueConfigSave(config: AppConfig, options?: AppSaveConfigOptions): Promise<AppConfig> {
    const baseDraft = currentDraft.current;
    return configSaveQueue.current.run(
      () => window.miwu!.saveConfig(config, options),
      (saved) => {
        const normalized = normalizeConfig(saved);
        const draft = reconcileDraft(baseDraft, normalized);
        const inverse = routeUndo(currentSaved.current, normalized);
        setConfigSnapshots(normalized, draft);
        if (inverse) setLastEdit(inverse);
      }
    );
  }

  function reconcileDraft(base: AppConfig, saved: AppConfig) {
    const merged = reconcileSavedConfig(base, currentDraft.current, saved);
    return merged === saved ? saved : normalizeConfig(merged);
  }

  async function requestCloud(request: CloudRequest): Promise<CloudResult> {
    const bridge = window.miwu;
    const invoke = bridge?.cloud;
    if (!bridge || !invoke) return { ok: false, error: "unavailable" };
    if (request.action !== "connect" && request.action !== "sync") {
      const result = await invoke(request);
      if (request.action === "logout" || (!result.ok && result.error === "expired")) setCloudUser(undefined);
      else if (result.ok && result.dashboard) setCloudUser(result.dashboard.user);
      return result;
    }
    // Use the same queue as normal edits. The main process rechecks the
    // revision against SQLite immediately before working on the snapshot.
    const base = currentDraft.current;
    return configSaveQueue.current.run(async () => {
      if (base !== currentSaved.current || currentDraft.current !== base) {
        return { result: { ok: false, error: "staleConfig" } as CloudResult };
      }
      const result = await invoke(request);
      if (!result.ok && result.error === "expired") setCloudUser(undefined);
      const changed = result.ok
        ? request.action === "connect" || result.outcome === "pull" || result.outcome === "restore"
        : result.error === "runtime" || result.error === "staleConfig";
      return { result, saved: changed ? await bridge.getConfig() : undefined };
    }, ({ saved }) => {
      if (!saved) return;
      const normalized = normalizeConfig(saved);
      const draft = reconcileDraft(base, normalized);
      setConfigSnapshots(normalized, draft);
    }).then(({ result }) => result);
  }

  async function persistApiKeys(apiKeys: ApiKeyConfig[], setError: (message: string) => void): Promise<boolean> {
    if (!window.miwu) {
      setError(t("API key persistence is only available in the Electron app."));
      return false;
    }

    if (apiKeySaveBusy.current) return false;
    apiKeySaveBusy.current = true;
    try {
      if (!window.miwu.saveApiKeys) {
        throw new Error("This app build does not expose API key persistence. Rebuild and restart the Electron app.");
      }
      await configSaveQueue.current.run(
        () => window.miwu!.saveApiKeys(apiKeys),
        (saved) => {
          const normalized = normalizeConfig(saved);
          setConfigSnapshots(
            mergeSavedApiKeys(currentSaved.current, normalized),
            mergeSavedApiKeys(currentDraft.current, normalized)
          );
        }
      );
      setError("");
      return true;
    } catch (error) {
      setError(formatError(error));
      return false;
    } finally {
      apiKeySaveBusy.current = false;
    }
  }

  function openAddApiKeyDialog() {
    setCreatedApiKey(undefined);
    setApiKeyDraft(createApiKeyDraft());
    setApiKeyError("");
    setApiKeyAddOpen(true);
  }

  function updateApiKeyDraft(patch: Partial<AddApiKeyDraft>) {
    setApiKeyDraft((current) => ({ ...current, ...patch }));
    setApiKeyError("");
  }

  function openEditApiKeyDialog(index: number) {
    const apiKey = apiKeys.find((item) => item.index === index);
    if (!apiKey) {
      return;
    }
    setApiKeyEditIndex(index);
    setApiKeyEditDraft(createApiKeyEditDraft(apiKey.key));
    setApiKeyError("");
  }

  function updateApiKeyEditDraft(patch: Partial<AddApiKeyDraft>) {
    setApiKeyEditDraft((current) => ({ ...current, ...patch }));
    setApiKeyError("");
  }

  async function submitApiKeyDraft() {
    if (!apiKeyDraft.name.trim()) {
      setApiKeyError(t("Name is required."));
      return;
    }
    if (!canSubmitApiKey) {
      setApiKeyError(t("Expiration is required."));
      return;
    }
    const apiKey = createGeneratedApiKey(apiKeyDraft);

    const next = buildConfigUpdate((config) => {
      const keys = normalizeApiKeys([...config.APIKEYS, apiKey], config.APIKEY);
      config.APIKEYS = keys;
      config.APIKEY = keys[0]?.key ?? "";
      return config;
    });
    if (await persistApiKeys(next.APIKEYS, setApiKeyError)) {
      setApiKeyAddOpen(false);
      setCreatedApiKey(apiKey);
    }
  }

  async function submitApiKeyEditDraft() {
    if (apiKeyEditIndex === undefined) {
      return;
    }
    if (!canSubmitApiKeyEdit) {
      setApiKeyError(t("Expiration is required."));
      return;
    }

    const next = buildConfigUpdate((config) => {
      const keys = normalizeApiKeys(config.APIKEYS, config.APIKEY).map((apiKey, index) =>
        index === apiKeyEditIndex ? updateApiKeyEditableConfig(apiKey, apiKeyEditDraft) : apiKey
      );
      config.APIKEYS = keys;
      config.APIKEY = keys[0]?.key ?? "";
      return config;
    });
    if (await persistApiKeys(next.APIKEYS, setApiKeyError)) {
      setApiKeyEditIndex(undefined);
    }
  }

  async function removeApiKey(index: number) {
    const next = buildConfigUpdate((config) => {
      const keys = normalizeApiKeys(config.APIKEYS, config.APIKEY).filter((_, itemIndex) => itemIndex !== index);
      config.APIKEYS = keys;
      config.APIKEY = keys[0]?.key ?? "";
      return config;
    });
    await persistApiKeys(next.APIKEYS, setApiKeyError);
  }

  function updateProviderInline(
    providerIndex: number,
    updater: (provider: GatewayProviderConfig) => GatewayProviderConfig
  ) {
    updateConfig((config) => {
      const existing = config.Providers[providerIndex];
      if (!existing) {
        return config;
      }
      const updated = updater(existing);
      config.Providers[providerIndex] = updated;
      if (existing.name && updated.name && existing.name !== updated.name) {
        return renameProviderReferences(config, existing.name, updated.name);
      }
      return config;
    });
  }

  function openAddProviderDialog() {
    if (!providerPresetsLoaded) {
      return;
    }
    setProviderImportOpen(false);
    setProviderImportPayload(undefined);
    setProviderAddOpen(true);
  }

  function openInspectProvider(index: number) {
    if (!draftConfig.Providers[index]) return;
    setActiveView("providers");
    setExternalInspect({ key: Date.now(), target: { kind: "provider", providerIndex: index } });
  }

  function openImportProviderDialog(payload: ProviderDeepLinkPayload) {
    if (!providerPresetsLoaded) {
      return;
    }
    setProviderImportOpen(true);
    setProviderImportPayload(payload);
    setProviderDeepLinkRequest(undefined);
    setProviderDeepLinkError("");
    setProviderDeepLinkBusy(false);
    setProviderAddOpen(true);
  }

  async function quickConnectProvider(
    result: QuickConnectProviderResult,
    options?: { keepOpen?: boolean }
  ): Promise<boolean> {
    const { provider, providerPlugins, additionalProviders } = result;
    const providerId = provider.id ?? providerNameSlug(provider.name);
    const importedProviderPlugins = materializeProviderPluginTemplates(
      providerPlugins,
      provider.name,
      provider.type,
      providerId
    );
    const wasImport = providerImportOpen;
    let saveErr = "";
    const next = buildConfigUpdate((config) => {
      config.Providers.push(provider, ...(additionalProviders ?? []));
      config.providerPlugins = mergeProviderPlugins(config.providerPlugins, importedProviderPlugins);
      if (!config.preferredProvider) {
        config.preferredProvider = provider.name;
      }
      return config;
    });
    const saveOptions = additionalProviders ? { applyProfile: false } : undefined;
    if (await persistConfig(next, (msg) => { saveErr = msg; }, saveOptions, "form")) {
      if (!options?.keepOpen) {
        setProviderImportOpen(false);
        setProviderImportPayload(undefined);
        setProviderAddOpen(false);
      }
      showToast(additionalProviders
        ? `${t("Providers imported")} · ${1 + additionalProviders.length}`
        : `${t(wasImport ? "Imported provider" : "Connected provider")} ${provider.name}`.trim());
      return true;
    }
    // Report the error to the active quick-connect form, including inline setup.
    if (saveErr) throw new Error(saveErr);
    return false;
  }

  async function quickConnectProviderInline(result: QuickConnectProviderResult): Promise<boolean> {
    return quickConnectProvider(result, { keepOpen: true });
  }

  function renameProviderInline(providerIndex: number, nextName: string) {
    updateConfig((config) => {
      const existing = config.Providers[providerIndex];
      if (!existing) return config;
      const trimmed = nextName.trim();
      if (!trimmed || trimmed === existing.name) return config;
      config.Providers[providerIndex] = { ...existing, name: trimmed };
      return renameProviderReferences(config, existing.name, trimmed);
    });
  }

  async function confirmProviderDeepLinkImport() {
    const request = providerDeepLinkRequest;
    if (!request || providerDeepLinkBusy) {
      return;
    }

    if (request.provider) {
      await openImportProviderDialog(request.provider);
      return;
    }

    setProviderDeepLinkBusy(true);
    setProviderDeepLinkError("");
    try {
      if (request.manifest) {
        if (!window.miwu?.fetchProviderManifest) {
          throw new Error("Request failed.");
        }
        const result = await window.miwu.fetchProviderManifest({ url: request.manifest.url });
        setProviderDeepLinkRequest({
          ...request,
          provider: result.provider
        });
        setProviderDeepLinkBusy(false);
        return;
      }

      setProviderDeepLinkBusy(false);
    } catch (error) {
      setProviderDeepLinkError(formatError(error));
      setProviderDeepLinkBusy(false);
    }
  }

  function setProviderEnabled(index: number, enabled: boolean) {
    if (!enabled && providerRemovalPlan(currentDraft.current, index).targets.size) {
      setProviderRemoval({ index, disable: true });
      return;
    }
    const next = buildConfigUpdate((config) => {
      const provider = config.Providers[index];
      if (!provider) {
        return config;
      }
      config.Providers[index] = {
        ...provider,
        enabled: enabled ? undefined : false
      };
      return config;
    });
    setConfigDraft(next);
    void persistConfig(next, setActionError);
  }

  async function confirmProviderDelete(replacements: Map<string, string>) {
    if (providerDeleteIndex === undefined || !providerDeleteItem) return;
    if (currentDraft.current.Providers[providerDeleteIndex]?.name !== providerDeleteItem.name) return;
    const { next } = providerRemovalPlan(currentDraft.current, providerDeleteIndex, replacements, providerRemoval?.disable);
    if (!next) return;
    if (!providerRemoval?.disable) next.providerPlugins = removeLocalAgentProviderPluginsForProvider(next.providerPlugins, providerDeleteItem);
    if (await persistConfig(next, setActionError, undefined, "form")) setProviderRemoval(undefined);
  }

  function openAddRoutingRuleDialog() {
    setRoutingEditIndex(undefined);
    setRoutingRuleDraft(createRoutingRuleDraft(draftConfig));
    setRoutingAddOpen(true);
  }

  function openEditRoutingRuleDialog(index: number) {
    const rule = draftConfig.Router.rules[index];
    if (!rule) {
      return;
    }
    setRoutingEditIndex(index);
    setRoutingRuleDraft(createRoutingRuleDraftFromRule(rule, draftConfig));
    setRoutingAddOpen(true);
  }

  function updateRoutingRuleDraft(patch: Partial<AddRoutingRuleDraft>) {
    setRoutingRuleDraft((current) => ({ ...current, ...patch }));
  }

  function submitRoutingRuleDraft() {
    if (!canSubmitRoutingRule) {
      return;
    }

    const rule = routingRuleFromDraft(
      routingRuleDraft,
      draftConfig.Router.rules,
      routingEditIndex === undefined ? undefined : draftConfig.Router.rules[routingEditIndex]
    );

    updateConfig((config) => {
      if (routingEditIndex === undefined) {
        config.Router.rules = [...config.Router.rules, rule];
      } else {
        config.Router.rules[routingEditIndex] = rule;
      }
      return config;
    });
    setRoutingEditIndex(undefined);
    setRoutingAddOpen(false);
  }

  function updateRoutingRule(index: number, patch: Partial<RouterRule>) {
    updateConfig((config) => {
      config.Router.rules = config.Router.rules.map((rule, ruleIndex) =>
        ruleIndex === index ? { ...rule, ...patch } : rule
      );
      return config;
    });
  }

  function moveRoutingRule(index: number, direction: -1 | 1) {
    updateConfig((config) => {
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= config.Router.rules.length) {
        return config;
      }
      const rules = [...config.Router.rules];
      const [rule] = rules.splice(index, 1);
      rules.splice(nextIndex, 0, rule);
      config.Router.rules = rules;
      return config;
    });
  }

  function removeRoutingRule(index: number) {
    updateConfig((config) => {
      config.Router.rules.splice(index, 1);
      return config;
    });
  }

  function confirmRoutingRuleDelete() {
    if (routingDeleteIndex === undefined) {
      return;
    }
    removeRoutingRule(routingDeleteIndex);
    setRoutingDeleteIndex(undefined);
  }

  function openAddVirtualModelDialog(prefillBaseModel?: string, tool?: string, selectedRoute?: string) {
    setVirtualModelEditIndex(undefined);
    const initial = createVirtualModelDraft(draftConfig);
    const model = prefillBaseModel || initial.fixedModel;
    const routes = toolRouteBindings(draftConfig, model);
    const selected = routes.filter(({ route }) => route.id === selectedRoute || routes.length === 1).map(({ route }) => route.id);
    setToolMount({ model, tool, selected, routeId: selectedRoute ?? selected[0] });
    setVirtualModelDraft(withMountedTool({ ...initial, fixedModel: model }, tool, true));
    setVirtualModelError("");
    setVirtualModelDialogOpen(true);
  }

  function openEditVirtualModelDialog(index: number, tool?: string, selectedRoute?: string) {
    const profile = draftConfig.virtualModelProfiles?.[index];
    if (!profile) {
      return;
    }
    setVirtualModelEditIndex(index);
    const initial = createVirtualModelDraftFromProfile(profile, draftConfig);
    const routes = toolRouteBindings(draftConfig, initial.fixedModel, index);
    const selected = routes.filter(({ route }) => route.id === selectedRoute || routes.length === 1).map(({ route }) => route.id);
    setToolMount({ model: initial.fixedModel, tool, selected, routeId: selectedRoute ?? selected[0] });
    setVirtualModelDraft(withMountedTool(initial, tool, false));
    setVirtualModelError("");
    setVirtualModelDialogOpen(true);
  }

  function updateVirtualModelDraft(patch: Partial<VirtualModelDraft>) {
    setVirtualModelDraft((current) => normalizeVirtualModelDraftPatch(current, patch));
    setVirtualModelError("");
  }

  function submitVirtualModelDraft() {
    if (toolMount.model && toolBindings.length && !toolMount.selected.length) return;
    if (virtualModelValidationError) {
      setVirtualModelError(translatedVirtualModelValidationError);
      return;
    }

    updateConfig((config) => {
      const values = [...(config.virtualModelProfiles ?? [])];
      const previousProfile = virtualModelEditIndex === undefined ? undefined : values[virtualModelEditIndex];
      const fork = !!previousProfile?.baseModel?.fixedModel && toolBindings.some(({ route }) => !toolMount.selected.includes(route.id));
      const profile = virtualModelProfileFromDraft(virtualModelDraft, values, virtualModelEditIndex, fork);
      if (virtualModelEditIndex === undefined || fork) {
        setToolRouteModel(config, toolMount.model, fusionModelSelector(profile.match.exactAliases?.[0] || profile.key), toolMount.selected, virtualModelEditIndex);
        values.push(profile);
      } else {
        values[virtualModelEditIndex] = profile;
      }
      config.virtualModelProfiles = values;
      config.mediaTools.enabled = !!config.toolHub.serverTools?.imageModel || virtualModelProfilesUseMediaTools(values);
      const existingMcpServers = mergedGlobalMcpServers(config);
      // Existing servers are shared resources. Switching a route to a different
      // server only changes its reference, never the old server's definition.
      const customMcpServer = fusionCustomMcpServerFromDraft(virtualModelDraft, existingMcpServers);
      if (!customMcpServer || existingMcpServers.some(server => server.name === customMcpServer.name)) return config;
      return replaceGlobalMcpServers(config, [...existingMcpServers, { ...customMcpServer, mode: "fusion" }]);
    });
    setVirtualModelEditIndex(undefined);
    setVirtualModelDialogOpen(false);
    setVirtualModelError("");
  }

  function removeVirtualModel(index: number) {
    updateConfig((config) => {
      detachModelTools(config, index, toolMount.selected);
      config.mediaTools.enabled = !!config.toolHub.serverTools?.imageModel || virtualModelProfilesUseMediaTools(config.virtualModelProfiles ?? []);
      return config;
    });
    setVirtualModelDialogOpen(false);
    setVirtualModelEditIndex(undefined);
  }

  function applyExtensionInstall(plugins: AppConfig["plugins"]) {
    if (JSON.stringify(currentDraft.current.plugins) !== JSON.stringify(draftConfig.plugins)) {
      throw Error(t("Extensions changed. Review the installation again."));
    }
    updateConfig(config => ({ ...config, plugins }));
    setActionError("");
    setExtensionInstallTarget(undefined);
  }

  async function openExtensionApp(index: number, appId?: string) {
    const plugin = draftConfig.plugins[index];
    if (!plugin?.id) {
      setActionError(t("Plugin app is not configured or enabled."));
      return;
    }
    if (!window.miwu?.openPluginApp) {
      setActionError(t("Plugin apps can be opened from the Electron app."));
      return;
    }

    try {
      if (!await persistConfig(draftConfig, setActionError)) {
        return;
      }
      await window.miwu.openPluginApp(plugin.id, appId);
      setActionError("");
    } catch (error) {
      setActionError(formatError(error));
    }
  }

  function confirmExtensionDelete() {
    if (!extensionDeleteItem) return;
    const { source, index } = extensionDeleteItem;
    updateConfig((config) => {
      if (source === "plugins") {
        config.plugins = config.plugins.filter((_, i) => i !== index);
      } else {
        config.providerPlugins = config.providerPlugins?.filter((_, i) => i !== index);
      }
      return config;
    });
    setExtensionDeleteTarget(undefined);
  }

  function openConfigureExtension(source: ExtensionSource, index: number) {
    if (source !== "plugins") {
      return;
    }
    const item = draftConfig.plugins[index];
    if (!item) {
      return;
    }
    setPluginSettingsDraft(createPluginSettingsDraft(item));
    setPluginSettingsError("");
    setExtensionConfigTarget({ index });
  }

  function updatePluginSettingsDraft(patch: Partial<PluginSettingsDraft>) {
    setPluginSettingsDraft((current) => ({ ...current, ...patch }));
    setPluginSettingsError("");
  }

  function submitPluginSettingsDraft() {
    if (!extensionConfigTarget) {
      return;
    }

    const settingsResult = pluginConfigPatchFromSettingsDraft(
      draftConfig.plugins[extensionConfigTarget.index]?.config,
      pluginSettingsDraft
    );
    if (!settingsResult.ok) {
      setPluginSettingsError(settingsResult.message);
      return;
    }

    updateConfig((config) => {
      const values = [...(config.plugins ?? [])];
      const item = values[extensionConfigTarget.index];
      if (!item) {
        return config;
      }
      values[extensionConfigTarget.index] = {
        ...item,
        ...settingsResult.value,
        browserGrant: item.module === settingsResult.value.module ? settingsResult.value.browserGrant : undefined,
        ...(item.runtime === "application-v1" ? {
          applicationGrant: pluginSettingsDraft.keyId && pluginSettingsDraft.allowedModels?.length && item.module === settingsResult.value.module
            ? { keyId: pluginSettingsDraft.keyId, models: pluginSettingsDraft.allowedModels } : undefined
        } : {})
      };
      config.plugins = values;
      return config;
    });
    setExtensionConfigTarget(undefined);
    setPluginSettingsError("");
  }

  function setExtensionEnabled(source: ExtensionSource, index: number, enabled: boolean) {
    updateConfig((config) => {
      if (source === "plugins") {
        config.plugins = config.plugins.map((item, i) => i === index ? { ...item, enabled } : item);
      } else {
        config.providerPlugins = config.providerPlugins?.map((item, i) =>
          i === index && isPlainRecord(item) ? { ...item, enabled } : item
        );
      }
      return config;
    });
  }

  function changeThemePreference(value: string) {
    const theme = normalizeThemePreference(value);
    const previousTheme = themePreference;
    setThemePreference(theme);

    if (!window.miwu?.setThemePreference) {
      updateConfig((config) => ({
        ...config,
        theme
      }));
      return;
    }

    const requestId = themePreferenceRequestId.current + 1;
    themePreferenceRequestId.current = requestId;
    void window.miwu.setThemePreference(theme)
      .then((savedTheme) => {
        if (themePreferenceRequestId.current !== requestId) {
          return;
        }
        setThemePreference(savedTheme);
        setActionError("");
      })
      .catch((error) => {
        if (themePreferenceRequestId.current !== requestId) {
          return;
        }
        setThemePreference(previousTheme);
        setActionError(formatError(error));
      });
  }

  function changeLaunchAtLogin(launchAtLogin: boolean) {
    updateConfig((config) => ({
      ...config,
      launchAtLogin
    }));
  }

  function changeTrayText(trayText: AppConfig["trayText"]) {
    updateConfig(config => ({ ...config, trayText }));
  }

  function changeTrayShowTokenRate(trayShowTokenRate: boolean) {
    updateConfig((config) => ({
      ...config,
      trayShowTokenRate
    }));
  }

  function changeTrayWidgets(widgets: TrayWidgetConfig[]) {
    const trayWidgets = normalizeTrayWidgets(widgets);
    updateConfig((config) => ({
      ...config,
      trayWidgets,
      trayWindowModules: normalizeTrayWindowModules([...trayWidgets.map((widget) => widget.type), "footer"])
    }));
  }

  function changeBotConfigs(botConfigs: BotGatewaySavedConfig[]) {
    const normalizedBotConfigs = normalizeBotGatewaySavedConfigs(botConfigs);
    const validIds = new Set(normalizedBotConfigs.map((config) => config.id));
    updateConfig((config) => ({
      ...config,
      botConfigs: normalizedBotConfigs,
      profile: {
        ...config.profile,
        profiles: config.profile.profiles.map((profile) =>
          profile.botConfigId && !validIds.has(profile.botConfigId)
            ? removeProfileBotReference(profile)
            : profile
        )
      }
    }));
  }

  function changeObservabilityConfig(patch: Partial<AppConfig["observability"]>) {
    updateConfig((config) => ({
      ...config,
      observability: normalizeObservabilityConfig({
        ...config.observability,
        ...patch
      })
    }));
  }

  function changeProxyConfig(patch: Partial<AppConfig["proxy"]>) {
    updateConfig((config) => ({
      ...config,
      proxy: normalizeProxyConfig({
        ...config.proxy,
        ...patch,
        upstream: {
          ...config.proxy.upstream,
          ...(patch.upstream ?? {}),
          custom: {
            ...config.proxy.upstream.custom,
            ...(patch.upstream?.custom ?? {})
          }
        }
      })
    }));
  }

  function changeToolHubConfig(patch: Partial<AppConfig["toolHub"]>) {
    updateConfig((config) => ({
      ...config,
      ...(patch.serverTools && patch.serverTools.imageModel !== config.toolHub.serverTools?.imageModel && {
        mediaTools: { ...config.mediaTools, enabled: !!patch.serverTools.imageModel || virtualModelProfilesUseMediaTools(config.virtualModelProfiles ?? []) }
      }),
      toolHub: normalizeToolHubConfig({
        ...config.toolHub,
        ...patch,
        llm: {
          ...config.toolHub.llm,
          ...(patch.llm ?? {})
        }
      })
    }));
  }

  function openBotSettingsWithAddDialog() {
    setSettingsInitialPage("bots");
    setSettingsBotAddRequestKey((current) => current + 1);
    setSettingsOpen(true);
  }

  function openSettingsDialog() {
    setSettingsInitialPage("general");
    setSettingsOpen(true);
  }

  function openGeneralSettingsDialog() {
    setSettingsInitialPage("general");
    setSettingsOpen(true);
  }

  function changeLanguagePreference(value: string) {
    const language = normalizeLanguagePreference(value);
    setLanguagePreference(language);
    persistLanguagePreference(language);
  }

  function selectNavigationItem(id: NavigationId) {
    setActiveView(id);
  }

  async function toggleGatewayService() {
    if (!window.miwu) {
      setActionError(t("Service control is available in the Electron app."));
      return;
    }

    const shouldStop = gatewayStatus.state === "running" || gatewayStatus.state === "starting";
    setGatewayActionTargetActive(!shouldStop);
    setGatewayActionBusy(true);
    setActionError("");
    setActionMessage("");
    try {
      const status = shouldStop ? await window.miwu.stopGateway() : await window.miwu.startGateway();
      setGatewayStatus(status);
      setActionMessage(translateAppErrorMessage(copy, gatewayServiceMessage(status, shouldStop)));
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setGatewayActionBusy(false);
      setGatewayActionTargetActive(undefined);
    }
  }

  function updateRequestLogFilter(patch: RequestLogListFilter, resetPage = true) {
    setRequestLogFilter((current) => ({
      ...current,
      ...patch,
      page: resetPage ? 1 : patch.page ?? current.page
    }));
  }

  function updateAgentAnalysisAgent(value: AgentFilterValue) {
    setAgentAnalysisAgent(value);
    setAgentAnalysisSession(undefined);
  }

  function updateAgentAnalysisRange(value: UsageStatsRange) {
    setAgentAnalysisRange(value);
    setAgentAnalysisSession(undefined);
  }

  function openAddProfileDialog() {
    setProfileActionError("");
    setProfileAddOpen(true);
  }

  async function runProfileAction(index: number, surface: ProfileOpenSurface, action: "launch" | "stop" | "copy", previewCommand?: string) {
    const profile = draftConfig.profile.profiles[index];
    if (!profile || profileActionBusy) return;
    if (action !== "stop" && (!profile.enabled || !profileOpenSurfaces(profile).includes(surface))) return;

    setProfileActionError("");
    setProfileActionBusy({ profileId: profile.id, surface });
    const request = { profileId: profile.id, surface };
    try {
      if (action === "copy") {
        if (!window.miwu?.getProfileOpenCommand) return showToast(t("Copy failed"));
        const command = previewCommand ?? (await window.miwu.getProfileOpenCommand(request)).command;
        await copyTextToClipboard(command);
        showToast(t("CLI command copied"));
        return;
      }
      if (action === "launch") {
        let saveError = "";
        if (!(await persistConfig(draftConfig, message => { saveError = message; }, profile.scope === "miwu" || isManagedAgent(profile.agent) ? { applyProfile: false } : undefined, "silent"))) {
          showToast(saveError || t("Failed to save profile before opening."));
          return;
        }
        if (!window.miwu?.openProfile) return showToast(t("Profile opening is only available in the Electron app."));
        const result = await window.miwu.openProfile(request);
        showToast(translateAppErrorMessage(copy, result.message));
      } else {
        if (!window.miwu?.stopProfile) return showToast(t("Profile stopping is only available in the Electron app."));
        const result = await window.miwu.stopProfile(request);
        if (result.stopped) removeProfileRuntimeEntry(result.profileId, result.surface);
        showToast(translateAppErrorMessage(copy, result.message));
      }
      await refreshProfileRuntimeStatus();
    } catch (error) {
      showToast(formatError(error));
    } finally {
      setProfileActionBusy(undefined);
    }
  }

  async function openProfileApp(profile: ProfileConfig) {
    setProfileOpenDialog((current) => current?.profile.id === profile.id
      ? { ...current, busy: "app", error: "" }
      : { busy: "app", mode: "choose", profile });
    let saveError = "";
    const setSaveError = (message: string) => {
      saveError = message;
      setProfileActionError(message);
    };
    if (!(await persistConfig(draftConfig, setSaveError, profile.scope === "miwu" || isManagedAgent(profile.agent) ? { applyProfile: false } : undefined, "silent"))) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: saveError || t("Failed to save profile before opening.") }
        : current);
      return;
    }
    if (!window.miwu?.openProfile) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: t("Profile opening is only available in the Electron app.") }
        : current);
      return;
    }
    try {
      const result = await window.miwu.openProfile({ profileId: profile.id, surface: "app" });
      await refreshProfileRuntimeStatus();
      setProfileOpenDialog(undefined);
      showToast(translateAppErrorMessage(copy, result.message));
    } catch (error) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: formatError(error) }
        : current);
    }
  }

  async function stopProfileApp(profile: ProfileConfig) {
    setProfileOpenDialog((current) => current?.profile.id === profile.id
      ? { ...current, busy: "app", error: "" }
      : current);
    if (!window.miwu?.stopProfile) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: t("Profile stopping is only available in the Electron app.") }
        : current);
      return;
    }
    try {
      const result = await window.miwu.stopProfile({ profileId: profile.id, surface: "app" });
      removeProfileRuntimeEntry(result.profileId, result.surface);
      await refreshProfileRuntimeStatus();
      setProfileOpenDialog(undefined);
      showToast(translateAppErrorMessage(copy, result.message));
    } catch (error) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: formatError(error) }
        : current);
    }
  }

  async function refreshProfileRuntimeStatus(): Promise<void> {
    if (!window.miwu?.getProfileRuntimeStatus) {
      setProfileRuntimeStatus({ profiles: [] });
      return;
    }
    try {
      const next = await window.miwu.getProfileRuntimeStatus();
      setProfileRuntimeStatus(next);
    } catch {
      setProfileRuntimeStatus({ profiles: [] });
    }
  }

  function removeProfileRuntimeEntry(profileId: string, surface: ProfileOpenSurface) {
    setProfileRuntimeStatus((current) => ({
      profiles: current.profiles.filter((entry) => entry.profileId !== profileId || entry.surface !== surface)
    }));
  }

  async function quickConnectAgent(selection: QuickConnectAgentSelection): Promise<boolean> {
    const { agent, model, name } = selection;
    const { buildQuickAgentProfile } = await import("./components/quick-connect/connect-agent-sheet.js");
    const profile = buildQuickAgentProfile(agent, draftConfig, appInfo, {
      scope: selection.scope,
      model,
      name
    });
    let insertedIndex = draftConfig.profile.profiles.length;
    const next = buildConfigUpdate((config) => {
      const profiles = [...config.profile.profiles];
      insertedIndex = profiles.length;
      profiles.push(profile);
      return {
        ...config,
        profile: {
          ...config.profile,
          enabled: true,
          profiles: enforceSingleEnabledGlobalProfilePerAgent(profiles, insertedIndex)
        }
      };
    });
    if (!(await persistConfig(next, setProfileActionError, { applyProfile: profile.scope === "global" }, "form"))) {
      return false;
    }
    setProfileAddOpen(false);
    setProfileActionError("");
    setActiveView("providers");
    setExternalInspect({ key: Date.now(), target: { kind: "agent", profileIndex: insertedIndex } });
    if (isManagedAgent(profile.agent) && profile.scope === "global") {
      if (window.miwu && gatewayStatus.state !== "running" && gatewayStatus.state !== "starting") {
        try {
          const status = await window.miwu.startGateway();
          setGatewayStatus(status);
          if (status.state === "error") {
            setActionError(gatewayServiceMessage(status, false));
            return true;
          }
        } catch (error) {
          setActionError(formatError(error));
          return true;
        }
      }
      showToast(t("Profile saved"));
    } else showToast(`${t("Connected")} ${profile.name}`.trim());
    return true;
  }

  function saveProfileFromInspector(index: number, nextProfile: ProfileConfig) {
    updateConfig((next) => {
      const profiles = [...next.profile.profiles];
      if (!profiles[index]) return next;
      profiles[index] = normalizeProfileItem(nextProfile, index);
      return {
        ...next,
        profile: {
          ...next.profile,
          profiles: enforceSingleEnabledGlobalProfilePerAgent(profiles, index)
        }
      };
    });
  }

  function updateProfileItem(index: number, patch: Partial<ProfileConfig>) {
    updateConfig((next) => {
      const profiles = [...next.profile.profiles];
      const current = profiles[index];
      if (!current) {
        return next;
      }
      profiles[index] = normalizeProfileItem({ ...current, ...patch }, index);
      return {
        ...next,
        profile: {
          ...next.profile,
          profiles: enforceSingleEnabledGlobalProfilePerAgent(profiles, index)
        }
      };
    });
  }

  async function recoverGlobalProfile(index: number) {
    const profile = currentDraft.current.profile.profiles[index];
    if (!profile || !window.miwu?.recoverGlobalProfile) return;
    ++autoSaveRequestId.current;
    if (autoSaveTimer.current !== undefined) {
      window.clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = undefined;
    }
    explicitConfigSaves.current += 1;
    setProfileActionBusy({ profileId: profile.id, surface: "cli" });
    setProfileActionError("");
    try {
      const result = await configSaveQueue.current.run(
        () => window.miwu!.recoverGlobalProfile(profile.id),
        (result) => {
          const saved = normalizeConfig(result.config);
          const draft = normalizeConfig(reconcileSavedConfig(currentSaved.current, currentDraft.current, saved));
          // An unsaved toggle must never re-enable the recovered takeover.
          draft.profile.profiles = draft.profile.profiles.map(item => item.id === profile.id ? { ...item, enabled: false } : item);
          setConfigSnapshots(saved, draft);
        }
      );
      if (!result.status.ok) throw new Error(result.status.message);
      showToast(t("Original settings restored. This profile is disabled. Reopen the agent."));
    } catch (error) {
      setProfileActionError(formatError(error));
    } finally {
      explicitConfigSaves.current -= 1;
      setProfileActionBusy(undefined);
      setAutoSaveResumeRevision(revision => revision + 1);
    }
  }

  function removeProfile(index: number) {
    updateConfig((next) => ({
      ...next,
      profile: {
        ...next.profile,
        profiles: next.profile.profiles.filter((_, itemIndex) => itemIndex !== index)
      }
    }));
  }

  function confirmProfileDelete() {
    if (profileDeleteIndex === undefined) {
      return;
    }
    removeProfile(profileDeleteIndex);
    setProfileDeleteIndex(undefined);
  }

  const overviewOnConfigureProviderAccounts = usePageAction(() => selectNavigationItem("providers"));
  const overviewSaveLayout = usePageAction((items: OverviewItem[], setError: (message: string) => void) =>
    persistConfig(buildConfigUpdate(config => ({ ...config, ...overviewSettings(items, config.overviewWidgets) })), setError, undefined, "form"));
  const overviewRefreshProviderAccounts = usePageAction(refreshProviderAccountsNow);
  const overviewResetStatistics = usePageAction(resetOverviewStatistics);
  const usageFilters = useMemo(() => ({
    modelFilter: usageModelFilter,
    providerFilter: usageProviderFilter,
    providers: draftConfig.Providers,
    setModelFilter: setUsageModelFilter,
    setProviderFilter: setUsageProviderFilter
  }), [draftConfig.Providers, usageModelFilter, usageProviderFilter]);

  const profileAddAction = usePageAction(openAddProfileDialog);
  const profileAction = usePageAction(runProfileAction);
  const profileRecoverAction = usePageAction(recoverGlobalProfile);
  const profileSaveInspectorAction = usePageAction(saveProfileFromInspector);
  const profileUpdateItemAction = usePageAction(updateProfileItem);
  const botCreateAction = usePageAction(openBotSettingsWithAddDialog);

  const providerAddAction = usePageAction(openAddProviderDialog);
  const providerInlineUpdateAction = usePageAction(updateProviderInline);
  const providerRenameAction = usePageAction(renameProviderInline);
  const notifyAction = usePageAction(showToast);
  const providerSetEnabledAction = usePageAction(setProviderEnabled);

  const stableRequestCloud = usePageAction(requestCloud);
  const apiKeyAddAction = usePageAction(openAddApiKeyDialog);
  const apiKeyEditAction = usePageAction(openEditApiKeyDialog);
  const apiKeyRemoveAction = usePageAction(removeApiKey);
  const extensionConfigureAction = usePageAction(openConfigureExtension);
  const extensionInstallAction = usePageAction(() => setExtensionInstallTarget("install"));
  const pinExtension = usePageAction((id: string) => {
    updateConfig(config => {
      const plugin = config.plugins.find(item => item.id === id);
      if (plugin && marketManaged(plugin)) plugin.versionPinned = !plugin.versionPinned || undefined;
      return config;
    });
  });
  const extensionOpenAppAction = usePageAction((index: number, appId?: string) => void openExtensionApp(index, appId));
  const extensionRemoveAction = usePageAction((source: ExtensionSource, index: number) =>
    setExtensionDeleteTarget({ index, source })
  );
  const extensionSetEnabledAction = usePageAction(setExtensionEnabled);
  const logsEnableAction = usePageAction(() => changeObservabilityConfig({ requestLogs: true }));
  const logsUpdateFilterAction = usePageAction(updateRequestLogFilter);
  const observabilitySetAgentAction = usePageAction(updateAgentAnalysisAgent);
  const observabilitySetRangeAction = usePageAction(updateAgentAnalysisRange);
  const routingAddAction = usePageAction(openAddRoutingRuleDialog);
  const routingEditAction = usePageAction(openEditRoutingRuleDialog);
  const routingMoveAction = usePageAction(moveRoutingRule);
  const routingUpdateFallbackAction = usePageAction((fallback: AppConfig["Router"]["fallback"]) => updateConfig((config) => {
    config.Router.fallback = normalizeRouterFallbackConfig(fallback);
    return config;
  }));
  const routingUpdateRuleAction = usePageAction(updateRoutingRule);
  const virtualModelAddAction = usePageAction(openAddVirtualModelDialog);
  const virtualModelEditAction = usePageAction(openEditVirtualModelDialog);

  const stableOpenCommandPalette = usePageAction((query?: string) => setCommandSearch(query ?? ""));
  const stableOpenServerSettings = usePageAction(openGeneralSettingsDialog);
  const stableOpenSettings = usePageAction(openSettingsDialog);
  const [cloudAccountDialogOpen, setCloudAccountDialogOpen] = useState(false);
  const openCloudAccount = usePageAction(() => {
    if (activeView !== "cloud") {
      cloudReturnView.current = activeView;
      setActiveView("cloud");
    }
  });
  const openCloudAccountDialog = usePageAction(() => {
    if (activeView !== "cloud") {
      cloudReturnView.current = activeView;
      setActiveView("cloud");
    }
    setCloudAccountDialogOpen(true);
  });
  const clearCloudAccountDialog = usePageAction(() => setCloudAccountDialogOpen(false));
  const signOutCloudAccount = usePageAction(async () => {
    if (!cloudUser) return;
    await stableRequestCloud({ action: "logout", uid: cloudUser.uid });
  });
  const accountIconOnly = compactLayout || !sidebarOpen;
  const accountButton = useMemo(() => window.miwu?.cloud && (
    <CloudAvatarButton
      user={cloudUser}
      active={showingCloud}
      onClick={openCloudAccount}
      onManageAccount={cloudUser ? openCloudAccountDialog : undefined}
      onSignOut={cloudUser ? signOutCloudAccount : undefined}
      iconOnly={accountIconOnly}
    />
  ), [cloudUser, showingCloud, openCloudAccount, openCloudAccountDialog, signOutCloudAccount, accountIconOnly]);
  const stableSelectNavigation = usePageAction(selectNavigationItem);
  const stableToggleGateway = usePageAction(toggleGatewayService);

  const closeCloudAccount = usePageAction(() => setActiveView(cloudReturnView.current));
  const cloudViewProps = useMemo(() => ({
    onBack: closeCloudAccount,
    config: draftConfig,
    dirty,
    userId: cloudUser?.uid,
    request: stableRequestCloud,
    openAccountDialog: cloudAccountDialogOpen,
    onAccountDialogOpened: clearCloudAccountDialog
  }), [clearCloudAccountDialog, closeCloudAccount, cloudAccountDialogOpen, cloudUser?.uid, dirty, draftConfig, stableRequestCloud]);

  const apiKeysViewProps = useMemo(() => ({
    addApiKey: apiKeyAddAction,
    apiKeys,
    editApiKey: apiKeyEditAction,
    error: apiKeyError,
    notify: notifyAction,
    removeApiKey: apiKeyRemoveAction
  }), [apiKeyAddAction, apiKeyEditAction, apiKeyError, apiKeyRemoveAction, apiKeys, notifyAction]);

  const refreshRecipes = usePageAction(async () => {
    const saved = await window.miwu!.getConfig();
    if (currentDraft.current === currentSaved.current) syncConfigState(saved);
  });
  const rollbackExtension = usePageAction(async (index: number) => {
    const item = draftConfig.plugins[index];
    const previous = item?.previousRelease;
    if (!previous || !window.miwu || !window.confirm(t("Restore the previous extension version and permissions?") + "\n" +
      item.id + " " + (previous.version ?? "") + "\n" + (previous.integrity ?? [...(previous.apps ?? []).map(app => app.url), ...(previous.pages ?? []).map(page => page.id)].join(", ")) + "\n" + (previous.permissions ?? []).join(", "))) return;
    try {
      const plugins = [...draftConfig.plugins];
      plugins[index] = restorePinnedExtension(item);
      checkPluginRequirements(plugins, new Set([item.id]));
      if (previous.module && previous.integrity) {
        await window.miwu.preparePluginModules({ modules: [{ id: item.id, modulePath: previous.module, integrity: previous.integrity }] });
      }
      applyExtensionInstall(plugins);
    } catch (error) {
      setActionError(formatError(error));
    }
  });
  const saveScheduler = usePageAction((enabled: boolean, settings: import("@miwu/core/contracts/account-scheduler").SchedulerConfig,
    selection?: import("./components/scheduler-pool").AccountSelection) => {
    updateConfig(config => applyScheduler(config, enabled, settings, selection));
  });
  const extensionsViewProps = useMemo(() => ({
    pluginCatalog, checkingPlugins, catalogFailed, checkPluginUpdates, pinExtension,
    reviewRelease: setExtensionInstallTarget,
    pluginPages,
    openPluginPage: stableSelectNavigation,
    saveScheduler,
    rollbackExtension,
    configureExtension: extensionConfigureAction,
    config: draftConfig,
    installExtension: extensionInstallAction,
    openExtensionApp: extensionOpenAppAction,
    removeExtension: extensionRemoveAction,
    setExtensionEnabled: extensionSetEnabledAction
  }), [draftConfig, pluginPages, stableSelectNavigation, pluginCatalog, checkingPlugins, catalogFailed, checkPluginUpdates, pinExtension, saveScheduler, rollbackExtension, extensionConfigureAction, extensionInstallAction, extensionOpenAppAction, extensionRemoveAction, extensionSetEnabledAction]);

  const logsViewProps = useMemo(() => ({
    compact: compactLayout,
    enabled: requestLogsEnabled,
    error: logs.error,
    filter: requestLogFilter,
    loading: logs.loading,
    onEnable: logsEnableAction,
    page: logs.snapshot,
    refreshLogs: logs.refresh,
    updateFilter: logsUpdateFilterAction
  }), [compactLayout, logs.error, logs.loading, logs.refresh, logs.snapshot, logsEnableAction, logsUpdateFilterAction, requestLogFilter, requestLogsEnabled]);

  const outline = analysis.snapshot.selectedSession?.tokenOutline;
  const outlineMetadata = outline && draftConfig.Providers.find(provider => provider.name === outline.provider)?.modelMetadata?.[outline.model];
  const outlineWindow = outlineMetadata?.contextWindow ?? outlineMetadata?.maxContextWindow;
  const observabilityViewProps = useMemo(() => ({
    outlineWindow,
    agentFilter: agentAnalysisAgent,
    enabled: requestLogsEnabled,
    error: analysis.error,
    loading: analysis.loading,
    onEnable: logsEnableAction,
    onEnableRequestLogs: logsEnableAction,
    range: agentAnalysisRange,
    refreshAnalysis: analysis.refresh,
    requestLogsEnabled,
    selectedSession: agentAnalysisSession,
    setAgentFilter: observabilitySetAgentAction,
    setRange: observabilitySetRangeAction,
    setSelectedSession: setAgentAnalysisSession,
    snapshot: analysis.snapshot
  }), [outlineWindow, agentAnalysisAgent, agentAnalysisRange, agentAnalysisSession, analysis.error, analysis.loading, analysis.refresh, analysis.snapshot, logsEnableAction, observabilitySetAgentAction, observabilitySetRangeAction, requestLogsEnabled]);

  const overviewViewProps = useMemo(() => ({
    onConfigureProviderAccounts: overviewOnConfigureProviderAccounts,
    onSaveLayout: overviewSaveLayout,
    overviewLayout: draftConfig.overviewLayout,
    overviewCharts: draftConfig.overviewCharts,
    overviewWidgets: draftConfig.overviewWidgets,
    trayWidgets: draftConfig.trayWidgets,
    providerAccounts: providerAccountSnapshots,
    providerAccountRefreshing,
    refreshProviderAccounts: overviewRefreshProviderAccounts,
    resetOverviewStatistics: overviewResetStatistics,
    setUsageRange,
    usageFilters,
    usageLoading,
    usageRange,
    usageStats
  }), [draftConfig.overviewLayout, draftConfig.overviewCharts, draftConfig.overviewWidgets, draftConfig.trayWidgets, overviewOnConfigureProviderAccounts, overviewSaveLayout, overviewRefreshProviderAccounts, overviewResetStatistics, providerAccountRefreshing, providerAccountSnapshots, usageFilters, usageLoading, usageRange, usageStats]);

  const routingViewProps = useMemo(() => ({
    addRule: routingAddAction,
    config: draftConfig,
    editRule: routingEditAction,
    moveRule: routingMoveAction,
    providers: schedulerModelOptions(draftConfig),
    removeRule: setRoutingDeleteIndex,
    updateFallback: routingUpdateFallbackAction,
    updateRule: routingUpdateRuleAction
  }), [draftConfig, routingAddAction, routingEditAction, routingMoveAction, routingUpdateFallbackAction, routingUpdateRuleAction]);

  const undoLastEdit = usePageAction(async () => {
    if (!lastEdit || currentDraft.current !== currentSaved.current || explicitConfigSaves.current) return;
    const restored = restoreRouteEdit(currentSaved.current, lastEdit);
    if (!restored || !window.confirm(t("Restore the previous provider, model and routing settings?"))) return;
    if (await persistConfig(restored, setActionError)) setLastEdit(undefined);
  });
  const providersViewProps = useMemo(() => ({
    accountSnapshots: providerAccountSnapshots,
    config: draftConfig,
    dirty,
    externalInspect,
    notify: notifyAction,
    onAddProfile: profileAddAction,
    onAddProvider: providerAddAction,
    onAddVirtualModel: virtualModelAddAction,
    onCreateBot: botCreateAction,
    onEditRule: routingEditAction,
    onEditVirtualModel: virtualModelEditAction,
    onProfileAction: profileAction,
    profileActionBusy,
    onRecoverGlobalProfile: profileRecoverAction,
    onRemoveProfile: setProfileDeleteIndex,
    onRemoveProvider: (index: number) => setProviderRemoval({ index, disable: false }),
    onRenameProvider: providerRenameAction,
    onSaveProfile: profileSaveInspectorAction,
    onSetProviderEnabled: providerSetEnabledAction,
    onUndo: !dirty && lastEdit ? undoLastEdit : undefined,
    onUpdateFallback: routingUpdateFallbackAction,
    onUpdateProfile: profileUpdateItemAction,
    onUpdateProvider: providerInlineUpdateAction,
    profileRuntimeStatus,
    recentLogs: requestLogsEnabled ? routingLogs.snapshot.items : undefined,
    refreshRecipes,
    routingManager: routingViewProps
  }), [
    botCreateAction,
    dirty,
    draftConfig,
    externalInspect,
    lastEdit,
    notifyAction,
    profileAddAction,
    profileAction,
    profileActionBusy,
    profileRecoverAction,
    profileRuntimeStatus,
    profileSaveInspectorAction,
    profileUpdateItemAction,
    providerAccountSnapshots,
    providerAddAction,
    providerInlineUpdateAction,
    providerRenameAction,
    providerSetEnabledAction,
    refreshRecipes,
    requestLogsEnabled,
    routingEditAction,
    routingLogs.snapshot.items,
    routingUpdateFallbackAction,
    routingViewProps,
    undoLastEdit,
    virtualModelAddAction,
    virtualModelEditAction
  ]);

  const changeMcpServers = usePageAction((servers: GatewayMcpServerConfig[]) => {
    updateConfig(config => replaceGlobalMcpServers(config, servers));
  });
  const changeToolHub = usePageAction(changeToolHubConfig);
  const toolHubViewProps = useMemo(() => ({
    copy,
    desktop: appInfo.desktop,
    mcpServers: mergedGlobalMcpServers(draftConfig),
    onChange: changeToolHub,
    onChangeMcpServers: changeMcpServers,
    providers: draftConfig.Providers,
    toolHub: draftConfig.toolHub
  }), [appInfo.desktop, changeMcpServers, changeToolHub, copy, draftConfig]);

  const mainViewProps = useMemo(() => ({
    toolhub: toolHubViewProps,
    apiKeys: apiKeysViewProps,
    cloud: cloudViewProps,
    extensions: extensionsViewProps,
    pluginPage: activePluginPage && <PluginPageView key={activePluginPage.id} entry={activePluginPage} />,
    logs: logsViewProps,
    observability: observabilityViewProps,
    overview: overviewViewProps,
    providers: providersViewProps
  }), [apiKeysViewProps, cloudViewProps, extensionsViewProps, activePluginPage, logsViewProps, observabilityViewProps, overviewViewProps, providersViewProps, toolHubViewProps]);

  const hasOpenDialog = Boolean(
    schedulerSettings ||
    commandPaletteOpen ||
    settingsOpen ||
    updateDialogOpen ||
    providerAddOpen ||
    providerDeleteIndex !== undefined ||
    providerDeepLinkRequest ||
    profileAddOpen ||
    profileDeleteIndex !== undefined ||
    profileOpenDialog ||
    apiKeyAddOpen ||
    apiKeyEditIndex !== undefined ||
    createdApiKey ||
    routingAddOpen ||
    routingDeleteIndex !== undefined ||
    virtualModelDialogOpen ||
    !!extensionInstallTarget ||
    extensionConfigTarget ||
    extensionDeleteTarget
  );

  useDesktopHotkeys({
    enabled: configLoaded && !showingSignIn,
    hasOpenDialog,
    isMac,
    onFocusSearch: () => {
      const activeContainer = document.querySelector<HTMLElement>(`[data-view="${activeView}"]:not([hidden])`);
      const input = activeContainer?.querySelector<HTMLInputElement>('input[type="search"], input[aria-label*="Search"], input[aria-label*="搜索"], input[placeholder*="搜索"], input[placeholder*="Search"]');
      input?.focus();
      input?.select();
    },
    onSelectIndex: (index) => {
      const item = visibleNavigation[index];
      if (item) {
        selectNavigationItem(item.id);
      }
    },
    onToggleCommandPalette: () => {
      setCommandSearch((current) => current === null ? "" : null);
    },
    onToggleSettings: () => {
      if (settingsOpen) {
        setSettingsOpen(false);
      } else {
        openSettingsDialog();
      }
    },
    onToggleSidebar: () => {
      setSidebarOpen((current) => !current);
    }
  });

  if (!configLoaded) {
    return (
      <main className="flex h-full items-center justify-center bg-background p-6 text-foreground">
        {configLoadError ? (
          <section role="alert" className="max-w-lg space-y-3">
            <h1 className="font-semibold">{t("Failed to load configuration")}</h1>
            <p className="break-words whitespace-pre-wrap text-sm">{configLoadError}</p>
            <Button unstyled className="rounded-md border px-3 py-1.5 text-sm" onClick={() => window.location.reload()}>
              {t("Reload configuration")}
            </Button>
          </section>
        ) : <span role="status">{t("Loading")}</span>}
      </main>
    );
  }

  if (showingSignIn) {
    return (
      <AppI18nContext.Provider value={copy}>
        <Suspense fallback={null}>
          <CloudSignIn run={stableRequestCloud} onBack={closeCloudAccount} />
        </Suspense>
      </AppI18nContext.Provider>
    );
  }

  // Only discard read-only views. Keep drafts, undo state, interactive
  // plugin pages and transient credentials in their original renderer.
  const canRelease = appInfo.desktop && ["overview", "providers", "logs", "observability", "api-keys"].includes(activeView)
    && !dirty && !lastEdit && !settingsOpen && !commandPaletteOpen && !configSaveError
    && configSaveState !== "saving" && configSaveState !== "error" && !gatewayActionBusy
    && !profileActionBusy && !profileAddOpen && !profileOpenDialog && profileDeleteIndex === undefined
    && !providerAddOpen && !providerImportOpen && !providerRemoval && !providerDeepLinkBusy
    && !apiKeyAddOpen && apiKeyEditIndex === undefined && !createdApiKey && !virtualModelDialogOpen
    && !routingAddOpen && routingEditIndex === undefined && !extensionConfigTarget && !extensionInstallTarget
    && !updateActionBusy && !updateDialogOpen;

  return (
    <AppI18nContext.Provider value={copy}>
      <ThemeContext.Provider value={appearance}>
        <div data-idle-view={canRelease ? activeView : undefined} data-desktop={appInfo.desktop} className="relative flex h-full min-h-0 w-full min-w-0 overflow-hidden bg-background text-foreground max-[720px]:flex-col">
          {accountIconOnly && accountButton}
          <MainLayout
            sidebarAccount={accountIconOnly ? null : accountButton}
            activeView={activeView}
            compactLayout={compactLayout}
            config={draftConfig}
            copy={copy}
            gatewayActionBusy={gatewayActionBusy}
            gatewayEndpoint={gatewayEndpoint}
            gatewayStartupError={gatewayStartupError}
            gatewayStatus={gatewayStatus}
            gatewayTargetActive={gatewayActionTargetActive}
            isMac={isMac}
            onOpenCommandPalette={stableOpenCommandPalette}
            onOpenServerSettings={stableOpenServerSettings}
            onOpenSettings={stableOpenSettings}
            onSelectNavigationItem={stableSelectNavigation}
            shouldReduceMotion={shouldReduceMotion}
            sidebarOpen={sidebarOpen}
            toggleGatewayService={stableToggleGateway}
            visibleNavigation={visibleNavigation}
            viewProps={mainViewProps}
          />

          {schedulerDialog && schedulerSettings && <Suspense fallback={null}><SchedulerDialog config={draftConfig} initial={schedulerSettings} kind={schedulerDialog} enabled
            close={() => setSchedulerDialog(undefined)}
            save={(enabled, next, selection) => { saveScheduler(enabled, next, selection); setSchedulerDialog(undefined); }} /></Suspense>}
          <AppDialogStack
            apiKeyAdd={apiKeyAddOpen ? {
              canSubmit: canSubmitApiKey,
              draft: apiKeyDraft,
              error: apiKeyError,
              onChange: updateApiKeyDraft,
              onClose: () => setApiKeyAddOpen(false),
              onSubmit: submitApiKeyDraft
            } : undefined}
            apiKeyCreated={createdApiKey ? {
              apiKeyName: createdApiKey.name?.trim() || t("API key"),
              apiKeyValue: createdApiKey.key,
              onClose: () => setCreatedApiKey(undefined)
            } : undefined}
            apiKeyEdit={apiKeyEditItem ? {
              canSubmit: canSubmitApiKeyEdit,
              draft: apiKeyEditDraft,
              error: apiKeyError,
              onChange: updateApiKeyEditDraft,
              onClose: () => setApiKeyEditIndex(undefined),
              onSubmit: submitApiKeyEditDraft
            } : undefined}
            extensionDelete={extensionDeleteItem ? {
              extension: extensionDeleteItem,
              onClose: () => setExtensionDeleteTarget(undefined),
              onConfirm: confirmExtensionDelete
            } : undefined}
            extensionInstall={extensionInstallTarget ? {
              target: extensionInstallTarget,
              installed: draftConfig.plugins,
              catalog: pluginCatalog,
              checking: checkingPlugins,
              failed: catalogFailed,
              onClose: () => setExtensionInstallTarget(undefined),
              onSubmit: applyExtensionInstall
            } : undefined}
            extensionSettings={extensionConfigItem ? {
              config: draftConfig,
              draft: pluginSettingsDraft,
              error: pluginSettingsError,
              extension: extensionConfigItem,
              onChange: updatePluginSettingsDraft,
              onClose: () => setExtensionConfigTarget(undefined),
              onSubmit: submitPluginSettingsDraft
            } : undefined}
            agentConnect={profileAddOpen ? {
              agentOptions: availableProfileAgentOptions,
              appInfo,
              config: draftConfig,
              error: profileActionError,
              onClose: () => setProfileAddOpen(false),
              onConnectProvider: quickConnectProviderInline,
              onSelectAgent: quickConnectAgent
            } : undefined}
            profileDelete={profileDeleteItem ? {
              onClose: () => setProfileDeleteIndex(undefined),
              onConfirm: confirmProfileDelete,
              profile: profileDeleteItem
            } : undefined}
            profileOpen={profileOpenDialog ? {
              appRunning: profileRuntimeStatus.profiles.some((entry) =>
                entry.profileId === profileOpenDialog.profile.id && entry.surface === "app" && entry.state === "running"
              ),
              busy: profileOpenDialog.busy,
              command: profileOpenDialog.command,
              error: profileOpenDialog.error,
              mode: profileOpenDialog.mode,
              onChooseApp: () => void openProfileApp(profileOpenDialog.profile),
              onClose: () => setProfileOpenDialog(undefined),
              onStopApp: () => void stopProfileApp(profileOpenDialog.profile),
              profile: profileOpenDialog.profile
            } : undefined}
            providerDeepLink={providerDeepLinkRequest && !providerDeepLinkRequest.provider ? {
              busy: providerDeepLinkBusy,
              error: providerDeepLinkError,
              onClose: () => {
                if (!providerDeepLinkBusy) {
                  setProviderDeepLinkRequest(undefined);
                }
              },
              onSubmit: confirmProviderDeepLinkImport,
              presetsLoaded: providerPresetsLoaded,
              request: providerDeepLinkRequest
            } : undefined}
            providerDelete={providerDeleteItem && providerRemoval ? {
              disable: providerRemoval.disable,
              onClose: () => setProviderRemoval(undefined),
              onConfirm: confirmProviderDelete,
              config: draftConfig,
              index: providerRemoval.index
            } : undefined}
            providerConnect={providerAddOpen ? {
              importProvider: providerImportOpen ? providerImportPayload : undefined,
              onClose: () => {
                setProviderAddOpen(false);
                setProviderImportOpen(false);
                setProviderImportPayload(undefined);
              },
              onConnect: quickConnectProvider,
              providerPlugins: draftConfig.providerPlugins ?? [],
              providers: draftConfig.Providers
            } : undefined}
            routingDelete={routingDeleteRule ? {
              onClose: () => setRoutingDeleteIndex(undefined),
              onConfirm: confirmRoutingRuleDelete,
              rule: routingDeleteRule
            } : undefined}
            routingUpsert={routingAddOpen ? {
              canSubmit: canSubmitRoutingRule,
              preview: canSubmitRoutingRule && !dirty && routingRuleDraft.type !== "script" ? {
                profiles: draftConfig.profile.profiles.filter(profile => profile.enabled),
                rule: routingRuleFromDraft(routingRuleDraft, draftConfig.Router.rules,
                  routingEditIndex === undefined ? undefined : draftConfig.Router.rules[routingEditIndex])
              } : undefined,
              draft: routingRuleDraft,
              mode: routingEditIndex === undefined ? "add" : "edit",
              onChange: updateRoutingRuleDraft,
              onClose: () => {
                setRoutingAddOpen(false);
                setRoutingEditIndex(undefined);
              },
              onSubmit: submitRoutingRuleDraft,
              providers: routingViewProps.providers
            } : undefined}
            settings={settingsOpen ? {
              appInfo,
              botAddRequestKey: settingsBotAddRequestKey,
              botConfigs: draftConfig.botConfigs,
              config: draftConfig,
              copy,
              initialPage: settingsInitialPage,
              onPageChange: setSettingsInitialPage,
              languagePreference,
              launchAtLogin: Boolean(draftConfig.launchAtLogin),
              onChangeBotConfigs: changeBotConfigs,
              onChangeLaunchAtLogin: changeLaunchAtLogin,
              onChangeLanguage: changeLanguagePreference,
              onChangeObservability: changeObservabilityConfig,
              onChangeProxy: changeProxyConfig,
              onChangeTrayText: changeTrayText,
              onChangeTrayShowTokenRate: changeTrayShowTokenRate,
              onChangeTrayWidgets: changeTrayWidgets,
              onClose: () => setSettingsOpen(false),
              observability: draftConfig.observability,
              profiles: draftConfig.profile.profiles,
              proxy: draftConfig.proxy,
              systemLanguage,
              providerAccountSnapshots,
              trayText: draftConfig.trayText,
              trayShowTokenRate: Boolean(draftConfig.trayShowTokenRate),
              traySupported,
              trayWidgets: normalizeTrayWidgets(draftConfig.trayWidgets ?? DEFAULT_TRAY_WIDGETS, draftConfig.trayWindowModules, draftConfig.trayComponentVariants),
              updateConfig
            } : undefined}
            update={updateDialogOpen ? {
              actionBusy: updateActionBusy,
              actionError: updateActionError,
              copy,
              onCheck: checkForAppUpdate,
              onClose: () => {
                if (updateActionBusy !== "install") {
                  setUpdateDialogOpen(false);
                  setUpdateActionError("");
                }
              },
              onDownload: downloadAppUpdate,
              onInstall: installAppUpdate,
              status: updateDialogStatus
            } : undefined}
            virtualModelUpsert={virtualModelDialogOpen ? {
              mount: {
                model: toolMount.model,
                selectingMcp: toolMount.tool === customFusionToolName,
                routeId: toolMount.routeId,
                bindings: toolBindings.map(({ source, route }) => ({
                  id: route.id, sourceId: source.id, label: `${source.name} · ${translateText(copy, route.label)}${route.inactive ? " · " + translateText(copy, "Disabled") : ""}`
                })),
                selected: toolMount.selected,
                onSelect: selected => setToolMount(current => ({ ...current, selected })),
                onRemove: virtualModelEditIndex !== undefined && (toolMount.model || !toolBindings.length)
                  ? () => removeVirtualModel(virtualModelEditIndex) : undefined
              },
              canSubmit: canSubmitVirtualModel,
              draft: virtualModelDraft,
              error: virtualModelError || translatedVirtualModelValidationError,
              mcpServers: mergedGlobalMcpServers(draftConfig),
              mode: virtualModelEditIndex === undefined ? "add" : "edit",
              onChange: updateVirtualModelDraft,
              onClose: () => {
                setVirtualModelDialogOpen(false);
                setVirtualModelEditIndex(undefined);
              },
              onSubmit: submitVirtualModelDraft,
              providers: draftConfig.Providers
            } : undefined}
          />
          <CommandPaletteDialog
            activeView={activeView}
            agents={{
              profiles: draftConfig.profile.profiles,
              runtime: profileRuntimeStatus,
              busy: !!profileActionBusy,
              onLaunch: (index, surface) => void runProfileAction(index, surface, "launch"),
              onInspect: (profileIndex) => {
                setActiveView("providers");
                setExternalInspect({ key: Date.now(), target: { kind: "agent", profileIndex } });
              }
            }}
            copy={copy}
            gatewayState={gatewayStatus.state}
            isMac={isMac}
            navigationItems={paletteNavigation}
            onAddApiKey={() => {
              selectNavigationItem("api-keys");
              openAddApiKeyDialog();
            }}
            onAddProfile={() => {
              selectNavigationItem("providers");
              openAddProfileDialog();
            }}
            onAddProvider={() => {
              selectNavigationItem("providers");
              openAddProviderDialog();
            }}
            onAddRoutingRule={() => {
              selectNavigationItem("providers");
              openAddRoutingRuleDialog();
            }}
            onChangeTheme={(theme) => changeThemePreference(theme ?? "system")}
            onClose={() => setCommandSearch(null)}
            onEditProvider={(index) => {
              openInspectProvider(index);
            }}
            onOpenSettings={openSettingsDialog}
            onSelectNavigation={selectNavigationItem}
            onToggleGateway={toggleGatewayService}
            onToggleSidebar={() => setSidebarOpen((current) => !current)}
            initialQuery={commandSearch ?? ""}
            open={commandPaletteOpen}
            providers={providers}
            themePreference={themePreference}
          />
          <FeedbackStack>
            <PersistenceFeedback
              actionError={actionError}
              contained
              disconnected={runtimeDisconnected}
              error={configSaveError}
              onDismissAction={() => setActionError("")}
              onRetry={() => void persistConfig(draftConfig, setActionError)}
              state={configSaveState}
            />
            <AppToastHost contained />
          </FeedbackStack>
        </div>
      </ThemeContext.Provider>
    </AppI18nContext.Provider>
  );
}

function removeProfileBotReference(profile: ProfileConfig): ProfileConfig {
  const { botConfigId: _botConfigId, botGateway: _botGateway, ...rest } = profile;
  return rest;
}

export default App;
