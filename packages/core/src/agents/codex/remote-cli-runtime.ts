// Shared by the managed App window and the generated standalone middleware.
export async function codexRemoteToken(url: string, authFile: string, fs: typeof import("node:fs"),
  path: typeof import("node:path"), os: typeof import("node:os")) {
  if (!authFile) return undefined;
  const file = authFile.startsWith("~/") ? path.join(os.homedir(), authFile.slice(2)) : authFile;
  if (!path.isAbsolute(file)) throw Error();
  const stat = await fs.promises.stat(file);
  if (!stat.isFile() || stat.size > 16384) throw Error();
  const auth = JSON.parse(await fs.promises.readFile(file, "utf8"));
  // An edited profile must never send the token to a different endpoint.
  if (auth?.url !== url || typeof auth.token !== "string" || !/^[\x21-\x7e]{1,8192}$/.test(auth.token)) throw Error();
  return auth.token as string;
}

export type PrivatePluginTarget = { remoteMarketplaceName: string; pluginName: string };

// The list filter and the marketplace identifier differ for shared plugins.
// Both readers use the same validation, including when embedded in the CLI.
export function privatePluginTools() {
  type Json = Record<string, unknown>;
  function object(value: unknown): value is Json {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function market(value: unknown) {
    if (value === "shared-with-me") return "workspace-shared-with-me";
    if (value === "workspace-shared-with-me" || value === "workspace-directory" || value === "created-by-me-remote") return value;
  }
  function serviceId(value: unknown): string | undefined {
    return typeof value === "string" && /^(?:plugins_[0-9a-f]{32}|(?:plugins~)?Plugin_[0-9a-f]{32}|plugin_[A-Za-z0-9][A-Za-z0-9_-]{0,247})$/.test(value)
      ? value : undefined;
  }
  function target(remoteMarketplaceName: unknown, pluginName: unknown): PrivatePluginTarget | undefined {
    const name = market(remoteMarketplaceName);
    if (!name ||
        typeof pluginName !== "string" || !pluginName.trim() || pluginName.length > 256 ||
        /[\\/\x00-\x1f\x7f]/.test(pluginName) || /^\.+$/.test(pluginName)) return;
    return { remoteMarketplaceName: name, pluginName };
  }
  function text(value: unknown, size = 160) {
    return typeof value === "string" ? value.trim().slice(0, size) || null : null;
  }
  function entries(value: unknown): Json[] {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > 512 || !value.every(object)) throw Error();
    return value;
  }
  function detail(result: unknown, request: PrivatePluginTarget) {
    const value = object(result) && result.plugin;
    if (!object(value) || !object(value.summary) ||
        !market(value.marketplaceName) || market(value.marketplaceName) !== market(request.remoteMarketplaceName)) throw Error();
    const id = value.summary.remotePluginId ?? (object(value.summary.shareContext) ? value.summary.shareContext.remotePluginId : undefined);
    // The desktop uses the remote service ID for cloud plugins. An old CLI
    // may instead use the plugin slug. Never accept a conflicting service ID.
    if (serviceId(request.pluginName) && id != null ? id !== request.pluginName : value.summary.name !== request.pluginName) throw Error();
    const info = value.summary.interface;
    const servers = Array.isArray(value.mcpServers) ? value.mcpServers.slice(0, 512) : [];
    return {
      marketplaceName: request.remoteMarketplaceName, marketplacePath: null, summary: value.summary,
      description: text(value.description, 8192) ?? (object(info) ? text(info.longDescription, 8192) : null),
      skills: entries(value.skills).map(item => ({
        name: text(item.name), description: text(item.description, 512) ?? "", shortDescription: text(item.shortDescription),
        path: null, interface: null, enabled: false
      })).filter(item => item.name),
      apps: entries(value.apps).map(item => ({
        id: text(item.id), name: text(item.name), description: text(item.description, 512), category: text(item.category), installUrl: null
      })).filter(item => item.name),
      mcpServers: servers.map(item => text(item)).filter((name): name is string => !!name),
      shareUrl: null, onboardingSkill: null, hooks: [], appTemplates: [], scheduledTasks: null
    };
  }
  return { market, target, serviceId, detail };
}

