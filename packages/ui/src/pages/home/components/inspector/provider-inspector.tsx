import { modelResponsesTransport } from "../../shared/provider-pipeline";
import { ManualProtocols, manualTestResult, socketProbeMode } from "../manual-protocols";
import { drawerHeader, DrawerTabs, InspectorDrawer } from "../right-drawer";
import { claudePoolId } from "@miwu/core/contracts/account-scheduler";
import { useResolvedAppLanguage } from "../../shared/i18n";
import type { GatewayProviderConfig } from "@miwu/core/contracts/app";
import { normalizeProviderBaseUrl } from "@miwu/core/providers/url";
import { rebaseProviderCapabilities } from "@miwu/core/providers/endpoints";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleAlert,
  Eye,
  EyeOff,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  X
} from "lucide-react";
import {
  applyRegistryDefaultsToProvider,
  Button,
  Checkbox,
  cn,
  copyTextToClipboard,
  createProviderCredentialDraft,
  createProviderDraftFromProvider,
  customProviderPresetId,
  encodeProviderRecipeLink,
  Field,
  getProviderPresets,
  hasProviderModelCustomizations,
  Input,
  isGatewayProviderEnabled,
  isProviderNameDuplicate,
  mergeProviderModelLists,
  parseProviderAccountDraft,
  parseProviderExtraJsonDraft,
  probeProviderCandidates,
  providerAccountApiKeySafetyIssue,
  providerApiKey,
  providerApiKeySafetyIssue,
  providerBaseUrl,
  providerCapabilitiesForProtocols,
  providerConnectivityApiKeyFromDraft,
  providerConnectivityProviderPlugins,
  providerProbeCandidates,
  providerCredentialsFromDraft,
  providerIdentitySafetyIssue,
  providerModelDisplayName,
  providerModelEffectiveProtocols,
  providerProtocolOptions,
  shortProtocolBadgeLabel,
  Switch,
  Textarea,
  Toggle,
  uniqueProviderProtocols,
  useAppErrorText,
  useAppText,
  useEffect,
  useMemo,
  useState,
  type AddProviderDraft,
  type ModelDiagnostic
} from "../../shared/index";
import { useUnsavedChanges } from "../unsaved-changes";
import { ProviderAvatar } from "../provider-avatar";
import { ProviderCredentialSettings, ProviderUsageSettings } from "../providers";
import { parseBulkModelIds } from "../quick-connect/connect-provider-sheet";

type ProviderInspectorTab = "models" | "connection" | "usage" | "advanced";

