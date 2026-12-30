import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { AccountProxyAssignment, AccountProxyChange, AccountProxySettings, SchedulerAccountRequest, SchedulerVendor } from "@miwu/core/contracts/app";
import { runSqliteTransaction } from "@miwu/core/storage/sqlite-native";
import { db, hasAccountDatabase, poolGroups } from "./database";

type Node = { id: string; url: string; ip?: string; verify?: boolean; exclusive?: boolean };
type Pool = { id: string; name: string; nodes: Node[] };
type Settings = { revision: number; pools: Pool[]; bindings: AccountProxySettings["bindings"] };

// Quota scans resolve many accounts at once. Check the revision across
// processes without copying and decoding every stored URL for every account.
let cached: Settings | undefined;
function read(): Settings {
  const row = hasAccountDatabase() && db().prepare(
    "SELECT revision, CASE WHEN revision != ? THEN settings END AS settings FROM proxy_settings WHERE id=1"
  ).get(cached?.revision ?? -1);
  if (!row) return { revision: 0, pools: [], bindings: {} };
  if (cached && row.revision === cached.revision) return cached;
  cached = { ...JSON.parse(String(row.settings)), revision: Number(row.revision) };
  return cached!;
}

// The renderer can replace a URL, but never reads back its userinfo.
function view({ revision, pools, bindings }: Settings): AccountProxySettings {
  return { revision, bindings: { ...bindings }, pools: pools.map(({ id, name, nodes }) => ({
    id, name, nodes: nodes.map(node => {
      const url = new URL(node.url);
      return { id: node.id, ip: node.ip, ...(node.verify && { verify: true }), ...(node.exclusive && { exclusive: true }),
        address: url.origin, authenticated: !!(url.username || url.password) };
    })
  })) };
}

export function proxySettings() { return view(read()); }

export function assignedNode(id: string) {
  const node = read().pools.flatMap(pool => pool.nodes).find(node => node.id === id);
  if (!node) throw Error("proxy_changed");
  return node.url;
}

