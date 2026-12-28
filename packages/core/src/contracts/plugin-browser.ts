import type { PluginBrowserGrant } from "./app";

export const browserPageMethods = [
  "goto", "url", "waitForSelector", "text", "read", "fill", "click", "screenshot", "network", "login", "close"
] as const;
export type BrowserOperation = typeof browserPageMethods[number] | "open";
export type BrowserRequest = { op: BrowserOperation; page?: string; args: unknown[] };
export type BrowserEvent = { origin: string; method: string; type: string; status?: number; blocked?: boolean };
export type BrowserPage = {
  goto(url: string): Promise<void>;
  url(): Promise<string>;
  waitForSelector(selector: string, timeoutMs?: number): Promise<void>;
  text(selector: string): Promise<string>;
  read(fields: Record<string, string>): Promise<Record<string, string>>;
  fill(selector: string, value: string): Promise<void>;
  click(selector: string): Promise<void>;
  screenshot(): Promise<string>;
  network(): Promise<BrowserEvent[]>;
  login(options?: { url?: string; timeoutMs?: number }): Promise<void>;
  close(): Promise<void>;
};
export type PluginBrowser = {
  available: boolean;
  open(options: { url: string; session?: "plugin" | "temporary" | "shared"; background?: boolean; timeoutMs?: number }): Promise<BrowserPage>;
};
export type BrowserHost = {
  call(request: BrowserRequest): Promise<unknown>;
  dispose(): void;
};

// Origins are exact scheme/host/port triples. No patterns or implicit subdomains.
export function browserOrigin(input: unknown, originOnly = false): string {
  if (typeof input !== "string" || input.length > 8192) throw Error("Invalid browser URL.");
  let url: URL;
  try { url = new URL(input); } catch { throw Error("Invalid browser URL."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password ||
      url.hostname.includes("*") || (originOnly && (url.pathname !== "/" || url.search || url.hash))) {
    throw Error("Use exact HTTPS origins or HTTP loopback origins without credentials, paths or wildcards.");
  }
  return url.origin;
}

export function browserGrant(value: unknown): PluginBrowserGrant {
  const grant = value as PluginBrowserGrant;
  if (!Array.isArray(grant?.origins) || !grant.origins.length || grant.origins.length > 32 ||
      Object.keys(grant).some(key => !["origins", "shared", "screenshots", "network"].includes(key)) ||
      [grant.shared, grant.screenshots, grant.network].some(v => v !== undefined && typeof v !== "boolean")) {
    throw Error("Browser access requires 1–32 exact origins and optional shared, screenshots and network booleans.");
  }
  return { origins: [...new Set(grant.origins.map(origin => browserOrigin(origin, true)))],
    shared: grant.shared === true, screenshots: grant.screenshots === true, network: grant.network === true };
}

export function browserClient(host?: BrowserHost): PluginBrowser {
  return {
    available: !!host,
    async open(options) {
      if (!host) throw Error("Plugin browser unavailable. Start miwu Desktop and grant browser permission and origins.");
      const page = await host.call({ op: "open", args: [options] });
      if (typeof page !== "string") throw Error("Invalid browser page.");
      return Object.fromEntries(browserPageMethods.map(op => [op, (...args: unknown[]) =>
        host.call({ page, op, args })])) as BrowserPage;
    }
  };
}
