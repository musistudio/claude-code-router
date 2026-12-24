import { localCodexOauthConfig } from "@ccr/core/agents/local-providers/codex-scopes";
/**
 * Extracted from gateway/service.ts. Keep this module focused on its named gateway boundary.
 */
import { isGatewayProviderEnabled } from "@ccr/core/contracts/app";
import type { AppConfig, GatewayProviderConfig, GatewayProviderProtocol, VirtualModelProfileConfig } from "@ccr/core/contracts/app";
import { codexDefaultBaseUrl, kimiAccessTokenExpired, kimiIdentityHeaders, localAgentProviderApiKey, readClaudeCodeOauth, readCodexAuth, readGrokAuth, readKimiAuth, resolveGrokAuth, resolveKimiAuth } from "@ccr/core/agents/local-providers/service";
import { grokAccessTokenExpired, grokClientVersion } from "@ccr/core/agents/local-providers/grok";
import { pluginService } from "@ccr/core/plugins/service";
import { normalizeRouteSelector, providerRuntimeId } from "@ccr/core/routing/model-registry";
import { isRecord, stringListValue, stringValue } from "@ccr/core/gateway/internal/value";
import { fusionBuiltinToolArtifacts, fusionToolFallbackMcpServer, normalizeFusionWebSearchProfileToolName, toolHubMcpServer, withCodexCompatibleVirtualModelProfiles, withFusionVirtualModelAliases, withFusionVisionToolInstructions, withFusionWebSearchToolInstructions } from "@ccr/core/mcp/fusion-config";
import { dedupeMcpServers } from "@ccr/core/mcp/toolhub-config";
import { mediaToolsMcpServer } from "@ccr/core/mcp/grok-media-config";
import { resolveGatewayPublicModelId } from "@ccr/core/gateway/features/model-discovery";
import { activeProviderCredentials, inferProtocol, normalizedProviderCapabilities, normalizeProviderProtocol, providerCapabilityForClientProtocol, providerCapabilityInternalName, providerCapabilityNameMatches, providerCredentialInternalName, providerProtocolForClientProtocol, sortProviderCredentialsForConfig, toCoreGatewayProviders } from "@ccr/core/providers/runtime-topology";
import { buildRawTraceConfig } from "@ccr/core/observability/raw-trace-sync";
import { endpoint, resolveLocalAgentAuthProviderHookEntry, resolveRouterPluginEntry, resolveUndiciProxyAgentModule, resolveUpstreamHeaderSanitizerEntry, writeGatewayProxyPreloadFile } from "@ccr/core/gateway/core-runtime/supervisor";
import { billingUsageSyncHeader, billingUsageSyncPath, claudeCodeOauthBetaHeader, claudeCodeOauthRequiredBeta, coreGatewayAuthHeader, coreGatewayAuthTokenEnv } from "@ccr/core/gateway/internal/shared";
import type { BrowserWebSearchMcpIntegration, CoreGatewayProvider } from "@ccr/core/gateway/internal/shared";
import { uniqueStrings } from "@ccr/core/gateway/internal/collections";
import { isLocalClaudeCodeOauthProviderPlugin, mergeAnthropicBetaValues } from "@ccr/core/providers/oauth-plugin";
import { isLocalAgentOauthProviderPlugin } from "@ccr/core/gateway/core-runtime/local-agent-auth-provider-hook";
import { ccrRouterPluginKey } from "@ccr/core/gateway/core-runtime/router-plugin-contract";
import { isOpenCodePublicFreeTierPlugin } from "@ccr/core/agents/local-providers/opencode-freetier";
import { resolveConfiguredProviderModelSelector, resolveUniqueConfiguredProviderModelSelector } from "@ccr/core/routing/model-resolution";

const upstreamHeaderSanitizerPluginKey = "ccr-upstream-header-sanitizer";
const localAgentAuthProviderHookPluginKey = "ccr-local-agent-auth-provider-hooks";
const internalGatewayPluginKeys = [
  ccrRouterPluginKey,
  localAgentAuthProviderHookPluginKey,
  upstreamHeaderSanitizerPluginKey
];
export const unlimitedVirtualModelToolCalls = Number.MAX_SAFE_INTEGER;
export const unlimitedVirtualModelToolTurns = Number.MAX_SAFE_INTEGER;

export type CoreGatewayCompileOptions = {
  native?: boolean;
  publicAuthKeys?: string[];
  publicGatewayMode?: boolean;
  runtimeHost?: string;
  runtimePort?: number;
};


