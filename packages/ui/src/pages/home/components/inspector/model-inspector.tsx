import { ManualProtocols, socketProbeMode } from "../manual-protocols";
import { modelResponsesTransport } from "../../shared/provider-pipeline";
import { ProbeFailureDetails } from "../probe-failure";
import { drawerHeader, InspectorDrawer } from "../right-drawer";
import type {
  GatewayProviderConfig,
  GatewayProviderProbeProtocolResult,
  GatewayProviderProtocol,
  ProviderModelMetadata
} from "@miwu/core/contracts/app";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Copy,
  Cpu,
  Layers,
  LoaderCircle,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Wand2,
  X
} from "lucide-react";
import {
  agentBindingRoleLabel,
  applyModelDiagnosticFix,
  applyOpenSourceModelTemplate,
  Badge,
  Button,
  Checkbox,
  clearProviderModelProtocolOverride,
  cn,
  copyProviderModelProfile,
  copyTextToClipboard,
  createProviderDraftFromProvider,
  encodeProviderRecipeLink,
  Field,
  findProviderPresetByBaseUrl,
  formatContextWindowShort,
  hasProviderModelCustomizations,
  Input,
  Label,
  lookupProviderModelCapabilityProfile,
  openSourceModelTemplates,
  providerApiKey,
  providerBaseUrl,
  providerConnectivityApiKeyFromDraft,
  providerConnectivityProviderPlugins,
  providerProbeCandidates,
  providerModelEffectiveProtocols,
  providerProtocolOptions,
  readProviderDefaultExtraBody,
  readProviderModelExtraBody,
  SelectControl,
  setProviderModelProtocols,
  Textarea,
  translatedProviderProtocolLabel,
  useAppErrorText,
  useAppText,
  useEffect,
  useMemo,
  useState,
  writeProviderModelExtraBody,
  type AgentModelBinding,
  type ModelDiagnostic
} from "../../shared/index";
import { OpenRouterProviderBlacklistSelect } from "../providers";

const reasoningEffortOptions = [
  { description: "Low", effort: "low", label: "Low" },
  { description: "Medium", effort: "medium", label: "Medium" },
  { description: "High", effort: "high", label: "High" },
  { description: "Extra high", effort: "xhigh", label: "Extra high" },
  { description: "Max", effort: "max", label: "Max" },
  { description: "Ultra", effort: "ultra", label: "Ultra" }
] as const;

type TriStateOverride = "inherit" | "true" | "false";

