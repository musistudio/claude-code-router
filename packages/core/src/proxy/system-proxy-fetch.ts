import { ProxyAgent, type Dispatcher } from "undici";
import { loadAppConfig } from "@ccr/core/config/config";
import {
  customUpstreamProxyFromConfig,
  readCurrentSystemUpstreamProxy,
  systemProxyManager,
  upstreamProxyUrl,
  type UpstreamProxyConfig,
  type UpstreamProxyServer
} from "@ccr/core/proxy/system-proxy";
import type { AppConfig } from "@ccr/core/contracts/app";

type FetchInitWithDispatcher = RequestInit & {
  dispatcher?: Dispatcher;
};

type SystemProxyCache = {
  expiresAt: number;
  managedEndpointUrl: string;
  upstreamProxy?: UpstreamProxyConfig;
};

const proxyRefreshIntervalMs = 30 * 1000;
const fallbackManagedEndpointUrl = "http://127.0.0.1:65535";

const proxyDispatchers = new Map<string, Dispatcher>();

let systemProxyCache: SystemProxyCache | undefined;
let systemProxyReadPromise: Promise<SystemProxyCache> | undefined;

export async function fetchWithSystemProxy(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = requestUrl(input);
  if (!url || !isHttpUrl(url) || shouldBypassProxy(url)) {
    return fetch(input, init);
  }

  const proxyUrl = await configuredProxyUrlForRequest(url);
  if (!proxyUrl) {
    return fetch(input, init);
  }

  return fetch(input, {
    ...init,
    dispatcher: proxyDispatcher(proxyUrl)
  } as FetchInitWithDispatcher);
}

export function readEnvProxyUrl(protocol: "http" | "https" = "https"): string | undefined {
  const http = process.env.HTTP_PROXY?.trim() || process.env.http_proxy?.trim();
  const https = process.env.HTTPS_PROXY?.trim() || process.env.https_proxy?.trim();
  return protocol === "http" ? http || https : https || http;
}

export async function getSystemProxyUrlForProtocol(protocol: "http" | "https" = "https", config?: AppConfig): Promise<string | undefined> {
  const proxyConfig = config ?? await loadProxyConfig();
  const mode = proxyConfig?.proxy.upstream.mode ?? "system";
  if (mode === "none") {
    return undefined;
  }
  if (mode === "custom") {
    const server = proxyServerForRequest(customUpstreamProxyFromConfig(proxyConfig?.proxy.upstream), protocol);
    return server ? formatProxyUrl(server) : undefined;
  }

  const cache = await readSystemProxy(proxyConfig);
  const server = proxyServerForRequest(cache.upstreamProxy, protocol);
  if (server) return formatProxyUrl(server);

  return readEnvProxyUrl(protocol);
}

async function configuredProxyUrlForRequest(url: URL): Promise<string | undefined> {
  const proxyConfig = await loadProxyConfig();
  const mode = proxyConfig?.proxy.upstream.mode ?? "system";
  if (mode === "none") {
    return undefined;
  }
  const protocol = url.protocol === "https:" ? "https" : "http";
  if (mode === "custom") {
    const server = proxyServerForRequest(customUpstreamProxyFromConfig(proxyConfig?.proxy.upstream), protocol);
    return server ? formatProxyUrl(server) : undefined;
  }

  const cache = await readSystemProxy(proxyConfig);
  const server = proxyServerForRequest(cache.upstreamProxy, protocol);
  if (server) return formatProxyUrl(server);

  return readEnvProxyUrl(protocol);
}

async function readSystemProxy(config?: AppConfig): Promise<SystemProxyCache> {
  const now = Date.now();
  const activeManagedEndpointUrl = systemProxyManager.getManagedEndpointUrl();
  const configuredManagedEndpointUrl = config ? managedProxyEndpointUrl(config) : undefined;
  if (
    systemProxyCache &&
    systemProxyCache.expiresAt > now &&
    (!activeManagedEndpointUrl || systemProxyCache.managedEndpointUrl === activeManagedEndpointUrl) &&
    (!configuredManagedEndpointUrl || systemProxyCache.managedEndpointUrl === configuredManagedEndpointUrl)
  ) {
    return systemProxyCache;
  }
  if (systemProxyReadPromise) {
    return systemProxyReadPromise;
  }

  systemProxyReadPromise = readSystemProxyUncached(config)
    .then((cache) => {
      systemProxyCache = {
        ...cache,
        expiresAt: Date.now() + proxyRefreshIntervalMs
      };
      return systemProxyCache;
    })
    .finally(() => {
      systemProxyReadPromise = undefined;
    });

  return systemProxyReadPromise;
}

async function readSystemProxyUncached(config?: AppConfig): Promise<Omit<SystemProxyCache, "expiresAt">> {
  const { managedEndpointUrl, systemProxyActive } = await readManagedProxyEndpoint(config);
  if (systemProxyActive) {
    const managedUpstreamProxy = systemProxyManager.getUpstreamProxy();
    if (managedUpstreamProxy) {
      return {
        managedEndpointUrl,
        upstreamProxy: managedUpstreamProxy
      };
    }
  }

  try {
    return {
      managedEndpointUrl,
      upstreamProxy: await readCurrentSystemUpstreamProxy(managedEndpointUrl)
    };
  } catch (error) {
    console.warn(`[network] Failed to read system proxy: ${formatError(error)}`);
    return { managedEndpointUrl };
  }
}