export async function compileCoreGatewayConfig(
  config: AppConfig,
  rawTraceSyncToken: string,
  billingUsageSyncToken: string,
  coreAuthToken: string,
  browserWebSearchMcpIntegration?: BrowserWebSearchMcpIntegration,
  upstreamProxyUrl?: string,
  options: CoreGatewayCompileOptions = {}
): Promise<Record<string, unknown>> {
  const pluginCoreGatewayConfig = pluginService.getCoreGatewayConfig();
  const configuredGatewayPlugins = Array.isArray(pluginCoreGatewayConfig.plugins)
    ? pluginCoreGatewayConfig.plugins.filter((plugin) =>
        !isRecord(plugin) ||
        !internalGatewayPluginKeys.includes(stringValue(plugin.key) ?? "")
      )
    : [];
  const pluginBillingConfig = isRecord(pluginCoreGatewayConfig.billing) ? pluginCoreGatewayConfig.billing : {};
  const allConfiguredProviderPlugins = normalizeClaudeCodeOauthProviderPlugins([
    ...(config.providerPlugins ?? []),
    ...pluginService.getCoreProviderPlugins()
  ]);
  const configuredProviderPlugins = allConfiguredProviderPlugins.filter(providerPluginEnabled);
  const configuredProviderPluginsWithLocalCodexFallbacks = withMissingCodexOauthProviderPlugins(
    configuredProviderPlugins,
    allConfiguredProviderPlugins,
    config.Providers.filter(isGatewayProviderEnabled)
  );
  const providerPluginsWithRuntimeDefaults = await withKimiOauthRuntimeDefaults(
    await withGrokOauthRuntimeDefaults(withClaudeCodeOauthRuntimeDefaults(withCodexOauthRuntimeDefaults(configuredProviderPluginsWithLocalCodexFallbacks)))
  );
  const codexOauthProviderNames = codexOauthLocalProviderNames(providerPluginsWithRuntimeDefaults);
  const enabledProviders = config.Providers.filter(isGatewayProviderEnabled);
  const providerPlugins = normalizeCoreProviderPluginNames(providerPluginsWithRuntimeDefaults, enabledProviders);
  const providerPluginsWithCapabilityAliases = withProviderCapabilityPluginAliases(providerPlugins, enabledProviders);
  const virtualModelProfiles = coreGatewayVirtualModelProfiles(config);
  const runtimeHost = options.runtimeHost ?? config.gateway.coreHost;
  const runtimePort = options.runtimePort ?? config.gateway.corePort;
  const coreEndpoint = endpoint(runtimeHost, runtimePort);
  const proxyPreloadFile = upstreamProxyUrl ? writeGatewayProxyPreloadFile() : undefined;
  const proxyEnv = upstreamProxyUrl
    ? { CCR_UPSTREAM_PROXY_URL: upstreamProxyUrl, CCR_UNDICI_MODULE: resolveUndiciProxyAgentModule() }
    : undefined;
  const builtinToolArtifacts = await fusionBuiltinToolArtifacts(
    virtualModelProfiles,
    coreEndpoint,
    coreAuthToken,
    browserWebSearchMcpIntegration,
    proxyPreloadFile,
    proxyEnv,
    {
      endpoint: `${endpoint(config.gateway.host, config.gateway.port)}${billingUsageSyncPath}`,
      header: billingUsageSyncHeader,
      token: billingUsageSyncToken
    }
  );
  const providers = [
    ...enabledProviders
      .flatMap((provider) => toCoreGatewayProviders(withCodexOauthProviderBaseUrl(provider, codexOauthProviderNames)))
      .filter((provider): provider is CoreGatewayProvider => Boolean(provider)),
    ...builtinToolArtifacts.providers
  ];
  const routerPlugin = options.native ? undefined : routerPluginConfig(config, options, coreAuthToken);
  const localAgentAuthProviderHookPlugin = localAgentAuthProviderHookPluginConfig(providerPluginsWithCapabilityAliases);
  const pluginAgentConfig = isRecord(pluginCoreGatewayConfig.agent) ? pluginCoreGatewayConfig.agent : {};
  const pluginMcpServers = Array.isArray(pluginAgentConfig.mcpServers) ? pluginAgentConfig.mcpServers : [];
  const externalMcpServers = dedupeMcpServers([
    ...pluginMcpServers,
    ...(config.agent?.mcpServers ?? []),
    ...(config.toolHub?.mcpServers ?? [])
  ]);
  const toolHubServer = toolHubMcpServer(config, externalMcpServers);
  const mediaMcpServer = mediaToolsMcpServer(config);
  const mcpServers = [
    ...builtinToolArtifacts.mcpServers,
    ...(mediaMcpServer ? [mediaMcpServer] : []),
    ...(toolHubServer ? [toolHubServer] : externalMcpServers)
  ];
  const fallbackMcpServer = fusionToolFallbackMcpServer(virtualModelProfiles, [
    ...builtinToolArtifacts.mcpServers,
    ...(mediaMcpServer ? [mediaMcpServer] : []),
    ...externalMcpServers
  ]);
  if (fallbackMcpServer) {
    mcpServers.push(fallbackMcpServer);
  }
  return {
    ...pluginCoreGatewayConfig,
    auth: {
      enabled: true,
      mode: "static_api_key",
      required: true,
      staticApiKeys: {
        keyBearerOnly: false,
        keyEnv: coreGatewayAuthTokenEnv,
        keyHeader: options.publicGatewayMode ? "authorization" : coreGatewayAuthHeader,
        keys: coreGatewayStaticAuthKeys(config, coreAuthToken, options)
      }
    },
    billing: {
      ...pluginBillingConfig,
      enabled: true
    },
    billingQueue: {
      enabled: false
    },
    billingWebhook: {
      enabled: false
    },
    // Seven 25 MB reference images expand to roughly 234 MB when encoded as
    // JSON data URLs, so the internal gateway must accept the complete media
    // request even though normal chat payloads are much smaller.
    bodyLimitBytes: 256 * 1024 * 1024,
    host: runtimeHost,
    mcpGateway: {
      enabled: false
    },
    port: runtimePort,
    plugins: [
      ...(routerPlugin ? [routerPlugin] : []),
      ...configuredGatewayPlugins,
      ...(localAgentAuthProviderHookPlugin ? [localAgentAuthProviderHookPlugin] : []),
      {
        enabled: true,
        key: upstreamHeaderSanitizerPluginKey,
        modulePath: resolveUpstreamHeaderSanitizerEntry()
      }
    ],
    upstreamTimeoutMs: Number(config.API_TIMEOUT_MS) || 0,
    agent: {
      ...pluginAgentConfig,
      mcpServers
    },
    rawTrace: buildRawTraceConfig(config, rawTraceSyncToken, {
      standaloneUsageCapture: options.publicGatewayMode === true
    }),
    providerPlugins: providerPluginsWithCapabilityAliases.map(withoutStaticLocalOauthAuth),
    providers,
    virtualModelProfiles
  };
}

