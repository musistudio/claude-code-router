import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATADIR } from "@miwu/core/config/constants";
import { parsePluginPages } from "./pages";
import { GATEWAY_PLUGIN_PERMISSION_IDS, GATEWAY_PLUGIN_SURFACE_IDS, type GatewayPluginAppConfig, type GatewayPluginPermission, type GatewayPluginSurface, type PluginDependency, type PluginCatalog, type PluginModulesRequest, type PluginMarketplaceEntry } from "@miwu/core/contracts/app";
import { fetchWithSystemProxy } from "@miwu/core/proxy/system-proxy-fetch";
import { newestFirst, pluginEngines, pluginHostVersion, pluginMetadata, recommendedRelease, supportsHost } from "./versions";

type Snapshot = {
  catalog: PluginCatalog;
  downloads: Map<string, string>;
};

const defaultMarketplaceUrl = "https://raw.githubusercontent.com/musistudio/miwu-extensions/main/marketplace/plugins.json";
const marketplaceCacheDir = path.join(DATADIR, "plugin-marketplace");
const marketplaceModuleCacheDir = path.join(marketplaceCacheDir, "modules");
function cacheFile(url: string) {
  const suffix = url === defaultMarketplaceUrl ? "" : "-" + createHash("sha256").update(url).digest("hex");
  return path.join(marketplaceCacheDir, "plugins" + suffix + ".json");
}

// Withdrawal is digest-specific. Disabled versions are blocked on the next
// start, including a rollback while offline. Local unpinned code stays local.
function revoked(value: unknown): Set<string> {
  const hashes = isRecord(value) && Array.isArray(value.revokedSha256) ? value.revokedSha256 : [];
  return new Set(hashes.map(h => normalizeSha256Integrity(readString(h))).filter((v): v is string => Boolean(v)));
}
export function assertPublishedDigest(hash: string) {
  const file = cacheFile(marketplaceUrl());
  if (existsSync(file) && revoked(JSON.parse(readFileSync(file, "utf8"))).has(hash)) {
    throw new Error("The publisher has withdrawn this extension build.");
  }
}
const marketplaceFetchTimeoutMs = 10_000;
const marketplaceCacheTtlMs = 5 * 60 * 1000;
const maxMarketplaceManifestBytes = 1024 * 1024;
const maxMarketplaceModuleBytes = 8 * 1024 * 1024;
const gatewayPluginPermissionIdSet = new Set<string>(GATEWAY_PLUGIN_PERMISSION_IDS);

let marketplaceCache: { url: string; expiresAt: number; snapshot: Snapshot } | undefined;
const pending = new Map<string, Promise<Snapshot>>();

function marketplaceUrl(): string {
  return process.env.MIWU_PLUGIN_MARKETPLACE_URL?.trim() || defaultMarketplaceUrl;
}

async function snapshot(refresh = false): Promise<Snapshot> {
  const url = marketplaceUrl();
  const request = pending.get(url);
  if (request) return request;
  if (!refresh && marketplaceCache?.url === url && marketplaceCache.expiresAt > Date.now()) return marketplaceCache.snapshot;
  const task = fetchCatalog(url).then(result => {
    marketplaceCache = { url, expiresAt: Date.now() + marketplaceCacheTtlMs, snapshot: result };
    return result;
  }).finally(() => pending.delete(url));
  pending.set(url, task);
  return task;
}

export async function getPluginCatalog(refresh = false): Promise<PluginCatalog> {
  return structuredClone((await snapshot(refresh)).catalog);
}

// Keep the original RPC contract for older clients expecting ready-to-use files.
export async function getPluginMarketplace(): Promise<PluginMarketplaceEntry[]> {
  const { catalog } = await snapshot();
  const result: PluginMarketplaceEntry[] = [];
  for (const id of new Set(catalog.entries.map(entry => entry.id))) {
    const entry = recommendedRelease(catalog.entries.filter(item => item.id === id));
    if (!entry) continue;
    try {
      const modules = [entry, ...entry.dependencies].flatMap(item => item.integrity && item.modulePath
        ? [{ id: item.id, integrity: item.integrity, modulePath: item.modulePath }] : []);
      if (modules.length) await preparePluginModules({ modules });
      result.push(entry);
    } catch (error) {
      console.warn(`[plugin-marketplace] Cannot prepare ${id}: ${formatError(error)}`);
    }
  }
  return structuredClone(result);
}

