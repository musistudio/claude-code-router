import {
  AddApiKeyDraft, AddProfileDraft, AddProviderDraft, AddRoutingRuleDraft, AgentAnalysisSessionSelection, AgentFilterValue,
  ApiKeyConfig, AppConfig, appCopy, AppI18nContext, AppInfo, AppSaveConfigOptions, AppUpdateStatus,
  AppLanguagePreference, applyProviderProbeResult, BotGatewaySavedConfig, buildExtensionList,
  cloneConfig, createApiKeyDraft, createApiKeyEditDraft,
  createApiKeyList, createEmptyAgentAnalysis,
  copyTextToClipboard, createEmptyRequestLogPage, createEmptyUsageStats, createExtensionInstallDraft, createGeneratedApiKey, createPluginSettingsDraft, createProfileDraft,
  createProfileDraftFromProfile, createProviderDraft, createProviderDraftFromDeepLinkPayload, createProviderDraftFromProvider, createRoutingRuleDraft, createRoutingRuleDraftFromRule,
  createVirtualModelDraft, createVirtualModelDraftFromProfile, DEFAULT_TRAY_WIDGETS, detectSystemLanguage, detectSystemTheme,
  enforceSingleEnabledGlobalProfilePerAgent,
  ExtensionConfigTarget, ExtensionDeleteTarget, ExtensionInstallDraft, ExtensionSource, fallbackAgentAnalysis, fallbackConfig,
  fallbackGatewayStatus, fallbackInfo, fallbackRequestLogPage,
  fallbackUpdateStatus, fallbackUsageStats, formatAppError, GatewayMcpServerConfig, GatewayProviderConfig, GatewayProviderProtocol,
  fusionCustomMcpServerFromDraft, fusionCustomToolConfigFromProfile,
  GatewayProviderProbeResult, gatewayServiceMessage, GatewayStatus, getDefaultOnboardingStep,
  isGatewayProviderEnabled, isMacPlatform, isPlainRecord, isProfileDraftSubmittable, isProviderNameDuplicate, isProviderProbeCandidateReady,
  isRoutingRuleDraftSubmittable,
  isTraySupportedPlatform,
  mergedGlobalMcpServers, mergeModelDisplayNames, mergeModelMetadata, mergeProviderModelLists, modelDescriptionsForModels, modelDisplayNamesForModels, modelMetadataForModels,
  navigation, NavigationId, normalizeApiKeys, normalizeBotGatewaySavedConfigs, normalizeConfig, normalizeLanguagePreference, normalizeObservabilityConfig, normalizeOverviewWidgets, normalizeProxyConfig,
  normalizeProfileItem, normalizeProviderBaseUrl, normalizeRouterFallbackConfig, normalizeThemePreference, normalizeToolHubConfig, normalizeTrayBalanceProgressConfig, normalizeTrayIconPreference,
  normalizeTrayWidgets, normalizeTrayWindowModules, normalizeVirtualModelDraftPatch, OnboardingReadinessOptions, OnboardingStepId, onboardingStepOrder,
  OverviewWidgetConfig, parseProviderAccountDraft, parseProviderExtraJsonDraft, pluginConfigPatchFromSettingsDraft,
  mergeProviderProtocolProbe, providerCredentialsFromDraft, providerDetectionTargets, providerProbeAccountDraftPatch, providerProtocolsReady, providerVerifiedCapabilitiesForSave, savedProviderProtocolProbe, usesModelProtocolDetection,
  persistLanguagePreference, PluginInstallCandidate, PluginMarketplaceEntry, PluginSettingsDraft, presetCapabilitiesFromDraft,
  pickRecommendedProviderModels, probeProviderCandidates, probeProviderDeepLinkPayload, profileAgentLabel, profileAgentOptionsForRuntime, profileDraftWithDetectedAppPath, profileEnvRowsForAgent, ProfileConfig, ProfileOpenSurface, ProfileRuntimeStatus, profileConfigFromDraft, providerAccountApiKeySafetyIssue,
  profileOpenCommandFallback, profileOpenSurfaces, ProviderAccountSnapshot, providerApiKeySafetyIssue, ProviderConnectivityCheckReport, ProviderDeepLinkPayload, ProviderDeepLinkRequest, providerIdentitySafetyIssue, providerProbeCandidates,
  providerAutoFetchKnownModelsForSave, providerBaseUrl, providerCapabilitiesForProtocols, providerCapabilitiesForSave, providerConnectivityApiKeyFromDraft, providerConnectivityProviderPlugins, providerGlobalBaseUrlForProbe, providerManualFieldsForSave, providerProbeCandidatesApiKeySafetyIssue, providerProbeHasSupportedProtocol, providerProbeInputKey, providerProtocolOptions, providerSelectableProtocolsFromProbe,
  readLanguagePreference, replaceGlobalMcpServers, RequestLogListFilter, ResolvedLanguage,
  ResolvedTheme, resolvePluginInstallPlan, resolveProviderDeepLinkCatalogModels, removeLocalAgentProviderPluginsForProvider, RouterRule, routingRuleFromDraft, SettingsPageId,
  setProviderPresets, splitLines, translateAppErrorMessage, translateText, TrayBalanceProgressConfig, TrayWidgetConfig,
  uniqueProviderProtocols, updateApiKeyEditableConfig, UsageStatsFilter, UsageStatsRange, UsageStatsSnapshot, useEffect,
  useMemo, useReducedMotion, useRef, useState, validateVirtualModelDraft, ViewId,
  VirtualModelDraft, virtualModelProfileFromDraft, virtualModelProfilesUseMediaTools
} from "./shared/index";
import type { CloudRequest, CloudResult, CloudUser } from "@ccr/core/contracts/cloud";
import { CloudAvatarButton, CloudSignIn, CloudView } from "./components/cloud";
import { startTransition, useCallback, useLayoutEffect } from "react";
import { useMonitorSnapshot } from "./shared/use-monitor-snapshot";
import { preserveEqualPollingSnapshot, preserveEqualViewSnapshot, startVisiblePolling } from "./shared/polling";
import { configsEqual, createConfigSaveQueue, mergeSavedApiKeys, reconcileSavedConfig } from "./shared/config-persistence";
import { renameProviderReferences } from "./shared/provider-references";
import {
  AppDialogStack, AppToastHost, CommandPaletteDialog, FeedbackStack, MainLayout, OnboardingLayout, PersistenceFeedback, shouldCheckForUpdateOnOpen
} from "./components/index";
import { useDesktopHotkeys } from "./shared/hotkeys";
import { publishAppToast } from "./shared/toast-store";
import { hasAvailableGatewayModels } from "@ccr/core/contracts/app";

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

const providerNamePlaceholder = "__CCR_PROVIDER_NAME__";
const providerNameSlugPlaceholder = "__CCR_PROVIDER_NAME_SLUG__";
const providerInternalNamePlaceholder = "__CCR_PROVIDER_INTERNAL_NAME__";
const localAgentProviderApiKey = "ccr-local-agent-login";
const localCodexDefaultBaseUrl = "https://chatgpt.com/backend-api/codex";
const localCodexProviderId = "codex-api";

function isLocalCodexProviderDraft(draft: AddProviderDraft): boolean {
  return (
    draft.apiKey.trim() === localAgentProviderApiKey &&
    normalizeProviderBaseUrl(draft.baseUrl) === normalizeProviderBaseUrl(localCodexDefaultBaseUrl)
  );
}

function localCodexProviderDraftProbeKey(draft: AddProviderDraft): string {
  return JSON.stringify([
    draft.apiKey.trim(),
    normalizeProviderBaseUrl(draft.baseUrl),
    draft.protocol
  ]);
}

function overviewUsageStatsFilter(range: UsageStatsRange, providerFilter: string, modelFilter: string): UsageStatsFilter {
  return {
    ...(range === "today" ? { includeProxy: true } : {}),
    ...(providerFilter ? { provider: providerFilter } : {}),
    ...(modelFilter ? { model: modelFilter } : {})
  };
}

function materializeProviderPluginTemplates(
  templates: unknown[],
  providerName: string,
  protocol: GatewayProviderConfig["type"],
  providerId: string
): unknown[] {
  if (templates.length === 0) {
    return [];
  }
  // The core gateway matches provider plugins against the provider's runtime
  // identifier (provider.id, or its slug), not the human-readable display name
  // — the internal name here must mirror providerCapabilityInternalName() in
  // gateway/service.ts or the plugin's auth-header override silently never applies.
  const internalName = protocol ? `${providerId}::${protocol}` : providerId;
  const replacements: Record<string, string> = {
    [providerInternalNamePlaceholder]: internalName,
    [providerNamePlaceholder]: providerName,
    [providerNameSlugPlaceholder]: providerNameSlug(providerName)
  };
  return templates.map((template) => replaceProviderPluginPlaceholders(template, replacements));
}

function replaceProviderPluginPlaceholders(value: unknown, replacements: Record<string, string>): unknown {
  if (typeof value === "string") {
    return Object.entries(replacements).reduce((result, [search, replacement]) => result.split(search).join(replacement), value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceProviderPluginPlaceholders(item, replacements));
  }
  if (isPlainRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceProviderPluginPlaceholders(item, replacements)])
    );
  }
  return value;
}

function mergeProviderPlugins(current: unknown[] | undefined, additions: unknown[]): unknown[] | undefined {
  if (additions.length === 0) {
    return current;
  }
  const addedKeys = new Set(additions.map(providerPluginKey).filter((key): key is string => Boolean(key)));
  const retained = (current ?? []).filter((plugin) => {
    const key = providerPluginKey(plugin);
    return !key || !addedKeys.has(key);
  });
  return [...retained, ...additions];
}

function providerPluginKey(value: unknown): string | undefined {
  return isPlainRecord(value) && typeof value.key === "string" && value.key.trim() ? value.key.trim() : undefined;
}

function providerNameSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "provider";
}

async function loadProviderAccountSnapshots(forceRefresh = false): Promise<ProviderAccountSnapshot[]> {
  if (!window.ccr) {
    return [];
  }
  return window.ccr.getProviderAccountSnapshots(undefined, forceRefresh ? { forceRefresh: true } : undefined);
}

function providerRefreshModelsInputKey(
  draft: AddProviderDraft,
  protocols: GatewayProviderProtocol[] | undefined
): string {
  return JSON.stringify([
    providerProbeInputKey(
      providerProbeCandidates(draft).filter(isProviderProbeCandidateReady),
      providerConnectivityApiKeyFromDraft(draft),
      []
    ),
    protocols ?? [],
    draft.protocolDetectionMode,
    draft.providerPlugins
  ]);
}

function extensionActionIndexes(index: number, groupIndexes?: number[]): number[] {
  const indexes = groupIndexes?.length ? groupIndexes : [index];
  return [...new Set(indexes.filter((item) => Number.isInteger(item) && item >= 0))];
}

function canInstallExtensionCandidate(candidate: PluginInstallCandidate): boolean {
  return Boolean(candidate.id.trim() && (candidate.modulePath.trim() || (candidate.apps?.length ?? 0) > 0));
}

// Dialog drafts live in App. Give the page behind a dialog stable handlers
// without closing over the config or selections from an earlier render.
function usePageAction<Args extends unknown[], Result>(action: (...args: Args) => Result) {
  const latest = useRef(action);
  useLayoutEffect(() => { latest.current = action; }, [action]);
  return useCallback((...args: Args) => latest.current(...args), []);
}