function routerPluginConfig(
  config: AppConfig,
  options: CoreGatewayCompileOptions = {},
  coreAuthToken: string
): Record<string, unknown> | undefined {
  return {
    config: {
      appConfig: config,
      coreAuthToken,
      publicAuthKeys: options.publicAuthKeys,
      publicGatewayMode: options.publicGatewayMode === true
    },
    enabled: true,
    key: ccrRouterPluginKey,
    modulePath: resolveRouterPluginEntry()
  };
}

function coreGatewayStaticAuthKeys(
  config: AppConfig,
  coreAuthToken: string,
  options: CoreGatewayCompileOptions
): string[] {
  if (!options.publicGatewayMode) {
    return [coreAuthToken];
  }
  return uniqueStrings([
    coreAuthToken,
    ...(options.publicAuthKeys ?? []),
    ...(config.APIKEYS ?? []).map((apiKey) => apiKey.key),
    config.APIKEY
  ].map((key) => key?.trim()).filter((key): key is string => Boolean(key)));
}

function localAgentAuthProviderHookPluginConfig(providerPlugins: unknown[]): Record<string, unknown> | undefined {
  if (!providerPlugins.some((plugin) => isLocalAgentOauthProviderPlugin(plugin) || isOpenCodePublicFreeTierPlugin(plugin))) {
    return undefined;
  }
  return {
    config: { providerPlugins: providerPlugins.filter(isLocalAgentOauthProviderPlugin) },
    enabled: true,
    key: localAgentAuthProviderHookPluginKey,
    modulePath: resolveLocalAgentAuthProviderHookEntry()
  };
}

function withoutStaticLocalOauthAuth(plugin: unknown): unknown {
  if (!isRecord(plugin) || !isLocalAgentOauthProviderPlugin(plugin)) return plugin;
  // Static plugins run after module hooks. Only the live hook may set OAuth
  // authentication; its private config retains the import-time fallback.
  const { auth: _auth, ...rest } = plugin;
  if (!isRecord(rest.request) || !isRecord(rest.request.headers)) return rest;
  return {
    ...rest,
    request: {
      ...rest.request,
      headers: Object.fromEntries(Object.entries(rest.request.headers).filter(([key]) => key.toLowerCase() !== "authorization"))
    }
  };
}