function parseUrl(value: unknown): string {
  try {
    if (typeof value !== "string" || value.length > 2048) throw Error();
    const text = value.trim();
    const explicit = /^https?:\/\//i.test(text);
    if (!text || /[\s\\?#]/.test(text) || (!explicit && !/:\d+\/?$/.test(text))) throw Error();
    const authority = explicit ? text.slice(text.indexOf("//") + 2) : text;
    if (!/^[^/]+\/?$/.test(authority)) throw Error();
    const url = new URL(explicit ? text : "http://" + text);
    if (!url.hostname || url.port === "0" || (!url.username && url.password)) throw Error();
    if (/[\x00-\x1f\x7f]/.test(decodeURIComponent(url.username + url.password))) throw Error();
    return url.href;
  } catch { throw Error("invalid_proxy_url"); }
}

// Explicit editor action or opt-in verification only. Never send account headers or query a URL
// supplied by the renderer as the destination. Draft results require a save.
export async function checkProxyExit(request: Extract<SchedulerAccountRequest, { action: "proxy-check" }>,
  fetchIp: typeof import("../proxy/system-proxy-fetch").fetchWithAccountProxy) {
  const settings = read();
  if (request.revision !== settings.revision) throw Error("proxy_changed");
  const saved = settings.pools.flatMap(p => p.nodes).find(n => n.id === request.nodeId);
  const url = request.url === undefined && saved ? saved.url : parseUrl(request.url);
  try {
    const response = await fetchIp("https://www.cloudflare.com/cdn-cgi/trace", { redirect: "error", signal: AbortSignal.timeout(8000) }, url);
    const reader = response.body?.getReader();
    if (!reader) throw Error();
    try {
      if (!response.ok) throw Error();
      let trace = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (trace.length + value.byteLength > 8192) throw Error();
        trace += Buffer.from(value).toString("latin1");
      }
      const fields = trace.split(/\r?\n/).filter(line => line.startsWith("ip="));
      const ip = fields[0]?.slice(3).trim();
      if (fields.length !== 1 || !ip || !isIP(ip)) throw Error();
      return ip;
    } finally { await reader.cancel(); }
  } catch { throw Error("proxy_check_failed"); }
}

function savePool(change: Extract<AccountProxyChange, { action: "proxy-save" }>, settings: Settings) {
  const old = settings.pools.find(p => p.id === change.id);
  if (change.id !== undefined && !old) throw Error("proxy_changed");
  const name = typeof change.name === "string" ? change.name.trim() : "";
  if (!name || name.length > 64 || /[\x00-\x1f\x7f]/.test(name) ||
      settings.pools.some(p => p !== old && p.name.toLowerCase() === name.toLowerCase())) throw Error("invalid_proxy_name");
  if (!Array.isArray(change.nodes) || !change.nodes.length || change.nodes.length > 256 || (!old && settings.pools.length >= 32))
    throw Error("invalid_proxy_size");
  const seen = new Set<string>();
  const nodes = Array.from(change.nodes, item => {
    const previous = old?.nodes.find(n => n.id === item?.id);
    if (!item || (item.id !== undefined && !previous)) throw Error("proxy_changed");
    const id = previous?.id ?? randomUUID();
    const url = item.url === undefined && previous ? previous.url : parseUrl(item.url);
    if (seen.has(id) || seen.has(url)) throw Error("duplicate_proxy");
    seen.add(id);
    seen.add(url);
    if (item.ip !== undefined && (typeof item.ip !== "string" || !isIP(item.ip.trim()))) throw Error("invalid_proxy_ip");
    if (item.verify !== undefined && (typeof item.verify !== "boolean" || item.verify && !item.ip)) throw Error("invalid_proxy_ip");
    if (item.exclusive !== undefined && typeof item.exclusive !== "boolean") throw Error("proxy_changed");
    if (item.exclusive && !previous?.exclusive)
      db().prepare("DELETE FROM proxy_assignments WHERE node=? AND pinned=0").run(id);
    return { id, url, ip: item.ip?.trim(), ...(item.verify && { verify: true }), ...(item.exclusive && { exclusive: true }) };
  });
  if (old) {
    for (const node of old.nodes) if (!seen.has(node.id))
      db().prepare("DELETE FROM proxy_assignments WHERE node=?").run(node.id);
    Object.assign(old, { name, nodes });
  } else {
    const id = randomUUID();
    settings.pools.push({ id, name, nodes });
    bind(settings, change.vendor, id);
  }
}

function bind(settings: Settings, vendor: SchedulerVendor, id: string | null) {
  if (id !== null && !settings.pools.some(p => p.id === id)) throw Error("proxy_changed");
  if (settings.bindings[vendor] === id) return;
  db().prepare("DELETE FROM proxy_assignments WHERE vendor=?").run(vendor);
  if (id === null) delete settings.bindings[vendor];
  else settings.bindings[vendor] = id;
}

// Called under the same SQLite write lock for both group and native changes.
// Exclusive nodes are manual-only. A credential can reuse its node across profiles.
export function checkNodeOwners(groups = poolGroups().groups, settings = read()) {
  const nodes = new Map(settings.pools.flatMap(pool => pool.nodes.map(node => [node.id, node] as const)));
  const owners = new Map<string, string>();
  function claim(node: string, subject: string) {
    if (!nodes.has(node)) throw Error("proxy_in_use");
    if (!nodes.get(node)?.exclusive) return;
    if (owners.has(node) && owners.get(node) !== subject) throw Error("proxy_exclusive");
    owners.set(node, subject);
  }
  for (const group of groups) for (const [subject, node] of Object.entries(group.exits ?? {})) claim(node, subject);
  for (const row of db().prepare("SELECT node, subject FROM proxy_assignments WHERE pinned=1").all())
    claim(String(row.node), String(row.subject));
}

export function changeProxy(change: AccountProxyChange, subject?: string) {
  const sql = db();
  return runSqliteTransaction(sql, () => {
    const settings = structuredClone(read());
    const { vendor } = change;
    if (settings.revision !== change.revision) throw Error("proxy_changed");
    switch (change.action) {
      case "proxy-save": savePool(change, settings); break;
      case "proxy-bind": bind(settings, vendor, change.poolId); break;
      case "proxy-delete":
        if (!settings.pools.some(p => p.id === change.id)) throw Error("proxy_changed");
        if (Object.values(settings.bindings).includes(change.id)) throw Error("proxy_in_use");
        settings.pools = settings.pools.filter(p => p.id !== change.id);
        break;
      case "proxy-assign": {
        const pool = settings.pools.find(p => p.id === settings.bindings[vendor]);
        if (!subject || !pool || (change.nodeId !== null && !pool.nodes.some(n => n.id === change.nodeId))) throw Error("proxy_changed");
        if (change.nodeId === null) sql.prepare("DELETE FROM proxy_assignments WHERE vendor=? AND subject=?").run(vendor, subject);
        else sql.prepare("INSERT OR REPLACE INTO proxy_assignments VALUES(?,?,?,1)").run(vendor, subject, change.nodeId);
        break;
      }
    }
    checkNodeOwners(undefined, settings);
    const { pools, bindings } = settings;
    sql.prepare("INSERT OR REPLACE INTO proxy_settings VALUES(1,?,?)").run(++settings.revision, JSON.stringify({ pools, bindings }));
    // Invalidate a pending quota comparison that used the old exits.
    sql.prepare("UPDATE auto_switch SET generation=?").run(randomUUID());
    return view(settings);
  }, "immediate");
}

// Allocate once per identity, across the folder and browser lists. Serialize first
// use across processes so equally empty exits fill up before any one is reused.
export function accountProxy(vendor: SchedulerVendor, subject: string) {
  function lookup(allocate: boolean): { url: string; assignment: AccountProxyAssignment } | undefined {
    const settings = read();
    const id = settings.bindings[vendor];
    if (!id) return;
    const pool = settings.pools.find(p => p.id === id);
    if (!pool?.nodes.length) throw Error("proxy_changed");
    const sql = db();
    const row = sql.prepare("SELECT node, pinned FROM proxy_assignments WHERE vendor=? AND subject=?").get(vendor, subject);
    let node = pool.nodes.find(n => n.id === row?.node);
    if (!node) {
      if (!allocate) return runSqliteTransaction(sql, () => lookup(true), "immediate");
      const counts = new Map(sql.prepare("SELECT node, count(*) AS n FROM proxy_assignments GROUP BY node").all()
        .map(r => [r.node, Number(r.n)]));
      const shared = pool.nodes.filter(n => !n.exclusive);
      if (!shared.length) throw Error("proxy_assignment_required");
      node = shared.reduce((a, b) => (counts.get(a.id) ?? 0) <= (counts.get(b.id) ?? 0) ? a : b);
      sql.prepare("INSERT OR REPLACE INTO proxy_assignments VALUES(?,?,?,0)").run(vendor, subject, node.id);
    }
    return { url: node.url, assignment: { nodeId: node.id, pinned: !!row?.pinned } };
  }
  return lookup(false);
}

// Keep the assignment control accessible when every node requires an explicit pin.
// Traffic uses accountProxy directly and must stop in that case.
export function displayProxy(vendor: SchedulerVendor, subject: string) {
  try { return accountProxy(vendor, subject); }
  catch (error) {
    if (!(error instanceof Error && error.message === "proxy_assignment_required")) throw error;
  }
}

export function proxyEnvironment(url?: string): Record<string, string> {
  if (!url) return {};
  const local = "localhost,127.0.0.1,::1";
  return { HTTPS_PROXY: url, HTTP_PROXY: url, ALL_PROXY: url, NO_PROXY: local,
    https_proxy: url, http_proxy: url, all_proxy: url, no_proxy: local };
}

export function hasProxyPool(vendor: SchedulerVendor) {
  return !!read().bindings[vendor];
}

// A new CLI login has no verified subject until authorization succeeds.
export function finishProxyLogin(vendor: SchedulerVendor, job: string, subject?: string) {
  if (!hasAccountDatabase()) return;
  const sql = db();
  runSqliteTransaction(sql, () => {
    if (subject) sql.prepare("UPDATE OR IGNORE proxy_assignments SET subject=? WHERE vendor=? AND subject=?")
      .run(subject, vendor, job);
    sql.prepare("DELETE FROM proxy_assignments WHERE vendor=? AND subject=?").run(vendor, job);
  }, "immediate");
}

const checks = new Map<string, { revision: number; until: number; ready: Promise<void> }>();
export async function verifyAccountExit(nodeId: string, url: string,
  fetchIp: typeof import("../proxy/system-proxy-fetch").fetchWithAccountProxy) {
  const { revision, pools } = read();
  const node = pools.flatMap(p => p.nodes).find(n => n.id === nodeId);
  if (!node || node.url !== url) throw Error("proxy_changed");
  if (!node.verify) return;
  const prev = checks.get(nodeId);
  if (prev?.revision === revision && prev.until > Date.now()) return prev.ready;
  const ready = checkProxyExit({ action: "proxy-check", revision, nodeId }, fetchIp).then(ip => {
    if (read().revision !== revision || ip !== node.ip) throw Error("proxy_exit_changed");
  });
  checks.set(nodeId, { revision, until: Date.now() + 60000, ready });
  try { await ready; }
  catch (error) {
    if (checks.get(nodeId)?.ready === ready) checks.delete(nodeId);
    throw error;
  }
}