export function ProviderInspector({
  allProviders,
  diagnosticsByKey,
  notify,
  onClose,
  onRemove,
  onRenameProvider,
  onSelectModel,
  onSetEnabled,
  onUpdateProvider,
  provider,
  providerPlugins
}: {
  allProviders: GatewayProviderConfig[];
  diagnosticsByKey: Map<string, ModelDiagnostic>;
  notify: (message: string) => void;
  onClose: () => void;
  onRemove: () => void;
  onRenameProvider?: (nextName: string) => void;
  onSelectModel: (model: string) => void;
  onSetEnabled?: (enabled: boolean) => void;
  onUpdateProvider: (updater: (provider: GatewayProviderConfig) => GatewayProviderConfig) => void;
  provider: GatewayProviderConfig;
  providerPlugins?: unknown[];
}) {
  const t = useAppText();
  const zh = useResolvedAppLanguage() === "zh";
  const localClaude = provider.id === claudePoolId;
  const formatError = useAppErrorText();
  const [tab, setTab] = useState<ProviderInspectorTab>("models");

  // Models tab state
  const [modelSearch, setModelSearch] = useState("");
  const [modelFilterMode, setModelFilterMode] = useState<"all" | "enabled">("all");
  const [newModelId, setNewModelId] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [refreshError, setRefreshError] = useState("");

  // Name & Connection / Usage / Advanced draft state
  const initialDraft = useMemo(() => createProviderDraftFromProvider(provider), [provider]);
  const [draft, setDraft] = useState<AddProviderDraft>(initialDraft);
  const dirty = draft !== initialDraft && JSON.stringify(draft) !== JSON.stringify(initialDraft);
  const { close, confirmation } = useUnsavedChanges(dirty, onClose);
  const [showKey, setShowKey] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ message: string; ok: boolean }>();

  useEffect(() => {
    setDraft(initialDraft);
    setSaveError("");
    setTestResult(undefined);
  }, [initialDraft]);

  const enabled = isGatewayProviderEnabled(provider);
  const otherProviders = useMemo(
    () => allProviders.filter((p) => p !== provider),
    [allProviders, provider]
  );

  const allModels = useMemo(
    () => mergeProviderModelLists(provider.models, discoveredModels),
    [discoveredModels, provider.models]
  );

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return allModels.filter((m) => {
      if (modelFilterMode === "enabled" && !provider.models.includes(m)) return false;
      if (!q) return true;
      const display = providerModelDisplayName(provider, m);
      return m.toLowerCase().includes(q) || display.toLowerCase().includes(q);
    });
  }, [allModels, modelFilterMode, modelSearch, provider]);

  async function refreshCatalog() {
    const baseUrl = providerBaseUrl(provider);
    const apiKey = providerConnectivityApiKeyFromDraft(initialDraft);
    if (!baseUrl || !window.miwu?.probeProviderCandidates) return;
    setRefreshing(true);
    setRefreshError("");
    try {
      const result = await probeProviderCandidates(
        providerProbeCandidates({ ...initialDraft, forCatalog: true }),
        apiKey,
        [],
        { forceRefresh: true, mode: "models", extraHeaders: provider.extraHeaders,
          providerPlugins: providerConnectivityProviderPlugins(initialDraft, providerPlugins, provider) }
      );
      if (result?.probe.models.length) {
        setDiscoveredModels(result.probe.models);
      } else {
        setRefreshError(t("No additional models returned by this endpoint."));
      }
    } catch (err) {
      setRefreshError(formatError(err));
    } finally {
      setRefreshing(false);
    }
  }

  function addCustomModels(raw = newModelId) {
    const ids = parseBulkModelIds(raw);
    if (ids.length === 0) return;
    onUpdateProvider((current) =>
      applyRegistryDefaultsToProvider({
        ...current,
        models: mergeProviderModelLists(current.models, ids)
      })
    );
    setNewModelId("");
  }

  function toggleModelEnabled(model: string) {
    onUpdateProvider((current) => {
      const exists = current.models.includes(model);
      if (exists && current.models.length <= 1) return current;
      const nextModels = exists
        ? current.models.filter((item) => item !== model)
        : mergeProviderModelLists(current.models, [model]);
      const updated = { ...current, models: nextModels };
      return exists ? updated : applyRegistryDefaultsToProvider(updated);
    });
  }

  function commitName() {
    const trimmed = draft.name.trim();
    if (!trimmed || trimmed === provider.name) {
      setDraft((cur) => ({ ...cur, name: provider.name }));
      return;
    }
    if (isProviderNameDuplicate(otherProviders, trimmed)) {
      setSaveError(t("Provider name already exists."));
      setDraft((cur) => ({ ...cur, name: provider.name }));
      return;
    }
    setSaveError("");
    if (onRenameProvider) {
      onRenameProvider(trimmed);
    } else {
      onUpdateProvider((cur) => ({ ...cur, name: trimmed }));
    }
  }

  function saveConnectionSettings() {
    setSaveError("");
    const baseUrl = normalizeProviderBaseUrl(draft.baseUrl.trim()) || draft.baseUrl.trim();
    if (!baseUrl) {
      setSaveError(t("API endpoint is required."));
      return;
    }
    const rawCredentials = draft.credentialMode === "pool" ? providerCredentialsFromDraft(draft) : [];
    if (typeof rawCredentials === "string") {
      setSaveError(t(rawCredentials));
      return;
    }
    const credentials = rawCredentials;
    const primaryKey = draft.credentialMode === "pool"
      ? (credentials.find((c) => c.enabled !== false)?.api_key || credentials[0]?.api_key || "")
      : draft.apiKey.trim();
    if (!primaryKey && !credentials.some(c => c.enabled !== false && c.authRef)) {
      setSaveError(t("API key is required."));
      return;
    }
    if (localClaude) {
      onUpdateProvider(current => ({ ...current, credentials }));
      notify(t("Saved connection settings"));
      return;
    }
    const keySafety = providerApiKeySafetyIssue({ apiKey: primaryKey, baseUrl, name: provider.name, presetId: draft.presetId });
    if (keySafety) {
      setSaveError(keySafety.message);
      return;
    }
    const identitySafety = providerIdentitySafetyIssue({ baseUrl, name: provider.name, presetId: draft.presetId });
    if (identitySafety) {
      setSaveError(identitySafety.message);
      return;
    }
    onUpdateProvider((current) => {
      const next = { ...current, api_base_url: baseUrl, api_key: primaryKey,
        capabilities: rebaseProviderCapabilities(getProviderPresets(), current.capabilities, providerBaseUrl(current), baseUrl),
        credentials: credentials.length > 0 ? credentials : undefined };
      delete next.baseUrl;
      delete next.baseurl;
      delete next.apiKey;
      delete next.apikey;
      return next;
    });
    notify(t("Saved connection settings"));
  }

  function saveUsageSettings() {
    setSaveError("");
    const account = parseProviderAccountDraft(draft);
    if (typeof account === "string") {
      setSaveError(t(account));
      return;
    }
    const baseUrl = providerBaseUrl(provider);
    const primaryKey = providerConnectivityApiKeyFromDraft(draft);
    const safety = providerAccountApiKeySafetyIssue(account, {
      apiKey: primaryKey,
      baseUrl,
      providerName: provider.name,
      providerPresetId: draft.presetId
    });
    if (safety) {
      setSaveError(safety.message);
      return;
    }
    onUpdateProvider((current) => ({
      ...current,
      account: account?.enabled ? account : undefined
    }));
    notify(t("Saved usage settings"));
  }

  function saveAdvancedSettings() {
    setSaveError("");
    const extraBody = parseProviderExtraJsonDraft(draft.extraBodyText, "extraBody");
    if (typeof extraBody === "string") {
      setSaveError(t(extraBody));
      return;
    }
    const extraHeaders = parseProviderExtraJsonDraft(draft.extraHeadersText, "extraHeaders");
    if (typeof extraHeaders === "string") {
      setSaveError(t(extraHeaders));
      return;
    }
    const protocols = uniqueProviderProtocols(
      draft.selectedProtocols.length > 0 ? draft.selectedProtocols : [draft.protocol]
    );
    // Editing request JSON must not turn detected model protocols into provider-wide defaults.
    const defaultsChanged = protocols.length !== initialDraft.selectedProtocols.length ||
      protocols.some(protocol => !initialDraft.selectedProtocols.includes(protocol));
    const preserved = (provider.capabilities ?? []).filter(cap =>
      cap.models || !providerProtocolOptions.some(option => option.value === cap.type));

    onUpdateProvider((current) => ({
      ...current,
      responsesTransport: draft.responsesTransport,
      autoFetchModels: draft.autoFetchModels || undefined,
      extraBody,
      extraHeaders,
      forwardThinkingParameters: draft.forwardThinkingParameters,
      supportsDeferredTools: draft.supportsDeferredTools ? undefined : false,
      ...(defaultsChanged ? {
        capabilities: [...providerCapabilitiesForProtocols(providerBaseUrl(current), protocols, undefined,
          current.capabilities?.filter(cap => !cap.models)), ...preserved],
        protocolDetectionMode: "manual" as const,
        type: protocols[0] ?? current.type
      } : {})
    }));
    notify(t("Saved advanced settings"));
  }

  async function runConnectionTest() {
    if (testing || !window.miwu?.checkProviderConnectivity) return;
    const baseUrl = normalizeProviderBaseUrl(draft.baseUrl.trim()) || providerBaseUrl(provider);
    const apiKey = providerConnectivityApiKeyFromDraft(draft) || providerApiKey(provider);
    const model = provider.models[0];
    if (!baseUrl || !apiKey || !model) return;
    const extraHeaders = draft.extraHeadersText === initialDraft.extraHeadersText
      ? provider.extraHeaders
      : parseProviderExtraJsonDraft(draft.extraHeadersText, "extraHeaders");
    if (typeof extraHeaders === "string") {
      setTestResult({ ok: false, message: t(extraHeaders) });
      return;
    }
    setTesting(true);
    setTestResult(undefined);
    try {
      const protocols = uniqueProviderProtocols(
        draft.selectedProtocols.length > 0 ? draft.selectedProtocols : [draft.protocol]
      );
      const transport = modelResponsesTransport({ ...provider, responsesTransport: draft.responsesTransport }, model);
      const report = await window.miwu.checkProviderConnectivity({
        apiKey,
        candidates: providerProbeCandidates({ baseUrl, model,
          capabilities: rebaseProviderCapabilities(getProviderPresets(), provider.capabilities, providerBaseUrl(provider), baseUrl) }),
        extraHeaders,
        extraBody: provider.extraBody,
        providerPlugins: providerConnectivityProviderPlugins(draft, providerPlugins, provider),
        forceRefresh: true,
        models: [model],
        checkCodexWs: socketProbeMode(transport),
        protocols: transport === "websocket" ? providerModelEffectiveProtocols(provider, model).protocols : protocols
      });
      const result = manualTestResult(report.results[0]?.protocols ?? [], transport);
      setTestResult(
        result?.supported
          ? { ok: true, message: `${t("Connection verified")} (${model})` }
          : { ok: false, message: result?.message || t("Connection check failed") }
      );
    } catch (err) {
      setTestResult({ ok: false, message: formatError(err) });
    } finally {
      setTesting(false);
    }
  }

  const tabs: Array<{ id: ProviderInspectorTab; label: string }> = [
    { id: "models", label: `${t("Models")} (${provider.models.length})` },
    { id: "connection", label: t("Connection") }
  ];
  if (!localClaude) tabs.push({ id: "usage", label: t("Usage") }, { id: "advanced", label: t("Advanced") });
  const activeTab = tabs.some(item => item.id === tab) ? tab : "models";

  return (
    <InspectorDrawer label={provider.name} onClose={close}>
      {confirmation}
      <header className={cn(drawerHeader, "flex items-center justify-between gap-2")}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <ProviderAvatar className="h-7 w-7 shrink-0" provider={provider} />
          <div className="min-w-0 flex-1">
            <Input
              aria-label={t("Name")}
              className="h-7 border-transparent bg-transparent px-1.5 text-[13px] font-semibold shadow-none hover:border-border focus-visible:border-input focus-visible:bg-background"
              onBlur={commitName}
              onChange={(e) => setDraft((cur) => ({ ...cur, name: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              value={draft.name}
            />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onSetEnabled ? (
            <Toggle
              ariaLabel={`${t(enabled ? "Disable provider" : "Enable provider")} ${provider.name}`}
              checked={enabled}
              onChange={onSetEnabled}
            />
          ) : null}
          {!localClaude && <Button
            aria-label={t("Share recipe")}
            onClick={() => {
              try {
                void copyTextToClipboard(encodeProviderRecipeLink(provider));
              } catch (error) {
                notify(error instanceof Error ? error.message : String(error));
                return;
              }
              notify(t("Copied secret-free recipe link (no API key included)"));
            }}
            size="iconSm"
            title={t("Share secret-free recipe link")}
            type="button"
            variant="ghost"
          >
            <Share2 className="h-3.5 w-3.5" />
          </Button>}
          <Button
            aria-label={t("Delete")}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={onRemove}
            size="iconSm"
            title={t("Delete")}
            type="button"
            variant="ghost"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button aria-label={t("Close")} onClick={close} size="iconSm" type="button" variant="ghost">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      <DrawerTabs
        label={t("Details")}
        tabs={tabs}
        value={activeTab}
        onChange={next => {
          setTab(next);
          setSaveError("");
        }}
      />

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {activeTab === "models" ? (
          <>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="h-8 pl-8 text-[12px]"
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder={t("Search models...")}
                  value={modelSearch}
                />
              </div>
              {!localClaude && <Button
                disabled={refreshing}
                onClick={() => void refreshCatalog()}
                size="iconSm"
                title={t("Refresh provider models")}
                type="button"
                variant="outline"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              </Button>}
            </div>

            <div className="flex items-center gap-1.5">
              <Input
                className="h-8 flex-1 font-mono text-[11.5px]"
                onChange={(e) => setNewModelId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustomModels();
                  }
                }}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (/[\r\n,]/.test(pasted)) {
                    e.preventDefault();
                    addCustomModels(pasted);
                  }
                }}
                placeholder={t("Add model ID (Enter or paste list)...")}
                value={newModelId}
              />
              <Button disabled={!newModelId.trim()} onClick={() => addCustomModels()} size="sm" type="button" variant="outline">
                <Plus className="h-3.5 w-3.5" />
                {t("Add")}
              </Button>
            </div>

            {discoveredModels.length > 0 ? (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1">
                  <Button unstyled
                    className={cn("rounded px-2 py-0.5 font-medium", modelFilterMode === "all" ? "bg-foreground text-background" : "bg-muted text-muted-foreground")}
                    onClick={() => setModelFilterMode("all")}
                    type="button"
                  >
                    {t("All")} ({allModels.length})
                  </Button>
                  <Button unstyled
                    className={cn("rounded px-2 py-0.5 font-medium", modelFilterMode === "enabled" ? "bg-foreground text-background" : "bg-muted text-muted-foreground")}
                    onClick={() => setModelFilterMode("enabled")}
                    type="button"
                  >
                    {t("Enabled")} ({provider.models.length})
                  </Button>
                </div>
              </div>
            ) : null}

            {refreshError ? (
              <div className="text-[11px] text-warning">{refreshError}</div>
            ) : null}

            <div className="space-y-1">
              {filteredModels.map((model) => {
                const isModelEnabled = provider.models.includes(model);
                const customized = isModelEnabled && hasProviderModelCustomizations(provider, model);
                const diag = diagnosticsByKey.get(`${provider.name}/${model}`);
                const { protocols } = providerModelEffectiveProtocols(provider, model);
                const transport = modelResponsesTransport(provider, model);

                return (
                  <div
                    className={cn(
                      "flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[12px]",
                      isModelEnabled ? "bg-background" : "border-border/50 bg-muted/20 opacity-75"
                    )}
                    key={model}
                  >
                    <Checkbox checked={isModelEnabled} onCheckedChange={() => toggleModelEnabled(model)} />
                    <Button unstyled
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left disabled:cursor-default"
                      disabled={!isModelEnabled}
                      onClick={() => onSelectModel(model)}
                      type="button"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-[11.5px] font-medium text-foreground" title={model}>
                            {providerModelDisplayName(provider, model)}
                          </span>
                          {customized ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /> : null}
                          {diag ? <AlertTriangle className="h-3 w-3 shrink-0 text-warning" /> : null}
                        </div>
                        {isModelEnabled ? (
                          <div className="text-[10px] text-muted-foreground">
                            {protocols.map(protocol => protocol === "openai_responses" && transport === "websocket"
                              ? "Codex WS" : protocol === "openai_responses" && transport === "both"
                                ? "Resp · Codex WS" : shortProtocolBadgeLabel(protocol)).join(" · ")}
                          </div>
                        ) : null}
                      </div>
                      {isModelEnabled ? <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : null}
                    </Button>
                  </div>
                );
              })}
            </div>
          </>
        ) : activeTab === "connection" ? (
          <div className="space-y-3">
            {localClaude ? (
              <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs leading-5">
                <div className="font-medium">Claude Code · miwu</div>
                <div className="text-muted-foreground">{zh
                  ? "通过本机 miwu 网关调度。请前往「扩展 → 多账号调度 → 账号管理」添加账号或查询额度。"
                  : "Uses the local miwu gateway. Add accounts or check usage in Extensions → Account scheduler → Account management."}</div>
              </div>
            ) : <>
              <Field label={t("API endpoint")}>
                <Input
                  className="font-mono text-[12px]"
                  onChange={(e) => setDraft((cur) => ({ ...cur, baseUrl: e.target.value }))}
                  value={draft.baseUrl}
                />
              </Field>

              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-foreground">
                  {draft.credentialMode === "pool" ? t("API key pool") : t("API key")}
                </span>
                <Button unstyled
                  className="text-[11px] font-medium text-primary hover:underline"
                  onClick={() =>
                    setDraft((cur) => ({
                      ...cur,
                      credentialMode: cur.credentialMode === "pool" ? "apiKey" : "pool",
                      credentials: cur.credentialMode !== "pool" && cur.credentials.length === 0
                        ? [createProviderCredentialDraft(0)]
                        : cur.credentials
                    }))
                  }
                  type="button"
                >
                  {draft.credentialMode === "pool" ? t("Switch to single key") : t("Use multiple keys (Key pool)")}
                </Button>
              </div>
            </>}

            {!localClaude && draft.credentialMode === "apiKey" ? (
              <div className="relative">
                <Input
                  aria-label={t("API key")}
                  className="pr-9 font-mono text-[12px]"
                  onChange={(e) => setDraft((cur) => ({ ...cur, apiKey: e.target.value }))}
                  type={showKey ? "text" : "password"}
                  value={draft.apiKey}
                />
                <Button unstyled
                  aria-label={showKey ? t("Hide API key") : t("Show API key")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowKey((v) => !v)}
                  type="button"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            ) : (
              <ProviderCredentialSettings
                draft={draft}
                managed={localClaude}
                onChange={(patch) => setDraft((cur) => ({ ...cur, ...patch }))}
              />
            )}

            {testResult ? (
              <div
                className={cn(
                  "flex items-center gap-2 rounded-md border px-2.5 py-2 text-[11.5px]",
                  testResult.ok
                    ? "border-success/25 bg-success/10 text-success"
                    : "border-warning/25 bg-warning/10 text-warning"
                )}
              >
                {testResult.ok ? <Check className="h-3.5 w-3.5 shrink-0" /> : <CircleAlert className="h-3.5 w-3.5 shrink-0" />}
                <span className="min-w-0 flex-1 truncate">{testResult.message}</span>
              </div>
            ) : null}

            {saveError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11.5px] text-destructive" role="alert">
                {saveError}
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-2 pt-1">
              {!localClaude && <Button disabled={testing} onClick={() => void runConnectionTest()} size="sm" type="button" variant="outline">
                {testing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                {t("Test connection")}
              </Button>}
              <Button onClick={saveConnectionSettings} size="sm" type="button">
                <Check className="h-3.5 w-3.5" />
                {t("Save")}
              </Button>
            </div>
          </div>
        ) : activeTab === "usage" ? (
          <div className="space-y-3">
            <ProviderUsageSettings
              customEndpoint={draft.presetId === customProviderPresetId}
              draft={draft}
              onChange={(patch) => setDraft((cur) => ({ ...cur, ...patch }))}
            />
            {saveError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11.5px] text-destructive" role="alert">
                {saveError}
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button onClick={saveUsageSettings} size="sm" type="button">
                <Check className="h-3.5 w-3.5" />
                {t("Save")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {t("Provider-wide defaults (inherited by models)")}
              </div>
              <label className="flex items-center justify-between gap-2 text-[12px]">
                <span>{t("Deferred tool loading")}</span>
                <Switch
                  checked={draft.supportsDeferredTools}
                  onCheckedChange={(supportsDeferredTools) => {
                    setDraft((cur) => ({ ...cur, supportsDeferredTools }));
                    onUpdateProvider((cur) => ({ ...cur, supportsDeferredTools: supportsDeferredTools ? undefined : false }));
                  }}
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-[12px]">
                <span>{t("Forward thinking parameters")}</span>
                <Switch
                  checked={draft.forwardThinkingParameters === true}
                  onCheckedChange={(checked) => {
                    setDraft((cur) => ({ ...cur, forwardThinkingParameters: checked ? true : undefined }));
                    onUpdateProvider((cur) => ({ ...cur, forwardThinkingParameters: checked ? true : undefined }));
                  }}
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-[12px]">
                <span>{t("Auto fetch latest models")}</span>
                <Switch
                  checked={draft.autoFetchModels}
                  onCheckedChange={(autoFetchModels) => {
                    setDraft((cur) => ({ ...cur, autoFetchModels }));
                    onUpdateProvider((cur) => ({ ...cur, autoFetchModels: autoFetchModels || undefined }));
                  }}
                />
              </label>
            </div>

            <div className="space-y-1.5 rounded-lg border bg-muted/20 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {t("Default protocols")}
              </div>
              <ManualProtocols protocols={draft.selectedProtocols} transport={draft.responsesTransport}
                onChange={(selectedProtocols, responsesTransport) => {
                  setDraft(cur => ({ ...cur, selectedProtocols, responsesTransport }));
                  setTestResult(undefined);
                }} />
            </div>

            <Field label={t("Extra request body")}>
              <Textarea
                className="min-h-[82px] font-mono text-[11px]"
                onChange={(e) => setDraft((cur) => ({ ...cur, extraBodyText: e.target.value }))}
                placeholder={`{\n  "default": { "reasoning_effort": "high" }\n}`}
                value={draft.extraBodyText}
              />
            </Field>
            <Field label={t("Extra request headers")}>
              <Textarea
                className="min-h-[64px] font-mono text-[11px]"
                onChange={(e) => setDraft((cur) => ({ ...cur, extraHeadersText: e.target.value }))}
                placeholder={`{\n  "x-tenant": "acme"\n}`}
                value={draft.extraHeadersText}
              />
            </Field>

            {saveError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11.5px] text-destructive" role="alert">
                {saveError}
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-2 border-t pt-3">
              <Button className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onRemove} size="sm" type="button" variant="ghost">
                <Trash2 className="h-3.5 w-3.5" />
                {t("Delete")}
              </Button>
              <Button onClick={saveAdvancedSettings} size="sm" type="button">
                <Check className="h-3.5 w-3.5" />
                {t("Save")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </InspectorDrawer>
  );
}