function withProviderCapabilityPluginAliases(
  providerPlugins: unknown[],
  providers: GatewayProviderConfig[]
): unknown[] {
  const aliases: unknown[] = [];
  const explicitlyBoundProviderNames = new Set(
    providerPlugins
      .map((plugin) => isRecord(plugin) ? stringValue(plugin.providerName)?.toLowerCase() : undefined)
      .filter((name): name is string => Boolean(name))
  );
  for (const plugin of providerPlugins) {
    if (!isRecord(plugin)) {
      continue;
    }
    const providerName = stringValue(plugin.providerName);
    const key = stringValue(plugin.key);
    if (!providerName || !key) {
      continue;
    }
    const provider = providers.find((item) => item.name.trim().toLowerCase() === providerName.toLowerCase());
    if (!provider) {
      continue;
    }
    for (const runtimeProvider of toCoreGatewayProviders(provider)) {
      const runtimeProviderName = runtimeProvider.name.trim().toLowerCase();
      if (
        runtimeProviderName === providerName.toLowerCase() ||
        explicitlyBoundProviderNames.has(runtimeProviderName)
      ) {
        continue;
      }
      aliases.push({
        ...plugin,
        key: `${key}-runtime-${runtimeProvider.name}`,
        providerName: runtimeProvider.name
      });
    }
  }
  return [...providerPlugins, ...aliases];
}


function providerPluginEnabled(plugin: unknown): boolean {
  return !isRecord(plugin) || plugin.enabled !== false;
}


function withMissingCodexOauthProviderPlugins(
  providerPlugins: unknown[],
  explicitProviderPlugins: unknown[],
  providers: GatewayProviderConfig[]
): unknown[] {
  const codexAuth = readCodexAuth();
  if (!codexAuth?.accessToken && !codexAuth?.refreshToken) {
    return providerPlugins;
  }

  const codexOauthProviderNames = codexOauthLocalProviderNames(explicitProviderPlugins);
  const additions: unknown[] = [];
  for (const provider of providers) {
    if (!isLocalCodexOauthProvider(provider)) {
      continue;
    }
    const runtimeName = providerRuntimeId(provider);
    const capabilityName = providerCapabilityInternalName(provider, "openai_responses");
    if (
      codexOauthProviderNames.has(provider.name) ||
      codexOauthProviderNames.has(runtimeName) ||
      codexOauthProviderNames.has(capabilityName)
    ) {
      continue;
    }

    const keyPrefix = `ccr-local-agent-${providerNameSlug(runtimeName)}`;
    additions.push({
      codexOauth: {
        accessToken: codexAuth.accessToken,
        ...(codexAuth.accountId ? { accountId: codexAuth.accountId } : {}),
        refreshIfMissingAccessToken: true,
        refreshToken: codexAuth.refreshToken,
        required: true
      },
      key: `${keyPrefix}-codex-oauth-recovered`,
      providerName: provider.name
    });
  }

  return additions.length > 0 ? [...providerPlugins, ...additions] : providerPlugins;
}

function isLocalCodexOauthProvider(provider: GatewayProviderConfig): boolean {
  const protocol =
    normalizeProviderProtocol(provider.type) ??
    normalizeProviderProtocol(provider.provider) ??
    inferProtocol(provider);
  return protocol === "openai_responses" &&
    providerApiKeyValue(provider) === localAgentProviderApiKey &&
    normalizeCodexProviderBaseUrl(providerBaseUrlValue(provider)) === normalizeCodexProviderBaseUrl(codexDefaultBaseUrl);
}

function providerApiKeyValue(provider: GatewayProviderConfig): string {
  return provider.api_key || provider.apiKey || provider.apikey || "";
}

function providerBaseUrlValue(provider: GatewayProviderConfig): string {
  return provider.api_base_url || provider.baseurl || provider.baseUrl || "";
}

function normalizeCodexProviderBaseUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    url.search = "";
    url.pathname = url.pathname.replace(/\/+$/g, "");
    return url.toString().replace(/\/+$/g, "");
  } catch {
    return value.trim().replace(/\/+$/g, "");
  }
}

function providerNameSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "provider";
}


export function normalizeCoreGatewayVirtualModelProfiles(profiles: unknown[], config: AppConfig): unknown[] {
  return profiles.map((profile) => normalizeCoreGatewayVirtualModelProfile(profile, config));
}


export function coreGatewayUsageAttributionConfig(
  config: AppConfig
): Pick<AppConfig, "Providers" | "virtualModelProfiles"> {
  return {
    Providers: config.Providers,
    virtualModelProfiles: coreGatewayVirtualModelProfiles(config).flatMap(normalizeUsageVirtualModelProfile)
  };
}