export function ModelInspector({
  allProviders,
  diagnostic,
  model,
  notify,
  onBack,
  onClose,
  onCreateFusionVision,
  onUpdateProvider,
  provider,
  providerPlugins,
  providerIndex,
  references
}: {
  allProviders: GatewayProviderConfig[];
  diagnostic?: ModelDiagnostic;
  model: string;
  notify: (message: string) => void;
  onBack: () => void;
  onClose: () => void;
  onCreateFusionVision: () => void;
  onUpdateProvider: (updater: (provider: GatewayProviderConfig) => GatewayProviderConfig) => void;
  provider: GatewayProviderConfig;
  providerPlugins?: unknown[];
  providerIndex: number;
  references: AgentModelBinding[];
}) {
  const t = useAppText();
  const formatError = useAppErrorText();
  const meta = provider.modelMetadata?.[model];
  const transport = modelResponsesTransport(provider, model);
  const { isModelScoped, protocols } = providerModelEffectiveProtocols(provider, model);
  const baseUrl = providerBaseUrl(provider);
  const isOpenRouter = findProviderPresetByBaseUrl(baseUrl)?.id === "openrouter";
  const communityProfile = useMemo(
    () => lookupProviderModelCapabilityProfile(baseUrl, model),
    [baseUrl, model]
  );

  const inheritedDefaultExtra = readProviderDefaultExtraBody(provider.extraBody);
  const currentModelExtra = readProviderModelExtraBody(provider.extraBody, model);
  const [extraBodyDraft, setExtraBodyDraft] = useState(() =>
    currentModelExtra ? JSON.stringify(currentModelExtra, null, 2) : ""
  );
  const [extraBodyError, setExtraBodyError] = useState("");
  const [probing, setProbing] = useState(false);
  const [probeRows, setProbeRows] = useState<Array<Pick<GatewayProviderProbeProtocolResult, "endpoint" | "status" | "message" | "supported"> & { protocol: string }>>([]);
  const [probeError, setProbeError] = useState("");

  useEffect(() => {
    const nextExtra = readProviderModelExtraBody(provider.extraBody, model);
    setExtraBodyDraft(nextExtra ? JSON.stringify(nextExtra, null, 2) : "");
    setExtraBodyError("");
    setProbeRows([]);
    setProbeError("");
  }, [model, provider.name, providerIndex]);

  const copySourceOptions = useMemo(() => {
    const items: Array<{ label: string; value: string }> = [];
    allProviders.forEach((p, pIdx) => {
      for (const m of p.models) {
        if (pIdx === providerIndex && m === model) continue;
        if (hasProviderModelCustomizations(p, m)) {
          items.push({ label: `${p.name} / ${m}`, value: `${pIdx}::${m}` });
        }
      }
    });
    return items;
  }, [allProviders, model, providerIndex]);

  function updateMeta(updater: (current: ProviderModelMetadata) => ProviderModelMetadata) {
    onUpdateProvider((current) => {
      const nextMap = { ...(current.modelMetadata ?? {}) };
      const updated = updater({ ...(nextMap[model] ?? {}) });
      if (Object.keys(updated).length > 0) {
        nextMap[model] = updated;
      } else {
        delete nextMap[model];
      }
      return {
        ...current,
        modelMetadata: Object.keys(nextMap).length > 0 ? nextMap : undefined
      };
    });
  }

  async function probeSingleModelProtocols() {
    if (!window.miwu?.checkProviderConnectivity) {
      setProbeError(t("Request failed."));
      return;
    }
    const draft = createProviderDraftFromProvider(provider);
    const apiKey = providerConnectivityApiKeyFromDraft(draft);
    if (!baseUrl) return;
    setProbing(true);
    setProbeError("");
    try {
      const report = await window.miwu.checkProviderConnectivity({
        apiKey,
        candidates: providerProbeCandidates({ ...draft, model }),
        extraBody: provider.extraBody,
        extraHeaders: provider.extraHeaders,
        providerPlugins: providerConnectivityProviderPlugins(draft, providerPlugins, provider),
        forceRefresh: true,
        models: [model],
        checkCodexWs: transport === undefined || socketProbeMode(transport),
        protocols: transport === "websocket" ? protocols : providerProtocolOptions.map((o) => o.value)
      });
      const rows = report.results[0]?.protocols ?? [];
      setProbeRows(rows.flatMap(row => row.codexWs
        ? [...(transport === "websocket" ? [] : [row]), { ...row.codexWs, protocol: "Codex WS" as const }]
        : [row]));
      if (!rows.length) setProbeError(report.failed[0]?.message || t("Request failed."));
      const supported = rows
        .filter((r) => r.supported || r.codexWs?.supported)
        .map((r) => r.protocol as GatewayProviderProtocol);
      if (supported.length > 0 && transport !== "websocket" && transport !== "both") {
        onUpdateProvider((current) => providerBaseUrl(current) === baseUrl &&
          providerConnectivityApiKeyFromDraft(createProviderDraftFromProvider(current)) === apiKey &&
          current.models.includes(model)
          ? setProviderModelProtocols(current, model, supported, report.probe?.capabilities)
          : current);
        notify(`${t("Verified protocols for")} ${model}`);
      }
    } catch (err) {
      setProbeError(formatError(err));
    } finally {
      setProbing(false);
    }
  }

  function applyExtraBodyDraft() {
    const trimmed = extraBodyDraft.trim();
    if (!trimmed) {
      setExtraBodyError("");
      onUpdateProvider((current) => ({
        ...current,
        extraBody: writeProviderModelExtraBody(current.extraBody, model, undefined)
      }));
      return;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setExtraBodyError(t("Must be a JSON object."));
        return;
      }
      setExtraBodyError("");
      onUpdateProvider((current) => ({
        ...current,
        extraBody: writeProviderModelExtraBody(current.extraBody, model, parsed as Record<string, unknown>)
      }));
      notify(`${t("Updated parameters for")} ${model}`);
    } catch (err) {
      setExtraBodyError(err instanceof Error ? err.message : t("Invalid JSON"));
    }
  }

  function updatePricingField(
    key: "inputUsdPerMillionTokens" | "outputUsdPerMillionTokens" | "cacheReadUsdPerMillionTokens" | "cacheWrite5mUsdPerMillionTokens" | "cacheWrite1hUsdPerMillionTokens",
    raw: string
  ) {
    const trimmed = raw.trim();
    const num = Number(trimmed);
    updateMeta((current) => {
      const pricing = { ...(current.pricing ?? {}) };
      if (!trimmed || !Number.isFinite(num) || num < 0) delete pricing[key];
      else pricing[key] = num;
      if (key === "cacheWrite5mUsdPerMillionTokens") delete pricing.cacheWriteUsdPerMillionTokens;
      const next = { ...current };
      if (Object.keys(pricing).length > 0) next.pricing = pricing;
      else delete next.pricing;
      return next;
    });
  }

  const deferredTriState: TriStateOverride =
    meta?.supportsDeferredTools === true ? "true" : meta?.supportsDeferredTools === false ? "false" : "inherit";
  const thinkingTriState: TriStateOverride =
    meta?.forwardThinkingParameters === true ? "true" : meta?.forwardThinkingParameters === false ? "false" : "inherit";
  const providerDeferredDefault = provider.supportsDeferredTools !== false;
  const providerThinkingDefault = provider.forwardThinkingParameters === true;
  const effectiveReasoningSet = new Set(
    (meta?.supportedReasoningLevels ?? []).map((item) => item.effort.trim().toLowerCase())
  );

  return (
    <InspectorDrawer label={model} onClose={onClose}>
      <header className={cn(drawerHeader, "flex items-center justify-between gap-2")}>
        <div className="flex min-w-0 items-center gap-1.5">
          <Button aria-label={t("Back")} className="h-7 w-7 shrink-0" onClick={onBack} size="iconSm" type="button" variant="ghost">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0">
            <div className="truncate text-[11px] font-medium text-muted-foreground">{provider.name}</div>
            <div className="truncate font-mono text-[12.5px] font-semibold text-foreground" title={model}>{model}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            aria-label={t("Share recipe")}
            onClick={() => {
              try {
                void copyTextToClipboard(encodeProviderRecipeLink(provider, { model }));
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
          </Button>
          <Button
            aria-label={t("Copy model ID")}
            onClick={() => {
              void copyTextToClipboard(`${provider.name}/${model}`);
              notify(`${t("Copied")} ${provider.name}/${model}`);
            }}
            size="iconSm"
            title={`${t("Copy")} ${provider.name}/${model}`}
            type="button"
            variant="ghost"
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
          <Button aria-label={t("Close")} onClick={onClose} size="iconSm" type="button" variant="ghost">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4">
        {references.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {t("Referenced by")}
            {references.map((ref, i) => (
              <Badge key={i} variant="secondary">
                {ref.profileName} · {t(agentBindingRoleLabel(ref.role))}
              </Badge>
            ))}
          </div>
        ) : null}

        {diagnostic ? (
          <div className="space-y-2 rounded-lg border border-warning/25 bg-warning/10 p-3 text-[12px]">
            <div className="flex items-start gap-2 font-semibold text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t(diagnostic.summary)}</span>
            </div>
            <div className="line-clamp-2 font-mono text-[10.5px] text-warning/80" title={diagnostic.detail}>
              {diagnostic.detail}
            </div>
            <Button
              onClick={() => {
                onUpdateProvider((current) => applyModelDiagnosticFix(current, diagnostic));
                notify(`${t("Applied fix")}: ${t(diagnostic.actionLabel)}`);
              }}
              size="sm"
              type="button"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {t(diagnostic.actionLabel)}
            </Button>
          </div>
        ) : null}

        {communityProfile ? (
          <div className="space-y-2 rounded-lg border border-info/25 bg-info/5 p-3 text-[11.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-info">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-info" />
                {t("Community compatibility profile")}
              </span>
              {communityProfile.metadata.contextWindow ? (
                <Badge variant="outline">{formatContextWindowShort(communityProfile.metadata.contextWindow)}</Badge>
              ) : null}
            </div>
            <div className="text-[11px] text-muted-foreground">{communityProfile.note}</div>
            <Button
              onClick={() => {
                onUpdateProvider((current) => {
                  const nextMeta: ProviderModelMetadata = {
                    ...(current.modelMetadata?.[model] ?? {}),
                    ...communityProfile.metadata,
                    ...(communityProfile.metadata.capabilities
                      ? {
                          capabilities: {
                            ...(current.modelMetadata?.[model]?.capabilities ?? {}),
                            ...communityProfile.metadata.capabilities
                          }
                        }
                      : {})
                  };
                  let nextProvider: GatewayProviderConfig = {
                    ...current,
                    modelMetadata: {
                      ...(current.modelMetadata ?? {}),
                      [model]: nextMeta
                    }
                  };
                  if (communityProfile.recommendedProtocol) {
                    nextProvider = setProviderModelProtocols(nextProvider, model, [communityProfile.recommendedProtocol]);
                  }
                  return nextProvider;
                });
                notify(t("Applied community compatibility profile"));
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {t("Apply community profile")}
            </Button>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <SelectControl
            className="h-8 text-[11.5px]"
            onChange={(templateId) => {
              const template = openSourceModelTemplates.find((item) => item.id === templateId);
              if (!template) return;
              onUpdateProvider((current) => applyOpenSourceModelTemplate(current, model, template));
              notify(`${t("Applied template")}: ${t(template.label)}`);
            }}
            options={[
              { label: t("Apply open-source preset..."), value: "" },
              ...openSourceModelTemplates.map((tpl) => ({ label: t(tpl.label), value: tpl.id }))
            ]}
            value=""
          />
          {copySourceOptions.length > 0 ? (
            <SelectControl
              className="h-8 text-[11.5px]"
              onChange={(val) => {
                const sep = val.indexOf("::");
                if (sep <= 0) return;
                const srcProvider = allProviders[Number(val.slice(0, sep))];
                const srcModel = val.slice(sep + 2);
                if (!srcProvider) return;
                onUpdateProvider((current) => copyProviderModelProfile(srcProvider, srcModel, current, model));
                notify(`${t("Copied profile from")} ${srcProvider.name}/${srcModel}`);
              }}
              options={[
                { label: t("Copy from model..."), value: "" },
                ...copySourceOptions
              ]}
              value=""
            />
          ) : null}
        </div>

        {/* Protocol & Compatibility */}
        <section className="space-y-2.5 rounded-lg border bg-muted/15 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" />
              <span>{t("Protocol & compatibility")}</span>
            </div>
            <div className="flex items-center gap-1">
              {isModelScoped ? (
                <Button
                  className="h-6 px-1.5 text-[10.5px]"
                  onClick={() => onUpdateProvider((current) => clearProviderModelProtocolOverride(current, model))}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {t("Reset")}
                </Button>
              ) : null}
              <Button
                className="h-6 px-2 text-[10.5px]"
                disabled={probing}
                onClick={() => void probeSingleModelProtocols()}
                size="sm"
                type="button"
                variant="outline"
              >
                {probing ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                {t("Test this model")}
              </Button>
            </div>
          </div>

          <ManualProtocols protocols={protocols} transport={transport}
            onChange={(next, selectedTransport) => {
              setProbeRows([]);
              onUpdateProvider(current => setProviderModelProtocols(current, model, next, undefined, selectedTransport));
            }} />

          {probeRows.length > 0 ? (
            <div className="space-y-1 rounded-md border border-border/70 bg-background p-2 text-[11px]">
              {probeRows.map((row, idx) => (
                <div key={`${row.protocol}-${idx}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{translatedProviderProtocolLabel(row.protocol, t)}</span>
                    <Badge variant={row.supported ? "success" : "outline"}>
                      {row.supported ? t("Available") : t("Unavailable")}
                    </Badge>
                  </div>
                  {!row.supported && <ProbeFailureDetails row={row} />}
                </div>
              ))}
            </div>
          ) : null}
          {probeError ? <div className="text-[11px] text-destructive">{probeError}</div> : null}

          <div className="grid grid-cols-1 gap-2 border-t border-border/60 pt-2.5">
            <Field label={t("Deferred tool loading (defer_loading)")}>
              <SelectControl
                className="h-8 text-[11.5px]"
                onChange={(val) =>
                  updateMeta((current) => {
                    const next = { ...current };
                    if (val === "inherit") delete next.supportsDeferredTools;
                    else next.supportsDeferredTools = val === "true";
                    return next;
                  })
                }
                options={[
                  { label: `${t("Inherit provider")} (${providerDeferredDefault ? t("On") : t("Off")})`, value: "inherit" },
                  { label: t("Force enabled"), value: "true" },
                  { label: t("Force disabled"), value: "false" }
                ]}
                value={deferredTriState}
              />
            </Field>
            <Field label={t("Forward thinking / reasoning_split")}>
              <SelectControl
                className="h-8 text-[11.5px]"
                onChange={(val) =>
                  updateMeta((current) => {
                    const next = { ...current };
                    if (val === "inherit") delete next.forwardThinkingParameters;
                    else next.forwardThinkingParameters = val === "true";
                    return next;
                  })
                }
                options={[
                  { label: `${t("Inherit provider")} (${providerThinkingDefault ? t("On") : t("Off")})`, value: "inherit" },
                  { label: t("Force enabled"), value: "true" },
                  { label: t("Force disabled"), value: "false" }
                ]}
                value={thinkingTriState}
              />
            </Field>
          </div>
        </section>

        {/* OpenRouter Discount Routing */}
        {isOpenRouter ? (
          <section className="space-y-2 rounded-lg border bg-muted/15 p-3">
            <label className="flex cursor-pointer items-center gap-2 text-[12px] font-medium">
              <Checkbox
                checked={meta?.openRouterDiscountRouting?.enabled ?? false}
                onCheckedChange={(checked) =>
                  updateMeta((current) => {
                    const next = { ...current };
                    if (checked) {
                      next.openRouterDiscountRouting = { ...(current.openRouterDiscountRouting ?? {}), enabled: true };
                    } else {
                      delete next.openRouterDiscountRouting;
                    }
                    return next;
                  })
                }
              />
              <span>{t("OpenRouter discount routing")}</span>
            </label>
            {meta?.openRouterDiscountRouting?.enabled ? (
              <OpenRouterProviderBlacklistSelect
                onChange={(providerBlacklist) =>
                  updateMeta((current) => {
                    const routing = { ...(current.openRouterDiscountRouting ?? {}), enabled: true };
                    if (providerBlacklist.length > 0) routing.providerBlacklist = providerBlacklist;
                    else delete routing.providerBlacklist;
                    return { ...current, openRouterDiscountRouting: routing };
                  })
                }
                request={{ apiKey: providerApiKey(provider), baseUrl, model }}
                value={meta.openRouterDiscountRouting.providerBlacklist ?? []}
              />
            ) : null}
          </section>
        ) : null}

        {/* Capabilities & Context */}
        <section className="space-y-2.5 rounded-lg border bg-muted/15 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-foreground">
              <Cpu className="h-3.5 w-3.5 text-primary" />
              <span>{t("Capabilities & context")}</span>
            </div>
            <Button className="h-6 shrink-0 px-2 text-[10.5px]" onClick={onCreateFusionVision} size="sm" type="button" variant="outline">
              <Sparkles className="h-3 w-3" />
              {t("Attach tools")}
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Field label={t("Context window")}>
              <Input
                className="h-8 font-mono text-[12px]"
                min={1}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  updateMeta((current) => {
                    const next = { ...current };
                    if (!e.target.value.trim() || !Number.isFinite(n) || n <= 0) {
                      delete next.contextWindow;
                      delete next.contextWindowPinned;
                      delete next.maxContextWindow;
                    } else {
                      const tokens = Math.trunc(n);
                      next.contextWindow = tokens;
                      next.contextWindowPinned = true;
                      next.maxContextWindow = tokens;
                    }
                    return next;
                  });
                }}
                placeholder={t("Auto")}
                type="number"
                value={meta?.contextWindow ?? meta?.maxContextWindow ?? ""}
              />
            </Field>
            <Field label={t("Max output tokens")}>
              <Input
                className="h-8 font-mono text-[12px]"
                min={1}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  updateMeta((current) => {
                    const next = { ...current };
                    if (!e.target.value.trim() || !Number.isFinite(n) || n <= 0) delete next.maxOutputTokens;
                    else next.maxOutputTokens = Math.trunc(n);
                    return next;
                  });
                }}
                placeholder={t("Auto")}
                type="number"
                value={meta?.maxOutputTokens ?? ""}
              />
            </Field>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-[11px] font-medium text-muted-foreground">{t("Reasoning levels")}</Label>
              {meta?.supportedReasoningLevels !== undefined ? (
                <Button
                  className="h-5 px-1.5 text-[10px]"
                  onClick={() => updateMeta((current) => {
                    const next = { ...current };
                    delete next.supportedReasoningLevels;
                    delete next.supportsReasoningSummaries;
                    return next;
                  })}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {t("Reset")}
                </Button>
              ) : null}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {reasoningEffortOptions.map((opt) => (
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px]" key={opt.effort}>
                  <Checkbox
                    checked={effectiveReasoningSet.has(opt.effort)}
                    onCheckedChange={(checked) =>
                      updateMeta((current) => {
                        const set = new Set((current.supportedReasoningLevels ?? []).map((l) => l.effort.toLowerCase()));
                        if (checked) set.add(opt.effort);
                        else set.delete(opt.effort);
                        const levels = reasoningEffortOptions
                          .filter((item) => set.has(item.effort))
                          .map(({ description, effort }) => ({ description, effort }));
                        return {
                          ...current,
                          supportedReasoningLevels: levels,
                          supportsReasoningSummaries: levels.length > 0
                        };
                      })
                    }
                  />
                  <span>{t(opt.label)}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 border-t border-border/60 pt-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px]">
              <Checkbox
                checked={meta?.capabilities?.imageInput ?? false}
                onCheckedChange={(checked) =>
                  updateMeta((current) => ({
                    ...current,
                    capabilities: { ...(current.capabilities ?? {}), imageInput: checked }
                  }))
                }
              />
              <span>{t("Image")}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px]">
              <Checkbox
                checked={meta?.capabilities?.webSearch ?? false}
                onCheckedChange={(checked) =>
                  updateMeta((current) => ({
                    ...current,
                    capabilities: { ...(current.capabilities ?? {}), webSearch: checked }
                  }))
                }
              />
              <span>{t("Web search")}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px]">
              <Checkbox
                checked={meta?.supportsFastMode ?? false}
                onCheckedChange={(checked) =>
                  updateMeta((current) => ({ ...current, supportsFastMode: checked }))
                }
              />
              <span>{t("Fast Mode")}</span>
            </label>
          </div>
        </section>

        {/* Model Request Body */}
        <section className="space-y-2 rounded-lg border bg-muted/15 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-foreground">
              <Layers className="h-3.5 w-3.5 text-primary" />
              <span>{t("Model request body")}</span>
            </div>
            <Button className="h-6 px-2 text-[10.5px]" onClick={applyExtraBodyDraft} size="sm" type="button" variant="outline">
              <CheckCircle2 className="h-3 w-3" />
              {t("Apply JSON")}
            </Button>
          </div>
          {inheritedDefaultExtra ? (
            <div className="rounded bg-background/80 px-2 py-1 font-mono text-[10px] text-muted-foreground">
              {t("Inherited default")}: {JSON.stringify(inheritedDefaultExtra)}
            </div>
          ) : null}
          <Textarea
            className="min-h-[82px] font-mono text-[11px]"
            onChange={(e) => setExtraBodyDraft(e.target.value)}
            placeholder={`{\n  "reasoning_effort": "high"\n}`}
            value={extraBodyDraft}
          />
          {extraBodyError ? <div className="text-[11px] text-destructive">{extraBodyError}</div> : null}
        </section>

        {/* Pricing & Display */}
        <section className="space-y-2.5 rounded-lg border bg-muted/15 p-3">
          <div className="text-[11.5px] font-semibold text-foreground">{t("Pricing & display")}</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={`${t("Input")} ($/1M)`}>
              <Input
                className="h-8 font-mono text-[11.5px]"
                min={0}
                onChange={(e) => updatePricingField("inputUsdPerMillionTokens", e.target.value)}
                placeholder="0"
                step="any"
                type="number"
                value={meta?.pricing?.inputUsdPerMillionTokens ?? ""}
              />
            </Field>
            <Field label={`${t("Output")} ($/1M)`}>
              <Input
                className="h-8 font-mono text-[11.5px]"
                min={0}
                onChange={(e) => updatePricingField("outputUsdPerMillionTokens", e.target.value)}
                placeholder="0"
                step="any"
                type="number"
                value={meta?.pricing?.outputUsdPerMillionTokens ?? ""}
              />
            </Field>
            <Field label={`${t("Cache read")} ($/1M)`}>
              <Input
                className="h-8 font-mono text-[11.5px]"
                min={0}
                onChange={(e) => updatePricingField("cacheReadUsdPerMillionTokens", e.target.value)}
                placeholder="0"
                step="any"
                type="number"
                value={meta?.pricing?.cacheReadUsdPerMillionTokens ?? ""}
              />
            </Field>
            <Field label={`${t("Cache write 5m")} ($/1M)`}>
              <Input
                className="h-8 font-mono text-[11.5px]"
                min={0}
                onChange={(e) => updatePricingField("cacheWrite5mUsdPerMillionTokens", e.target.value)}
                placeholder="0"
                step="any"
                type="number"
                value={meta?.pricing?.cacheWrite5mUsdPerMillionTokens ?? meta?.pricing?.cacheWriteUsdPerMillionTokens ?? ""}
              />
            </Field>
            <Field label={`${t("Cache write 1h")} ($/1M)`}>
              <Input
                className="h-8 font-mono text-[11.5px]"
                min={0}
                onChange={(e) => updatePricingField("cacheWrite1hUsdPerMillionTokens", e.target.value)}
                placeholder="0"
                step="any"
                type="number"
                value={meta?.pricing?.cacheWrite1hUsdPerMillionTokens ?? ""}
              />
            </Field>
          </div>
          <Field label={t("Display name")}>
            <Input
              className="h-8 text-[12px]"
              onChange={(e) =>
                onUpdateProvider((current) => {
                  const map = { ...(current.modelDisplayNames ?? {}) };
                  if (e.target.value.trim()) map[model] = e.target.value;
                  else delete map[model];
                  return { ...current, modelDisplayNames: Object.keys(map).length > 0 ? map : undefined };
                })
              }
              placeholder={model}
              value={provider.modelDisplayNames?.[model] ?? ""}
            />
          </Field>
          <Field label={t("Description")}>
            <Textarea
              className="min-h-[60px] text-[11.5px]"
              onChange={(e) =>
                onUpdateProvider((current) => {
                  const map = { ...(current.modelDescriptions ?? {}) };
                  if (e.target.value.trim()) map[model] = e.target.value;
                  else delete map[model];
                  return { ...current, modelDescriptions: Object.keys(map).length > 0 ? map : undefined };
                })
              }
              placeholder={t("Notes on quantization, strengths, or provider quirks...")}
              value={provider.modelDescriptions?.[model] ?? ""}
            />
          </Field>
        </section>
      </div>
    </InspectorDrawer>
  );
}
