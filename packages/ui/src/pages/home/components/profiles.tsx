import { catalogClient } from "@miwu/core/contracts/agent-catalog";
import type { ProfileOpenRequest, ProfileRuntimeStatus } from "@miwu/core/contracts/app";
import { AppWindow, Square, Terminal } from "lucide-react";
import {
  AddProfileDraft, AddRoutingRuleDraft, AgentLogo, AnimatedIconSwap, Badge, BotGatewaySavedConfig, botGatewaySavedConfigLabel, Button,
  Check, Copy,
  createKeyValueDraftRow,
  createRoutingRuleDraft, createRoutingRuleDraftFromRule,
  cn, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader,
  DialogTitle, Field, GatewayProviderConfig, Info, Input, LoaderCircle,
  Pencil, Plus,
  profileAgentLabel, ProfileConfig, profileModelProviderOptions, profileOpenSurfaces,
  Play, Power, Search, Select, SelectControl, Settings, Textarea, stringRecordValue, Toggle, translateOptions, Trash2, useAppText, type KeyValueDraftRow, type ProfileOpenSurface, type ReactNode,
  copyTextToClipboard, formatClaudeSettingsDraft, formatRouterRuleCondition, formatRouterRuleTarget, isClaudeSettingsDraftValid, isPlainRecord, isRoutingRuleDraftSubmittable, normalizeProviderModelSelector, routerRuleTypeLabel, routingRuleFromDraft, type RouterRule, uniqueStrings, useResolvedAppLanguage, validateProfileEnvRows,
  useEffect, useMemo, useRef, useState, X
} from "../shared/index";
import {
  CLAUDE_CODE_MANAGED_MODEL_ENV_KEYS, claudeCodeFirstPartyProviderEnvKeys, claudeCodeGatewayCompatibilityEnvKeys,
  claudeCodeGatewayEnvKeys, claudeCodeWifEnvKeys
} from "@miwu/core/agents/claude-code/environment";
import { claudeCliAgentFields, invalidClaudeAgentField } from "@miwu/core/agents/claude-code/subagents";
import { lazy, memo, Suspense, useCallback } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { ModelSelector } from "./model-selector";
import { AddRoutingRuleDialog } from "./routing";

type ClaudeCodeConfigOption = {
  default?: string;
  description?: {
    en?: string;
    zh?: string;
  };
  enumValues?: string[];
  example?: string;
  key: string;
  path?: string[];
  scope?: string;
  type?: string;
  valueKind?: string;
};

type ClaudeCodeConfigCatalog = {
  env: ClaudeCodeConfigOption[];
  generatedAt?: string;
  settings: ClaudeCodeConfigOption[];
};

// The offline schema is only needed inside the advanced Claude editor.
const LazyClaudeEditor = lazy(async () => {
  const { default: catalog } = await import("@/generated/claude-code-config-options.json");
  return {
    default: (props: Omit<React.ComponentProps<typeof ClaudeConfigEditorContent>, "catalog">) =>
      <ClaudeConfigEditorContent {...props} catalog={catalog} />
  };
});
const CLAUDE_CONFIG_SETTINGS_TAB = "settings";
const CLAUDE_CONFIG_ENV_TAB = "env";