function coreGatewayVirtualModelProfiles(config: AppConfig): unknown[] {
  const configuredProfiles = [
    ...(config.virtualModelProfiles ?? []),
    ...pluginService.getVirtualModelProfiles()
  ];
  return normalizeCoreGatewayVirtualModelProfiles(withCodexCompatibleVirtualModelProfiles(withFusionVirtualModelAliases(
    configuredProfiles
  )), config);
}


function normalizeUsageVirtualModelProfile(value: unknown): VirtualModelProfileConfig[] {
  if (!isRecord(value) || !isRecord(value.match)) {
    return [];
  }
  const match = {
    exactAliases: stringListValue(value.match.exactAliases),
    prefixes: stringListValue(value.match.prefixes),
    suffixes: stringListValue(value.match.suffixes)
  };
  if (match.exactAliases.length === 0 && match.prefixes.length === 0 && match.suffixes.length === 0) {
    return [];
  }
  return [{
    ...value,
    enabled: value.enabled !== false,
    match
  } as VirtualModelProfileConfig];
}


function normalizeCoreGatewayVirtualModelProfile(profile: unknown, config: AppConfig): unknown {
  if (!isRecord(profile)) {
    return profile;
  }

  let nextProfile: Record<string, unknown> | undefined;
  const baseModel = isRecord(profile.baseModel) ? profile.baseModel : undefined;
  const fixedModel = stringValue(baseModel?.fixedModel);
  const rewrittenFixedModel = fixedModel
    ? rewriteModelSelectorForCoreGatewayProfile(fixedModel, config, "anthropic_messages")
    : undefined;
  if (baseModel && rewrittenFixedModel && rewrittenFixedModel !== fixedModel) {
    nextProfile = {
      ...profile,
      baseModel: {
        ...baseModel,
        fixedModel: rewrittenFixedModel
      }
    };
  }

  const sourceProfile = nextProfile ?? profile;
  const metadata = isRecord(sourceProfile.metadata) ? sourceProfile.metadata : undefined;
  const fusionVision = isRecord(metadata?.fusionVision) ? metadata.fusionVision : undefined;
  const visionBaseUrl = stringValue(fusionVision?.baseUrl);
  const visionSelectorField = stringValue(fusionVision?.modelSelector) ? "modelSelector" : stringValue(fusionVision?.model) ? "model" : undefined;
  const visionSelector = visionSelectorField ? stringValue(fusionVision?.[visionSelectorField]) : undefined;
  const rewrittenVisionSelector = fusionVision && !visionBaseUrl && visionSelector
    ? rewriteModelSelectorForCoreGatewayProfile(visionSelector, config, "openai_chat_completions")
    : undefined;
  const visionFallbackModels = stringListValue(fusionVision?.fallbackModels);
  const rewrittenVisionFallbackModels = fusionVision && !visionBaseUrl
    ? uniqueStrings(visionFallbackModels.map((model) => rewriteModelSelectorForCoreGatewayProfile(model, config, "openai_chat_completions")))
    : visionFallbackModels;
  const visionFallbackModelsChanged = !stringArraysEqual(rewrittenVisionFallbackModels, visionFallbackModels);

  if (
    metadata &&
    fusionVision &&
    (
      (visionSelectorField && rewrittenVisionSelector && rewrittenVisionSelector !== visionSelector) ||
      visionFallbackModelsChanged
    )
  ) {
    nextProfile = {
      ...sourceProfile,
      metadata: {
        ...metadata,
        fusionVision: {
          ...fusionVision,
          ...(visionSelectorField && rewrittenVisionSelector ? { [visionSelectorField]: rewrittenVisionSelector } : {}),
          ...(visionFallbackModelsChanged ? { fallbackModels: rewrittenVisionFallbackModels } : {})
        }
      }
    };
  }

  const profileAfterVision = nextProfile ?? profile;
  const execution = isRecord(profileAfterVision.execution) ? profileAfterVision.execution : {};
  const profileWithoutToolLoopLimits = stringValue(execution.mode) === "decorate_only"
    ? profileAfterVision
    : {
        ...profileAfterVision,
        execution: {
          ...execution,
          // Core Gateway requires numeric values and supplies finite defaults when
          // either field is missing. MAX_SAFE_INTEGER is the internal no-limit
          // sentinel for both dimensions; request timeout and cancellation remain.
          maxToolCalls: unlimitedVirtualModelToolCalls,
          maxTurns: unlimitedVirtualModelToolTurns
        }
      };
  const profileAfterWebSearchToolName = normalizeFusionWebSearchProfileToolName(profileWithoutToolLoopLimits) ?? profileWithoutToolLoopLimits;
  const profileAfterWebSearchInstructions = withFusionWebSearchToolInstructions(profileAfterWebSearchToolName) ?? profileAfterWebSearchToolName;
  return withFusionVisionToolInstructions(profileAfterWebSearchInstructions) ?? profileAfterWebSearchInstructions;
}