function App() {
  const [cloudUser, setCloudUser] = useState<CloudUser>();
  const [cloudOrigin, setCloudOrigin] = useState<string>();
  const cloudReturnView = useRef<ViewId>("overview");
  const [onboardingCloud, setOnboardingCloud] = useState(false);
  const [activeView, setActiveView] = useState<ViewId>("onboarding");
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStepId>(() => getDefaultOnboardingStep(fallbackConfig));
  const [onboardingFinished, setOnboardingFinished] = useState(() => !window.ccr);
  const [onboardingProfileConfirmed, setOnboardingProfileConfirmed] = useState(() => !window.ccr);
  const [appInfo, setAppInfo] = useState<AppInfo>(fallbackInfo);
  const [draftConfig, setDraftConfig] = useState<AppConfig>(fallbackConfig);
  const [configLoaded, setConfigLoaded] = useState(() => !window.ccr);
  const [configLoadError, setConfigLoadError] = useState("");
  const [onboardingStatusLoaded, setOnboardingStatusLoaded] = useState(() => !window.ccr);
  const [providerPresetsLoaded, setProviderPresetsLoaded] = useState(() => !window.ccr);
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus>(fallbackGatewayStatus);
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
  const [runtimeDisconnected, setRuntimeDisconnected] = useState(false);
  const [profileActionError, setProfileActionError] = useState("");
  const [profileAddOpen, setProfileAddOpen] = useState(false);
  const [profileAgentTab, setProfileAgentTab] = useState<ProfileConfig["agent"]>("claude-code");
  const [profileDraft, setProfileDraft] = useState<AddProfileDraft>(() => createProfileDraft());
  const [profileEditDraft, setProfileEditDraft] = useState<AddProfileDraft>(() => createProfileDraft());
  const [profileEditIndex, setProfileEditIndex] = useState<number>();
  const [profileDeleteIndex, setProfileDeleteIndex] = useState<number>();
  const [profileOpenDialog, setProfileOpenDialog] = useState<ProfileOpenDialogState>();
  const [profileActionBusy, setProfileActionBusy] = useState<ProfileActionBusy>();
  const [profileRuntimeStatus, setProfileRuntimeStatus] = useState<ProfileRuntimeStatus>({ profiles: [] });
  const [profileSubmitBusy, setProfileSubmitBusy] = useState<"" | "add" | "edit">("");
  const availableProfileAgentOptions = useMemo(() => profileAgentOptionsForRuntime(appInfo.desktop), [appInfo.desktop]);
  const defaultAvailableProfileAgent = availableProfileAgentOptions[0]?.value ?? "claude-code";
  const isProfileAgentAvailable = useMemo(() => {
    const availableAgents = new Set(availableProfileAgentOptions.map((option) => option.value));
    return (agent: ProfileConfig["agent"]) => availableAgents.has(agent);
  }, [availableProfileAgentOptions]);
  const [apiKeyAddOpen, setApiKeyAddOpen] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState<AddApiKeyDraft>(() => createApiKeyDraft());
  const [apiKeyEditDraft, setApiKeyEditDraft] = useState<AddApiKeyDraft>(() => createApiKeyDraft());
  const [apiKeyEditIndex, setApiKeyEditIndex] = useState<number>();
  const [apiKeyError, setApiKeyError] = useState("");
  const [createdApiKey, setCreatedApiKey] = useState<ApiKeyConfig>();
  const [providerAddOpen, setProviderAddOpen] = useState(false);
  const [providerDeleteIndex, setProviderDeleteIndex] = useState<number>();
  const [providerEditIndex, setProviderEditIndex] = useState<number>();
  const [providerDraft, setProviderDraft] = useState<AddProviderDraft>(() => createProviderDraft(fallbackConfig.Providers));
  const [providerProbe, setProviderProbe] = useState<GatewayProviderProbeResult>();
  const [providerProbeLoading, setProviderProbeLoading] = useState(false);
  const [providerConnectivityProbe, setProviderConnectivityProbe] = useState<GatewayProviderProbeResult>();
  const [providerConnectivityLoading, setProviderConnectivityLoading] = useState(false);
  const [providerImportOpen, setProviderImportOpen] = useState(false);
  const [providerImportPayload, setProviderImportPayload] = useState<ProviderDeepLinkPayload>();
  const [providerDeepLinkRequest, setProviderDeepLinkRequest] = useState<ProviderDeepLinkRequest>();
  const [providerDeepLinkBusy, setProviderDeepLinkBusy] = useState(false);
  const [providerDeepLinkError, setProviderDeepLinkError] = useState("");
  const [providerProbeError, setProviderProbeError] = useState("");
  const [extensionInstallOpen, setExtensionInstallOpen] = useState(false);
  const [extensionInstallDraft, setExtensionInstallDraft] = useState<ExtensionInstallDraft>(() => createExtensionInstallDraft());
  const [extensionInstallError, setExtensionInstallError] = useState("");
  const [extensionConfigTarget, setExtensionConfigTarget] = useState<ExtensionConfigTarget>();
  const [pluginSettingsDraft, setPluginSettingsDraft] = useState<PluginSettingsDraft>(() => createPluginSettingsDraft());
  const [pluginSettingsError, setPluginSettingsError] = useState("");
  const [extensionDeleteTarget, setExtensionDeleteTarget] = useState<ExtensionDeleteTarget>();
  const [virtualModelDialogOpen, setVirtualModelDialogOpen] = useState(false);
  const [virtualModelDraft, setVirtualModelDraft] = useState<VirtualModelDraft>(() => createVirtualModelDraft(fallbackConfig));
  const [virtualModelEditIndex, setVirtualModelEditIndex] = useState<number>();
  const [virtualModelError, setVirtualModelError] = useState("");
  const [pluginMarketplace, setPluginMarketplace] = useState<PluginMarketplaceEntry[]>([]);
  const [routingAddOpen, setRoutingAddOpen] = useState(false);
  const [routingDeleteIndex, setRoutingDeleteIndex] = useState<number>();
  const [routingEditIndex, setRoutingEditIndex] = useState<number>();
  const [routingRuleDraft, setRoutingRuleDraft] = useState<AddRoutingRuleDraft>(() => createRoutingRuleDraft());
  const [savedConfig, setSavedConfig] = useState<AppConfig>(fallbackConfig);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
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
  const [focusedRequestLogId, setFocusedRequestLogId] = useState<number>();
  const [agentAnalysisAgent, setAgentAnalysisAgent] = useState<AgentFilterValue>("all");
  const [agentAnalysisRange, setAgentAnalysisRange] = useState<UsageStatsRange>("7d");
  const [agentAnalysisSession, setAgentAnalysisSession] = useState<AgentAnalysisSessionSelection>();
  const [usageModelFilter, setUsageModelFilter] = useState("");
  const [usageProviderFilter, setUsageProviderFilter] = useState("");
  const [usageRange, setUsageRange] = useState<UsageStatsRange>("7d");
  const [usageStats, setUsageStats] = useState<UsageStatsSnapshot>(fallbackUsageStats);
  const [providerAccountSnapshots, setProviderAccountSnapshots] = useState<ProviderAccountSnapshot[]>([]);
  const [providerAccountRefreshing, setProviderAccountRefreshing] = useState(false);
  const updateActionBusyRef = useRef(false);
  const usageStatsRequestId = useRef(0);
  const resolvedLanguage = languagePreference === "system" ? systemLanguage : languagePreference;
  const copy = appCopy[resolvedLanguage];
  const t = useMemo(() => (value: string) => translateText(copy, value), [copy]);
  const formatError = useMemo(() => (error: unknown) => formatAppError(copy, error), [copy]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 720px)");
    const updateCompactLayout = () => setCompactLayout(mediaQuery.matches);
    updateCompactLayout();
    mediaQuery.addEventListener("change", updateCompactLayout);
    return () => mediaQuery.removeEventListener("change", updateCompactLayout);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const theme = themePreference;
    if (theme === "system") {
      root.removeAttribute("data-theme");
      return;
    }

    root.dataset.theme = theme;
  }, [themePreference]);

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
    if (!window.ccr) {
      return;
    }

    void window.ccr.getAppInfo().then(setAppInfo);
    void window.ccr.getProviderPresets()
      .then(setProviderPresets)
      .catch(() => setProviderPresets([]))
      .finally(() => setProviderPresetsLoaded(true));
    void window.ccr.getConfig()
      .then((config) => {
        syncConfigState(config);
        setConfigLoaded(true);
      })
      .catch((error) => setConfigLoadError(formatError(error)));
    void window.ccr.getOnboardingFinished()
      .then((finished) => {
        setOnboardingFinished(finished);
        setOnboardingProfileConfirmed(finished);
        setActiveView(finished ? "overview" : "onboarding");
      })
      .catch(() => setActiveView("onboarding"))
      .finally(() => setOnboardingStatusLoaded(true));
    const unsubscribeOpenSettings = window.ccr.onOpenSettingsRequest(openSettingsDialog);
    const unsubscribeOpenUpdate = window.ccr.onOpenUpdateRequest(openUpdateDialog);
    const poll = startVisiblePolling(async () => {
      try {
        const next = await window.ccr!.getGatewayStatus();
        setGatewayStatus((current) => preserveEqualPollingSnapshot(current, next));
        setRuntimeDisconnected(false);
      } catch {
        setRuntimeDisconnected(true);
      }
    }, 2000);
    return () => {
      poll.stop();
      unsubscribeOpenSettings();
      unsubscribeOpenUpdate();
    };
  }, []);

  useEffect(() => {
    if (activeView !== "extensions" || !window.ccr) return;
    let cancelled = false;
    void window.ccr.getPluginMarketplace().then((entries) => {
      if (!cancelled) setPluginMarketplace(entries);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [activeView]);

  const needsProfileStatus = activeView === "profile" || Boolean(profileOpenDialog);
  useEffect(() => {
    if (!needsProfileStatus || !window.ccr) return;
    return startVisiblePolling(refreshProfileRuntimeStatus, 2000).stop;
  }, [needsProfileStatus]);

  useEffect(() => {
    setProfileDraft((current) => profileDraftWithDetectedAppPath(current, appInfo));
    setProfileEditDraft((current) => profileDraftWithDetectedAppPath(current, appInfo));
  }, [appInfo]);

  useEffect(() => {
    if (!isProfileAgentAvailable(profileAgentTab)) {
      setProfileAgentTab(defaultAvailableProfileAgent);
    }
    setProfileDraft((current) => isProfileAgentAvailable(current.agent)
      ? current
      : createProfileDraft(defaultAvailableProfileAgent));
    setProfileEditDraft((current) => isProfileAgentAvailable(current.agent)
      ? current
      : createProfileDraft(defaultAvailableProfileAgent));
  }, [defaultAvailableProfileAgent, isProfileAgentAvailable, profileAgentTab]);

  useEffect(() => {
    if (!window.ccr) {
      return;
    }

    let disposed = false;
    void window.ccr.getUpdateStatus()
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

    const unsubscribe = window.ccr.onUpdateStatusChanged((status) => {
      if (!disposed) {
        setUpdateDialogStatus(status);
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [appInfo.version]);

  useEffect(() => {
    if (!window.ccr) {
      return;
    }

    const showProviderDeepLink = (request: ProviderDeepLinkRequest) => {
      providerProbeRequestId.current += 1;
      providerConnectivityRequestId.current += 1;
      setProviderAddOpen(false);
      setProviderImportOpen(false);
      setProviderImportPayload(undefined);
      setProviderEditIndex(undefined);
      setProviderProbe(undefined);
      setProviderConnectivityProbe(undefined);
      setProviderProbeError("");
      setProviderProbeLoading(false);
      setProviderConnectivityLoading(false);
      setProviderDeepLinkRequest(request);
      setProviderDeepLinkError("");
      setProviderDeepLinkBusy(false);
      setActiveView("providers");
    };

    const unsubscribe = window.ccr.onProviderDeepLink(showProviderDeepLink);
    void window.ccr.getPendingProviderDeepLinks()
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
  useEffect(() => {
    if (!overviewVisible) return;
    const ccr = window.ccr;
    if (!ccr) {
      setUsageStats(createEmptyUsageStats(usageRange));
      return;
    }

    const filter = overviewUsageStatsFilter(usageRange, usageProviderFilter, usageModelFilter);
    const poll = startVisiblePolling(async () => {
      const requestId = ++usageStatsRequestId.current;
      const snapshot = await ccr.getUsageStats(usageRange, filter);
      if (requestId === usageStatsRequestId.current) {
        startTransition(() => setUsageStats((current) => preserveEqualViewSnapshot(current, snapshot)));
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
    if (!window.ccr || !savedConfig.Providers.some((provider) => isGatewayProviderEnabled(provider) &&
      (provider.account?.enabled || provider.credentials?.some((credential) => credential.account?.enabled)))) {
      setProviderAccountSnapshots((current) => current.length ? [] : current);
      return;
    }
    const poll = startVisiblePolling(async () => {
      const requestId = ++accountRequestId.current;
      const snapshots = await loadProviderAccountSnapshots().catch(() => []);
      if (requestId === accountRequestId.current) {
        startTransition(() => setProviderAccountSnapshots((current) => preserveEqualPollingSnapshot(current, snapshots)));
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

  const requestLogsEnabled = Boolean(draftConfig.observability.requestLogs);
  const agentAnalysisEnabled = Boolean(draftConfig.observability.agentAnalysis);
  const loadAnalysis = useCallback(async () => window.ccr
    ? window.ccr.getAgentAnalysis({
        agent: agentAnalysisAgent,
        range: agentAnalysisRange,
        sessionAgent: agentAnalysisSession?.agent,
        sessionId: agentAnalysisSession?.id
      })
    : createEmptyAgentAnalysis(agentAnalysisRange), [agentAnalysisAgent, agentAnalysisRange, agentAnalysisSession]);
  const loadLogs = useCallback(async () => window.ccr
    ? window.ccr.getRequestLogs(requestLogFilter)
    : createEmptyRequestLogPage(requestLogFilter), [requestLogFilter]);
  const analysis = useMonitorSnapshot(
    activeView === "observability" && agentAnalysisEnabled && !settingsOpen,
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
  const showingCloud = activeView === "cloud" || (activeView === "onboarding" && onboardingCloud);
  const showingSignIn = showingCloud && !cloudUser;
  useEffect(() => {
    const invoke = window.ccr?.cloud;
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
          setCloudOrigin(result.dashboard?.origin);
        } else if (result.error === "expired") setCloudUser(undefined);
      } catch { /* Offline startup must not block local setup. */ }
      finally { loading = false; }
    }
    void refreshIdentity();
    window.addEventListener("focus", refreshIdentity);
    return () => { current = false; window.removeEventListener("focus", refreshIdentity); };
  }, [showingCloud, showingSignIn]);
  const autoSaveRequestId = useRef(0);
  const autoSaveTimer = useRef<number>();
  const explicitSaveKey = useRef<string>();
  const explicitConfigSaves = useRef(0);
  const configSaveQueue = useRef(createConfigSaveQueue());
  const apiKeySaveBusy = useRef(false);
  const currentDraft = useRef(draftConfig);
  const currentSaved = useRef(savedConfig);
  currentDraft.current = draftConfig;
  currentSaved.current = savedConfig;
  const themePreferenceRequestId = useRef(0);
  const onboardingProfileDraftSource = useRef("");
  const providerProbeRequestId = useRef(0);
  const providerConnectivityRequestId = useRef(0);

  const shouldReduceMotion = useReducedMotion();
  const isMac = isMacPlatform(appInfo.platform);
  const traySupported = isTraySupportedPlatform(appInfo.platform);
  const needsTrafficLightSafeArea = isMac && !sidebarOpen;
  const providerDialogModels = useMemo(
    () => mergeProviderModelLists(providerDraft.selectedModels, splitLines(providerDraft.modelsText)),
    [providerDraft.selectedModels, providerDraft.modelsText]
  );
  const canSubmitProvider = useMemo(() =>
    Boolean(providerDraft.name.trim() && providerDraft.baseUrl.trim()) &&
    providerDialogModels.length > 0 &&
    providerProtocolsReady(providerDraft, providerDialogModels, providerConnectivityProbe,
      providerEditIndex === undefined ? undefined : draftConfig.Providers[providerEditIndex]),
    [providerDraft, providerDialogModels, providerConnectivityProbe, providerEditIndex, draftConfig.Providers]
  );
  const profileRouteTargetReady = useMemo(() => hasAvailableGatewayModels(draftConfig), [draftConfig]);
  const canSubmitProfile = profileRouteTargetReady && isProfileDraftSubmittable(profileDraft) && isProfileBotSelectionValid(profileDraft, draftConfig.botConfigs);
  const canSubmitProfileEdit = profileRouteTargetReady && profileEditIndex !== undefined && isProfileDraftSubmittable(profileEditDraft) && isProfileBotSelectionValid(profileEditDraft, draftConfig.botConfigs);
  const canSubmitApiKey = Boolean(apiKeyDraft.name.trim()) && (apiKeyDraft.expirationPreset !== "custom" || Boolean(apiKeyDraft.expiresAt.trim()));
  const canSubmitApiKeyEdit = apiKeyEditDraft.expirationPreset !== "custom" || Boolean(apiKeyEditDraft.expiresAt.trim());
  const canSubmitRoutingRule = isRoutingRuleDraftSubmittable(routingRuleDraft);
  const virtualModelValidationError = useMemo(() => validateVirtualModelDraft(virtualModelDraft), [virtualModelDraft]);
  const translatedVirtualModelValidationError = useMemo(
    () => virtualModelValidationError ? translateAppErrorMessage(copy, virtualModelValidationError) : "",
    [copy, virtualModelValidationError]
  );
  const canSubmitVirtualModel = !virtualModelValidationError;
  const canInstallExtension = canInstallExtensionCandidate({
    apps: extensionInstallDraft.apps,
    dependencies: extensionInstallDraft.dependencies,
    id: extensionInstallDraft.key,
    modulePath: extensionInstallDraft.modulePath,
    name: extensionInstallDraft.selectedName,
    permissions: extensionInstallDraft.permissions,
    surfaces: extensionInstallDraft.surfaces
  });
  const onboardingReadiness = useMemo<OnboardingReadinessOptions>(() => ({
    profileConfirmed: onboardingProfileConfirmed,
    requireProfileConfirmation: activeView === "onboarding" && !onboardingFinished
  }), [activeView, onboardingFinished, onboardingProfileConfirmed]);
  const deferProfileApplyOnSave = activeView === "onboarding" && !onboardingFinished && !onboardingProfileConfirmed;

  useEffect(() => {
    if (activeView !== "onboarding" || !configLoaded || !onboardingStatusLoaded || !providerPresetsLoaded) {
      return;
    }
    const defaultStep = getDefaultOnboardingStep(draftConfig, onboardingReadiness);
    const defaultIndex = onboardingStepOrder.indexOf(defaultStep);
    setOnboardingStep((current) => {
      const currentIndex = onboardingStepOrder.indexOf(current);
      return defaultIndex > currentIndex ? defaultStep : current;
    });
  }, [activeView, configLoaded, onboardingStatusLoaded, providerPresetsLoaded, draftConfig, onboardingReadiness]);

  useEffect(() => {
    if (activeView !== "onboarding" || onboardingStep !== "profile" || onboardingProfileConfirmed || !configLoaded) {
      return;
    }

    const sameAgentIndex = draftConfig.profile.profiles.findIndex((profile) => profile.enabled && profile.agent === profileDraft.agent);
    const fallbackIndex = onboardingProfileDraftSource.current
      ? -1
      : draftConfig.profile.profiles.findIndex((profile) => profile.enabled);
    const profileIndex = sameAgentIndex >= 0 ? sameAgentIndex : fallbackIndex;
    const profile = profileIndex >= 0 ? draftConfig.profile.profiles[profileIndex] : undefined;
    if (!profile) {
      return;
    }

    const source = `${profile.agent}:${profile.id || profile.name || profileIndex}`;
    if (onboardingProfileDraftSource.current === source) {
      return;
    }

    onboardingProfileDraftSource.current = source;
    setProfileAgentTab(profile.agent);
    setProfileDraft(profileDraftWithDetectedAppPath(
      createProfileDraftFromProfile(profile, draftConfig.botConfigs),
      appInfo
    ));
    setProfileActionError("");
  }, [activeView, onboardingStep, onboardingProfileConfirmed, configLoaded, draftConfig.profile.profiles, draftConfig.botConfigs, profileDraft.agent, appInfo]);

  useEffect(() => {
    if (activeView !== "onboarding" || !configLoaded || !onboardingStatusLoaded || !providerPresetsLoaded || providerAddOpen) {
      return;
    }

    const providerIndex = draftConfig.Providers.findIndex((provider) => provider.name === draftConfig.preferredProvider);
    const resolvedIndex = providerIndex >= 0 ? providerIndex : draftConfig.Providers.length > 0 ? 0 : -1;
    const provider = resolvedIndex >= 0 ? draftConfig.Providers[resolvedIndex] : undefined;
    if (!provider) {
      setProviderEditIndex(undefined);
      return;
    }

    setProviderEditIndex(resolvedIndex);
    providerProbeRequestId.current += 1;
    providerConnectivityRequestId.current += 1;
    const draft = createProviderDraftFromProvider(provider);
    setProviderDraft(draft);
    setProviderProbe(undefined);
    setProviderConnectivityProbe(savedProviderProtocolProbe(draft));
    setProviderProbeError("");
    setProviderProbeLoading(false);
    setProviderConnectivityLoading(false);
  }, [activeView, configLoaded, onboardingStatusLoaded, providerPresetsLoaded, draftConfig.Providers, draftConfig.preferredProvider, providerAddOpen]);

  useEffect(() => {
    if (!window.ccr || !configLoaded || !dirty || explicitConfigSaves.current > 0) {
      return;
    }

    const configToSave = normalizeConfig({
      ...draftConfig,
      theme: themePreference
    });
    if (explicitSaveKey.current && explicitSaveKey.current === JSON.stringify(configToSave)) {
      return;
    }
    const requestId = ++autoSaveRequestId.current;
    setConfigSaveState("saving");
    setConfigSaveError("");
    const options = deferProfileApplyOnSave ? { applyProfile: false } : undefined;
    const timer = window.setTimeout(() => {
      autoSaveTimer.current = undefined;
      void enqueueConfigSave(configToSave, options)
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
  }, [configLoaded, dirty, draftConfig, deferProfileApplyOnSave, themePreference, autoSaveResumeRevision]);

  function syncConfigState(config: AppConfig) {
    const normalized = normalizeConfig(config);
    setConfigSnapshots(normalized, normalized);
    setThemePreference(normalized.theme || "system");
  }

  function setConfigSnapshots(saved: AppConfig, draft: AppConfig) {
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
    if (!window.ccr?.resetOverviewStatistics) {
      throw new Error(t("Overview statistics reset is unavailable."));
    }

    usageStatsRequestId.current += 1;
    await window.ccr.resetOverviewStatistics();
    const requestId = ++usageStatsRequestId.current;
    const snapshot = await window.ccr.getUsageStats(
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

  function openSidebarUpdateDialog() {
    setUpdateDialogOpen(true);
    setUpdateActionError("");
    if (shouldCheckForUpdateOnOpen(updateDialogStatus)) {
      void checkForAppUpdate();
    }
  }

  async function checkForAppUpdate() {
    if (updateActionBusyRef.current) {
      return;
    }
    if (!window.ccr?.updateCheck) {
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
      setUpdateDialogStatus(await window.ccr.updateCheck());
    } catch (error) {
      setUpdateActionError(formatError(error));
    } finally {
      updateActionBusyRef.current = false;
      setUpdateActionBusy("");
    }
  }

  async function downloadAppUpdate() {
    if (updateActionBusyRef.current || !window.ccr?.updateDownload) {
      return;
    }

    updateActionBusyRef.current = true;
    setUpdateActionBusy("download");
    setUpdateActionError("");
    try {
      setUpdateDialogStatus(await window.ccr.updateDownload());
    } catch (error) {
      setUpdateActionError(formatError(error));
    } finally {
      updateActionBusyRef.current = false;
      setUpdateActionBusy("");
    }
  }

  async function installAppUpdate() {
    if (updateActionBusyRef.current || !window.ccr?.updateInstall) {
      return;
    }

    updateActionBusyRef.current = true;
    setUpdateActionBusy("install");
    setUpdateActionError("");
    try {
      await window.ccr.updateInstall();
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
    if (!window.ccr) {
      syncConfigState(configWithTheme);
      return true;
    }

    const key = JSON.stringify(configWithTheme);
    explicitSaveKey.current = key;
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
      const saveOptions = options ?? (deferProfileApplyOnSave ? { applyProfile: false } : undefined);
      await enqueueConfigSave(configWithTheme, saveOptions);
      committed = true;
      if (showSaveFeedback && (autoSaveRequestId.current === requestId || JSON.stringify(currentDraft.current) === key)) {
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
      if (explicitSaveKey.current === key) explicitSaveKey.current = undefined;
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
      () => window.ccr!.saveConfig(config, options),
      (saved) => {
        const normalized = normalizeConfig(saved);
        const draft = normalizeConfig(reconcileSavedConfig(baseDraft, currentDraft.current, normalized));
        setConfigSnapshots(normalized, draft);
      }
    );
  }

  async function requestCloud(request: CloudRequest): Promise<CloudResult> {
    const bridge = window.ccr;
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
      const draft = normalizeConfig(reconcileSavedConfig(base, currentDraft.current, normalized));
      setConfigSnapshots(normalized, draft);
    }).then(({ result }) => result);
  }

  async function persistApiKeys(apiKeys: ApiKeyConfig[], setError: (message: string) => void): Promise<boolean> {
    if (!window.ccr) {
      setError(t("API key persistence is only available in the Electron app."));
      return false;
    }

    if (apiKeySaveBusy.current) return false;
    apiKeySaveBusy.current = true;
    try {
      if (!window.ccr.saveApiKeys) {
        throw new Error("This app build does not expose API key persistence. Rebuild and restart the Electron app.");
      }
      await configSaveQueue.current.run(
        () => window.ccr!.saveApiKeys(apiKeys),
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

  function openAddProviderDialog() {
    if (!providerPresetsLoaded) {
      return;
    }
    providerProbeRequestId.current += 1;
    providerConnectivityRequestId.current += 1;
    setProviderEditIndex(undefined);
    setProviderImportOpen(false);
    setProviderImportPayload(undefined);
    setProviderDraft(createProviderDraft(draftConfig.Providers));
    setProviderProbe(undefined);
    setProviderConnectivityProbe(undefined);
    setProviderProbeError("");
    setProviderProbeLoading(false);
    setProviderConnectivityLoading(false);
    setProviderAddOpen(true);
  }

  function openEditProviderDialog(index: number) {
    if (!providerPresetsLoaded) {
      return;
    }
    const provider = draftConfig.Providers[index];
    if (!provider) {
      return;
    }
    providerProbeRequestId.current += 1;
    providerConnectivityRequestId.current += 1;
    setProviderEditIndex(index);
    setProviderImportOpen(false);
    setProviderImportPayload(undefined);
    const draft = createProviderDraftFromProvider(provider);
    setProviderDraft(draft);
    setProviderProbe(undefined);
    setProviderConnectivityProbe(savedProviderProtocolProbe(draft));
    setProviderProbeError("");
    setProviderProbeLoading(false);
    setProviderConnectivityLoading(false);
    setProviderAddOpen(true);
  }

  async function openImportProviderDialog(payload: ProviderDeepLinkPayload) {
    if (!providerPresetsLoaded) {
      return;
    }
    const requestId = providerProbeRequestId.current + 1;
    providerProbeRequestId.current = requestId;
    providerConnectivityRequestId.current += 1;
    setProviderDeepLinkBusy(true);
    let nextPayload = payload;
    let catalogModelDisplayNames: Record<string, string> | undefined;
    let catalogModelMetadata: ProviderDeepLinkPayload["modelMetadata"] | undefined;
    let probe: GatewayProviderProbeResult | undefined;
    if (nextPayload.models.length === 0) {
      const catalogModels = await resolveProviderDeepLinkCatalogModels(nextPayload);
      if (providerProbeRequestId.current !== requestId) {
        setProviderDeepLinkBusy(false);
        return;
      }
      catalogModelDisplayNames = catalogModels.modelDisplayNames;
      catalogModelMetadata = catalogModels.modelMetadata;
      if (catalogModels.models.length > 0) {
        nextPayload = {
          ...nextPayload,
          models: pickRecommendedProviderModels(catalogModels.models, payload.protocol)
        };
      }
    }
    probe = await probeProviderDeepLinkPayload(nextPayload);
    if (providerProbeRequestId.current !== requestId) {
      setProviderDeepLinkBusy(false);
      return;
    }
    // A catalog can contain hundreds of models. Never preselect them all for paid probes.
    if (!payload.models.length && probe?.models.length) {
      nextPayload = {
        ...nextPayload,
        models: pickRecommendedProviderModels(probe.models, payload.protocol)
      };
    }

    const initialDraftFromPayload = createProviderDraftFromDeepLinkPayload(nextPayload, draftConfig.Providers);
    const initialDraft = {
      ...initialDraftFromPayload,
      catalogModelMetadata: mergeModelMetadata(initialDraftFromPayload.catalogModelMetadata, catalogModelMetadata),
      modelDisplayNames: mergeModelDisplayNames(initialDraftFromPayload.modelDisplayNames, catalogModelDisplayNames),
      modelMetadata: initialDraftFromPayload.modelMetadata
    };
    setProviderEditIndex(undefined);
    setProviderImportOpen(true);
    setProviderImportPayload(nextPayload);
    setProviderDraft(probe ? applyProviderProbeResult(initialDraft, probe) : initialDraft);
    setProviderProbe(probe);
    setProviderConnectivityProbe(undefined);
    setProviderProbeError("");
    setProviderProbeLoading(false);
    setProviderConnectivityLoading(false);
    setProviderDeepLinkRequest(undefined);
    setProviderDeepLinkError("");
    setProviderDeepLinkBusy(false);
    setProviderAddOpen(true);
  }

  function updateProviderDraft(patch: Partial<AddProviderDraft>, resetProbe = false) {
    const shouldResetProtocolProbe = resetProbe && (
      patch.baseUrl !== undefined ||
      patch.presetId !== undefined ||
      patch.protocol !== undefined ||
      patch.protocolDetectionMode !== undefined
    );
    const shouldResetConnectivityProbe = resetProbe ||
      patch.apiKey !== undefined ||
      patch.credentialMode !== undefined ||
      patch.credentials !== undefined ||
      patch.extraBodyText !== undefined ||
      patch.extraHeadersText !== undefined ||
      patch.providerPlugins !== undefined ||
      patch.baseUrl !== undefined ||
      patch.modelsText !== undefined ||
      patch.presetId !== undefined ||
      patch.protocol !== undefined ||
      patch.protocolDetectionMode !== undefined ||
      patch.selectedModels !== undefined ||
      patch.selectedProtocols !== undefined;

    setProviderDraft((current) => {
      const next = { ...current, ...patch };
      if (!shouldResetProtocolProbe) {
        return next;
      }
      if (patch.selectedModels !== undefined) {
        return next;
      }

      return {
        ...next,
        catalogModelMetadata: patch.catalogModelMetadata,
        modelDescriptions: patch.modelDescriptions ?? current.modelDescriptions,
        modelDisplayNames: patch.modelDisplayNames,
        modelMetadata: "modelMetadata" in patch ? patch.modelMetadata : current.modelMetadata,
        modelsText: mergeProviderModelLists(current.selectedModels, splitLines(next.modelsText)).join("\n"),
        selectedModels: [],
        selectedProtocols: patch.selectedProtocols ?? current.selectedProtocols
      };
    });
    setProviderProbeError("");
    // Selection changes do not invalidate any model's result or in-flight request.
    // The form and save path restrict the cache to the current selection.
    const selectionOnly = !resetProbe && usesModelProtocolDetection(providerDraft) &&
      Object.keys(patch).every(key => key === "modelsText" || key === "selectedModels");
    if (shouldResetConnectivityProbe && !selectionOnly) {
      providerConnectivityRequestId.current += 1;
      setProviderConnectivityProbe(undefined);
      setProviderConnectivityLoading(false);
    }
    if (shouldResetProtocolProbe) {
      providerProbeRequestId.current += 1;
      setProviderProbe(undefined);
      setProviderProbeLoading(false);
    }
  }

  useEffect(() => {
    const providerFormVisible = providerAddOpen || (activeView === "onboarding" && onboardingStep === "provider");
    if (!window.ccr || !providerFormVisible) {
      return;
    }
    if (providerDraft.protocolDetectionMode === "manual") {
      providerProbeRequestId.current += 1;
      setProviderProbeError("");
      setProviderProbeLoading(false);
      return;
    }
    if (isLocalCodexProviderDraft(providerDraft)) {
      providerProbeRequestId.current += 1;
      const requestId = providerProbeRequestId.current;
      const inputKey = localCodexProviderDraftProbeKey(providerDraft);

      setProviderProbeError("");
      if (!window.ccr.probeLocalAgentProvider) {
        setProviderProbe(undefined);
        setProviderProbeLoading(false);
        return undefined;
      }
      setProviderProbeLoading(true);

      const timer = window.setTimeout(() => {
        void window.ccr?.probeLocalAgentProvider?.({ id: localCodexProviderId })
          .then((result) => {
            if (providerProbeRequestId.current !== requestId) {
              return;
            }
            setProviderProbe(result.probe);
            setProviderDraft((current) => {
              if (!isLocalCodexProviderDraft(current) || localCodexProviderDraftProbeKey(current) !== inputKey) {
                return current;
              }
              return applyProviderProbeResult(current, result.probe);
            });
          })
          .catch((error) => {
            if (providerProbeRequestId.current === requestId) {
              setProviderProbe(undefined);
              setProviderProbeError(formatError(error));
            }
          })
          .finally(() => {
            if (providerProbeRequestId.current === requestId) {
              setProviderProbeLoading(false);
            }
          });
      }, 350);

      return () => {
        window.clearTimeout(timer);
        if (providerProbeRequestId.current === requestId) {
          providerProbeRequestId.current += 1;
          setProviderProbeLoading(false);
        }
      };
    }
    if (providerDraft.providerPlugins.length > 0) {
      providerProbeRequestId.current += 1;
      setProviderProbe(undefined);
      setProviderProbeError("");
      setProviderProbeLoading(false);
      return;
    }

    providerProbeRequestId.current += 1;
    const requestId = providerProbeRequestId.current;
    const candidates = providerProbeCandidates(providerDraft).filter(isProviderProbeCandidateReady);
    const probeApiKey = providerConnectivityApiKeyFromDraft(providerDraft);
    const inputKey = providerProbeInputKey(candidates, probeApiKey, []);

    setProviderProbeError("");
    if (candidates.length === 0 || !probeApiKey) {
      setProviderProbe(undefined);
      setProviderProbeLoading(false);
      return undefined;
    }
    setProviderProbeLoading(true);

    const timer = window.setTimeout(() => {
      void probeProviderCandidates(candidates, probeApiKey, [], { mode: "models" })
        .then((result) => {
          if (providerProbeRequestId.current !== requestId) {
            return;
          }
          if (!result) {
            setProviderProbe(undefined);
            setProviderProbeError(t("Request failed."));
            return;
          }

          setProviderProbe(result.probe);
          setProviderDraft((current) => {
            const currentCandidates = providerProbeCandidates(current).filter(isProviderProbeCandidateReady);
            const currentProbeApiKey = providerConnectivityApiKeyFromDraft(current);
            const currentKey = providerProbeInputKey(currentCandidates, currentProbeApiKey, []);
            if (currentKey !== inputKey) {
              return current;
            }
            return applyProviderProbeResult(current, result.probe);
          });
        })
        .catch((error) => {
          if (providerProbeRequestId.current === requestId) {
            setProviderProbe(undefined);
            setProviderProbeError(formatError(error));
          }
        })
        .finally(() => {
          if (providerProbeRequestId.current === requestId) {
            setProviderProbeLoading(false);
          }
        });
    }, 350);

    return () => {
      window.clearTimeout(timer);
      if (providerProbeRequestId.current === requestId) {
        providerProbeRequestId.current += 1;
        setProviderProbeLoading(false);
      }
    };
  }, [activeView, onboardingStep, providerAddOpen, providerDraft.apiKey, providerDraft.baseUrl, providerDraft.credentialMode, providerDraft.credentials, providerDraft.presetId, providerDraft.protocolDetectionMode, providerDraft.providerPlugins]);

  async function refreshProviderModels(): Promise<void> {
    if (providerProbeLoading) {
      return;
    }
    if (!window.ccr) {
      setProviderProbeError(t("Request failed."));
      return;
    }

    providerProbeRequestId.current += 1;
    const requestId = providerProbeRequestId.current;
    const existingProvider = providerEditIndex === undefined ? undefined : draftConfig.Providers[providerEditIndex];
    const refreshProtocols = providerDraft.protocolDetectionMode === "manual"
      ? uniqueProviderProtocols(providerDraft.selectedProtocols.length > 0 ? providerDraft.selectedProtocols : [providerDraft.protocol])
      : undefined;
    const refreshInputKey = providerRefreshModelsInputKey(providerDraft, refreshProtocols);

    setProviderProbeError("");
    setProviderProbeLoading(true);

    try {
      if (isLocalCodexProviderDraft(providerDraft)) {
        if (!window.ccr.probeLocalAgentProvider) {
          setProviderProbe(undefined);
          return;
        }
        const result = await window.ccr.probeLocalAgentProvider({ forceRefresh: true, id: localCodexProviderId });
        if (providerProbeRequestId.current !== requestId) {
          return;
        }
        setProviderProbe(result.probe);
        setProviderDraft((current) => {
          const currentProtocols = current.protocolDetectionMode === "manual"
            ? uniqueProviderProtocols(current.selectedProtocols.length > 0 ? current.selectedProtocols : [current.protocol])
            : undefined;
          if (!isLocalCodexProviderDraft(current) || providerRefreshModelsInputKey(current, currentProtocols) !== refreshInputKey) {
            return current;
          }
          return applyProviderProbeResult(current, result.probe);
        });
        return;
      }

      const candidates = providerProbeCandidates(providerDraft).filter(isProviderProbeCandidateReady);
      if (candidates.length === 0) {
        setProviderProbe(undefined);
        setProviderProbeError(t("No endpoint candidates available."));
        return;
      }

      const apiKey = providerConnectivityApiKeyFromDraft(providerDraft);
      const providerPlugins = providerConnectivityProviderPlugins(providerDraft, draftConfig.providerPlugins, existingProvider);
      const result = await probeProviderCandidates(candidates, apiKey, [], {
        forceRefresh: true,
        mode: "models",
        providerPlugins,
        protocols: refreshProtocols
      });
      if (providerProbeRequestId.current !== requestId) {
        return;
      }
      if (!result) {
        setProviderProbe(undefined);
        setProviderProbeError(t("Request failed."));
        return;
      }

      setProviderProbe(result.probe);
      setProviderDraft((current) => {
        const currentProtocols = current.protocolDetectionMode === "manual"
          ? uniqueProviderProtocols(current.selectedProtocols.length > 0 ? current.selectedProtocols : [current.protocol])
          : undefined;
        if (providerRefreshModelsInputKey(current, currentProtocols) !== refreshInputKey) {
          return current;
        }
        return applyProviderProbeResult(current, result.probe);
      });

      if (result.probe.models.length === 0 && !providerProbeHasSupportedProtocol(result.probe)) {
        const message = result.probe.protocols.find((item) => item.message)?.message || "Request failed.";
        setProviderProbeError(translateAppErrorMessage(copy, message));
      }
    } catch (error) {
      if (providerProbeRequestId.current === requestId) {
        setProviderProbe(undefined);
        setProviderProbeError(formatError(error));
      }
    } finally {
      if (providerProbeRequestId.current === requestId) {
        setProviderProbeLoading(false);
      }
    }
  }

  async function checkProviderDraft(modelsToCheck?: string[], recheckAll = false): Promise<ProviderConnectivityCheckReport> {
    const emptyReport: ProviderConnectivityCheckReport = { failed: [], passed: [], results: [] };
    const automatic = usesModelProtocolDetection(providerDraft);
    const selected = mergeProviderModelLists(modelsToCheck ?? providerDialogModels);
    const models = automatic && !recheckAll ? providerDetectionTargets(selected, providerConnectivityProbe).targets : selected;
    if (selected.length && !models.length) return emptyReport;
    const requestId = ++providerConnectivityRequestId.current;
    const apiKey = providerConnectivityApiKeyFromDraft(providerDraft);
    const protocols = automatic ? providerProtocolOptions.map(option => option.value)
      : providerDraft.selectedProtocols.length > 0 ? providerDraft.selectedProtocols : [providerDraft.protocol];
    const existingProvider = providerEditIndex === undefined ? undefined : draftConfig.Providers[providerEditIndex];
    const providerPlugins = providerConnectivityProviderPlugins(providerDraft, draftConfig.providerPlugins, existingProvider);
    const candidates = providerProbeCandidates(providerDraft)
      .map((candidate) => ({
        ...candidate,
        protocols: candidate.protocols.filter((protocol) => protocols.some((selected) => selected === protocol))
      }))
      .filter((candidate) => isProviderProbeCandidateReady(candidate) && candidate.protocols.length > 0);

    setProviderProbeError("");
    if (!window.ccr) {
      setProviderProbeError(t("Request failed."));
      return emptyReport;
    }
    if (candidates.length === 0) {
      setProviderProbeError(t("No endpoint candidates available."));
      return emptyReport;
    }
    if (models.length === 0) {
      setProviderProbeError(t("Select or enter at least one model."));
      return emptyReport;
    }
    const safetyIssue = providerProbeCandidatesApiKeySafetyIssue(
      candidates,
      apiKey,
      providerDraft.name,
      providerDraft.presetId
    );
    if (safetyIssue) {
      setProviderProbeError(translateAppErrorMessage(copy, safetyIssue.message));
      return emptyReport;
    }

    const extraBody = parseProviderExtraJsonDraft(providerDraft.extraBodyText, "extraBody");
    const extraHeaders = parseProviderExtraJsonDraft(providerDraft.extraHeadersText, "extraHeaders");
    if (typeof extraBody === "string" || typeof extraHeaders === "string") {
      setProviderProbeError(translateAppErrorMessage(copy, typeof extraBody === "string" ? extraBody : String(extraHeaders)));
      return emptyReport;
    }
    setProviderConnectivityLoading(true);
    try {
      const report = await window.ccr.checkProviderConnectivity({
        apiKey,
        candidates,
        extraBody,
        extraHeaders,
        forceRefresh: true,
        models,
        providerPlugins,
        protocols
      });
      if (providerConnectivityRequestId.current !== requestId) {
        return emptyReport;
      }

      const combined = automatic
        ? mergeProviderProtocolProbe(providerConnectivityProbe, report.probe, models)
        : report.probe;
      setProviderConnectivityProbe(combined);
      if (automatic && combined) {
        const selectedProtocols = providerSelectableProtocolsFromProbe(combined);
        setProviderDraft(current => ({
          ...current,
          selectedProtocols,
          protocol: selectedProtocols.includes(current.protocol) ? current.protocol : selectedProtocols[0] ?? current.protocol,
          ...providerProbeAccountDraftPatch(current, report.probe?.account)
        }));
      }
      if (automatic && report.failed.length) {
        setProviderProbeError(t("Some models have no verified protocol. Retry, remove them or select protocols manually."));
      } else if (report.passed.length === 0) {
        setProviderProbeError(translateAppErrorMessage(copy, report.failed[0]?.message || "Request failed."));
      }
      return report;
    } catch (error) {
      if (providerConnectivityRequestId.current === requestId) {
        if (!automatic) setProviderConnectivityProbe(undefined);
        setProviderProbeError(formatError(error));
      }
      return emptyReport;
    } finally {
      if (providerConnectivityRequestId.current === requestId) {
        setProviderConnectivityLoading(false);
      }
    }
  }

  async function submitProviderDraft(): Promise<boolean> {
    if (providerProbeLoading || providerConnectivityLoading) {
      return false;
    }

    const probe = providerProbe;

    const usesCatalog = Boolean(probe?.models.length);
    const typedModels = splitLines(providerDraft.modelsText);
    const models = mergeProviderModelLists(providerDraft.selectedModels, typedModels);
    if (models.length === 0) {
      setProviderProbeError(t(usesCatalog ? "Select or enter at least one model." : "Enter at least one model."));
      return false;
    }

    const providerName = providerDraft.name.trim();
    if (isProviderNameDuplicate(draftConfig.Providers, providerName, providerEditIndex)) {
      setProviderProbeError(t("Provider name already exists."));
      return false;
    }

    const accountConfig = parseProviderAccountDraft(providerDraft);
    if (typeof accountConfig === "string") {
      setProviderProbeError(translateAppErrorMessage(copy, accountConfig));
      return false;
    }
    const useCredentialPool = providerDraft.credentialMode === "pool";
    const primaryApiKey = useCredentialPool ? "" : providerDraft.apiKey.trim();
    const credentials = useCredentialPool ? providerCredentialsFromDraft(providerDraft) : [];
    if (typeof credentials === "string") {
      setProviderProbeError(translateAppErrorMessage(copy, credentials));
      return false;
    }
    const existingProvider = providerEditIndex !== undefined ? draftConfig.Providers[providerEditIndex] : undefined;
    const automatic = usesModelProtocolDetection(providerDraft);
    if (!providerProtocolsReady(providerDraft, models, providerConnectivityProbe, existingProvider)) {
      setProviderProbeError(t("Detect protocols for the selected models before saving."));
      return false;
    }
    const manualProtocolDetection = providerDraft.protocolDetectionMode === "manual";
    const saveProbe = automatic ? providerConnectivityProbe : manualProtocolDetection ? undefined : probe;
    const selectableProtocols = providerSelectableProtocolsFromProbe(saveProbe);
    const selectedProtocols = providerDraft.selectedProtocols.length > 0
      ? manualProtocolDetection
        ? uniqueProviderProtocols(providerDraft.selectedProtocols)
        : providerDraft.selectedProtocols.filter((protocol) => !saveProbe || selectableProtocols.includes(protocol))
      : [];
    if ((manualProtocolDetection || selectableProtocols.length > 0) && selectedProtocols.length === 0) {
      setProviderProbeError(t("Select at least one protocol."));
      return false;
    }

    const protocolsToSave = selectedProtocols.length > 0 ? selectedProtocols : [saveProbe?.detectedProtocol ?? providerDraft.protocol];
    const fallbackProtocol = protocolsToSave.includes(providerDraft.protocol)
      ? providerDraft.protocol
      : protocolsToSave[0] ?? saveProbe?.detectedProtocol ?? providerDraft.protocol;
    const fallbackBaseUrl = providerGlobalBaseUrlForProbe(providerDraft.baseUrl, saveProbe, protocolsToSave);
    const modelDescriptions = modelDescriptionsForModels(providerDraft.modelDescriptions, models);
    const modelDisplayNames = modelDisplayNamesForModels(providerDraft.modelDisplayNames, models);
    const modelMetadata = modelMetadataForModels(providerDraft.modelMetadata, models);
    const preserved = existingProvider && normalizeProviderBaseUrl(providerBaseUrl(existingProvider)) === fallbackBaseUrl
      ? providerDraft.capabilities : [];
    const capabilities = automatic
      ? providerVerifiedCapabilitiesForSave(models, saveProbe?.capabilities ?? preserved, preserved)
      : providerCapabilitiesForSave(
          providerCapabilitiesForProtocols(providerDraft.baseUrl, protocolsToSave, saveProbe, presetCapabilitiesFromDraft(providerDraft)),
          providerDraft.capabilities.filter(item => !item.models),
          existingProvider ? providerBaseUrl(existingProvider) : undefined,
          providerDraft.baseUrl
        );
    const primaryCapability =
      capabilities.find((capability) => capability.type === fallbackProtocol) ??
      capabilities.find((capability) => providerProtocolOptions.some((option) => option.value === capability.type));
    const protocol = primaryCapability && providerProtocolOptions.some((option) => option.value === primaryCapability.type)
      ? primaryCapability.type as GatewayProviderProtocol
      : fallbackProtocol;
    const baseUrl = fallbackBaseUrl;

    const keySafetyIssue = providerApiKeySafetyIssue({
      apiKey: primaryApiKey,
      baseUrl,
      name: providerName,
      presetId: providerDraft.presetId
    });
    if (keySafetyIssue) {
      setProviderProbeError(translateAppErrorMessage(copy, keySafetyIssue.message));
      return false;
    }
    for (const credential of credentials) {
      const credentialKeySafetyIssue = providerApiKeySafetyIssue({
        apiKey: credential.api_key || credential.apiKey || credential.apikey,
        baseUrl,
        name: providerName,
        presetId: providerDraft.presetId
      });
      if (credentialKeySafetyIssue) {
        setProviderProbeError(translateAppErrorMessage(copy, credentialKeySafetyIssue.message));
        return false;
      }
    }
    const identityIssue = providerIdentitySafetyIssue({
      baseUrl,
      name: providerName,
      presetId: providerDraft.presetId
    });
    if (identityIssue) {
      setProviderProbeError(translateAppErrorMessage(copy, identityIssue.message));
      return false;
    }

    const accountKeySafetyIssue = providerAccountApiKeySafetyIssue(accountConfig, {
      apiKey: primaryApiKey,
      baseUrl,
      providerName,
      providerPresetId: providerDraft.presetId
    });
    if (accountKeySafetyIssue) {
      setProviderProbeError(translateAppErrorMessage(copy, accountKeySafetyIssue.message));
      return false;
    }

    const extraBody = parseProviderExtraJsonDraft(providerDraft.extraBodyText, "extraBody");
    if (typeof extraBody === "string") {
      setProviderProbeError(translateAppErrorMessage(copy, extraBody));
      return false;
    }
    const extraHeaders = parseProviderExtraJsonDraft(providerDraft.extraHeadersText, "extraHeaders");
    if (typeof extraHeaders === "string") {
      setProviderProbeError(translateAppErrorMessage(copy, extraHeaders));
      return false;
    }

    const providerId = existingProvider?.id ?? providerNameSlug(providerName);
    const autoFetchKnownModels = providerAutoFetchKnownModelsForSave({
      currentModels: models,
      detectedModels: probe?.models ?? [],
      draftKnownModels: providerDraft.autoFetchKnownModels,
      existingProvider,
      nextBaseUrl: baseUrl
    });
    const provider: GatewayProviderConfig = {
      ...providerManualFieldsForSave(existingProvider),
      api_base_url: normalizeProviderBaseUrl(baseUrl),
      api_key: primaryApiKey,
      autoFetchModels: providerDraft.autoFetchModels || undefined,
      autoFetchKnownModels,
      capabilities: capabilities.length > 0 ? capabilities : undefined,
      account: accountConfig,
      extraBody,
      extraHeaders,
      supportsDeferredTools: providerDraft.supportsDeferredTools ? undefined : false,
      credentials: credentials.length > 0 ? credentials : undefined,
      enabled: existingProvider?.enabled === false ? false : undefined,
      icon: providerDraft.icon.trim() || undefined,
      id: providerId,
      modelDescriptions,
      modelDisplayNames,
      modelMetadata,
      models,
      name: providerName,
      protocolDetectionMode: providerDraft.protocolDetectionMode === "manual" ? "manual" : undefined,
      type: protocol
    };
    const importedProviderPlugins = materializeProviderPluginTemplates(providerDraft.providerPlugins, providerName, protocol, providerId);
    const wasImport = providerImportOpen;

    const next = buildConfigUpdate((config) => {
      if (providerEditIndex === undefined) {
        config.Providers.push(provider);
      } else {
        config.Providers[providerEditIndex] = provider;
      }
      config.providerPlugins = mergeProviderPlugins(config.providerPlugins, importedProviderPlugins);
      if (!config.preferredProvider) {
        config.preferredProvider = provider.name;
      }
      return existingProvider ? renameProviderReferences(config, existingProvider.name, provider.name) : config;
    });
    if (await persistConfig(next, setProviderProbeError, undefined, "form")) {
      setProviderEditIndex(undefined);
      setProviderImportOpen(false);
      setProviderImportPayload(undefined);
      setProviderAddOpen(false);
      if (wasImport) {
        showToast(`${copy.text["Imported provider"] ?? "Imported provider"} ${provider.name}`.trim());
      }
      if (activeView === "onboarding") {
        setOnboardingStep(getDefaultOnboardingStep(next, onboardingReadiness));
      }
      return true;
    }
    return false;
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
        if (!window.ccr?.fetchProviderManifest) {
          throw new Error("Request failed.");
        }
        const result = await window.ccr.fetchProviderManifest({ url: request.manifest.url });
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

  async function removeProvider(index: number): Promise<boolean> {
    const next = buildConfigUpdate((config) => {
      const removedProvider = config.Providers[index];
      config.Providers.splice(index, 1);
      config.providerPlugins = removeLocalAgentProviderPluginsForProvider(config.providerPlugins, removedProvider);
      return config;
    });
    setConfigDraft(next);
    return persistConfig(next, setActionError);
  }

  function setProviderEnabled(index: number, enabled: boolean) {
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

  function updateProviderModelDescription(providerIndex: number, model: string, description: string) {
    const next = buildConfigUpdate((config) => {
      const provider = config.Providers[providerIndex];
      const models = provider ? mergeProviderModelLists(provider.models) : [];
      if (!provider || !models.includes(model)) {
        return config;
      }
      const descriptions = { ...(provider.modelDescriptions ?? {}) };
      const trimmed = description.trim();
      if (trimmed) {
        descriptions[model] = trimmed;
      } else {
        delete descriptions[model];
      }
      provider.modelDescriptions = modelDescriptionsForModels(descriptions, models);
      return config;
    });
    setConfigDraft(next);
    void persistConfig(next, setActionError);
  }

  async function confirmProviderDelete() {
    if (providerDeleteIndex === undefined) {
      return;
    }
    const index = providerDeleteIndex;
    if (await removeProvider(index)) {
      setProviderDeleteIndex(undefined);
    }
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

  function openAddVirtualModelDialog() {
    setVirtualModelEditIndex(undefined);
    setVirtualModelDraft(createVirtualModelDraft(draftConfig));
    setVirtualModelError("");
    setVirtualModelDialogOpen(true);
  }

  function openEditVirtualModelDialog(index: number) {
    const profile = draftConfig.virtualModelProfiles?.[index];
    if (!profile) {
      return;
    }
    setVirtualModelEditIndex(index);
    setVirtualModelDraft(createVirtualModelDraftFromProfile(profile, draftConfig));
    setVirtualModelError("");
    setVirtualModelDialogOpen(true);
  }

  function updateVirtualModelDraft(patch: Partial<VirtualModelDraft>) {
    setVirtualModelDraft((current) => normalizeVirtualModelDraftPatch(current, patch));
    setVirtualModelError("");
  }

  function submitVirtualModelDraft() {
    if (virtualModelValidationError) {
      setVirtualModelError(translatedVirtualModelValidationError);
      return;
    }

    updateConfig((config) => {
      const values = [...(config.virtualModelProfiles ?? [])];
      const previousProfile = virtualModelEditIndex === undefined ? undefined : values[virtualModelEditIndex];
      const profile = virtualModelProfileFromDraft(virtualModelDraft, values, virtualModelEditIndex);
      const previousMcpServerName = previousProfile ? fusionCustomToolConfigFromProfile(previousProfile)?.mcpServerName : undefined;
      if (virtualModelEditIndex === undefined) {
        values.push(profile);
      } else {
        values[virtualModelEditIndex] = profile;
      }
      config.virtualModelProfiles = values;
      config.mediaTools.enabled = virtualModelProfilesUseMediaTools(values);
      const existingMcpServers = mergedGlobalMcpServers(config);
      const replacementIndex = previousMcpServerName
        ? existingMcpServers.findIndex((server) => server.name === previousMcpServerName)
        : existingMcpServers.findIndex((server) => server.name.trim().toLowerCase() === virtualModelDraft.customMcpServer.name.trim().toLowerCase());
      const customMcpServer = fusionCustomMcpServerFromDraft(virtualModelDraft, existingMcpServers, replacementIndex >= 0 ? replacementIndex : undefined);
      if (customMcpServer) {
        if (replacementIndex >= 0) {
          existingMcpServers[replacementIndex] = customMcpServer;
        } else {
          existingMcpServers.push(customMcpServer);
        }
      }
      return replaceGlobalMcpServers(config, existingMcpServers);
    });
    setVirtualModelEditIndex(undefined);
    setVirtualModelDialogOpen(false);
    setVirtualModelError("");
  }

  function setVirtualModelEnabled(index: number, enabled: boolean) {
    updateConfig((config) => {
      const values = [...(config.virtualModelProfiles ?? [])];
      const item = values[index];
      if (!item) {
        return config;
      }
      values[index] = { ...item, enabled };
      config.virtualModelProfiles = values;
      config.mediaTools.enabled = virtualModelProfilesUseMediaTools(values);
      return config;
    });
  }

  function removeVirtualModel(index: number) {
    updateConfig((config) => {
      config.virtualModelProfiles = (config.virtualModelProfiles ?? []).filter((_, itemIndex) => itemIndex !== index);
      config.mediaTools.enabled = virtualModelProfilesUseMediaTools(config.virtualModelProfiles);
      return config;
    });
  }

  function openInstallExtensionDialog() {
    setExtensionInstallDraft(createExtensionInstallDraft());
    setExtensionInstallError("");
    setExtensionInstallOpen(true);
  }

  function updateExtensionInstallDraft(patch: Partial<ExtensionInstallDraft>) {
    setExtensionInstallError("");
    setExtensionInstallDraft((current) => ({ ...current, ...patch }));
  }

  async function chooseLocalExtensionDirectory() {
    if (!window.ccr?.selectPluginDirectory) {
      setActionError(t("Local plugin selection is available in the Electron app."));
      return;
    }

    try {
      const selection = await window.ccr.selectPluginDirectory();
      if (!selection) {
        return;
      }
      const candidate = {
        apps: selection.apps,
        dependencies: selection.dependencies,
        id: selection.id,
        modulePath: selection.modulePath,
        name: selection.name || selection.id,
        permissions: selection.permissions,
        surfaces: selection.surfaces
      };
      setExtensionInstallDraft((current) => ({
        ...current,
        apps: candidate.apps,
        dependencies: candidate.dependencies,
        key: candidate.id,
        marketplaceId: "",
        modulePath: candidate.modulePath,
        permissions: candidate.permissions,
        selectedName: candidate.name,
        surfaces: candidate.surfaces
      }));
      installExtensionCandidate(candidate);
    } catch (error) {
      setActionError(formatError(error));
    }
  }

  function submitExtensionInstallDraft() {
    installExtensionCandidate({
      apps: extensionInstallDraft.apps,
      dependencies: extensionInstallDraft.dependencies,
      id: extensionInstallDraft.key,
      modulePath: extensionInstallDraft.modulePath,
      name: extensionInstallDraft.selectedName,
      permissions: extensionInstallDraft.permissions,
      surfaces: extensionInstallDraft.surfaces
    });
  }

  function installExtensionCandidate(candidate: PluginInstallCandidate) {
    if (!canInstallExtensionCandidate(candidate)) {
      return;
    }

    const normalizedCandidate = {
      ...candidate,
      id: candidate.id.trim(),
      modulePath: candidate.modulePath.trim()
    };
    const installPlan = resolvePluginInstallPlan(normalizedCandidate, pluginMarketplace, draftConfig.plugins ?? []);
    if (installPlan.missing.length > 0) {
      setExtensionInstallError(`Missing plugin dependencies: ${installPlan.missing.join(", ")}`);
      return;
    }

    updateConfig((config) => {
      const existingIds = new Set((config.plugins ?? []).map((plugin) => plugin.id));
      const pluginsToAdd = installPlan.items
        .filter((item) => !existingIds.has(item.id))
        .map((item) => ({
          ...(item.apps?.length ? { apps: item.apps } : {}),
          enabled: true,
          id: item.id,
          ...(item.modulePath.trim() ? { module: item.modulePath.trim() } : {}),
          ...(item.permissions?.length ? { permissions: item.permissions } : {}),
          ...(item.surfaces ? { surfaces: item.surfaces } : {})
        }));
      config.plugins = [...(config.plugins ?? []), ...pluginsToAdd];
      return config;
    });
    setActionError("");
    setExtensionInstallError("");

    setExtensionInstallOpen(false);
  }

  async function openExtensionApp(index: number, appId?: string) {
    const plugin = draftConfig.plugins[index];
    if (!plugin?.id) {
      setActionError(t("Plugin app is not configured or enabled."));
      return;
    }
    if (!window.ccr?.openPluginApp) {
      setActionError(t("Plugin apps can be opened from the Electron app."));
      return;
    }

    try {
      if (!await persistConfig(draftConfig, setActionError)) {
        return;
      }
      await window.ccr.openPluginApp(plugin.id, appId);
      setActionError("");
    } catch (error) {
      setActionError(formatError(error));
    }
  }

  function removeExtension(source: ExtensionSource, index: number, groupIndexes?: number[]) {
    const indexes = new Set(extensionActionIndexes(index, groupIndexes));
    updateConfig((config) => {
      if (source === "plugins") {
        config.plugins = (config.plugins ?? []).filter((_, itemIndex) => !indexes.has(itemIndex));
      } else {
        config.providerPlugins = (config.providerPlugins ?? []).filter((_, itemIndex) => !indexes.has(itemIndex));
      }
      return config;
    });
  }

  function confirmExtensionDelete() {
    if (!extensionDeleteTarget) {
      return;
    }
    removeExtension(extensionDeleteTarget.source, extensionDeleteTarget.index, extensionDeleteTarget.groupIndexes);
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
        ...settingsResult.value
      };
      config.plugins = values;
      return config;
    });
    setExtensionConfigTarget(undefined);
    setPluginSettingsError("");
  }

  function setExtensionEnabled(source: ExtensionSource, index: number, enabled: boolean, groupIndexes?: number[]) {
    const indexes = new Set(extensionActionIndexes(index, groupIndexes));
    updateConfig((config) => {
      if (source === "plugins") {
        const values = [...(config.plugins ?? [])];
        for (const itemIndex of indexes) {
          const item = values[itemIndex];
          if (!item) {
            continue;
          }
          values[itemIndex] = { ...item, enabled };
        }
        config.plugins = values;
        return config;
      }

      if (source === "providerPlugins") {
        const values = [...(config.providerPlugins ?? [])];
        for (const itemIndex of indexes) {
          const item = values[itemIndex];
          if (!isPlainRecord(item)) {
            continue;
          }
          values[itemIndex] = { ...item, enabled };
        }
        config.providerPlugins = values;
        return config;
      }
      return config;
    });
  }

  function changeThemePreference(value: string) {
    const theme = normalizeThemePreference(value);
    const previousTheme = themePreference;
    setThemePreference(theme);

    if (!window.ccr?.setThemePreference) {
      updateConfig((config) => ({
        ...config,
        theme
      }));
      return;
    }

    const requestId = themePreferenceRequestId.current + 1;
    themePreferenceRequestId.current = requestId;
    void window.ccr.setThemePreference(theme)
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

  function changeTrayIconPreference(value: string) {
    const trayIcon = normalizeTrayIconPreference(value);
    if (trayIcon === "progress" && !normalizeTrayBalanceProgressConfig(draftConfig.trayBalanceProgress)) {
      return;
    }
    updateConfig((config) => ({
      ...config,
      trayIcon
    }));
  }

  function changeTrayShowTokenRate(trayShowTokenRate: boolean) {
    updateConfig((config) => ({
      ...config,
      trayShowTokenRate
    }));
  }

  function changeTrayBalanceProgress(config: TrayBalanceProgressConfig) {
    const trayBalanceProgress = normalizeTrayBalanceProgressConfig(config);
    updateConfig((current) => ({
      ...current,
      trayBalanceProgress,
      trayIcon: trayBalanceProgress ? "progress" : current.trayIcon === "progress" ? "random" : current.trayIcon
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

  function changeOverviewWidgets(widgets: OverviewWidgetConfig[]) {
    updateConfig((config) => ({
      ...config,
      overviewWidgets: normalizeOverviewWidgets(widgets)
    }));
  }

  function changeLanguagePreference(value: string) {
    const language = normalizeLanguagePreference(value);
    setLanguagePreference(language);
    persistLanguagePreference(language);
  }

  async function completeOnboarding() {
    if (window.ccr) {
      try {
        await window.ccr.setOnboardingFinished();
      } catch (error) {
        setActionError(formatError(error));
        return;
      }
    }
    setOnboardingFinished(true);
    setOnboardingProfileConfirmed(true);
    setActiveView("overview");
  }

  function selectNavigationItem(id: NavigationId) {
    setActiveView(id);
  }

  async function toggleGatewayService() {
    if (!window.ccr) {
      setActionError(t("Service control is available in the Electron app."));
      return;
    }

    const shouldStop = gatewayStatus.state === "running" || gatewayStatus.state === "starting";
    setGatewayActionTargetActive(!shouldStop);
    setGatewayActionBusy(true);
    setActionError("");
    setActionMessage("");
    try {
      const status = shouldStop ? await window.ccr.stopGateway() : await window.ccr.startGateway();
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

  function openAddProfileDialog(agent: ProfileConfig["agent"] = profileAgentTab) {
    const resolvedAgent = isProfileAgentAvailable(agent) ? agent : defaultAvailableProfileAgent;
    setProfileAgentTab(resolvedAgent);
    setProfileDraft(profileDraftWithDetectedAppPath(createProfileDraft(resolvedAgent), appInfo));
    setProfileActionError("");
    setProfileAddOpen(true);
  }

  function openEditProfileDialog(index: number) {
    const profile = draftConfig.profile.profiles[index];
    if (!profile) {
      return;
    }
    setProfileEditIndex(index);
    setProfileEditDraft(profileDraftWithDetectedAppPath(
      createProfileDraftFromProfile(profile, draftConfig.botConfigs),
      appInfo
    ));
    setProfileActionError("");
  }

  async function copyProfileCliCommand(index: number) {
    const profile = draftConfig.profile.profiles[index];
    if (!profile?.enabled || !profileOpenSurfaces(profile).includes("cli") || profileActionBusy) {
      return;
    }

    setProfileActionError("");
    setProfileActionBusy({ profileId: profile.id, surface: "cli" });
    try {
      let saveError = "";
      const setSaveError = (message: string) => {
        saveError = message;
        setProfileActionError(message);
      };
      if (!(await persistConfig(draftConfig, setSaveError))) {
        if (!saveError) {
          setProfileActionError(t("Failed to save profile before copying."));
        }
        return;
      }

      let command = profileOpenCommandFallback(profile, "cli");
      if (window.ccr?.getProfileOpenCommand) {
        const result = await window.ccr.getProfileOpenCommand({ profileId: profile.id, surface: "cli" });
        command = result.command;
      }
      await copyTextToClipboard(command);
      setProfileActionError("");
      showToast(t("Copied"));
    } catch (error) {
      setProfileActionError(formatError(error));
    } finally {
      setProfileActionBusy((current) =>
        current?.profileId === profile.id && current.surface === "cli" ? undefined : current
      );
    }
  }

  async function openProfileAppFromList(index: number) {
    const profile = draftConfig.profile.profiles[index];
    if (!profile?.enabled || !profileOpenSurfaces(profile).includes("app") || profileActionBusy) {
      return;
    }

    setProfileActionError("");
    setProfileActionBusy({ profileId: profile.id, surface: "app" });
    try {
      let saveError = "";
      const setSaveError = (message: string) => {
        saveError = message;
        setProfileActionError(message);
      };
      if (!(await persistConfig(draftConfig, setSaveError, undefined, "silent"))) {
        if (!saveError) {
          setProfileActionError(t("Failed to save profile before opening."));
        }
        return;
      }

      if (!window.ccr?.openProfile) {
        setProfileActionError(t("Profile opening is only available in the Electron app."));
        return;
      }
      const result = await window.ccr.openProfile({ profileId: profile.id, surface: "app" });
      await refreshProfileRuntimeStatus();
      showToast(translateAppErrorMessage(copy, result.message));
    } catch (error) {
      setProfileActionError(formatError(error));
    } finally {
      setProfileActionBusy((current) =>
        current?.profileId === profile.id && current.surface === "app" ? undefined : current
      );
    }
  }

  async function stopProfileAppFromList(index: number) {
    const profile = draftConfig.profile.profiles[index];
    if (!profile?.enabled || !profileOpenSurfaces(profile).includes("app") || profileActionBusy) {
      return;
    }

    setProfileActionError("");
    setProfileActionBusy({ profileId: profile.id, surface: "app" });
    try {
      if (!window.ccr?.stopProfile) {
        setProfileActionError(t("Profile stopping is only available in the Electron app."));
        return;
      }
      const result = await window.ccr.stopProfile({ profileId: profile.id, surface: "app" });
      removeProfileRuntimeEntry(result.profileId, result.surface);
      await refreshProfileRuntimeStatus();
      showToast(translateAppErrorMessage(copy, result.message));
    } catch (error) {
      setProfileActionError(formatError(error));
    } finally {
      setProfileActionBusy((current) =>
        current?.profileId === profile.id && current.surface === "app" ? undefined : current
      );
    }
  }

  async function showProfileReadyDialog(profile: ProfileConfig) {
    if (!profile.enabled) {
      return;
    }
    const surfaces = profileOpenSurfaces(profile);
    const mode: "choose" | "cli" = surfaces.includes("app") && surfaces.includes("cli")
      ? "choose"
      : surfaces[0] === "cli"
        ? "cli"
        : "choose";
    if (!surfaces.includes("cli")) {
      setProfileOpenDialog({ busy: "", mode, profile });
      return;
    }

    const fallbackCommand = profileOpenCommandFallback(profile, "cli");
    setProfileOpenDialog({ busy: "cli", command: fallbackCommand, mode, profile });
    if (!window.ccr?.getProfileOpenCommand) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id ? { ...current, busy: "" } : current);
      return;
    }
    try {
      const result = await window.ccr.getProfileOpenCommand({ profileId: profile.id, surface: "cli" });
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", command: result.command, error: "" }
        : current);
    } catch (error) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: formatError(error) }
        : current);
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
    if (!(await persistConfig(draftConfig, setSaveError, undefined, "silent"))) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: saveError || t("Failed to save profile before opening.") }
        : current);
      return;
    }
    if (!window.ccr?.openProfile) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: t("Profile opening is only available in the Electron app.") }
        : current);
      return;
    }
    try {
      const result = await window.ccr.openProfile({ profileId: profile.id, surface: "app" });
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
    if (!window.ccr?.stopProfile) {
      setProfileOpenDialog((current) => current?.profile.id === profile.id
        ? { ...current, busy: "", error: t("Profile stopping is only available in the Electron app.") }
        : current);
      return;
    }
    try {
      const result = await window.ccr.stopProfile({ profileId: profile.id, surface: "app" });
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
    if (!window.ccr?.getProfileRuntimeStatus) {
      setProfileRuntimeStatus((current) => preserveEqualPollingSnapshot(current, { profiles: [] }));
      return;
    }
    try {
      const next = await window.ccr.getProfileRuntimeStatus();
      setProfileRuntimeStatus((current) => preserveEqualPollingSnapshot(current, next));
    } catch {
      setProfileRuntimeStatus((current) => preserveEqualPollingSnapshot(current, { profiles: [] }));
    }
  }

  function removeProfileRuntimeEntry(profileId: string, surface: ProfileOpenSurface) {
    setProfileRuntimeStatus((current) => ({
      profiles: current.profiles.filter((entry) => entry.profileId !== profileId || entry.surface !== surface)
    }));
  }

  function updateProfileDraft(patch: Partial<AddProfileDraft>) {
    setProfileDraft((current) => {
      const next = { ...current, ...patch };
      if (patch.agent && patch.agent !== current.agent) {
        const name = current.name === profileAgentLabel(current.agent) ? undefined : next.name;
        return profileDraftWithDetectedAppPath({
          ...createProfileDraft(patch.agent, name),
          envRows: profileEnvRowsForAgent(patch.agent, current.envRows)
        }, appInfo);
      }
      return next;
    });
    setProfileActionError("");
  }

  function updateProfileEditDraft(patch: Partial<AddProfileDraft>) {
    setProfileEditDraft((current) => {
      const next = { ...current, ...patch };
      if (patch.agent && patch.agent !== current.agent) {
        const name = current.name === profileAgentLabel(current.agent) ? undefined : next.name;
        return profileDraftWithDetectedAppPath({
          ...createProfileDraft(patch.agent, name),
          envRows: profileEnvRowsForAgent(patch.agent, current.envRows)
        }, appInfo);
      }
      return next;
    });
    setProfileActionError("");
  }

  async function submitProfileDraft(): Promise<boolean> {
    if (profileSubmitBusy) {
      return false;
    }
    if (!profileRouteTargetReady) {
      setProfileActionError(t("Configure at least one enabled provider model before saving an agent profile."));
      return false;
    }
    if (!canSubmitProfile) {
      setProfileActionError(t("Profile name, required target settings, and environment variable keys are required."));
      return false;
    }
    setProfileSubmitBusy("add");
    const onboardingProfileIndex = activeView === "onboarding"
      ? draftConfig.profile.profiles.findIndex((item) => item.enabled && item.agent === profileDraft.agent)
      : -1;
    const existingProfile = onboardingProfileIndex >= 0 ? draftConfig.profile.profiles[onboardingProfileIndex] : undefined;
    const profile = profileConfigFromDraft(profileDraft, draftConfig.profile.profiles, existingProfile, draftConfig.botConfigs);
    setProfileAgentTab(profile.agent);
    const next = buildConfigUpdate((config) => ({
      ...config,
      profile: {
        ...config.profile,
        enabled: true,
        profiles: (() => {
          const profiles = [...config.profile.profiles];
          const profileIndex = onboardingProfileIndex >= 0 && profiles[onboardingProfileIndex]
            ? onboardingProfileIndex
            : profiles.length;
          profiles[profileIndex] = profile;
          return enforceSingleEnabledGlobalProfilePerAgent(profiles, profileIndex);
        })()
      }
    }));
    try {
      if (!(await persistConfig(next, setProfileActionError, { applyProfile: true }, "form"))) {
        return false;
      }
      setProfileAddOpen(false);
      setProfileDraft(createProfileDraft());
      setProfileActionError("");
      if (activeView === "onboarding") {
        setOnboardingProfileConfirmed(true);
        setOnboardingStep("enter");
      } else {
        void showProfileReadyDialog(profile);
      }
      return true;
    } finally {
      setProfileSubmitBusy("");
    }
  }

  async function submitProfileEditDraft(): Promise<boolean> {
    if (profileSubmitBusy) {
      return false;
    }
    if (profileEditIndex === undefined) {
      return false;
    }
    if (!profileRouteTargetReady) {
      setProfileActionError(t("Configure at least one enabled provider model before saving an agent profile."));
      return false;
    }
    if (!canSubmitProfileEdit) {
      setProfileActionError(t("Profile name, required target settings, and environment variable keys are required."));
      return false;
    }
    setProfileSubmitBusy("edit");
    const currentProfile = draftConfig.profile.profiles[profileEditIndex];
    if (!currentProfile) {
      setProfileSubmitBusy("");
      setProfileActionError(t("Profile no longer exists."));
      return false;
    }
    const nextProfile = profileConfigFromDraft(profileEditDraft, draftConfig.profile.profiles, currentProfile, draftConfig.botConfigs);
    setProfileAgentTab(nextProfile.agent);
    const next = buildConfigUpdate((config) => {
      const profiles = [...config.profile.profiles];
      profiles[profileEditIndex] = nextProfile;
      return {
        ...config,
        profile: {
          ...config.profile,
          profiles: enforceSingleEnabledGlobalProfilePerAgent(profiles, profileEditIndex)
        }
      };
    });
    try {
      if (!(await persistConfig(next, setProfileActionError, undefined, "form"))) {
        return false;
      }
      setProfileEditIndex(undefined);
      setProfileEditDraft(createProfileDraft());
      setProfileActionError("");
      return true;
    } finally {
      setProfileSubmitBusy("");
    }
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
    if (!profile || !window.ccr?.recoverGlobalProfile) return;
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
        () => window.ccr!.recoverGlobalProfile(profile.id),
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
  const overviewOnWidgetsChange = usePageAction(changeOverviewWidgets);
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
  const profileCopyCliAction = usePageAction(copyProfileCliCommand);
  const profileEditAction = usePageAction(openEditProfileDialog);
  const profileOpenAppAction = usePageAction(openProfileAppFromList);
  const profileRecoverAction = usePageAction(recoverGlobalProfile);
  const profileStopAppAction = usePageAction(stopProfileAppFromList);
  const profileUpdateItemAction = usePageAction(updateProfileItem);

  const providerAddAction = usePageAction(openAddProviderDialog);
  const providerEditAction = usePageAction(openEditProviderDialog);
  const notifyAction = usePageAction(showToast);
  const providerSetEnabledAction = usePageAction(setProviderEnabled);

  const stableRequestCloud = usePageAction(requestCloud);
  const apiKeyAddAction = usePageAction(openAddApiKeyDialog);
  const apiKeyEditAction = usePageAction(openEditApiKeyDialog);
  const apiKeyRemoveAction = usePageAction(removeApiKey);
  const extensionConfigureAction = usePageAction(openConfigureExtension);
  const extensionInstallAction = usePageAction(openInstallExtensionDialog);
  const extensionOpenAppAction = usePageAction((index: number, appId?: string) => void openExtensionApp(index, appId));
  const extensionRemoveAction = usePageAction((source: ExtensionSource, index: number, groupIndexes: number[]) =>
    setExtensionDeleteTarget({ groupIndexes: extensionActionIndexes(index, groupIndexes), index, source })
  );
  const extensionSetEnabledAction = usePageAction(setExtensionEnabled);
  const logsEnableAction = usePageAction(() => changeObservabilityConfig({ requestLogs: true }));
  const logsFocusedHandledAction = usePageAction(() => setFocusedRequestLogId(undefined));
  const logsUpdateFilterAction = usePageAction(updateRequestLogFilter);
  const modelsUpdateDescriptionAction = usePageAction(updateProviderModelDescription);
  const observabilityEnableAction = usePageAction(() => changeObservabilityConfig({ agentAnalysis: true }));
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
  const virtualModelRemoveAction = usePageAction(removeVirtualModel);
  const virtualModelSetEnabledAction = usePageAction(setVirtualModelEnabled);

  const stableOpenCommandPalette = usePageAction(() => setCommandPaletteOpen(true));
  const stableOpenUpdate = usePageAction(openSidebarUpdateDialog);
  const stableOpenServerSettings = usePageAction(openGeneralSettingsDialog);
  const stableOpenSettings = usePageAction(openSettingsDialog);
  const stableSelectNavigation = usePageAction(selectNavigationItem);
  const stableToggleSidebar = usePageAction(() => setSidebarOpen((current) => !current));
  const stableToggleGateway = usePageAction(toggleGatewayService);

  const cloudViewProps = useMemo(() => ({
    config: draftConfig,
    dirty,
    request: stableRequestCloud
  }), [dirty, draftConfig, stableRequestCloud]);

  const apiKeysViewProps = useMemo(() => ({
    addApiKey: apiKeyAddAction,
    apiKeys,
    editApiKey: apiKeyEditAction,
    error: apiKeyError,
    notify: notifyAction,
    removeApiKey: apiKeyRemoveAction
  }), [apiKeyAddAction, apiKeyEditAction, apiKeyError, apiKeyRemoveAction, apiKeys, notifyAction]);

  const extensionsViewProps = useMemo(() => ({
    configureExtension: extensionConfigureAction,
    config: draftConfig,
    installExtension: extensionInstallAction,
    openExtensionApp: extensionOpenAppAction,
    removeExtension: extensionRemoveAction,
    setExtensionEnabled: extensionSetEnabledAction
  }), [draftConfig, extensionConfigureAction, extensionInstallAction, extensionOpenAppAction, extensionRemoveAction, extensionSetEnabledAction]);

  const logsViewProps = useMemo(() => ({
    compact: compactLayout,
    enabled: requestLogsEnabled,
    error: logs.error,
    filter: requestLogFilter,
    focusedRequestId: focusedRequestLogId,
    loading: logs.loading,
    onEnable: logsEnableAction,
    onFocusedRequestHandled: logsFocusedHandledAction,
    page: logs.snapshot,
    refreshLogs: logs.refresh,
    updateFilter: logsUpdateFilterAction
  }), [compactLayout, focusedRequestLogId, logs.error, logs.loading, logs.refresh, logs.snapshot, logsEnableAction, logsFocusedHandledAction, logsUpdateFilterAction, requestLogFilter, requestLogsEnabled]);

  const modelsViewProps = useMemo(() => ({
    config: draftConfig,
    updateModelDescription: modelsUpdateDescriptionAction
  }), [draftConfig, modelsUpdateDescriptionAction]);

  const observabilityViewProps = useMemo(() => ({
    agentFilter: agentAnalysisAgent,
    enabled: agentAnalysisEnabled,
    error: analysis.error,
    loading: analysis.loading,
    onEnable: observabilityEnableAction,
    onEnableRequestLogs: logsEnableAction,
    range: agentAnalysisRange,
    refreshAnalysis: analysis.refresh,
    requestLogsEnabled,
    selectedSession: agentAnalysisSession,
    setAgentFilter: observabilitySetAgentAction,
    setRange: observabilitySetRangeAction,
    setSelectedSession: setAgentAnalysisSession,
    snapshot: analysis.snapshot
  }), [agentAnalysisAgent, agentAnalysisEnabled, agentAnalysisRange, agentAnalysisSession, analysis.error, analysis.loading, analysis.refresh, analysis.snapshot, logsEnableAction, observabilityEnableAction, observabilitySetAgentAction, observabilitySetRangeAction, requestLogsEnabled]);

  const overviewViewProps = useMemo(() => ({
    onConfigureProviderAccounts: overviewOnConfigureProviderAccounts,
    onWidgetsChange: overviewOnWidgetsChange,
    overviewWidgets: draftConfig.overviewWidgets,
    providerAccounts: providerAccountSnapshots,
    providerAccountRefreshing,
    refreshProviderAccounts: overviewRefreshProviderAccounts,
    resetOverviewStatistics: overviewResetStatistics,
    setUsageRange,
    usageFilters,
    usageRange,
    usageStats
  }), [draftConfig.overviewWidgets, overviewOnConfigureProviderAccounts, overviewOnWidgetsChange, overviewRefreshProviderAccounts, overviewResetStatistics, providerAccountRefreshing, providerAccountSnapshots, usageFilters, usageRange, usageStats]);

  const profileViewProps = useMemo(() => ({
    addProfile: profileAddAction,
    agentOptions: availableProfileAgentOptions,
    applyError: profileActionError,
    config: draftConfig,
    copyProfileCliCommand: profileCopyCliAction,
    editProfile: profileEditAction,
    openProfileApp: profileOpenAppAction,
    profileActionBusy,
    profileRuntimeStatus,
    recoverGlobalProfile: profileRecoverAction,
    removeProfile: setProfileDeleteIndex,
    stopProfileApp: profileStopAppAction,
    updateProfileItem: profileUpdateItemAction
  }), [availableProfileAgentOptions, draftConfig, profileActionBusy, profileActionError, profileAddAction, profileCopyCliAction, profileEditAction, profileOpenAppAction, profileRecoverAction, profileRuntimeStatus, profileStopAppAction, profileUpdateItemAction]);

  const providersViewProps = useMemo(() => ({
    accountSnapshots: providerAccountSnapshots,
    addProvider: providerAddAction,
    editProvider: providerEditAction,
    notify: notifyAction,
    providers,
    removeProvider: setProviderDeleteIndex,
    setProviderEnabled: providerSetEnabledAction
  }), [notifyAction, providerAccountSnapshots, providerAddAction, providerEditAction, providerSetEnabledAction, providers]);

  const routingViewProps = useMemo(() => ({
    addRule: routingAddAction,
    config: draftConfig,
    editRule: routingEditAction,
    moveRule: routingMoveAction,
    providers: draftConfig.Providers,
    removeRule: setRoutingDeleteIndex,
    updateFallback: routingUpdateFallbackAction,
    updateRule: routingUpdateRuleAction
  }), [draftConfig, routingAddAction, routingEditAction, routingMoveAction, routingUpdateFallbackAction, routingUpdateRuleAction]);

  const virtualModelsViewProps = useMemo(() => ({
    addVirtualModel: virtualModelAddAction,
    editVirtualModel: virtualModelEditAction,
    profiles: draftConfig.virtualModelProfiles ?? [],
    removeVirtualModel: virtualModelRemoveAction,
    setVirtualModelEnabled: virtualModelSetEnabledAction
  }), [draftConfig.virtualModelProfiles, virtualModelAddAction, virtualModelEditAction, virtualModelRemoveAction, virtualModelSetEnabledAction]);

  const mainViewProps = useMemo(() => ({
    apiKeys: apiKeysViewProps,
    cloud: cloudViewProps,
    extensions: extensionsViewProps,
    logs: logsViewProps,
    models: modelsViewProps,
    observability: observabilityViewProps,
    overview: overviewViewProps,
    profile: profileViewProps,
    providers: providersViewProps,
    routing: routingViewProps,
    virtualModels: virtualModelsViewProps
  }), [apiKeysViewProps, cloudViewProps, extensionsViewProps, logsViewProps, modelsViewProps, observabilityViewProps, overviewViewProps, profileViewProps, providersViewProps, routingViewProps, virtualModelsViewProps]);

  const hasOpenDialog = Boolean(
    commandPaletteOpen ||
    settingsOpen ||
    updateDialogOpen ||
    providerAddOpen ||
    providerDeleteIndex !== undefined ||
    providerDeepLinkRequest ||
    profileAddOpen ||
    profileEditIndex !== undefined ||
    profileDeleteIndex !== undefined ||
    profileOpenDialog ||
    apiKeyAddOpen ||
    apiKeyEditIndex !== undefined ||
    createdApiKey ||
    routingAddOpen ||
    routingDeleteIndex !== undefined ||
    virtualModelDialogOpen ||
    extensionInstallOpen ||
    extensionConfigTarget ||
    extensionDeleteTarget
  );

  useDesktopHotkeys({
    enabled: configLoaded && activeView !== "onboarding" && !showingSignIn,
    hasOpenDialog,
    isMac,
    onFocusSearch: () => {
      const activeContainer = document.querySelector<HTMLElement>(`[data-view="${activeView}"]:not([hidden])`);
      const input = activeContainer?.querySelector<HTMLInputElement>('input[type="search"], input[aria-label*="Search"], input[aria-label*="搜索"], input[placeholder*="搜索"], input[placeholder*="Search"]');
      input?.focus();
      input?.select();
    },
    onSelectIndex: (index) => {
      const item = navigation[index];
      if (item) {
        selectNavigationItem(item.id);
      }
    },
    onToggleCommandPalette: () => {
      setCommandPaletteOpen((current) => !current);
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
            <button className="rounded-md border px-3 py-1.5 text-sm" onClick={() => window.location.reload()}>
              {t("Reload configuration")}
            </button>
          </section>
        ) : <span role="status">{t("Loading")}</span>}
      </main>
    );
  }

  if (showingSignIn) {
    return (
      <AppI18nContext.Provider value={copy}>
        <CloudSignIn origin={cloudOrigin} run={stableRequestCloud} onBack={() => {
          if (activeView === "onboarding") setOnboardingCloud(false);
          else setActiveView(cloudReturnView.current);
        }} />
      </AppI18nContext.Provider>
    );
  }

  const persistenceFeedback = (
    <PersistenceFeedback
      actionError={actionError}
      contained={!settingsOpen}
      disconnected={runtimeDisconnected}
      error={configSaveError}
      inline={settingsOpen}
      onDismissAction={() => setActionError("")}
      onRetry={() => void persistConfig(draftConfig, setActionError)}
      state={configSaveState}
    />
  );

  return (
    <AppI18nContext.Provider value={copy}>
        <div className="relative flex h-full min-h-0 w-full min-w-0 overflow-hidden bg-background text-foreground max-[720px]:flex-col">
          {window.ccr?.cloud && <CloudAvatarButton user={cloudUser} active={showingCloud} onClick={() => {
            if (activeView === "onboarding") setOnboardingCloud(true);
            else if (activeView !== "cloud") {
              cloudReturnView.current = activeView;
              setActiveView("cloud");
            }
          }} />}
          {activeView === "onboarding" && onboardingCloud ? (
            <main className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="app-drag mr-16 h-12 shrink-0" />
              <div className="min-h-0 flex-1 overflow-auto px-6 pb-6">
                <CloudView config={draftConfig} dirty={dirty} request={requestCloud} onBack={() => setOnboardingCloud(false)} />
              </div>
            </main>
          ) : activeView === "onboarding" ? (
            <OnboardingLayout
              gatewayStartupError={gatewayStartupError}
              loaded={configLoaded && onboardingStatusLoaded && providerPresetsLoaded}
              onboarding={{
                activeStep: onboardingStep,
                agentOptions: availableProfileAgentOptions,
                canSubmitProfile,
                canSubmitProvider,
                config: draftConfig,
                endpoint: gatewayEndpoint,
                gatewayStatus,
                onCheckProvider: checkProviderDraft,
                onComplete: completeOnboarding,
                onOpenCloud: window.ccr?.cloud ? () => setOnboardingCloud(true) : undefined,
                cloudSignedIn: !!cloudUser,
                onChangeProfile: updateProfileDraft,
                onChangeProvider: updateProviderDraft,
                onSelectStep: setOnboardingStep,
                onSubmitProfile: submitProfileDraft,
                onSubmitProvider: submitProviderDraft,
                profileDraft,
                profileError: profileActionError,
                providerDraft,
                providerError: providerProbeError,
                providerConnectivityLoading,
                providerConnectivityProbe,
                providerProbe,
                providerProbeLoading,
                readiness: onboardingReadiness
              }}
            />
          ) : (
            <MainLayout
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
              needsTrafficLightSafeArea={needsTrafficLightSafeArea}
              onOpenCommandPalette={stableOpenCommandPalette}
              onOpenUpdate={stableOpenUpdate}
              onOpenServerSettings={stableOpenServerSettings}
              onOpenSettings={stableOpenSettings}
              onSelectNavigationItem={stableSelectNavigation}
              onToggleSidebar={stableToggleSidebar}
              shouldReduceMotion={shouldReduceMotion}
              sidebarOpen={sidebarOpen}
              toggleGatewayService={stableToggleGateway}
              updateActionBusy={Boolean(updateActionBusy)}
              updateStatus={updateDialogStatus}
              visibleNavigation={navigation}
              viewProps={mainViewProps}
            />
          )}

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
            extensionInstall={extensionInstallOpen ? {
              canSubmit: canInstallExtension,
              draft: extensionInstallDraft,
              error: extensionInstallError,
              marketplace: pluginMarketplace,
              onChange: updateExtensionInstallDraft,
              onChooseLocal: chooseLocalExtensionDirectory,
              onClose: () => setExtensionInstallOpen(false),
              onSubmit: submitExtensionInstallDraft
            } : undefined}
            extensionSettings={extensionConfigItem ? {
              draft: pluginSettingsDraft,
              error: pluginSettingsError,
              extension: extensionConfigItem,
              onChange: updatePluginSettingsDraft,
              onClose: () => setExtensionConfigTarget(undefined),
              onSubmit: submitPluginSettingsDraft
            } : undefined}
            profileAdd={profileAddOpen ? {
              agentOptions: availableProfileAgentOptions,
              botConfigs: draftConfig.botConfigs,
              canSubmit: canSubmitProfile,
              draft: profileDraft,
              error: profileActionError,
              mode: "add",
              onChange: updateProfileDraft,
              onCreateBot: openBotSettingsWithAddDialog,
              onClose: () => setProfileAddOpen(false),
              providers: draftConfig.Providers,
              submitting: profileSubmitBusy === "add",
              virtualModelProfiles: draftConfig.virtualModelProfiles ?? [],
              onSubmit: submitProfileDraft
            } : undefined}
            profileDelete={profileDeleteItem ? {
              onClose: () => setProfileDeleteIndex(undefined),
              onConfirm: confirmProfileDelete,
              profile: profileDeleteItem
            } : undefined}
            profileEdit={profileEditIndex !== undefined ? {
              agentOptions: availableProfileAgentOptions,
              botConfigs: draftConfig.botConfigs,
              canSubmit: canSubmitProfileEdit,
              draft: profileEditDraft,
              error: profileActionError,
              mode: "edit",
              onChange: updateProfileEditDraft,
              onCreateBot: openBotSettingsWithAddDialog,
              onClose: () => {
                setProfileEditIndex(undefined);
                setProfileActionError("");
              },
              providers: draftConfig.Providers,
              submitting: profileSubmitBusy === "edit",
              virtualModelProfiles: draftConfig.virtualModelProfiles ?? [],
              onSubmit: submitProfileEditDraft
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
            providerDelete={providerDeleteItem ? {
              onClose: () => setProviderDeleteIndex(undefined),
              onConfirm: confirmProviderDelete,
              provider: providerDeleteItem
            } : undefined}
            providerUpsert={providerAddOpen ? {
              canSubmit: canSubmitProvider,
              connectivityLoading: providerConnectivityLoading,
              connectivityProbe: providerConnectivityProbe,
              draft: providerDraft,
              error: providerProbeError,
              importProvider: providerImportOpen ? providerImportPayload : undefined,
              onChange: updateProviderDraft,
              mode: providerEditIndex === undefined ? "add" : "edit",
              onClose: () => {
                providerConnectivityRequestId.current += 1;
                setProviderAddOpen(false);
                setProviderEditIndex(undefined);
                setProviderImportOpen(false);
                setProviderImportPayload(undefined);
              },
              onCheck: checkProviderDraft,
              onRefreshModels: refreshProviderModels,
              onSubmit: submitProviderDraft,
              probe: providerProbe,
              probeLoading: providerProbeLoading,
              providerPlugins: draftConfig.providerPlugins ?? [],
              providers: draftConfig.Providers,
              submitLabel: providerImportOpen ? t("Import") : undefined,
              title: providerImportOpen ? t("Import Provider") : undefined
            } : undefined}
            routingDelete={routingDeleteRule ? {
              onClose: () => setRoutingDeleteIndex(undefined),
              onConfirm: confirmRoutingRuleDelete,
              rule: routingDeleteRule
            } : undefined}
            routingUpsert={routingAddOpen ? {
              canSubmit: canSubmitRoutingRule,
              draft: routingRuleDraft,
              mode: routingEditIndex === undefined ? "add" : "edit",
              onChange: updateRoutingRuleDraft,
              onClose: () => {
                setRoutingAddOpen(false);
                setRoutingEditIndex(undefined);
              },
              onSubmit: submitRoutingRuleDraft,
              providers: draftConfig.Providers
            } : undefined}
            settings={settingsOpen ? {
              saveFeedback: persistenceFeedback,
              appInfo,
              botAddRequestKey: settingsBotAddRequestKey,
              botConfigs: draftConfig.botConfigs,
              config: draftConfig,
              copy,
              initialPage: settingsInitialPage,
              languagePreference,
              launchAtLogin: Boolean(draftConfig.launchAtLogin),
              mcpServers: mergedGlobalMcpServers(draftConfig),
              onChangeBotConfigs: changeBotConfigs,
              onChangeLaunchAtLogin: changeLaunchAtLogin,
              onChangeLanguage: changeLanguagePreference,
              onChangeMcpServers: (servers: GatewayMcpServerConfig[]) => {
                updateConfig((config) => replaceGlobalMcpServers(config, servers));
              },
              onChangeObservability: changeObservabilityConfig,
              onChangeProxy: changeProxyConfig,
              onChangeTheme: changeThemePreference,
              onChangeToolHub: changeToolHubConfig,
              onChangeTrayBalanceProgress: changeTrayBalanceProgress,
              onChangeTrayIcon: changeTrayIconPreference,
              onChangeTrayShowTokenRate: changeTrayShowTokenRate,
              onChangeTrayWidgets: changeTrayWidgets,
              onClose: () => setSettingsOpen(false),
              observability: draftConfig.observability,
              profiles: draftConfig.profile.profiles,
              proxy: draftConfig.proxy,
              providers: draftConfig.Providers,
              systemLanguage,
              systemTheme,
              themePreference,
              toolHub: draftConfig.toolHub,
              providerAccountSnapshots,
              trayBalanceProgress: normalizeTrayBalanceProgressConfig(draftConfig.trayBalanceProgress),
              trayIconPreference: draftConfig.trayIcon || "random",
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
              onUpsertMcpServer: (server: GatewayMcpServerConfig) => {
                updateConfig((config) => {
                  const existing = mergedGlobalMcpServers(config);
                  const index = existing.findIndex((item) => item.name.trim().toLowerCase() === server.name.trim().toLowerCase());
                  if (index >= 0) {
                    existing[index] = server;
                  } else {
                    existing.push(server);
                  }
                  return replaceGlobalMcpServers(config, existing);
                });
              },
              providers: draftConfig.Providers
            } : undefined}
          />
          <CommandPaletteDialog
            activeView={activeView}
            copy={copy}
            gatewayState={gatewayStatus.state}
            isMac={isMac}
            navigationItems={navigation}
            onAddApiKey={() => {
              selectNavigationItem("api-keys");
              openAddApiKeyDialog();
            }}
            onAddProfile={() => {
              selectNavigationItem("profile");
              openAddProfileDialog();
            }}
            onAddProvider={() => {
              selectNavigationItem("providers");
              openAddProviderDialog();
            }}
            onAddRoutingRule={() => {
              selectNavigationItem("routing");
              openAddRoutingRuleDialog();
            }}
            onChangeTheme={(theme) => changeThemePreference(theme ?? "system")}
            onClose={() => setCommandPaletteOpen(false)}
            onEditProvider={(index) => {
              selectNavigationItem("providers");
              openEditProviderDialog(index);
            }}
            onOpenSettings={openSettingsDialog}
            onSelectNavigation={selectNavigationItem}
            onToggleGateway={toggleGatewayService}
            onToggleSidebar={() => setSidebarOpen((current) => !current)}
            open={commandPaletteOpen}
            providers={providers}
            themePreference={themePreference}
          />
          <FeedbackStack>
            {!settingsOpen ? persistenceFeedback : null}
            <AppToastHost contained />
          </FeedbackStack>
        </div>
    </AppI18nContext.Provider>
  );
}

function removeProfileBotReference(profile: ProfileConfig): ProfileConfig {
  const { botConfigId: _botConfigId, botGateway: _botGateway, ...rest } = profile;
  return rest;
}

function isProfileBotSelectionValid(draft: AddProfileDraft, botConfigs: BotGatewaySavedConfig[]): boolean {
  return !draft.botEnabled || botConfigs.some((config) => config.id === draft.botConfigId.trim());
}

export default App;
