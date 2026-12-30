import { AccountProxyPanel, AccountProxyProvider } from "../account-proxy";
import { AccountGroupsPanel } from "../account-groups";
import { AccountFolderPicker } from "../account-folder";
import { SchedulerAccounts } from "../scheduler-accounts";
import { ProfileScopePicker } from "../profile-scope";
import { GlobalProfileFiles } from "../profiles";
import { catalogScope, catalogClient } from "@miwu/core/contracts/agent-catalog";
import { fixedProfileSurface, parseProfileAgent } from "@miwu/core/contracts/app";
import { schedulerModelOptions } from "@miwu/core/contracts/account-scheduler";
import { poolClient } from "@miwu/core/contracts/account-pools";
import type { AgentAppPaths, AppConfig, ProfileConfig, ProfileSurface } from "@miwu/core/contracts/app";
import { ArrowLeft, Check, LoaderCircle, Plus, Search, X } from "lucide-react";
import {
  AgentLogo,
  Badge,
  Button,
  cn,
  createProfileDraft,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  isGatewayProviderEnabled,
  profileAgentLabel,
  profileAgentOptions,
  profileConfigFromDraft,
  profileDraftWithDetectedAppPath,
  profileModelMatchesQuery,
  profileModelOptionDisplayName,
  profileModelProviderOptions,
  useAppText,
  useMemo,
  useState,
  type ProfileAgentOption
} from "../../shared/index";
import { ProviderAvatar } from "../provider-avatar";
import { ConnectProviderPanel, type QuickConnectProviderResult } from "./connect-provider-sheet";

export type QuickConnectAgentSelection = {
  agent: ProfileConfig["agent"];
  model: string;
  name?: string;
  scope?: ProfileConfig["scope"];
};

export function detectedInstalledAgents(appInfo?: AgentAppPaths): Set<ProfileConfig["agent"]> {
  const detected = new Set<ProfileConfig["agent"]>();
  if (!appInfo) return detected;
  if (appInfo.antigravityAppPath?.trim()) detected.add("antigravity");
  if (appInfo.chatgptAppPath?.trim()) detected.add("codex");
  if (appInfo.opencodeAppPath?.trim()) detected.add("opencode");
  if (appInfo.workbuddyAppPath?.trim()) detected.add("workbuddy");
  return detected;
}

export function agentSupportedSurfaceBadges(agent: ProfileConfig["agent"]): string[] {
  const surface = fixedProfileSurface(agent);
  return surface === "app" ? ["App"] : surface === "cli" ? ["CLI"] : ["CLI", "App"];
}

export function optimalSurfaceForAgent(agent: ProfileConfig["agent"]): ProfileSurface {
  return fixedProfileSurface(agent) ?? "auto";
}

export function filterAgentOptions(options: ProfileAgentOption[], query: string) {
  const normalized = query.trim().toLowerCase();
  const exact = normalized ? parseProfileAgent(normalized) : undefined;
  return options.filter(({ label, value }) => {
    // Hide redundant choices here while preserving existing profile IDs.
    if (value === "workbuddy-ai" || value === "claude-desktop") return false;
    if (!normalized) return true;
    if (value === "workbuddy" && exact === "workbuddy-ai") return true;
    if (value === "claude-code" && exact === "claude-desktop") return true;
    const client = catalogClient(value);
    return value === exact || [label, value, client?.command, ...(client?.aliases ?? [])]
      .some(name => name?.toLowerCase().includes(normalized));
  });
}

export function uniqueQuickAgentName(
  agent: ProfileConfig["agent"],
  existingProfiles: ProfileConfig[]
): string {
  const base = profileAgentLabel(agent);
  const used = new Set(existingProfiles.map((p) => p.name.trim().toLowerCase()).filter(Boolean));
  if (!used.has(base.toLowerCase())) return base;
  let suffix = 2;
  while (used.has(`${base} ${suffix}`.toLowerCase())) suffix += 1;
  return `${base} ${suffix}`;
}

