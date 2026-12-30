import { Select } from "@/components/ui/select";
import { isLocalAgentLogin, isLocalAgentProviderPluginKey } from "@miwu/core/providers/plugin-templates";
import { providerRemovalPlan } from "../shared/provider-references";
import type { AppConfig } from "@miwu/core/contracts/app";
import { browserToolsEnabled } from "@miwu/core/runtime/features";
import {
  AddProviderDraft, AnimatedDisclosure, AnimatedIconSwap, AnimatedPopover, AnimatePresence, Badge,
  Braces, Button,
  Check, Checkbox, ChevronDown, CircleAlert, cn,
  copyTextToClipboard, createProviderCredentialDraft,
  Dialog, DialogBody, DialogContent, DialogFooter,
  DialogHeader, DialogTitle, Eye, EyeOff, Field, GatewayProviderConfig,
  GatewayProviderProbeResult, Globe, inferProviderNameFromBaseUrl, Input, KeyRound, KeyValueRowsControl, Label,
  LoaderCircle, mergeProviderModelLists,
  Plus, PopoverContent, providerApiKey,
  providerAccountConnectorApiKeySafetyIssue, providerAccountConnectorExample, ProviderAccountDraftMode, providerAccountModeOptions,
  providerAccountConnectorsTextWithNewApiUserBalanceTemplate, ProviderAccountTestPath,
  ProviderAccountTestResult, providerBaseUrl, ProviderCredentialDraft, ProviderDeepLinkRequest, providerCredentialDraftPatchFromJson, providerHttpJsonConnectorFromDraft,
  providerBrowserConnectorFromDraft, providerBrowserCredentialsOptions,
  ProviderConnectivityCheckReport, providerConnectivityApiKeyFromDraft, providerDeepLinkDisplayIcon, ProviderPreset, providerPresetIconUrls,
  providerGlobalBaseUrlForProbe, providerUsageFieldPatch, ProviderUsageFieldTarget, providerUsageMethodOptions, Search, SelectControl,
  RefreshCw, resolveProviderDeepLinkPreset, ShieldCheck, Textarea, translatedProviderProtocolLabel, translateOptions,
  translateProbeProtocolMessage, Trash2, useAppErrorText, useAppText, useEffect, useLayoutEffect, useMemo,
  useRef, useState, X, isPlainRecord
} from "../shared/index";
import { PopoverPortal } from "@/components/ui/popover";
import type { ChromeLoginImportJob, LocalAgentProviderCandidate, OpenRouterProviderCatalogItem, OpenRouterProviderCatalogRequest, ProviderAccountHttpJsonConnectorConfig, ProviderAccountWebContentJsonConnectorConfig } from "@miwu/core/contracts/app";

import { claudePoolId } from "@miwu/core/contracts/account-scheduler";

const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export { ProviderPipelineWorkspace as ProvidersView } from "./provider-pipeline";

