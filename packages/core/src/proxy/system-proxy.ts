import { execFile } from "node:child_process";
import { Buffer } from "node:buffer";
import type { ProxyRuntimeConfig } from "@miwu/core/contracts/app";
import { windowsSystemCommand } from "@miwu/core/platform/windows-system";

export type UpstreamProxyServer = {
  host: string;
  password?: string;
  port: number;
  protocol: "http";
  username?: string;
};

export type UpstreamProxyConfig = {
  http?: UpstreamProxyServer;
  https?: UpstreamProxyServer;
};

type MacProxySettings = {
  authenticated: boolean;
  enabled: boolean;
  port: number;
  server: string;
};

type MacNetworkServiceSnapshot = {
  name: string;
  secureWeb: MacProxySettings;
  web: MacProxySettings;
};

type WindowsWinHttpProxySettings = {
  bypassList?: string;
  direct: boolean;
  proxyServer?: string;
  raw: string;
};

type WindowsProxySettings = {
  proxyEnable?: number;
  proxyServer?: string;
  winHttp?: WindowsWinHttpProxySettings;
};

type NetworkService = {
  disabled: boolean;
  name: string;
};

type ManagedProxyEndpoint = {
  host: string;
  port: number;
  url: string;
};

type WindowsRegistryValue = {
  type: string;
  value: string;
};

const networkSetup = "/usr/sbin/networksetup";
const windowsInternetSettingsKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

export function formatUpstreamProxy(upstreamProxy: UpstreamProxyConfig | undefined): string | undefined {
  if (!upstreamProxy?.http && !upstreamProxy?.https) {
    return undefined;
  }

  if (upstreamProxy.http && sameProxyServer(upstreamProxy.http, upstreamProxy.https)) {
    return `HTTP/HTTPS ${formatProxyServer(upstreamProxy.http)}`;
  }

  const values: string[] = [];
  if (upstreamProxy.http) {
    values.push(`HTTP ${formatProxyServer(upstreamProxy.http)}`);
  }
  if (upstreamProxy.https && !sameProxyServer(upstreamProxy.http, upstreamProxy.https)) {
    values.push(`HTTPS ${formatProxyServer(upstreamProxy.https)}`);
  }
  return values.join(", ");
}

export function customUpstreamProxyFromConfig(upstream: ProxyRuntimeConfig["upstream"] | undefined): UpstreamProxyConfig | undefined {
  if (upstream?.mode !== "custom") {
    return undefined;
  }
  const host = normalizeCustomProxyServer(upstream.custom.server);
  const port = upstream.custom.port;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    return undefined;
  }

  const server: UpstreamProxyServer = {
    host,
    password: upstream.custom.password,
    port,
    protocol: "http",
    username: upstream.custom.username.trim()
  };
  return {
    http: server,
    https: server
  };
}

export function upstreamProxyAuthorizationHeader(server: UpstreamProxyServer): string | undefined {
  if (!server.username && !server.password) {
    return undefined;
  }
  return `Basic ${Buffer.from(`${server.username ?? ""}:${server.password ?? ""}`).toString("base64")}`;
}

export function upstreamProxyUrl(server: UpstreamProxyServer): string {
  const username = server.username ?? "";
  const password = server.password ?? "";
  const auth = username || password
    ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@`
    : "";
  return `${server.protocol}://${auth}${formatProxyHost(server.host)}:${server.port}`;
}

export async function readCurrentSystemUpstreamProxy(excludedEndpointUrl?: string): Promise<UpstreamProxyConfig | undefined> {
  if (process.platform !== "darwin" && process.platform !== "win32") {
    return undefined;
  }

  const excludedEndpoint = excludedEndpointUrl ? parseManagedEndpoint(excludedEndpointUrl) : undefined;
  if (process.platform === "win32") {
    const settings = await readWindowsProxySettings();
    return readWindowsUpstreamProxy(settings, excludedEndpoint);
  }
  const services = await readMacNetworkServices();
  return readMacUpstreamProxy(services, excludedEndpoint);
}

function parseManagedEndpoint(endpoint: string): ManagedProxyEndpoint | undefined {
  try {
    const parsed = new URL(endpoint);
    const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
      return undefined;
    }
    return {
      host: parsed.hostname,
      port,
      url: `http://${formatProxyHost(parsed.hostname)}:${port}`
    };
  } catch {
    return undefined;
  }
}

