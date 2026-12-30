import { isLocalAgentLogin, isLocalAgentProviderPluginKey } from "@miwu/core/providers/plugin-templates";
import { nativeObservations, routeCaptureHeader, routeCaptures } from "./restai-observation";
import type { IncomingMessage, Server } from "node:http";
import { isIP } from "node:net";
import { timingSafeEqual } from "node:crypto";
import { providerRuntimeId } from "@miwu/core/routing/model-registry";
import { USAGE_DB_FILE } from "@miwu/core/config/constants";
import type { AppConfig } from "@miwu/core/contracts/app";
import { gatewayServerTools, gatewayToolSearch, mergeGlobalMcpServers } from "@miwu/core/contracts/mcp";
import { providerModelPricingForUsage } from "@miwu/core/models/pricing-service";
import { pluginService } from "@miwu/core/plugins/service";
import { profileForApiKey } from "@miwu/core/profiles/model-allowlist";
import { configuredApiKeys } from "../auth/api-key-authorizer";
import type { RestaiRuntime } from "./restai";

export function nativeIngress(config: AppConfig) {
  return config.gateway.enabled && isIP(config.gateway.host) !== 0;
}

export function acceptGatewayBridge(request: IncomingMessage, token?: string) {
  if (!token) return true;
  const peer = request.headers["x-miwu-peer"];
  const secret = request.headers["x-miwu-host-token"];
  if (typeof peer !== "string" || !isIP(peer) || typeof secret !== "string" ||
    Buffer.byteLength(secret) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(secret), Buffer.from(token))) return false;
  // Each bridge connection carries one request. Restore the original peer for
  // local-only admin routes and scrub transport credentials before any hooks.
  Object.defineProperty(request.socket, "remoteAddress", { value: peer, configurable: true });
  const observation = request.headers["x-miwu-observation"];
  if (typeof observation === "string") {
    nativeObservations.set(request, observation);
    if (request.headers[routeCaptureHeader] === observation) routeCaptures.add(request);
  }
  for (const name of ["x-miwu-host-token", "x-miwu-peer", "x-miwu-observation", routeCaptureHeader]) {
    delete request.headers[name];
    for (let i = request.rawHeaders.length - 2; i >= 0; i -= 2) {
      if (request.rawHeaders[i].toLowerCase() === name) request.rawHeaders.splice(i, 2);
    }
  }
  return true;
}

type Binding = { provider: string; model: string; route: number; qualified_only: boolean };
export type PublicGateway = {
  listen: string;
  bridge: string;
  bindings: Binding[];
  keys: { id: string; key: string; name?: string }[];
  usage?: string;
  observability?: AppConfig["observability"];
  billing?: unknown;
  pricing?: unknown;
  tool_search?: boolean;
  gateway_config?: Record<string, unknown>;
};

// A dynamic decision may select any configured provider. Only hand off the
// complete set, so a script never has to be re-run by the desktop host.
function dynamicConfig(config: AppConfig) {
  const providers = config.Providers.filter(p => p.enabled !== false);
  if (!providers.length || providers.some(p => p.account || p.credentials?.length ||
    p.capabilities?.length || p.transformer || !(p.api_key || p.apiKey || p.apikey) ||
    [p.api_key,p.apiKey,p.apikey].some(isLocalAgentLogin) ||
    !["openai_chat_completions","anthropic_messages","openai_responses","gemini_generate_content"].includes(p.type ?? "") ||
    /^(openrouter\.ai|opencode\.ai)$/.test(new URL(p.baseUrl || p.api_base_url || p.baseurl || "https://localhost").hostname))) return;
  if (config.providerPlugins?.some(p => p && typeof p === "object" && ("codexOauth" in p ||
    ("key" in p && isLocalAgentProviderPluginKey(p.key))))) return;
  const profiles = config.virtualModelProfiles?.filter(p => p.enabled !== false) ?? [];
  // Browser integrations and account-backed tools are owned by the application.
  if (profiles.some(p => p.metadata && Object.keys(p.metadata).length)) return;
  return {
    Providers: providers.map(p => ({ ...p, runtimeId: providerRuntimeId(p) })), Router: config.Router, CUSTOM_ROUTER_PATH: config.CUSTOM_ROUTER_PATH,
    providerPlugins: config.providerPlugins, virtualModelProfiles: profiles,
    gateway: {mcpServers: profiles.length ? mergeGlobalMcpServers(config) : []}
  };
}

