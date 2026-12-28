import type {
  CodexRemoteLimit, CodexRemoteMarket, CodexRemotePlugin, CodexRemotePluginDetail, CodexRemoteResult, CodexRemoteSnapshot
} from "@miwu/core/contracts/codex-remote";

type Snapshot = CodexRemoteResult<CodexRemoteSnapshot>;
type Detail = CodexRemoteResult<CodexRemotePluginDetail>;
type State = { data?: unknown; status?: string; error?: unknown };
type Query = {
  queryKey: unknown[];
  state: State;
  options?: { initialPageParam?: unknown };
  isActive?(): boolean;
  getObserversCount?(): number;
  setState(state: State): void;
};
type Cache = {
  getAll(): Query[];
  subscribe(listener: (event: { type: string; query?: Query }) => void): () => void;
};
type Client = { getQueryCache(): Cache };

// Both functions are serialized into the managed window. Keep them
// dependency-free. The renderer gets catalog data, never connection settings.
export function codexAppRemoteCacheScript() {
  return `(${connectNativeCache.toString()})(${nativeCatalog.toString()});`;
}

// Build 48034 uses raw service records for directory pages, normalized
// PluginWithMarketplace records for search, and PluginDetail for the detail view.
function nativeCatalog(snapshot?: CodexRemoteSnapshot, inserted = new WeakSet<object>()) {
  type Json = Record<string, unknown>;
  function object(value: unknown): value is Json {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }
  function entry(item: CodexRemotePlugin, market: CodexRemoteMarket) {
    const { native, detailRef } = item;
    if (!native || !detailRef || native.disabled) return;
    const { pluginName: name, remotePluginId: id, marketplace } = native;
    const personal = marketplace === "created-by-me-remote";
    const scope = personal ? "USER" : "WORKSPACE";
    const discoverability = marketplace === "workspace-directory" ? "LISTED" : "UNLISTED";
    const description = item.summary ?? "";
    const category = item.category ?? null;
    const developer = item.developer ?? null;
    const version = item.version ?? null;
    const service = {
      id, name, scope, discoverability, status: "ENABLED", is_template: false,
      installation_policy: "NOT_AVAILABLE", authentication_policy: "ON_USE",
      release: {
        display_name: item.name, version, description, keywords: [], app_ids: [], skills: [], mcp_servers: [],
        interface: { category, developer_name: developer, short_description: description, long_description: null,
          capabilities: [], logo_url: null, screenshot_urls: [] }
      }
    };
    const plugin = {
      id: name + "@" + marketplace, name, remotePluginId: id, version,
      source: { type: "remote" }, installed: false, enabled: false, installedAt: null, localVersion: null,
      availability: "AVAILABLE", disabledReason: null, installPolicy: "NOT_AVAILABLE", installPolicySource: null,
      mustShowInstallationInterstitial: null, authPolicy: "ON_USE", eligiblePlanTypes: null, keywords: [], shareContext: null,
      interface: {
        displayName: item.name, developerName: developer, category, shortDescription: description,
        longDescription: null, capabilities: [], brandColor: null, defaultPrompt: null,
        composerIcon: null, composerIconUrl: null, logo: null, logoDark: null, logoUrl: null, logoUrlDark: null,
        websiteUrl: null, privacyPolicyUrl: null, termsOfServiceUrl: null, screenshots: [], screenshotUrls: []
      }
    };
    const card = {
      plugin, displayName: item.name, description, keywords: [], marketplaceName: marketplace,
      remoteMarketplaceName: marketplace, marketplacePath: null, marketplaceDisplayName: null,
      logoPath: null, logoDarkPath: null, composerIconPath: null, appIds: [], isTemplate: false,
      ownership: { scope, creatorAccountUserId: null, workspaceId: null }, discoverability
    };
    const fields = [name, item.name, description, category, developer, version].filter(Boolean).join(" ").toLowerCase();
    return { id, name, market, marketplace, detailRef, fields, service, card };
  }
  type Entry = NonNullable<ReturnType<typeof entry>>;
  const listings = new Map<string, Entry[]>();
  const all = new Map<string, Entry>();
  for (const { market, plugins } of snapshot?.catalogs ?? []) {
    if ("error" in plugins) continue;
    const records: Entry[] = [];
    for (const item of plugins.data) {
      const record = entry(item, market);
      if (!record) continue;
      records.push(record);
      if (market !== "shares") all.set(record.id, record);
    }
    listings.set(market, records);
  }

  function pluginId(value: unknown) {
    if (!object(value)) return;
    return object(value.plugin) ? value.plugin.remotePluginId ?? value.plugin.id : value.id;
  }
  function merge(existing: unknown[], entries: Entry[], format: "service" | "card" | "share") {
    const seen = new Set(existing.map(pluginId));
    const extra = [];
    for (const record of entries) {
      if (seen.has(record.id) || seen.has(record.card.plugin.id)) continue;
      seen.add(record.id);
      const item = format === "share" ? { plugin: record.card.plugin, localPluginPath: null } : record[format];
      extra.push(item);
      inserted.add(item);
    }
    return extra;
  }
  // fetchNextPage can carry the projected first page into a new cache value.
  // Only remove objects we supplied, never a fresh native row with the same ID.
  function clean(data: unknown): unknown {
    const ours = (item: unknown) => object(item) && inserted.has(item);
    if (Array.isArray(data)) return data.some(ours) ? data.filter(item => !ours(item)) : data;
    if (!object(data)) return data;
    if (Array.isArray(data.plugins) && data.plugins.some(ours)) {
      return { ...data, plugins: data.plugins.filter(item => !ours(item)),
        marketplaces: Array.isArray(data.marketplaces) ? data.marketplaces.filter(item => !ours(item)) : data.marketplaces };
    }
    if (!Array.isArray(data.pages)) return data;
    const first = data.pages[0];
    if (!object(first) || !Array.isArray(first.plugins) || !first.plugins.some(ours)) return data;
    return { ...data, pages: [{ ...first, plugins: first.plugins.filter(item => !ours(item)) }, ...data.pages.slice(1)] };
  }
  function pages(data: unknown, initialParam: unknown, entries: Entry[], kind: "search" | "created" | "shared" | "workspace") {
    if (!entries.length) return;
    const empty = kind === "search" ? { nextCursor: null } : kind === "created"
      ? { cursor: { userPageToken: null, workspaceCreatedPageToken: null } }
      : { pagination: { limit: 50, next_page_token: null } };
    const page = { plugins: [], ...empty };
    const value = data === undefined ? { pages: [page], pageParams: [initialParam ?? null] } : data;
    if (!object(value) || !Array.isArray(value.pages) || !Array.isArray(value.pageParams) ||
        value.pages.length !== value.pageParams.length || !value.pages.length ||
        !value.pages.every(row => object(row) && Array.isArray(row.plugins))) return;
    const extra = merge(value.pages.flatMap(row => row.plugins), entries, kind === "search" ? "card" : "service");
    if (!extra.length) return;
    const [first, ...rest] = value.pages;
    return { ...value, pages: [{ ...first, plugins: [...first.plugins, ...extra] }, ...rest] };
  }

  function project(query: Query, data: unknown, read: (ref: number) => CodexRemotePluginDetail | undefined) {
    const key = query.queryKey;
    if (key[0] !== "plugins") return;
    if (key[1] === "directory" && key[2] === "local") {
      const kind = key[3] === "personal-category" ? key[4] : key[3];
      if (kind !== "created" && kind !== "shared" && kind !== "workspace") return;
      const market = kind === "created" ? "created-by-me-remote" : kind === "shared" ? "shared-with-me" : "workspace-directory";
      return pages(data, query.options?.initialPageParam, listings.get(market) ?? [], kind);
    }
    // A service-backed catalog may use a shorter key. Never match
    // durable, SSH, workspace VM or other host IDs in this local window.
    const host = key[1] === "host" && key[2] === "local";
    const method = host ? key[3] : key[2] === "local" ? key[1] : undefined;
    const args = key.slice(host ? 4 : 3);
    if (host && method === "list" && args[1] === "marketplace-kinds") {
      const kinds = args[2];
      if (!Array.isArray(kinds) || !kinds.length || !kinds.every(kind => kind !== "shares" && listings.has(kind))) return;
      const value = data ?? { marketplaces: [], plugins: [], featuredPluginIds: [], marketplaceLoadErrors: [] };
      if (!object(value) || !Array.isArray(value.marketplaces) || !Array.isArray(value.plugins)) return;
      const extra = merge(value.plugins, kinds.flatMap(kind => listings.get(kind) ?? []), "card");
      if (!extra.length) return;
      const marketplaces = [...value.marketplaces];
      for (const kind of new Set(kinds)) {
        const records = listings.get(kind)!;
        const name = records[0]?.marketplace;
        if (!name || marketplaces.some(m => m?.name === name)) continue;
        const row = { name, path: null, displayName: null, pluginCount: records.length, isBuiltIn: false };
        inserted.add(row);
        marketplaces.push(row);
      }
      return { ...value, marketplaces, plugins: [...value.plugins, ...extra] };
    }
    if (host && (method === "marketplace-kind" || method === "shares")) {
      const market = method === "shares" ? "shares" : args[0];
      if (typeof market !== "string" || (method !== "shares" && market === "shares")) return;
      const entries = listings.get(market);
      if (!entries?.length || (data !== undefined && !Array.isArray(data))) return;
      const existing = data ?? [];
      const extra = merge(existing, entries, method === "shares" ? "share" : "card");
      return extra.length ? [...existing, ...extra] : undefined;
    }
    if (method === "search") {
      const [scope, term] = args;
      if ((scope != null && scope !== "personal" && scope !== "workspace") ||
          typeof term !== "string" || !term.trim() || term.length > 512) return;
      const words = term.trim().toLowerCase().split(/\s+/);
      const entries = [...all.values()].filter(item =>
        (scope == null || (scope === "personal" ? item.market !== "workspace-directory" : item.market === "workspace-directory")) &&
        words.every(word => item.fields.includes(word)));
      return pages(data, query.options?.initialPageParam, entries, "search");
    }
    if (method !== "detail" || data != null) return;
    const [path, marketplace, name] = args;
    if (path !== "" || typeof name !== "string" || typeof marketplace !== "string" || !marketplace) return;
    const match = all.get(name);
    const matching = match ? [match] : [...all.values()].filter(row => row.name === name && row.marketplace === marketplace);
    const item = matching.length === 1 ? matching[0] : undefined;
    if (!item || (marketplace !== item.marketplace && !(match && marketplace === "openai-curated-remote"))) return;
    const detail = read(item.detailRef);
    // Names supplied by the CLI are not local connector IDs. Keep them as
    // text in the native description, outside the app's connector actions.
    const apps = detail?.apps.length ? detail.apps.join(", ") : "";
    return {
      summary: item.card.plugin, marketplaceName: item.marketplace, marketplacePath: null,
      description: [detail?.description ?? item.card.description, apps].filter(Boolean).join("\n\n"),
      skills: (detail?.skills ?? []).map(name => ({ name, description: "", shortDescription: null, path: null, interface: null, enabled: false })),
      apps: [],
      mcpServers: detail?.mcpServers ?? [], appTemplates: [], shareUrl: null, hooks: [], onboardingSkill: null, scheduledTasks: null
    };
  }
  return { project, clean };
}

