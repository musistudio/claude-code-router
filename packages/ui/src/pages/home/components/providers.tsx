import { useWindowedRows } from "../shared/use-windowed-rows";
import { useDraftClose } from "./unsaved-changes";
import {
  AddProviderDraft, AnimatedDisclosure, AnimatedIconSwap, AnimatedListItem, AnimatedPopover, AnimatePresence, AppConfig, Badge,
  Box, Braces, Button, Card, CardContent, CardHeader, CardTitle,
  Check, Checkbox, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, cn,
  compareProviderAccountSnapshots, copyTextToClipboard, createDefaultProviderAccountDraft, createModelCatalogItems, createProviderAccountDraftFromConfig, createProviderCredentialDraft,
  customProviderPresetId, defaultProviderAccountConfigForPreset, Dialog, DialogBody, DialogContent, DialogFooter,
  DialogHeader, DialogTitle, ExternalLink, Eye, EyeOff, Field, findProviderPreset, formatProviderAccountMeterValue, GatewayProviderConfig,
  GatewayProviderProbeResult, getProviderPresets, Globe, inferProviderNameFromBaseUrl, Info, Input, KeyRound, KeyValueRowsControl, Label,
  Layers3, LoaderCircle, localAgentProviderIconUrls, mergeProviderModelLists, modelCatalogItemMatchesQuery, motion,
  Pencil, Plus, PopoverContent, primaryProviderAccountMeter, primaryProviderPresetEndpoint,
  providerAccountConnectorApiKeySafetyIssue, providerAccountConnectorExample, ProviderAccountDraftMode, providerAccountModeOptions, ProviderAccountSnapshot,
  providerAccountConnectorsTextWithNewApiUserBalanceTemplate, providerAccountSnapshotCredentialLabel, providerAccountSnapshotLabel, ProviderAccountTestPath,
  ProviderAccountTestResult, providerBaseUrl, providerCapabilitiesSummary, ProviderCredentialDraft, ProviderDeepLinkPayload, ProviderDeepLinkRequest, providerDraftSafetyIssue, providerCredentialDraftPatchFromJson, providerHttpJsonConnectorFromDraft,
  providerBrowserConnectorFromDraft, providerBrowserCredentialsOptions,
  ProviderConnectivityCheckReport, providerCapabilityBaseUrlForProtocol, providerConnectivityApiKeyFromDraft, providerDeepLinkDisplayIcon, providerDraftHasReadyCredentialPool, providerListItemKey, providerMatchesQuery, ProviderPreset, providerPresetIconUrls, providerProbeHasSupportedProtocol,
  providerDetectionTargets, usesModelProtocolDetection, verifiedProviderModels, providerDisplayIcon, providerGlobalBaseUrlForProbe, providerModelDisplayName, providerModelDisplayTitle, providerProbeModelsForProtocol, providerProtocolOptions, providerUsageFieldPatch, ProviderUsageFieldTarget, providerUsageMethodOptions, Search, SelectControl,
  RefreshCw, resolveProviderDeepLinkPreset, ShieldCheck, splitLines, Switch, Tabs, TabsList, TabsTrigger, Textarea, Toggle, translatedProviderProtocolLabel, translateOptions,
  translateProbeProtocolMessage, Trash2, uniqueProviderName, uniqueProviderProtocols, useAppErrorText, useAppText, useEffect, useLayoutEffect, useMemo,
  useRef, useState, X, isGatewayProviderEnabled, isPlainRecord, isProviderNameDuplicate
} from "../shared/index";
import { PopoverPortal } from "@/components/ui/popover";
import { Tooltip, TooltipPortal } from "@/components/ui/tooltip";
import { providerUrlWithDefaultScheme } from "@ccr/core/providers/url";
import type { ChromeLoginImportJob, LocalAgentProviderCandidate, OpenRouterProviderCatalogItem, OpenRouterProviderCatalogRequest, ProviderAccountHttpJsonConnectorConfig, ProviderAccountWebContentJsonConnectorConfig } from "@ccr/core/contracts/app";
import { memo, useCallback, useDeferredValue, type ReactNode } from "react";
import type { ModelCatalogItem } from "../shared/types";

const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const emptyProviderPlugins: unknown[] = [];