async function readManagedProxyEndpoint(config?: AppConfig): Promise<{ managedEndpointUrl: string; systemProxyActive: boolean }> {
  const activeManagedEndpointUrl = systemProxyManager.getManagedEndpointUrl();
  if (activeManagedEndpointUrl) {
    return {
      managedEndpointUrl: activeManagedEndpointUrl,
      systemProxyActive: true
    };
  }

  if (config) {
    return {
      managedEndpointUrl: managedProxyEndpointUrl(config),
      systemProxyActive: config.proxy.enabled && config.proxy.systemProxy
    };
  }

  try {
    config = await loadAppConfig();
    return {
      managedEndpointUrl: managedProxyEndpointUrl(config),
      systemProxyActive: config.proxy.enabled && config.proxy.systemProxy
    };
  } catch (error) {
    console.warn(`[network] Failed to read proxy config: ${formatError(error)}`);
  }
  return {
    managedEndpointUrl: fallbackManagedEndpointUrl,
    systemProxyActive: false
  };
}

async function loadProxyConfig(): Promise<AppConfig | undefined> {
  try {
    return await loadAppConfig();
  } catch (error) {
    console.warn(`[network] Failed to read proxy config: ${formatError(error)}`);
    return undefined;
  }
}

function managedProxyEndpointUrl(config: AppConfig): string {
  const host = normalizeManagedProxyHost(config.gateway.host);
  return `http://${formatProxyHost(host)}:${config.gateway.port}`;
}

function normalizeManagedProxyHost(host: string): string {
  const normalized = host.trim();
  if (!normalized || normalized === "0.0.0.0" || normalized === "::" || normalized === "[::]") {
    return "127.0.0.1";
  }
  return normalized;
}

function proxyServerForRequest(upstreamProxy: UpstreamProxyConfig | undefined, protocol: "http" | "https"): UpstreamProxyServer | undefined {
  if (!upstreamProxy) {
    return undefined;
  }
  if (protocol === "https") {
    return upstreamProxy.https ?? upstreamProxy.http;
  }
  return upstreamProxy.http ?? upstreamProxy.https;
}

function proxyDispatcher(proxyUrl: string): Dispatcher {
  const existing = proxyDispatchers.get(proxyUrl);
  if (existing) {
    return existing;
  }
  const dispatcher = new ProxyAgent(proxyUrl);
  proxyDispatchers.set(proxyUrl, dispatcher);
  return dispatcher;
}

function formatProxyUrl(server: UpstreamProxyServer): string {
  return upstreamProxyUrl(server);
}

function formatProxyHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function requestUrl(input: RequestInfo | URL): URL | undefined {
  try {
    if (input instanceof URL) {
      return input;
    }
    if (typeof input === "string") {
      return new URL(input);
    }
    return new URL(input.url);
  } catch {
    return undefined;
  }
}

function isHttpUrl(url: URL): boolean {
  return url.protocol === "http:" || url.protocol === "https:";
}

function shouldBypassProxy(url: URL): boolean {
  const hostname = normalizeHostname(url.hostname);
  if (hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname.startsWith("127.") ||
    hostname === "0.0.0.0" ||
    hostname === "::1" ||
    hostname === "0:0:0:0:0:0:0:1") {
    return true;
  }

  const noProxy = process.env.NO_PROXY || process.env.no_proxy;
  if (!noProxy) return false;

  const patterns = noProxy.split(",").map((s) => s.trim()).filter(Boolean);
  for (const pattern of patterns) {
    if (pattern === "*") return true;

    if (pattern.startsWith(".")) {
      if (hostname.endsWith(pattern.toLowerCase()) || hostname === pattern.slice(1).toLowerCase()) return true;
      continue;
    }

    if (pattern.includes("/") && isPlainIp(hostname)) {
      if (isInCidr(hostname, pattern)) return true;
      continue;
    }

    if (hostname === pattern.toLowerCase()) return true;
  }

  return false;
}

function isPlainIp(s: string): boolean {
  return /^\d+\.\d+\.\d+\.\d+$/.test(s);
}

function isInCidr(ip: string, cidr: string): boolean {
  const [network, prefixStr] = cidr.split("/");
  const prefix = parseInt(prefixStr, 10);
  if (isNaN(prefix) || prefix < 0 || prefix > 32) return false;

  const ipInt = ipToInt(ip);
  const netInt = ipToInt(network);
  if (ipInt === null || netInt === null) return false;

  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (netInt & mask);
}

function ipToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    const num = parseInt(part, 10);
    if (isNaN(num) || num < 0 || num > 255) return null;
    result = (result << 8) | num;
  }
  return result >>> 0;
}

function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[(.*)]$/, "$1").replace(/\.$/, "");
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
