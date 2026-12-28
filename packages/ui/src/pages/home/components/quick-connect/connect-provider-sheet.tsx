import type {
  GatewayProviderConfig,
  GatewayProviderProbeResult,
  GatewayProviderProtocol,
  LocalAgentProviderCandidate,
  ProviderDeepLinkPayload
} from "@miwu/core/contracts/app";
import type { ReactNode } from "react";
import type { DiscoveredProviderCandidate } from "@miwu/core/providers/local-discovery";
import type { ProviderPreset } from "@miwu/core/providers/presets/types";
import { resolveProviderEndpoints } from "@miwu/core/providers/endpoints";
import { normalizeProviderBaseUrl, providerUrlWithDefaultScheme } from "@miwu/core/providers/url";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  X
} from "lucide-react";
import {
  applyRegistryDefaultsToProvider,
  Badge,
  Button,
  Checkbox,
  cn,
  customProviderPresetId,
  defaultProviderAccountConfigForPreset,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  findProviderPreset,
  getProviderPresets,
  inferProviderNameFromBaseUrl,
  Input,
  isProviderNameDuplicate,
  localAgentProviderIconUrls,
  mergeProviderModelLists,
  mergeProviderProtocolProbe,
  parseQuickProviderInput,
  primaryProviderPresetEndpoint,
  probeProviderCandidates,
  providerApiKeySafetyIssue,
  providerCapabilitiesForProtocols,
  providerDeepLinkDisplayIcon,
  providerDetectionTargets,
  providerIdentitySafetyIssue,
  providerNameSlug,
  providerPresetIconUrls,
  providerProbeCandidates,
  providerProtocolOptions,
  providerVerifiedCapabilitiesForSave,
  resolveProviderDeepLinkPreset,
  translatedProviderProtocolLabel,
  uniqueProviderName,
  uniqueProviderProtocols,
  useAppErrorText,
  useAppText,
  useEffect,
  useMemo,
  useRef,
  useState,
  type QuickProviderParsedInput
} from "../../shared/index";
import { useUnsavedChanges } from "../unsaved-changes";
import { localAgentProviderAlreadyImported } from "../providers";
import { importSources, ProviderImportPanel } from "./provider-import";

export type QuickConnectProviderResult = {
  provider: GatewayProviderConfig;
  additionalProviders?: GatewayProviderConfig[];
  providerPlugins: unknown[];
};

type PresetCategory = "all" | "global" | "china" | "aggregator";

const globalPresetIds = new Set(["openai", "anthropic", "gemini", "mistral", "nvidia"]);
const aggregatorPresetIds = new Set(["openrouter", "opencode-go", "siliconflow", "qiniu-ai", "fenno", "infistar-ai", "runapi", "teamorouter", "unity2", "code0", "claudeapi", "y-api"]);
const chinaPresetIds = new Set([
  "deepseek", "kimi-coding", "moonshot", "moonshot-global",
  "zhipu-cn-coding", "zhipu-cn-general", "zai-global-coding", "zai-global-general",
  "minimax-cn", "minimax-global", "bailian",
  "xiaomi", "xiaomi-token-plan-cn", "xiaomi-token-plan-sgp", "xiaomi-token-plan-ams"
]);

function presetCategoryOf(id: string): PresetCategory {
  if (globalPresetIds.has(id)) return "global";
  if (chinaPresetIds.has(id)) return "china";
  if (aggregatorPresetIds.has(id)) return "aggregator";
  return "all";
}

function maskSecretPreview(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 10) return "••••";
  return `${trimmed.slice(0, 6)}••••${trimmed.slice(-4)}`;
}

