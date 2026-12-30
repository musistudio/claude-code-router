import { WebSocket } from "ws";
import {
  codexRemoteCliUrl, privateCodexMarkets,
  type CodexRemoteError, type CodexRemoteLimit, type CodexRemoteMarket, type CodexRemotePluginDetail,
  type CodexRemoteQuery, type CodexRemoteResult, type CodexRemoteSnapshot
} from "@miwu/core/contracts/codex-remote";
import { privatePluginTools, type PrivatePluginTarget } from "@miwu/core/agents/codex/remote-cli-runtime";

type Reply = CodexRemoteResult<unknown>;
type Snapshot = CodexRemoteResult<CodexRemoteSnapshot>;
type RegisterDetail = (target: PrivatePluginTarget) => number;
const plugins = privatePluginTools();

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function label(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim().slice(0, 160) || undefined : undefined;
}

function rpcFailure(error: unknown): CodexRemoteError {
  if (!record(error)) return "protocol";
  if (error.code === -32601) return "unsupported";
  // Codex also uses invalid-request (-32600) for missing account authentication.
  if (typeof error.message === "string" && /(?:codex account|chatgpt) authentication required/i.test(error.message)) {
    return "loginRequired";
  }
  return "rejected";
}

function readLimits(reply: Reply): CodexRemoteResult<CodexRemoteLimit[]> {
  if ("error" in reply) return reply;
  const result = reply.data;
  if (!record(result)) return { error: "protocol" };
  const buckets = record(result.rateLimitsByLimitId) ? Object.entries(result.rateLimitsByLimitId) : [];
  if (!buckets.length && record(result.rateLimits)) buckets.push(["codex", result.rateLimits]);
  if (!buckets.length) return { error: "protocol" };
  const data: CodexRemoteLimit[] = [];
  for (const [id, bucket] of buckets.slice(0, 64)) {
    if (!record(bucket)) return { error: "protocol" };
    const windows: CodexRemoteLimit["windows"] = [];
    for (const window of [bucket.primary, bucket.secondary]) {
      if (window == null) continue;
      if (!record(window) || typeof window.usedPercent !== "number" || !Number.isFinite(window.usedPercent) || window.usedPercent < 0) {
        return { error: "protocol" };
      }
      const { resetsAt, windowDurationMins } = window;
      windows.push({
        usedPercent: window.usedPercent,
        minutes: typeof windowDurationMins === "number" && Number.isSafeInteger(windowDurationMins) && windowDurationMins > 0 ? windowDurationMins : undefined,
        resetsAt: typeof resetsAt === "number" && resetsAt > 0 && resetsAt < 8.64e12 ? resetsAt : undefined
      });
    }
    const credits = record(bucket.credits) ? bucket.credits : undefined;
    data.push({
      id: label(bucket.limitId) ?? id.slice(0, 160),
      name: label(bucket.limitName) ?? label(bucket.limitId) ?? id.slice(0, 160),
      windows, balance: label(credits?.balance), unlimited: credits?.unlimited === true
    });
  }
  return { data };
}

function readPlugins(reply: Reply, market: CodexRemoteMarket, register?: RegisterDetail): CodexRemoteSnapshot["catalogs"][number]["plugins"] {
  if ("error" in reply) return reply;
  const result = reply.data;
  if (!record(result)) return { error: "protocol" };
  let items: { item: unknown; marketplace: unknown }[];
  if (market === "shares") {
    if (!Array.isArray(result.data)) return { error: "protocol" };
    items = result.data.map(entry => {
      const item = record(entry) ? entry.plugin : null;
      const marketplace = record(item) && typeof item.id === "string" ? item.id.split("@").at(-1) : undefined;
      return { item, marketplace };
    });
  } else {
    if (Array.isArray(result.marketplaceLoadErrors) && result.marketplaceLoadErrors.length) return { error: "rejected" };
    if (!Array.isArray(result.marketplaces)) return { error: "protocol" };
    items = [];
    for (const m of result.marketplaces) {
      if (!record(m) || !Array.isArray(m.plugins) || items.length + m.plugins.length > 2000) return { error: "protocol" };
      for (const item of m.plugins) items.push({ item, marketplace: m.name ?? plugins.market(market) });
    }
  }
  // Bound rendering work even for unusually small entries in a large frame.
  if (items.length > 2000) return { error: "protocol" };
  // Only display metadata crosses the bridge. Local paths, sharing principals,
  // install state and remote account identifiers stay out of the renderer.
  const data = [];
  for (const { item, marketplace } of items) {
    if (!record(item)) return { error: "protocol" };
    const info = record(item.interface) ? item.interface : undefined;
    const name = label(info?.displayName) ?? label(item.name);
    if (!name) return { error: "protocol" };
    const rawId = item.remotePluginId ?? (record(item.shareContext) ? item.shareContext.remotePluginId : undefined);
    const remotePluginId = plugins.serviceId(rawId) ?? plugins.serviceId(item.id);
    const source = plugins.target(marketplace, item.name);
    const target = source && (market === "shares" || plugins.market(market) === source.remoteMarketplaceName) ? source : undefined;
    const native = register && target && remotePluginId && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,247}$/.test(target.pluginName) ? {
      pluginName: target.pluginName, remotePluginId, marketplace: target.remoteMarketplaceName,
      disabled: item.availability === "DISABLED_BY_ADMIN" || item.disabledReason != null
    } : undefined;
    data.push({
      name, version: label(item.version), summary: label(info?.shortDescription) ?? label(info?.longDescription),
      developer: label(info?.developerName), category: label(info?.category),
      native, detailRef: target ? register?.({ ...target, pluginName: native?.remotePluginId ?? target.pluginName }) : undefined
    });
  }
  return { data };
}

