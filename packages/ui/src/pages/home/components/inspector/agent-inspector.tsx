import { catalogClient, isCatalogAgent } from "@ccr/core/contracts/agent-catalog";
import { fixedProfileSurface } from "@ccr/core/contracts/app";
import { ClientSetup } from "./client-setup";
import { drawerHeader, DrawerTabs, InspectorDrawer } from "../right-drawer";
import { ProfileConnectionDetails } from "../../shared/profile-connections";
import { agentClawEnabled } from "@ccr/core/runtime/features";
import type {
  AppConfig,
  BotGatewaySavedConfig,
  GatewayProviderConfig,
  ProfileConfig,
  VirtualModelProfileConfig
} from "@ccr/core/contracts/app";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  Trash2,
  X
} from "lucide-react";
import {
  agentBindingRoleLabel,
  AgentLogo,
  Badge,
  Button,
  cn,
  createProfileDraftFromProfile,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  hasInvalidCodexRemoteUrl,
  Input,
  isClaudeSettingsDraftValid,
  KeyValueRowsControl,
  normalizeProfileScope,
  normalizeProfileSurface,
  normalizeProviderModelSelector,
  profileConfigFromDraft,
  profileModelProviderOptions,
  profileScopeOptions,
  profileSurfaceOptions,
  resolveProviderModelSelector,
  Toggle,
  translateOptions,
  uniqueStrings,
  useAppText,
  useCallback,
  useEffect,
  useMemo,
  useState,
  validateProfileEnvRows,
  type AddProfileDraft,
  type AgentModelBinding,
  type ModelDiagnostic
} from "../../shared/index";
import type { DragEvent as ReactDragEvent } from "react";
import { AgentSpecificSettings, agentEnvironmentFields } from "./agent-settings";
import { CodexRemoteSettings } from "../codex-remote";
import { ModelMultiSelector, ModelSelector } from "../model-selector";
import { ProviderAvatar } from "../provider-avatar";
import {
  BotGatewaySelectForm,
  ClaudeConfigEditor,
  CodexImageModelField,
  GlobalProfileFiles,
  profileAllowedModelValues,
  profileAppPathLabel,
  profileDraftValidation,
  ProfileLaunchActions,
  type ProfileLaunchProps,
  ProfileRoutingSettings
} from "../profiles";

type AgentInspectorTab = "general" | "routing" | "advanced";

function appPathFromDropEvent(event: ReactDragEvent<HTMLElement>): string {
  const file = event.dataTransfer.files?.[0];
  if (file) {
    const filePath = window.ccr?.getFilePath?.(file) || (file as File & { path?: string }).path;
    if (filePath?.trim()) return filePath.trim();
  }
  const uri = event.dataTransfer.getData("text/uri-list").split(/\r?\n/).find((line) => line.startsWith("file://"));
  if (uri) {
    try {
      return decodeURIComponent(new URL(uri).pathname);
    } catch {
      return "";
    }
  }
  return event.dataTransfer.getData("text/plain").trim();
}