export function DeleteProfileDialog({
  onClose,
  onConfirm,
  profile
}: {
  onClose: () => void;
  onConfirm: () => void;
  profile: ProfileConfig;
}) {
  const t = useAppText();
  const name = profile.name || t("Unnamed");
  const agent = t(profileAgentLabel(profile.agent));

  return (
    <Dialog onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Delete Profile")}</DialogTitle>
          </div>
          <Button aria-label={t("Close dialog")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>

        <DialogBody className="space-y-3">
          <p className="text-[13px] leading-relaxed text-foreground">
            {t("Delete this agent profile from the configuration?")}
          </p>
          <div className="space-y-1.5 rounded-lg bg-muted/55 px-3.5 py-2.5 text-[12px] text-muted-foreground">
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Name")}</span>
              <span className="min-w-0 truncate font-medium text-foreground" title={name}>{name}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Agent")}</span>
              <span className="min-w-0 truncate text-foreground" title={agent}>{agent}</span>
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

export type ProfileLaunchProps = {
  onProfileAction?: (surface: ProfileOpenSurface, action: "launch" | "stop" | "copy", previewCommand?: string) => void;
  profile: ProfileConfig;
  profileActionBusy?: ProfileOpenRequest;
  profileRuntimeStatus?: ProfileRuntimeStatus;
};

export function ProfileLaunchActions({
  onProfileAction, profile, profileActionBusy, profileRuntimeStatus, placement
}: ProfileLaunchProps & { placement: "card" | "header" }) {
  const t = useAppText();
  const [preview, setPreview] = useState<{ profile: ProfileConfig; command: string }>();
  const command = preview?.profile === profile ? preview.command : undefined;
  async function previewCommand() {
    if (!window.miwu?.getProfileOpenCommand) return;
    try {
      const result = await window.miwu.getProfileOpenCommand({ profileId: profile.id, surface: "cli" });
      setPreview({ profile, command: result.command });
    } catch {
      setPreview(undefined);
    }
  }
  if (!onProfileAction) return null;
  const surfaces = profileOpenSurfaces(profile);
  const header = placement === "header";
  return (["app", "cli"] as const).map(surface => {
    const running = profileRuntimeStatus?.profiles.some(entry =>
      entry.profileId === profile.id && entry.surface === surface && entry.state === "running");
    // The card still lets users stop a process after changing the entry mode.
    if (!surfaces.includes(surface) && (header || !running)) return null;
    const busy = profileActionBusy?.profileId === profile.id && profileActionBusy.surface === surface;
    const label = surface === "app" ? t(running ? "Stop App" : "Launch App") : t(running ? "Stop CLI" : "Copy CLI command");
    const Icon = surface === "cli" ? Terminal : header ? AppWindow : Play;
    const copy = surface === "cli" && !running;
    const button = (
      <Button
        aria-busy={busy}
        aria-label={label}
        className={header ? "relative" : undefined}
        disabled={!!profileActionBusy || (!profile.enabled && !running)}
        key={surface}
        onClick={() => onProfileAction(surface, running ? "stop" : copy ? "copy" : "launch", copy ? command : undefined)}
        onFocus={copy && !command ? previewCommand : undefined}
        onMouseEnter={copy ? previewCommand : undefined}
        size="iconSm"
        title={copy ? undefined : label}
        type="button"
        unstyled={!header}
        variant="ghost"
      >
        {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : running && !header ? (
          <Square className="size-3.5 fill-current text-destructive" />
        ) : <Icon className={header ? "size-4" : "size-3.5"} />}
        {running && !header && <span className="text-[9px]">{surface === "app" ? "App" : "CLI"}</span>}
        {running && header && !busy && <Square className="absolute bottom-0.5 right-0.5 size-2 fill-current text-destructive" />}
      </Button>
    );
    return copy ? (
      <Tooltip key={surface} content={command ? <code className="whitespace-pre-wrap break-all">{command}</code> : label}>
        {button}
      </Tooltip>
    ) : button;
  });
}

export function ProfileOpenDialog({
  appRunning = false,
  busy,
  command,
  error,
  mode,
  onChooseApp,
  onClose,
  onStopApp,
  profile
}: {
  appRunning?: boolean;
  busy?: ProfileOpenSurface | "";
  command?: string;
  error?: string;
  mode: "choose" | "cli";
  onChooseApp: () => void;
  onClose: () => void;
  onStopApp: () => void;
  profile: ProfileConfig;
}) {
  const t = useAppText();
  const surfaces = profileOpenSurfaces(profile);
  const appActionLabel = appRunning ? "Stop" : "App";
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number>();

  useEffect(() => {
    setCopied(false);
  }, [command]);

  useEffect(() => () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
    }
  }, []);

  async function copyCommand() {
    if (!command) {
      return;
    }
    await copyTextToClipboard(command);
    setCopied(true);
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopied(false), 3000);
  }

  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open>
      <DialogContent className="max-w-[560px]">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Open Agent")}</DialogTitle>
          </div>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-3">
            <div className="flex min-w-0 items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
              <AgentLogo agent={profile.agent} className="h-6 w-6 rounded-sm" />
              <div className="min-w-0 flex-1 truncate text-[13px] font-semibold">{profile.name || profile.id}</div>
              {mode === "choose" && surfaces.includes("app") ? (
                <Button className="shrink-0" disabled={Boolean(busy)} onClick={appRunning ? onStopApp : onChooseApp} size="sm" type="button" variant="outline">
	                  <AnimatedIconSwap iconKey={busy === "app" ? "busy" : appRunning ? "stop" : "play"}>
	                    {busy === "app" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : appRunning ? <Power className="h-4 w-4" /> : <Play className="h-4 w-4" />}
	                  </AnimatedIconSwap>
                  {t(appActionLabel)}
                </Button>
              ) : null}
            </div>
            {profile.agent === "antigravity" && surfaces.includes("app") && !appRunning ? (
              <p className="text-[12px] text-muted-foreground">
                {t("If Antigravity is already open, quit it before starting it from miwu.")}
              </p>
            ) : null}
            {mode === "choose" ? (
              <div className="space-y-3">
                {surfaces.includes("cli") ? (
                  <ProfileCliCommandBlock
                    command={command}
                    copied={copied}
                    onCopy={() => void copyCommand()}
                    t={t}
                  />
                ) : null}
              </div>
            ) : (
              <ProfileCliCommandBlock
                command={command}
                copied={copied}
                onCopy={() => void copyCommand()}
                t={t}
              />
            )}
            {error ? (
              <div className="whitespace-pre-wrap rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
                {t(error)}
              </div>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProfileCliCommandBlock({
  command,
  copied,
  onCopy,
  t
}: {
  command?: string;
  copied: boolean;
  onCopy: () => void;
  t: (value: string) => string;
}) {
  return (
    <div className="space-y-2">
      <div className="text-[12px] font-medium text-muted-foreground">{t("CLI command")}</div>
      <div className="flex min-w-0 items-center gap-2 rounded-md border bg-muted/20 p-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-sm bg-background px-2 py-2 font-mono text-[12px] text-foreground">
          {command || t("Loading")}
        </code>
        <Button aria-label={copied ? t("Copied") : t("Copy")} disabled={!command} onClick={onCopy} size="iconSm" title={copied ? t("Copied") : t("Copy")} type="button" variant={copied ? "default" : "outline"}>
	          <AnimatedIconSwap iconKey={copied ? "copied" : "copy"}>
	            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
	          </AnimatedIconSwap>
        </Button>
      </div>
    </div>
  );
}


export function GlobalProfileFiles({ draft }: { draft: AddProfileDraft }) {
  const t = useAppText();
  const { agent, codexHome, configFile, settingsFile } = draft;
  const [files, setFiles] = useState<string[]>();
  useEffect(() => {
    let active = true;
    setFiles(undefined);
    window.miwu?.previewGlobalProfileFiles?.({ agent, codexHome, configFile, settingsFile })
      .then(paths => { if (active) setFiles(paths); })
      .catch(() => { if (active) setFiles([]); });
    return () => { active = false; };
  }, [agent, codexHome, configFile, settingsFile]);
  if (agent === "claude-science") return <div className="rounded-md border border-warning/25 p-3 text-xs">
    {t("Quit the existing Claude Science daemon first. miwu starts a shared daemon and stops it on exit or when disabled.")}
  </div>;
  return <div className="space-y-1 rounded-md border border-warning/25 p-3 text-xs sm:col-span-2">
    <p>{t("Global profile changes the default client configuration.")}</p>
    {files?.map(file => <div className="break-all font-mono" key={file}>{file}</div>)}
    {files?.length === 0 && <p>{t("File preview unavailable")}</p>}
  </div>;
}


export function ProfileRuleDialog({ index, rules, onClose, onSave, providers, template, destination }: {
  index?: number;
  template?: RouterRule;
  destination?: string;
  rules: RouterRule[];
  onClose: () => void;
  onSave: (rules: RouterRule[]) => void;
  providers: GatewayProviderConfig[];
}) {
  const existing = index === undefined ? undefined : rules[index];
  const initial = existing ?? template;
  const [draft, setDraft] = useState(() => initial ? createProfileRoutingRuleDraftFromRule(initial) : createRoutingRuleDraft());
  const canSubmit = isRoutingRuleDraftSubmittable(draft);
  return (
    <AddRoutingRuleDialog
      copyDestination={template ? destination : undefined}
      canSubmit={canSubmit}
      draft={draft}
      mode={index === undefined ? "add" : "edit"}
      onChange={patch => setDraft(current => ({ ...current, ...patch }))}
      onClose={onClose}
      onSubmit={() => {
        if (!canSubmit) return;
        const rule = routingRuleFromDraft(draft, rules, existing);
        onSave(index === undefined ? [...rules, rule] : rules.map((item, i) => i === index ? rule : item));
        onClose();
      }}
      allowedRuleTypes={["condition"]}
      providers={providers}
    />
  );
}

export function ProfileRoutingSettings({
  draft,
  onChange,
  providers
}: {
  draft: Pick<AddProfileDraft, "routingEnabled" | "routingRules">;
  onChange: (patch: Partial<Pick<AddProfileDraft, "routingEnabled" | "routingRules">>) => void;
  providers: GatewayProviderConfig[];
}) {
  const t = useAppText();
  const [ruleDialog, setRuleDialog] = useState<{ index?: number }>();
  const openAddRuleDialog = () => setRuleDialog({});
  const openEditRuleDialog = (index: number) => setRuleDialog({ index });

  function removeRule(index: number) {
    onChange({
      routingRules: draft.routingRules.filter((_, ruleIndex) => ruleIndex !== index)
    });
  }

  return (
    <div className="sm:col-span-2 rounded-md border bg-muted/20 p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold">{t("Profile routing")}</div>
          {draft.routingEnabled ? (
            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {`${draft.routingRules.length} ${t(draft.routingRules.length === 1 ? "route" : "routes")}`}
            </div>
          ) : null}
        </div>
        <Toggle
          checked={draft.routingEnabled}
          onChange={(routingEnabled) => onChange({ routingEnabled })}
        />
      </div>
      {draft.routingEnabled ? (
        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-border/70 pt-3">
          <div className="rounded-md border bg-background p-3">
            <div className="flex min-w-0 items-center justify-between gap-3">
              <span className="text-[12px] font-medium">{t("Profile routes")}</span>
              <Button onClick={openAddRuleDialog} size="sm" type="button" variant="outline">
                <Plus className="h-3.5 w-3.5" />
                {t("Add")}
              </Button>
            </div>
            <div className="mt-3 space-y-2 border-t border-border/70 pt-3">
              {draft.routingRules.length === 0 ? (
                <div className="rounded-md border border-dashed bg-muted/20 px-3 py-2 text-[12px] text-muted-foreground">
                  {t("No routing rules configured")}
                </div>
              ) : draft.routingRules.map((rule, index) => (
                <div className="grid min-w-0 grid-cols-[1fr_auto] gap-2 rounded-md border px-3 py-2" key={`${rule.id}-${index}`}>
                  <Button unstyled
                    className="min-w-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/25"
                    onClick={() => openEditRuleDialog(index)}
                    type="button"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="truncate text-[12px] font-semibold">{rule.name || t("Unnamed")}</span>
                      <Badge variant={rule.enabled ? "success" : "outline"}>{t(rule.enabled ? "Enabled" : "Disabled")}</Badge>
                      <Badge variant="outline">{t(routerRuleTypeLabel(rule.type))}</Badge>
                    </div>
                    <div className="mt-1 min-w-0 truncate text-[11px] text-muted-foreground" title={formatRouterRuleCondition(rule)}>
                      {formatRouterRuleCondition(rule)}
                    </div>
                    <div className="mt-0.5 min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={formatRouterRuleTarget(rule)}>
                      {formatRouterRuleTarget(rule)}
                    </div>
                  </Button>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button aria-label={t("Edit")} onClick={() => openEditRuleDialog(index)} size="iconSm" title={t("Edit")} type="button" variant="ghost">
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button aria-label={t("Remove")} onClick={() => removeRule(index)} size="iconSm" title={t("Remove")} type="button" variant="ghost">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
      {ruleDialog ? (
        <ProfileRuleDialog
          index={ruleDialog.index}
          rules={draft.routingRules}
          onClose={() => setRuleDialog(undefined)}
          onSave={routingRules => onChange({ routingEnabled: true, routingRules })}
          providers={providers}
        />
      ) : null}
    </div>
  );
}


export function ClaudeConfigEditor({ draft, error, onChange }: {
  draft: AddProfileDraft;
  error: string;
  onChange: (patch: Partial<AddProfileDraft>) => void;
}) {
  const t = useAppText();
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border bg-muted/15 p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-semibold">{t("Claude settings")}</span>
        <Button onClick={() => setOpen(true)} size="sm" type="button" variant="outline">
          <Settings className="size-3.5" />
          {t("Edit Claude settings")}
        </Button>
      </div>
      {error && <ProfileFieldHint>{error}</ProfileFieldHint>}
      {open && (
        <Dialog onOpenChange={setOpen} open>
          <DialogContent className="h-[min(780px,calc(100dvh-1.5rem))] max-w-[980px]">
            <DialogHeader divider>
              <DialogTitle>{t("Claude settings")}</DialogTitle>
              <Button aria-label={t("Close dialog")} onClick={() => setOpen(false)} size="iconSm" type="button" variant="ghost">
                <X className="size-4" />
              </Button>
            </DialogHeader>
            <Suspense fallback={<LoaderCircle className="m-auto animate-spin" />}>
              <LazyClaudeEditor
                draft={draft}
                error={error}
                onCancel={() => setOpen(false)}
                onSave={patch => { onChange(patch); setOpen(false); }}
              />
            </Suspense>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

const managedEnvKeys = new Set<string>([
  ...claudeCodeGatewayEnvKeys, ...claudeCodeFirstPartyProviderEnvKeys, ...claudeCodeWifEnvKeys,
  ...claudeCodeGatewayCompatibilityEnvKeys, ...CLAUDE_CODE_MANAGED_MODEL_ENV_KEYS, "CLAUDE_CONFIG_DIR"
]);
const runtimeEnvKeys = new Set([
  "CLAUDECODE", "CLAUDE_CODE_BRIDGE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_REMOTE", "CLAUDE_CODE_REMOTE_SESSION_ID", "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_EFFORT", "CLAUDE_JOB_DIR", "CLAUDE_PID"
]);

function claudeReadOnlyReason(option: ClaudeCodeConfigOption, environment: boolean, authMode?: string) {
  if (environment) {
    if (runtimeEnvKeys.has(option.key)) return "Set by Claude Code at runtime.";
    if (managedEnvKeys.has(option.key)) return "Managed by the gateway or profile model settings.";
  } else {
    if (isManagedOnlyClaudeSetting(option)) return "Managed settings can only be set by administrators.";
    if (option.key === "apiKeyHelper" && authMode !== "wif") return "Managed by the gateway or profile model settings.";
  }
  return "";
}

const agentExample = JSON.stringify({
  reviewer: { description: "Review code changes", prompt: "Check for regressions and missing tests.", tools: ["Read", "Grep"], model: "inherit", effort: "high" }
}, null, 2);

export function ClaudeConfigEditorContent({ catalog, draft, error, onCancel, onSave }: {
  catalog: ClaudeCodeConfigCatalog;
  draft: AddProfileDraft;
  error: string;
  onCancel: () => void;
  onSave: (patch: Partial<AddProfileDraft>) => void;
}) {
  const t = useAppText();
  const language = useResolvedAppLanguage();
  const [tab, setTab] = useState<"settings" | "env" | "agents">("settings");
  const [query, setQuery] = useState("");
  const [configuredFilter, setConfiguredFilter] = useState("all");
  const [editing, setEditing] = useState<string>();
  const [settings, setSettings] = useState(() => claudeSettingsDraftObject(draft.claudeSettingsText));
  const [rows, setRows] = useState(draft.envRows);
  const [agentsText, setAgentsText] = useState(() => JSON.stringify(draft.claudeAgents, null, 2) ?? "");
  const [rawInputs, setRawInputs] = useState<Record<string, string>>({});
  const [inputErrors, setInputErrors] = useState<Record<string, string>>({});
  const agents = useMemo(() => {
    try { return JSON.parse(agentsText.trim() || "{}"); } catch { return null; }
  }, [agentsText]);
  const agentError = draft.surface === "app" ? undefined : invalidClaudeAgentField(agents);
  const environment = tab === "env";
  const env = useMemo(() => ({
    ...(isPlainRecord(settings.env) ? stringRecordValue(settings.env) : {}),
    ...envRowsRecord(rows)
  }), [settings.env, rows]);
  const envOptions = useMemo(() => {
    if (!environment) return [];
    const known = new Set(catalog.env.map(option => option.key));
    const custom = Object.keys(env).filter(key => !known.has(key)).map(key => ({ key, valueKind: "string" }));
    return [...custom, ...catalog.env] as ClaudeCodeConfigOption[];
  }, [catalog, env, environment]);
  const options = environment ? envOptions : catalog.settings;
  const filteredOptions = useMemo(() => tab === "agents" ? [] : options.filter(option =>
    editing === option.key || claudeConfigOptionVisible(option, { configuredFilter, env, language, query, settings, tab })
  ), [configuredFilter, editing, env, language, options, query, settings, tab]);
  const invalidKeys = Object.keys(inputErrors);
  const canSave = !error && !invalidKeys.length && !agentError && validateProfileEnvRows(rows);

  const updateInput = useCallback((option: ClaudeCodeConfigOption, value: string) => {
    if (environment) {
      const key = option.key;
      // Avoid a legacy settings.env value resurfacing when a row is cleared.
      setSettings(current => {
        if (!isPlainRecord(current.env) || !hasOwnValue(current.env, key)) return current;
        const next = cloneSettingsObject(current);
        deleteSettingsPath(next, ["env", key]);
        return next;
      });
      setRows(current => updateEnvRows(current, key, value));
      return;
    }
    const parsed = parseClaudeConfigInputValue(option, value);
    const key = option.key;
    if (!parsed.ok) {
      setRawInputs(current => ({ ...current, [key]: value }));
      setInputErrors(current => ({ ...current, [key]: parsed.error }));
      return;
    }
    setInputErrors(current => {
      const next = { ...current };
      for (const other of Object.keys(next)) {
        if (other === key || other.startsWith(key + ".") || key.startsWith(other + ".")) delete next[other];
      }
      return next;
    });
    setRawInputs(current => {
      const next = { ...current };
      // Parent and child rows edit the same object. Invalidate overlapping text drafts.
      for (const other of Object.keys(next)) {
        if (other === key || other.startsWith(key + ".") || key.startsWith(other + ".")) delete next[other];
      }
      if (value && typeof parsed.value === "object") next[key] = value;
      return next;
    });
    setSettings(current => {
      const next = cloneSettingsObject(current);
      if (parsed.value === undefined) deleteSettingsPath(next, claudeConfigOptionPath(option));
      else setSettingsPath(next, claudeConfigOptionPath(option), parsed.value);
      return next;
    });
  }, [environment]);

  return (
    <>
      <DialogBody className="flex min-h-0 flex-1 flex-col overflow-hidden p-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2 border-b p-3">
          <div className="flex shrink-0 rounded-md border bg-background p-0.5">
            {([
              { label: "Settings", value: "settings" },
              { label: "Environment", value: "env" },
              { label: "Subagents", value: "agents" }
            ] as const).map(item => item.value === "agents" && draft.surface === "app" ? null : (
              <Button unstyled
                aria-pressed={tab === item.value}
                className={cn("h-7 rounded-sm px-3 text-[12px] font-medium",
                  tab === item.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted/70")}
                key={item.value}
                onClick={() => { setTab(item.value); setQuery(""); }}
                type="button"
              >
                {t(item.label)}
              </Button>
            ))}
          </div>
          {tab !== "agents" && <>
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8"
                placeholder={t(environment ? "Search environment variables" : "Search Claude settings")}
                value={query}
                onChange={event => setQuery(event.target.value)}
              />
            </div>
            <Select
              aria-label={t("Configured")}
              className="w-[132px]"
              onValueChange={setConfiguredFilter}
              options={translateOptions([
                { label: "All items", value: "all" },
                { label: "Configured", value: "configured" },
                { label: "Unset", value: "unset" }
              ], t)}
              value={configuredFilter}
            />
            <span className="text-[11px] tabular-nums text-muted-foreground">{filteredOptions.length} / {options.length}</span>
          </>}
        </div>
        {tab === "agents" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
            <label htmlFor="claude-agents" className="text-[13px] font-semibold">{t("Subagents")} · --agents</label>
            <p className="text-[12px] text-muted-foreground">
              {t("Enter a JSON object keyed by agent name. Each definition needs description and prompt. Applies to CLI sessions launched from this profile.")}
              {" "}{t("Keep secrets out of definitions because they appear in process arguments.")}
            </p>
            <code className="text-[11px] text-muted-foreground">{claudeCliAgentFields.join(", ")}</code>
            <Textarea id="claude-agents" className="min-h-[240px] flex-1 font-mono text-[12px]"
              value={agentsText} placeholder={agentExample} spellCheck={false}
              onChange={event => setAgentsText(event.target.value)} />
            {!agentsText.trim() && <Button className="self-start" onClick={() => setAgentsText(agentExample)} size="sm" type="button" variant="outline">
              {t("Insert example")}
            </Button>}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto bg-background" key={tab}>
            {!filteredOptions.length && <div className="px-3 py-8 text-center text-[12px] text-muted-foreground">
              {t(environment ? "No matching environment variables" : "No matching Claude settings")}
            </div>}
            {filteredOptions.map(option => {
              const key = option.key;
              const current = environment ? env[key] : readSettingsPath(settings, claudeConfigOptionPath(option));
              const active = current !== undefined;
              const readOnly = claudeReadOnlyReason(option, environment, env.MIWU_CLAUDE_CODE_AUTH_MODE);
              const value = environment ? env[key] ?? "" :
                rawInputs[key] ?? (current === "" ? '""' : formatClaudeConfigInputValue(current));
              return <ClaudeConfigRow
                key={key} option={option} active={active} environment={environment} readOnly={readOnly}
                inputError={inputErrors[key]} value={value} setEditing={setEditing} onUpdate={updateInput}
              />;
            })}
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        {!canSave && <div className="min-w-0 flex-1 break-words text-[12px] text-destructive" role="alert">
          {error || (agentError ? t("Invalid subagent field") + " · " + agentError :
            invalidKeys.length ? t("Check settings") + " · " + invalidKeys.join(", ") : t("Environment variable keys must be valid and unique."))}
        </div>}
        <Button onClick={onCancel} type="button" variant="outline">{t("Cancel")}</Button>
        <Button disabled={!canSave} onClick={() => onSave({
          claudeSettingsText: formatClaudeSettingsDraft(settings),
          claudeAgents: draft.surface === "app" ? draft.claudeAgents : Object.keys(agents).length ? agents : undefined,
          envRows: rows
        })} type="button">{t("Save")}</Button>
      </DialogFooter>
    </>
  );
}

// Editing a nested key can also change a parent row. Pass the actual display
// values so both update while unrelated inputs keep their DOM and handlers.
const ClaudeConfigRow = memo(function ClaudeConfigRow({
  option, active, environment, inputError, readOnly, value, setEditing, onUpdate
}: {
  option: ClaudeCodeConfigOption;
  active: boolean;
  environment: boolean;
  inputError?: string;
  readOnly: string;
  value: string;
  setEditing: (key?: string) => void;
  onUpdate: (option: ClaudeCodeConfigOption, text: string) => void;
}) {
  const t = useAppText();
  const language = useResolvedAppLanguage();
  const key = option.key;
  const update = (text: string) => onUpdate(option, text);
  const values = option.valueKind === "boolean" ? ["true", "false"] : option.enumValues;
  const multiline = ["object", "array", "object-or-false"].includes(option.valueKind ?? "") ||
    ["claudeMd", "ANTHROPIC_CUSTOM_HEADERS", "KIMI_CODE_CUSTOM_HEADERS"].includes(key) || value.includes("\n");
  const props = { "aria-label": key, value,
    onFocus: () => setEditing(key), onBlur: () => setEditing(undefined), placeholder: claudeConfigPlaceholder(option, environment ? "env" : "settings"), spellCheck: false };
  return (
    <div className="grid min-w-0 gap-2 border-b border-border/60 p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <code className="break-all text-[12px] font-semibold">{key}</code>
        <Badge variant="outline">{option.valueKind}</Badge>
        {active && <Badge variant="success">{t("Set")}</Badge>}
      </div>
      <div className="break-words text-[12px] leading-5 text-muted-foreground">
        {claudeConfigOptionDescription(option, language)}
      </div>
      {key === "CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY" &&
        <div className="text-[11px] text-muted-foreground">{t("Gateway model discovery defaults to 1. Enter 0 to disable it.")}</div>}
      <div className="flex min-w-0 items-start gap-2">
        {readOnly ? <span className="flex-1 text-[12px] text-muted-foreground">{t(readOnly)}</span>
        : values?.length && !values.some(item => item.includes("<")) ? (
          <Select aria-label={key} className="flex-1" onValueChange={update} options={[
            { label: t("Unset"), value: "" },
            ...uniqueStrings([...values, value].filter(Boolean)).map(item => ({ label: item, value: item }))
          ]} value={value} />
        ) : multiline ? (
          <Textarea {...props} className="min-h-16 flex-1 font-mono text-[12px]"
            onChange={event => update(event.target.value)} />
        ) : (
          <Input {...props} className="h-8 flex-1 font-mono text-[12px]"
            type={environment && /(?:TOKEN|PASSWORD|SECRET|API_KEY)$/.test(key) ? "password" : "text"}
            onChange={event => update(event.target.value)} />
        )}
        {["attribution.commit", "attribution.pr"].includes(key) &&
          <Button size="sm" type="button" variant="outline" onClick={() => update('""')}>{t("Empty string")}</Button>}
        {(active || (!environment && inputError)) && (
          <Button aria-label={t("Remove") + " " + key} onClick={() => update("")} size="iconSm"
            title={t("Remove")} type="button" variant="ghost">
            <Trash2 className="size-3.5" />
          </Button>
        )}
      </div>
      {!environment && inputError && <ProfileFieldHint>{t(inputError)}</ProfileFieldHint>}
    </div>
  );
});

function claudeConfigOptionPath(option: ClaudeCodeConfigOption): string[] {
  return option.path?.length ? option.path : option.key.split(".").filter(Boolean);
}

function claudeConfigOptionDescription(option: ClaudeCodeConfigOption, language: "en" | "zh"): string {
  return option.description?.[language]?.trim() || option.description?.en?.trim() || "";
}

function claudeConfigOptionMatches(option: ClaudeCodeConfigOption, query: string, language: "en" | "zh"): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }
  return [
    option.key,
    option.type ?? "",
    option.valueKind ?? "",
    option.default ?? "",
    option.enumValues?.join(" ") ?? "",
    claudeConfigOptionDescription(option, language),
    claudeConfigOptionDescription(option, language === "zh" ? "en" : "zh")
  ].some((value) => value.toLowerCase().includes(normalizedQuery));
}

function claudeConfigOptionVisible(
  option: ClaudeCodeConfigOption,
  filter: {
    configuredFilter: string;
    env: Record<string, string>;
    language: "en" | "zh";
    query: string;
    settings: Record<string, unknown>;
    tab: typeof CLAUDE_CONFIG_SETTINGS_TAB | typeof CLAUDE_CONFIG_ENV_TAB;
  }
): boolean {
  if (!claudeConfigOptionMatches(option, filter.query, filter.language)) {
    return false;
  }
  if (filter.configuredFilter === "all") return true;
  const active = isClaudeConfigOptionActive(option, filter.tab, filter.settings, filter.env);
  if (filter.configuredFilter === "configured") {
    return active;
  }
  if (filter.configuredFilter === "unset") {
    return !active;
  }
  return true;
}

function isClaudeConfigOptionActive(
  option: ClaudeCodeConfigOption,
  tab: typeof CLAUDE_CONFIG_SETTINGS_TAB | typeof CLAUDE_CONFIG_ENV_TAB,
  settings: Record<string, unknown>,
  env: Record<string, string>
): boolean {
  return tab === CLAUDE_CONFIG_SETTINGS_TAB
    ? readSettingsPath(settings, claudeConfigOptionPath(option)) !== undefined
    : env[option.key] !== undefined;
}

function claudeSettingsDraftObject(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return isPlainRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function envRowsRecord(rows: KeyValueDraftRow[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (key) {
      result[key] = row.value;
    }
  }
  return result;
}

export function updateEnvRows(rows: KeyValueDraftRow[], key: string, value: string): KeyValueDraftRow[] {
  if (!value) return rows.filter(row => row.key.trim() !== key);
  if (!rows.some(row => row.key.trim() === key)) return [...rows, createKeyValueDraftRow(key, value)];
  return rows.map(row => row.key.trim() === key ? { ...row, value } : row);
}

function cloneSettingsObject(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function readSettingsPath(value: Record<string, unknown>, pathParts: string[]): unknown {
  let current: unknown = value;
  for (const key of pathParts) {
    if (!isPlainRecord(current) || !hasOwnValue(current, key)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}

function setSettingsPath(target: Record<string, unknown>, pathParts: string[], value: unknown): void {
  const key = pathParts[0];
  if (!key) {
    return;
  }
  if (pathParts.length === 1) {
    target[key] = value;
    return;
  }
  const current = target[key];
  const child = hasOwnValue(target, key) && isPlainRecord(current) ? current : {};
  target[key] = child;
  setSettingsPath(child, pathParts.slice(1), value);
}

function deleteSettingsPath(target: Record<string, unknown>, pathParts: string[]): boolean {
  const key = pathParts[0];
  if (!key || !hasOwnValue(target, key)) {
    return false;
  }
  if (pathParts.length === 1) {
    delete target[key];
    return true;
  }
  const child = target[key];
  if (!isPlainRecord(child)) {
    return false;
  }
  const changed = deleteSettingsPath(child, pathParts.slice(1));
  if (changed && Object.keys(child).length === 0) {
    delete target[key];
  }
  return changed;
}

function hasOwnValue(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

type ClaudeConfigInputParseResult =
  | { ok: true; value: unknown | undefined }
  | { error: string; ok: false };

export function parseClaudeConfigInputValue(option: ClaudeCodeConfigOption, value: string): ClaudeConfigInputParseResult {
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: true, value: undefined };
  }
  switch (option.valueKind) {
    case "boolean": {
      const normalized = trimmed.toLowerCase();
      if (normalized === "true" || normalized === "false") {
        return { ok: true, value: normalized === "true" };
      }
      return { error: "Enter true or false.", ok: false };
    }
    case "integer": {
      const parsed = Number(trimmed);
      return Number.isInteger(parsed)
        ? { ok: true, value: parsed }
        : { error: "Enter an integer.", ok: false };
    }
    case "number": {
      const parsed = Number(trimmed);
      return Number.isFinite(parsed)
        ? { ok: true, value: parsed }
        : { error: "Enter a number.", ok: false };
    }
    case "string-or-array":
      if (!trimmed.startsWith("[")) return { ok: true, value };
      // Fall through to validate the list form.
    case "array": {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        return Array.isArray(parsed) && (option.valueKind !== "string-or-array" || parsed.every(item => typeof item === "string"))
          ? { ok: true, value: parsed }
          : { error: "Enter a JSON array.", ok: false };
      } catch {
        return { error: "Enter a JSON array.", ok: false };
      }
    }
    case "object-or-false":
      if (trimmed === "false") return { ok: true, value: false };
      // Fall through to validate the object form.
    case "object": {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        return isPlainRecord(parsed)
          ? { ok: true, value: parsed }
          : { error: "Enter a JSON object.", ok: false };
      } catch {
        return { error: "Enter a JSON object.", ok: false };
      }
    }
    default:
      return { ok: true, value: trimmed === '""' ? "" : value };
  }
}

function formatClaudeConfigInputValue(value: unknown): string {
  if (value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

function claudeConfigPlaceholder(option: ClaudeCodeConfigOption, tab: string): string {
  if (tab === CLAUDE_CONFIG_ENV_TAB) {
    return option.example?.trim() || option.default?.trim() || "";
  }
  const exampleValue = claudeConfigExampleValue(option);
  if (exampleValue !== undefined) {
    return formatClaudeConfigInputValue(exampleValue);
  }
  switch (option.valueKind) {
    case "array":
      return "[]";
    case "boolean":
      return "true";
    case "integer":
    case "number":
      return "1";
    case "object":
      return "{}";
    default:
      return option.default?.trim() || "";
  }
}

function claudeConfigExampleValue(option: ClaudeCodeConfigOption): unknown {
  if (!option.example?.trim()) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(option.example) as unknown;
    return isPlainRecord(parsed) ? readSettingsPath(parsed, claudeConfigOptionPath(option)) : undefined;
  } catch {
    return undefined;
  }
}

function isManagedOnlyClaudeSetting(option: ClaudeCodeConfigOption): boolean {
  const scope = option.scope?.trim().toLowerCase() ?? "";
  return scope.startsWith("managed") && !scope.includes("any file");
}

function createProfileRoutingRuleDraftFromRule(rule: RouterRule): AddRoutingRuleDraft {
  const draft = createRoutingRuleDraftFromRule(rule);
  return draft.type === "condition"
    ? draft
    : {
        ...createRoutingRuleDraft(),
        enabled: rule.enabled,
        name: rule.name
      };
}

export function CodexImageModelField({ onChange, providers, value }: {
  onChange: (value: string) => void;
  providers: GatewayProviderConfig[];
  value: string;
}) {
  const t = useAppText();
  const imageProviders = useMemo(() => providers
    .filter((provider) => provider.enabled !== false && provider.capabilities?.some(({ type }) => type === "openai_image_generations"))
    .map((provider) => ({
      ...provider,
      models: [...provider.models].sort((left, right) => imageModelPriority(right) - imageModelPriority(left))
    })), [providers]);
  const unavailable = Boolean(value) && !imageProviders.some((provider) =>
    provider.models.some((model) => `${provider.name}/${model}` === value)
  );

  return (
    <Field className="sm:col-span-2" label={t("Image generation model")}>
      <ModelSelector
        ariaLabel={t("Image generation model")}
        defaultOption={t("Codex default (gpt-image-2)")}
        onChange={onChange}
        providers={imageProviders}
        value={value}
        valueUnavailable={unavailable}
      />
      <div className="text-[11px] leading-4 text-muted-foreground">
        {t("Applies to Codex image generation and editing. The selected model must return base64 images.")}
      </div>
    </Field>
  );
}

function imageModelPriority(model: string): number {
  const id = model.split("/").pop() ?? model;
  return Number(/^(?:gpt-image|grok-imagine-image|dall-e|imagen|flux|seedream|qwen-image|nano-banana)/i.test(id));
}

function ProfileFieldHint({ children }: { children: ReactNode }) {
  return <div className="text-[11px] leading-4 text-warning">{children}</div>;
}


export function profileAllowedModelValues(providers: ReturnType<typeof profileModelProviderOptions>): string[] {
  return uniqueStrings(providers.flatMap((provider) =>
    provider.models.map((model) => normalizeProviderModelSelector(`${provider.name}/${model}`))
  ).filter(Boolean));
}

export function profileDraftValidation(
  draft: AddProfileDraft,
  botConfigs: BotGatewaySavedConfig[],
  availableModelCount: number
): Partial<Record<"allowedModels" | "bot" | "claudeSettings" | "defaultModel" | "env" | "handoff" | "kimiModel" | "models" | "name", string>> {
  const issues: Partial<Record<"allowedModels" | "bot" | "claudeSettings" | "defaultModel" | "env" | "handoff" | "kimiModel" | "models" | "name", string>> = {};
  if (!draft.name.trim()) {
    issues.name = "Profile name is required.";
  }
  if (draft.agent !== "claude-design" && availableModelCount === 0) {
    issues.models = "Configure at least one enabled provider model before saving an agent profile.";
  }
  if (draft.agent === "claude-code" && !draft.model.trim()) {
    issues.defaultModel = "Default model is required.";
  }
  if (draft.availableModels.length > 0 && !draft.model.trim()) {
    issues.allowedModels = "Default model is required when allowed model list is set.";
  }
  if (draft.agent === "kimi") {
    if (!draft.model.trim()) {
      issues.kimiModel = "Kimi model is required.";
    }
  }
  if (draft.surface !== "cli" && draft.botEnabled && !botConfigs.some((config) => config.id === draft.botConfigId.trim())) {
    issues.bot = "Select an existing bot or turn Bot off.";
  }
  if (draft.surface !== "cli" && draft.botEnabled && draft.botHandoffEnabled && !profileNumberDraftValid(draft.botHandoffIdleSeconds, 30, 86_400)) {
    issues.handoff = "Idle seconds must be between 30 and 86400.";
  }
  if (!validateProfileEnvRows(draft.envRows)) {
    issues.env = "Environment variable keys must be valid and unique.";
  }
  if (draft.agent === "claude-code" && !isClaudeSettingsDraftValid(draft.claudeSettingsText)) {
    issues.claudeSettings = "Claude settings JSON must be an object.";
  }
  return issues;
}

function profileNumberDraftValid(value: string, min: number, max: number): boolean {
  const numeric = Number(value.trim());
  return Number.isFinite(numeric) && numeric >= min && numeric <= max;
}

export function profileAppPathLabel(agent: ProfileConfig["agent"]): "APP_PATH" | undefined {
  if (catalogClient(agent)?.surface === "app" || agent === "antigravity" || agent === "claude-code" || agent === "codex" || agent === "opencode" || agent === "workbuddy" || agent === "zcode") {
    return "APP_PATH";
  }
  return undefined;
}


const ADD_BOT_SELECT_VALUE = "__add_bot__";

export function BotGatewaySelectForm({
  botConfigs,
  draft,
  onChange,
  onCreateBot
}: {
  botConfigs: BotGatewaySavedConfig[];
  draft: AddProfileDraft;
  onChange: (patch: Partial<AddProfileDraft>) => void;
  onCreateBot: () => void;
}) {
  const t = useAppText();
  const requiredFieldLabel = t("Required");
  const options = [
    { label: t("None"), value: "none" },
    ...botConfigs.map((config) => ({ label: botGatewaySavedConfigLabel(config, t), value: config.id })),
    { label: t("Add new bot"), value: ADD_BOT_SELECT_VALUE }
  ];
  const selectedValue = draft.botEnabled && draft.botConfigId ? draft.botConfigId : "none";
  const selectedBot = draft.botEnabled
    ? botConfigs.find((config) => config.id === selectedValue)
    : undefined;

  function updateEnabled(botEnabled: boolean) {
    if (!botEnabled) {
      onChange({ botConfigId: "", botConfigured: true, botEnabled: false });
      return;
    }
    const nextBotConfigId = draft.botConfigId || botConfigs[0]?.id || "";
    const nextBot = botConfigs.find((config) => config.id === nextBotConfigId);
    onChange({
      botConfigId: nextBotConfigId,
      botConfigured: true,
      botEnabled: true,
      botForwardAllAgentMessages: nextBot ? nextBot.botGateway.forwardAllAgentMessages !== false : draft.botForwardAllAgentMessages
    });
  }

  function updateBot(value: string) {
    if (value === ADD_BOT_SELECT_VALUE) {
      onCreateBot();
      return;
    }
    if (value === "none") {
      onChange({ botConfigId: "", botConfigured: true, botEnabled: false });
      return;
    }
    const nextBot = botConfigs.find((config) => config.id === value);
    onChange({
      botConfigId: value,
      botConfigured: true,
      botEnabled: true,
      botForwardAllAgentMessages: nextBot ? nextBot.botGateway.forwardAllAgentMessages !== false : draft.botForwardAllAgentMessages
    });
  }

  const botScopeHint = t("Bot only forwards messages when opening the APP from miwu. CLI does not forward messages yet.");

  return (
    <div className="rounded-md border bg-muted/20 px-3 py-2">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="text-[12px] font-medium">{t("Bot")}</span>
          <Tooltip
            content={botScopeHint}
            contentClassName="w-[260px] max-w-[calc(100vw-64px)] whitespace-normal px-2 py-1.5 text-left font-medium leading-4 sm:w-[280px]"
            side="bottom"
          >
            <Button unstyled
              aria-label={botScopeHint}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25"
              type="button"
            >
              <Info
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
              />
            </Button>
          </Tooltip>
        </span>
        <Toggle checked={draft.botEnabled} onChange={updateEnabled} />
      </div>
      {draft.botEnabled ? (
        <div className="mt-3 space-y-3 border-t border-border/70 pt-3">
          <Field label={t("Select bot")} requirement="required" requirementLabel={requiredFieldLabel}>
            <SelectControl onChange={updateBot} options={options} value={selectedValue} />
          </Field>
          {selectedBot ? (
            <>
              <div className="flex items-center justify-between gap-3 rounded-md border bg-background px-3 py-2">
                <span className="text-[12px] font-medium">{t("Forward agent messages")}</span>
                <Toggle checked={draft.botForwardAllAgentMessages} onChange={(botForwardAllAgentMessages) => onChange({ botForwardAllAgentMessages })} />
              </div>
              <div className="rounded-md border bg-background p-3">
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <span className="text-[12px] font-medium">{t("Handoff")}</span>
                  <Toggle checked={draft.botHandoffEnabled} onChange={(botHandoffEnabled) => onChange({ botHandoffEnabled })} />
                </div>
                {draft.botHandoffEnabled ? (
                  <div className="mt-3 grid grid-cols-1 gap-3 border-t border-border/70 pt-3 sm:grid-cols-2">
                    <Field label={t("Idle seconds")} requirement="required" requirementLabel={requiredFieldLabel}>
                      <Input
                        min={30}
                        max={86400}
                        type="number"
                        value={draft.botHandoffIdleSeconds}
                        onChange={(event) => onChange({ botHandoffIdleSeconds: event.target.value })}
                      />
                    </Field>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