function rewriteModelSelectorForCoreGatewayProfile(
  model: string,
  config: AppConfig,
  clientProtocol: GatewayProviderProtocol
): string | undefined {
  const normalized = normalizeRouteSelector(model);
  if (!normalized) {
    return undefined;
  }

  const publicModel = resolveGatewayPublicModelId(normalized, config) ?? normalized;
  const selector =
    resolveConfiguredProviderModelSelector(publicModel, config) ??
    resolveUniqueConfiguredProviderModelSelector(publicModel, config);
  if (!selector) {
    return publicModel;
  }

  const providerName = coreGatewayProviderSelectorName(selector.provider, clientProtocol, selector.model);
  return providerName ? `${providerName}/${selector.model}` : publicModel;
}


function coreGatewayProviderSelectorName(
  provider: GatewayProviderConfig,
  clientProtocol: GatewayProviderProtocol,
  model: string
): string | undefined {
  const capability = providerCapabilityForClientProtocol(provider, clientProtocol, model);
  const explicitCapabilities = normalizedProviderCapabilities(provider);
  const protocol = capability?.type ?? (explicitCapabilities.length === 0 ? providerProtocolForClientProtocol(provider, clientProtocol, model) : undefined);
  if (!protocol) {
    return undefined;
  }

  const credentials = sortProviderCredentialsForConfig(activeProviderCredentials(provider));
  if (credentials.length > 0) {
    return providerCredentialInternalName(provider, protocol, credentials[0]);
  }

  return capability ? providerCapabilityInternalName(provider, protocol) : providerRuntimeId(provider);
}

function stringArraysEqual(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}


function withCodexOauthRuntimeDefaults(providerPlugins: unknown[]): unknown[] {
  const codexAuth = readCodexAuth();
  return providerPlugins.map((plugin) => {
    if (!isLocalCodexOauthProviderPlugin(plugin)) {
      return plugin;
    }

    const codexOauth = localCodexOauthConfig(plugin);
    const nextCodexOauth = {
      ...codexOauth,
      ...(codexAuth?.accessToken ? { accessToken: codexAuth.accessToken } : {}),
      ...(codexAuth?.refreshToken ? { refreshToken: codexAuth.refreshToken } : {}),
      ...(codexAuth?.accountId ? { accountId: codexAuth.accountId } : {})
    };
    const nextPlugin: Record<string, unknown> = {
      ...plugin,
      codexOauth: nextCodexOauth,
      request: withCodexBackendRequestTransform(plugin.request)
    };

    if (codexAuth?.isFedrampAccount) {
      const currentAuth = isRecord(plugin.auth) ? plugin.auth : {};
      const currentHeaders = isRecord(currentAuth.headers) ? currentAuth.headers : {};
      nextPlugin.auth = {
        ...currentAuth,
        headers: {
          ...currentHeaders,
          "X-OpenAI-Fedramp": "true"
        }
      };
    }

    return nextPlugin;
  });
}


function withClaudeCodeOauthRuntimeDefaults(providerPlugins: unknown[]): unknown[] {
  if (!providerPlugins.some(isLocalClaudeCodeOauthProviderPlugin)) {
    return providerPlugins;
  }
  const oauth = readClaudeCodeOauth();
  if (!oauth?.accessToken) {
    return providerPlugins;
  }

  return providerPlugins.map((plugin) => {
    if (!isLocalClaudeCodeOauthProviderPlugin(plugin)) {
      return plugin;
    }
    const currentAuth = isRecord(plugin.auth) ? plugin.auth : {};
    const currentHeaders = isRecord(currentAuth.headers) ? currentAuth.headers : {};
    return {
      ...plugin,
      auth: {
        ...currentAuth,
        headers: {
          ...currentHeaders,
          authorization: `Bearer ${oauth.accessToken}`
        }
      }
    };
  });
}