export function DeleteProviderDialog({ config, index, disable, onClose, onConfirm }: {
  disable: boolean;
  config: AppConfig;
  index: number;
  onClose: () => void;
  onConfirm: (replacements: Map<string, string>) => Promise<void>;
}) {
  const t = useAppText();
  const [replacements, setReplacements] = useState(new Map<string, string>());
  const [busy, setBusy] = useState(false);
  const provider = config.Providers[index];
  const plan = useMemo(() => providerRemovalPlan(config, index, replacements, disable), [config, index, replacements, disable]);
  const name = provider.name || t("Unnamed provider");
  const baseUrl = provider.id === claudePoolId ? "Claude Code · miwu" : providerBaseUrl(provider);

  return (
    <Dialog onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t(disable ? "Disable provider" : "Delete Provider")}</DialogTitle>
          </div>
          <Button disabled={busy} aria-label={t("Close dialog")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>

        <DialogBody className="space-y-3">
          <p className="text-[13px] leading-relaxed text-foreground">
            {t(disable ? "Disable this provider and keep its configuration?" : "Delete this provider from the configuration?")}
          </p>
          <div className="space-y-1.5 rounded-lg bg-muted/55 px-3.5 py-2.5 text-[12px] text-muted-foreground">
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Name")}</span>
              <span className="min-w-0 truncate font-medium text-foreground" title={name}>{name}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Base URL")}</span>
              <span className="min-w-0 truncate font-mono text-[11px] text-foreground" title={baseUrl}>{baseUrl || t("Not set")}</span>
            </div>
          </div>
          {plan.targets.size > 0 && <>
            <p className="text-xs text-warning">{t(plan.choices.length
              ? "Choose replacement models to update all references."
              : "Add another provider or remove these model bindings first.")}</p>
            {[...plan.targets].map(([key, count]) =>
              <div className="grid gap-1 text-xs" key={key}>
                <span className="break-all">{key} · {count} {t("references")}</span>
                <span className="text-muted-foreground">{[...plan.locations.get(key) ?? []].join(", ")}</span>
                {plan.choices.length > 0 && <Select aria-label={t("Select model") + " · " + key}
                  value={replacements.get(key) ?? ""} disabled={busy}
                  onValueChange={value => setReplacements(new Map(replacements).set(key, value))}>
                  <option value="">{t("Select model")}</option>
                  {plan.choices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
                </Select>}
              </div>)}
          </>}
        </DialogBody>

        <DialogFooter>
          <Button disabled={busy} onClick={onClose} type="button" variant="outline">{t("Cancel")}</Button>
          <Button disabled={busy || !plan.next} onClick={async () => {
            setBusy(true);
            try { await onConfirm(replacements); } finally { setBusy(false); }
          }} type="button" variant="destructive">
            {!disable && <Trash2 className="h-3.5 w-3.5" />}
            {t(disable ? "Disable provider" : "Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ProviderDeepLinkDialog({
  busy,
  error,
  iconLoading = false,
  modelsLoading = false,
  onClose,
  onSubmit,
  presetsLoaded = true,
  request
}: {
  busy: boolean;
  error: string;
  iconLoading?: boolean;
  modelsLoading?: boolean;
  onClose: () => void;
  onSubmit: () => Promise<void>;
  presetsLoaded?: boolean;
  request: ProviderDeepLinkRequest;
}) {
  const t = useAppText();
  const provider = request.provider;
  const manifest = request.manifest;
  const displayName = provider ? provider.name?.trim() || inferProviderNameFromBaseUrl(provider.baseUrl) : "";
  const providerPreset = provider ? resolveProviderDeepLinkPreset(provider) : undefined;
  const showExternalProviderWarnings = Boolean(provider && presetsLoaded && !providerPreset);
  const providerIconUrl = provider ? providerDeepLinkDisplayIcon(provider) : "";
  const modelPreview = provider?.models.slice(0, 8) ?? [];
  const actionLoading = busy || Boolean(provider && (iconLoading || modelsLoading));

  return (
    <Dialog onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[580px]">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{provider ? t("Import Provider") : manifest ? t("Import Provider Manifest") : t("Provider link failed")}</DialogTitle>
          </div>
          <Button aria-label={t("Close dialog")} disabled={busy} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>

        <DialogBody>
          {provider ? (
            <div className="space-y-3">
              {showExternalProviderWarnings ? (
                <div className="rounded-md border bg-muted/30 px-3 py-2.5">
                  <div className="flex items-start gap-2 text-[12px] font-medium text-foreground">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{t("External provider link")}</span>
                  </div>
                  <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                    {t("This provider link came from an external website. Review details before importing.")}
                  </div>
                </div>
              ) : null}
              <div className="flex min-w-0 items-center gap-3 rounded-md border bg-background px-3 py-2.5">
                <div className="relative shrink-0">
                  <ProviderPresetIcon className="h-10 w-10 rounded-md" iconUrl={providerIconUrl} preset={providerPreset} />
                  {iconLoading ? (
                    <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border bg-background">
                      <LoaderCircle className="h-2.5 w-2.5 animate-spin text-muted-foreground" />
                    </span>
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-foreground">{displayName}</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={provider.baseUrl}>{provider.baseUrl}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-2">
                <ProviderDeepLinkDetail label={t("Name")} value={displayName} />
                <ProviderDeepLinkDetail label={t("Protocol")} value={provider.protocol ? translatedProviderProtocolLabel(provider.protocol, t) : t("Detected automatically")} />
                <ProviderDeepLinkDetail className="sm:col-span-2" label={t("Base URL")} value={provider.baseUrl} mono />
                {manifest ? (
                  <ProviderDeepLinkDetail className="sm:col-span-2" label={t("Manifest URL")} value={manifest.url} mono />
                ) : null}
                {provider.source ? (
                  <ProviderDeepLinkDetail className="sm:col-span-2" label={t("Provider website")} value={provider.source} mono />
                ) : null}
                <ProviderDeepLinkDetail
                  label={t("API key")}
                  value={provider.apiKey ? t("API key included") : t("API key not included")}
                />
                <ProviderDeepLinkDetail
                  label={t("Fetch usage")}
                  value={provider.account?.enabled === false ? t("Disabled") : t("Enabled")}
                />
                <ProviderDeepLinkDetail
                  label={t("Models")}
                  value={provider.models.length > 0 ? String(provider.models.length) : t("Models will be detected automatically.")}
                />
              </div>

              {modelPreview.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {modelPreview.map((model) => (
                    <Badge key={model} variant="outline">
                      <span className="max-w-[210px] truncate" title={provider.modelDisplayNames?.[model] ?? model}>
                        {provider.modelDisplayNames?.[model] ?? model}
                      </span>
                    </Badge>
                  ))}
                  {provider.models.length > modelPreview.length ? (
                    <Badge variant="secondary">+{provider.models.length - modelPreview.length}</Badge>
                  ) : null}
                </div>
              ) : null}

            </div>
          ) : manifest ? (
            <div className="space-y-3">
              <div className="rounded-md border bg-muted/30 px-3 py-2.5">
                <div className="flex items-start gap-2 text-[12px] font-medium text-foreground">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{t("Remote provider manifest")}</span>
                </div>
                <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                  {t("miwu will fetch this HTTPS manifest with strict safety checks before showing provider details.")}
                </div>
              </div>
              <ProviderDeepLinkDetail label={t("Manifest URL")} value={manifest.url} mono />
            </div>
          ) : (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5">
              <div className="flex items-start gap-2 text-[12px] font-medium text-destructive">
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{request.error || t("Invalid")}</span>
              </div>
            </div>
          )}

          {error ? (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{t(error)}</span>
            </div>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button disabled={busy} onClick={onClose} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          {provider || manifest ? (
            <Button disabled={actionLoading} onClick={() => void onSubmit()} type="button">
              <AnimatedIconSwap iconKey={actionLoading ? "busy" : "plus"}>
                {actionLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              </AnimatedIconSwap>
              {actionLoading ? t("Loading") : provider ? t("Import") : t("Fetch manifest")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProviderDeepLinkDetail({
  className,
  label,
  mono = false,
  value
}: {
  className?: string;
  label: string;
  mono?: boolean;
  value: string;
}) {
  return (
    <div className={cn("min-w-0 rounded-md border bg-background px-3 py-2", className)}>
      <div className="truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("mt-1 min-w-0 truncate text-[12px] text-foreground", mono && "font-mono text-[11px]")} title={value}>
        {value}
      </div>
    </div>
  );
}

function ProviderPresetIcon({ className, iconUrl: explicitIconUrl, preset }: { className?: string; iconUrl?: string; preset?: ProviderPreset }) {
  const [failed, setFailed] = useState(false);
  const resolvedIconUrl = explicitIconUrl || (preset ? providerPresetIconUrls[preset.id] : "");
  const iconUrl = !failed ? resolvedIconUrl : "";
  const label = preset?.name.trim().slice(0, 1).toUpperCase() || "";

  useEffect(() => {
    setFailed(false);
  }, [preset?.id, resolvedIconUrl]);

  if (iconUrl) {
    return (
      <span className={cn("flex shrink-0 items-center justify-center overflow-hidden border bg-background", className)}>
        <img
          alt=""
          className="h-full w-full object-cover"
          draggable={false}
          onError={() => setFailed(true)}
          src={iconUrl}
        />
      </span>
    );
  }

  return (
    <span className={cn("flex shrink-0 items-center justify-center border bg-muted text-[10px] font-semibold text-muted-foreground", className)}>
      {label || <Globe className="h-3.5 w-3.5" />}
    </span>
  );
}


const localAgentProviderPluginSuffixes: Record<Exclude<LocalAgentProviderCandidate["kind"], "opencode">, string[]> = {
  "claude-code": ["-claude-code-oauth", "-claude-code-oauth-internal"],
  codex: ["-codex-oauth", "-codex-oauth-internal"],
  grok: ["-grok-cli-oauth", "-grok-cli-oauth-internal"],
  kimi: ["-kimi-cli-oauth", "-kimi-cli-oauth-internal", "-kimi-cli-api-key", "-kimi-cli-api-key-internal"],
  zcode: ["-zcode-api-key", "-zcode-api-key-internal"]
};

export function localAgentProviderPluginSuffixesForCandidate(candidate: LocalAgentProviderCandidate): string[] {
  if (candidate.kind === "opencode") {
    const providerId = candidate.id.startsWith("opencode-go-") ? "opencode-go" : "opencode";
    const baseSuffix = `-${providerId}-${candidate.protocol.replaceAll("_", "-")}-api-key`;
    return [baseSuffix, `${baseSuffix}-internal`];
  }
  return localAgentProviderPluginSuffixes[candidate.kind];
}

export function localAgentProviderAlreadyImported(
  candidate: LocalAgentProviderCandidate,
  providers: GatewayProviderConfig[],
  providerPlugins: unknown[]
): boolean {
  const suffixes = localAgentProviderPluginSuffixesForCandidate(candidate);
  const localProviders = providers.filter(provider => isLocalAgentLogin(providerApiKey(provider)));
  const localProviderNames = new Set(localProviders
    .flatMap((provider) => [
      provider.name,
      provider.id ?? "",
      provider.id && provider.type ? `${provider.id}::${provider.type}` : "",
      provider.type ? `${provider.name}::${provider.type}` : ""
    ])
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean));
  if (localProviderNames.size === 0) {
    return false;
  }

  const candidateProviderExists = localProviders.some((provider) =>
    provider.name.trim().toLowerCase().startsWith(candidate.name.toLowerCase())
  );
  if (candidateProviderExists) {
    return true;
  }

  return providerPlugins.some((plugin) => {
    const key = isPlainRecord(plugin) && typeof plugin.key === "string" ? plugin.key : "";
    const providerName = isPlainRecord(plugin) && typeof plugin.providerName === "string" ? plugin.providerName : "";
    return (
      isLocalAgentProviderPluginKey(key) &&
      suffixes.some((suffix) => key.endsWith(suffix)) &&
      localProviderNames.has(providerName.trim().toLowerCase())
    );
  });
}


function ProviderApiKeyInput({
  onChange,
  resetProbe,
  value
}: {
  onChange: (value: string, resetProbe?: boolean) => void;
  resetProbe?: boolean;
  value: string;
}) {
  const t = useAppText();
  const [visible, setVisible] = useState(false);
  const label = visible ? "Hide API key" : "Show API key";

  return (
    <div className="relative min-w-0">
      <Input
        className="pr-9"
        type={visible ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value, resetProbe)}
      />
      <Button
        aria-label={t(label)}
        aria-pressed={visible}
        className="absolute right-1 top-1/2 h-6 w-6 -translate-y-1/2"
        onClick={() => setVisible((current) => !current)}
        onMouseDown={(event) => event.preventDefault()}
        size="iconSm"
        title={t(label)}
        type="button"
        variant="ghost"
      >
        {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </Button>
    </div>
  );
}


export function uniqueProviderProbeProtocolRows(
  protocols: GatewayProviderProbeResult["protocols"]
): GatewayProviderProbeResult["protocols"] {
  const rows = new Map<string, GatewayProviderProbeResult["protocols"][number]>();
  for (const item of protocols) {
    const key = JSON.stringify([item.model, item.protocol, item.endpoint]);
    const current = rows.get(key);
    if (!current || (!current.supported && item.supported)) {
      rows.set(key, item);
    }
  }
  return [...rows.values()];
}


export function ProviderCredentialSettings({
  draft,
  managed = false,
  onChange
}: {
  draft: AddProviderDraft;
  managed?: boolean;
  onChange: (patch: Partial<AddProviderDraft>, resetProbe?: boolean) => void;
}) {
  const t = useAppText();
  const formatError = useAppErrorText();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState("");

  function addCredential() {
    onChange({
      credentials: [
        ...draft.credentials,
        createProviderCredentialDraft(draft.credentials.length)
      ]
    }, true);
    setImportError("");
  }

  function updateCredential(index: number, patch: Partial<ProviderCredentialDraft>) {
    onChange({
      credentials: draft.credentials.map((credential, credentialIndex) =>
        credentialIndex === index ? { ...credential, ...patch } : credential
      )
    }, true);
  }

  function removeCredential(index: number) {
    onChange({
      credentials: draft.credentials.filter((_, credentialIndex) => credentialIndex !== index)
    }, true);
  }

  async function importCredentialFile(file: File | undefined) {
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      const patch = providerCredentialDraftPatchFromJson(text);
      if (typeof patch === "string") {
        setImportError(formatError(new Error(patch)));
        return;
      }
      onChange(patch, true);
      setImportError("");
    } catch (error) {
      setImportError(formatError(error));
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  return (
    <div className="space-y-3">
      {!managed && <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Label className="text-[12px] font-semibold">{t("Pool keys")}</Label>
          <div className="mt-0.5 text-[12px] leading-5 text-muted-foreground">{t("Use multiple API keys with optional priorities, weights, and limits.")}</div>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <input
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => void importCredentialFile(event.target.files?.[0])}
            ref={fileInputRef}
            type="file"
          />
          <Button className="h-8 px-2" onClick={() => fileInputRef.current?.click()} type="button" variant="outline">
            <Braces className="h-3.5 w-3.5" />
            {t("Import JSON")}
          </Button>
          <Button className="h-8 px-2" onClick={addCredential} type="button" variant="outline">
            <Plus className="h-3.5 w-3.5" />
            {t("Add key")}
          </Button>
        </div>
      </div>}

      {draft.credentials.length === 0 ? (
        <div className="rounded-md border border-dashed bg-muted/30 px-3 py-4 text-center text-[12px] text-muted-foreground">
          {t("No provider credentials configured")}
        </div>
      ) : (
        <div className="space-y-2">
          {draft.credentials.map((credential, index) => (
            <ProviderCredentialRow
              credential={credential}
              index={index}
              key={`credential-${index}`}
              onChange={(patch) => updateCredential(index, patch)}
              onRemove={() => removeCredential(index)}
            />
          ))}
        </div>
      )}

      {importError ? (
        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{t(importError)}</span>
        </div>
      ) : null}
    </div>
  );
}

function ProviderCredentialRow({
  credential,
  index,
  onChange,
  onRemove
}: {
  credential: ProviderCredentialDraft;
  index: number;
  onChange: (patch: Partial<ProviderCredentialDraft>) => void;
  onRemove: () => void;
}) {
  const t = useAppText();
  const label = credential.name || `key-${index + 1}`;
  const [advancedOpen, setAdvancedOpen] = useState(
    () => Boolean(
      credential.limitsText.trim() ||
      credential.priority.trim() ||
      credential.weight.trim()
    )
  );

  return (
    <div className="rounded-md border bg-muted/20 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[auto_minmax(140px,0.75fr)_minmax(180px,1fr)_auto]">
        <div className="flex items-end pb-2">
          <Checkbox
            aria-label={`${t("Enable")} ${label}`}
            checked={credential.enabled}
            onCheckedChange={(enabled) => onChange({ enabled })}
          />
        </div>
        <Field label={t("Name")}>
          <Input value={credential.name} onChange={(event) => onChange({ name: event.target.value })} />
        </Field>
        {credential.authRef?.match(/^(codex|claude):/) ? <Field label={credential.authRef.startsWith("claude:") ? "Claude OAuth" : "Codex OAuth"}>
          <span className="text-xs text-muted-foreground">{t("Account scheduler")} · {label}</span>
        </Field> : <Field label={credential.authRef !== undefined ? t("Imported Kimi OAuth provider ID") : t("API key")}>
          {credential.authRef !== undefined
            ? <Input value={credential.authRef} onChange={e => onChange({ authRef: e.target.value })} />
            : <ProviderApiKeyInput value={credential.apiKey} onChange={(apiKey) => onChange({ apiKey })} />}
          <Button unstyled type="button" className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onChange({ apiKey: "", authRef: credential.authRef === undefined ? "" : undefined })}>
            {credential.authRef === undefined ? t("Use OAuth reference") : t("Use API key")}
          </Button>
        </Field>}
        <div className="flex items-end justify-end">
          <Button aria-label={`${t("Remove")} ${label}`} onClick={onRemove} size="iconSm" title={t("Remove")} type="button" variant="ghost">
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <Button
        aria-expanded={advancedOpen}
        className="mt-3 flex h-8 w-full items-center justify-between gap-3 rounded-md border bg-background px-3 text-left text-[12px] font-medium transition-colors hover:bg-muted/40"
        onClick={() => setAdvancedOpen((value) => !value)}
        type="button"
        unstyled
      >
        <span className="min-w-0 truncate">{t("Advanced key options")}</span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", advancedOpen && "rotate-180")} />
      </Button>
      <AnimatePresence initial={false}>
        {advancedOpen ? (
          <AnimatedDisclosure key="credential-row-advanced">
            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-border/60 pt-3 sm:grid-cols-2">
              <Field label={t("Priority")}>
                <Input min={1} placeholder={String(index + 1)} type="number" value={credential.priority} onChange={(event) => onChange({ priority: event.target.value })} />
              </Field>
              <Field label={t("Weight")}>
                <Input min={1} placeholder="1" type="number" value={credential.weight} onChange={(event) => onChange({ weight: event.target.value })} />
              </Field>
              <Field className="sm:col-span-2" label={t("Limits JSON")}>
                <Textarea
                  className="min-h-[76px] font-mono text-[11px]"
                  placeholder={`{\n  "rpm": 60,\n  "tpm": 100000\n}`}
                  value={credential.limitsText}
                  onChange={(event) => onChange({ limitsText: event.target.value })}
                />
              </Field>
            </div>
          </AnimatedDisclosure>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export function ProviderUsageSettings({
  customEndpoint,
  draft,
  onChange,
  probe
}: {
  customEndpoint: boolean;
  draft: AddProviderDraft;
  onChange: (patch: Partial<AddProviderDraft>, resetProbe?: boolean) => void;
  probe?: GatewayProviderProbeResult;
}) {
  const t = useAppText();
  const formatError = useAppErrorText();
  const [testLoading, setTestLoading] = useState(false);
  const [testResult, setTestResult] = useState<ProviderAccountTestResult>();
  const [testError, setTestError] = useState("");
  const [chromeImportJob, setChromeImportJob] = useState<ChromeLoginImportJob>();
  const [chromeImportLoading, setChromeImportLoading] = useState(false);
  const [chromeImportMessage, setChromeImportMessage] = useState("");
  const [newApiUserId, setNewApiUserId] = useState("");
  const modeOptions = translateOptions(providerAccountModeOptions, t);
  const globalBaseUrl = providerGlobalBaseUrlForProbe(draft.baseUrl, probe, draft.selectedProtocols);
  const usageApiKey = providerConnectivityApiKeyFromDraft(draft);
  const isJsonUsageMode = draft.accountMode === "http-json" || draft.accountMode === "browser";
  const showNewApiUserBalanceTemplate = probe?.detectedProvider === "new-api" ||
    draft.accountConnectorsText.includes("new-api-key-usage") ||
    draft.accountConnectorsText.includes("new-api-user-self");

  useEffect(() => {
    setTestResult(undefined);
    setTestError("");
  }, [draft.accountConnectorsText, draft.accountMode, draft.usageBrowserCredentials, draft.usageBrowserHeaderTemplates, draft.usageBrowserLoginUrl, draft.usageBrowserRequestOrigin, draft.usageRequestUrl, draft.usageRequestMethod]);

  useEffect(() => {
    setChromeImportJob(undefined);
    setChromeImportMessage("");
  }, [draft.accountMode, draft.usageBrowserLoginUrl, draft.usageBrowserRequestOrigin, draft.usageRequestUrl]);

  useEffect(() => {
    if (!chromeImportJob || chromeImportJob.status !== "pending" || !window.miwu?.getChromeLoginImport) {
      return;
    }
    const interval = window.setInterval(() => {
      void window.miwu?.getChromeLoginImport?.(chromeImportJob.id).then((job) => {
        if (job) {
          setChromeImportJob(job);
        }
      });
    }, 2000);
    return () => window.clearInterval(interval);
  }, [chromeImportJob]);

  async function testUsageRequest() {
    if (!window.miwu?.testProviderAccountConnector) {
      setTestError(t("Request failed."));
      return;
    }
    const connector = draft.accountMode === "raw"
      ? providerRawAccountTestConnector(draft.accountConnectorsText)
      : draft.accountMode === "browser"
        ? providerBrowserConnectorFromDraft(draft, { requireMeters: false })
        : providerHttpJsonConnectorFromDraft(draft, { requireMeters: false });
    if (typeof connector === "string") {
      setTestError(formatError(new Error(connector)));
      return;
    }
    const safetyIssue = providerAccountConnectorApiKeySafetyIssue(connector, {
      apiKey: usageApiKey,
      baseUrl: globalBaseUrl,
      providerName: draft.name.trim(),
      providerPresetId: draft.presetId
    });
    if (safetyIssue) {
      setTestError(formatError(new Error(safetyIssue.message)));
      return;
    }

    setTestLoading(true);
    setTestError("");
    try {
      const result = await window.miwu.testProviderAccountConnector({
        apiKey: connector.type === "http-json" ? usageApiKey : undefined,
        baseUrl: draft.baseUrl.trim(),
        connector,
        providerName: draft.name.trim()
      });
      setTestResult(result);
    } catch (error) {
      setTestResult(undefined);
      setTestError(formatError(error));
    } finally {
      setTestLoading(false);
    }
  }

  async function openBrowserLogin() {
    if (!window.miwu?.openBuiltInBrowser) {
      setTestError(t("Built-in browser is unavailable."));
      return;
    }
    const targetUrl = browserLoginTargetUrl(draft);
    if (!targetUrl) {
      setTestError(t("Browser login URL or usage request URL is required."));
      return;
    }
    setTestError("");
    try {
      await window.miwu.openBuiltInBrowser(targetUrl);
    } catch (error) {
      setTestError(formatError(error));
    }
  }

  async function startChromeImportFromBrowserConfig() {
    if (!window.miwu?.startChromeLoginImport) {
      setTestError(t("Chrome login import is unavailable."));
      return;
    }
    const domains = browserChromeImportDomains(draft);
    if (domains.length === 0) {
      setTestError(t("Browser login URL or usage request URL is required."));
      return;
    }
    setChromeImportLoading(true);
    setChromeImportMessage("");
    setTestError("");
    try {
      const job = await window.miwu.startChromeLoginImport({
        domains,
        openConfirmationPage: true,
        target: "browser"
      });
      setChromeImportJob(job);
      setChromeImportMessage(t("Chrome import started. If the page did not open in Chrome, copy the extension import URL into the Chrome extension popup."));
    } catch (error) {
      setChromeImportJob(undefined);
      setTestError(formatError(error));
    } finally {
      setChromeImportLoading(false);
    }
  }

  async function copyChromeImportUrl(kind: "confirm" | "import") {
    const url = kind === "confirm" ? chromeImportJob?.confirmUrl : chromeImportJob?.importUrl;
    if (!url) {
      return;
    }
    await copyTextToClipboard(url);
    setChromeImportMessage(t(kind === "confirm" ? "Confirmation page URL copied." : "Extension import URL copied."));
  }

  function selectPath(target: ProviderUsageFieldTarget, path: string) {
    onChange(providerUsageFieldPatch(target, path));
  }

  function insertNewApiUserBalanceTemplate() {
    onChange({
      accountConnectorsText: providerAccountConnectorsTextWithNewApiUserBalanceTemplate(
        draft.accountConnectorsText,
        globalBaseUrl,
        newApiUserId
      )
    });
  }

  return (
    <div className="sm:col-span-2 space-y-3 rounded-md border bg-background/60 p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <Label className="flex min-w-0 items-center gap-2 text-[12px] font-semibold">
          <Checkbox
            checked={draft.accountEnabled}
            onCheckedChange={(checked) => onChange({ accountEnabled: checked })}
          />
          <span className="min-w-0 truncate">{t("Fetch usage")}</span>
        </Label>
      </div>

      {draft.accountEnabled ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t("Usage mode")}>
            <SelectControl
              onChange={(accountMode) => onChange({ accountMode: accountMode as ProviderAccountDraftMode })}
              options={modeOptions}
              value={draft.accountMode}
            />
          </Field>
          <Field label={t("Refresh interval ms")}>
            <Input
              min={30000}
              placeholder="300000"
              type="number"
              value={draft.accountRefreshIntervalMs}
              onChange={(event) => onChange({ accountRefreshIntervalMs: event.target.value })}
            />
          </Field>

          {draft.accountMode === "standard" ? (
            <div className="sm:col-span-2 rounded-md border bg-muted/30 px-3 py-2 text-[12px] leading-5 text-muted-foreground">
              {t("Standard usage endpoint will try provider-hosted miwu account endpoints.")}
              {customEndpoint ? <span> {t("Switch to HTTP JSON request to configure method, URL, headers, body, and response fields.")}</span> : null}
            </div>
          ) : null}

          {isJsonUsageMode ? (
            <div className="sm:col-span-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("Method")}>
                <SelectControl
                  onChange={(usageRequestMethod) => onChange({ usageRequestMethod: usageRequestMethod as "GET" | "POST" })}
                  options={providerUsageMethodOptions}
                  value={draft.usageRequestMethod}
                />
              </Field>
              <Field label={t("Usage request URL")}>
                <Input
                  placeholder="https://api.vendor.com/account"
                  value={draft.usageRequestUrl}
                  onChange={(event) => onChange({ usageRequestUrl: event.target.value })}
                />
              </Field>
              {draft.accountMode === "browser" ? (
                <>
                  <div className="sm:col-span-2 rounded-md border bg-muted/30 px-3 py-2 text-[12px] leading-5 text-muted-foreground">
                    {t("Browser request uses miwu Desktop's built-in browser login state. Sign in in the in-app browser before testing.")}
                  </div>
                  <Field className="sm:col-span-2" label={t("Browser login URL")}>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                      <Input
                        placeholder="https://vendor.example.com/login"
                        value={draft.usageBrowserLoginUrl}
                        onChange={(event) => onChange({ usageBrowserLoginUrl: event.target.value })}
                      />
                      <Button size="sm" type="button" variant="outline" onClick={() => void openBrowserLogin()}>
                        <KeyRound className="h-3.5 w-3.5" />
                        {t("Open login browser")}
                      </Button>
                      {browserToolsEnabled && <Button disabled={chromeImportLoading} size="sm" type="button" variant="outline" onClick={() => void startChromeImportFromBrowserConfig()}>
                        {chromeImportLoading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                        {t("Import from Chrome")}
                      </Button>}
                    </div>
                  </Field>
                  <Field label={t("Browser storage origin")}>
                    <Input
                      placeholder={browserEndpointOrigin(draft.usageBrowserLoginUrl) || browserEndpointOrigin(draft.usageRequestUrl) || "https://vendor.example.com"}
                      value={draft.usageBrowserRequestOrigin}
                      onChange={(event) => onChange({ usageBrowserRequestOrigin: event.target.value })}
                    />
                    <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      {t("Origin used to read browser storage before fetching the usage URL.")}
                    </div>
                  </Field>
                  <Field label={t("Fetch credentials")}>
                    <SelectControl
                      onChange={(usageBrowserCredentials) => onChange({ usageBrowserCredentials: usageBrowserCredentials as AddProviderDraft["usageBrowserCredentials"] })}
                      options={translateOptions(providerBrowserCredentialsOptions, t)}
                      value={draft.usageBrowserCredentials}
                    />
                    <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      {t("Use omit for token headers when the API returns Access-Control-Allow-Origin: *.")}
                    </div>
                  </Field>
                  <Field label={t("Browser timeout ms")}>
                    <Input
                      min={1000}
                      placeholder="15000"
                      type="number"
                      value={draft.usageBrowserTimeoutMs}
                      onChange={(event) => onChange({ usageBrowserTimeoutMs: event.target.value })}
                    />
                  </Field>
                  <Field className="sm:col-span-2" label={t("Browser header templates")}>
                    <KeyValueRowsControl
                      addLabel={t("Add browser header template")}
                      rows={draft.usageBrowserHeaderTemplates}
                      onChange={(usageBrowserHeaderTemplates) => onChange({ usageBrowserHeaderTemplates })}
                    />
                    <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                      {t("Use ${localStorage.token} or ${sessionStorage.token} in values.")}
                    </div>
                  </Field>
                  {chromeImportJob || chromeImportMessage ? (
                    <div className="sm:col-span-2 rounded-md border bg-muted/20 px-3 py-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        {chromeImportJob ? <Badge variant={chromeImportJob.status === "completed" ? "success" : "outline"}>{t("Chrome import")} · {chromeImportJob.status}</Badge> : null}
                        {chromeImportJob?.result ? (
                          <span className="text-[11px] text-muted-foreground">
                            {chromeImportJob.result.imported} {t("imported")}, {chromeImportJob.result.skipped} {t("skipped")}
                          </span>
                        ) : null}
                        {chromeImportJob?.status === "pending" ? (
                          <>
                            <Button size="sm" type="button" variant="outline" onClick={() => void copyChromeImportUrl("import")}>
                              {t("Copy import URL")}
                            </Button>
                            <Button size="sm" type="button" variant="outline" onClick={() => void copyChromeImportUrl("confirm")}>
                              {t("Copy page URL")}
                            </Button>
                          </>
                        ) : null}
                      </div>
                      {chromeImportMessage ? <div className="mt-1 text-[12px] leading-5 text-muted-foreground">{chromeImportMessage}</div> : null}
                    </div>
                  ) : null}
                </>
              ) : null}
              <Field className="sm:col-span-2" label={t("Headers")}>
                <KeyValueRowsControl
                  addLabel={t("Add header")}
                  rows={draft.usageRequestHeaders}
                  onChange={(usageRequestHeaders) => onChange({ usageRequestHeaders })}
                />
              </Field>
              <Field className="sm:col-span-2" label={t("Body")}>
                <Textarea
                  className="min-h-[92px] font-mono text-[11px]"
                  placeholder={`{\n  "query": "usage"\n}`}
                  value={draft.usageRequestBodyText}
                  onChange={(event) => onChange({ usageRequestBodyText: event.target.value })}
                />
              </Field>

              <Field label={t("Balance remaining field")}>
                <Input placeholder="$.balance.remaining" value={draft.usageBalanceRemainingPath} onChange={(event) => onChange({ usageBalanceRemainingPath: event.target.value })} />
              </Field>
              <Field label={t("Balance total field")}>
                <Input placeholder="$.totalCredits" value={draft.usageBalanceLimitPath} onChange={(event) => onChange({ usageBalanceLimitPath: event.target.value })} />
              </Field>
              <Field label={t("Balance used field")}>
                <Input placeholder="$.totalUsage" value={draft.usageBalanceUsedPath} onChange={(event) => onChange({ usageBalanceUsedPath: event.target.value })} />
              </Field>
              <Field label={t("Balance unit")}>
                <Input placeholder="USD" value={draft.usageBalanceUnit} onChange={(event) => onChange({ usageBalanceUnit: event.target.value })} />
              </Field>
              <Field label={t("Subscription remaining field")}>
                <Input placeholder="$.subscription.remaining" value={draft.usageSubscriptionRemainingPath} onChange={(event) => onChange({ usageSubscriptionRemainingPath: event.target.value })} />
              </Field>
              <Field label={t("Subscription limit field")}>
                <Input placeholder="$.subscription.limit" value={draft.usageSubscriptionLimitPath} onChange={(event) => onChange({ usageSubscriptionLimitPath: event.target.value })} />
              </Field>
              <Field label={t("Subscription reset field")}>
                <Input placeholder="$.subscription.resetAt" value={draft.usageSubscriptionResetPath} onChange={(event) => onChange({ usageSubscriptionResetPath: event.target.value })} />
              </Field>
              <Field label={t("Subscription unit")}>
                <Input placeholder="tokens" value={draft.usageSubscriptionUnit} onChange={(event) => onChange({ usageSubscriptionUnit: event.target.value })} />
              </Field>
              <Field label={t("Status field")}>
                <Input placeholder="$.status" value={draft.usageStatusPath} onChange={(event) => onChange({ usageStatusPath: event.target.value })} />
              </Field>
              <Field label={t("Message field")}>
                <Input placeholder="$.message" value={draft.usageMessagePath} onChange={(event) => onChange({ usageMessagePath: event.target.value })} />
              </Field>

              <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
                <Button disabled={testLoading} onClick={() => void testUsageRequest()} size="sm" type="button" variant="outline">
                  <AnimatedIconSwap iconKey={testLoading ? "testing" : "check"}>
                    {testLoading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                  </AnimatedIconSwap>
                  {t(draft.accountMode === "browser" ? "Test browser request" : "Test usage request")}
                </Button>
                {testResult ? <Badge variant={testResult.meters.length > 0 ? "success" : "outline"}>{testResult.meters.length} {t("meters")}</Badge> : null}
              </div>

              {testResult ? (
                <ProviderUsageTestResultPanel result={testResult} onSelectPath={selectPath} />
              ) : null}
            </div>
          ) : null}

          {draft.accountMode === "raw" ? (
            <div className="sm:col-span-2 space-y-2">
              <Field label={t("Connectors JSON")}>
                <Textarea
                  className="min-h-[180px] font-mono text-[11px]"
                  value={draft.accountConnectorsText}
                  onChange={(event) => onChange({ accountConnectorsText: event.target.value })}
                />
                <div className="flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="min-w-0 truncate">{t("Supports standard, http-json, webcontent-json, plugin, and local-estimate connectors.")}</span>
                  <Button unstyled
                    className="shrink-0 text-primary hover:underline"
                    type="button"
                    onClick={() => onChange({ accountConnectorsText: providerAccountConnectorExample() })}
                  >
                    {t("Insert example")}
                  </Button>
                </div>
              </Field>
              {showNewApiUserBalanceTemplate ? (
                <div className="grid grid-cols-1 items-end gap-2 rounded-md border border-border/60 bg-muted/20 p-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <div className="min-w-0 space-y-1">
                    <Label className="text-[11px] font-medium text-muted-foreground">{t("New API user ID")}</Label>
                    <Input
                      placeholder="<user-id>"
                      value={newApiUserId}
                      onChange={(event) => setNewApiUserId(event.target.value)}
                    />
                  </div>
                  <Button size="sm" type="button" variant="outline" onClick={insertNewApiUserBalanceTemplate}>
                    {t("Insert New API user balance")}
                  </Button>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={testLoading} onClick={() => void testUsageRequest()} size="sm" type="button" variant="outline">
                  <AnimatedIconSwap iconKey={testLoading ? "testing" : "check"}>
                    {testLoading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                  </AnimatedIconSwap>
                  {t("Test first JSON connector")}
                </Button>
                {testResult ? <Badge variant={testResult.meters.length > 0 ? "success" : "outline"}>{testResult.meters.length} {t("meters")}</Badge> : null}
              </div>
              {testResult ? (
                <ProviderUsageTestResultPanel result={testResult} onSelectPath={() => undefined} />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {testError ? (
        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{t(testError)}</span>
        </div>
      ) : null}
    </div>
  );
}

function providerRawAccountTestConnector(
  connectorsText: string
): ProviderAccountHttpJsonConnectorConfig | ProviderAccountWebContentJsonConnectorConfig | string {
  let connectors: unknown;
  try {
    connectors = JSON.parse(connectorsText.trim() || "[]");
  } catch (error) {
    return `Account connectors JSON is invalid: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (!Array.isArray(connectors)) {
    return "Account connectors must be a JSON array.";
  }
  const connector = connectors.find((item) =>
    isPlainRecord(item) && (item.type === "http-json" || item.type === "webcontent-json")
  );
  if (!isPlainRecord(connector)) {
    return "Add an http-json or webcontent-json connector to test.";
  }
  if (connector.type === "webcontent-json") {
    return {
      ...(connector as ProviderAccountWebContentJsonConnectorConfig),
      method: connector.method === "POST" ? "POST" : "GET",
      type: "webcontent-json"
    };
  }
  return {
    ...(connector as ProviderAccountHttpJsonConnectorConfig),
    auth: connector.auth === "provider-api-key-raw" || connector.auth === "none" ? connector.auth : "provider-api-key",
    method: connector.method === "POST" ? "POST" : "GET",
    type: "http-json"
  };
}

function browserLoginTargetUrl(draft: AddProviderDraft): string {
  return [
    draft.usageBrowserLoginUrl,
    draft.usageBrowserRequestOrigin,
    browserEndpointOrigin(draft.usageRequestUrl),
    draft.usageRequestUrl
  ].map((item) => item.trim()).find(isHttpBrowserUrl) ?? "";
}

function browserChromeImportDomains(draft: AddProviderDraft): string[] {
  return [...new Set([
    draft.usageBrowserLoginUrl,
    draft.usageBrowserRequestOrigin,
    draft.usageRequestUrl
  ].flatMap(browserImportDomainCandidates).filter(Boolean))];
}

function browserImportDomainCandidates(value: string): string[] {
  try {
    const host = new URL(value.trim()).hostname.toLowerCase();
    if (!host || host === "localhost" || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
      return host ? [host] : [];
    }
    const parts = host.split(".");
    const candidates = [host];
    if (parts.length > 2) {
      candidates.push(parts.slice(-2).join("."));
    }
    return candidates;
  } catch {
    return [];
  }
}

function browserEndpointOrigin(endpoint: string): string {
  try {
    const url = new URL(endpoint.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : "";
  } catch {
    return "";
  }
}

function isHttpBrowserUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function ProviderUsageTestResultPanel({
  onSelectPath,
  result
}: {
  onSelectPath: (target: ProviderUsageFieldTarget, path: string) => void;
  result: ProviderAccountTestResult;
}) {
  const t = useAppText();
  const visiblePaths = result.paths.slice(0, 120);

  return (
    <div className="sm:col-span-2 rounded-md border bg-muted/20">
      <div className="flex min-w-0 items-center justify-between gap-2 border-b px-3 py-2">
        <div className="min-w-0 truncate text-[12px] font-semibold">{t("Response fields")}</div>
        <Badge variant="outline">{result.paths.length}</Badge>
      </div>
      {visiblePaths.length === 0 ? (
        <div className="px-3 py-6 text-center text-[12px] text-muted-foreground">{t("No response fields")}</div>
      ) : (
        <div className="max-h-[260px] overflow-auto p-2">
          <div className="space-y-1.5">
            {visiblePaths.map((item) => (
              <ProviderUsagePathRow item={item} key={item.path} onSelectPath={onSelectPath} />
            ))}
          </div>
          {result.paths.length > visiblePaths.length ? (
            <div className="px-1 py-2 text-[11px] text-muted-foreground">
              {t("Showing first response fields only.")}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ProviderUsagePathRow({
  item,
  onSelectPath
}: {
  item: ProviderAccountTestPath;
  onSelectPath: (target: ProviderUsageFieldTarget, path: string) => void;
}) {
  const t = useAppText();

  return (
    <div className="grid min-w-0 grid-cols-[minmax(180px,1fr)_minmax(120px,0.6fr)_auto] items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-[11px]">
      <div className="min-w-0">
        <div className="truncate font-mono font-semibold" title={item.path}>{item.path}</div>
        <div className="truncate text-muted-foreground" title={item.preview}>{item.preview}</div>
      </div>
      <Badge className="justify-self-start" variant="outline">{item.type}</Badge>
      <div className="flex flex-wrap justify-end gap-1">
        <Button className="h-6 px-1.5 text-[10px]" onClick={() => onSelectPath("balance", item.path)} type="button" variant="outline">{t("Balance rem")}</Button>
        <Button className="h-6 px-1.5 text-[10px]" onClick={() => onSelectPath("balanceLimit", item.path)} type="button" variant="outline">{t("Balance total")}</Button>
        <Button className="h-6 px-1.5 text-[10px]" onClick={() => onSelectPath("balanceUsed", item.path)} type="button" variant="outline">{t("Balance used")}</Button>
        <Button className="h-6 px-1.5 text-[10px]" onClick={() => onSelectPath("subscriptionRemaining", item.path)} type="button" variant="outline">{t("Sub rem")}</Button>
        <Button className="h-6 px-1.5 text-[10px]" onClick={() => onSelectPath("subscriptionLimit", item.path)} type="button" variant="outline">{t("Sub limit")}</Button>
        <Button className="h-6 px-1.5 text-[10px]" onClick={() => onSelectPath("subscriptionReset", item.path)} type="button" variant="outline">{t("Reset")}</Button>
      </div>
    </div>
  );
}

export function ProviderConnectivityCheckDialog({
  connectivityLoading,
  models,
  onCheck,
  onClose
}: {
  connectivityLoading: boolean;
  models: string[];
  onCheck: (models: string[]) => Promise<ProviderConnectivityCheckReport>;
  onClose: () => void;
}) {
  const t = useAppText();
  const [busy, setBusy] = useState(false);
  const [selection, setSelection] = useState<string[]>(() => mergeProviderModelLists(models));
  const [result, setResult] = useState<ProviderConnectivityCheckReport>();
  const running = busy || connectivityLoading;

  async function confirmCheck() {
    setBusy(true);
    try {
      setResult(await onCheck(selection));
    } finally {
      setBusy(false);
    }
  }

  function toggleCheckModel(model: string) {
    setSelection((current) =>
      current.includes(model)
        ? current.filter((item) => item !== model)
        : mergeProviderModelLists(current, [model])
    );
    setResult(undefined);
  }

  return (
    <Dialog onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Check Connection")}</DialogTitle>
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
          <div className="space-y-3">
            <div className="rounded-md border border-warning/25 bg-warning/10 px-3 py-2.5">
              <div className="flex items-start gap-2 text-[12px] font-medium text-warning">
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{t("This check sends real model requests with your provider API key and may consume account balance.")}</span>
              </div>
              <div className="mt-2 text-[12px] leading-5 text-muted-foreground">
                {t("Generated output is limited to 1 token for connectivity checks.")}
              </div>
            </div>

            <div className="rounded-md border bg-background p-2">
              <div className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 truncate text-[12px] font-semibold">{t("Models to check")}</div>
                <div className="flex shrink-0 gap-1">
                  <Button className="h-6 px-1.5 text-[10px]" disabled={running || models.length === 0} onClick={() => { setSelection(mergeProviderModelLists(models)); setResult(undefined); }} type="button" variant="outline">
                    {t("All")}
                  </Button>
                  <Button className="h-6 px-1.5 text-[10px]" disabled={running || selection.length === 0} onClick={() => { setSelection([]); setResult(undefined); }} type="button" variant="outline">
                    {t("Clear")}
                  </Button>
                </div>
              </div>
              <div className="max-h-[180px] overflow-auto">
                <div className="grid grid-cols-1 gap-2">
                  {models.map((model) => {
                    const checked = selection.includes(model);
                    return (
                      <Label
                        className={cn(
                          "flex min-h-8 min-w-0 cursor-pointer items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-muted",
                          checked && "border-primary bg-accent"
                        )}
                        key={model}
                      >
                        <Checkbox checked={checked} disabled={running} onCheckedChange={() => toggleCheckModel(model)} />
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={model}>{model}</span>
                      </Label>
                    );
                  })}
                </div>
              </div>
            </div>

            {result ? <ProviderConnectivityResultPanel result={result} /> : null}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button disabled={busy} onClick={onClose} type="button" variant="outline">
            {result ? t("Close") : t("Cancel")}
          </Button>
          <Button disabled={running || selection.length === 0} onClick={() => void confirmCheck()} type="button">
            <AnimatedIconSwap iconKey={running ? "checking" : "start"}>
              {running ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            </AnimatedIconSwap>
            {t("Start check")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProviderConnectivityResultPanel({ result }: { result: ProviderConnectivityCheckReport }) {
  const t = useAppText();

  return (
    <div className="rounded-md border bg-muted/20">
      <div className="flex min-w-0 items-center justify-between gap-2 border-b px-3 py-2">
        <div className="min-w-0 truncate text-[12px] font-semibold">{t("Check results")}</div>
        <div className="flex shrink-0 gap-1">
          <Badge variant={result.passed.length > 0 ? "success" : "outline"}>{result.passed.length} {t("Available")}</Badge>
          <Badge variant={result.failed.length > 0 ? "warning" : "outline"}>{result.failed.length} {t("Unavailable")}</Badge>
        </div>
      </div>
      <div className="max-h-[220px] overflow-auto p-2">
        <ProviderConnectivityResultGroup
          emptyLabel={t("No available models")}
          items={result.passed}
          label={t("Available models")}
          variant="success"
        />
        <ProviderConnectivityResultGroup
          className="mt-2"
          emptyLabel={t("No unavailable models")}
          items={result.failed}
          label={t("Unavailable models")}
          variant="warning"
        />
      </div>
    </div>
  );
}

function ProviderConnectivityResultGroup({
  className,
  emptyLabel,
  items,
  label,
  variant
}: {
  className?: string;
  emptyLabel: string;
  items: ProviderConnectivityCheckReport["results"];
  label: string;
  variant: "success" | "warning";
}) {
  const t = useAppText();

  return (
    <div className={className}>
      <div className="mb-1 min-w-0 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <span className="min-w-0 truncate">{label}</span>
      </div>
      {items.length === 0 ? (
        <div className="rounded-md border border-dashed bg-background/70 px-2 py-2 text-center text-[11px] text-muted-foreground">{emptyLabel}</div>
      ) : (
        <div className="space-y-1.5">
          {items.map((item) => {
            const supportedProtocols = item.protocols.filter((protocol) => protocol.supported);
            return (
              <div className="min-w-0 rounded-md border bg-background px-2 py-1.5 text-[11px]" key={item.model}>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-mono font-semibold" title={item.model}>{item.model}</span>
                  <Badge variant={variant}>{item.supported ? t("Available") : t("Unavailable")}</Badge>
                </div>
                <div className="mt-1 truncate text-muted-foreground" title={translateProbeProtocolMessage(item.message, t)}>
                  {translateProbeProtocolMessage(item.message, t)}
                </div>
                {supportedProtocols.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {supportedProtocols.map((protocol) => (
                      <Badge key={`${item.model}:${protocol.protocol}:${protocol.endpoint}`} variant="outline">
                        {translatedProviderProtocolLabel(protocol.protocol, t)}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


export function OpenRouterProviderBlacklistSelect({
  onChange,
  request,
  value
}: {
  onChange: (value: string[]) => void;
  request?: OpenRouterProviderCatalogRequest;
  value: string[];
}) {
  const t = useAppText();
  const formatError = useAppErrorText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [providers, setProviders] = useState<OpenRouterProviderCatalogItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [popoverLayout, setPopoverLayout] = useState<{
    left: number;
    listHeight: number;
    maxHeight: number;
    offset: number;
    placement: "above" | "below";
    width: number;
  }>();
  const panelRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedValues = normalizeOpenRouterProviderValues(value);
  const selectedSet = new Set(selectedValues);
  const options = useMemo(() => openRouterProviderOptions(providers, selectedValues), [providers, selectedValues.join("\n")]);
  const normalizedQuery = query.trim().toLowerCase();
  const filteredOptions = normalizedQuery
    ? options.filter((option) => openRouterProviderOptionMatchesQuery(option, normalizedQuery))
    : options;
  const label = selectedValues.length === 0
    ? t("No providers blocked")
    : `${selectedValues.length} ${t("blocked")}`;
  const requestKey = `${request?.baseUrl ?? ""}\n${request?.apiKey ?? ""}\n${request?.model ?? ""}`;

  useEffect(() => {
    setProviders([]);
    setError("");
    setLoading(false);
  }, [requestKey]);

  useClientLayoutEffect(() => {
    if (!open) {
      setPopoverLayout(undefined);
      return;
    }

    function updatePopoverLayout() {
      const root = rootRef.current;
      if (!root) {
        return;
      }
      const anchor = root.getBoundingClientRect();
      const margin = 12;
      const gap = 6;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const availableWidth = Math.max(240, viewportWidth - margin * 2);
      const width = Math.min(Math.max(anchor.width, 280), availableWidth);
      const left = Math.min(Math.max(margin, anchor.left), viewportWidth - margin - width);
      const below = Math.max(0, viewportHeight - anchor.bottom - margin - gap);
      const above = Math.max(0, anchor.top - margin - gap);
      const placement = below < 280 && above > below ? "above" : "below";
      const availableHeight = Math.max(144, placement === "above" ? above : below);
      const maxHeight = Math.min(360, availableHeight);
      const listHeight = Math.max(120, Math.min(260, maxHeight - 82));

      setPopoverLayout({
        left,
        listHeight,
        maxHeight,
        offset: placement === "above" ? viewportHeight - anchor.top + gap : anchor.bottom + gap,
        placement,
        width
      });
    }

    updatePopoverLayout();
    window.addEventListener("resize", updatePopoverLayout);
    window.addEventListener("scroll", updatePopoverLayout, true);
    return () => {
      window.removeEventListener("resize", updatePopoverLayout);
      window.removeEventListener("scroll", updatePopoverLayout, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    void loadProviders(false);
  }, [open, requestKey]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 0);
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        rootRef.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus({ preventScroll: true });
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function toggleProvider(slug: string) {
    const normalized = normalizeOpenRouterProviderValue(slug);
    if (!normalized) {
      return;
    }
    const next = selectedSet.has(normalized)
      ? selectedValues.filter((item) => item !== normalized)
      : [...selectedValues, normalized].sort((left, right) => left.localeCompare(right));
    onChange(next);
  }

  async function loadProviders(force = false) {
    if (!window.miwu?.getOpenRouterProviderCatalog) {
      return;
    }
    if (!force && (providers.length > 0 || loading)) {
      return;
    }
    if (!request?.model?.trim()) {
      setError(t("Select a model to load its OpenRouter providers."));
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await window.miwu.getOpenRouterProviderCatalog(request);
      setProviders(result.providers);
    } catch (errorValue) {
      setProviders([]);
      setError(formatError(errorValue));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <Label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Provider blacklist")}</Label>
        {selectedValues.length > 0 ? (
          <Button className="h-6 px-2 text-[10px]" onClick={() => onChange([])} type="button" variant="ghost">
            {t("Clear blacklist")}
          </Button>
        ) : null}
      </div>
      <div className="relative min-w-0" ref={rootRef}>
        <Button unstyled
          aria-expanded={open}
          aria-haspopup="listbox"
          className={cn(
            "flex h-9 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-background px-2.5 text-left text-[12px] outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/25",
            open && "border-ring/35 bg-muted/30"
          )}
          onClick={() => {
            setQuery("");
            setOpen((current) => !current);
          }}
          type="button"
        >
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {loading ? <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" /> : null}
          <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </Button>
        <PopoverPortal open={open}>
          <AnimatedPopover
            className="fixed z-[150]"
            placement={popoverLayout?.placement ?? "below"}
            style={popoverLayout
              ? {
                left: `${popoverLayout.left}px`,
                maxHeight: `${popoverLayout.maxHeight}px`,
                width: `${popoverLayout.width}px`,
                ...(popoverLayout.placement === "above"
                  ? { bottom: `${popoverLayout.offset}px` }
                  : { top: `${popoverLayout.offset}px` })
              }
              : undefined}
          >
            <PopoverContent className="w-full overflow-hidden p-1" ref={panelRef}>
              <div className="mb-1 flex items-center gap-1">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label={t("Search providers")}
                    className="h-8 pl-8"
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t("Search providers")}
                    ref={inputRef}
                    value={query}
                  />
                </div>
                <Button
                  aria-label={t("Refresh providers")}
                  className="h-8 w-8 shrink-0"
                  disabled={loading}
                  onClick={() => void loadProviders(true)}
                  size="iconSm"
                  title={t("Refresh providers")}
                  type="button"
                  variant="ghost"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                </Button>
              </div>
              {error ? (
                <div className="mb-1 rounded-md border border-warning/25 bg-warning/5 px-2 py-1.5 text-[11px] leading-4 text-warning">
                  {error}
                </div>
              ) : null}
              <div className="overflow-auto" role="listbox" style={{ maxHeight: `${popoverLayout?.listHeight ?? 240}px` }}>
                {loading && options.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 px-2 py-6 text-[12px] text-muted-foreground">
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    <span>{t("Loading providers")}</span>
                  </div>
                ) : filteredOptions.length > 0 ? (
                  filteredOptions.map((option) => {
                    const checked = selectedSet.has(option.slug);
                    const metricText = openRouterProviderMetricText(option, t);
                    return (
                      <Button unstyled
                        aria-selected={checked}
                        className={cn(
                          "flex min-h-9 w-full min-w-0 items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/25",
                          checked ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted"
                        )}
                        key={option.slug}
                        onClick={() => toggleProvider(option.slug)}
                        role="option"
                        type="button"
                      >
                        <Checkbox checked={checked} readOnly tabIndex={-1} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{option.name}</span>
                          {metricText ? <span className="block truncate text-[10px] text-muted-foreground">{metricText}</span> : null}
                        </span>
                        {checked ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                      </Button>
                    );
                  })
                ) : (
                  <div className="px-2 py-6 text-center text-[12px] text-muted-foreground">{t("No providers found")}</div>
                )}
              </div>
            </PopoverContent>
          </AnimatedPopover>
        </PopoverPortal>
      </div>
      <div className="text-[10px] leading-4 text-muted-foreground/75">{t("Excluded OpenRouter providers will be skipped by discount routing and OpenRouter fallbacks.")}</div>
    </div>
  );
}

function openRouterProviderOptions(
  providers: OpenRouterProviderCatalogItem[],
  selectedValues: string[]
): OpenRouterProviderCatalogItem[] {
  const bySlug = new Map<string, OpenRouterProviderCatalogItem>();
  for (const provider of providers) {
    const slug = normalizeOpenRouterProviderValue(provider.slug);
    if (slug) {
      bySlug.set(slug, { ...provider, name: provider.name || slug, slug });
    }
  }
  for (const value of selectedValues) {
    if (!bySlug.has(value)) {
      bySlug.set(value, { name: value, slug: value });
    }
  }
  return [...bySlug.values()].sort((left, right) => left.name.localeCompare(right.name));
}

function openRouterProviderOptionMatchesQuery(option: OpenRouterProviderCatalogItem, query: string): boolean {
  return option.name.toLowerCase().includes(query) ||
    option.slug.toLowerCase().includes(query) ||
    (option.quantizations ?? []).some((value) => value.toLowerCase().includes(query));
}

function openRouterProviderMetricText(option: OpenRouterProviderCatalogItem, t: (key: string) => string): string {
  const parts = [
    formatOpenRouterQuantizations(option.quantizations, t),
    formatOpenRouterUptime(option.uptimePercent, t),
    formatOpenRouterTokens(option.tokensYesterday, t)
  ].filter(Boolean);
  return parts.join(" · ");
}

function formatOpenRouterQuantizations(values: string[] | undefined, t: (key: string) => string): string {
  const quantizations = [...new Map((values ?? [])
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => [value.toLowerCase(), value])).values()]
    .sort((left, right) => left.localeCompare(right));
  return quantizations.length > 0 ? `${t("Quantization")} ${quantizations.join(", ")}` : "";
}

function formatOpenRouterUptime(value: number | undefined, t: (key: string) => string): string {
  if (value === undefined || !Number.isFinite(value)) {
    return "";
  }
  const percent = value <= 1 ? value * 100 : value;
  return `${t("Uptime")} ${percent.toLocaleString(undefined, {
    maximumFractionDigits: percent >= 99 ? 2 : 1,
    minimumFractionDigits: 0
  })}%`;
}

function formatOpenRouterTokens(value: number | undefined, t: (key: string) => string): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return "";
  }
  return `${t("Yesterday")} ${formatCompactNumber(value)} ${t("tokens")}`;
}

function formatCompactNumber(value: number): string {
  return value.toLocaleString(undefined, {
    maximumFractionDigits: value >= 1_000 ? 1 : 0,
    notation: value >= 10_000 ? "compact" : "standard"
  });
}

function normalizeOpenRouterProviderValues(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = normalizeOpenRouterProviderValue(value);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function normalizeOpenRouterProviderValue(value: string): string {
  return value.trim().toLowerCase();
}