function normalizeCustomProxyServer(server: string): string {
  const trimmed = server.trim();
  if (!trimmed) {
    return "";
  }

  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    return parsed.hostname;
  } catch {
    return trimmed
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
      .replace(/\/.*$/, "")
      .replace(/^\[(.*)]$/, "$1");
  }
}

async function readMacNetworkServices(): Promise<MacNetworkServiceSnapshot[]> {
  const services = await listNetworkServices();
  const snapshots: MacNetworkServiceSnapshot[] = [];

  for (const service of services) {
    if (service.disabled) {
      continue;
    }

    snapshots.push({
      name: service.name,
      secureWeb: await readMacProxySettings("-getsecurewebproxy", service.name),
      web: await readMacProxySettings("-getwebproxy", service.name)
    });
  }

  return snapshots;
}

async function listNetworkServices(): Promise<NetworkService[]> {
  const output = await runNetworkSetup(["-listallnetworkservices"]);
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.toLowerCase().startsWith("an asterisk"))
    .map((line) => ({
      disabled: line.startsWith("*"),
      name: line.startsWith("*") ? line.slice(1).trim() : line
    }))
    .filter((service) => service.name.length > 0);
}

async function readMacProxySettings(
  command: "-getsecurewebproxy" | "-getwebproxy",
  serviceName: string
): Promise<MacProxySettings> {
  const output = await runNetworkSetup([command, serviceName]);
  const enabled = readSetting(output, "Enabled").toLowerCase();
  const server = readSetting(output, "Server");
  const port = Number(readSetting(output, "Port"));
  const authenticated = readSetting(output, "Authenticated Proxy Enabled").toLowerCase();
  return {
    authenticated: authenticated === "1" || authenticated === "yes" || authenticated === "true",
    enabled: enabled === "yes" || enabled === "1" || enabled === "true",
    port: Number.isInteger(port) && port > 0 ? port : 0,
    server
  };
}

async function readWindowsProxySettings(): Promise<WindowsProxySettings> {
  const proxyEnable = await queryWindowsRegistryValue("ProxyEnable");
  const proxyServer = await queryWindowsRegistryValue("ProxyServer");
  const winHttp = await readWindowsWinHttpProxySettings();
  return {
    proxyEnable: proxyEnable ? parseWindowsRegistryDword(proxyEnable.value) : undefined,
    proxyServer: proxyServer?.value,
    winHttp
  };
}

function readMacUpstreamProxy(
  services: MacNetworkServiceSnapshot[],
  excludedEndpoint?: ManagedProxyEndpoint
): UpstreamProxyConfig | undefined {
  const upstreamProxy: UpstreamProxyConfig = {};

  for (const service of services) {
    if (!upstreamProxy.http && isUsableUpstreamProxy(service.web, excludedEndpoint)) {
      upstreamProxy.http = {
        host: service.web.server,
        port: service.web.port,
        protocol: "http"
      };
    }
    if (!upstreamProxy.https && isUsableUpstreamProxy(service.secureWeb, excludedEndpoint)) {
      upstreamProxy.https = {
        host: service.secureWeb.server,
        port: service.secureWeb.port,
        protocol: "http"
      };
    }
    if (upstreamProxy.http && upstreamProxy.https) {
      break;
    }
  }

  if (!upstreamProxy.https && upstreamProxy.http) {
    upstreamProxy.https = upstreamProxy.http;
  }
  if (!upstreamProxy.http && upstreamProxy.https) {
    upstreamProxy.http = upstreamProxy.https;
  }

  return upstreamProxy.http || upstreamProxy.https ? upstreamProxy : undefined;
}

function readWindowsUpstreamProxy(
  settings: WindowsProxySettings,
  excludedEndpoint?: ManagedProxyEndpoint
): UpstreamProxyConfig | undefined {
  if (settings.proxyEnable === 1 && settings.proxyServer) {
    const winInetProxy = parseWindowsProxyServer(settings.proxyServer, excludedEndpoint);
    if (winInetProxy) {
      return winInetProxy;
    }
  }
  return readWindowsWinHttpUpstreamProxy(settings.winHttp, excludedEndpoint);
}