export function parseBulkModelIds(raw: string): string[] {
  return mergeProviderModelLists(
    raw
      .split(/[\r\n,;]+/)
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

export function inferProtocolFromUrl(baseUrl: string): GatewayProviderProtocol {
  const resolved = resolveProviderEndpoints(getProviderPresets(), { baseUrl }).inputProtocol;
  if (resolved) return resolved;
  const lower = baseUrl.trim().toLowerCase();
  if (/\/v1beta\/openai\/?$/.test(lower)) {
    return "openai_chat_completions";
  }
  if (lower.includes("anthropic")) {
    return "anthropic_messages";
  }
  if (lower.includes("generativelanguage.googleapis.com") || lower.includes("/v1beta/models")) {
    return "gemini_generate_content";
  }
  return "openai_chat_completions";
}

function normalizedWebsiteUrl(value?: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(providerUrlWithDefaultScheme(trimmed));
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function openExternal(url: string) {
  if (window.miwu?.openExternal) {
    void window.miwu.openExternal(url).catch(() => undefined);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function PresetBrandIcon({ className, iconUrl, preset }: { className?: string; iconUrl?: string; preset?: ProviderPreset }) {
  const resolved = iconUrl?.trim() || (preset ? providerPresetIconUrls[preset.id] : undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [resolved]);
  if (resolved && !failed) {
    return (
      <span className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/70 bg-background p-1", className)}>
        <img alt="" className="h-full w-full object-contain" draggable={false} onError={() => setFailed(true)} src={resolved} />
      </span>
    );
  }
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-lg border border-border/70 bg-muted text-muted-foreground", className)}>
      <Globe className="h-4 w-4" />
    </span>
  );
}

type HeaderRow = [name: string, value: string];

function headerIssue(rows: HeaderRow[]) {
  const names = new Set<string>();
  for (const [name, value] of rows) {
    if (!name.trim() && !value.trim()) continue;
    const key = name.trim().toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(key)) return "Invalid request header name.";
    if (names.has(key)) return "Duplicate request header name.";
    if (!value.trim()) return "Enter a request header value.";
    names.add(key);
  }
}

type ConnectDraftState = {
  headerRows?: HeaderRow[];
  apiKey: string;
  baseUrl: string;
  catalogModels: string[];
  extraBody?: Record<string, unknown>;
  extraHeaders?: Record<string, string>;
  forwardThinkingParameters?: boolean;
  icon: string;
  modelDisplayNames?: Record<string, string>;
  modelMetadata?: GatewayProviderConfig["modelMetadata"];
  name: string;
  presetId: string;
  protocols: GatewayProviderProtocol[];
  probe?: GatewayProviderProbeResult;
  selectedModels: string[];
  supportsDeferredTools?: boolean;
};

function draftFromPreset(preset: ProviderPreset, providers: GatewayProviderConfig[], t: (key: string) => string): ConnectDraftState {
  const endpoint = primaryProviderPresetEndpoint(preset);
  const protocols = uniqueProviderProtocols(
    preset.endpoints.flatMap((ep) => ep.protocols).concat(endpoint?.protocols ?? [])
  );
  return {
    apiKey: "",
    baseUrl: endpoint?.baseUrl ?? "",
    catalogModels: preset.defaultModels ? [...preset.defaultModels] : [],
    icon: "",
    modelDisplayNames: preset.defaultModelDisplayNames,
    name: uniqueProviderName(providers, t(preset.name)),
    presetId: preset.id,
    protocols: protocols.length > 0 ? protocols : ["openai_chat_completions"],
    selectedModels: preset.defaultModels ? [...preset.defaultModels] : []
  };
}

function draftFromCustom(providers: GatewayProviderConfig[], baseUrl = "", apiKey = "", name?: string): ConnectDraftState {
  const protocol = inferProtocolFromUrl(baseUrl);
  return {
    apiKey,
    baseUrl,
    catalogModels: [],
    icon: "",
    name: uniqueProviderName(providers, name || (baseUrl ? inferProviderNameFromBaseUrl(baseUrl) : "Custom")),
    presetId: customProviderPresetId,
    protocols: [protocol],
    selectedModels: []
  };
}

function draftFromQuickParsed(
  parsed: QuickProviderParsedInput,
  providers: GatewayProviderConfig[],
  t: (key: string) => string
): ConnectDraftState {
  const preset = parsed.matchedPreset;
  const endpoint = preset ? primaryProviderPresetEndpoint(preset) : undefined;
  const baseUrl = parsed.baseUrl || endpoint?.baseUrl || "";
  const presetProtocols = preset
    ? uniqueProviderProtocols(preset.endpoints.flatMap((ep) => ep.protocols))
    : [];
  const protocols = uniqueProviderProtocols([
    ...(parsed.protocol ? [parsed.protocol] : []),
    ...presetProtocols,
    ...(!parsed.protocol && !presetProtocols.length && baseUrl ? [inferProtocolFromUrl(baseUrl)] : [])
  ]);
  const models = parsed.models?.length ? [...parsed.models] : preset?.defaultModels ? [...preset.defaultModels] : [];
  return {
    apiKey: parsed.apiKey || "",
    baseUrl,
    catalogModels: models,
    extraBody: parsed.extraBody,
    extraHeaders: parsed.extraHeaders,
    forwardThinkingParameters: parsed.forwardThinkingParameters,
    icon: "",
    modelDisplayNames: preset?.defaultModelDisplayNames,
    modelMetadata: parsed.modelMetadata,
    name: uniqueProviderName(providers, parsed.name || (preset ? t(preset.name) : inferProviderNameFromBaseUrl(baseUrl))),
    presetId: preset?.id ?? customProviderPresetId,
    protocols: protocols.length > 0 ? protocols : ["openai_chat_completions"],
    selectedModels: models,
    supportsDeferredTools: parsed.supportsDeferredTools
  };
}

function draftFromDeepLink(
  payload: ProviderDeepLinkPayload,
  providers: GatewayProviderConfig[],
  t: (key: string) => string
): ConnectDraftState {
  const preset = payload.baseUrl
    ? resolveProviderEndpoints(getProviderPresets(), { baseUrl: payload.baseUrl }).preset
    : resolveProviderDeepLinkPreset(payload);
  const endpoint = preset ? primaryProviderPresetEndpoint(preset) : undefined;
  const baseUrl = payload.baseUrl?.trim() || endpoint?.baseUrl || "";
  const presetProtocols = preset
    ? uniqueProviderProtocols(preset.endpoints.flatMap((ep) => ep.protocols))
    : [];
  const protocols = uniqueProviderProtocols([
    ...(payload.protocol ? [payload.protocol] : []),
    ...presetProtocols,
    ...(!payload.protocol && !presetProtocols.length ? [inferProtocolFromUrl(baseUrl)] : [])
  ]);
  const models = payload.models?.length ? [...payload.models] : preset?.defaultModels ? [...preset.defaultModels] : [];
  return {
    apiKey: payload.apiKey || "",
    baseUrl,
    catalogModels: models,
    icon: providerDeepLinkDisplayIcon(payload) || "",
    modelDisplayNames: preset?.defaultModelDisplayNames,
    name: uniqueProviderName(providers, payload.name?.trim() || (preset ? t(preset.name) : inferProviderNameFromBaseUrl(baseUrl))),
    presetId: preset?.id ?? customProviderPresetId,
    protocols: protocols.length > 0 ? protocols : ["openai_chat_completions"],
    selectedModels: models
  };
}

export function buildProviderFromQuickConnect(
  draft: ConnectDraftState,
  providers: GatewayProviderConfig[]
): { error?: string; result?: QuickConnectProviderResult } {
  const name = draft.name.trim();
  const baseUrl = normalizeProviderBaseUrl(draft.baseUrl.trim()) || draft.baseUrl.trim();
  const apiKey = draft.apiKey.trim();
  const models = mergeProviderModelLists(draft.selectedModels);
  if (!name) return { error: "Provider name is required." };
  if (isProviderNameDuplicate(providers, name)) return { error: "Provider name already exists." };
  if (!baseUrl) return { error: "API endpoint is required." };
  if (!apiKey) return { error: "API key is required." };
  if (models.length === 0) return { error: "Select or add at least one model." };

  const { preset, endpoints } = resolveProviderEndpoints(getProviderPresets(), draft);
  const keySafety = providerApiKeySafetyIssue({ apiKey, baseUrl, name, presetId: draft.presetId });
  if (keySafety) return { error: keySafety.message };
  const identitySafety = providerIdentitySafetyIssue({ baseUrl, name, presetId: draft.presetId });
  if (identitySafety) return { error: identitySafety.message };

  const protocols = uniqueProviderProtocols(
    draft.protocols.length > 0 ? draft.protocols : [inferProtocolFromUrl(baseUrl)]
  );
  const verified = draft.probe && providerVerifiedCapabilitiesForSave(models, draft.probe.capabilities ?? [], []);
  if (verified && !models.every(model => verified.some(cap => cap.models?.includes(model)))) {
    return { error: "Detect protocols for the selected models before saving." };
  }
  const primaryProtocol = verified?.[0]?.type ?? protocols[0] ?? "openai_chat_completions";
  const capabilities = verified ?? providerCapabilitiesForProtocols(baseUrl, protocols, undefined,
    endpoints.flatMap(ep => ep.protocols.map(type => ({
      baseUrl: normalizeProviderBaseUrl(ep.baseUrl, type), source: "preset" as const, type
    }))));
  const account = defaultProviderAccountConfigForPreset(preset?.id ?? customProviderPresetId);
  const providerId = providerNameSlug(name);

  let provider: GatewayProviderConfig = {
    account: account?.enabled ? account : undefined,
    api_base_url: baseUrl,
    api_key: apiKey,
    capabilities: capabilities.length > 0 ? capabilities : undefined,
    extraBody: draft.extraBody,
    extraHeaders: draft.extraHeaders,
    forwardThinkingParameters: draft.forwardThinkingParameters,
    icon: draft.icon.trim() || undefined,
    id: providerId,
    modelDisplayNames: draft.modelDisplayNames,
    modelMetadata: draft.modelMetadata,
    models,
    name,
    protocolDetectionMode: verified ? "auto" : "manual",
    supportsDeferredTools: draft.supportsDeferredTools === false ? false : undefined,
    type: primaryProtocol
  };

  provider = applyRegistryDefaultsToProvider(provider);
  return { result: { provider, providerPlugins: [] } };
}

type LocalDiscoveryItem =
  | { kind: "agent"; candidate: LocalAgentProviderCandidate }
  | { kind: "discovered"; candidate: DiscoveredProviderCandidate };

export function ConnectProviderPanel({
  importProvider,
  onConnect: saveProvider,
  onDirtyChange,
  pickerHeader,
  providerPlugins = [],
  providers
}: {
  importProvider?: ProviderDeepLinkPayload;
  pickerHeader?: ReactNode;
  onDirtyChange?: (dirty: boolean) => void;
  onConnect: (result: QuickConnectProviderResult) => Promise<boolean>;
  providerPlugins?: unknown[];
  providers: GatewayProviderConfig[];
}) {
  const t = useAppText();
  const formatError = useAppErrorText();
  const presets = useMemo(() => getProviderPresets(), []);

  const [draft, setDraft] = useState<ConnectDraftState | undefined>(() =>
    importProvider ? draftFromDeepLink(importProvider, providers, t) : undefined
  );
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<PresetCategory>("all");
  const [showKey, setShowKey] = useState(false);
  const [editEndpoint, setEditEndpoint] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const [modelFilter, setModelFilter] = useState("");
  const [customModelInput, setCustomModelInput] = useState("");
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<{ message: string; ok: boolean }>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function onConnect(result: QuickConnectProviderResult) {
    try {
      return await saveProvider(result);
    } catch (err) {
      setError(formatError(err));
      return false;
    }
  }

  // Background silent local discovery
  const [localItems, setLocalItems] = useState<LocalDiscoveryItem[]>([]);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [importingLocalKey, setImportingLocalKey] = useState("");
  const [detectedSources, setDetectedSources] = useState<(keyof typeof importSources)[]>([]);
  const [importSource, setImportSource] = useState<keyof typeof importSources>();
  const didAutoFetchRef = useRef(false);

  const scanLocalSources = async () => {
    const api = typeof window === "undefined" ? undefined : window.miwu;
    if (!api) return;
    if (api.previewProviderImport && api.resolveProviderImport && api.detectProviderImportSources) {
      void api.detectProviderImportSources().then(setDetectedSources, () => setDetectedSources([]));
    }
    setScanningLocal(true);
    try {
      const [agentRes, servicesRes, credsRes] = await Promise.allSettled([
        api.getLocalAgentProviderCandidates ? api.getLocalAgentProviderCandidates() : Promise.resolve([]),
        api.scanDiscoveredProviders ? api.scanDiscoveredProviders("services") : Promise.resolve([]),
        api.scanDiscoveredProviders && api.resolveDiscoveredProvider
          ? api.scanDiscoveredProviders("credentials")
          : Promise.resolve([])
      ]);
      const items: LocalDiscoveryItem[] = [];
      if (agentRes.status === "fulfilled") {
        for (const candidate of agentRes.value) {
          if (candidate.status !== "missing" && !localAgentProviderAlreadyImported(candidate, providers, providerPlugins)) {
            items.push({ kind: "agent", candidate });
          }
        }
      }
      if (servicesRes.status === "fulfilled") {
        for (const candidate of servicesRes.value) {
          items.push({ kind: "discovered", candidate });
        }
      }
      if (credsRes.status === "fulfilled") {
        for (const candidate of credsRes.value) {
          items.push({ kind: "discovered", candidate });
        }
      }
      setLocalItems(items);
    } finally {
      setScanningLocal(false);
    }
  };

  useEffect(() => {
    if (!importProvider) {
      void scanLocalSources();
    }
  }, []);

  const parsedOmnibox = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return undefined;
    return parseQuickProviderInput(trimmed, presets);
  }, [presets, query]);

  const dirty = Boolean(parsedOmnibox || (draft && (
    draft.apiKey || customModelInput.trim() ||
    (draft.presetId === customProviderPresetId && (draft.baseUrl || draft.selectedModels.length ||
      draft.name !== uniqueProviderName(providers, "Custom")))
  )));
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const filteredPresets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return presets.filter((preset) => {
      if (category !== "all" && presetCategoryOf(preset.id) !== category) return false;
      if (!q) return true;
      const haystack = [
        preset.id,
        preset.name,
        t(preset.name),
        ...preset.aliases,
        ...preset.endpoints.map((ep) => ep.baseUrl)
      ]
        .join("\n")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [category, presets, query, t]);

  const isCustomDraft = draft?.presetId === customProviderPresetId;
  const activePreset = draft ? findProviderPreset(draft.presetId) : undefined;
  const websiteUrl = activePreset
    ? normalizedWebsiteUrl(primaryProviderPresetEndpoint(activePreset)?.websiteUrl ?? activePreset.websiteUrl)
    : importProvider
      ? normalizedWebsiteUrl(importProvider.source)
      : undefined;

  async function fetchCatalogForDraft(target: ConnectDraftState, autoPickFirst = false) {
    if (!target.baseUrl.trim() || !target.apiKey.trim()) return;
    setFetchingModels(true);
    setError("");
    try {
      const res = await probeProviderCandidates(
        providerProbeCandidates(target),
        target.apiKey.trim(),
        [],
        { extraHeaders: target.extraHeaders, forceRefresh: true, mode: "models" }
      );
      const discovered = mergeProviderModelLists(res?.probe.models ?? []);
      if (!discovered.length) {
        setError([res?.probe.modelDiscoveryError, t("No models returned automatically. Enter at least one model ID below.")].filter(Boolean).join(" · "));
        return;
      }
      setDraft((current) => {
        if (!current || current.baseUrl !== target.baseUrl || current.apiKey !== target.apiKey) return current;
        const catalogModels = mergeProviderModelLists(current.catalogModels, discovered);
        const selectedModels = current.selectedModels.length > 0
          ? current.selectedModels
          : autoPickFirst && discovered.length > 0
            ? discovered.slice(0, Math.min(5, discovered.length))
            : current.selectedModels;
        const nextProtocols = res?.probe.detectedProtocol
          ? uniqueProviderProtocols([res.probe.detectedProtocol, ...current.protocols])
          : current.protocols;
        return { ...current, catalogModels, protocols: nextProtocols, selectedModels };
      });
    } catch (err) {
      setError(formatError(err));
    } finally {
      setFetchingModels(false);
    }
  }

  const headerRows = draft?.headerRows ?? Object.entries(draft?.extraHeaders ?? {});
  const headerError = headerIssue(headerRows);

  function updateHeaders(rows: HeaderRow[]) {
    const entries = rows.filter(([name]) => name.trim()).map(([name, value]) => [name.trim(), value.trim()]);
    setDraft(current => current && {
      ...current, headerRows: rows, extraHeaders: entries.length ? Object.fromEntries(entries) : undefined, probe: undefined
    });
    setTestStatus(undefined);
    setError("");
  }

  // Auto-fetch models for custom endpoint once URL & Key are both filled
  useEffect(() => {
    if (!draft || !isCustomDraft || headerError || didAutoFetchRef.current) return;
    if (!draft.baseUrl.trim() || !draft.apiKey.trim() || draft.catalogModels.length > 0) return;
    const timer = window.setTimeout(() => {
      didAutoFetchRef.current = true;
      void fetchCatalogForDraft(draft, false);
    }, 550);
    return () => window.clearTimeout(timer);
  }, [draft?.apiKey, draft?.baseUrl, draft?.extraHeaders, headerError, draft?.catalogModels.length, isCustomDraft]);

  // Detect favicon in background for custom endpoints
  useEffect(() => {
    const api = typeof window === "undefined" ? undefined : window.miwu;
    if (!draft || !isCustomDraft || !draft.baseUrl.trim() || draft.icon || !api?.detectProviderIcon) return;
    const baseUrl = draft.baseUrl.trim();
    const timer = window.setTimeout(() => {
      void api.detectProviderIcon?.({ baseUrl })
        .then((res) => {
          if (res?.icon) {
            setDraft((current) => (current && current.baseUrl.trim() === baseUrl && !current.icon ? { ...current, icon: res.icon ?? "" } : current));
          }
        })
        .catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [draft?.baseUrl, draft?.icon, isCustomDraft]);

  async function importLocalItem(item: LocalDiscoveryItem) {
    const api = typeof window === "undefined" ? undefined : window.miwu;
    if (!api || importingLocalKey) return;
    const key = item.kind === "agent" ? `agent:${item.candidate.id}` : `disc:${item.candidate.id}`;
    setImportingLocalKey(key);
    setError("");
    try {
      if (item.kind === "agent") {
        if (!item.candidate.importable) {
          setDraft(draftFromCustom(providers));
          setEditEndpoint(true);
          return;
        }
        const imported = await api.importLocalAgentProvider?.({
          id: item.candidate.id,
          providerNames: providers.map((p) => p.name)
        });
        if (!imported) return;
        const protocol = imported.provider.protocol ?? "openai_chat_completions";
        const providerName = imported.provider.name?.trim() || inferProviderNameFromBaseUrl(imported.provider.baseUrl);
        const provider: GatewayProviderConfig = {
          account: imported.provider.account,
          api_base_url: normalizeProviderBaseUrl(imported.provider.baseUrl) || imported.provider.baseUrl,
          api_key: imported.provider.apiKey ?? "",
          capabilities: imported.provider.capabilities,
          icon: imported.provider.icon?.trim() || localAgentProviderIconUrls[item.candidate.kind] || undefined,
          id: providerNameSlug(providerName),
          modelDescriptions: imported.provider.modelDescriptions,
          modelDisplayNames: imported.provider.modelDisplayNames,
          modelMetadata: imported.provider.modelMetadata,
          models: imported.provider.models,
          name: uniqueProviderName(providers, providerName),
          protocolDetectionMode: "manual",
          type: protocol
        };
        await onConnect({ provider, providerPlugins: imported.providerPlugins });
        return;
      }

      const candidate = item.candidate;
      const match = candidate.kind === "local-server"
        ? candidate
        : await api.resolveDiscoveredProvider?.(candidate.id, candidate.baseUrl, candidate.keyPreview ?? "");
      if (!match) return;
      const parsed: QuickProviderParsedInput = {
        ...match,
        apiKey: match.kind === "local-server" ? "local" : match.apiKey,
        source: "env"
      };
      const nextDraft = draftFromQuickParsed(parsed, providers, t);
      if (nextDraft.baseUrl && nextDraft.apiKey && nextDraft.selectedModels.length > 0) {
        const built = buildProviderFromQuickConnect(nextDraft, providers);
        if (built.result) {
          await onConnect(built.result);
          return;
        }
      }
      didAutoFetchRef.current = false;
      setDraft(nextDraft);
      setShowModels(true);
      if (nextDraft.baseUrl && nextDraft.apiKey && nextDraft.selectedModels.length === 0) {
        void fetchCatalogForDraft(nextDraft, true);
      }
    } catch (err) {
      setError(formatError(err));
    } finally {
      setImportingLocalKey("");
    }
  }

  async function applyOmniboxParsed() {
    if (!parsedOmnibox || submitting) return;
    const nextDraft = draftFromQuickParsed(parsedOmnibox, providers, t);
    // If everything needed is already recognized (e.g. OpenRouter/Anthropic key or complete curl with models), connect immediately!
    if (nextDraft.baseUrl && nextDraft.apiKey && nextDraft.selectedModels.length > 0) {
      setSubmitting(true);
      setError("");
      try {
        const built = buildProviderFromQuickConnect(nextDraft, providers);
        if (built.error) {
          setError(t(built.error));
          setDraft(nextDraft);
          return;
        }
        if (built.result) {
          const ok = await onConnect(built.result);
          if (!ok) setDraft(nextDraft);
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }
    didAutoFetchRef.current = false;
    setDraft(nextDraft);
    setEditEndpoint(nextDraft.presetId === customProviderPresetId);
    setShowModels(nextDraft.selectedModels.length === 0);
    setQuery("");
  }

  function selectPreset(preset: ProviderPreset) {
    didAutoFetchRef.current = false;
    const next = draftFromPreset(preset, providers, t);
    setDraft(next);
    setEditEndpoint(false);
    setShowModels(next.selectedModels.length === 0);
    setTestStatus(undefined);
    setError("");
  }

  function selectCustom() {
    didAutoFetchRef.current = false;
    setDraft(draftFromCustom(providers));
    setEditEndpoint(true);
    setShowModels(true);
    setTestStatus(undefined);
    setError("");
  }

  function toggleModel(model: string) {
    setDraft((current) => {
      if (!current) return current;
      const exists = current.selectedModels.includes(model);
      return {
        ...current,
        selectedModels: exists
          ? current.selectedModels.filter((m) => m !== model)
          : mergeProviderModelLists(current.selectedModels, [model])
      };
    });
  }

  function addCustomModelsFromInput() {
    const parsed = parseBulkModelIds(customModelInput);
    if (parsed.length === 0) return;
    setDraft((current) => {
      if (!current) return current;
      return {
        ...current,
        catalogModels: mergeProviderModelLists(current.catalogModels, parsed),
        selectedModels: mergeProviderModelLists(current.selectedModels, parsed)
      };
    });
    setCustomModelInput("");
  }

  async function detectProtocols(models: string[]) {
    if (!draft || testing || !models.length || !window.miwu?.checkProviderConnectivity) return;
    const baseUrl = normalizeProviderBaseUrl(draft.baseUrl.trim()) || draft.baseUrl.trim();
    const apiKey = draft.apiKey.trim();
    const issue = providerApiKeySafetyIssue({ apiKey, baseUrl, name: draft.name, presetId: draft.presetId });
    if (issue) {
      setError(t(issue.message));
      return;
    }
    setTesting(true);
    setError("");
    setTestStatus(undefined);
    try {
      const protocols = providerProtocolOptions.map(option => option.value);
      const report = await window.miwu.checkProviderConnectivity({
        apiKey, candidates: providerProbeCandidates(draft),
        extraBody: draft.extraBody, extraHeaders: draft.extraHeaders,
        checkCodexWs: true, forceRefresh: true, models, protocols
      });
      const incoming = report.probe ?? { normalizedBaseUrl: baseUrl, models: [], protocols: [] };
      const probe = mergeProviderProtocolProbe(draft.probe, incoming, models);
      if (!report.probe) setError(report.failed[0]?.message || t("Request failed."));
      setDraft(current => current && current.baseUrl === draft.baseUrl && current.apiKey === draft.apiKey
        ? { ...current, probe } : current);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setTesting(false);
    }
  }

  async function runOptionalTest() {
    if (!draft || testing || !window.miwu?.checkProviderConnectivity) return;
    const targetModel = draft.selectedModels[0] ?? draft.catalogModels[0];
    if (!draft.baseUrl.trim() || !draft.apiKey.trim() || !targetModel) return;
    setTesting(true);
    setTestStatus(undefined);
    try {
      const report = await window.miwu.checkProviderConnectivity({
        apiKey: draft.apiKey.trim(),
        candidates: providerProbeCandidates({ ...draft, model: targetModel, capabilities: draft.probe?.capabilities }),
        extraHeaders: draft.extraHeaders,
        extraBody: draft.extraBody,
        forceRefresh: true,
        models: [targetModel],
        protocols: draft.probe ? undefined : draft.protocols
      });
      const supported = report.results[0]?.protocols?.find((row) => row.supported);
      if (supported) {
        setTestStatus({ ok: true, message: `${t("Connection verified")} (${targetModel})` });
      } else {
        const msg = report.results[0]?.protocols?.[0]?.message || t("Connection check failed");
        setTestStatus({ ok: false, message: msg });
      }
    } catch (err) {
      setTestStatus({ ok: false, message: formatError(err) });
    } finally {
      setTesting(false);
    }
  }

  async function handleConnectSubmit() {
    if (!draft || submitting) return;
    setError("");
    let effectiveDraft = draft;

    // If a preset had no default models and user pressed Connect right after entering key, try fetching models automatically.
    if (effectiveDraft.selectedModels.length === 0 && effectiveDraft.baseUrl.trim() && effectiveDraft.apiKey.trim()) {
      setFetchingModels(true);
      try {
        const res = await probeProviderCandidates(
          providerProbeCandidates(effectiveDraft),
          effectiveDraft.apiKey.trim(),
          [],
          { extraHeaders: effectiveDraft.extraHeaders, forceRefresh: true, mode: "models" }
        );
        const discovered = mergeProviderModelLists(res?.probe.models ?? []);
        if (discovered.length > 0) {
          effectiveDraft = {
            ...effectiveDraft,
            catalogModels: mergeProviderModelLists(effectiveDraft.catalogModels, discovered),
            selectedModels: discovered.slice(0, Math.min(5, discovered.length))
          };
          setDraft(effectiveDraft);
        } else {
          setShowModels(true);
          setError(t("No models returned automatically. Enter at least one model ID below."));
          return;
        }
      } catch (err) {
        setShowModels(true);
        setError(formatError(err));
        return;
      } finally {
        setFetchingModels(false);
      }
    }

    const built = buildProviderFromQuickConnect(effectiveDraft, providers);
    if (built.error) {
      setError(t(built.error));
      return;
    }
    if (!built.result) return;
    setSubmitting(true);
    try {
      await onConnect(built.result);
    } finally {
      setSubmitting(false);
    }
  }

  // ==================== VIEW 1: DISCOVERY & PRESET GALLERY ====================
  if (importSource) {
    return <ProviderImportPanel source={importSource} onBack={() => setImportSource(undefined)} onConnect={saveProvider} />;
  }
  if (!draft) {
    return (
      <div className="space-y-4">
        {pickerHeader}
        {/* Smart Omnibox */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={t("Search providers or paste API key, cURL, JSON, URL")}
              autoFocus
              className="h-10 pl-9 pr-9 text-[13px]"
              onChange={(e) => {
                setQuery(e.target.value);
                setError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && parsedOmnibox) {
                  e.preventDefault();
                  void applyOmniboxParsed();
                }
              }}
              placeholder={t("Search providers or paste API key, cURL, JSON, URL")}
              value={query}
            />
            {query ? (
              <button
                aria-label={t("Clear")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                onClick={() => setQuery("")}
                type="button"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          {parsedOmnibox ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/8 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <PresetBrandIcon className="h-8 w-8" preset={parsedOmnibox.matchedPreset} />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="truncate">
                      {parsedOmnibox.matchedPreset
                        ? t(parsedOmnibox.matchedPreset.name)
                        : parsedOmnibox.name || inferProviderNameFromBaseUrl(parsedOmnibox.baseUrl || "")}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground">
                    {[
                      parsedOmnibox.baseUrl,
                      parsedOmnibox.apiKey ? maskSecretPreview(parsedOmnibox.apiKey) : undefined,
                      parsedOmnibox.models?.length ? `${parsedOmnibox.models.length} ${t("Models")}` : undefined
                    ].filter(Boolean).join(" · ")}
                  </div>
                </div>
              </div>
              <Button disabled={submitting} onClick={() => void applyOmniboxParsed()} size="sm" type="button">
                {submitting ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
                {t("Connect")}
              </Button>
            </div>
          ) : null}
        </div>

        {detectedSources.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-muted-foreground">{t("Import providers from")}</span>
            {detectedSources.map(source => (
              <Button disabled={!!importingLocalKey || submitting} key={source} onClick={() => setImportSource(source)}
                size="sm" type="button" variant="outline">
                {importSources[source]} <ChevronRight className="h-3 w-3" />
              </Button>
            ))}
          </div>
        )}

        {/* Auto-discovered local services, env credentials, and local agent logins */}
        {(localItems.length > 0 || scanningLocal) ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <Sparkles className="h-3 w-3 text-primary" />
                {t("Discovered on this computer")}
              </span>
              <button
                aria-label={t("Scan again")}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                disabled={scanningLocal}
                onClick={() => void scanLocalSources()}
                type="button"
              >
                <RefreshCw className={cn("h-3 w-3", scanningLocal && "animate-spin")} />
                {t("Refresh")}
              </button>
            </div>
            {localItems.length > 0 ? (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {localItems.map((item) => {
                  const key = item.kind === "agent" ? `agent:${item.candidate.id}` : `disc:${item.candidate.id}`;
                  const busy = importingLocalKey === key;
                  const title = item.kind === "agent" ? item.candidate.name : item.candidate.sourceLabel;
                  const subtitle = item.kind === "agent"
                    ? (item.candidate.detail ? t(item.candidate.detail) : (item.candidate.importable ? t("Local agent login") : t("Login unavailable")))
                    : item.candidate.kind === "local-server"
                      ? item.candidate.baseUrl
                      : `${item.candidate.keyPreview ?? ""} · ${item.candidate.baseUrl}`;
                  const iconSrc = item.kind === "agent" ? localAgentProviderIconUrls[item.candidate.kind] : undefined;

                  return (
                    <button
                      className="flex min-w-0 items-center gap-2.5 rounded-lg border bg-muted/25 px-3 py-2 text-left transition-colors hover:border-primary/45 hover:bg-muted/50 disabled:opacity-60"
                      disabled={Boolean(importingLocalKey)}
                      key={key}
                      onClick={() => void importLocalItem(item)}
                      type="button"
                    >
                      {iconSrc ? (
                        <img alt="" className="h-6 w-6 shrink-0 rounded-md object-cover" draggable={false} src={iconSrc} />
                      ) : (
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-background text-muted-foreground">
                          {item.kind === "discovered" && item.candidate.kind === "local-server"
                            ? <Server className="h-3.5 w-3.5" />
                            : <KeyRound className="h-3.5 w-3.5" />}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-semibold text-foreground">{title}</div>
                        <div className="truncate font-mono text-[10.5px] text-muted-foreground">{subtitle}</div>
                      </div>
                      {busy ? (
                        <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                      ) : (
                        <Badge className="shrink-0 text-[10px]" variant={item.kind === "agent" && !item.candidate.importable ? "warning" : "secondary"}>
                          {t("Import")}
                        </Badge>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                <span>{t("Scanning local services and logins...")}</span>
              </div>
            )}
          </div>
        ) : null}

        {/* Category Filter + Custom Endpoint CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {([
              ["all", "All"],
              ["global", "Global"],
              ["china", "China"],
              ["aggregator", "Aggregators"]
            ] as const).map(([id, label]) => (
              <button
                className={cn(
                  "rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                  category === id
                    ? "bg-foreground text-background"
                    : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
                key={id}
                onClick={() => setCategory(id)}
                type="button"
              >
                {t(label)}
              </button>
            ))}
          </div>
          <Button onClick={selectCustom} size="sm" type="button" variant="outline">
            <Plus className="h-3.5 w-3.5" />
            {t("Custom API endpoint")}
          </Button>
        </div>

        {/* Preset Gallery Grid */}
        <div className="grid max-h-[340px] grid-cols-2 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-3">
          {filteredPresets.map((preset) => {
            const host = primaryProviderPresetEndpoint(preset)?.baseUrl.replace(/^https?:\/\//i, "").split("/")[0];
            return (
              <button
                className="group flex min-w-0 items-center gap-2.5 rounded-xl border bg-card px-3 py-2.5 text-left transition-all hover:border-primary/45 hover:bg-muted/35"
                key={preset.id}
                onClick={() => selectPreset(preset)}
                type="button"
              >
                <PresetBrandIcon className="h-8 w-8" preset={preset} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-semibold text-foreground">{t(preset.name)}</div>
                  {host ? <div className="truncate font-mono text-[10.5px] text-muted-foreground">{host}</div> : null}
                </div>
              </button>
            );
          })}
          {filteredPresets.length === 0 ? (
            <button
              className="col-span-full flex items-center justify-center gap-2 rounded-xl border border-dashed py-6 text-[12.5px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
              onClick={selectCustom}
              type="button"
            >
              <Plus className="h-4 w-4" />
              {t("Use custom API endpoint")}
            </button>
          ) : null}
        </div>

        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive" role="alert">
            <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}
      </div>
    );
  }

  // ==================== VIEW 2: MINIMAL CONNECT CARD ====================
  const allCatalogModels = mergeProviderModelLists(draft.selectedModels, draft.catalogModels);
  const filteredModels = modelFilter.trim()
    ? allCatalogModels.filter((m) => m.toLowerCase().includes(modelFilter.trim().toLowerCase()))
    : allCatalogModels;
  const probe = draft.probe;
  const detection = providerDetectionTargets(draft.selectedModels, probe);
  const canConnect = Boolean(
    !headerError && !testing && (!draft.probe || !detection.targets.length) &&
    draft.name.trim() &&
    draft.baseUrl.trim() &&
    draft.apiKey.trim() &&
    (draft.selectedModels.length > 0 || !isCustomDraft)
  );

  return (
    <div className="space-y-4">
      {/* Header identity strip with inline editable name */}
      <div className="flex items-center gap-3 rounded-xl border bg-muted/20 px-3 py-2.5">
        {!importProvider ? (
          <Button
            aria-label={t("Back")}
            onClick={() => {
              setDraft(undefined);
              setError("");
              setTestStatus(undefined);
            }}
            size="iconSm"
            type="button"
            variant="ghost"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
        ) : null}
        <PresetBrandIcon className="h-9 w-9" iconUrl={draft.icon} preset={activePreset} />
        <div className="min-w-0 flex-1">
          <Input
            aria-label={t("Name")}
            className="h-7 border-transparent bg-transparent px-1.5 text-[14px] font-semibold shadow-none hover:border-border focus-visible:border-input focus-visible:bg-background"
            onChange={(e) => setDraft((cur) => (cur ? { ...cur, name: e.target.value } : cur))}
            value={draft.name}
          />
          {!isCustomDraft && !editEndpoint ? (
            <div className="flex items-center gap-2 px-1.5 text-[11px] text-muted-foreground">
              <span className="truncate font-mono">{draft.baseUrl}</span>
              <button
                className="shrink-0 text-primary hover:underline"
                onClick={() => setEditEndpoint(true)}
                type="button"
              >
                {t("Edit URL")}
              </button>
            </div>
          ) : null}
        </div>
        {websiteUrl ? (
          <Button
            aria-label={t("Open provider website")}
            onClick={() => openExternal(websiteUrl)}
            size="iconSm"
            title={t("Open provider website")}
            type="button"
            variant="ghost"
          >
            <ExternalLink className="h-4 w-4" />
          </Button>
        ) : null}
      </div>

      {/* Minimal Credentials & Endpoint inputs */}
      <div className="space-y-3">
        {(isCustomDraft || editEndpoint) ? (
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-foreground">{t("API endpoint")}</label>
            <Input
              aria-label={t("API endpoint")}
              autoFocus={isCustomDraft && !draft.baseUrl}
              className="font-mono text-[12.5px]"
              onChange={(e) => {
                const nextUrl = e.target.value;
                setDraft((cur) => (cur ? {
                  ...cur,
                  baseUrl: nextUrl,
                  presetId: customProviderPresetId,
                  probe: undefined,
                  icon: "",
                  protocols: [inferProtocolFromUrl(nextUrl)]
                } : cur));
                setTestStatus(undefined);
              }}
              placeholder="https://api.example.com/v1"
              value={draft.baseUrl}
            />
          </div>
        ) : null}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[12px] font-medium text-foreground">{t("API key")}</label>
            {draft.presetId === "openrouter" && typeof window !== "undefined" && window.miwu?.connectProviderOAuth ? (
              <Button
                disabled={submitting}
                onClick={() => {
                  void window.miwu?.connectProviderOAuth?.({ provider: "openrouter" })
                    .then((res) => {
                      if (res?.apiKey) {
                        setDraft((cur) => (cur ? { ...cur, apiKey: res.apiKey, probe: undefined } : cur));
                      }
                    })
                    .catch((err) => setError(formatError(err)));
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {t("1-click OAuth login")}
              </Button>
            ) : null}
          </div>
          <div className="relative">
            <Input
              aria-label={t("API key")}
              autoFocus={!isCustomDraft || Boolean(draft.baseUrl)}
              className="pr-9 font-mono text-[12.5px]"
              onChange={(e) => {
                setDraft((cur) => (cur ? { ...cur, apiKey: e.target.value, probe: undefined } : cur));
                setTestStatus(undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canConnect && !submitting) {
                  e.preventDefault();
                  void handleConnectSubmit();
                }
              }}
              placeholder="sk-..."
              type={showKey ? "text" : "password"}
              value={draft.apiKey}
            />
            <button
              aria-label={showKey ? t("Hide API key") : t("Show API key")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              onClick={() => setShowKey((v) => !v)}
              type="button"
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <fieldset className="min-w-0 space-y-2" disabled={testing || submitting}>
          {headerRows.map(([name, value], index) => (
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2" key={index}>
              <Input aria-label={t("Header name")} placeholder={t("Header name")} value={name}
                autoComplete="off" spellCheck={false} className="font-mono text-[12px]"
                onChange={event => updateHeaders(headerRows.map((row, i) => i === index ? [event.currentTarget.value, value] : row))} />
              <Input aria-label={t("Header value")} placeholder={t("Header value")} value={value}
                autoComplete="off" spellCheck={false} className="font-mono text-[12px]"
                onChange={event => updateHeaders(headerRows.map((row, i) => i === index ? [name, event.currentTarget.value] : row))} />
              <Button aria-label={t("Remove request header")} size="iconSm" type="button" variant="ghost"
                onClick={() => updateHeaders(headerRows.filter((_, i) => i !== index))}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {headerError && <p role="alert" className="text-xs text-destructive">{t(headerError)}</p>}
          <Button className="h-7 px-2 text-xs" size="sm" type="button" variant="outline"
            onClick={() => updateHeaders([...headerRows, ["", ""]])}>
            <Plus className="h-3 w-3" /> {t("Add custom request header")}
          </Button>
        </fieldset>

        {/* Protocol quick-pills ONLY for custom endpoints (smart-inferred & non-blocking) */}
        {isCustomDraft && !draft.probe ? (
          <div className="space-y-1">
            <span className="text-[11.5px] font-medium text-muted-foreground">{t("Protocol")}</span>
            <div className="flex flex-wrap gap-1.5">
              {providerProtocolOptions.map((option) => {
                const active = draft.protocols.includes(option.value);
                return (
                  <button
                    className={cn(
                      "rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                      active
                        ? "border-primary bg-primary/10 text-primary"
                        : "bg-background text-muted-foreground hover:text-foreground"
                    )}
                    key={option.value}
                    onClick={() =>
                      setDraft((cur) => {
                        if (!cur) return cur;
                        const next = active
                          ? cur.protocols.filter((p) => p !== option.value)
                          : uniqueProviderProtocols([...cur.protocols, option.value]);
                        return next.length > 0 ? { ...cur, protocols: next } : cur;
                      })
                    }
                    type="button"
                  >
                    {translatedProviderProtocolLabel(option.value, t)}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Collapsible / Inline Model Selector */}
        <div className="rounded-xl border bg-muted/15">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <button
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-[12px] font-medium text-foreground"
              onClick={() => setShowModels((v) => !v)}
              type="button"
            >
              {showModels ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
              <span className="truncate">
                {draft.selectedModels.length > 0
                  ? `${t("Models selected")}: ${draft.selectedModels.length}`
                  : t("Pick or add models")}
              </span>
              {!isCustomDraft && draft.selectedModels.length > 0 && !showModels ? (
                <Badge className="text-[10px]" variant="secondary">{t("Recommended")}</Badge>
              ) : null}
            </button>
            <Button
              className="h-7 px-2 text-[11px]"
              disabled={!!headerError || fetchingModels || !draft.baseUrl.trim() || !draft.apiKey.trim()}
              onClick={() => {
                setShowModels(true);
                void fetchCatalogForDraft(draft, false);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              <RefreshCw className={cn("h-3 w-3", fetchingModels && "animate-spin")} />
              {t("Fetch models")}
            </Button>
          </div>

          {showModels ? (
            <div className="space-y-2 border-t p-3">
              {/* Bulk/custom model add */}
              <div className="flex items-center gap-1.5">
                <Input
                  className="h-8 flex-1 font-mono text-[11.5px]"
                  onChange={(e) => setCustomModelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustomModelsFromInput();
                    }
                  }}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData("text");
                    if (/[\r\n,]/.test(pasted)) {
                      e.preventDefault();
                      const ids = parseBulkModelIds(pasted);
                      if (ids.length > 0) {
                        setDraft((cur) => cur ? {
                          ...cur,
                          catalogModels: mergeProviderModelLists(cur.catalogModels, ids),
                          selectedModels: mergeProviderModelLists(cur.selectedModels, ids)
                        } : cur);
                      }
                    }
                  }}
                  placeholder={t("Add model ID (Enter or paste comma/newline list)")}
                  value={customModelInput}
                />
                <Button disabled={!customModelInput.trim()} onClick={addCustomModelsFromInput} size="sm" type="button" variant="outline">
                  <Plus className="h-3.5 w-3.5" />
                  {t("Add")}
                </Button>
              </div>

              {allCatalogModels.length > 6 ? (
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      className="h-7 pl-8 text-[11.5px]"
                      onChange={(e) => setModelFilter(e.target.value)}
                      placeholder={t("Filter models...")}
                      value={modelFilter}
                    />
                  </div>
                  <Button
                    className="h-7 px-2 text-[11px]"
                    onClick={() => setDraft((cur) => (cur ? { ...cur, selectedModels: mergeProviderModelLists(cur.selectedModels, filteredModels) } : cur))}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {t("Select all")}
                  </Button>
                  {draft.selectedModels.length > 0 ? (
                    <Button
                      className="h-7 px-2 text-[11px]"
                      onClick={() => setDraft((cur) => (cur ? { ...cur, selectedModels: [] } : cur))}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      {t("Clear")}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {fetchingModels ? (
                <div className="flex items-center justify-center gap-2 py-4 text-[12px] text-muted-foreground">
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  <span>{t("Fetching models...")}</span>
                </div>
              ) : filteredModels.length === 0 ? (
                <div className="rounded-md border border-dashed py-4 text-center text-[11.5px] text-muted-foreground">
                  {t("Enter a model ID above or click Fetch models.")}
                </div>
              ) : (
                <div className="max-h-[180px] space-y-1 overflow-y-auto pr-0.5">
                  {filteredModels.map((model) => {
                    const checked = draft.selectedModels.includes(model);
                    const displayName = draft.modelDisplayNames?.[model];
                    return (
                      <label
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-[12px] transition-colors",
                          checked ? "border-primary/40 bg-primary/5" : "border-transparent hover:bg-muted/50"
                        )}
                        key={model}
                      >
                        <Checkbox checked={checked} onCheckedChange={() => toggleModel(model)} />
                        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground" title={model}>
                          {displayName ? `${displayName} (${model})` : model}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>

        {draft.selectedModels.length > 0 ? (
          <div className="space-y-1.5 text-[11.5px]">
            <p className="text-muted-foreground">
              {t("Detection sends short requests per model and protocol, testing Responses HTTP and Codex WS separately. Provider charges may apply.")}
            </p>
            <div className="flex flex-wrap items-center gap-1">
              {detection.targets.length ? (
                <Button disabled={!!headerError || testing || !draft.baseUrl.trim() || !draft.apiKey.trim()} onClick={() => void detectProtocols(detection.targets)} size="sm" type="button" variant="outline">
                  {t(!draft.probe ? "Detect protocols" : detection.added.length ? "Detect new models" : "Retry unverified models")}
                </Button>
              ) : null}
              {draft.probe ? (
                <>
                  <Button disabled={testing} onClick={() => void detectProtocols(draft.selectedModels)} size="sm" type="button" variant="outline">
                    {t("Detect again")}
                  </Button>
                  <Button disabled={testing} onClick={() => setDraft({ ...draft, probe: undefined })} size="sm" type="button" variant="ghost">
                    {t("Use manual protocol")}
                  </Button>
                </>
              ) : null}
            </div>
            {probe ? draft.selectedModels.map(model => {
              const rows = probe.protocols.filter(row => row.model === model).flatMap(row => {
                const label = translatedProviderProtocolLabel(row.protocol, t);
                return row.codexWs
                  ? [{ ...row, label: label + " (HTTP)" }, { ...row.codexWs, label: "Codex (WS)" }]
                  : [{ ...row, label }];
              });
              const verified = rows.filter(row => row.supported).map(row => row.label);
              return (
                <details key={model}>
                  <summary className="cursor-pointer break-all">
                    {model} · {verified.join(" · ") || t(rows.length ? "No verified protocol" : "Pending detection")}
                  </summary>
                  {rows.map((row, index) => (
                    <div className="break-all pl-4 text-muted-foreground" key={index}>
                      {row.label} · {row.message}
                      {row.supported && row.endpoint ? <div className="font-mono">{row.endpoint}</div> : null}
                    </div>
                  ))}
                </details>
              );
            }) : null}
          </div>
        ) : null}
      </div>

      {testStatus ? (
        <div
          className={cn(
            "flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px]",
            testStatus.ok
              ? "border-success/25 bg-success/10 text-success"
              : "border-warning/25 bg-warning/10 text-warning"
          )}
        >
          {testStatus.ok ? <Check className="h-3.5 w-3.5 shrink-0" /> : <CircleAlert className="h-3.5 w-3.5 shrink-0" />}
          <span className="min-w-0 flex-1 truncate">{testStatus.message}</span>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive" role="alert">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button
          disabled={!!headerError || testing || !draft.baseUrl.trim() || !draft.apiKey.trim() || (draft.selectedModels.length === 0 && draft.catalogModels.length === 0)}
          onClick={() => void runOptionalTest()}
          size="sm"
          type="button"
          variant="ghost"
        >
          {testing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
          {t("Test connection")}
        </Button>

        <Button disabled={!canConnect || submitting || fetchingModels} onClick={() => void handleConnectSubmit()} type="button">
          {submitting || fetchingModels ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {t(importProvider ? "Import" : "Connect provider")}
        </Button>
      </div>
    </div>
  );
}

export function ConnectProviderDialog({
  importProvider,
  onClose,
  onConnect,
  providerPlugins = [],
  providers
}: {
  importProvider?: ProviderDeepLinkPayload;
  onClose: () => void;
  onConnect: (result: QuickConnectProviderResult) => Promise<boolean>;
  providerPlugins?: unknown[];
  providers: GatewayProviderConfig[];
}) {
  const t = useAppText();

  const [dirty, setDirty] = useState(false);
  const { close, confirmation } = useUnsavedChanges(dirty, onClose);

  async function handleConnect(result: QuickConnectProviderResult): Promise<boolean> {
    const ok = await onConnect(result);
    if (ok) onClose();
    return ok;
  }

  return (
    <Dialog onOpenChange={(open) => !open && close()} open>
      <DialogContent className="max-w-[660px]">
        <DialogHeader>
          <div className="min-w-0">
            <DialogTitle>{t(importProvider ? "Import Provider" : "Add Provider")}</DialogTitle>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {t("Paste any key or cURL, import from this computer, or pick a provider.")}
            </p>
          </div>
          <Button aria-label={t("Close dialog")} onClick={close} size="iconSm" title={t("Close")} type="button" variant="ghost">
            <X className="h-4 w-4" />
          </Button>
        </DialogHeader>
        <DialogBody>
          <ConnectProviderPanel
            importProvider={importProvider}
            onConnect={handleConnect}
            onDirtyChange={setDirty}
            providerPlugins={providerPlugins}
            providers={providers}
          />
        </DialogBody>
      </DialogContent>
      {confirmation}
    </Dialog>
  );
}