export function buildQuickAgentProfile(
  agent: ProfileConfig["agent"],
  config: AppConfig,
  appInfo?: AgentAppPaths,
  options?: {
    existingProfile?: ProfileConfig;
    scope?: ProfileConfig["scope"];
    model?: string;
    name?: string;
  }
): ProfileConfig {
  const existingProfile = options?.existingProfile;
  const name = options?.name?.trim() || existingProfile?.name || uniqueQuickAgentName(agent, config.profile.profiles);
  const model = agent === "claude-design" ? "" : (options?.model?.trim() ?? "");
  const baseDraft = createProfileDraft(agent, name);
  const draft = profileDraftWithDetectedAppPath(
    {
      ...baseDraft,
      model,
      scope: options?.scope ?? existingProfile?.scope ?? baseDraft.scope,
      surface: optimalSurfaceForAgent(agent)
    },
    appInfo ?? {}
  );
  return profileConfigFromDraft(draft, config.profile.profiles, existingProfile, config.botConfigs);
}

export function ConnectAgentPicker({
  agentOptions = profileAgentOptions,
  appInfo,
  config,
  error,
  onConnectProvider,
  onSelectAgent
}: {
  agentOptions?: ProfileAgentOption[];
  appInfo?: AgentAppPaths & { platform?: string; desktop?: boolean };
  config: AppConfig;
  error?: string;
  onConnectProvider?: (result: QuickConnectProviderResult) => Promise<boolean>;
  onSelectAgent: (selection: QuickConnectAgentSelection) => Promise<boolean> | boolean | void;
}) {
  const t = useAppText();
  const [step, setStep] = useState<"agent" | "model" | "new-provider">("agent");
  const [authOnly, setAuthOnly] = useState(false);
  const [agentQuery, setAgentQuery] = useState("");
  const [selectedAgent, setSelectedAgent] = useState<ProfileConfig["agent"]>();
  const [scope, setScope] = useState<NonNullable<ProfileConfig["scope"]>>("miwu");
  const [agentName, setAgentName] = useState("");
  const [selectedProviderName, setSelectedProviderName] = useState("");
  const [selectedModel, setSelectedModel] = useState("");
  const [modelQuery, setModelQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const installed = useMemo(() => detectedInstalledAgents(appInfo), [appInfo]);
  const orderedOptions = useMemo(() => {
    return [...filterAgentOptions(agentOptions, agentQuery)].sort((a, b) => {
      const aInstalled = installed.has(a.value) ? 1 : 0;
      const bInstalled = installed.has(b.value) ? 1 : 0;
      if (aInstalled !== bInstalled) return bInstalled - aInstalled;
      return 0;
    });
  }, [agentOptions, installed, agentQuery]);

  const enabledProviders = useMemo(
    () => config.Providers.filter((p) => isGatewayProviderEnabled(p) && p.name?.trim() && p.models.length > 0),
    [config.Providers]
  );

  const providerOptions = useMemo(
    () => profileModelProviderOptions(schedulerModelOptions(config), config.virtualModelProfiles ?? []),
    [config.Providers, config.plugins, config.virtualModelProfiles]
  );

  const providerByName = useMemo(() => {
    const map = new Map<string, AppConfig["Providers"][number]>();
    for (const p of config.Providers) {
      if (p.name?.trim()) map.set(p.name.trim(), p);
    }
    return map;
  }, [config.Providers]);

  const visibleModels = useMemo(() => {
    const rows = providerOptions.flatMap((provider) =>
      provider.models.map((model) => ({
        key: `${provider.name}/${model}`,
        model,
        name: profileModelOptionDisplayName(provider, model),
        provider: provider.name
      }))
    );
    return rows.filter((row) =>
      (!selectedProviderName || row.provider === selectedProviderName) &&
      profileModelMatchesQuery(row.provider, row.model, modelQuery, row.name)
    );
  }, [modelQuery, providerOptions, selectedProviderName]);

  async function submitSelection(agent: ProfileConfig["agent"], model: string, name?: string) {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSelectAgent({ agent, model, name, scope: agent === "claude-design" ? "miwu" : scope });
    } finally {
      setSubmitting(false);
    }
  }

  function handlePickAgentCard(agent: ProfileConfig["agent"]) {
    if (submitting) return;
    if (agent === "claude-design") {
      void submitSelection(agent, "", uniqueQuickAgentName(agent, config.profile.profiles));
      return;
    }
    setAuthOnly(false);
    setScope(catalogScope(agent));
    setSelectedAgent(agent);
    setAgentName(uniqueQuickAgentName(agent, config.profile.profiles));
    setSelectedModel("");
    setModelQuery("");
    setSelectedProviderName("");
    if (providerOptions.length === 0 && onConnectProvider) {
      setStep("new-provider");
    } else {
      setStep("model");
    }
  }

  async function handleInlineProviderConnect(result: QuickConnectProviderResult): Promise<boolean> {
    if (!onConnectProvider) return false;
    const ok = await onConnectProvider(result);
    if (!ok) return false;
    setSelectedProviderName(result.provider.name);
    setModelQuery("");
    if (result.provider.models.length === 1) {
      setSelectedModel(`${result.provider.name}/${result.provider.models[0]}`);
    } else {
      setSelectedModel("");
    }
    setStep("model");
    return true;
  }

  // ==================== STEP 1: PICK AGENT ====================
  if (step === "agent" || !selectedAgent) {
    return (
      <div className="space-y-3.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={t("Search agents")} className="pl-9" placeholder={t("Search agents")}
            type="search" value={agentQuery} onChange={event => setAgentQuery(event.target.value)} />
        </div>
        {!orderedOptions.length && <p className="py-6 text-center text-sm text-muted-foreground">{t("No matching agents")}</p>}
        <div className="grid max-h-[min(54vh,510px)] grid-cols-1 gap-2 overflow-y-auto p-0.5 sm:grid-cols-2">
          {orderedOptions.map(({ label, value }) => {
            const isInstalled = installed.has(value);
            const surfaces = agentSupportedSurfaceBadges(value);

            return (
              <Button unstyled
                aria-label={t(label)}
                className="group relative flex min-h-[64px] w-full min-w-0 items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left transition-all outline-none hover:border-primary/45 hover:bg-muted/35 focus-visible:ring-2 focus-visible:ring-ring/35 disabled:pointer-events-none disabled:opacity-60"
                disabled={submitting}
                key={value}
                onClick={() => handlePickAgentCard(value)}
                type="button"
              >
                <div className="relative shrink-0">
                  <AgentLogo agent={value} className="h-9 w-9 rounded-lg" />
                  {isInstalled ? (
                    <span
                      className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-card bg-success"
                      title={t("Installed on this computer")}
                    />
                  ) : null}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[13px] font-semibold text-foreground">{t(label)}</span>
                    {isInstalled ? (
                      <Badge className="h-4 shrink-0 px-1.5 text-[10px]" variant="success">
                        {t("Installed")}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>{surfaces.map(label => t(label)).join(" · ")}</span>
                  </div>
                </div>
              </Button>
            );
          })}
        </div>

        {error ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive" role="alert">
            {t(error)}
          </div>
        ) : null}
      </div>
    );
  }

  // A client that can launch with another agent's credentials (Pi) must
  // never offer to replace that agent's system login.
  const login = poolClient(selectedAgent)?.login;
  const vendor = login === selectedAgent && !(login === "claude-code" && appInfo?.platform === "darwin")
    ? login : undefined;
  const modePicker = vendor && (
    <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
      {[false, true].map(only => (
        <Button unstyled key={String(only)} type="button" aria-pressed={authOnly === only} disabled={submitting}
          className={cn("rounded-md px-3 py-2 text-xs font-medium", authOnly === only
            ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
          onClick={() => setAuthOnly(only)}>
          {t(only ? "Switch account" : "Gateway & model")}
        </Button>
      ))}
    </div>
  );

  if (authOnly && vendor) {
    return <div className="space-y-3.5">
      {modePicker}
      <div className="flex items-center gap-2">
        <Button aria-label={t("Back")} type="button" size="iconSm" variant="ghost" onClick={() => setStep("agent")}>
          <ArrowLeft className="size-4" />
        </Button>
        <AgentLogo agent={selectedAgent} className="size-6 rounded-md" />
        <strong className="text-sm">{t(profileAgentLabel(selectedAgent))}</strong>
      </div>
      <AccountProxyProvider key={vendor}>
        {appInfo?.desktop !== false ? <AccountFolderPicker vendor={vendor} /> :
          <p className="text-xs text-muted-foreground">{t("Configure automatic account switching in the desktop app.")}</p>}
        <SchedulerAccounts selected={[]} authOnlyVendor={vendor} />
        <AccountProxyPanel vendor={vendor} desktop={appInfo?.desktop !== false} />
        {vendor === "codex" && <AccountGroupsPanel desktop={appInfo?.desktop !== false} />}
      </AccountProxyProvider>
    </div>;
  }

  // ==================== STEP 2B: INLINE ADD NEW PROVIDER ====================
  if (step === "new-provider" && onConnectProvider) {
    const pickerHeader = (
      <div className="flex items-center justify-between gap-2 rounded-xl border bg-muted/20 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            aria-label={t("Back")}
            onClick={() => setStep(providerOptions.length > 0 ? "model" : "agent")}
            size="iconSm"
            type="button"
            variant="ghost"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <AgentLogo agent={selectedAgent} className="h-6 w-6 shrink-0 rounded-md" />
          <div className="min-w-0">
            <div className="truncate text-[12.5px] font-semibold text-foreground">
              {t("Connect a new provider")}
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              {t("After connecting, choose a model for")} {agentName || t(profileAgentLabel(selectedAgent))}
            </div>
          </div>
        </div>
      </div>
    );

    return (
      <ConnectProviderPanel
        onConnect={handleInlineProviderConnect}
        pickerHeader={<>{modePicker}{pickerHeader}</>}
        providerPlugins={config.providerPlugins ?? []}
        providers={schedulerModelOptions(config)}
      />
    );
  }

  // ==================== STEP 2A: PICK PROVIDER & MODEL ====================
  const canSubmit = Boolean(agentName.trim() && selectedModel.trim());

  return (
    <div className="space-y-3.5">
      {modePicker}
      {/* Selected agent header with inline-editable name */}
      <div className="flex items-center gap-2.5 rounded-xl border bg-muted/20 px-3 py-2">
        <Button
          aria-label={t("Back")}
          disabled={submitting}
          onClick={() => setStep("agent")}
          size="iconSm"
          type="button"
          variant="ghost"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <AgentLogo agent={selectedAgent} className="h-7 w-7 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1">
          <Input
            aria-label={t("Profile name")}
            className="h-7 border-transparent bg-transparent px-1.5 text-[13.5px] font-semibold shadow-none hover:border-border focus-visible:border-input focus-visible:bg-background"
            onChange={(e) => setAgentName(e.target.value)}
            value={agentName}
          />
        </div>
        <Badge className="shrink-0 text-[10.5px]" variant="secondary">
          {t("Select model")}
        </Badge>
      </div>

      <ProfileScopePicker agent={selectedAgent} scope={scope} onChange={setScope} />
      {scope === "global" && <GlobalProfileFiles draft={createProfileDraft(selectedAgent, agentName)} />}
      {/* Provider selector strip + inline Add new provider CTA */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-semibold text-muted-foreground">{t("Providers")}</span>
          {onConnectProvider ? (
            <Button
              className="h-7 px-2.5 text-[11.5px]"
              onClick={() => setStep("new-provider")}
              size="sm"
              type="button"
              variant="outline"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("Connect a new provider")}
            </Button>
          ) : null}
        </div>

        {providerOptions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {providerOptions.length > 1 ? (
              <Button unstyled
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors",
                  !selectedProviderName
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
                onClick={() => setSelectedProviderName("")}
                type="button"
              >
                <span>{t("All providers")}</span>
                <span className="text-[10.5px] opacity-75">{providerOptions.length}</span>
              </Button>
            ) : null}
            {providerOptions.map((option) => {
              const active = selectedProviderName === option.name;
              const rawProvider = providerByName.get(option.name);
              return (
                <Button unstyled
                  className={cn(
                    "inline-flex h-8 max-w-[200px] items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors",
                    active
                      ? "border-primary bg-primary/10 text-primary"
                      : "bg-card text-foreground hover:bg-muted/60"
                  )}
                  key={option.name}
                  onClick={() => setSelectedProviderName(active ? "" : option.name)}
                  type="button"
                >
                  {rawProvider ? <ProviderAvatar className="h-4 w-4 shrink-0 rounded" provider={rawProvider} /> : null}
                  <span className="truncate">{option.name}</span>
                  <span className="shrink-0 text-[10.5px] text-muted-foreground">{option.models.length}</span>
                </Button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-muted/20 px-4 py-6 text-center">
            <p className="text-[12.5px] text-muted-foreground">{t("No providers configured yet.")}</p>
            {onConnectProvider ? (
              <Button onClick={() => setStep("new-provider")} size="sm" type="button">
                <Plus className="h-3.5 w-3.5" />
                {t("Connect a new provider")}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {/* Model search & list */}
      {providerOptions.length > 0 ? (
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={t("Search models")}
              autoFocus
              className="h-8.5 pl-8 text-[12.5px]"
              onChange={(e) => setModelQuery(e.target.value)}
              placeholder={t("Search providers or models")}
              value={modelQuery}
            />
          </div>

          <div className="max-h-[240px] space-y-1 overflow-y-auto rounded-xl border bg-muted/15 p-1.5">
            {visibleModels.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-muted-foreground">
                {t("No matching models")}
              </div>
            ) : (
              visibleModels.map((row) => {
                const isSelected = selectedModel === row.key;
                const rawProvider = providerByName.get(row.provider);
                return (
                  <Button unstyled
                    aria-pressed={isSelected}
                    className={cn(
                      "flex w-full min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                      isSelected
                        ? "border-primary/50 bg-primary/10 text-primary"
                        : "border-transparent bg-background/70 text-foreground hover:bg-muted/70"
                    )}
                    key={row.key}
                    onClick={() => setSelectedModel(row.key)}
                    onDoubleClick={() => {
                      if (scope !== "global" && agentName.trim()) {
                        void submitSelection(selectedAgent, row.key, agentName);
                      }
                    }}
                    type="button"
                  >
                    {rawProvider ? (
                      <ProviderAvatar className="h-5 w-5 shrink-0 rounded-sm" provider={rawProvider} />
                    ) : null}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium">{row.name}</span>
                      <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                        {row.provider}{row.name !== row.model ? ` / ${row.model}` : ""}
                      </span>
                    </span>
                    {isSelected ? <Check className="h-4 w-4 shrink-0 text-primary" /> : null}
                  </Button>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive" role="alert">
          {t(error)}
        </div>
      ) : null}

      {/* Footer confirmation */}
      <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
        <div className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground" title={selectedModel}>
          {selectedModel ? `→ ${selectedModel}` : t(enabledProviders.length > 0 ? "Choose a model to bind" : "Add a provider first")}
        </div>
        <Button
          disabled={!canSubmit || submitting}
          onClick={() => void submitSelection(selectedAgent, selectedModel, agentName)}
          type="button"
        >
          {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {t(scope === "global" ? "Confirm global changes and add" : "Add agent")}
        </Button>
      </div>
    </div>
  );
}

export function ConnectAgentDialog({
  agentOptions,
  appInfo,
  config,
  error,
  onClose,
  onConnectProvider,
  onSelectAgent
}: {
  agentOptions?: ProfileAgentOption[];
  appInfo?: AgentAppPaths & { platform?: string; desktop?: boolean };
  config: AppConfig;
  error?: string;
  onClose: () => void;
  onConnectProvider?: (result: QuickConnectProviderResult) => Promise<boolean>;
  onSelectAgent: (selection: QuickConnectAgentSelection) => Promise<boolean> | boolean | void;
}) {
  const t = useAppText();
  const [busy, setBusy] = useState(false);

  async function handleSelect(selection: QuickConnectAgentSelection): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    try {
      const ok = await onSelectAgent(selection);
      if (ok !== false) {
        onClose();
        return true;
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={(open) => !open && !busy && onClose()} open>
      <DialogContent className="max-w-[640px]">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Add agent")}</DialogTitle>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {t("Choose an agent to configure.")}
            </p>
          </div>
          <Button
            aria-label={t("Close dialog")}
            disabled={busy}
            onClick={onClose}
            size="iconSm"
            title={t("Close")}
            type="button"
            variant="ghost"
          >
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>
        <DialogBody>
          <ConnectAgentPicker
            agentOptions={agentOptions}
            appInfo={appInfo}
            config={config}
            error={error}
            onConnectProvider={onConnectProvider}
            onSelectAgent={handleSelect}
          />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