// This factory is embedded in the standalone Node middleware. Keep dependencies
// outside its closure and pass them explicitly (no node_modules next to the shim).
type NativeReaderOptions = {
  url: string;
  markets: Set<string>;
  plugins: ReturnType<typeof privatePluginTools>;
  timeoutMs: number;
  authorization: () => Promise<string | undefined>;
  log: (event: string, fields: Record<string, unknown>) => void;
};

export function createNativeCodexReader({ url, markets, plugins, timeoutMs, authorization, log }: NativeReaderOptions) {
  type Json = Record<string, unknown>;
  type Read = { method: string; params: Json };
  type Pending = { read: Read; complete: (result?: Json) => void; timer: ReturnType<typeof setTimeout> };
  type Connection = { socket?: WebSocket; ready: boolean; pending: Map<number, Pending> };

  function object(value: unknown): value is Json {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function select(message: Json): Read | undefined {
    const { method, params } = message;
    if (message.type != null || "result" in message || "error" in message ||
        (typeof message.id !== "string" && typeof message.id !== "number")) return;
    if (params != null && !object(params)) return;
    const p = params ?? {};
    // This App also uses the same method to poll a thread's model provider.
    // Those reads have a different result contract and must stay local.
    if (p.threadId != null || p.providerId != null || p.modelProvider != null) return;
    if (method === "account/rateLimits/read" && !p.excludeResetCreditDetails) return { method, params: {} };
    if (method === "plugin/share/list") return { method, params: {} };
    if (method === "plugin/read" && p.marketplacePath == null) {
      const target = plugins.target(p.remoteMarketplaceName, p.pluginName);
      if (target) return { method, params: target };
    }
    if (method === "plugin/search" && p.marketplacePath == null && (p.scope === "personal" || p.scope === "workspace")) {
      const { scope, searchTerm, cursor, limit } = p;
      if (typeof searchTerm !== "string" || !searchTerm.trim() || searchTerm.length > 512 || /[\x00-\x1f]/.test(searchTerm) ||
          (cursor != null && (typeof cursor !== "string" || cursor.length > 4096)) ||
          (limit != null && (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 200))) return;
      return { method, params: { scope, searchTerm, cursor, limit } };
    }
    const kinds = p.marketplaceKinds;
    if (method === "plugin/list" && Array.isArray(kinds) && kinds.length > 0 &&
        kinds.every(kind => typeof kind === "string" && markets.has(kind))) {
      // Never forward the caller's cwds or other host-specific parameters.
      return { method, params: { marketplaceKinds: [...new Set(kinds)], ...(p.forceRefetch === true ? { forceRefetch: true } : {}) } };
    }
  }

  function pick(value: Json, fields: string[]): Json {
    // A malformed metadata field must not smuggle nested paths or actions.
    return Object.fromEntries(fields.filter(key => {
      const item = value[key];
      return item === null || ["string", "number", "boolean"].includes(typeof item) ||
        (Array.isArray(item) && item.every(entry => typeof entry === "string"));
    }).map(key => [key, value[key]]));
  }

  function bucket(value: unknown) {
    if (!object(value) || !["primary", "secondary", "credits", "individualLimit"].some(key => key in value)) throw Error();
    const result = pick(value, ["limitId", "limitName", "normalModelSlug", "planType", "rateLimitReachedType", "spendControlReached"]);
    for (const field of ["primary", "secondary"]) {
      const window = value[field];
      if (window == null) { result[field] = null; continue; }
      if (!object(window) || typeof window.usedPercent !== "number" || !Number.isFinite(window.usedPercent) || window.usedPercent < 0) throw Error();
      result[field] = pick(window, ["usedPercent", "windowDurationMins", "resetsAt"]);
    }
    result.credits = object(value.credits) ? pick(value.credits, ["hasCredits", "unlimited", "balance"]) : null;
    result.individualLimit = object(value.individualLimit)
      ? pick(value.individualLimit, ["unit", "limit", "used", "remainingPercent", "resetsAt"]) : null;
    return result;
  }

  function plugin(value: unknown) {
    if (!object(value) || typeof value.name !== "string" || !value.name || typeof value.id !== "string") throw Error();
    const info = value.interface;
    return {
      ...pick(value, ["id", "name", "remotePluginId", "version", "availability", "disabledReason",
        "mustShowInstallationInterstitial", "authPolicy", "eligiblePlanTypes", "keywords"]),
      installPolicy: "NOT_AVAILABLE", installPolicySource: null,
      // Never treat a remote package, icon or installation as a local file.
      source: { type: "remote" }, installed: false, enabled: false, installedAt: null, localVersion: null,
      shareContext: object(value.shareContext) ? {
        ...pick(value.shareContext, ["remotePluginId", "remoteVersion", "discoverability", "creatorName"]),
        creatorAccountUserId: null, sharePrincipals: null, shareUrl: null, canPublishToWorkspace: false
      } : null,
      interface: object(info) ? {
        ...pick(info, ["displayName", "shortDescription", "longDescription", "developerName", "category", "capabilities",
          "brandColor", "defaultPrompt"]),
        composerIcon: null, logo: null, logoDark: null, screenshots: [], screenshotUrls: [],
        composerIconUrl: null, logoUrl: null, logoUrlDark: null, websiteUrl: null, privacyPolicyUrl: null, termsOfServiceUrl: null
      } : null
    };
  }

  function decode({ method, params }: Read, result: unknown): Json {
    if (!object(result)) throw Error();
    if (method === "account/rateLimits/read") {
      const byId = result.rateLimitsByLimitId;
      if (byId != null && !object(byId)) throw Error();
      return {
        rateLimits: bucket(result.rateLimits),
        rateLimitsByLimitId: byId ? Object.fromEntries(Object.entries(byId).map(([id, value]) => [id, bucket(value)])) : null,
        ordinaryUsageAllowed: typeof result.ordinaryUsageAllowed === "boolean" ? result.ordinaryUsageAllowed : null,
        accountId: typeof result.accountId === "string" ? result.accountId : null,
        // Reset credits are actionable against the local identity. Never advertise remote ones.
        rateLimitResetCredits: null, rateLimitUpsell: null
      };
    }
    if (method === "plugin/share/list") {
      if (!Array.isArray(result.data) || result.data.length > 2000) throw Error();
      return { data: result.data.map(item => ({ plugin: plugin(item?.plugin), localPluginPath: null })) };
    }
    if (method === "plugin/read") {
      const detail = plugins.detail(result, params as PrivatePluginTarget);
      return { plugin: { ...detail, summary: plugin(detail.summary) } };
    }
    if (method === "plugin/search") {
      const cursor = result.nextCursor;
      if (!Array.isArray(result.data) || result.data.length > 2000 ||
          (cursor != null && (typeof cursor !== "string" || cursor.length > 4096))) throw Error();
      const data = result.data.map(entry => {
        if (!object(entry) || !plugins.market(entry.marketplaceName) || entry.marketplacePath != null) throw Error();
        return { marketplaceName: entry.marketplaceName, marketplacePath: null, plugin: plugin(entry.plugin) };
      });
      return { data, nextCursor: cursor ?? null };
    }
    if (!Array.isArray(result.marketplaces) || result.marketplaces.length > 64 ||
        (result.marketplaceLoadErrors != null && (!Array.isArray(result.marketplaceLoadErrors) || result.marketplaceLoadErrors.length))) throw Error();
    let count = 0;
    const marketplaces = result.marketplaces.map(m => {
      if (!object(m) || typeof m.name !== "string" || !Array.isArray(m.plugins) || (count += m.plugins.length) > 2000) throw Error();
      return { name: m.name, path: null, interface: object(m.interface) ? pick(m.interface, ["displayName"]) : null,
        plugins: m.plugins.map(plugin) };
    });
    const featured = Array.isArray(result.featuredPluginIds) ? result.featuredPluginIds.filter(id => typeof id === "string") : [];
    return { marketplaces, marketplaceLoadErrors: [], featuredPluginIds: featured };
  }

  let current: Connection | undefined;
  let nextId = 1;
  let retryAfter = 0;
  let drained: (() => void) | undefined;

  function close(connection: Connection, failed = false) {
    if (connection !== current) return;
    current = undefined;
    if (failed) retryAfter = Date.now() + 5000;
    try { connection.socket?.close(); } catch { /* already gone */ }
    for (const entry of connection.pending.values()) {
      clearTimeout(entry.timer);
      entry.complete();
    }
    connection.pending.clear();
    drained?.();
  }

  function send(connection: Connection, message: Json) {
    try {
      if (connection.socket?.readyState !== WebSocket.OPEN) return close(connection, true);
      connection.socket.send(JSON.stringify(message));
    } catch {
      close(connection, true);
    }
  }

  function receive(connection: Connection, raw: unknown) {
    if (current !== connection) return;
    if (typeof raw !== "string" || raw.length > 4 * 1024 * 1024) return close(connection, true);
    let message: unknown;
    try { message = JSON.parse(raw); } catch { return close(connection, true); }
    if (!object(message)) return close(connection, true);
    // Never relay notifications, approvals, server requests or account changes.
    if ("method" in message) return;
    if (!connection.ready) {
      if (message.id !== 0 || message.error || !object(message.result)) return close(connection, true);
      connection.ready = true;
      send(connection, { method: "initialized", params: {} });
      for (const [id, item] of connection.pending) send(connection, { id, ...item.read });
      return;
    }
    const id = message.id;
    if (typeof id !== "number") return;
    const item = connection.pending.get(id);
    if (!item) return;
    connection.pending.delete(id);
    clearTimeout(item.timer);
    let data: Json | undefined;
    if (!message.error) {
      try { data = decode(item.read, message.result); } catch { /* malformed reply, use local path */ }
    }
    item.complete(data);
    if (!connection.pending.size) close(connection);
  }

  async function connect(connection: Connection) {
    try {
      const token = await authorization();
      if (connection !== current) return;
      // Node's built-in WebSocket accepts Undici WebSocketInit, including headers.
      const options = token ? { headers: { Authorization: "Bearer " + token } } : undefined;
      const ws = new WebSocket(url, options as unknown as string[] | undefined);
      connection.socket = ws;
      ws.onclose = ws.onerror = () => close(connection, true);
      ws.onmessage = event => receive(connection, event.data);
      ws.onopen = () => {
        if (current === connection) send(connection, { id: 0, method: "initialize", params: {
          clientInfo: { name: "miwu_remote_reader", version: "1.0.0" }, capabilities: { experimentalApi: true }
        } });
      };
    } catch {
      close(connection, true);
    }
  }

  return {
    forward(line: string, complete: (reply?: Json) => void) {
      if (Date.now() < retryAfter || (current && current.pending.size >= 32)) return false;
      let request: unknown;
      try { request = JSON.parse(line); } catch { return false; }
      if (!object(request)) return false;
      const read = select(request);
      if (!read) return false;
      const originalId = request.id;
      const id = nextId++;
      const connection: Connection = current ?? { pending: new Map(), ready: false };
      const timer = setTimeout(() => {
        if (current !== connection) return;
        const expired = connection.pending.get(id);
        if (!expired) return;
        connection.pending.delete(id);
        retryAfter = Date.now() + 5000;
        expired.complete();
        // Later requests on this socket still have their own deadlines.
        if (!connection.pending.size) close(connection);
      }, timeoutMs);
      connection.pending.set(id, { read, timer, complete(result) {
        log(result ? "codex_remote_read" : "codex_remote_fallback", { method: read.method });
        complete(result ? { id: originalId, result } : undefined);
      } });
      if (!current) {
        current = connection;
        void connect(connection);
      } else if (connection.ready) send(connection, { id, ...read });
      return true;
    },
    drain(callback: () => void) {
      if (current) drained = callback;
      else callback();
    },
    stop() {
      if (!current) return;
      for (const item of current.pending.values()) clearTimeout(item.timer);
      current.pending.clear();
      close(current);
    }
  };
}