function parseWindowsProxyServer(proxyServer: string, excludedEndpoint?: ManagedProxyEndpoint): UpstreamProxyConfig | undefined {
  const parsed = parseWindowsProxyServerEntries(proxyServer);
  const upstreamProxy: UpstreamProxyConfig = {};
  const httpProxy = parsed.http ?? parsed.default;
  const httpsProxy = parsed.https ?? parsed.default ?? httpProxy;

  if (httpProxy && !sameProxyServer(httpProxy, excludedEndpoint)) {
    upstreamProxy.http = httpProxy;
  }
  if (httpsProxy && !sameProxyServer(httpsProxy, excludedEndpoint)) {
    upstreamProxy.https = httpsProxy;
  }

  if (!upstreamProxy.https && upstreamProxy.http) {
    upstreamProxy.https = upstreamProxy.http;
  }
  if (!upstreamProxy.http && upstreamProxy.https) {
    upstreamProxy.http = upstreamProxy.https;
  }

  return upstreamProxy.http || upstreamProxy.https ? upstreamProxy : undefined;
}

function parseWindowsProxyServerEntries(proxyServer: string): {
  default?: UpstreamProxyServer;
  http?: UpstreamProxyServer;
  https?: UpstreamProxyServer;
} {
  const trimmed = proxyServer.trim();
  if (!trimmed) {
    return {};
  }

  if (!trimmed.includes("=")) {
    return {
      default: parseProxyServerEndpoint(trimmed, "http")
    };
  }

  const parsed: {
    default?: UpstreamProxyServer;
    http?: UpstreamProxyServer;
    https?: UpstreamProxyServer;
  } = {};
  for (const segment of trimmed.split(";")) {
    const [rawKey, ...rawValueParts] = segment.split("=");
    const key = rawKey.trim().toLowerCase();
    const value = rawValueParts.join("=").trim();
    const endpoint = parseProxyServerEndpoint(value, "http");
    if (!endpoint) {
      continue;
    }
    if (key === "http") {
      parsed.http = endpoint;
    } else if (key === "https") {
      parsed.https = endpoint;
    }
  }
  return parsed;
}

function parseProxyServerEndpoint(value: string, defaultProtocol: UpstreamProxyServer["protocol"]): UpstreamProxyServer | undefined {
  let normalized = value.trim();
  if (!normalized) {
    return undefined;
  }

  if (/^socks(?:4|5)?:\/\//i.test(normalized)) {
    return undefined;
  }
  const explicitProtocol = /^https?:\/\//i.test(normalized) ? "http" : undefined;
  normalized = normalized.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const parsed = safeParseProxyServerUrl(normalized);
  if (!parsed?.hostname) {
    return undefined;
  }

  const port = Number(parsed.port || 80);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return undefined;
  }

  return {
    host: parsed.hostname,
    port,
    protocol: explicitProtocol ?? defaultProtocol
  };
}

function safeParseProxyServerUrl(value: string): URL | undefined {
  try {
    return new URL(`http://${value}`);
  } catch {
    try {
      return new URL(`http://${value.replace(/^\[?([^\]]+)\]?:(\d+)$/, "[$1]:$2")}`);
    } catch {
      return undefined;
    }
  }
}

async function readWindowsWinHttpProxySettings(): Promise<WindowsWinHttpProxySettings | undefined> {
  try {
    return parseWindowsWinHttpProxySettings(await runCommand(windowsSystemCommand("netsh.exe"), ["winhttp", "show", "proxy"]));
  } catch (error) {
    console.warn(`[proxy] Failed to read Windows WinHTTP proxy: ${formatError(error)}`);
    return undefined;
  }
}

function parseWindowsWinHttpProxySettings(output: string): WindowsWinHttpProxySettings {
  const proxyServer = normalizeWindowsNetshValue(readWindowsNetshProxyLine(output, "Proxy Server"));
  const bypassList = normalizeWindowsNetshValue(readWindowsNetshProxyLine(output, "Bypass List"));
  const direct = /Direct access\s*\(no proxy server\)/i.test(output);
  if (!direct && !proxyServer) {
    throw new Error("Could not parse Windows WinHTTP proxy settings.");
  }
  return {
    bypassList,
    direct,
    proxyServer,
    raw: output
  };
}