function writeCache(file: string, source: string) {
  ensureMarketplaceCacheDir();
  const temp = file + "." + randomUUID() + ".tmp";
  writeFileSync(temp, source, { encoding: "utf8", flag: "wx" });
  renameSync(temp, file);
}

async function fetchCatalog(url: string): Promise<Snapshot> {
  try {
    const source = await fetchText(url, maxMarketplaceManifestBytes);
    const result = normalizeMarketplaceManifest(JSON.parse(source), url, false);
    writeCache(cacheFile(url), source);
    return result;
  } catch (error) {
    console.warn(`[plugin-marketplace] Failed to fetch marketplace: ${formatError(error)}`);
    try {
      if (existsSync(cacheFile(url))) {
        return normalizeMarketplaceManifest(JSON.parse(readFileSync(cacheFile(url), "utf8")), url, true);
      }
    } catch (error) {
      console.warn(`[plugin-marketplace] Failed to read cached marketplace: ${formatError(error)}`);
    }
    return normalizeMarketplaceManifest([], url, true);
  }
}

type ModuleResolver = (id: string, url: string, integrity?: string) => string;

function normalizeMarketplaceManifest(value: unknown, manifestUrl: string, offline: boolean): Snapshot {
  const items = marketplaceItems(value);
  const withdrawn = revoked(value);
  const releases = new Map<string, { entry: PluginMarketplaceEntry; files: Map<string, string> }>();
  const conflicts = new Set<string>();
  for (const item of items) {
    const files = new Map<string, string>();
    const resolveModule: ModuleResolver = (id, raw, integrity) => {
      const url = resolveRemoteMarketplaceUrl(raw, manifestUrl);
      assertHttpsUrl(url, "Marketplace module");
      if (!integrity) throw Error("Executable marketplace entries require a SHA-256 digest.");
      if (withdrawn.has(integrity)) throw Error("Withdrawn extension build.");
      const file = moduleFile(id, integrity, path.extname(new URL(url).pathname).toLowerCase());
      files.set(file, url);
      return file;
    };
    try {
      const entry = normalizeMarketplaceEntry(item, resolveModule);
      if (!entry) continue;
      const key = JSON.stringify([entry.id, entry.version]);
      const prior = releases.get(key);
      if (prior) {
        if (JSON.stringify(prior.entry) !== JSON.stringify(entry)) conflicts.add(key);
        continue;
      }
      releases.set(key, { entry, files });
    } catch (error) {
      console.warn(`[plugin-marketplace] Failed to load marketplace entry: ${formatError(error)}`);
    }
  }
  for (const key of conflicts) releases.delete(key);
  const downloads = new Map<string, string>();
  const entries = [...releases.values()].map(({ entry, files }) => {
    if (entry.compatible) files.forEach((url, file) => downloads.set(file, url));
    return entry;
  }).sort(newestFirst);
  return { downloads, catalog: { entries, hostVersion: pluginHostVersion, offline, revokedSha256: [...withdrawn] } };
}

function marketplaceItems(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (!isRecord(value)) throw Error("Invalid plugin manifest.");
  for (const key of ["plugins", "entries", "marketplace"]) {
    const items = value[key];
    if (Array.isArray(items)) {
      return items;
    }
  }
  if (Array.isArray(value.revokedSha256)) return [];
  throw Error("Missing marketplace plugins array.");
}

function normalizeMarketplaceEntry(value: unknown, resolveModule: ModuleResolver): PluginMarketplaceEntry | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const id = pluginIdValue(readString(value.id) || readString(value.key));
  const name = readString(value.name) || readString(value.title) || id;
  const description = readString(value.description) || "";
  const moduleValue = readString(value.moduleUrl) || readString(value.module) || readString(value.modulePath) || readString(value.path);
  const integrity = normalizeSha256Integrity(readString(value.integrity) || readString(value.sha256) || readString(value.hash));
  const apps = parsePluginApps(value.apps) ?? [];
  const pages = parsePluginPages(value.pages);
  if (!id || !name || (!moduleValue && apps.length === 0 && !pages)) {
    return undefined;
  }

  if (value.runtime !== undefined && value.runtime !== "application-v1") throw new Error("Unsupported extension runtime.");
  if (value.runtime === "application-v1" && (!moduleValue || Object.keys(value.dependencies ?? value.pluginDependencies ?? {}).length)) {
    throw new Error("Applications must ship as standalone bundles.");
  }
  const modulePath = moduleValue ? resolveModule(id, moduleValue, integrity) : "";
  const engines = pluginEngines(value.engines);
  const metadata = pluginMetadata(value);
  return {
    ...(!modulePath ? { marketplaceApp: true as const } : {}),
    ...metadata,
    compatible: supportsHost(engines),
    ...(engines ? { engines } : {}),
    ...(readString(value.changelog) ? { changelog: readString(value.changelog) } : {}),
    ...(apps.length ? { apps } : {}),
    ...(pages ? { pages } : {}),
    ...(readString(value.version) ? { version: readString(value.version) } : {}),
    ...(value.runtime === "application-v1" ? { runtime: value.runtime } : {}),
    capabilities: readStringArray(value.capabilities),
    dependencies: parsePluginDependencies(value.dependencies ?? value.pluginDependencies, resolveModule),
    description,
    id,
    ...(modulePath && integrity ? { integrity } : {}),
    modulePath,
    name,
    permissions: parsePluginPermissions(value.permissions),
    surfaces: parsePluginSurfaces(value.surfaces ?? value.surface)
  };
}