export async function compilePublicGateway(config: AppConfig, runtime: RestaiRuntime, server: Server): Promise<PublicGateway> {
  const local = server.address();
  if (!local || typeof local === "string") throw new Error("Missing gateway plugin address");
  const { host, port } = config.gateway;
  const plan: PublicGateway = {
    listen: (isIP(host) === 6 ? "[" + host + "]" : host) + ":" + port,
    bridge: "127.0.0.1:" + local.port, keys: [], bindings: [],
    observability: config.observability, billing: runtime.plugins?.billing, usage: USAGE_DB_FILE,
    pricing: config.Providers.map(({name, models, billing, modelMetadata}) => ({name, models, billing,
      modelMetadata: Object.fromEntries(Object.entries(modelMetadata ?? {}).filter(([, value]) => value?.pricing)
        .map(([key, value]) => [key, { pricing: value.pricing }]))
    }))
  };
  if (config.plugins.some(p => p.enabled !== false) || config.contextArchive.enabled ||
    config.mediaTools.enabled || config.toolHub?.serverTools?.remoteMcpServers?.length ||
    pluginService.hasGatewayRequestTransforms({ includeBuiltIns: false })) return plan;
  const configured = new Set([config.APIKEY, ...config.APIKEYS.map(k => k.key)].map(k => k.trim()));
  for (const k of await configuredApiKeys(config, { refresh: true })) {
    if (configured.has(k.key) && !k.limits && !k.expiresAt && !profileForApiKey(config, k)) {
      plan.keys.push({ id: k.id, key: k.key, name: k.name });
    }
  }
  if (!plan.keys.length) return plan;
  if (gatewayServerTools(config) || config.observability.requestLogs ||
    config.Providers.some(p => p.modelMetadata || p.billing) || config.Router.rules.some(rule => rule.enabled !== false) || config.Router.fallback.mode !== "off" ||
    config.CUSTOM_ROUTER_PATH || config.providerPlugins?.length || config.virtualModelProfiles?.length) {
    const gateway = dynamicConfig(config);
    if (gateway) {
      plan.gateway_config = gateway;
      if (gatewayToolSearch(config) || gatewayServerTools(config)) plan.tool_search = true;
    }
    return plan;
  }
  const models = new Map<string, number>();
  for (const provider of config.Providers) {
    for (const model of provider.models) models.set(model, 1 + (models.get(model) ?? 0));
  }
  const indices = new Map(runtime.routes.map((route, i) => [route, i]));
  for (const [key, route] of runtime.paths) {
    if (!route.api_key_env || !runtime.secrets[route.api_key_env] ||
      !["anthropic", "openai"].includes(route.client_protocol) ||
      !["anthropic", "openai"].includes(route.upstream_protocol)) continue;
    const [name] = JSON.parse(key);
    const core = runtime.providers.find(p => p.name === name);
    if (!core || runtime.plugins?.requiresHook(core)) continue;
    const provider = config.Providers.find(p => p.name === core.publicName);
    if (!provider || provider.credentials?.length || provider.capabilities?.length || provider.billing ||
      provider.account || provider.transformer || provider.forwardThinkingParameters || provider.modelMetadata ||
      /^(openrouter\.ai|opencode\.ai)$/.test(new URL(route.upstream_url).hostname)) continue;
    for (const model of core.models) {
      if (providerModelPricingForUsage(config, provider.name, model, provider.type, runtime.plugins?.billing)) continue;
      plan.bindings.push({ provider: provider.name, model, route: indices.get(route)!,
        qualified_only: models.get(model) !== 1 || model.includes("/") });
    }
  }
  return plan;
}