export function ProvidersView({ accountSnapshots, addProvider, editProvider, notify, providers, removeProvider, setProviderEnabled }: {
  accountSnapshots: ProviderAccountSnapshot[];
  addProvider: () => void;
  editProvider: (index: number) => void;
  notify: (message: string) => void;
  providers: Array<{ provider: GatewayProviderConfig; index: number }>;
  removeProvider: (index: number) => void;
  setProviderEnabled: (index: number, enabled: boolean) => void;
}) {
  const t = useAppText();
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useClientLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => setWide(list.clientWidth >= 1080);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  const [expandedProviders, setExpandedProviders] = useState<Set<string>>(() => new Set());
  const normalizedQuery = query.trim().toLowerCase();
  const visibleProviders = useMemo(
    () => providers.filter(({ provider }) => providerMatchesQuery(provider, normalizedQuery)),
    [normalizedQuery, providers]
  );
  const accountSnapshotsByProvider = useMemo(() => {
    const grouped = new Map<string, ProviderAccountSnapshot[]>();
    for (const snapshot of accountSnapshots) {
      const items = grouped.get(snapshot.provider) ?? [];
      items.push(snapshot);
      grouped.set(snapshot.provider, items);
    }
    return grouped;
  }, [accountSnapshots]);

  function toggleProvider(provider: GatewayProviderConfig, index: number) {
    if (!isGatewayProviderEnabled(provider)) {
      return;
    }
    const key = providerListItemKey(provider, index);
    setExpandedProviders((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  async function copyModel(model: string) {
    await copyTextToClipboard(model);
    notify(`${t("Copied")} ${model}`);
  }

  function changeProviderEnabled(provider: GatewayProviderConfig, index: number, enabled: boolean) {
    if (!enabled) {
      const key = providerListItemKey(provider, index);
      setExpandedProviders((current) => {
        if (!current.has(key)) {
          return current;
        }
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
    setProviderEnabled(index, enabled);
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <Card className="flex h-full min-h-0 min-w-0 flex-col border-0 bg-transparent" style={{ boxShadow: "none" }}>
        <CardHeader className="flex-row items-center justify-between gap-3 border-0 px-0 pb-3 pt-0">
          <div className="relative w-full max-w-[340px] min-w-0">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 z-[1] h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={t("Search providers")}
              className="pl-8"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search providers")}
              value={query}
            />
          </div>
          <Button aria-label={t("Add provider")} onClick={addProvider} title={t("Add provider")} type="button">
            <Plus className="h-4 w-4" />
            {t("Add")}
          </Button>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto p-0" ref={listRef}>
          {providers.length === 0 ? (
            <div className="m-4 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-10 text-center">
              <Layers3 className="mx-auto mb-2 h-7 w-7 text-muted-foreground/40" />
              <div className="text-[12px] text-muted-foreground">{t("No providers configured")}</div>
              <div className="mt-1 text-[11px] text-muted-foreground/60">{t("Click Add to create one")}</div>
            </div>
          ) : null}
          {providers.length > 0 && visibleProviders.length === 0 ? (
            <div className="m-4 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-10 text-center text-[12px] text-muted-foreground">{t("No matching providers")}</div>
          ) : null}
          {visibleProviders.length > 0 ? (
            !wide ? (
              <div className="grid gap-2 p-3">
                <AnimatePresence initial={false}>
                  {visibleProviders.map(({ provider, index }) => {
                    const itemKey = providerListItemKey(provider, index);
                    const expanded = isGatewayProviderEnabled(provider) && expandedProviders.has(itemKey);
                    const providerAccountSnapshots = accountSnapshotsByProvider.get(provider.name) ?? [];
                    return (
                      <ProviderMobileCard
                        expanded={expanded}
                        index={index}
                        key={itemKey}
                        onCopyModel={copyModel}
                        onEdit={editProvider}
                        onRemove={removeProvider}
                        onSetEnabled={(providerIndex, enabled) => changeProviderEnabled(provider, providerIndex, enabled)}
                        onToggle={toggleProvider}
                        provider={provider}
                        snapshots={providerAccountSnapshots}
                      />
                    );
                  })}
                </AnimatePresence>
              </div>
            ) : (
              <div className="min-w-0">
                <div className="min-w-[1080px]">
                  <div className="sticky top-0 z-10 grid h-9 grid-cols-[minmax(260px,1fr)_80px_minmax(150px,0.65fr)_minmax(260px,1fr)_132px] items-center gap-3 border-b border-border bg-background/95 px-2 text-[11px] font-medium text-muted-foreground">
                    <div className="truncate">{t("Provider")}</div>
                    <div className="truncate">{t("Models")}</div>
                    <div className="truncate">{t("Account Usage")}</div>
                    <div className="truncate">{t("Endpoint")}</div>
                    <div aria-hidden="true" />
                  </div>
                  <div className="divide-y divide-border/50">
                    {visibleProviders.map(({ provider, index }) => {
                        const itemKey = providerListItemKey(provider, index);
                        const providerEnabled = isGatewayProviderEnabled(provider);
                        const expanded = providerEnabled && expandedProviders.has(itemKey);
                        const providerAccountSnapshots = accountSnapshotsByProvider.get(provider.name) ?? [];
                        const providerIconUrl = providerDisplayIcon(provider);
                        return (
                          <AnimatedListItem key={itemKey}>
                            <div
                              className={cn(
                                "group/row grid min-h-[56px] grid-cols-[minmax(260px,1fr)_80px_minmax(150px,0.65fr)_minmax(260px,1fr)_132px] items-center gap-3 rounded-[8px] px-2 py-2.5 transition-colors duration-75",
                                providerEnabled ? "cursor-pointer hover:bg-secondary/70" : "opacity-60 text-muted-foreground"
                              )}
                              onClick={() => toggleProvider(provider, index)}
                              onKeyDown={(event) => {
                                if (providerEnabled && (event.key === "Enter" || event.key === " ")) {
                                  event.preventDefault();
                                  toggleProvider(provider, index);
                                }
                              }}
                              role={providerEnabled ? "button" : undefined}
                              tabIndex={providerEnabled ? 0 : undefined}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                {providerEnabled ? (
                                  <button
                                    aria-expanded={expanded}
                                    aria-label={`${expanded ? t("Collapse") : t("Expand")} ${provider.name || t("provider")} ${t("models")}`}
                                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      toggleProvider(provider, index);
                                    }}
                                    title={expanded ? t("Collapse models") : t("Expand models")}
                                    type="button"
                                  >
                                    <ChevronRight className={cn("h-3.5 w-3.5 transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]", expanded && "rotate-90")} />
                                  </button>
                                ) : <div aria-hidden="true" className="h-6 w-6 shrink-0" />}
                                <ProviderPresetIcon className="h-8 w-8 rounded-[7px]" iconUrl={providerIconUrl} />
                                <div className="min-w-0">
                                  <div className="truncate text-[13px] font-medium text-foreground">{provider.name || t("Unnamed")}</div>
                                  <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground" title={providerCapabilitiesSummary(provider, t)}>
                                    {providerCapabilitiesSummary(provider, t)}
                                  </div>
                                </div>
                              </div>
                              <div className="min-w-0">
                                {providerEnabled ? (
                                  <button
                                    aria-expanded={expanded}
                                    className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      toggleProvider(provider, index);
                                    }}
                                    title={expanded ? t("Collapse models") : t("Expand models")}
                                    type="button"
                                  >
                                    <Badge variant={provider.models.length > 0 ? "outline" : "warning"}>{provider.models.length}</Badge>
                                  </button>
                                ) : <span className="text-[11px] text-muted-foreground">-</span>}
                              </div>
                              <ProviderAccountListCell provider={provider} snapshots={providerAccountSnapshots} />
                              <div className="min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={providerBaseUrl(provider)}>
                                {providerBaseUrl(provider) || t("Not set")}
                              </div>
                              <div className="flex items-center justify-end gap-2">
                                <div
                                  onClick={(event) => event.stopPropagation()}
                                  role="presentation"
                                >
                                  <Toggle
                                    ariaLabel={`${t(providerEnabled ? "Disable provider" : "Enable provider")} ${provider.name || t("provider")}`}
                                    checked={providerEnabled}
                                    onChange={(enabled) => changeProviderEnabled(provider, index, enabled)}
                                    title={t(providerEnabled ? "Enabled" : "Disabled")}
                                  />
                                </div>
                                <div className="ui-hover-actions flex items-center gap-0.5">
                                  <Button
                                    aria-label={`${t("Edit")} ${provider.name || t("provider")}`}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      editProvider(index);
                                    }}
                                    size="iconSm"
                                    title={t("Edit provider")}
                                    type="button"
                                    variant="ghost"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    aria-label={`${t("Remove")} ${provider.name || t("provider")}`}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      removeProvider(index);
                                    }}
                                    size="iconSm"
                                    title={t("Remove provider")}
                                    type="button"
                                    variant="ghost"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </div>
                            </div>
                            <AnimatePresence initial={false}>
                              {providerEnabled && expanded ? (
                                <AnimatedDisclosure key="provider-models">
                                  <div className="border-t border-border/50 bg-muted/20 px-4 py-3">
                                    {provider.capabilities?.length ? (
                                      <div className="mb-3 flex flex-wrap gap-2">
                                        {provider.capabilities.map((capability) => (
                                          <Badge key={`${capability.type}:${capability.baseUrl}`} variant="secondary">
                                            {translatedProviderProtocolLabel(capability.type, t)}
                                          </Badge>
                                        ))}
                                      </div>
                                    ) : null}
                                    {provider.models.length === 0 ? (
                                      <div className="rounded-md border border-dashed border-border bg-background/60 px-3 py-4 text-center text-[12px] text-muted-foreground">{t("No models configured")}</div>
                                    ) : (
                                      <div className="flex flex-wrap gap-2">
                                        {provider.models.map((model) => {
                                          const modelKey = `${itemKey}:${model}`;
                                          const displayName = providerModelDisplayName(provider, model);
                                          return (
                                            <button
                                              aria-label={`${t("Click to copy")} ${displayName}`}
                                              className="inline-flex max-w-full items-center rounded-full border border-border bg-background px-2.5 py-1 text-[11px] leading-4 text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                                              key={modelKey}
                                              onClick={() => void copyModel(model)}
                                              title={`${providerModelDisplayTitle(provider, model)} · ${t("Click to copy")}`}
                                              type="button"
                                            >
                                              <span className="min-w-0 truncate">{displayName}</span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                </AnimatedDisclosure>
                              ) : null}
                            </AnimatePresence>
                          </AnimatedListItem>
                        );
                      })}
                  </div>
                </div>
              </div>
            )
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function ProviderMobileCard({
  expanded,
  index,
  onCopyModel,
  onEdit,
  onRemove,
  onSetEnabled,
  onToggle,
  provider,
  snapshots
}: {
  expanded: boolean;
  index: number;
  onCopyModel: (model: string) => void | Promise<void>;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
  onSetEnabled: (index: number, enabled: boolean) => void;
  onToggle: (provider: GatewayProviderConfig, index: number) => void;
  provider: GatewayProviderConfig;
  snapshots: ProviderAccountSnapshot[];
}) {
  const t = useAppText();
  const providerIconUrl = providerDisplayIcon(provider);
  const providerEnabled = isGatewayProviderEnabled(provider);
  const models = providerEnabled ? provider.models : [];

  return (
    <AnimatedListItem>
      <article className={cn("rounded-md border border-border p-3", providerEnabled ? "bg-background" : "bg-muted/10 text-muted-foreground")}>
        <div className="flex min-w-0 items-start gap-3">
          <ProviderPresetIcon className="h-9 w-9 rounded-md" iconUrl={providerIconUrl} />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <h3 className="min-w-0 truncate text-[13px] font-semibold text-foreground">{provider.name || t("Unnamed")}</h3>
              {providerEnabled ? <Badge variant={models.length > 0 ? "outline" : "warning"}>{models.length} {t("models")}</Badge> : null}
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground" title={providerBaseUrl(provider)}>
              {providerBaseUrl(provider) || t("Not set")}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Toggle
              ariaLabel={`${t(providerEnabled ? "Disable provider" : "Enable provider")} ${provider.name || t("provider")}`}
              checked={providerEnabled}
              onChange={(enabled) => onSetEnabled(index, enabled)}
              title={t(providerEnabled ? "Enabled" : "Disabled")}
            />
            <Button
              aria-label={`${t("Edit")} ${provider.name || t("provider")}`}
              onClick={() => onEdit(index)}
              size="iconSm"
              title={t("Edit provider")}
              type="button"
              variant="ghost"
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button
              aria-label={`${t("Remove")} ${provider.name || t("provider")}`}
              onClick={() => onRemove(index)}
              size="iconSm"
              title={t("Remove provider")}
              type="button"
              variant="ghost"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <dl className="mt-3 grid grid-cols-1 gap-2 text-[12px]">
          <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2">
            <dt className="truncate text-muted-foreground">{t("Capability")}</dt>
            <dd className="min-w-0 truncate font-medium" title={providerCapabilitiesSummary(provider, t)}>{providerCapabilitiesSummary(provider, t)}</dd>
          </div>
          <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2">
            <dt className="truncate text-muted-foreground">{t("Account Usage")}</dt>
            <dd className="min-w-0"><ProviderAccountListCell provider={provider} snapshots={snapshots} /></dd>
          </div>
        </dl>

        {providerEnabled ? (
          <button
            aria-expanded={expanded}
            className="mt-3 flex h-8 w-full items-center justify-between rounded-md border border-border bg-muted/20 px-2 text-[12px] font-medium text-muted-foreground"
            onClick={() => onToggle(provider, index)}
            type="button"
          >
            <span>{expanded ? t("Hide models") : t("Show models")}</span>
            <ChevronRight className={cn("h-3.5 w-3.5 transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]", expanded && "rotate-90")} />
          </button>
        ) : null}

        <AnimatePresence initial={false}>
          {providerEnabled && expanded ? (
            <AnimatedDisclosure key="provider-mobile-models">
              <div className="mt-2 rounded-md border border-border bg-muted/20 p-2">
                {models.length === 0 ? (
                  <div className="px-2 py-3 text-center text-[12px] text-muted-foreground">{t("No models configured")}</div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {models.map((model) => {
                      const displayName = providerModelDisplayName(provider, model);
                      return (
                        <button
                          className="inline-flex max-w-full items-center rounded-full border border-border bg-background px-2.5 py-1 text-[11px] leading-4 text-foreground transition-colors hover:bg-accent"
                          key={`${provider.name}:${model}`}
                          onClick={() => void onCopyModel(model)}
                          title={`${providerModelDisplayTitle(provider, model)} · ${t("Click to copy")}`}
                          type="button"
                        >
                          <span className="truncate">{displayName}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </AnimatedDisclosure>
          ) : null}
        </AnimatePresence>
      </article>
    </AnimatedListItem>
  );
}

export function ModelsView({
  config,
  updateModelDescription
}: {
  config: AppConfig;
  updateModelDescription: (providerIndex: number, model: string, description: string) => void;
}) {
  const t = useAppText();
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [descriptionTarget, setDescriptionTarget] = useState<{
    description: string;
    displayName?: string;
    model: string;
    providerIndex: number;
    providerName?: string;
  }>();
  const [query, setQuery] = useState("");
  const rows = useMemo(() => createModelCatalogItems(config), [config]);
  const normalizedQuery = useDeferredValue(query.trim().toLowerCase());
  const visibleRows = useMemo(
    () => rows.filter((row) => modelCatalogItemMatchesQuery(row, normalizedQuery)),
    [normalizedQuery, rows]
  );

  const openDescriptionDialog = useCallback((row: ModelCatalogItem) => {
    if (row.providerIndex === undefined) {
      return;
    }
    const description = row.description ?? "";
    setDescriptionDraft(description);
    setDescriptionTarget({
      description,
      displayName: row.displayName,
      model: row.model,
      providerIndex: row.providerIndex,
      providerName: row.providerName
    });
  }, []);

  function closeDescriptionDialog() {
    setDescriptionDraft("");
    setDescriptionTarget(undefined);
  }

  function saveDescriptionDialog() {
    if (!descriptionTarget) {
      return;
    }
    updateModelDescription(descriptionTarget.providerIndex, descriptionTarget.model, descriptionDraft);
    closeDescriptionDialog();
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <Card className="flex h-full min-h-0 min-w-0 flex-col border-0 bg-transparent" style={{ boxShadow: "none" }}>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 border-0 px-0 pb-3 pt-0">
          <div className="min-w-[180px] flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <CardTitle className="min-w-0 text-[18px] font-semibold tracking-[-0.02em]">{t("Models")}</CardTitle>
            </div>
          </div>
          <div className="relative w-[320px] max-w-full">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 z-[1] h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={t("Search all models")}
              className="pl-8"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search all models")}
              value={query}
            />
          </div>
        </CardHeader>
        <ModelCatalogList empty={rows.length === 0} onEdit={openDescriptionDialog} query={normalizedQuery} rows={visibleRows} />
      </Card>
      <ModelCatalogDescriptionDialog
        draft={descriptionDraft}
        onChange={setDescriptionDraft}
        onClose={closeDescriptionDialog}
        onSave={saveDescriptionDialog}
        target={descriptionTarget}
      />
    </div>
  );
}

// Descriptions are clamped to two lines. Keep a fixed row height so scrolling
// never requires measuring individual rows or animating offscreen items.
const modelRowHeight = 64;

const ModelCatalogList = memo(function ModelCatalogList({ empty, onEdit, query, rows }: {
  empty: boolean;
  onEdit: (row: ModelCatalogItem) => void;
  query: string;
  rows: ModelCatalogItem[];
}) {
  const t = useAppText();
  const { listRef, onScroll, start, end, padding } = useWindowedRows(rows.length, modelRowHeight, query);
  return (
    <CardContent className="min-h-0 flex-1 overflow-auto p-0" onScroll={onScroll} ref={listRef}>
      {empty ? (
        <div className="m-4 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-10 text-center">
          <Box className="mx-auto mb-2 h-7 w-7 text-muted-foreground/40" />
          <div className="text-[12px] text-muted-foreground">{t("No models available")}</div>
        </div>
      ) : null}
      {!empty && rows.length === 0 ? (
        <div className="m-4 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-10 text-center text-[12px] text-muted-foreground">{t("No matching models")}</div>
      ) : null}
      {rows.length > 0 ? (
        <div className="min-w-0">
          <div className="min-w-[680px]">
            <div className="sticky top-0 z-10 grid h-9 grid-cols-[minmax(0,1fr)_minmax(260px,1.5fr)] items-center gap-3 border-b border-border bg-background/95 px-2 text-[11px] font-medium text-muted-foreground">
              <div className="truncate">{t("Model")}</div>
              <div className="truncate">{t("Description")}</div>
            </div>
            <div style={padding}>
              {rows.slice(start, end).map((row) => (
                <div
                  style={{ height: modelRowHeight }}
                  className="grid border-b border-border/60 grid-cols-[minmax(0,1fr)_minmax(260px,1.5fr)] items-start gap-3 px-4 py-2.5 transition-colors hover:bg-muted/35"
                  key={row.key}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-semibold text-foreground" title={row.displayName ?? row.model}>
                      {row.displayName ?? row.model}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground" title={row.providerName ? `${row.providerName}/${row.model}` : row.model}>
                      {row.providerName ? `${row.providerName}/${row.model}` : row.model}
                    </div>
                  </div>
                  <div className="min-w-0">
                    {row.providerIndex !== undefined ? (
                      <div className="flex min-w-0 items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="line-clamp-2 text-[12px] leading-5 text-muted-foreground" title={row.description ?? ""}>
                            {row.description || "-"}
                          </div>
                        </div>
                        <Button
                          aria-label={`${t("Edit description")} ${row.displayName ?? row.model}`}
                          className="h-7 w-7 shrink-0 p-0"
                          onClick={() => onEdit(row)}
                          title={t("Edit description")}
                          type="button"
                          variant="ghost"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ) : (
                      <div className="line-clamp-2 text-[12px] leading-5 text-muted-foreground" title={row.description ?? ""}>
                        {row.description || "-"}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </CardContent>
  );
});

function ModelCatalogDescriptionDialog({
  draft,
  onChange,
  onClose,
  onSave,
  target
}: {
  draft: string;
  onChange: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
  target?: {
    description: string;
    displayName?: string;
    model: string;
    providerName?: string;
  };
}) {
  const t = useAppText();
  const open = Boolean(target);
  const title = target?.displayName || target?.model || t("Model");
  const subtitle = target?.providerName ? `${target.providerName}/${target.model}` : target?.model;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t("Edit description")}</DialogTitle>
          <Button aria-label={t("Close dialog")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-foreground" title={title}>{title}</div>
            {subtitle ? <div className="truncate font-mono text-[11px] text-muted-foreground" title={subtitle}>{subtitle}</div> : null}
          </div>
          <Field label={t("Description")}>
            <Textarea
              aria-label={`${t("Description")} ${title}`}
              className="min-h-[160px] resize-y text-[12px]"
              onChange={(event) => onChange(event.target.value)}
              placeholder={t("Describe model strengths, tradeoffs, and best-fit tasks.")}
              value={draft}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          <Button disabled={draft.trim() === (target?.description ?? "").trim()} onClick={onSave} type="button">
            {t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProviderAccountListCell({ provider, snapshots }: { provider: GatewayProviderConfig; snapshots: ProviderAccountSnapshot[] }) {
  const t = useAppText();
  if (!isGatewayProviderEnabled(provider)) {
    return <div className="min-w-0 truncate text-[11px] text-muted-foreground">{t("Disabled")}</div>;
  }
  const sortedSnapshots = [...snapshots].sort(compareProviderAccountSnapshots);
  const snapshot = sortedSnapshots[0];
  const meter = snapshot ? primaryProviderAccountMeter(snapshot) : undefined;
  const fallbackText = snapshot ? snapshot.message ?? snapshot.errors?.[0]?.message : undefined;

  if (!provider.account?.enabled && snapshots.length === 0) {
    return <div className="min-w-0 text-[12px] text-muted-foreground">{t("Usage tracking not configured")}</div>;
  }

  if (!snapshot) {
    return <div className="min-w-0 truncate text-[11px] text-muted-foreground">{t("Pending")}</div>;
  }

  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
        {meter ? <span className="min-w-0 truncate text-[11px] font-medium">{formatProviderAccountMeterValue(meter)}</span> : null}
        {sortedSnapshots.length > 1 ? <span className="shrink-0 text-muted-foreground">{sortedSnapshots.length} {t("keys")}</span> : null}
      </div>
      {providerAccountSnapshotCredentialLabel(snapshot) ? (
        <div className="mt-0.5 truncate text-[10px] font-semibold text-muted-foreground" title={providerAccountSnapshotLabel(snapshot)}>
          {providerAccountSnapshotCredentialLabel(snapshot)}
        </div>
      ) : null}
      {!meter && fallbackText ? (
        <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
          {t(fallbackText)}
        </div>
      ) : null}
    </div>
  );
}

export function DeleteProviderDialog({
  onClose,
  onConfirm,
  provider
}: {
  onClose: () => void;
  onConfirm: () => void;
  provider: GatewayProviderConfig;
}) {
  const t = useAppText();
  const name = provider.name || t("Unnamed provider");
  const baseUrl = providerBaseUrl(provider);

  return (
    <Dialog onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t("Delete Provider")}</DialogTitle>
          </div>
          <Button aria-label={t("Close dialog")} onClick={onClose} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>

        <DialogBody className="space-y-3">
          <p className="text-[13px] leading-relaxed text-foreground">
            {t("Delete this provider from the configuration?")}
          </p>
          <div className="space-y-1.5 rounded-[10px] bg-muted/55 px-3.5 py-2.5 text-[12px] text-muted-foreground">
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Name")}</span>
              <span className="min-w-0 truncate font-medium text-foreground" title={name}>{name}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{t("Base URL")}</span>
              <span className="min-w-0 truncate font-mono text-[11px] text-foreground" title={baseUrl}>{baseUrl || t("Not set")}</span>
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
                <div className="rounded-md border border-border bg-muted/30 px-3 py-2.5">
                  <div className="flex items-start gap-2 text-[12px] font-medium text-foreground">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{t("External provider link")}</span>
                  </div>
                  <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                    {t("This provider link came from an external website. Review details before importing.")}
                  </div>
                </div>
              ) : null}
              <div className="flex min-w-0 items-center gap-3 rounded-md border border-border bg-background px-3 py-2.5">
                <div className="relative shrink-0">
                  <ProviderPresetIcon className="h-10 w-10 rounded-md" iconUrl={providerIconUrl} preset={providerPreset} />
                  {iconLoading ? (
                    <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full border border-border bg-background">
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
              <div className="rounded-md border border-border bg-muted/30 px-3 py-2.5">
                <div className="flex items-start gap-2 text-[12px] font-medium text-foreground">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{t("Remote provider manifest")}</span>
                </div>
                <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                  {t("CCR will fetch this HTTPS manifest with strict safety checks before showing provider details.")}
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
    <div className={cn("min-w-0 rounded-md border border-border bg-background px-3 py-2", className)}>
      <div className="truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("mt-1 min-w-0 truncate text-[12px] text-foreground", mono && "font-mono text-[11px]")} title={value}>
        {value}
      </div>
    </div>
  );
}

type ProviderPresetComboboxOption = {
  iconUrl?: string;
  label: string;
  preset?: ProviderPreset;
  value: string;
};

function ProviderPresetCombobox({
  onChange,
  options,
  value
}: {
  onChange: (value: string) => void;
  options: ProviderPresetComboboxOption[];
  value: string;
}) {
  const t = useAppText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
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
  const selected = options.find((option) => option.value === value) ?? options.find((option) => option.value === "");
  const normalizedQuery = query.trim().toLowerCase();
  const filteredOptions = normalizedQuery
    ? options.filter((option) => providerPresetOptionMatchesQuery(option, normalizedQuery))
    : options;
  const selectedExternalUrl = providerPresetOptionPlatformUrl(selected);
  const selectedEndpointUrl = selected?.preset ? primaryProviderPresetEndpoint(selected.preset)?.baseUrl : undefined;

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
      const availableWidth = Math.max(220, viewportWidth - margin * 2);
      const width = Math.min(Math.max(260, anchor.width), availableWidth);
      const left = Math.min(Math.max(margin, anchor.left), viewportWidth - margin - width);
      const below = Math.max(0, viewportHeight - anchor.bottom - margin - gap);
      const above = Math.max(0, anchor.top - margin - gap);
      const placement = below < 260 && above > below ? "above" : "below";
      const availableHeight = Math.max(140, placement === "above" ? above : below);
      const maxHeight = Math.min(328, availableHeight);
      const listHeight = Math.max(96, Math.min(248, maxHeight - 44));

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

  function chooseOption(nextValue: string) {
    onChange(nextValue);
    setQuery("");
    setOpen(false);
  }

  function toggleOpen() {
    if (!open) {
      setQuery("");
    }
    setOpen((current) => !current);
  }

  function openSelectedExternalUrl() {
    if (!selectedExternalUrl) {
      return;
    }
    openExternalUrl(selectedExternalUrl);
  }

  return (
    <div className="relative min-w-0" ref={rootRef}>
      <div
        aria-controls="provider-preset-options"
        aria-expanded={open}
        aria-haspopup="listbox"
        className={cn(
          "flex min-h-12 w-full min-w-0 cursor-pointer items-center gap-3 rounded-md border border-border bg-background px-3 py-2 text-left outline-none transition-[background-color,border-color,box-shadow,color] hover:border-muted-foreground/45 hover:bg-muted/20 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring/25",
          open && "border-ring/35 bg-muted/30"
        )}
        onClick={toggleOpen}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        role="button"
        tabIndex={0}
      >
        <ProviderPresetIcon className="h-8 w-8 rounded-md" iconUrl={selected?.iconUrl} preset={selected?.preset} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-foreground">{selected ? selected.label : t("Select preset provider")}</div>
          {selectedEndpointUrl ? (
            <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={selectedEndpointUrl}>{selectedEndpointUrl}</div>
          ) : null}
        </div>
        {selectedExternalUrl ? (
          <Button
            aria-label={t("Open provider website")}
            onKeyDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              openSelectedExternalUrl();
            }}
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
            size="iconSm"
            title={t("Open provider website")}
            type="button"
            variant="ghost"
          >
            <ExternalLink className="h-4 w-4" />
          </Button>
        ) : null}
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </div>

      <PopoverPortal open={open}>
        <AnimatedPopover
          className="fixed z-[140]"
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
            <div className="relative mb-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label={t("Filter")}
                className="h-8 pl-8"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const first = filteredOptions[0];
                    if (first) {
                      chooseOption(first.value);
                    }
                  }
                }}
                placeholder={t("Filter")}
                ref={inputRef}
                value={query}
              />
            </div>
            <div
              className="overflow-auto"
              id="provider-preset-options"
              role="listbox"
              style={{ maxHeight: `${popoverLayout?.listHeight ?? 240}px` }}
            >
              {filteredOptions.length > 0 ? (
                filteredOptions.map((option) => {
                  const selectedOption = option.value === value;
                  return (
                    <button
                      aria-selected={selectedOption}
                      className={cn(
                        "flex h-9 w-full min-w-0 items-center gap-2 rounded-[5px] px-2 text-left text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/25",
                        selectedOption ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted"
                      )}
                      key={option.value}
                      onClick={() => chooseOption(option.value)}
                      role="option"
                      type="button"
                    >
                      <ProviderPresetIcon className="h-5 w-5 rounded-[5px]" iconUrl={option.iconUrl} preset={option.preset} />
                      <span className="min-w-0 flex-1 truncate">{option.label}</span>
                      {selectedOption ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                    </button>
                  );
                })
              ) : (
                <div className="px-2 py-5 text-center text-[12px] text-muted-foreground">{t("No provider presets found")}</div>
              )}
            </div>
          </PopoverContent>
        </AnimatedPopover>
      </PopoverPortal>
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
      <span className={cn("flex shrink-0 items-center justify-center overflow-hidden border border-border bg-background", className)}>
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
    <span className={cn("flex shrink-0 items-center justify-center border border-border bg-muted text-[10px] font-semibold text-muted-foreground", className)}>
      {label || <Globe className="h-3.5 w-3.5" />}
    </span>
  );
}

function ProviderImportHeader({
  draft,
  provider,
  preset
}: {
  draft: AddProviderDraft;
  provider: ProviderDeepLinkPayload;
  preset?: ProviderPreset;
}) {
  const t = useAppText();
  const baseUrl = draft.baseUrl.trim() || provider.baseUrl;
  const displayName = draft.name.trim() || provider.name?.trim() || inferProviderNameFromBaseUrl(baseUrl);
  const iconUrl = draft.icon.trim() || providerDeepLinkDisplayIcon(provider);
  const platformUrl = providerImportPlatformUrl(provider, baseUrl, preset);

  function openPlatform() {
    if (!platformUrl) {
      return;
    }
    openExternalUrl(platformUrl);
  }

  return (
    <div className="sm:col-span-2 flex min-w-0 items-center gap-3 rounded-md border border-border bg-background px-3 py-2.5">
      <ProviderPresetIcon className="h-10 w-10 rounded-md" iconUrl={iconUrl} preset={preset} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold text-foreground">{displayName}</div>
        <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={baseUrl}>{baseUrl}</div>
      </div>
      {platformUrl ? (
        <Button
          aria-label={t("Open provider website")}
          onClick={openPlatform}
          size="iconSm"
          title={t("Open provider website")}
          type="button"
          variant="ghost"
        >
          <ExternalLink className="h-4 w-4" />
        </Button>
      ) : null}
    </div>
  );
}

function providerImportPlatformUrl(provider: ProviderDeepLinkPayload, baseUrl: string, preset: ProviderPreset | undefined): string | undefined {
  return normalizedHttpUrl(provider.source) ?? providerPresetWebsiteUrlForBaseUrl(preset, baseUrl || provider.baseUrl);
}

function openExternalUrl(url: string) {
  if (window.ccr?.openExternal) {
    void window.ccr.openExternal(url).catch(() => undefined);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function normalizedHttpUrl(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }

  try {
    const url = new URL(providerUrlWithDefaultScheme(trimmed));
    if (!["http:", "https:"].includes(url.protocol)) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

function providerPresetOptionMatchesQuery(
  option: ProviderPresetComboboxOption,
  query: string
): boolean {
  const preset = option.preset;
  const haystack = [
    option.label,
    option.value,
    preset?.id,
    preset?.name,
    ...(preset?.aliases ?? []),
    ...(preset?.endpoints.map((endpoint) => endpoint.baseUrl) ?? [])
  ].filter(Boolean).join("\n").toLowerCase();
  return haystack.includes(query);
}

function providerPresetOptionPlatformUrl(option: ProviderPresetComboboxOption | undefined): string | undefined {
  if (!option?.preset) {
    return undefined;
  }
  return providerPresetWebsiteUrlForEndpoint(option.preset, primaryProviderPresetEndpoint(option.preset));
}

function providerPresetWebsiteUrlForBaseUrl(preset: ProviderPreset | undefined, baseUrl: string): string | undefined {
  if (!preset) {
    return undefined;
  }
  const normalizedBaseUrl = baseUrl.trim();
  const endpoint = normalizedBaseUrl
    ? preset.endpoints.find((item) => item.baseUrl.trim() === normalizedBaseUrl)
    : undefined;
  return providerPresetWebsiteUrlForEndpoint(preset, endpoint);
}

function providerPresetWebsiteUrlForEndpoint(
  preset: ProviderPreset,
  endpoint: ReturnType<typeof primaryProviderPresetEndpoint> | undefined
): string | undefined {
  return normalizedHttpUrl(endpoint?.websiteUrl) ?? normalizedHttpUrl(preset.websiteUrl);
}

function providerDraftNameShouldFollowPreset(
  name: string,
  previousPreset: ProviderPreset | undefined,
  t: (value: string) => string
): boolean {
  const trimmed = name.trim();
  if (!trimmed || /^provider-\d+$/i.test(trimmed)) {
    return true;
  }
  if (!previousPreset) {
    return false;
  }
  return [previousPreset.name, t(previousPreset.name)].some((baseName) =>
    providerNameMatchesGeneratedPresetName(trimmed, baseName)
  );
}

function providerNameMatchesGeneratedPresetName(name: string, baseName: string): boolean {
  const normalizedName = name.trim().toLowerCase();
  const normalizedBaseName = baseName.trim().toLowerCase();
  if (!normalizedBaseName) {
    return false;
  }
  if (normalizedName === normalizedBaseName) {
    return true;
  }
  if (!normalizedName.startsWith(`${normalizedBaseName} `)) {
    return false;
  }
  return /^\d+$/.test(normalizedName.slice(normalizedBaseName.length + 1));
}

function LocalAgentProviderImportPanel({
  mode,
  onChange,
  providerPlugins,
  providers
}: {
  mode: "add" | "edit";
  onChange: (patch: Partial<AddProviderDraft>, resetProbe?: boolean) => void;
  providerPlugins: unknown[];
  providers: GatewayProviderConfig[];
}) {
  const t = useAppText();
  const formatError = useAppErrorText();
  const [candidates, setCandidates] = useState<LocalAgentProviderCandidate[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [importingId, setImportingId] = useState("");
  const [scanAttempt, setScanAttempt] = useState(0);

  useEffect(() => {
    if (mode !== "add" || !window.ccr?.getLocalAgentProviderCandidates) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    void window.ccr.getLocalAgentProviderCandidates()
      .then((items) => {
        if (!cancelled) {
          setCandidates(items.filter((item) =>
            item.status !== "missing" &&
            !localAgentProviderAlreadyImported(item, providers, providerPlugins)
          ));
        }
      })
      .catch((scanError) => {
        if (!cancelled) {
          setError(formatError(scanError));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mode, providerPlugins, providers, scanAttempt]);

  if (mode !== "add" || (candidates.length === 0 && !error)) {
    return null;
  }

  async function importCandidate(candidate: LocalAgentProviderCandidate) {
    if (!window.ccr?.importLocalAgentProvider || !candidate.importable) {
      return;
    }
    setImportingId(candidate.id);
    setError("");
    try {
      const result = await window.ccr.importLocalAgentProvider({
        id: candidate.id,
        providerNames: providers.map((provider) => provider.name)
      });
      const accountDraft = createProviderAccountDraftFromConfig(result.provider.account);
      const protocol = result.provider.protocol ?? "openai_chat_completions";
      onChange({
        ...accountDraft,
        apiKey: result.provider.apiKey ?? "",
        baseUrl: result.provider.baseUrl,
        capabilities: result.provider.capabilities ?? [],
        credentialMode: "apiKey",
        credentials: [],
        icon: result.provider.icon?.trim() || localAgentProviderIconUrls[candidate.kind] || "",
        modelDescriptions: result.provider.modelDescriptions,
        modelDisplayNames: result.provider.modelDisplayNames,
        modelMetadata: result.provider.modelMetadata,
        modelSearch: "",
        modelsText: result.provider.models.join("\n"),
        name: result.provider.name?.trim() || inferProviderNameFromBaseUrl(result.provider.baseUrl),
        presetId: customProviderPresetId,
        providerPlugins: result.providerPlugins,
        protocol,
        selectedModels: [],
        selectedProtocols: [protocol]
      }, true);
    } catch (importError) {
      setError(formatError(importError));
    } finally {
      setImportingId("");
    }
  }

  return (
    <div className="sm:col-span-2 rounded-md border border-border bg-muted/20 p-3">
      <div className="mb-2 flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-semibold text-foreground">{t("Import local agent provider")}</div>
          <div className="mt-0.5 text-[12px] leading-5 text-muted-foreground">{t("CCR scanned this computer for local Claude Code, Codex, Grok CLI, Kimi CLI, OpenCode CLI, and ZCode providers. Click Import to add one as a gateway provider.")}</div>
        </div>
        <Button aria-label={t("Scan local providers again")} disabled={loading || Boolean(importingId)} onClick={() => setScanAttempt((value) => value + 1)} size="sm" variant="outline">
          {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {t("Scan again")}
        </Button>
      </div>

      {candidates.length > 0 ? (
        <div className="grid grid-cols-1 gap-2">
          {candidates.map((candidate) => {
            const iconUrl = localAgentProviderIconUrls[candidate.kind];
            const importing = importingId === candidate.id;
            return (
              <div
                className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2"
                key={candidate.id}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                    <img alt="" className="h-full w-full object-cover" draggable={false} src={iconUrl} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate text-[12px] font-semibold">{candidate.name}</span>
                      <Badge variant={candidate.importable ? "success" : candidate.status === "locked" ? "warning" : "outline"}>
                        {candidate.importable ? t("Ready") : t("Login unavailable")}
                      </Badge>
                    </div>
                    {candidate.importable ? (
                      <div className="mt-1 truncate text-[12px] text-muted-foreground" title={candidate.sourceFile || candidate.detail}>
                        {candidate.detail ? t(candidate.detail) : candidate.sourceFile}
                      </div>
                    ) : (
                      <div className="mt-1 space-y-2 text-[12px] leading-5 text-muted-foreground">
                        <p>{t(candidate.detail || "Cannot read local login information. Sign in to the agent and scan again, or configure an API key manually.")}</p>
                        <Button onClick={() => onChange({ presetId: customProviderPresetId }, true)} size="sm" variant="outline">{t("Configure API key manually")}</Button>
                      </div>
                    )}
                  </div>
                </div>
                <Button
                  className="h-8 px-2"
                  disabled={!candidate.importable || Boolean(importingId)}
                  onClick={() => void importCandidate(candidate)}
                  type="button"
                  variant={candidate.importable ? "default" : "outline"}
                >
                  <AnimatedIconSwap iconKey={importing ? "importing" : "import"}>
                    {importing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  </AnimatedIconSwap>
                  {t("Import")}
                </Button>
              </div>
            );
          })}
        </div>
      ) : loading ? (
        <div className="rounded-md border border-dashed border-border bg-background px-3 py-4 text-center text-[12px] text-muted-foreground">
          {t("Scanning local agent logins")}
        </div>
      ) : null}

      {error ? (
        <div className="mt-2 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div><p>{t("Local provider import failed. Scan again or configure an API key manually.")}</p><details className="mt-2"><summary className="cursor-pointer">{t("Technical details")}</summary><p className="mt-1 break-all">{error}</p></details></div>
        </div>
      ) : null}
    </div>
  );
}

const localAgentProviderApiKey = "ccr-local-agent-login";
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
  const localProviderNames = new Set(providers
    .filter((provider) => provider.api_key === localAgentProviderApiKey)
    .flatMap((provider) => [
      provider.name,
      provider.type ? `${provider.name}::${provider.type}` : ""
    ])
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean));
  if (localProviderNames.size === 0) {
    return false;
  }

  const candidateProviderExists = providers.some((provider) =>
    provider.api_key === localAgentProviderApiKey &&
    provider.name.trim().toLowerCase().startsWith(candidate.name.toLowerCase())
  );
  if (candidateProviderExists) {
    return true;
  }

  return providerPlugins.some((plugin) => {
    const key = isPlainRecord(plugin) && typeof plugin.key === "string" ? plugin.key : "";
    const providerName = isPlainRecord(plugin) && typeof plugin.providerName === "string" ? plugin.providerName : "";
    return (
      key.startsWith("ccr-local-agent-") &&
      suffixes.some((suffix) => key.endsWith(suffix)) &&
      localProviderNames.has(providerName.trim().toLowerCase())
    );
  });
}

export type ProviderSetupStepId = "provider" | "credentials" | "models" | "verify";

export const providerSetupStepIds: ProviderSetupStepId[] = ["provider", "credentials", "models", "verify"];

function ProviderSetupProgress({
  activeStep,
  automatic,
  className,
  credentialReady,
  modelsReady,
  onSelectStep,
  providerReady,
  variant = "block",
  verified
}: {
  activeStep?: ProviderSetupStepId;
  automatic: boolean;
  className?: string;
  credentialReady: boolean;
  modelsReady: boolean;
  onSelectStep?: (step: ProviderSetupStepId) => void;
  providerReady: boolean;
  variant?: "block" | "divider";
  verified: boolean;
}) {
  const t = useAppText();
  const steps = [
    { complete: providerReady, description: "Endpoint and identity", id: "provider" as const, label: "Choose provider" },
    { complete: credentialReady, description: "Secret used for requests", id: "credentials" as const, label: "Add credentials" },
    { complete: modelsReady, description: "Available model IDs", id: "models" as const, label: "Pick models" },
    { complete: verified, description: automatic ? "Verify each model" : "Optional health check",
      id: "verify" as const, label: automatic ? "Detect protocols" : "Verify connection" }
  ];
  const firstIncompleteIndex = steps.findIndex((step) => !step.complete);
  const activeIndex = activeStep
    ? Math.max(0, steps.findIndex((step) => step.id === activeStep))
    : Math.max(0, firstIncompleteIndex);

  if (activeStep) {
    const progressPercent = ((activeIndex + 1) / steps.length) * 100;

    return (
      <div
        aria-label={`${t("Step")} ${activeIndex + 1} / ${steps.length}`}
        className={cn("min-w-0", variant === "divider" && "shrink-0", className)}
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={steps.length}
        aria-valuenow={activeIndex + 1}
      >
        <div className={cn(
          "overflow-hidden bg-muted",
          variant === "divider" ? "h-0.5 bg-border" : "h-1.5 rounded-full"
        )}>
          <div
            className={cn("h-full bg-primary transition-[width]", variant === "block" && "rounded-full")}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-2 rounded-md border border-border/70 bg-muted/15 p-2 sm:grid-cols-4",
        className
      )}
    >
      {steps.map((step, index) => {
        const complete = step.complete;
        const active = index === activeIndex;
        const className = cn(
          "flex min-h-11 min-w-0 items-center gap-2 rounded-[5px] border px-2 py-1.5 text-left",
          onSelectStep && "transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25",
          complete
            ? active
              ? "border-border bg-background text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
              : "border-transparent bg-transparent text-foreground"
            : active
              ? "border-border bg-background text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
              : "border-transparent bg-transparent text-muted-foreground"
        );
        const content = (
          <>
            <span className={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
              complete
                ? "border-primary/25 bg-primary/10 text-primary"
                : active
                  ? "border-foreground/15 bg-foreground text-background"
                  : "border-border bg-background text-muted-foreground"
            )}>
              {complete ? <Check className="h-3.5 w-3.5" /> : index + 1}
            </span>
            <div className="min-w-0">
              <div className="truncate text-[12px] font-semibold">{t(step.label)}</div>
              <div className="truncate text-[10.5px] leading-4 text-muted-foreground">
                {complete ? t("Done") : active ? t("In progress") : t("Pending")}
              </div>
            </div>
          </>
        );

        return onSelectStep ? (
          <button
            aria-current={active ? "step" : undefined}
            className={className}
            key={step.label}
            onClick={() => onSelectStep(step.id)}
            type="button"
          >
            {content}
          </button>
        ) : (
          <div aria-current={active ? "step" : undefined} className={className} key={step.label}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

function ProviderFormStepHeader({
  description,
  title
}: {
  description: string;
  title: string;
}) {
  return (
    <div className="sm:col-span-2 flex min-w-0 items-start justify-between gap-3 pb-1">
      <div className="min-w-0 space-y-1">
        <div className="truncate text-[14px] font-semibold text-foreground">{title}</div>
        <p className="max-w-[540px] text-[12px] leading-5 text-muted-foreground">{description}</p>
      </div>

    </div>
  );
}

function ProviderConnectionStatusPanel({
  className,
  connectivityLoading,
  connectivityProbe,
  hasConnectivityCheckInputs,
  localAgentImport,
  onCheck,
  probeLoading
}: {
  className?: string;
  connectivityLoading: boolean;
  connectivityProbe?: GatewayProviderProbeResult;
  hasConnectivityCheckInputs: boolean;
  localAgentImport: boolean;
  onCheck?: () => Promise<unknown>;
  probeLoading: boolean;
}) {
  const t = useAppText();
  const connectionVerified = providerProbeHasSupportedProtocol(connectivityProbe);
  const protocolTitle = localAgentImport ? "Local login provider" : "Manual protocol selection";
  const protocolDescription = localAgentImport
    ? "The imported local agent login is connected when this provider is saved."
    : "Use the selected protocols for all models.";
  const requestTitle = connectivityLoading
    ? "Checking connection"
    : localAgentImport
      ? "Available after saving"
      : connectionVerified
        ? "Connection verified"
        : hasConnectivityCheckInputs
          ? "Not verified yet"
          : "Waiting for required fields";
  const requestDescription = connectivityLoading
    ? "CCR is sending a limited real model request."
    : localAgentImport
      ? "The imported local agent login is connected when this provider is saved."
      : connectionVerified
        ? "A real model request succeeded with the selected provider settings."
        : hasConnectivityCheckInputs
          ? "Optional. Check Connection sends a real model request and may consume provider credits."
          : "API endpoint, API key, and at least one model are required before verification.";

  return (
    <div className={cn("rounded-md border border-border bg-muted/20 p-3", className)}>
      <div className="grid grid-cols-1 gap-2">
        <ProviderConnectionStatusRow
          description={t(protocolDescription)}
          loading={false}
          state="success"
          title={t(protocolTitle)}
        />
        <ProviderConnectionStatusRow
          action={onCheck && hasConnectivityCheckInputs ? (
            <Button
              className="h-8 px-2"
              disabled={connectivityLoading || probeLoading}
              onClick={() => void onCheck()}
              type="button"
              variant="outline"
            >
              <AnimatedIconSwap iconKey={connectivityLoading ? "checking" : "check"}>
                {connectivityLoading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              </AnimatedIconSwap>
              {t("Check Connection")}
            </Button>
          ) : null}
          description={t(requestDescription)}
          loading={connectivityLoading}
          state={connectionVerified || localAgentImport ? "success" : hasConnectivityCheckInputs ? "warning" : "pending"}
          title={t(requestTitle)}
        />
      </div>
    </div>
  );
}

function ProviderConnectionStatusRow({
  action,
  description,
  loading,
  state,
  title
}: {
  action?: ReactNode;
  description: string;
  loading?: boolean;
  state: "pending" | "success" | "warning";
  title: string;
}) {
  return (
    <div className={cn(
      "flex min-w-0 items-start gap-2 rounded-md border bg-background px-3 py-2",
      state === "success" && "border-emerald-500/30",
      state === "warning" && "border-amber-500/30",
      state === "pending" && "border-border"
    )}>
      <span className={cn(
        "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full",
        state === "success" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        state === "warning" && "bg-amber-500/10 text-amber-700 dark:text-amber-300",
        state === "pending" && "bg-muted text-muted-foreground"
      )}>
        {loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : state === "success" ? <Check className="h-3.5 w-3.5" /> : <Info className="h-3.5 w-3.5" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] font-semibold text-foreground">{title}</div>
        <div className="mt-0.5 text-[12px] leading-5 text-muted-foreground">{description}</div>
      </div>
      {action ? <div className="ml-auto shrink-0 self-center">{action}</div> : null}
    </div>
  );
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

function ProviderCredentialModeTabs({
  onChange,
  value
}: {
  onChange: (value: AddProviderDraft["credentialMode"]) => void;
  value: AddProviderDraft["credentialMode"];
}) {
  const t = useAppText();
  const options: Array<{
    description: string;
    label: string;
    value: AddProviderDraft["credentialMode"];
  }> = [
    {
      description: "Use one key for every request.",
      label: "API key",
      value: "apiKey"
    },
    {
      description: "Use multiple keys with optional limits.",
      label: "Credential pool",
      value: "pool"
    }
  ];

  return (
    <Tabs
      onValueChange={(nextValue) => onChange(nextValue as AddProviderDraft["credentialMode"])}
      value={value}
    >
      <TabsList
        aria-label={t("Credential method")}
        className="grid w-full grid-cols-1 gap-1 border border-border bg-muted/20 sm:grid-cols-2"
      >
        {options.map((option) => {
          const selected = value === option.value;

          return (
            <TabsTrigger
              className={cn(
                "relative flex min-h-[64px] min-w-0 flex-col items-start justify-center overflow-hidden whitespace-normal rounded-[5px] border px-3 py-2 text-left outline-none transition-[background-color,border-color,box-shadow,color] focus-visible:ring-2 focus-visible:ring-ring/25",
                selected
                  ? "border-primary/65 bg-primary/10 text-primary shadow-[0_1px_2px_rgba(0,102,220,0.16),inset_0_0_0_1px_rgba(59,130,246,0.28)]"
                  : "border-transparent text-muted-foreground hover:border-border hover:bg-background/70 hover:text-foreground"
              )}
              key={option.value}
              value={option.value}
            >
              <span className="block w-full text-[12px] font-semibold leading-4">{t(option.label)}</span>
              <span className={cn("mt-0.5 block w-full text-[11px] font-normal leading-4", selected ? "text-primary/80" : "text-muted-foreground")}>
                {t(option.description)}
              </span>
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );
}

function ModelProtocolResults({ models, probe, loading, onDetect, onRemoveModel }: {
  models: string[];
  probe?: GatewayProviderProbeResult;
  loading: boolean;
  onDetect?: (recheckAll?: boolean) => Promise<unknown>;
  onRemoveModel?: (model: string) => void;
}) {
  const t = useAppText();
  const { added, targets } = providerDetectionTargets(models, probe);
  const incremental = targets.length > 0 && targets.length < models.length;
  const recheck = !incremental && !added.length;
  const action = incremental
    ? (added.length ? "Detect new models" : "Retry unverified models")
    : (recheck ? "Detect again" : "Detect protocols");
  return (
    <div className="space-y-2 rounded-md border bg-muted/10 p-3 sm:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="min-w-40 flex-1 text-[12px] text-muted-foreground">
          {t(incremental ? "Only unverified models will be tested. Detect again retests all selected models. Provider charges may apply."
            : "Detection sends a short inference request per model and protocol. Provider charges may apply.")}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {incremental ? (
            <Button disabled={loading || !onDetect} onClick={() => void onDetect?.(true)} type="button" variant="ghost">
              {t("Detect again")}
            </Button>
          ) : null}
          <Button disabled={loading || !models.length || !onDetect} onClick={() => void onDetect?.(recheck)} type="button" variant="outline">
            {loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {t(loading ? "Detecting protocols" : action)}
          </Button>
        </div>
      </div>
      {probe ? (
        <div className="max-h-64 divide-y overflow-auto">
          {models.map(model => {
            const rows = probe.protocols.filter(row => row.model === model);
            const supported = uniqueProviderProtocols(rows.filter(row => row.supported).map(row => row.protocol));
            return (
              <div className="flex items-start gap-2 py-2 text-[12px]" key={model}>
                <details className="min-w-0 flex-1">
                  <summary className="cursor-pointer break-all">
                    <span className="mr-2 font-mono">{model}</span>
                    {supported.length ? supported.map(protocol => (
                      <Badge className="mr-1" key={protocol} variant="success">{translatedProviderProtocolLabel(protocol, t)}</Badge>
                    )) : <Badge variant="warning">{t(rows.length ? "No verified protocol" : "Pending detection")}</Badge>}
                  </summary>
                  {rows.map((row, index) => (
                    <div className="mt-1 break-words text-muted-foreground" key={index}>
                      {translatedProviderProtocolLabel(row.protocol, t)} · {translateProbeProtocolMessage(row.message, t)}
                    </div>
                  ))}
                </details>
                {onRemoveModel && models.length > 1 ? (
                  <Button
                    aria-label={`${t("Remove")} ${model}`}
                    className="shrink-0"
                    disabled={loading}
                    onClick={() => onRemoveModel(model)}
                    size="iconSm"
                    title={`${t("Remove")} ${model}`}
                    type="button"
                    variant="ghost"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function AddProviderForm({
  activeStep,
  draft,
  error,
  connectivityLoading = false,
  connectivityProbe,
  hideSetupProgress = false,
  importProvider,
  mode,
  onCheck,
  onChange,
  onRefreshModels,
  onIconDetectingChange,
  onSelectStep,
  probe,
  probeLoading,
  providerPlugins = emptyProviderPlugins,
  providers
}: {
  activeStep?: ProviderSetupStepId;
  connectivityLoading?: boolean;
  connectivityProbe?: GatewayProviderProbeResult;
  draft: AddProviderDraft;
  error: string;
  hideSetupProgress?: boolean;
  importProvider?: ProviderDeepLinkPayload;
  mode: "add" | "edit";
  onCheck?: (recheckAll?: boolean) => Promise<unknown>;
  onChange: (patch: Partial<AddProviderDraft>, resetProbe?: boolean) => void;
  onRefreshModels?: () => Promise<unknown>;
  onIconDetectingChange?: (detecting: boolean) => void;
  onSelectStep?: (step: ProviderSetupStepId) => void;
  probe?: GatewayProviderProbeResult;
  probeLoading: boolean;
  providerPlugins?: unknown[];
  providers: GatewayProviderConfig[];
}) {
  const t = useAppText();
  const [advancedOpen, setAdvancedOpen] = useState(() => Boolean(draft.autoFetchModels) || draft.supportsDeferredTools === false);
  const [iconDetecting, setIconDetecting] = useState(false);
  const [autoDetectInfoPosition, setAutoDetectInfoPosition] = useState<{ left: number; top: number }>();
  const [protocolProbeDetails, setProtocolProbeDetails] = useState<ProviderProtocolProbeDetailsState>();
  const iconDetectionRequestRef = useRef(0);
  const onChangeRef = useRef(onChange);
  const selectedPreset = findProviderPreset(draft.presetId);
  const customEndpoint = draft.presetId === customProviderPresetId;
  const importMode = Boolean(importProvider);
  const showBaseUrl = customEndpoint;
  const selectedDisplayProtocols = uniqueProviderProtocols(draft.selectedProtocols);
  const detectedProtocol = selectedDisplayProtocols.length === 1
    ? selectedDisplayProtocols[0]
    : probe?.detectedProtocol ?? draft.protocol;
  const detectedBaseUrl = providerCapabilityBaseUrlForProtocol(draft.baseUrl, detectedProtocol, probe);
  const safetyIssue = providerDraftSafetyIssue(draft, detectedBaseUrl);
  const localAgentImport = draft.providerPlugins.length > 0;
  const localAgentProviderPlugins = useMemo(
    () => [...providerPlugins, ...draft.providerPlugins],
    [draft.providerPlugins, providerPlugins]
  );
  const manualProtocolDetection = draft.protocolDetectionMode === "manual";
  const automatic = usesModelProtocolDetection(draft);
  const providerPresetOptions = [
    { iconUrl: draft.icon, label: t("Other / custom API endpoint"), value: customProviderPresetId },
    ...getProviderPresets().map((preset) => ({ label: t(preset.name), preset, value: preset.id }))
  ];
  const autoFetchDescription = automatic && (mode !== "edit" || (connectivityProbe?.capabilities ?? draft.capabilities).some(item => item.models))
    ? t("Refresh the model list every 10 minutes. Select new models and detect their protocols before use.")
    : t("Poll the provider models endpoint every 10 minutes and add newly discovered models automatically.");
  const configuredModels = useMemo(() => mergeProviderModelLists(draft.selectedModels, splitLines(draft.modelsText)),
    [draft.selectedModels, draft.modelsText]);
  const protocolProbeRows = useMemo(() => {
    const selected = new Set(configuredModels);
    const rows = automatic ? connectivityProbe?.protocols.filter(row => row.model && selected.has(row.model)) : probe?.protocols;
    return uniqueProviderProbeProtocolRows(rows ?? []);
  }, [automatic, configuredModels, connectivityProbe, probe]);
  const catalogModelIds = useMemo(() => new Set(probe?.models ?? []), [probe?.models]);
  const credentialApiKey = providerConnectivityApiKeyFromDraft(draft);
  const credentialPoolReady = providerDraftHasReadyCredentialPool(draft);
  const hasConnectivityCheckInputs = Boolean(
    draft.baseUrl.trim() &&
    credentialApiKey &&
    configuredModels.length > 0
  );
  const providerNameValid = Boolean(draft.name.trim()) && (mode === "edit" || !isProviderNameDuplicate(providers, draft.name));
  const providerIdentityReady = (importMode || Boolean(selectedPreset || draft.baseUrl.trim())) && providerNameValid;
  const credentialReady = localAgentImport || Boolean(
    draft.credentialMode === "pool"
      ? credentialPoolReady
      : draft.apiKey.trim()
  );
  const modelsReady = configuredModels.length > 0;
  const verified = useMemo(() => verifiedProviderModels(connectivityProbe), [connectivityProbe]);
  const connectionVerified = localAgentImport || (configuredModels.length > 0 && configuredModels.every(model => verified.has(model)));
  const showStep = (step: ProviderSetupStepId) => !activeStep || activeStep === step;

  function updateConfiguredModels(models: string[]) {
    onChange({
      modelsText: models.filter((model) => !catalogModelIds.has(model)).join("\n"),
      selectedModels: models.filter((model) => catalogModelIds.has(model))
    });
  }

  function updateAutoProtocolDetection(enabled: boolean) {
    onChange({
      protocolDetectionMode: enabled ? "auto" : "manual",
      selectedProtocols: !enabled && draft.selectedProtocols.length === 0
        ? [draft.protocol]
        : draft.selectedProtocols
    });
    if (!enabled) setAdvancedOpen(true);
  }

  function updateCredentialMode(credentialMode: AddProviderDraft["credentialMode"]) {
    if (credentialMode === draft.credentialMode) {
      return;
    }
    onChange({
      credentialMode,
      ...(credentialMode === "pool" && draft.credentials.length === 0
        ? { credentials: [createProviderCredentialDraft(0)] }
        : {})
    }, true);
  }

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    setProtocolProbeDetails(undefined);
  }, [probe]);

  useEffect(() => {
    if (!autoDetectInfoPosition && !protocolProbeDetails) {
      return;
    }
    const close = () => {
      setAutoDetectInfoPosition(undefined);
      setProtocolProbeDetails(undefined);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [autoDetectInfoPosition, protocolProbeDetails]);

  useEffect(() => {
    onIconDetectingChange?.(iconDetecting);
    return () => {
      if (iconDetecting) {
        onIconDetectingChange?.(false);
      }
    };
  }, [iconDetecting, onIconDetectingChange]);

  useEffect(() => {
    const requestId = iconDetectionRequestRef.current + 1;
    iconDetectionRequestRef.current = requestId;
    setIconDetecting(false);

    const baseUrl = draft.baseUrl.trim();
    const ccr = window.ccr;
    if (!customEndpoint || !baseUrl || draft.icon || !ccr?.detectProviderIcon) {
      return;
    }

    const timer = window.setTimeout(() => {
      setIconDetecting(true);
      void ccr.detectProviderIcon({ baseUrl })
        .then((result) => {
          if (iconDetectionRequestRef.current === requestId && result.icon) {
            onChangeRef.current({ icon: result.icon });
          }
        })
        .catch(() => {
          // Icon detection is optional; provider probing and saving should continue normally.
        })
        .finally(() => {
          if (iconDetectionRequestRef.current === requestId) {
            setIconDetecting(false);
          }
        });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [customEndpoint, draft.baseUrl, draft.icon]);

  function updatePreset(presetId: string) {
    if (!presetId) {
      onChange({
        ...createDefaultProviderAccountDraft(),
        baseUrl: "",
        catalogModelMetadata: undefined,
        icon: "",
        modelDescriptions: undefined,
        modelDisplayNames: undefined,
        modelMetadata: undefined,
        modelSearch: "",
        presetId,
        providerPlugins: [],
        selectedModels: [],
        selectedProtocols: []
      }, true);
      return;
    }

    if (presetId === customProviderPresetId) {
      onChange({
        ...createDefaultProviderAccountDraft(),
        baseUrl: "",
        catalogModelMetadata: undefined,
        icon: "",
        modelDescriptions: undefined,
        modelDisplayNames: undefined,
        modelMetadata: undefined,
        modelSearch: "",
        presetId,
        protocolDetectionMode: "auto",
        providerPlugins: [],
        selectedModels: [],
        selectedProtocols: []
      }, true);
      return;
    }

    const preset = findProviderPreset(presetId);
    const endpoint = preset ? primaryProviderPresetEndpoint(preset) : undefined;
    const previousPreset = findProviderPreset(draft.presetId);
    const generatedName = providerDraftNameShouldFollowPreset(draft.name, previousPreset, t);
    const accountDraft = createProviderAccountDraftFromConfig(defaultProviderAccountConfigForPreset(presetId));
    const presetProtocols = uniqueProviderProtocols(preset?.endpoints.flatMap((item) => item.protocols) ?? endpoint?.protocols ?? []);
    onChange({
      ...accountDraft,
      baseUrl: endpoint?.baseUrl ?? "",
      catalogModelMetadata: undefined,
      icon: "",
      modelDescriptions: undefined,
      modelDisplayNames: preset?.defaultModelDisplayNames,
      modelMetadata: undefined,
      modelSearch: "",
      modelsText: draft.modelsText.trim() || preset?.defaultModels?.join("\n") || "",
      name: mode === "add" && preset && generatedName ? uniqueProviderName(providers, t(preset.name)) : draft.name,
      presetId,
      protocolDetectionMode: preset && presetProtocols.length > 0 ? "manual" : "auto",
      providerPlugins: [],
      protocol: endpoint?.protocols[0] ?? draft.protocol,
      selectedModels: [],
      selectedProtocols: presetProtocols
    }, true);
  }

  function toggleProtocolProbeDetails(
    itemKey: string,
    item: GatewayProviderProbeResult["protocols"][number],
    button: HTMLButtonElement
  ) {
    const rect = button.getBoundingClientRect();
    const position = providerProtocolProbeTooltipPosition(rect);
    setAutoDetectInfoPosition(undefined);
    setProtocolProbeDetails((current) => current?.key === itemKey ? undefined : {
      item,
      key: itemKey,
      ...position
    });
  }

  function toggleAutoDetectInfo(button: HTMLButtonElement) {
    const rect = button.getBoundingClientRect();
    const position = providerProtocolProbeTooltipPosition(rect);
    setProtocolProbeDetails(undefined);
    setAutoDetectInfoPosition((current) =>
      current && current.left === position.left && current.top === position.top ? undefined : position
    );
  }

  return (
    <>
      <div className={cn(activeStep ? "space-y-5" : "grid grid-cols-1 gap-4 sm:grid-cols-2")}>
        {!activeStep && !hideSetupProgress ? (
          <ProviderSetupProgress
            automatic={automatic}
            className="sm:col-span-2"
            credentialReady={credentialReady}
            modelsReady={modelsReady}
            onSelectStep={onSelectStep}
            providerReady={providerIdentityReady}
            verified={connectionVerified}
          />
        ) : null}
        <div
          className={cn(
            "min-w-0",
            activeStep
              ? activeStep === "models"
                ? "mx-auto w-full max-w-[980px] space-y-4 py-1"
                : "mx-auto w-full max-w-[560px] space-y-4 py-1"
              : "grid grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-2"
          )}
        >
        {showStep("provider") ? (
          <>
            <ProviderFormStepHeader
              description={t("Pick a preset provider or use a custom compatible API endpoint.")}
              title={t("Choose provider")}
            />
            {importProvider ? (
              <ProviderImportHeader draft={draft} provider={importProvider} preset={selectedPreset} />
            ) : (
              <>
                <LocalAgentProviderImportPanel
                  mode={mode}
                  onChange={onChange}
                  providerPlugins={localAgentProviderPlugins}
                  providers={providers}
                />
                <div className="block min-w-0 space-y-1 sm:col-span-2">
                  <span className="block truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Select preset provider")}</span>
                  <ProviderPresetCombobox
                    value={draft.presetId}
                    onChange={updatePreset}
                    options={providerPresetOptions}
                  />
                </div>
              </>
            )}
            <Field className="sm:col-span-2" label={t("Name")}>
              <Input value={draft.name} onChange={(event) => onChange({ name: event.target.value })} />
            </Field>
            {showBaseUrl ? (
              <Field className="sm:col-span-2" label={t("API endpoint")}>
                <Input value={draft.baseUrl} onChange={(event) => onChange({ baseUrl: event.target.value, icon: "" }, true)} />
                {customEndpoint ? (
                  <div className="flex min-h-4 items-center gap-1.5 text-[12px] leading-5 text-muted-foreground">
                    {iconDetecting ? <LoaderCircle className="h-3 w-3 shrink-0 animate-spin" /> : null}
                    <span className="min-w-0">
                      {iconDetecting
                        ? t("Detecting icon")
                        : t(automatic ? "Enter the API key to fetch models. Detect protocols after choosing models." : "Enter API endpoint, API key, and at least one model to enable connectivity check.")}
                    </span>
                  </div>
                ) : null}
              </Field>
            ) : null}
          </>
        ) : null}
        {showStep("credentials") ? (
          <>
            <ProviderFormStepHeader
              description={t("Choose how this provider authenticates model requests.")}
              title={t("Add credentials")}
            />
            <div className="sm:col-span-2 space-y-4">
              <ProviderCredentialModeTabs
                value={draft.credentialMode}
                onChange={updateCredentialMode}
              />
              {draft.credentialMode === "apiKey" ? (
                <div className="space-y-3">
                  <Field label={t("API key")}>
                    <ProviderApiKeyInput
                      value={draft.apiKey}
                      onChange={(apiKey, resetProbe) => onChange({ apiKey }, resetProbe)}
                      resetProbe
                    />
                  </Field>
                  {safetyIssue ? (
                    <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] leading-5 text-amber-900 dark:text-amber-100">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{safetyIssue.message}</span>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-3">
                  <ProviderCredentialSettings
                    draft={draft}
                    onChange={onChange}
                  />
                  {safetyIssue ? (
                    <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] leading-5 text-amber-900 dark:text-amber-100">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{safetyIssue.message}</span>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </>
        ) : null}
        {showStep("models") ? (
          <>
            <ProviderFormStepHeader
              description={t("Choose the models that should be available through this provider.")}
              title={t("Pick models")}
            />
            <div className="sm:col-span-2">
              <ProviderModelPicker
                catalogModels={automatic ? probe?.models ?? [] : providerProbeModelsForProtocol(probe, draft.protocol)}
                defaults={draft.catalogModelMetadata}
                displayNames={draft.modelDisplayNames}
                loading={probeLoading}
                metadata={draft.modelMetadata}
                onMetadataChange={(modelMetadata) => onChange({ modelMetadata })}
                onQueryChange={(modelSearch) => onChange({ modelSearch })}
                onRefresh={onRefreshModels}
                onSelectedChange={updateConfiguredModels}
                openRouterDiscountRouting={draft.presetId === "openrouter"}
                openRouterProviderCatalogRequest={draft.presetId === "openrouter"
                  ? {
                    apiKey: providerConnectivityApiKeyFromDraft(draft),
                    baseUrl: draft.baseUrl
                  }
                  : undefined}
                query={draft.modelSearch}
                selected={configuredModels}
              />
            </div>
            {activeStep === "models" && !localAgentImport ? (
              <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-[12px] sm:col-span-2">
                <span>
                  <span className="font-semibold">{t("Auto detect protocols")}</span>
                  {automatic ? <span className="mt-1 block text-muted-foreground">{t("Detection sends a short inference request per model and protocol. Provider charges may apply.")}</span> : null}
                </span>
                <Switch checked={!manualProtocolDetection} onCheckedChange={updateAutoProtocolDetection} />
              </label>
            ) : null}
          </>
        ) : null}
        {showStep("verify") ? (
          <>
            <ProviderFormStepHeader
              description={t(automatic ? "Only verified protocols will be used for each model." : "Run a real model request before relying on this provider.")}
              title={t(automatic ? "Detect protocols" : "Verify connection")}
            />
            {automatic ? (
              <ModelProtocolResults
                loading={connectivityLoading}
                models={configuredModels}
                onDetect={onCheck}
                onRemoveModel={(modelToRemove) => updateConfiguredModels(configuredModels.filter((model) => model !== modelToRemove))}
                probe={connectivityProbe}
              />
            ) : <ProviderConnectionStatusPanel
              className="sm:col-span-2"
              connectivityLoading={connectivityLoading}
              connectivityProbe={connectivityProbe}
              hasConnectivityCheckInputs={hasConnectivityCheckInputs}
              localAgentImport={localAgentImport}
              onCheck={onCheck}
              probeLoading={probeLoading}
            />}

            {activeStep === "verify" && manualProtocolDetection && !localAgentImport ? (
              <Field className="sm:col-span-2" label={t("Manual protocol selection")}>
                <div className="space-y-1.5 rounded-md border border-border bg-background p-2.5">
                  {providerProtocolOptions.map((option) => {
                    const protocol = option.value;
                    const checked = draft.selectedProtocols.includes(protocol);
                    return (
                      <div className="grid grid-cols-[20px_minmax(118px,1fr)_minmax(88px,max-content)] items-center gap-2 text-[11px]" key={protocol}>
                        <Checkbox
                          aria-label={`${t("Add")} ${translatedProviderProtocolLabel(protocol, t)}`}
                          checked={checked}
                          onCheckedChange={() => {
                            onChange({
                              protocolDetectionMode: "manual",
                              selectedProtocols: checked
                                ? draft.selectedProtocols.filter((selected) => selected !== protocol)
                                : uniqueProviderProtocols([...draft.selectedProtocols, protocol])
                            });
                          }}
                        />
                        <span className="truncate font-medium">{translatedProviderProtocolLabel(protocol, t)}</span>
                        <span className={cn("inline-flex min-w-0 items-center justify-end", checked ? "text-foreground" : "text-muted-foreground")}>
                          <span className="truncate">{checked ? t("Selected") : ""}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </Field>
            ) : null}

            <div className="sm:col-span-2">
              <button
                aria-expanded={advancedOpen}
                className="inline-flex min-w-0 items-center gap-2 border-0 bg-transparent p-0 text-[12px] font-semibold text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25"
                onClick={() => setAdvancedOpen((value) => !value)}
                type="button"
              >
                <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", advancedOpen && "rotate-90")} />
                <span>{t("Advanced settings")}</span>
              </button>
            </div>

            <AnimatePresence initial={false}>
              {advancedOpen ? (
                <AnimatedDisclosure className="sm:col-span-2" key="provider-advanced">
                  <div className="grid grid-cols-1 gap-3 rounded-md border border-border bg-muted/20 p-3 sm:grid-cols-2">
                    <div className="sm:col-span-2 flex min-w-0 items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-[12px] font-semibold">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate">{t("Auto fetch latest models")}</span>
                        <Tooltip
                          aria-label={autoFetchDescription}
                          className="h-5 w-5 items-center justify-center rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                          content={autoFetchDescription}
                          contentClassName="w-[260px] max-w-[calc(100vw-64px)] whitespace-normal px-2.5 py-2 text-left font-medium leading-4"
                          side="right"
                          tabIndex={0}
                        >
                          <Info className="h-3.5 w-3.5" aria-hidden="true" />
                        </Tooltip>
                      </span>
                      <Switch
                        aria-label={t("Auto fetch latest models")}
                        checked={draft.autoFetchModels}
                        onCheckedChange={(autoFetchModels) => onChange({ autoFetchModels })}
                      />
                    </div>
                    {activeStep !== "verify" ? (
                    <div className="sm:col-span-2 flex min-w-0 items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-[12px] font-semibold">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate">{t("Auto detect protocols")}</span>
                        <button
                          aria-label={t("Auto detect protocols info")}
                          aria-pressed={Boolean(autoDetectInfoPosition)}
                          className={cn(
                            "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30",
                            autoDetectInfoPosition && "bg-muted text-foreground"
                          )}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleAutoDetectInfo(event.currentTarget);
                          }}
                          onMouseDown={(event) => event.stopPropagation()}
                          title={t("Auto detect protocols info")}
                          type="button"
                        >
                          <Info className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </span>
                      <Switch
                        aria-label={t("Auto detect protocols")}
                        checked={!manualProtocolDetection}
                        onCheckedChange={updateAutoProtocolDetection}
                      />
                    </div>
                    ) : null}
                    <div className="flex items-center justify-between gap-3 sm:col-span-2">
                      <div>
                        <div className="text-[13px] font-medium">{t("Deferred tool loading")}</div>
                        <div className="text-[12px] text-muted-foreground">{t("When disabled, tool definitions are sent without defer_loading.")}</div>
                      </div>
                      <Switch aria-label={t("Deferred tool loading")} checked={draft.supportsDeferredTools}
                        onCheckedChange={(supportsDeferredTools) => onChange({ supportsDeferredTools })} />
                    </div>
                    <ProviderUsageSettings
                      customEndpoint={customEndpoint}
                      draft={draft}
                      onChange={onChange}
                      probe={probe}
                    />
                    <Field className="sm:col-span-2" label={t("Extra request body")} requirement="optional" requirementLabel={t("Optional")}>
                      <Textarea
                        className="min-h-[92px] font-mono text-[11px]"
                        onChange={(event) => onChange({ extraBodyText: event.target.value })}
                        placeholder={`{\n  "default": { "reasoning_effort": "high" }\n}`}
                        value={draft.extraBodyText}
                      />
                      <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                        {t("Merged into every upstream request for this provider. Use \"default\" for all models, or a model name as the key to target one.")}
                      </div>
                    </Field>
                    <Field className="sm:col-span-2" label={t("Extra request headers")} requirement="optional" requirementLabel={t("Optional")}>
                      <Textarea
                        className="min-h-[68px] font-mono text-[11px]"
                        onChange={(event) => onChange({ extraHeadersText: event.target.value })}
                        placeholder={`{\n  "x-tenant": "acme"\n}`}
                        value={draft.extraHeadersText}
                      />
                      <div className="mt-1 text-[12px] leading-5 text-muted-foreground">
                        {t("Sent with every upstream request for this provider, alongside the API key header.")}
                      </div>
                    </Field>
                    <Field className="sm:col-span-2" label={t("Protocol details")}>
                      <div className="max-h-[128px] overflow-auto rounded-md border border-border bg-background p-2">
                        {manualProtocolDetection ? (
                          <div className="space-y-1.5">
                            {providerProtocolOptions.map((option) => {
                              const protocol = option.value;
                              const checked = draft.selectedProtocols.includes(protocol);
                              return (
                                <div className="grid grid-cols-[20px_minmax(118px,1fr)_minmax(88px,max-content)] items-center gap-2 text-[11px]" key={protocol}>
                                  <Checkbox
                                    aria-label={`${t("Add")} ${translatedProviderProtocolLabel(protocol, t)}`}
                                    checked={checked}
                                    onCheckedChange={() => {
                                      onChange({
                                        protocolDetectionMode: "manual",
                                        selectedProtocols: checked
                                          ? draft.selectedProtocols.filter((selected) => selected !== protocol)
                                          : uniqueProviderProtocols([...draft.selectedProtocols, protocol])
                                      });
                                    }}
                                  />
                                  <span className="truncate font-medium">{translatedProviderProtocolLabel(protocol, t)}</span>
                                  <span className={cn("inline-flex min-w-0 items-center justify-end", checked ? "text-foreground" : "text-muted-foreground")}>
                                    <span className="truncate">{checked ? t("Selected") : ""}</span>
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : protocolProbeRows.length ? (
                          <div className="space-y-1.5">
                            {protocolProbeRows.map((item) => {
                              const available = item.supported;
                              const itemKey = JSON.stringify([item.model, item.protocol, item.endpoint]);
                              return (
                                <div className="grid grid-cols-[minmax(118px,1fr)_minmax(88px,max-content)] items-center gap-2 text-[11px]" key={itemKey}>
                                  <span className="truncate font-medium">{item.model ? item.model + " · " : ""}{translatedProviderProtocolLabel(item.protocol, t)}</span>
                                  <span className={cn("inline-flex min-w-0 items-center justify-end gap-1.5", available ? "text-emerald-600 dark:text-emerald-300" : "text-muted-foreground")}>
                                    <span className="truncate">{available ? t("Available") : t("Unavailable")}</span>
                                    <button
                                      aria-label={t("Protocol detection details")}
                                      aria-pressed={protocolProbeDetails?.key === itemKey}
                                      className={cn(
                                        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30",
                                        protocolProbeDetails?.key === itemKey && "bg-muted text-foreground"
                                      )}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        toggleProtocolProbeDetails(itemKey, item, event.currentTarget);
                                      }}
                                      onMouseDown={(event) => event.stopPropagation()}
                                      title={t("Protocol detection details")}
                                      type="button"
                                    >
                                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-[11px] text-muted-foreground">
                            <span>{t("No protocol detection yet")}</span>
                          </div>
                        )}
                      </div>
                    </Field>
                  </div>
                </AnimatedDisclosure>
              ) : null}
            </AnimatePresence>
            {protocolProbeDetails ? (
              <ProtocolProbeDetailsTooltip
                item={protocolProbeDetails.item}
                left={protocolProbeDetails.left}
                top={protocolProbeDetails.top}
                t={t}
              />
            ) : null}
            {autoDetectInfoPosition ? (
              <AutoDetectProtocolsTooltip
                left={autoDetectInfoPosition.left}
                t={t}
                top={autoDetectInfoPosition.top}
              />
            ) : null}
          </>
        ) : null}
        </div>
      </div>

      {error ? <div className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive" role="alert"><CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{error}</span></div> : null}
    </>
  );
}

function AutoDetectProtocolsTooltip({
  left,
  t,
  top
}: {
  left: number;
  t: (value: string) => string;
  top: number;
}) {
  return (
    <TooltipPortal
      className="w-[260px] p-2.5 text-left font-normal leading-4"
      onMouseDown={(event) => event.stopPropagation()}
      style={{ left, top }}
    >
      <div className="mb-1.5 font-semibold">{t("Auto detect protocols")}</div>
      <div className="text-muted-foreground">{t("Auto detect protocols description")}</div>
    </TooltipPortal>
  );
}

type ProviderProtocolProbeDetailsState = {
  item: GatewayProviderProbeResult["protocols"][number];
  key: string;
  left: number;
  top: number;
};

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

function providerProtocolProbeTooltipPosition(rect: DOMRect): { left: number; top: number } {
  const margin = 12;
  const tooltipWidth = 260;
  const tooltipHeight = 160;
  const left = Math.min(
    Math.max(margin, rect.right - tooltipWidth),
    window.innerWidth - tooltipWidth - margin
  );
  const below = rect.bottom + 8;
  const above = rect.top - tooltipHeight - 8;
  const top = below + tooltipHeight > window.innerHeight && above > margin
    ? above
    : Math.min(below, window.innerHeight - tooltipHeight - margin);
  return {
    left,
    top: Math.max(margin, top)
  };
}

function ProtocolProbeDetailsTooltip({
  item,
  left,
  t,
  top
}: {
  item: GatewayProviderProbeResult["protocols"][number];
  left: number;
  t: (value: string) => string;
  top: number;
}) {
  const status = item.status === undefined ? "-" : `HTTP ${item.status}`;
  const message = translateProbeProtocolMessage(item.message, t) || "-";

  return (
    <TooltipPortal
      className="w-[260px] p-2.5 text-left font-normal leading-4"
      onMouseDown={(event) => event.stopPropagation()}
      style={{ left, top }}
    >
      <div className="mb-1.5 font-semibold">{t("Protocol detection details")}</div>
      <div className="grid grid-cols-[76px_minmax(0,1fr)] gap-x-2 gap-y-1">
        <span className="text-muted-foreground">{t("HTTP status")}</span>
        <span className="min-w-0 truncate font-mono">{status}</span>
        <span className="text-muted-foreground">{t("Error message")}</span>
        <span className="min-w-0 break-words">{message}</span>
      </div>
    </TooltipPortal>
  );
}

function ProviderCredentialSettings({
  draft,
  onChange
}: {
  draft: AddProviderDraft;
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
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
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
      </div>

      {draft.credentials.length === 0 ? (
        <div className="rounded-md border border-dashed border-border bg-muted/30 px-3 py-4 text-center text-[12px] text-muted-foreground">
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
    <div className="rounded-md border border-border bg-muted/20 p-3">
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
        <Field label={t("API key")}>
          <ProviderApiKeyInput
            value={credential.apiKey}
            onChange={(apiKey) => onChange({ apiKey })}
          />
        </Field>
        <div className="flex items-end justify-end">
          <Button aria-label={`${t("Remove")} ${label}`} onClick={onRemove} size="iconSm" title={t("Remove")} type="button" variant="ghost">
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <Button
        aria-expanded={advancedOpen}
        className="mt-3 flex h-8 w-full items-center justify-between gap-3 rounded-md border border-border bg-background px-3 text-left text-[12px] font-medium transition-colors hover:bg-muted/40"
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

function ProviderUsageSettings({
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
    if (!chromeImportJob || chromeImportJob.status !== "pending" || !window.ccr?.getChromeLoginImport) {
      return;
    }
    const interval = window.setInterval(() => {
      void window.ccr?.getChromeLoginImport?.(chromeImportJob.id).then((job) => {
        if (job) {
          setChromeImportJob(job);
        }
      });
    }, 2000);
    return () => window.clearInterval(interval);
  }, [chromeImportJob]);

  async function testUsageRequest() {
    if (!window.ccr?.testProviderAccountConnector) {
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
      const result = await window.ccr.testProviderAccountConnector({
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
    if (!window.ccr?.openBuiltInBrowser) {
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
      await window.ccr.openBuiltInBrowser(targetUrl);
    } catch (error) {
      setTestError(formatError(error));
    }
  }

  async function startChromeImportFromBrowserConfig() {
    if (!window.ccr?.startChromeLoginImport) {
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
      const job = await window.ccr.startChromeLoginImport({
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
    <div className="sm:col-span-2 space-y-3 rounded-md border border-border bg-background/60 p-3">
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
            <div className="sm:col-span-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-[12px] leading-5 text-muted-foreground">
              {t("Standard usage endpoint will try provider-hosted CCR account endpoints.")}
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
                  <div className="sm:col-span-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-[12px] leading-5 text-muted-foreground">
                    {t("Browser request uses CCR Desktop's built-in browser login state. Sign in in the in-app browser before testing.")}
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
                      <Button disabled={chromeImportLoading} size="sm" type="button" variant="outline" onClick={() => void startChromeImportFromBrowserConfig()}>
                        {chromeImportLoading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                        {t("Import from Chrome")}
                      </Button>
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
                    <div className="sm:col-span-2 rounded-md border border-border bg-muted/20 px-3 py-2">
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
                  <button
                    className="shrink-0 text-primary hover:underline"
                    type="button"
                    onClick={() => onChange({ accountConnectorsText: providerAccountConnectorExample() })}
                  >
                    {t("Insert example")}
                  </button>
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
    <div className="sm:col-span-2 rounded-md border border-border bg-muted/20">
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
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
    <div className="grid min-w-0 grid-cols-[minmax(180px,1fr)_minmax(120px,0.6fr)_auto] items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-[11px]">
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

export function AddProviderDialog({
  canSubmit,
  connectivityLoading = false,
  connectivityProbe,
  draft,
  error,
  importProvider,
  mode,
  onCheck,
  onChange,
  onClose,
  onRefreshModels,
  onSubmit,
  probe,
  probeLoading,
  providerPlugins = emptyProviderPlugins,
  providers,
  submitLabel,
  title
}: {
  canSubmit: boolean;
  connectivityLoading?: boolean;
  connectivityProbe?: GatewayProviderProbeResult;
  draft: AddProviderDraft;
  error: string;
  importProvider?: ProviderDeepLinkPayload;
  mode: "add" | "edit";
  onCheck?: (models: string[], recheckAll?: boolean) => Promise<ProviderConnectivityCheckReport>;
  onChange: (patch: Partial<AddProviderDraft>, resetProbe?: boolean) => void;
  onClose: () => void;
  onRefreshModels?: () => Promise<unknown>;
  onSubmit: () => Promise<boolean>;
  probe?: GatewayProviderProbeResult;
  probeLoading: boolean;
  providerPlugins?: unknown[];
  providers: GatewayProviderConfig[];
  submitLabel?: string;
  title?: string;
}) {
  const t = useAppText();
  const { close, confirmation } = useDraftClose(draft, onClose);
  const [checkConfirmOpen, setCheckConfirmOpen] = useState(false);
  const [iconDetecting, setIconDetecting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activeStep, setActiveStep] = useState<ProviderSetupStepId>("provider");
  const checkModels = mergeProviderModelLists(draft.selectedModels, splitLines(draft.modelsText));
  const submitLoading = probeLoading || connectivityLoading || iconDetecting || submitting;
  const submitDisabled = !canSubmit || submitLoading;
  const wizardMode = mode === "add";
  const automatic = usesModelProtocolDetection(draft);
  const detectNext = automatic && activeStep === "models" &&
    providerDetectionTargets(checkModels, connectivityProbe).added.length > 0;
  const verified = verifiedProviderModels(connectivityProbe);
  const selectedPreset = findProviderPreset(draft.presetId);
  const localAgentImport = draft.providerPlugins.length > 0;
  const providerNameDuplicate = mode === "add" && isProviderNameDuplicate(providers, draft.name);
  const providerNameValid = Boolean(draft.name.trim()) && !providerNameDuplicate;
  const providerIdentityReady = (Boolean(importProvider) || Boolean(selectedPreset || draft.baseUrl.trim())) && providerNameValid;
  const unverifiedModels = automatic && !localAgentImport ? checkModels.filter((model) => !verified.has(model)) : [];
  const verifiedModels = automatic && !localAgentImport ? checkModels.filter((model) => verified.has(model)) : [];
  const credentialPoolReady = providerDraftHasReadyCredentialPool(draft);
  const credentialReady = localAgentImport || Boolean(
    draft.credentialMode === "pool"
      ? credentialPoolReady
      : draft.apiKey.trim()
  );
  const modelsReady = checkModels.length > 0;
  const activeStepIndex = Math.max(0, providerSetupStepIds.indexOf(activeStep));
  const previousStep = wizardMode ? providerSetupStepIds[activeStepIndex - 1] : undefined;
  const nextStep = wizardMode ? providerSetupStepIds[activeStepIndex + 1] : undefined;
  const nextDisabled = submitting || !providerDialogStepReady(activeStep) || (detectNext && (probeLoading || connectivityLoading));
  const finalWizardSubmit = wizardMode && !nextStep && mode === "add";

  useEffect(() => {
    if (!wizardMode || providerDialogStepUnlocked(activeStep)) {
      return;
    }
    const latestUnlockedStep = [...providerSetupStepIds].reverse().find(providerDialogStepUnlocked) ?? "provider";
    setActiveStep(latestUnlockedStep);
  }, [activeStep, credentialReady, modelsReady, providerIdentityReady, wizardMode]);

  function providerDialogStepReady(step: ProviderSetupStepId): boolean {
    switch (step) {
      case "provider":
        return providerIdentityReady;
      case "credentials":
        return credentialReady;
      case "models":
        return modelsReady;
      case "verify":
        return true;
    }
  }

  function providerDialogStepUnlocked(step: ProviderSetupStepId): boolean {
    switch (step) {
      case "provider":
        return true;
      case "credentials":
        return providerIdentityReady;
      case "models":
        return providerIdentityReady && credentialReady;
      case "verify":
        return providerIdentityReady && credentialReady && modelsReady;
    }
  }

  function selectSetupStep(step: ProviderSetupStepId) {
    if (providerDialogStepUnlocked(step)) {
      setActiveStep(step);
    }
  }

  function goToNextStep() {
    if (!nextStep || nextDisabled) {
      return;
    }
    setActiveStep(nextStep);
    if (detectNext) void onCheck?.(checkModels);
  }

  async function submit() {
    if (submitDisabled) {
      return;
    }
    setSubmitting(true);
    try {
      const saved = await onSubmit();
      if (!saved) {
        setSubmitting(false);
      }
    } catch (error) {
      setSubmitting(false);
      throw error;
    }
  }

  return (
    <>
      <Dialog onOpenChange={(open) => !open && !submitting && close()}>
        <DialogContent
          className={cn(
            "origin-center",
            wizardMode
              ? "h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-h-none max-w-none sm:h-[min(760px,calc(100dvh-3rem))] sm:w-[min(1040px,calc(100vw-3rem))]"
              : "h-[calc(100dvh-1.5rem-clamp(8px,2dvh,20px))] max-w-[820px] sm:h-[min(860px,calc(100dvh-3rem-clamp(8px,3dvh,28px)))]"
          )}
        >
          <DialogHeader divider={!wizardMode}>
            <DialogTitle>{title ?? (mode === "edit" ? t("Edit Provider") : t("Add Provider"))}</DialogTitle>
            <Button aria-label={t("Close dialog")} disabled={submitting} onClick={close} size="iconSm" title={t("Close")} type="button" variant="ghost">
              <X className="h-4 w-4" />
            </Button>
          </DialogHeader>
          {wizardMode ? (
            <ProviderSetupProgress
              activeStep={activeStep}
              automatic={automatic}
              className="w-full"
              credentialReady={credentialReady}
              modelsReady={modelsReady}
              providerReady={providerIdentityReady}
              variant="divider"
              verified={localAgentImport || (modelsReady && checkModels.every(model => verified.has(model)))}
            />
          ) : null}

          <DialogBody className="px-5 py-4">
            <AddProviderForm
              activeStep={wizardMode ? activeStep : undefined}
              connectivityLoading={connectivityLoading}
              connectivityProbe={connectivityProbe}
              draft={draft}
              error={error}
              hideSetupProgress={!wizardMode}
              importProvider={importProvider}
              mode={mode}
              onCheck={onCheck ? async recheckAll => automatic ? onCheck(checkModels, recheckAll) : setCheckConfirmOpen(true) : undefined}
              onChange={onChange}
              onIconDetectingChange={setIconDetecting}
              onRefreshModels={onRefreshModels}
              onSelectStep={wizardMode ? selectSetupStep : undefined}
              probe={probe}
              probeLoading={probeLoading}
              providerPlugins={providerPlugins}
              providers={providers}
            />
          </DialogBody>

          {(!wizardMode || !nextStep) && !canSubmit && !submitLoading && unverifiedModels.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/30 bg-amber-500/10 px-5 py-2 text-[12px] text-amber-900 dark:text-amber-100">
              <span>
                {unverifiedModels.length} {t("unverified model(s) blocking save. Detect protocols, remove them, or switch to manual protocol.")}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {verifiedModels.length > 0 ? (
                  <Button
                    onClick={() => {
                      const verifiedSet = new Set(verifiedModels);
                      onChange({
                        modelsText: splitLines(draft.modelsText).filter((model) => verifiedSet.has(model)).join("\n"),
                        selectedModels: draft.selectedModels.filter((model) => verifiedSet.has(model))
                      });
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t("Remove unverified")}
                  </Button>
                ) : null}
                <Button
                  onClick={() => onChange({
                    protocolDetectionMode: "manual",
                    selectedProtocols: draft.selectedProtocols.length > 0 ? draft.selectedProtocols : [draft.protocol]
                  })}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t("Use manual protocol")}
                </Button>
              </div>
            </div>
          ) : null}
          {wizardMode && activeStep === "provider" && (providerNameDuplicate || (!draft.name.trim() && (Boolean(selectedPreset) || Boolean(draft.baseUrl.trim())))) ? (
            <div className="border-t border-destructive/30 bg-destructive/5 px-5 py-2 text-[12px] text-destructive">
              {providerNameDuplicate ? t("Provider name already exists.") : t("Provider name is required.")}
            </div>
          ) : null}

          <DialogFooter className={cn(wizardMode && previousStep && "justify-between")} divider>
            {wizardMode && previousStep ? (
              <Button disabled={submitting} onClick={() => setActiveStep(previousStep)} type="button" variant="outline">
                <ChevronLeft className="h-4 w-4" />
                {t("Previous")}
              </Button>
            ) : null}
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              {wizardMode && nextStep ? (
                activeStep === "models" && !automatic && canSubmit ? (
                  <>
                    <Button disabled={nextDisabled} onClick={goToNextStep} type="button" variant="outline">
                      {t("Verify connection")}
                    </Button>
                    <Button disabled={submitDisabled} onClick={() => void submit()} type="button">
                      <AnimatedIconSwap iconKey={submitLoading ? "loading" : "done"}>
                        {submitLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      </AnimatedIconSwap>
                      {submitLoading ? t("Loading") : submitLabel ?? t("Done")}
                    </Button>
                  </>
                ) : (
                  <Button disabled={nextDisabled} onClick={goToNextStep} type="button">
                    {t(detectNext ? "Detect protocols" : "Next")}
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                )
              ) : (
                <Button disabled={submitDisabled} onClick={() => void submit()} type="button">
                  <AnimatedIconSwap iconKey={submitLoading ? "loading" : finalWizardSubmit ? "done" : mode}>
                    {submitLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : mode === "edit" || finalWizardSubmit ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  </AnimatedIconSwap>
                  {submitLoading ? t("Loading") : submitLabel ?? (finalWizardSubmit ? t("Done") : mode === "edit" ? t("Save") : t("Add"))}
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {checkConfirmOpen && onCheck ? (
        <ProviderConnectivityCheckDialog
          connectivityLoading={connectivityLoading}
          models={checkModels}
          onCheck={onCheck}
          onClose={() => setCheckConfirmOpen(false)}
        />
      ) : null}
      {confirmation}
    </>
  );
}

/**
 * Manual connectivity checks let users choose a subset of models. Automatic
 * detection discloses the cost on the preceding model selection step.
 */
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
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5">
              <div className="flex items-start gap-2 text-[12px] font-medium text-amber-900 dark:text-amber-100">
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{t("This check sends real model requests with your provider API key and may consume account balance.")}</span>
              </div>
              <div className="mt-2 text-[12px] leading-5 text-muted-foreground">
                {t("Generated output is limited to 1 token for connectivity checks.")}
              </div>
            </div>

            <div className="rounded-md border border-border bg-background p-2">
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
                          "flex min-h-8 min-w-0 cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-muted",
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
    <div className="rounded-md border border-border bg-muted/20">
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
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
        <div className="rounded-md border border-dashed border-border bg-background/70 px-2 py-2 text-center text-[11px] text-muted-foreground">{emptyLabel}</div>
      ) : (
        <div className="space-y-1.5">
          {items.map((item) => {
            const supportedProtocols = item.protocols.filter((protocol) => protocol.supported);
            return (
              <div className="min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-[11px]" key={item.model}>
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

const providerReasoningLevelOptions = [
  { description: "Low", effort: "low", label: "Low" },
  { description: "Medium", effort: "medium", label: "Medium" },
  { description: "High", effort: "high", label: "High" },
  { description: "Extra high", effort: "xhigh", label: "Extra high" },
  { description: "Max", effort: "max", label: "Max" },
  { description: "Ultra", effort: "ultra", label: "Ultra" }
] as const;

function ProviderModelPicker({
  catalogModels,
  defaults,
  displayNames,
  loading = false,
  metadata,
  onMetadataChange,
  onQueryChange,
  onRefresh,
  onSelectedChange,
  openRouterDiscountRouting = false,
  openRouterProviderCatalogRequest,
  query,
  selected
}: {
  catalogModels: string[];
  defaults?: NonNullable<AddProviderDraft["catalogModelMetadata"]>;
  displayNames?: Record<string, string>;
  loading?: boolean;
  metadata?: NonNullable<AddProviderDraft["modelMetadata"]>;
  onMetadataChange: (value: AddProviderDraft["modelMetadata"]) => void;
  onQueryChange: (value: string) => void;
  onRefresh?: () => void | Promise<unknown>;
  onSelectedChange: (value: string[]) => void;
  openRouterDiscountRouting?: boolean;
  openRouterProviderCatalogRequest?: OpenRouterProviderCatalogRequest;
  query: string;
  selected: string[];
}) {
  const t = useAppText();
  const [addedQuery, setAddedQuery] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [customModelEditing, setCustomModelEditing] = useState(false);
  const [customModelReturning, setCustomModelReturning] = useState(false);
  const [addedControlsWidth, setAddedControlsWidth] = useState(136);
  const addedControlsRef = useRef<HTMLDivElement>(null);
  const customModelInputRef = useRef<HTMLInputElement>(null);
  const catalog = mergeProviderModelLists(catalogModels);
  const selectedModels = mergeProviderModelLists(selected);
  const selectedModelSet = new Set(selectedModels);
  const sourceQuery = query.trim().toLowerCase();
  const targetQuery = addedQuery.trim().toLowerCase();
  const visibleCatalogModels = sourceQuery
    ? catalog.filter((model) => providerModelMatchesSearch(model, sourceQuery, displayNames))
    : catalog;
  const visibleAddedModels = targetQuery
    ? selectedModels.filter((model) => providerModelMatchesSearch(model, targetQuery, displayNames))
    : selectedModels;
  const trimmedCustomModel = customModel.trim();
  const customModelExists = selectedModels.some((model) => model.toLowerCase() === trimmedCustomModel.toLowerCase());
  const canAddCustomModel = Boolean(trimmedCustomModel && !customModelExists);
  const customModelButtonWidth = 136;
  const customModelControlGap = 8;
  const customModelEditorWidth = Math.max(customModelButtonWidth, addedControlsWidth);
  const returningSearchWidth = Math.max(0, customModelEditorWidth - customModelButtonWidth - customModelControlGap);
  const refreshLabel = loading ? t("Refreshing provider models") : t("Refresh provider models");

  function addCatalogModel(model: string) {
    if (selectedModelSet.has(model)) {
      return;
    }
    onSelectedChange(mergeProviderModelLists(selectedModels, [model]));
  }

  function addCustomModel() {
    if (!canAddCustomModel) {
      return;
    }
    onSelectedChange(mergeProviderModelLists(selectedModels, [trimmedCustomModel]));
    setCustomModel("");
    closeCustomModelEditor();
  }

  function cancelCustomModel() {
    setCustomModel("");
    closeCustomModelEditor();
  }

  function closeCustomModelEditor() {
    setCustomModelReturning(true);
    setCustomModelEditing(false);
  }

  function removeModel(model: string) {
    onSelectedChange(selectedModels.filter((item) => item !== model));
    if (!metadata?.[model]) {
      return;
    }
    const nextMetadata = { ...metadata };
    delete nextMetadata[model];
    onMetadataChange(Object.keys(nextMetadata).length > 0 ? nextMetadata : undefined);
  }

  useClientLayoutEffect(() => {
    const node = addedControlsRef.current;
    if (!node) {
      return;
    }
    const updateWidth = () => {
      setAddedControlsWidth(Math.max(136, Math.round(node.getBoundingClientRect().width)));
    };
    updateWidth();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(updateWidth);
    observer?.observe(node);
    window.addEventListener("resize", updateWidth);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateWidth);
    };
  }, []);

  useEffect(() => {
    if (!customModelEditing) {
      return;
    }
    const focusTimer = window.setTimeout(() => customModelInputRef.current?.focus(), 140);
    return () => window.clearTimeout(focusTimer);
  }, [customModelEditing]);

  return (
    <div className="grid grid-cols-1 gap-3 lg:h-[min(500px,calc(100dvh-300px))] lg:min-h-[360px] lg:grid-cols-[minmax(0,1fr)_34px_minmax(0,1fr)]">
      <section className="flex h-[360px] min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card lg:h-full lg:min-h-0">
        <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border px-3 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-semibold">{t("Provider models")}</div>
            <div className="truncate text-[11px] text-muted-foreground">{t("Models detected from this provider")}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onRefresh ? (
              <Button
                aria-label={refreshLabel}
                className="h-6 w-6"
                disabled={loading}
                onClick={() => void onRefresh()}
                size="iconSm"
                title={refreshLabel}
                type="button"
                variant="ghost"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              </Button>
            ) : null}
            <Badge variant="outline">{loading ? <LoaderCircle className="h-3 w-3 animate-spin" /> : catalog.length}</Badge>
          </div>
        </div>
        <div className="border-b border-border p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={t("Search provider models")}
              className="pl-8"
              disabled={loading}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder={t("Search provider models")}
              value={query}
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {loading ? (
            <ProviderModelListSkeleton />
          ) : visibleCatalogModels.length === 0 ? (
            <div className="rounded-md border border-dashed border-border bg-muted/20 px-3 py-8 text-center text-[12px] text-muted-foreground">
              <div>{catalog.length === 0 ? t("No provider models") : t("No matching models")}</div>
              {catalog.length === 0 ? (
                <div className="mt-1 text-[11px] leading-4">{t("This provider did not return a model list. Add model IDs with Custom model.")}</div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-1.5">
              {visibleCatalogModels.map((model) => {
                const label = displayNames?.[model]?.trim() || model;
                const added = selectedModelSet.has(model);
                return (
                  <button
                    className={cn(
                      "flex min-h-10 w-full min-w-0 items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/25",
                      added ? "text-muted-foreground" : "hover:bg-muted/50 hover:text-foreground"
                    )}
                    disabled={added}
                    key={model}
                    onClick={() => addCatalogModel(model)}
                    title={model}
                    type="button"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium text-foreground">{label}</span>
                      {label !== model ? <span className="block truncate font-mono text-[10px] text-muted-foreground">{model}</span> : null}
                    </span>
                    {added ? (
                      <Badge variant="secondary">
                        <Check className="h-3 w-3" />
                        {t("Added")}
                      </Badge>
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <div className="hidden min-h-0 items-center justify-center lg:flex" aria-hidden="true">
        <div className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-muted/30 text-muted-foreground shadow-sm">
          <ChevronRight className="h-4 w-4" />
        </div>
      </div>

      <section className="flex h-[360px] min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card lg:h-full lg:min-h-0">
        <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border px-3 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-semibold">{t("Added models")}</div>
            <div className="truncate text-[11px] text-muted-foreground">{t("Click a model to edit settings")}</div>
          </div>
          <Badge variant={selectedModels.length > 0 ? "secondary" : "outline"}>{selectedModels.length}</Badge>
        </div>
        <div className="border-b border-border p-2">
          <div className="relative h-9 min-w-0" ref={addedControlsRef}>
            <AnimatePresence initial={false} mode="wait">
                {customModelEditing ? (
                <motion.div
                  animate={{ opacity: 1, width: customModelEditorWidth }}
                  className="absolute inset-y-0 right-0 flex items-center gap-1 overflow-hidden rounded-md border border-input bg-background px-1 shadow-sm"
                  exit={{ opacity: 0, width: customModelEditorWidth }}
                  initial={{ opacity: 0.92, width: customModelButtonWidth }}
                  key="custom-model-input"
                  transition={{
                    opacity: { duration: 0.12 },
                    width: { duration: 0.34, ease: [0.22, 1, 0.36, 1] }
                  }}
                >
                  <Input
                    aria-label={t("Custom model")}
                    aria-invalid={customModelExists && trimmedCustomModel ? true : undefined}
                    className="h-7 min-w-0 flex-1 border-0 bg-transparent px-2 font-mono text-[12px] shadow-none focus-visible:ring-0"
                    onChange={(event) => setCustomModel(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && canAddCustomModel) {
                        event.preventDefault();
                        addCustomModel();
                      }
                      if (event.key === "Escape") {
                        event.preventDefault();
                        cancelCustomModel();
                      }
                    }}
                    placeholder={customModelExists && trimmedCustomModel ? t("Model already added") : t("Custom model")}
                    ref={customModelInputRef}
                    title={customModelExists && trimmedCustomModel ? t("Model already added") : undefined}
                    value={customModel}
                  />
                  <Button
                    aria-label={t("Cancel custom model")}
                    className="h-7 w-7 shrink-0"
                    onClick={cancelCustomModel}
                    size="iconSm"
                    title={t("Cancel custom model")}
                    type="button"
                    variant="ghost"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    aria-label={t("Add custom model")}
                    className="h-7 w-7 shrink-0"
                    disabled={!canAddCustomModel}
                    onClick={addCustomModel}
                    size="iconSm"
                    title={t("Add custom model")}
                    type="button"
                    variant="ghost"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </Button>
                </motion.div>
                ) : customModelReturning ? (
                <motion.div
                  animate={{ opacity: 1 }}
                  className="absolute inset-y-0 left-0 flex items-center gap-2"
                  exit={{ opacity: 0 }}
                  initial={{ opacity: 1 }}
                  key="search-returning"
                  transition={{ duration: 0.12 }}
                >
                  <motion.div
                    animate={{ width: returningSearchWidth }}
                    className="relative min-w-0 shrink-0 overflow-hidden"
                    initial={{ width: 0 }}
                    onAnimationComplete={() => setCustomModelReturning(false)}
                    transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      aria-label={t("Search added models")}
                      className="pl-8"
                      onChange={(event) => setAddedQuery(event.target.value)}
                      placeholder={t("Search added models")}
                      value={addedQuery}
                    />
                  </motion.div>
                  <button
                    className="inline-flex h-9 w-[136px] shrink-0 items-center justify-center gap-2 rounded-md border border-input bg-background px-3 text-[12px] font-medium text-foreground outline-none transition-colors hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring/25"
                    onClick={() => {
                      setCustomModelReturning(false);
                      setCustomModelEditing(true);
                    }}
                    title={t("Custom model")}
                    type="button"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span className="truncate">{t("Custom model")}</span>
                  </button>
                </motion.div>
                ) : (
                <motion.div
                  animate={{ opacity: 1 }}
                  className="absolute inset-0 flex min-w-0 items-center gap-2"
                  exit={{ opacity: 0 }}
                  initial={{ opacity: 0 }}
                  key="search-and-custom-button"
                  transition={{ duration: 0.12 }}
                >
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      aria-label={t("Search added models")}
                      className="pl-8"
                      onChange={(event) => setAddedQuery(event.target.value)}
                      placeholder={t("Search added models")}
                      value={addedQuery}
                    />
                  </div>
                  <button
                    className="inline-flex h-9 w-[136px] shrink-0 items-center justify-center gap-2 rounded-md border border-input bg-background px-3 text-[12px] font-medium text-foreground outline-none transition-colors hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring/25"
                    onClick={() => {
                      setCustomModelReturning(false);
                      setCustomModelEditing(true);
                    }}
                    title={t("Custom model")}
                    type="button"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span className="truncate">{t("Custom model")}</span>
                  </button>
                </motion.div>
                )}
            </AnimatePresence>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <ModelMetadataEditor
            defaults={defaults}
            displayNames={displayNames}
            emptyLabel={selectedModels.length === 0 ? t("No models added") : t("No matching models")}
            header={false}
            metadata={metadata}
            models={visibleAddedModels}
            onChange={onMetadataChange}
            onRemoveModel={removeModel}
            openRouterDiscountRouting={openRouterDiscountRouting}
            openRouterProviderCatalogRequest={openRouterProviderCatalogRequest}
            sourceModels={catalog}
          />
        </div>
      </section>
    </div>
  );
}

function OpenRouterProviderBlacklistSelect({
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
    if (!window.ccr?.getOpenRouterProviderCatalog) {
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
      const result = await window.ccr.getOpenRouterProviderCatalog(request);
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
        <button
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
        </button>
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
                <div className="mb-1 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1.5 text-[11px] leading-4 text-amber-700 dark:text-amber-300">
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
                      <button
                        aria-selected={checked}
                        className={cn(
                          "flex min-h-9 w-full min-w-0 items-center gap-2 rounded-[5px] px-2 py-1.5 text-left text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/25",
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
                      </button>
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

function ProviderModelListSkeleton() {
  const t = useAppText();

  return (
    <div aria-busy="true" aria-label={t("Loading provider models")} className="space-y-1.5">
      {Array.from({ length: 8 }).map((_, index) => (
        <div
          className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2"
          key={index}
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className={cn(
              "provider-skeleton-shimmer h-3 rounded-full",
              index % 3 === 0 ? "w-7/12" : index % 3 === 1 ? "w-9/12" : "w-5/12"
            )} />
            {index % 2 === 0 ? <div className="provider-skeleton-shimmer h-2 w-4/12 rounded-full" /> : null}
          </div>
          <div className="provider-skeleton-shimmer h-4 w-4 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

function providerModelMatchesSearch(model: string, normalizedQuery: string, displayNames?: Record<string, string>): boolean {
  if (!normalizedQuery) {
    return true;
  }
  return model.toLowerCase().includes(normalizedQuery) ||
    (displayNames?.[model] ?? "").toLowerCase().includes(normalizedQuery);
}

function ModelMetadataEditor({
  className,
  defaults,
  displayNames,
  emptyLabel,
  header = true,
  metadata,
  models,
  onChange,
  onRemoveModel,
  openRouterDiscountRouting = false,
  openRouterProviderCatalogRequest,
  sourceModels
}: {
  className?: string;
  defaults?: NonNullable<AddProviderDraft["catalogModelMetadata"]>;
  displayNames?: Record<string, string>;
  emptyLabel?: string;
  header?: boolean;
  metadata?: NonNullable<AddProviderDraft["modelMetadata"]>;
  models: string[];
  onChange: (value: AddProviderDraft["modelMetadata"]) => void;
  onRemoveModel?: (model: string) => void;
  openRouterDiscountRouting?: boolean;
  openRouterProviderCatalogRequest?: OpenRouterProviderCatalogRequest;
  sourceModels?: string[];
}) {
  const t = useAppText();
  const normalizedModels = mergeProviderModelLists(models);
  const sourceModelSet = new Set(sourceModels ?? Object.keys(defaults ?? {}));
  const [expandedModels, setExpandedModels] = useState<Set<string>>(() => new Set());
  if (normalizedModels.length === 0) {
    return emptyLabel ? (
      <div className={cn("rounded-md border border-dashed border-border bg-muted/20 px-3 py-8 text-center text-[12px] text-muted-foreground", className)}>
        {emptyLabel}
      </div>
    ) : null;
  }

  type Metadata = NonNullable<AddProviderDraft["modelMetadata"]>[string];
  type CapabilityKey = keyof NonNullable<Metadata["capabilities"]>;
  type PricingKey = keyof NonNullable<Metadata["pricing"]>;

  function updateMetadata(model: string, updater: (current: Metadata) => Metadata) {
    const next = { ...(metadata ?? {}) };
    const updated = updater({ ...(next[model] ?? {}) });
    if (Object.keys(updated).length > 0) {
      next[model] = updated;
    } else {
      delete next[model];
    }
    onChange(Object.keys(next).length > 0 ? next : undefined);
  }

  function updateContextWindow(model: string, rawValue: string) {
    updateMetadata(model, (current) => {
      const next = { ...current };
      const parsed = optionalPositiveInteger(rawValue);
      if (parsed === undefined) {
        delete next.contextWindow;
        delete next.contextWindowPinned;
        delete next.maxContextWindow;
      } else {
        next.contextWindow = parsed;
        next.contextWindowPinned = true;
        next.maxContextWindow = parsed;
      }
      return next;
    });
  }

  function resetContextWindow(model: string) {
    updateMetadata(model, (current) => {
      const next = { ...current };
      delete next.contextWindow;
      delete next.contextWindowPinned;
      delete next.maxContextWindow;
      return next;
    });
  }

  function updatePricing(model: string, key: PricingKey, rawValue: string) {
    updateMetadata(model, (current) => {
      const pricing = { ...(defaults?.[model]?.pricing ?? {}), ...(current.pricing ?? {}) };
      const parsed = optionalNonNegativeNumber(rawValue);
      if (parsed === undefined) delete pricing[key];
      else pricing[key] = parsed;
      if (key === "cacheWrite5mUsdPerMillionTokens") {
        delete pricing.cacheWriteUsdPerMillionTokens;
      }
      const next = { ...current };
      if (Object.keys(pricing).length > 0) next.pricing = pricing;
      else delete next.pricing;
      return next;
    });
  }

  function resetPricing(model: string) {
    updateMetadata(model, (current) => {
      const next = { ...current };
      delete next.pricing;
      return next;
    });
  }

  function updateReasoningLevel(model: string, effort: string, checked: boolean) {
    updateMetadata(model, (current) => {
      const selected = new Set(
        (current.supportedReasoningLevels ?? defaults?.[model]?.supportedReasoningLevels ?? [])
          .map((level) => level.effort.trim().toLowerCase())
      );
      if (checked) selected.add(effort);
      else selected.delete(effort);
      const supportedReasoningLevels = providerReasoningLevelOptions
        .filter((option) => selected.has(option.effort))
        .map(({ description, effort: optionEffort }) => ({ description, effort: optionEffort }));
      const next: Metadata = {
        ...current,
        supportedReasoningLevels,
        supportsReasoningSummaries: supportedReasoningLevels.length > 0
      };
      const defaultReasoningLevel = current.defaultReasoningLevel?.trim().toLowerCase();
      if (defaultReasoningLevel && !selected.has(defaultReasoningLevel)) {
        delete next.defaultReasoningLevel;
      }
      return next;
    });
  }

  function resetReasoning(model: string) {
    updateMetadata(model, (current) => {
      const next = { ...current };
      delete next.defaultReasoningLevel;
      delete next.supportedReasoningLevels;
      delete next.supportsReasoningSummaries;
      return next;
    });
  }

  function updateFastMode(model: string, checked: boolean) {
    updateMetadata(model, (current) => ({
      ...current,
      supportsFastMode: checked
    }));
  }

  function resetFastMode(model: string) {
    updateMetadata(model, (current) => {
      const next = { ...current };
      delete next.supportsFastMode;
      return next;
    });
  }

  function updateCapability(model: string, key: CapabilityKey, checked: boolean) {
    updateMetadata(model, (current) => ({
      ...current,
      capabilities: { ...(current.capabilities ?? {}), [key]: checked }
    }));
  }

  function resetCapability(model: string, key: CapabilityKey) {
    updateMetadata(model, (current) => {
      const capabilities = { ...(current.capabilities ?? {}) };
      delete capabilities[key];
      const next = { ...current };
      if (Object.keys(capabilities).length > 0) next.capabilities = capabilities;
      else delete next.capabilities;
      return next;
    });
  }

  function updateOpenRouterDiscountRouting(model: string, checked: boolean) {
    updateMetadata(model, (current) => {
      const next = { ...current };
      if (checked) {
        next.openRouterDiscountRouting = {
          ...(current.openRouterDiscountRouting ?? {}),
          enabled: true
        };
      } else {
        delete next.openRouterDiscountRouting;
      }
      return next;
    });
  }

  function updateOpenRouterProviderBlacklist(model: string, providerBlacklist: string[]) {
    updateMetadata(model, (current) => {
      const routing = { ...(current.openRouterDiscountRouting ?? {}), enabled: true };
      if (providerBlacklist.length > 0) {
        routing.providerBlacklist = providerBlacklist;
      } else {
        delete routing.providerBlacklist;
      }
      return {
        ...current,
        openRouterDiscountRouting: routing
      };
    });
  }

  function toggleExpanded(model: string) {
    setExpandedModels((current) => {
      const next = new Set(current);
      if (next.has(model)) next.delete(model);
      else next.add(model);
      return next;
    });
  }

  return (
    <div className={cn("space-y-2", header && "rounded-md border border-border bg-muted/20 p-2", className)}>
      {header ? (
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="block truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Model settings")}</span>
          <span className="shrink-0 text-[12px] leading-5 text-muted-foreground/75">{t("Context, pricing, reasoning, Fast Mode, web search, and image")}</span>
        </div>
      ) : null}
      <div className="space-y-2">
        {normalizedModels.map((model) => {
          const modelMetadata = metadata?.[model];
          const modelDefaults = defaults?.[model];
          const effectiveContextWindow = modelMetadata?.contextWindow ?? modelMetadata?.maxContextWindow ??
            modelDefaults?.contextWindow ?? modelDefaults?.maxContextWindow;
          const effectivePricing = {
            cacheReadUsdPerMillionTokens: modelMetadata?.pricing?.cacheReadUsdPerMillionTokens ?? modelDefaults?.pricing?.cacheReadUsdPerMillionTokens,
            cacheWrite1hUsdPerMillionTokens: modelMetadata?.pricing?.cacheWrite1hUsdPerMillionTokens ?? modelDefaults?.pricing?.cacheWrite1hUsdPerMillionTokens,
            cacheWrite5mUsdPerMillionTokens: modelMetadata?.pricing?.cacheWrite5mUsdPerMillionTokens ??
              modelMetadata?.pricing?.cacheWriteUsdPerMillionTokens ??
              modelDefaults?.pricing?.cacheWrite5mUsdPerMillionTokens ??
              modelDefaults?.pricing?.cacheWriteUsdPerMillionTokens,
            inputUsdPerMillionTokens: modelMetadata?.pricing?.inputUsdPerMillionTokens ?? modelDefaults?.pricing?.inputUsdPerMillionTokens,
            outputUsdPerMillionTokens: modelMetadata?.pricing?.outputUsdPerMillionTokens ?? modelDefaults?.pricing?.outputUsdPerMillionTokens
          };
          const expanded = expandedModels.has(model);
          const label = displayNames?.[model]?.trim() || model;
          const fromSource = sourceModelSet.has(model) || Boolean(modelDefaults);
          const hasCustomDetails = Boolean(
            modelMetadata?.contextWindow ||
            modelMetadata?.maxContextWindow ||
            modelMetadata?.pricing ||
            modelMetadata?.capabilities ||
            modelMetadata?.openRouterDiscountRouting ||
            modelMetadata?.supportsFastMode !== undefined ||
            modelMetadata?.supportedReasoningLevels !== undefined ||
            modelMetadata?.supportsReasoningSummaries !== undefined
          );
          const configuredReasoningLevels = new Set(
            (modelMetadata?.supportedReasoningLevels ?? modelDefaults?.supportedReasoningLevels ?? [])
              .map((level) => level.effort.trim().toLowerCase())
          );
          const reasoningConfigured = modelMetadata?.supportedReasoningLevels !== undefined ||
            modelMetadata?.supportsReasoningSummaries !== undefined;
          return (
            <div className="overflow-hidden rounded-md border border-border bg-background/70" key={model}>
              <div className="flex min-w-0 items-center">
                <button
                  aria-expanded={expanded}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/25"
                  onClick={() => toggleExpanded(model)}
                  type="button"
                >
                  <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-90")} />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium" title={model}>{label}</span>
                  {!fromSource ? <Badge variant="secondary">{t("Custom model")}</Badge> : null}
                  {hasCustomDetails ? <Badge variant="secondary">{t("Custom")}</Badge> : null}
                  {!hasCustomDetails && fromSource ? <Badge variant="outline">{t("Preset")}</Badge> : null}
                </button>
                {onRemoveModel ? (
                  <Button
                    aria-label={`${t("Remove model")} ${label}`}
                    className="mr-1 h-7 w-7 shrink-0 text-muted-foreground"
                    onClick={() => onRemoveModel(model)}
                    size="iconSm"
                    title={t("Remove model")}
                    type="button"
                    variant="ghost"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>
              {expanded ? (
                <div className="space-y-3 border-t border-border/60 p-3">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="block truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Model settings")}</span>
                    <span className="shrink-0 text-[12px] leading-5 text-muted-foreground/75">{t("Context, pricing, reasoning, Fast Mode, web search, and image")}</span>
                  </div>
                  {openRouterDiscountRouting ? (
                    <div className="space-y-2">
                      <Label className="flex min-w-0 items-center gap-2 text-[12px] font-medium">
                        <Checkbox
                          checked={modelMetadata?.openRouterDiscountRouting?.enabled ?? false}
                          onCheckedChange={(checked) => updateOpenRouterDiscountRouting(model, checked)}
                        />
                        <span>{t("OpenRouter discount routing")}</span>
                      </Label>
                      <div className="text-[10px] leading-4 text-muted-foreground/75">{t("Automatically choose the cheapest live OpenRouter provider endpoint when savings exceed estimated cache loss.")}</div>
                      {modelMetadata?.openRouterDiscountRouting?.enabled ? (
                        <OpenRouterProviderBlacklistSelect
                          onChange={(providerBlacklist) => updateOpenRouterProviderBlacklist(model, providerBlacklist)}
                          request={openRouterProviderCatalogRequest
                            ? { ...openRouterProviderCatalogRequest, model }
                            : undefined}
                          value={modelMetadata.openRouterDiscountRouting.providerBlacklist ?? []}
                        />
                      ) : null}
                    </div>
                  ) : null}
                  <div className="space-y-2">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <Label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Context window (tokens)")}</Label>
                      {modelMetadata?.contextWindow !== undefined || modelMetadata?.maxContextWindow !== undefined ? (
                        <Button className="h-6 px-2 text-[10px]" onClick={() => resetContextWindow(model)} type="button" variant="ghost">
                          {t("Use preset")}
                        </Button>
                      ) : null}
                    </div>
                    <Input
                      min={1}
                      onChange={(event) => updateContextWindow(model, event.target.value)}
                      placeholder={t("Detected automatically")}
                      step={1}
                      type="number"
                      value={effectiveContextWindow ?? ""}
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <Label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Pricing")}</Label>
                      {modelMetadata?.pricing ? (
                        <Button className="h-6 px-2 text-[10px]" onClick={() => resetPricing(model)} type="button" variant="ghost">
                          {t("Use preset")}
                        </Button>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <ModelPriceInput label={`${t("Input")} ($ / 1M tokens)`} onChange={(value) => updatePricing(model, "inputUsdPerMillionTokens", value)} value={effectivePricing.inputUsdPerMillionTokens} />
                      <ModelPriceInput label={`${t("Output")} ($ / 1M tokens)`} onChange={(value) => updatePricing(model, "outputUsdPerMillionTokens", value)} value={effectivePricing.outputUsdPerMillionTokens} />
                      <ModelPriceInput label={`${t("Cache read")} ($ / 1M tokens)`} onChange={(value) => updatePricing(model, "cacheReadUsdPerMillionTokens", value)} value={effectivePricing.cacheReadUsdPerMillionTokens} />
                      <ModelPriceInput label={`${t("Cache write 5m")} ($ / 1M tokens)`} onChange={(value) => updatePricing(model, "cacheWrite5mUsdPerMillionTokens", value)} value={effectivePricing.cacheWrite5mUsdPerMillionTokens} />
                      <ModelPriceInput label={`${t("Cache write 1h")} ($ / 1M tokens)`} onChange={(value) => updatePricing(model, "cacheWrite1hUsdPerMillionTokens", value)} value={effectivePricing.cacheWrite1hUsdPerMillionTokens} />
                    </div>
                    <div className="text-[10px] leading-4 text-muted-foreground/75">{t("Input and output prices are both required to override catalog pricing.")}</div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <Label className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Reasoning levels")}</Label>
                      {reasoningConfigured ? (
                        <Button className="h-6 px-2 text-[10px]" onClick={() => resetReasoning(model)} type="button" variant="ghost">
                          {t("Use preset")}
                        </Button>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
                      {providerReasoningLevelOptions.map((option) => (
                        <Label className="flex min-w-0 items-center gap-2 text-[11px] font-normal" key={option.effort}>
                          <Checkbox
                            checked={configuredReasoningLevels.has(option.effort)}
                            onCheckedChange={(checked) => updateReasoningLevel(model, option.effort, checked)}
                          />
                          <span className="truncate">{t(option.label)}</span>
                        </Label>
                      ))}
                    </div>
                    <div className="text-[10px] leading-4 text-muted-foreground/75">{t("Select every reasoning effort supported by this model.")}</div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <Label className="flex min-w-0 items-center gap-2 text-[12px] font-medium">
                        <Checkbox
                          checked={modelMetadata?.supportsFastMode ?? modelDefaults?.supportsFastMode ?? false}
                          onCheckedChange={(checked) => updateFastMode(model, checked)}
                        />
                        <span>{t("Fast Mode")}</span>
                      </Label>
                      {modelMetadata?.supportsFastMode !== undefined ? (
                        <Button className="h-6 px-2 text-[10px]" onClick={() => resetFastMode(model)} type="button" variant="ghost">
                          {t("Use preset")}
                        </Button>
                      ) : null}
                    </div>
                    <div className="text-[10px] leading-4 text-muted-foreground/75">{t("Declare whether Codex app should expose the Speed control for this model.")}</div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <Label className="flex min-w-0 items-center gap-2 text-[12px] font-medium">
                        <Checkbox
                          checked={modelMetadata?.capabilities?.webSearch ?? modelDefaults?.capabilities?.webSearch ?? false}
                          onCheckedChange={(checked) => updateCapability(model, "webSearch", checked)}
                        />
                        <span>{t("Web search")}</span>
                      </Label>
                      {modelMetadata?.capabilities?.webSearch !== undefined ? (
                        <Button className="h-6 px-2 text-[10px]" onClick={() => resetCapability(model, "webSearch")} type="button" variant="ghost">
                          {t("Use preset")}
                        </Button>
                      ) : null}
                    </div>
                    <div className="text-[10px] leading-4 text-muted-foreground/75">{t("Declare whether the model provides native web search.")}</div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <Label className="flex min-w-0 items-center gap-2 text-[12px] font-medium">
                        <Checkbox
                          checked={modelMetadata?.capabilities?.imageInput ?? modelDefaults?.capabilities?.imageInput ?? false}
                          onCheckedChange={(checked) => updateCapability(model, "imageInput", checked)}
                        />
                        <span>{t("Image")}</span>
                      </Label>
                      {modelMetadata?.capabilities?.imageInput !== undefined ? (
                        <Button className="h-6 px-2 text-[10px]" onClick={() => resetCapability(model, "imageInput")} type="button" variant="ghost">
                          {t("Use preset")}
                        </Button>
                      ) : null}
                    </div>
                    <div className="text-[10px] leading-4 text-muted-foreground/75">{t("Declare whether the model accepts image input.")}</div>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ModelPriceInput({ label, onChange, value }: { label: string; onChange: (value: string) => void; value?: number }) {
  return (
    <Field label={label}>
      <Input min={0} onChange={(event) => onChange(event.target.value)} placeholder="0" step="any" type="number" value={value ?? ""} />
    </Field>
  );
}

function optionalPositiveInteger(value: string): number | undefined {
  const parsed = Number(value);
  return value.trim() && Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : undefined;
}

function optionalNonNegativeNumber(value: string): number | undefined {
  const parsed = Number(value);
  return value.trim() && Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}