function parsePluginDependencies(value: unknown, resolveModule: ModuleResolver): PluginDependency[] {
  const rawItems = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.entries(value).map(([id, item]) => isRecord(item) ? { id, ...item } : { id, module: item })
      : [];
  const dependencies: PluginDependency[] = [];
  const seen = new Set<string>();

  for (const item of rawItems) {
    const dependency = parsePluginDependency(item, resolveModule);
    if (!dependency || seen.has(dependency.id)) {
      continue;
    }
    seen.add(dependency.id);
    dependencies.push(dependency);
  }

  return dependencies;
}

function parsePluginDependency(value: unknown, resolveModule: ModuleResolver): PluginDependency | undefined {
  if (typeof value === "string") {
    const id = pluginIdValue(value);
    return id ? { id } : undefined;
  }
  if (!isRecord(value)) {
    return undefined;
  }

  const id = pluginIdValue(readString(value.id) || readString(value.key) || readString(value.name));
  if (!id) {
    return undefined;
  }

  const moduleValue = readString(value.moduleUrl) || readString(value.module) || readString(value.modulePath) || readString(value.path);
  const integrity = normalizeSha256Integrity(readString(value.integrity) || readString(value.sha256) || readString(value.hash));
  const modulePath = moduleValue ? resolveModule(id, moduleValue, integrity) : undefined;
  const name = readString(value.name);
  return {
    id,
    ...(integrity ? { integrity } : {}),
    ...(modulePath ? { modulePath } : {}),
    ...(name ? { name } : {}),
    permissions: parsePluginPermissions(value.permissions),
    surfaces: parsePluginSurfaces(value.surfaces ?? value.surface)
  };
}

function moduleFile(id: string, integrity: string, extension: string) {
  if (![".cjs", ".js", ".mjs"].includes(extension)) throw Error("Marketplace module must be a JavaScript file.");
  return path.join(marketplaceModuleCacheDir, `${sanitizeFileSegment(id)}-${integrity.slice(0, 24)}${extension}`);
}

// Resolve download URLs only from the host's manifest. Never accept arbitrary
// URLs or filesystem destinations from a renderer or a CLI bridge.
export async function preparePluginModules(request: PluginModulesRequest) {
  if (!Array.isArray(request?.modules)) throw Error("Expected marketplace modules.");
  for (const { id, integrity, modulePath } of request.modules) {
    if (typeof id !== "string" || typeof modulePath !== "string" || typeof integrity !== "string" ||
        pluginIdValue(id) !== id || !/^[a-f0-9]{64}$/.test(integrity) ||
        modulePath !== moduleFile(id, integrity, path.extname(modulePath))) throw Error("Invalid marketplace module.");
    assertPublishedDigest(integrity);
    if (existsSync(modulePath)) {
      verifySha256(readFileSync(modulePath), integrity, id);
      continue;
    }
    const { downloads, catalog } = await snapshot();
    const url = downloads.get(modulePath);
    if (!url || catalog.offline) throw Error(`Cannot download ${id}. Refresh the marketplace and try again.`);
    const source = await fetchText(url, maxMarketplaceModuleBytes);
    verifySha256(source, integrity, id);
    assertPublishedDigest(integrity);
    writeCache(modulePath, source);
  }
  return true;
}

async function fetchText(url: string, maxBytes: number): Promise<string> {
  assertHttpsUrl(url, "Marketplace URL");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), marketplaceFetchTimeoutMs);
  try {
    const response = await fetchWithSystemProxy(url, {
      cache: "no-store",
      headers: {
        accept: "application/json,text/plain,*/*",
        "user-agent": "Miwu Plugin Marketplace"
      },
      signal: controller.signal
    });
    if (response.url) assertHttpsUrl(response.url, "Marketplace redirect");
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
    }

    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new Error(`Response is too large: ${contentLength} bytes`);
    }

    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`Response is too large: ${Buffer.byteLength(text, "utf8")} bytes`);
    }
    return text;
  } finally {
    clearTimeout(timeout);
  }
}