export function AgentInspector({
  allProfiles,
  config,
  bindings,
  botConfigs,
  diagnosticsByKey,
  onClose,
  onCreateBot,
  onProfileAction,
  onRecoverGlobal,
  onRemove,
  onSaveProfile,
  onSelectModel,
  profile,
  profileActionBusy,
  profileRuntimeStatus,
  providers,
  virtualModelProfiles = []
}: ProfileLaunchProps & {
  allProfiles: ProfileConfig[];
  config?: AppConfig;
  bindings: AgentModelBinding[];
  botConfigs: BotGatewaySavedConfig[];
  diagnosticsByKey: Map<string, ModelDiagnostic>;
  onClose: () => void;
  onCreateBot?: () => void;
  onRecoverGlobal?: () => void;
  onRemove?: () => void;
  onSaveProfile: (nextProfile: ProfileConfig) => void;
  onSelectModel: (providerIndex: number, model: string) => void;
  providers: GatewayProviderConfig[];
  virtualModelProfiles?: VirtualModelProfileConfig[];
}) {
  const t = useAppText();
  const [tab, setTab] = useState<AgentInspectorTab>("general");
  const [draft, setDraft] = useState<AddProfileDraft>(() => createProfileDraftFromProfile(profile, botConfigs));
  const [roleSlotsOpen, setRoleSlotsOpen] = useState(
    () => Boolean(profile.opusModel || profile.sonnetModel || profile.haikuModel || profile.fableModel)
  );
  const [restrictAllowedModels, setRestrictAllowedModels] = useState(
    () => (profile.availableModels?.length ?? 0) > 0
  );
  const [pendingGlobalProfile, setPendingGlobalProfile] = useState<string>();
  const [appPathDragActive, setAppPathDragActive] = useState(false);

  useEffect(() => {
    setDraft(createProfileDraftFromProfile(profile, botConfigs));
    setRestrictAllowedModels((profile.availableModels?.length ?? 0) > 0);
  }, [profile, botConfigs]);

  const modelProviderOptions = useMemo(
    () => profileModelProviderOptions(providers, virtualModelProfiles),
    [providers, virtualModelProfiles]
  );
  const allAllowedModelValues = useMemo(
    () => profileAllowedModelValues(modelProviderOptions),
    [modelProviderOptions]
  );
  const availableModelCount = modelProviderOptions.reduce((count, provider) => count + provider.models.length, 0);
  const validation = profileDraftValidation(draft, botConfigs, availableModelCount);
  const primaryBinding = bindings.find((b) => b.role === "primary")
    ?? (profile.model ? resolveProviderModelSelector(profile.model, providers) : undefined);

  const scopeChoices = useMemo(() => {
    const restricted = isCatalogAgent(draft.agent) ||
      draft.agent === "grok" ||
      draft.agent === "kimi" ||
      draft.agent === "pi" ||
      draft.agent === "claude-design" ||
      draft.agent === "antigravity";
    return restricted ? profileScopeOptions.filter((o) => o.value === "ccr") : profileScopeOptions;
  }, [draft.agent]);

  const surfaceChoices = useMemo(() => {
    const surface = fixedProfileSurface(draft.agent);
    return surface ? profileSurfaceOptions.filter(o => o.value === surface) : profileSurfaceOptions;
  }, [draft.agent]);

  const fieldKeys = new Set(agentEnvironmentFields(draft).map(field => field.key)
    .filter(key => Object.hasOwn(profile.env ?? {}, key)));
  const customRows = draft.envRows.filter(row => !fieldKeys.has(row.key.trim()));
  const appPathLabel = profileAppPathLabel(draft.agent);
  const showAppPathField = draft.surface !== "cli" && Boolean(appPathLabel);
  const client = catalogClient(draft.agent);
  const isClaudeDesign = draft.agent === "claude-design";
  const hasAdvancedIssue = Boolean(
    hasInvalidCodexRemoteUrl(draft) || validation.claudeSettings || validation.env || validation.bot || validation.handoff
  );

  function isDraftStructurallyValid(candidate: AddProfileDraft): boolean {
    if (!candidate.name.trim()) return false;
    if (hasInvalidCodexRemoteUrl(candidate)) return false;
    if (!validateProfileEnvRows(candidate.envRows)) return false;
    if (candidate.agent === "claude-code" && !isClaudeSettingsDraftValid(candidate.claudeSettingsText)) return false;
    return true;
  }

  function commitDraft(nextDraft: AddProfileDraft, immediate = true) {
    setDraft(nextDraft);
    if (!immediate) return;
    if (!isDraftStructurallyValid(nextDraft)) return;
    const nextProfile = profileConfigFromDraft(nextDraft, allProfiles, profile, botConfigs);
    onSaveProfile({ ...nextProfile, enabled: profile.enabled });
  }

  function patchDraft(patch: Partial<AddProfileDraft>, immediate = true) {
    commitDraft({ ...draft, ...patch }, immediate);
  }

  const handleAppPathDrop = useCallback((event: ReactDragEvent<HTMLElement>) => {
    if (!showAppPathField) return;
    event.preventDefault();
    event.stopPropagation();
    setAppPathDragActive(false);
    const appPath = appPathFromDropEvent(event);
    if (appPath) {
      patchDraft({ appPath });
    }
  }, [draft, showAppPathField]);

  const tabs: Array<{ id: AgentInspectorTab; label: string; dot?: boolean }> = isClaudeDesign
    ? [{ id: "general", label: t("General") }]
    : [
        { id: "general", label: t("General") },
        { id: "routing", label: t("Routing & features") },
        { id: "advanced", label: t("Advanced"), dot: hasAdvancedIssue }
      ];

  return (
    <InspectorDrawer label={profile.name} onClose={onClose}>
      <header className={cn(drawerHeader, "flex items-center justify-between gap-2")}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <AgentLogo agent={profile.agent} className="h-7 w-7 shrink-0" />
          <div className="min-w-0 flex-1">
            <Input
              aria-label={t("Profile name")}
              className="h-7 border-transparent bg-transparent px-1.5 text-[13px] font-semibold shadow-none hover:border-border focus-visible:border-input focus-visible:bg-background"
              onBlur={() => commitDraft(draft, true)}
              onChange={(e) => setDraft((cur) => ({ ...cur, name: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
              value={draft.name}
            />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <ProfileLaunchActions
            onProfileAction={onProfileAction}
            placement="header"
            profile={profile}
            profileActionBusy={profileActionBusy}
            profileRuntimeStatus={profileRuntimeStatus}
          />
          <Toggle
            ariaLabel={t(profile.enabled ? "Disable" : "Enable")}
            checked={profile.enabled}
            onChange={(enabled) => onSaveProfile({ ...profile, enabled })}
          />
          {onRemove ? (
            <Button
              aria-label={t("Remove profile")}
              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              onClick={onRemove}
              size="iconSm"
              title={t("Remove profile")}
              type="button"
              variant="ghost"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          ) : null}
          <Button aria-label={t("Close")} onClick={onClose} size="iconSm" type="button" variant="ghost">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      {/* Tabs */}
      {tabs.length > 1 ? (
        <DrawerTabs label={t("Details")} tabs={tabs} value={tab} onChange={setTab} />
      ) : null}

      <div
        className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4"
        onDragLeave={showAppPathField ? () => setAppPathDragActive(false) : undefined}
        onDragOver={showAppPathField ? (e) => { e.preventDefault(); setAppPathDragActive(true); } : undefined}
        onDrop={showAppPathField ? handleAppPathDrop : undefined}
      >
        {tab === "general" ? (
          <>
            <ProfileConnectionDetails id={profile.id} />
            {config && client?.mode === "managed" && <ClientSetup profile={profile} />}
            {/* Primary model */}
            {!isClaudeDesign ? (
              <section className="space-y-2.5 rounded-lg border bg-muted/15 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-foreground">{t("Default model")}</span>
                  {primaryBinding ? (
                    <Button
                      className="h-6 gap-1 px-2 text-[11px]"
                      onClick={() => onSelectModel(primaryBinding.providerIndex, primaryBinding.model)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      {t("Tune model")}
                    </Button>
                  ) : null}
                </div>
                <ModelSelector
                  onChange={(model) => patchDraft({ model })}
                  placeholder={t("Select default model")}
                  providers={providers}
                  value={draft.model}
                  virtualModelProfiles={virtualModelProfiles}
                />
                {primaryBinding && diagnosticsByKey.get(`${primaryBinding.providerName}/${primaryBinding.model}`) ? (
                  <button
                    className="flex w-full items-center gap-2 rounded-md border border-warning/25 bg-warning/10 px-2.5 py-1.5 text-left text-[11px] text-warning hover:bg-warning/15"
                    onClick={() => onSelectModel(primaryBinding.providerIndex, primaryBinding.model)}
                    type="button"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {t(diagnosticsByKey.get(`${primaryBinding.providerName}/${primaryBinding.model}`)!.summary)}
                    </span>
                    <span className="shrink-0 font-semibold">{t("Fix")} →</span>
                  </button>
                ) : null}

                {/* Collapsible Claude Code role slots */}
                {draft.agent === "claude-code" ? (
                  <div className="border-t border-border/60 pt-2">
                    <button
                      className="flex w-full items-center justify-between text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
                      onClick={() => setRoleSlotsOpen((v) => !v)}
                      type="button"
                    >
                      <span>{t("Model slot overrides (Opus / Sonnet / Haiku / Fable)")}</span>
                      {roleSlotsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    </button>
                    {roleSlotsOpen ? (
                      <div className="mt-2.5 space-y-2">
                        <Field label={t("Opus model")}>
                          <ModelSelector
                            onChange={(opusModel) => patchDraft({ opusModel })}
                            placeholder={t("Keep Claude Code default")}
                            providers={providers}
                            value={draft.opusModel}
                            virtualModelProfiles={virtualModelProfiles}
                          />
                        </Field>
                        <Field label={t("Sonnet model")}>
                          <ModelSelector
                            onChange={(sonnetModel) => patchDraft({ sonnetModel })}
                            placeholder={t("Keep Claude Code default")}
                            providers={providers}
                            value={draft.sonnetModel}
                            virtualModelProfiles={virtualModelProfiles}
                          />
                        </Field>
                        <Field label={t("Haiku model")}>
                          <ModelSelector
                            onChange={(haikuModel) => patchDraft({ haikuModel, smallFastModel: haikuModel })}
                            placeholder={t("Keep Claude Code default")}
                            providers={providers}
                            value={draft.haikuModel}
                            virtualModelProfiles={virtualModelProfiles}
                          />
                        </Field>
                        <Field label={t("Fable model")}>
                          <ModelSelector
                            onChange={(fableModel) => patchDraft({ fableModel })}
                            placeholder={t("Keep Claude Code default")}
                            providers={providers}
                            value={draft.fableModel}
                            virtualModelProfiles={virtualModelProfiles}
                          />
                        </Field>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* Scope & Surface segmented controls (only when >1 option exists) */}
            {scopeChoices.length > 1 ? (
              <section className="space-y-2 rounded-lg border bg-muted/15 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-foreground">{t("Effect scope")}</span>
                  {draft.scope === "global" && ["claude-code", "codex"].includes(draft.agent) && onRecoverGlobal ? (
                    <Button className="h-6 px-2 text-[11px]" disabled={!!profileActionBusy} onClick={onRecoverGlobal} size="sm" type="button" variant="ghost">
                      {t("Restore original settings")}
                    </Button>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-lg border bg-background p-0.5">
                  {translateOptions(scopeChoices, t).map((option) => (
                    <button
                      className={cn(
                        "rounded-md px-2.5 py-1.5 text-[11.5px] font-medium transition-colors",
                        draft.scope === option.value
                          ? "bg-primary/12 text-primary shadow-keycap"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                      key={option.value}
                      aria-pressed={draft.scope === option.value}
                      onClick={() => {
                        const scope = normalizeProfileScope(option.value);
                        if (scope === draft.scope) return;
                        if (scope === "global") setPendingGlobalProfile(profile.id);
                        else patchDraft({ scope });
                      }}
                      type="button"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {pendingGlobalProfile === profile.id && draft.scope !== "global" ? (
                  <Dialog onOpenChange={open => !open && setPendingGlobalProfile(undefined)}>
                    <DialogContent size="md">
                      <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                          <AlertTriangle className="size-4 text-warning" />
                          {t("Overwrite global settings?")}
                        </DialogTitle>
                      </DialogHeader>
                      <DialogBody className="space-y-3">
                        <p className="text-[13px] leading-relaxed">
                          {t("Switching to System default will overwrite the client’s global settings. This also affects launches outside miwu.")}
                        </p>
                        <GlobalProfileFiles draft={draft} />
                      </DialogBody>
                      <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setPendingGlobalProfile(undefined)}>
                          {t("Cancel")}
                        </Button>
                        <Button type="button" variant="destructive" onClick={() => {
                          setPendingGlobalProfile(undefined);
                          patchDraft({ scope: "global" });
                        }}>
                          {t("Confirm overwrite")}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                ) : null}
                {draft.scope === "global" ? <GlobalProfileFiles draft={draft} /> : null}
              </section>
            ) : null}

            {surfaceChoices.length > 1 ? (
              <section className="space-y-2 rounded-lg border bg-muted/15 p-3">
                <div className="text-[11.5px] font-semibold text-foreground">{t("Entry mode")}</div>
                <div className="grid grid-cols-3 gap-1 rounded-lg border bg-background p-0.5">
                  {translateOptions(surfaceChoices, t).map((option) => (
                    <button
                      className={cn(
                        "rounded-md px-2 py-1.5 text-[11.5px] font-medium transition-colors",
                        draft.surface === option.value
                          ? "bg-primary/12 text-primary shadow-keycap"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                      key={option.value}
                      onClick={() => {
                        const nextSurface = normalizeProfileSurface(option.value);
                        patchDraft(
                          nextSurface === "cli"
                            ? { botConfigId: "", botConfigured: true, botEnabled: false, surface: nextSurface }
                            : { surface: nextSurface }
                        );
                      }}
                      type="button"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Allowed model list */}
            {!isClaudeDesign ? (
              <section className="space-y-2 rounded-lg border bg-muted/15 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-foreground">{t("Allowed model list")}</span>
                  <Toggle
                    checked={restrictAllowedModels}
                    onChange={(checked) => {
                      setRestrictAllowedModels(checked);
                      if (!checked) {
                        patchDraft({ availableModels: [] });
                      } else if (draft.availableModels.length === 0 && draft.model.trim()) {
                        patchDraft({ availableModels: [normalizeProviderModelSelector(draft.model)] });
                      }
                    }}
                  />
                </div>
                {restrictAllowedModels ? (
                  <ModelMultiSelector
                    hasExplicitSelection={draft.availableModels.length > 0}
                    onChange={(availableModels) => {
                      const nextAvailable = uniqueStrings(availableModels.map(normalizeProviderModelSelector).filter(Boolean));
                      patchDraft({
                        availableModels: nextAvailable,
                        model: nextAvailable.length === 0 || nextAvailable.includes(draft.model) ? draft.model : nextAvailable[0] ?? ""
                      });
                    }}
                    providers={providers}
                    requiredValues={draft.model.trim() ? [draft.model] : []}
                    value={draft.availableModels.length > 0 ? draft.availableModels : allAllowedModelValues}
                    virtualModelProfiles={virtualModelProfiles}
                  />
                ) : (
                  <p className="text-[11px] text-muted-foreground">{t("All configured models are allowed for this profile.")}</p>
                )}
              </section>
            ) : null}

            {/* Bound models summary */}
            {bindings.length > 0 ? (
              <section className="space-y-2 rounded-lg border bg-muted/15 p-3">
                <div className="text-[11.5px] font-semibold text-foreground">
                  {t("Bound models")} ({bindings.length})
                </div>
                <div className="space-y-1.5">
                  {bindings.map((binding, idx) => {
                    const boundProvider = providers[binding.providerIndex];
                    return (
                      <button
                        className="flex w-full min-w-0 items-center gap-1.5 rounded-md border bg-background px-2 py-1.5 text-left text-[11px] transition-colors hover:border-primary/45"
                        key={`${binding.providerIndex}-${binding.model}-${binding.role}-${idx}`}
                        onClick={() => onSelectModel(binding.providerIndex, binding.model)}
                        type="button"
                      >
                        <Badge className="shrink-0 text-[9.5px]" variant="outline">{t(agentBindingRoleLabel(binding.role))}</Badge>
                        {boundProvider ? <ProviderAvatar className="h-4 w-4 rounded" provider={boundProvider} /> : null}
                        <span className="shrink-0 font-semibold text-foreground">{binding.providerName}</span>
                        <span className="text-muted-foreground">/</span>
                        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={binding.model}>{binding.model}</span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {showAppPathField && appPathLabel ? (
              <section className="space-y-1.5 rounded-lg border bg-muted/15 p-3">
                <Field label={t(appPathLabel)}>
                  <Input
                    className={cn("h-8 font-mono text-[11.5px]", appPathDragActive && "border-primary bg-primary/5")}
                    onBlur={() => commitDraft(draft, true)}
                    onChange={(e) => setDraft((cur) => ({ ...cur, appPath: e.target.value }))}
                    placeholder={t("Drop the app here or paste the executable path")}
                    value={draft.appPath}
                  />
                </Field>
              </section>
            ) : null}

            {isClaudeDesign && (
              <ProfileRoutingSettings draft={draft} onChange={patch => patchDraft(patch)} providers={providers} />
            )}

            {onRemove && isClaudeDesign ? (
              <div className="border-t pt-3">
                <Button className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onRemove} size="sm" type="button" variant="ghost">
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("Remove profile")}
                </Button>
              </div>
            ) : null}
          </>
        ) : tab === "routing" ? (
          <>
            <ProfileRoutingSettings
              draft={draft}
              onChange={(patch) => patchDraft(patch)}
              providers={providers}
            />

            {draft.agent === "codex" ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/20 px-3 py-2">
                  <span className="text-[12px] font-medium">{t("Show all sessions")}</span>
                  <Toggle checked={draft.showAllSessions} onChange={(showAllSessions) => patchDraft({ showAllSessions })} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/20 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium">{t("Native image generation")}</div>
                    <div className="text-[11px] text-muted-foreground">{t("Uses a configured Images API provider.")}</div>
                  </div>
                  <Toggle
                    ariaLabel={t("Native image generation")}
                    checked={draft.codexNativeImageGeneration}
                    onChange={(codexNativeImageGeneration) => patchDraft({ codexNativeImageGeneration })}
                  />
                </div>
                {draft.codexNativeImageGeneration ? (
                  <CodexImageModelField
                    onChange={(codexNativeImageModel) => patchDraft({ codexNativeImageModel })}
                    providers={providers}
                    value={draft.codexNativeImageModel}
                  />
                ) : null}
                <CodexRemoteSettings
                  appEnabled={draft.surface !== "cli"}
                  forward={draft.codexRemoteCliForward}
                  onChange={(codexRemoteCliUrl, codexRemoteCliForward) =>
                    patchDraft({ codexRemoteCliUrl, codexRemoteCliForward })
                  }
                  value={draft.codexRemoteCliUrl}
                />
              </div>
            ) : null}

            {agentClawEnabled && !client && draft.agent !== "antigravity" && draft.surface !== "cli" ? (
              <BotGatewaySelectForm
                botConfigs={botConfigs}
                draft={draft}
                onChange={(patch) => patchDraft(patch)}
                onCreateBot={onCreateBot ?? (() => undefined)}
              />
            ) : null}
          </>
        ) : (
          <>
            {draft.agent === "claude-code" ? (
              <ClaudeConfigEditor
                draft={draft}
                error={validation.claudeSettings ? t(validation.claudeSettings) : ""}
                onChange={(patch) => patchDraft(patch)}
              />
            ) : null}

            <AgentSpecificSettings draft={draft} modelValues={allAllowedModelValues} onChange={patchDraft} onCommit={() => commitDraft(draft)} />

            <section className="space-y-2 rounded-lg border bg-muted/15 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-foreground">{t("Environment variables")}</span>
                <Button
                  className="h-6 px-2 text-[11px]"
                  disabled={Boolean(validation.env)}
                  onClick={() => commitDraft(draft, true)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Check className="h-3 w-3" />
                  {t("Save")}
                </Button>
              </div>
              <KeyValueRowsControl
                maskSecrets
                addLabel={t("Add env variable")}
                onChange={rows => {
                  const envRows = [...draft.envRows.filter(row => fieldKeys.has(row.key.trim())), ...rows];
                  patchDraft({ envRows }, rows.length < customRows.length);
                }}
                onBlur={() => commitDraft(draft)}
                rows={customRows}
              />
              {validation.env ? <p className="text-[11px] text-destructive">{t(validation.env)}</p> : null}
            </section>

            {onRemove ? (
              <div className="border-t pt-3">
                <Button className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onRemove} size="sm" type="button" variant="ghost">
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("Remove profile")}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </InspectorDrawer>
  );
}
