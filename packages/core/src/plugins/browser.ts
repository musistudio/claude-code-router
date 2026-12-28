import type { GatewayPluginConfig, PluginBrowserGrant } from "../contracts/app";
import { browserGrant, type BrowserHost } from "../contracts/plugin-browser";

type BrowserFactory = (plugin: GatewayPluginConfig, grant: PluginBrowserGrant) => BrowserHost;
let factory: BrowserFactory | undefined;

export function setPluginBrowserFactory(next: BrowserFactory | undefined) {
  factory = next;
}

export function createPluginBrowser(plugin: GatewayPluginConfig) {
  if (!factory || !plugin.permissions?.includes("browser") || !plugin.browserGrant) return undefined;
  return factory(plugin, browserGrant(plugin.browserGrant));
}