function resolveRemoteMarketplaceUrl(value: string, manifestUrl: string): string {
  try {
    return new URL(value).toString();
  } catch {
    return new URL(value, manifestUrl).toString();
  }
}

function assertHttpsUrl(value: string, label: string): void {
  const url = new URL(value);
  if (url.protocol !== "https:") {
    throw new Error(`${label} must use https: ${value}`);
  }
}

function parsePluginApps(value: unknown): GatewayPluginAppConfig[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const apps = value.map(parsePluginApp).filter((item): item is GatewayPluginAppConfig => Boolean(item));
  return apps.length ? apps : undefined;
}

function parsePluginApp(value: unknown): GatewayPluginAppConfig | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const name = readString(value.name) || readString(value.title);
  const url = normalizeMarketplacePluginAppUrl(readString(value.url) || readString(value.href) || readString(value.target));
  if (!name || !url) {
    return undefined;
  }

  const description = readString(value.description);
  const icon = readString(value.icon);
  const id = pluginIdValue(readString(value.id) || name);
  return {
    ...(description ? { description } : {}),
    ...(icon ? { icon } : {}),
    ...(id ? { id } : {}),
    name,
    url
  };
}

function normalizeMarketplacePluginAppUrl(value: string | undefined): string {
  const trimmed = value?.trim() || "";
  if (!trimmed) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return new URL(trimmed).toString();
  }
  if (trimmed.startsWith("//")) {
    throw new Error("Marketplace plugin app URL cannot be protocol-relative.");
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new Error("Marketplace plugin app URL must be an http(s) URL or a miwu gateway path.");
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(readString).filter((item): item is string => Boolean(item))
    : [];
}

function parsePluginPermissions(value: unknown): GatewayPluginPermission[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  const permissions: GatewayPluginPermission[] = [];
  const seen = new Set<GatewayPluginPermission>();
  const add = (rawValue: unknown): void => {
    const permission = normalizePluginPermission(rawValue);
    if (!permission || seen.has(permission)) {
      return;
    }
    seen.add(permission);
    permissions.push(permission);
  };

  if (typeof value === "string") {
    add(value);
  } else if (Array.isArray(value)) {
    value.forEach(add);
  } else if (isRecord(value)) {
    for (const [key, enabled] of Object.entries(value)) {
      if (enabled === false) {
        continue;
      }
      if (isAllPluginPermissionsKey(key)) {
        GATEWAY_PLUGIN_PERMISSION_IDS.forEach(add);
      } else {
        add(key);
      }
    }
  }

  return permissions;
}

function parsePluginSurfaces(value: unknown): PluginMarketplaceEntry["surfaces"] | undefined {
  if (value === undefined) {
    return undefined;
  }

  const surfaces: PluginMarketplaceEntry["surfaces"] = {};
  const setSurface = (rawValue: unknown, enabled = true): boolean => {
    const surface = normalizePluginSurface(rawValue);
    if (!surface) {
      return false;
    }
    surfaces[surface] = enabled;
    return true;
  };

  if (typeof value === "string") {
    if (isAllPluginSurfacesKey(value)) {
      for (const surface of GATEWAY_PLUGIN_SURFACE_IDS) {
        surfaces[surface] = true;
      }
      return surfaces;
    }
    if (!setSurface(value)) {
      return undefined;
    }
    GATEWAY_PLUGIN_SURFACE_IDS.forEach((surface) => {
      surfaces[surface] ??= false;
    });
  } else if (Array.isArray(value)) {
    let matched = false;
    for (const item of value) {
      if (typeof item === "string" && isAllPluginSurfacesKey(item)) {
        for (const surface of GATEWAY_PLUGIN_SURFACE_IDS) {
          surfaces[surface] = true;
        }
        matched = true;
      } else {
        matched = setSurface(item) || matched;
      }
    }
    if (!matched) {
      return undefined;
    }
    GATEWAY_PLUGIN_SURFACE_IDS.forEach((surface) => {
      surfaces[surface] ??= false;
    });
  } else if (isRecord(value)) {
    for (const [key, enabled] of Object.entries(value)) {
      if (isAllPluginSurfacesKey(key)) {
        for (const surface of GATEWAY_PLUGIN_SURFACE_IDS) {
          surfaces[surface] = enabled !== false;
        }
      } else {
        setSurface(key, enabled !== false);
      }
    }
  }

  return Object.keys(surfaces).length > 0 ? surfaces : undefined;
}