// A new connection per snapshot refresh. This is never on the profile launch,
// local app-server, model routing or approval path. No arbitrary RPC proxy.
export async function queryCodexRemoteCli(input: unknown, timeoutMs = 7000, register?: RegisterDetail, scope: "all" | "limits" | "plugins" = "all"): Promise<Snapshot> {
  const markets = scope === "limits" ? [] : scope === "plugins" ? privateCodexMarkets : [...privateCodexMarkets, "shares" as const];
  const result = await readBatch(input, timeoutMs, [
    ...(scope === "plugins" ? [] : [{ method: "account/rateLimits/read", params: {} }]),
    ...markets.map(kind => kind === "shares" ? { method: "plugin/share/list", params: {} }
      : { method: "plugin/list", params: { marketplaceKinds: [kind] } })
  ]);
  if ("error" in result) return result;
  const offset = scope === "plugins" ? 0 : 1;
  return { data: {
    limits: offset ? readLimits(result.data[0]) : { data: [] },
    catalogs: markets.map((market, i) => ({ market, plugins: readPlugins(result.data[i + offset], market, register) }))
  } };
}

export async function queryCodexRemotePlugin(input: CodexRemoteQuery, target: PrivatePluginTarget, timeoutMs: number):
Promise<CodexRemoteResult<CodexRemotePluginDetail>> {
  const params = plugins.target(target.remoteMarketplaceName, target.pluginName);
  if (!params) return { error: "invalid" };
  const batch = await readBatch(input, timeoutMs, [{ method: "plugin/read", params }]);
  if ("error" in batch) return batch;
  const [reply] = batch.data;
  if ("error" in reply) return reply;
  try {
    const detail = plugins.detail(reply.data, params);
    return { data: {
      description: detail.description ?? undefined, skills: detail.skills.map(skill => skill.name!),
      apps: detail.apps.map(app => app.name!), mcpServers: detail.mcpServers
    } };
  } catch { return { error: "protocol" }; }
}

async function readBatch(input: unknown, timeoutMs: number, requests: { method: string; params: object }[]): Promise<CodexRemoteResult<Reply[]>> {
  if (!record(input)) return { error: "invalid" };
  const url = codexRemoteCliUrl(input.url);
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!url || (input.token != null && typeof input.token !== "string") ||
      token.length > 8192 || /[^\x21-\x7e]/.test(token)) return { error: "invalid" };

  let socket: WebSocket;
  try {
    socket = new WebSocket(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      followRedirects: false, perMessageDeflate: false, maxPayload: 4 * 1024 * 1024
    });
  } catch {
    return { error: "invalid" };
  }

  return new Promise(resolve => {
    let initialized = false;
    let done = false;
    const replies = new Map<number, Reply>();
    const timer = setTimeout(() => finish("timeout"), timeoutMs);
    function finish(failure?: CodexRemoteError) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.terminate();
      if (failure && !replies.size) return resolve({ error: failure });
      const reply = (id: number): Reply => replies.get(id) ?? { error: failure ?? "protocol" };
      resolve({ data: requests.map((_, i) => reply(i + 1)) });
    }
    function send(message: object) {
      if (done) return;
      if (socket.readyState !== WebSocket.OPEN) return finish("unavailable");
      socket.send(JSON.stringify(message), error => { if (error) finish("unavailable"); });
    }
    socket.on("error", () => finish("unavailable"));
    socket.once("close", () => finish("unavailable"));
    socket.once("unexpected-response", (_request, response) => {
      finish(response.statusCode === 401 || response.statusCode === 403 ? "unauthorized" : "unavailable");
      response.destroy();
    });
    socket.once("open", () => send({
      id: 0, method: "initialize",
      params: { clientInfo: { name: "miwu_remote_reader", version: "1.0.0" }, capabilities: { experimentalApi: true } }
    }));
    socket.on("message", (raw, binary) => {
      if (done) return;
      if (binary) return finish("protocol");
      let msg: unknown;
      try { msg = JSON.parse(raw.toString()); } catch { return finish("protocol"); }
      if (!record(msg)) return finish("protocol");
      // Ignore notifications and unsolicited server requests, even with a matching ID.
      if ("method" in msg) return;
      if (!initialized) {
        if (msg.id !== 0 || !record(msg.result) || msg.error) return finish("protocol");
        initialized = true;
        send({ method: "initialized", params: {} });
        requests.forEach((request, i) => send({ ...request, id: i + 1 }));
        return;
      }
      const id = msg.id;
      if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > requests.length || replies.has(id)) return;
      replies.set(id, msg.error ? { error: rpcFailure(msg.error) } : { data: msg.result });
      if (replies.size === requests.length) finish();
    });
  });
}