async function withGrokOauthRuntimeDefaults(providerPlugins: unknown[]): Promise<unknown[]> {
  const grokAuth = await resolveGrokAuth().catch(() => readGrokAuth());
  if (!grokAuth?.accessToken || grokAccessTokenExpired(grokAuth)) {
    return providerPlugins;
  }

  return providerPlugins.map((plugin) => {
    if (!isLocalGrokOauthProviderPlugin(plugin)) {
      return plugin;
    }
    const currentAuth = isRecord(plugin.auth) ? plugin.auth : {};
    const currentHeaders = isRecord(currentAuth.headers) ? currentAuth.headers : {};
    const currentRequest = isRecord(plugin.request) ? plugin.request : {};
    const currentRequestHeaders = isRecord(currentRequest.headers) ? currentRequest.headers : {};
    const currentBodyRemove = Array.isArray(currentRequest.bodyRemove) ? currentRequest.bodyRemove : [];
    return {
      ...plugin,
      auth: {
        ...currentAuth,
        headers: {
          ...currentHeaders,
          authorization: `Bearer ${grokAuth.accessToken}`
        }
      },
      request: {
        ...currentRequest,
        bodyRemove: uniqueStrings([
          ...currentBodyRemove
            .map((value) => stringValue(value))
            .filter((value): value is string => Boolean(value)),
          "external_web_access"
        ]),
        headers: {
          ...currentRequestHeaders,
          "x-grok-client-identifier": "xai-grok-cli",
          "x-grok-client-version": grokClientVersion(),
          "x-grok-model-override": currentRequestHeaders["x-grok-model-override"] ?? "{{ model }}"
        },
        strict: currentRequest.strict ?? true
      }
    };
  });
}


async function withKimiOauthRuntimeDefaults(providerPlugins: unknown[]): Promise<unknown[]> {
  if (!providerPlugins.some(isLocalKimiOauthProviderPlugin)) {
    return providerPlugins;
  }
  const identityHeaders = kimiIdentityHeaders();
  return Promise.all(providerPlugins.map(async (plugin) => {
    if (!isLocalKimiOauthProviderPlugin(plugin)) {
      return plugin;
    }
    const oauth = isRecord(plugin.kimiOauth) ? plugin.kimiOauth : {};
    const oauthReference = {
      key: stringValue(oauth.key),
      oauthHost: stringValue(oauth.oauthHost) ?? stringValue(oauth.oauth_host)
    };
    const kimiAuth = await resolveKimiAuth(oauthReference).catch(() => readKimiAuth(oauthReference));
    const currentAuth = isRecord(plugin.auth) ? plugin.auth : {};
    const currentAuthHeaders = isRecord(currentAuth.headers) ? currentAuth.headers : {};
    const currentRequest = isRecord(plugin.request) ? plugin.request : {};
    const currentRequestHeaders = isRecord(currentRequest.headers) ? currentRequest.headers : {};
    return {
      ...plugin,
      auth: {
        ...currentAuth,
        headers: {
          ...currentAuthHeaders,
          ...(kimiAuth?.accessToken && !kimiAccessTokenExpired(kimiAuth)
            ? { authorization: `Bearer ${kimiAuth.accessToken}` }
            : {})
        }
      },
      request: {
        ...currentRequest,
        headers: {
          ...currentRequestHeaders,
          ...identityHeaders
        },
        strict: currentRequest.strict ?? true
      }
    };
  }));
}


function codexOauthLocalProviderNames(providerPlugins: unknown[]): Set<string> {
  const names = new Set<string>();
  for (const plugin of providerPlugins) {
    if (!isLocalCodexOauthProviderPlugin(plugin)) {
      continue;
    }
    addProviderNameVariants(names, stringValue(plugin.providerName));
  }
  return names;
}


function withCodexOauthProviderBaseUrl(
  provider: GatewayProviderConfig,
  codexOauthProviderNames: Set<string>
): GatewayProviderConfig {
  const protocol =
    normalizeProviderProtocol(provider.type) ??
    normalizeProviderProtocol(provider.provider) ??
    inferProtocol(provider);
  const names = [
    provider.name,
    providerRuntimeId(provider),
    providerCapabilityInternalName(provider, "openai_responses")
  ];
  if (!names.some((name) => codexOauthProviderNames.has(name))) {
    return provider;
  }

  if (protocol !== "openai_responses") {
    return provider;
  }

  const capabilities = Array.isArray(provider.capabilities)
    ? provider.capabilities.map((capability) => {
        const capabilityProtocol = normalizeProviderProtocol(capability.type);
        if (capabilityProtocol !== "openai_responses") {
          return capability;
        }
        return {
          ...capability,
          baseUrl: codexDefaultBaseUrl
        };
      })
    : provider.capabilities;

  return {
    ...provider,
    api_base_url: codexDefaultBaseUrl,
    baseUrl: codexDefaultBaseUrl,
    baseurl: codexDefaultBaseUrl,
    capabilities
  };
}