function readWindowsNetshProxyLine(output: string, label: "Bypass List" | "Proxy Server"): string | undefined {
  const pattern = label === "Proxy Server"
    ? /^\s*Proxy Server(?:\(s\))?\s*:\s*(.+?)\s*$/im
    : /^\s*Bypass List\s*:\s*(.+?)\s*$/im;
  return pattern.exec(output)?.[1]?.trim();
}

function normalizeWindowsNetshValue(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const trimmed = value.trim();
  return !trimmed || /^\(none\)$/i.test(trimmed) ? undefined : trimmed;
}

function readWindowsWinHttpUpstreamProxy(
  settings: WindowsWinHttpProxySettings | undefined,
  excludedEndpoint?: ManagedProxyEndpoint
): UpstreamProxyConfig | undefined {
  if (!settings || settings.direct || !settings.proxyServer) {
    return undefined;
  }
  return parseWindowsProxyServer(settings.proxyServer, excludedEndpoint);
}

function isUsableUpstreamProxy(settings: MacProxySettings, excludedEndpoint?: ManagedProxyEndpoint): boolean {
  return settings.enabled && settings.server.length > 0 && settings.port > 0 && !matchesManagedEndpoint(settings, excludedEndpoint);
}

function matchesManagedEndpoint(settings: MacProxySettings, excludedEndpoint?: ManagedProxyEndpoint): boolean {
  if (!excludedEndpoint) {
    return false;
  }
  return settings.enabled && normalizeHost(settings.server) === normalizeHost(excludedEndpoint.host) && settings.port === excludedEndpoint.port;
}

function normalizeHost(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (normalized === "::1" || normalized === "[::1]" || normalized === "localhost") {
    return "127.0.0.1";
  }
  return normalized;
}

function readSetting(output: string, key: string): string {
  const pattern = new RegExp(`^${escapeRegExp(key)}:\\s*(.*)$`, "im");
  return pattern.exec(output)?.[1]?.trim() ?? "";
}

function sameProxyServer(left: UpstreamProxyServer | undefined, right: UpstreamProxyServer | ManagedProxyEndpoint | undefined): boolean {
  return Boolean(
    left &&
      right &&
      normalizeHost(left.host) === normalizeHost(right.host) &&
      left.port === right.port &&
      (!("protocol" in right) || left.protocol === right.protocol)
  );
}

function formatProxyServer(server: UpstreamProxyServer | ManagedProxyEndpoint): string {
  const endpoint = `${formatProxyHost(server.host)}:${server.port}`;
  return "protocol" in server ? `${server.protocol}://${endpoint}` : endpoint;
}

function formatProxyHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

async function queryWindowsRegistryValue(name: string): Promise<WindowsRegistryValue | undefined> {
  try {
    const output = await runCommand(windowsSystemCommand("reg.exe"), ["query", windowsInternetSettingsKey, "/v", name]);
    return parseWindowsRegistryQueryOutput(output, name);
  } catch {
    return undefined;
  }
}

function parseWindowsRegistryQueryOutput(output: string, name: string): WindowsRegistryValue | undefined {
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\S+)\s+(REG_\S+)\s+(.+?)\s*$/.exec(line);
    if (match?.[1].toLowerCase() === name.toLowerCase()) {
      return {
        type: match[2],
        value: match[3]
      };
    }
  }
  return undefined;
}

function parseWindowsRegistryDword(value: string): number | undefined {
  const trimmed = value.trim().toLowerCase();
  const parsed = trimmed.startsWith("0x") ? Number.parseInt(trimmed.slice(2), 16) : Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function runNetworkSetup(args: string[]): Promise<string> {
  return runCommand(networkSetup, args).then((output) => {
    if (isNetworkSetupErrorOutput(output)) {
      throw new Error(output.trim());
    }
    return output;
  });
}

function runCommand(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: process.platform === "win32" }, (error, stdout, stderr) => {
      const message = stderr?.trim() || stdout?.trim();
      if (error) {
        reject(new Error(message || error.message));
        return;
      }
      resolve(stdout);
    });
  });
}

function isNetworkSetupErrorOutput(output: string | undefined): boolean {
  return Boolean(output && (/AuthorizationCreate\(\) failed/i.test(output) || /^\*\* Error:/m.test(output)));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