function connectNativeCache(build: typeof nativeCatalog) {
  if (window.top !== window.self) return;
  const scope = globalThis as typeof globalThis & {
    __miwuProviderUsageRequest?: (payload: string) => void;
    __miwuProviderUsage?: { rescan(): void; remoteLimits(limits: CodexRemoteLimit[]): void };
    __miwuRemoteDirectory?: {
      scan(client?: Client): void; dispose(): void;
      receive(id: number, result: Snapshot | null): void;
      receiveDetail(id: number, result: Detail | null): void;
    };
  };
  scope.__miwuRemoteDirectory?.dispose();
  let disposed = false;
  let cache: Cache | undefined;
  let unsubscribe: (() => void) | undefined;
  const inserted = new WeakSet<object>();
  let catalog = build(undefined, inserted);
  let sequence = Date.now();
  let nextRead = 0;
  let requestId = 0;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const details = new Map<number, CodexRemotePluginDetail | undefined>();
  const pending = new Map<number, { ref: number; timer: ReturnType<typeof setTimeout> }>();
  const owned = new Map<Query, { base: State; data: unknown }>();
  const writing = new Set<Query>();

  // Use the existing Query instance so we never create inactive cache entries
  // or change the app's query function, stale time, fetch status or timestamps.
  function set(query: Query, state: State) {
    writing.add(query);
    try { query.setState(state); } finally { writing.delete(query); }
  }
  function restore(query: Query) {
    const saved = owned.get(query);
    owned.delete(query);
    if (saved && query.state.data === saved.data) set(query, saved.base);
  }
  function clearDetails() {
    for (const { timer } of pending.values()) clearTimeout(timer);
    pending.clear();
    details.clear();
  }
  function readDetail(ref: number) {
    if (!details.has(ref) && pending.size < 4 && scope.__miwuProviderUsageRequest) {
      details.set(ref, undefined);
      const id = ++sequence;
      const timer = setTimeout(() => receiveDetail(id, { error: "timeout" }), 9000);
      pending.set(id, { ref, timer });
      scope.__miwuProviderUsageRequest(JSON.stringify({ kind: "remote-detail", id, ref }));
    }
    return details.get(ref);
  }
  function patch(query: Query, force = false) {
    if (disposed || writing.has(query) || query.queryKey[0] !== "plugins" || typeof query.setState !== "function") return;
    const { data, status, error } = query.state;
    let saved = owned.get(query);
    if (saved && data !== saved.data) {
      owned.delete(query);
      saved = undefined;
    }
    if (saved && status === "error") {
      saved.base.status = status;
      saved.base.error = error;
    }
    const code = (error as { status?: number } | undefined)?.status;
    if (query.isActive?.() === false || query.getObserversCount?.() === 0 || code === 401 || code === 403) {
      restore(query);
      return;
    }
    if (saved && !force && status !== "error") return;
    const base = saved?.base ?? { data: catalog.clean(data), status, error };
    const result = catalog.project(query, base.data, readDetail);
    if (result === undefined) {
      if (saved) restore(query);
      else if (base.data !== data) set(query, base);
      return;
    }
    owned.set(query, { base, data: result });
    set(query, { data: result, status: "success", error: null });
  }
  function refresh() {
    if (disposed || !cache || document.hidden || deadline || Date.now() < nextRead || !scope.__miwuProviderUsageRequest) return;
    requestId = ++sequence;
    deadline = setTimeout(() => receive(requestId, { error: "timeout" }), 9000);
    scope.__miwuProviderUsageRequest(JSON.stringify({ kind: "remote-read", id: requestId }));
  }
  function receiveDetail(id: number, result: Detail | null) {
    const item = pending.get(id);
    if (disposed || !item) return;
    clearTimeout(item.timer);
    pending.delete(id);
    if (!result) return dispose();
    if ("data" in result) details.set(item.ref, result.data);
    for (const query of owned.keys()) {
      if (query.queryKey[1] === "detail" || query.queryKey[3] === "detail") patch(query, true);
    }
  }
  function receive(id: number, result: Snapshot | null) {
    if (disposed || !deadline || id !== requestId) return;
    clearTimeout(deadline);
    deadline = undefined;
    if (!result) return dispose();
    const snapshot = "data" in result ? result.data : undefined;
    nextRead = Date.now() + (snapshot ? 60_000 : 5000);
    clearDetails();
    catalog = build(snapshot, inserted);
    scope.__miwuProviderUsage?.remoteLimits(snapshot && "data" in snapshot.limits ? snapshot.limits.data : []);
    for (const query of cache?.getAll() ?? []) patch(query, true);
  }
  function scan(client?: Client) {
    if (disposed || !client || cache) return;
    cache = client.getQueryCache();
    unsubscribe = cache.subscribe(event => {
      const query = event.query;
      if (!query || disposed || writing.has(query) || query.queryKey[0] !== "plugins") return;
      if (event.type === "removed") { owned.delete(query); return; }
      if (!["updated", "observerAdded", "observerRemoved", "observerOptionsUpdated"].includes(event.type)) return;
      if (event.type === "observerAdded") {
        // Let the observer start its own fetch before supplying a preview.
        queueMicrotask(() => { if (cache?.getAll().includes(query)) patch(query); });
      } else patch(query);
      if (event.type === "observerAdded" || event.type === "updated") refresh();
    });
    refresh();
  }
  function dispose() {
    disposed = true;
    unsubscribe?.();
    clearTimeout(deadline);
    clearInterval(interval);
    document.removeEventListener("visibilitychange", refresh);
    clearDetails();
    for (const query of owned.keys()) restore(query);
    scope.__miwuProviderUsage?.remoteLimits([]);
    delete scope.__miwuRemoteDirectory;
  }
  const interval = setInterval(refresh, 5000);
  document.addEventListener("visibilitychange", refresh);
  scope.__miwuRemoteDirectory = { scan, receive, receiveDetail, dispose };
  scope.__miwuProviderUsage?.rescan();
}