function normalizePluginPermission(value: unknown): GatewayPluginPermission | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
  const mapped = pluginPermissionAlias(normalized);
  return gatewayPluginPermissionIdSet.has(mapped) ? mapped as GatewayPluginPermission : undefined;
}

function normalizePluginSurface(value: unknown): GatewayPluginSurface | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = pluginSurfaceAlias(value.trim().toLowerCase().replace(/[\s_]+/g, "-"));
  return (GATEWAY_PLUGIN_SURFACE_IDS as readonly string[]).includes(normalized) ? normalized as GatewayPluginSurface : undefined;
}

function pluginSurfaceAlias(value: string): string {
  switch (value) {
    case "app":
    case "browser-app":
    case "browser-apps":
    case "ui":
      return "apps";
    case "gateway-route":
    case "route":
    case "routes":
    case "gateway-routes":
    case "http-backend":
    case "http-backends":
    case "backend":
    case "backends":
    case "core-gateway":
    case "core-gateway-config":
    case "core-gateway-plugin":
    case "core-gateway-plugins":
    case "gateway-plugin":
    case "gateway-plugins":
    case "fusion-profile":
    case "fusion-profiles":
    case "virtual-model":
    case "virtual-models":
    case "virtual-model-profile":
    case "virtual-model-profiles":
    case "request":
    case "requests":
      return "gateway";
    case "core-provider-plugin":
    case "provider-plugin":
    case "provider-plugins":
    case "provider-account":
    case "provider-account-connector":
    case "provider-account-connectors":
    case "providers":
      return "provider";
    default:
      return value;
  }
}

function pluginPermissionAlias(value: string): string {
  switch (value) {
    case "code":
    case "execute-code":
    case "trusted":
    case "trusted-code":
      return "trusted-code";
    case "app":
    case "browser-app":
    case "browser-apps":
      return "apps";
    case "gateway-route":
    case "route":
    case "routes":
      return "gateway-routes";
    case "gateway-request-transform":
    case "gateway-request-transforms":
    case "request-transform":
    case "request-transforms":
      return "gateway-request-transforms";
    case "backend":
    case "backends":
    case "http-backend":
      return "http-backends";
    case "provider-account":
    case "provider-account-connector":
      return "provider-account-connectors";
    case "core-gateway":
      return "core-gateway-config";
    case "core-gateway-plugin":
    case "core-gateway-plugins":
    case "gateway-plugin":
    case "gateway-plugins":
      return "core-gateway-plugins";
    case "provider-plugin":
    case "provider-plugins":
    case "core-provider-plugin":
      return "core-provider-plugins";
    case "fusion-profile":
    case "fusion-profiles":
    case "virtual-model":
    case "virtual-models":
    case "virtual-model-profile":
      return "virtual-model-profiles";
    case "sqlite":
    case "data-store":
    case "store":
      return "sqlite-store";
    case "launcher":
    case "mac-launcher":
      return "system-launcher";
    default:
      return value;
  }
}

export function normalizeSha256Integrity(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) {
    return undefined;
  }
  const prefixed = raw.match(/^sha256-([A-Za-z0-9+/=]+)$/);
  if (prefixed) {
    const bytes = Buffer.from(prefixed[1], "base64");
    if (bytes.length === 32) return bytes.toString("hex");
  }
  const hex = raw.replace(/^sha256:/i, "").replace(/^sha256=/i, "");
  if (/^[a-f0-9]{64}$/i.test(hex)) {
    return hex.toLowerCase();
  }
  throw new Error(`Marketplace module has invalid SHA-256 integrity: ${raw}`);
}

export function verifySha256(source: string | Buffer, expectedHex: string, label: string): void {
  const actual = createHash("sha256").update(source).digest("hex");
  if (actual !== expectedHex) {
    throw new Error(`Marketplace module hash mismatch for ${label}.`);
  }
}

function isAllPluginPermissionsKey(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "*" || normalized === "all";
}

function isAllPluginSurfacesKey(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "*" || normalized === "all";
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function pluginIdValue(value: string | undefined): string {
  return value?.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "";
}

function sanitizeFileSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "plugin";
}

function ensureMarketplaceCacheDir(): void {
  mkdirSync(marketplaceModuleCacheDir, { recursive: true });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