function isLocalCodexOauthProviderPlugin(value: unknown): value is Record<string, unknown> & { codexOauth: Record<string, unknown> } {
  if (!isRecord(value) || !isRecord(value.codexOauth)) {
    return false;
  }
  const key = stringValue(value.key)?.toLowerCase() ?? "";
  return key.startsWith("ccr-local-agent-") && key.includes("codex-oauth");
}


export function normalizeClaudeCodeOauthProviderPlugins(providerPlugins: unknown[]): unknown[] {
  return providerPlugins.map((plugin) => {
    if (!isLocalClaudeCodeOauthProviderPlugin(plugin)) {
      return plugin;
    }

    const auth = isRecord(plugin.auth) ? plugin.auth : {};
    const headers = isRecord(auth.headers) ? auth.headers : {};
    const configuredBeta = Object.entries(headers)
      .find(([name]) => name.trim().toLowerCase() === claudeCodeOauthBetaHeader)?.[1];
    const defaultBeta = mergeAnthropicBetaValues(
      configuredAnthropicBetaDefault(configuredBeta),
      claudeCodeOauthRequiredBeta
    );
    const normalizedHeaders = Object.fromEntries(
      Object.entries(headers).filter(([name]) => name.trim().toLowerCase() !== claudeCodeOauthBetaHeader)
    );

    return {
      ...plugin,
      auth: {
        ...auth,
        headers: {
          ...normalizedHeaders,
          [claudeCodeOauthBetaHeader]: {
            default: defaultBeta,
            from: `request.headers.${claudeCodeOauthBetaHeader}`
          }
        }
      }
    };
  });
}


function normalizeCoreProviderPluginNames(
  providerPlugins: unknown[],
  providers: GatewayProviderConfig[]
): unknown[] {
  return providerPlugins.map((plugin) => {
    if (!isRecord(plugin)) {
      return plugin;
    }
    const configuredName = stringValue(plugin.providerName);
    if (!configuredName) {
      return plugin;
    }
    const providerName = compiledProviderNameForPlugin(configuredName, providers);
    return providerName === configuredName ? plugin : { ...plugin, providerName };
  });
}


function compiledProviderNameForPlugin(
  configuredName: string,
  providers: GatewayProviderConfig[]
): string {
  for (const provider of providers) {
    const capabilities = normalizedProviderCapabilities(provider);
    if (capabilities.length === 0) {
      const protocol: GatewayProviderProtocol =
        normalizeProviderProtocol(provider.type) ??
        normalizeProviderProtocol(provider.provider) ??
        inferProtocol(provider);
      const normalizedConfiguredName = configuredName.trim().toLowerCase();
      if (
        providerRuntimeId(provider).toLowerCase() === normalizedConfiguredName ||
        provider.name.trim().toLowerCase() === normalizedConfiguredName ||
        providerCapabilityNameMatches(provider, protocol, configuredName)
      ) {
        return providerRuntimeId(provider);
      }
      continue;
    }

    for (const capability of capabilities) {
      if (providerCapabilityNameMatches(provider, capability.type, configuredName)) {
        return providerCapabilityInternalName(provider, capability.type);
      }
    }
  }

  return configuredName;
}


function configuredAnthropicBetaDefault(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (!isRecord(value)) {
    return undefined;
  }
  return stringValue(value.default);
}


function isLocalGrokOauthProviderPlugin(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) {
    return false;
  }
  const key = stringValue(value.key)?.toLowerCase() ?? "";
  return key.startsWith("ccr-local-agent-") && key.includes("grok-cli-oauth");
}


function isLocalKimiOauthProviderPlugin(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) {
    return false;
  }
  const key = stringValue(value.key)?.toLowerCase() ?? "";
  return key.startsWith("ccr-local-agent-") && key.includes("kimi-cli-oauth");
}


function withCodexBackendRequestTransform(request: unknown): Record<string, unknown> {
  const currentRequest = isRecord(request) ? request : {};
  const bodyRemove = Array.isArray(currentRequest.bodyRemove)
    ? currentRequest.bodyRemove.map((item) => stringValue(item)).filter((item): item is string => Boolean(item))
    : [];
  return {
    ...currentRequest,
    bodyRemove: uniqueStrings([...bodyRemove, "max_output_tokens", "stop"])
  };
}


function addProviderNameVariants(names: Set<string>, providerName: string | undefined): void {
  if (!providerName) {
    return;
  }
  names.add(providerName);
  const capabilitySeparatorIndex = providerName.indexOf("::");
  if (capabilitySeparatorIndex > 0) {
    names.add(providerName.slice(0, capabilitySeparatorIndex));
  }
}
