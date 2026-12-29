import { claudeProfileTiers, claudeProfileTierSelector, type ClaudeProfileTier } from "@ccr/core/agents/claude-app/profile-tiers";
import { profileApiKeyId } from "@ccr/core/profiles/api-key";
import { CLAUDE_DESKTOP_EFFORT_LEVELS, type ApiKeyConfig, type AppConfig, type DesktopBootstrapSettings, type ClaudeDesktopEffortLevel, type ProfileConfig, type ProviderModelPricing } from "@ccr/core/contracts/app";
import { buildClaudeAppGatewayModelRoutes, claudeAppGatewayProviderSupportsOneMillionContext, resolveClaudeAppGatewayRouteModel, type ClaudeAppGatewayInferenceModel } from "@ccr/core/agents/claude-app/gateway-routes";
import { claudeAppGatewayModelRouteOptions } from "@ccr/core/gateway/internal/shared";
import { filterModelIdsForProfile, profileForApiKey } from "@ccr/core/profiles/model-allowlist";
import { modelRegistryForConfig } from "@ccr/core/routing/model-registry";

export const desktopManagedBootstrapPath = "/api/ccr/desktop/bootstrap";
export const desktopManagedBootstrapHeaders = {
  "Cache-Control": "no-store",
  "Vary": "Authorization, X-API-Key"
};

type DesktopManagedModelPrice = {
  name: string;
  inputPerMtok: number;
  outputPerMtok: number;
  cacheReadPerMtok: number;
  cacheWritePerMtok: number;
};

type DesktopManagedModel = {
  entry: ClaudeAppGatewayInferenceModel;
  price?: DesktopManagedModelPrice;
};

export type DesktopManagedBootstrapResponse = {
  defaultModelEffort?: ClaudeDesktopEffortLevel;
  alwaysStartWithDefaultModel?: boolean;
  inferenceCredentialKind: "static";
  inferenceGatewayApiKey: string;
  inferenceGatewayAuthScheme: "bearer";
  inferenceGatewayBaseUrl: string;
  inferenceModels: ClaudeAppGatewayInferenceModel[];
  inferenceModelPricingEnabled?: boolean;
  isDesktopExtensionEnabled?: boolean;
  isDesktopExtensionSignatureRequired?: boolean;
  skipApprovalsEnabled?: boolean;
  disableBypassPermissionsMode?: boolean;
  skillScanningEnabled?: boolean;
  projectsEnabled?: boolean;
  projectCoordinatorEnabled?: boolean;
  builtinBrowserEnabled?: boolean;
  builtinBrowserDefaultDomainPolicy?: "allow";
  artifactsEnabled?: boolean;
  artifactsDeviceAccessEnabled?: boolean;
  modelPrefer1mContext?: boolean;
  claudeAiImport?: { enabled?: boolean; automatic3pImport?: boolean; exportEnabled?: boolean };
  allowedPluginMarketplaces?: Array<{
    source: "github";
    repo: string;
    expectedName: string;
    credentialKind: "anonymous";
    installationPreference: "available";
  }>;
  inferenceModelPricing?: DesktopManagedModelPrice[];
  inferenceProvider: "gateway";
};

type DesktopManagedBootstrapResult =
  | { status: 200; body: DesktopManagedBootstrapResponse }
  | { status: 401 | 403 | 404 | 503; body: { error: { message: string } } };

function bootstrapError(status: 401 | 403 | 404 | 503, message: string): DesktopManagedBootstrapResult {
  return { status, body: { error: { message } } };
}

/** Never derive the URL from request headers: Desktop will send its key to this address. */
function configuredGatewayUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return undefined;
    return url.href.replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

export type DesktopManagedPickerOptions = {
  defaultEffort?: string;
  featuredModels?: readonly string[];
  showEstimatedCost?: boolean;
};

function desktopPickerOptions(): DesktopManagedPickerOptions {
  return {
    defaultEffort: process.env.CCR_DESKTOP_BOOTSTRAP_DEFAULT_EFFORT,
    featuredModels: process.env.CCR_DESKTOP_BOOTSTRAP_FEATURED_MODELS?.split(","),
    showEstimatedCost: process.env.CCR_DESKTOP_BOOTSTRAP_ESTIMATED_COST === "1" ? true : undefined
  };
}

export function buildDesktopManagedInferenceModels(
  config: AppConfig,
  profile: ProfileConfig,
  options: DesktopManagedPickerOptions = {}
): ClaudeAppGatewayInferenceModel[] {
  return buildDesktopManagedModels(config, profile, options).map(({ entry }) => entry);
}

function desktopManagedModelPrice(name: string, pricing: ProviderModelPricing | undefined): DesktopManagedModelPrice | undefined {
  const valid = (rate: number | undefined): rate is number =>
    rate !== undefined && Number.isFinite(rate) && rate >= 0 && rate <= 10_000;
  const input = pricing?.inputUsdPerMillionTokens;
  const output = pricing?.outputUsdPerMillionTokens;
  if (!valid(input) || !valid(output)) return undefined;
  const read = pricing?.cacheReadUsdPerMillionTokens;
  // Desktop accepts one write rate, not separate TTLs. Prefer the usual 5-minute rate.
  const write = pricing?.cacheWrite5mUsdPerMillionTokens ?? pricing?.cacheWriteUsdPerMillionTokens ?? pricing?.cacheWrite1hUsdPerMillionTokens;
  return { name, inputPerMtok: input, outputPerMtok: output, cacheReadPerMtok: valid(read) ? read : input, cacheWritePerMtok: valid(write) ? write : input };
}

function buildDesktopManagedModels(config: AppConfig, profile: ProfileConfig, options: DesktopManagedPickerOptions): DesktopManagedModel[] {
  const routeOptions = {
    ...claudeAppGatewayModelRouteOptions,
    defaultTargetModel: profile.model
  };
  const routes = buildClaudeAppGatewayModelRoutes(config, routeOptions);
  const allowed = new Set(filterModelIdsForProfile(config, routes.map((route) => route.targetModel), profile));
  const registry = modelRegistryForConfig(config);
  const familyDefaults = new Map<string, ClaudeProfileTier>();
  const ambiguous = new Set<string>();
  for (const tier of claudeProfileTiers) {
    const selector = claudeProfileTierSelector(profile, tier);
    if (!selector) continue;
    const routeTarget = resolveClaudeAppGatewayRouteModel(selector, config, routeOptions, routes);
    const target = registry.resolve(routeTarget ?? selector.replace(/\[1m\]$/i, ""))?.canonicalSelector.toLowerCase();
    if (!target || ambiguous.has(target)) continue;
    // Desktop can assign only one tier per picker row. Do not mislabel a
    // shared deployment as one of several configured tiers.
    if (familyDefaults.has(target)) { familyDefaults.delete(target); ambiguous.add(target); }
    else familyDefaults.set(target, tier);
  }
  const seen = new Set<string>();
  // For a model advertised both with and without long context, use one Desktop
  // entry. Its supports1m/prefer1m flags select the long-context route.
  const longContext = new Set(routes.filter((route) => route.oneMillionContext).map((route) => route.targetModel));
  const entries = new Map<string, DesktopManagedModel>();
  for (const route of routes) {
    if (!allowed.has(route.targetModel) || seen.has(route.targetModel)) continue;
    seen.add(route.targetModel);
    const resolved = registry.resolveProviderModel(route.targetModel);
    const metadata = resolved?.provider.modelMetadata?.[resolved.model];
    const behavesAs = metadata?.desktopBehavesAs?.trim();
    const maxEffort = metadata?.desktopMaxEffort;
    const supports1m = longContext.has(route.targetModel) &&
      claudeAppGatewayProviderSupportsOneMillionContext(route.targetModel, config) !== false;
    const tier = familyDefaults.get(route.targetModel.toLowerCase());
    const entry: ClaudeAppGatewayInferenceModel = {
      ...(tier ? { anthropicFamilyTier: tier, isFamilyDefault: true as const } : {}),
      labelOverride: route.displayName,
      name: route.id,
      ...(supports1m ? { supports1m: true as const, prefer1m: true as const } : {}),
      ...(behavesAs ? { behavesAs } : {}),
      ...(maxEffort ? { maxEffort } : {})
    };
    entries.set(route.targetModel.toLowerCase(), { entry, price: options.showEstimatedCost ? desktopManagedModelPrice(entry.name, metadata?.pricing) : undefined });
  }
  const featured = options.featuredModels?.map((selector) => selector.trim().toLowerCase()).filter(Boolean);
  if (!featured?.length) return [...entries.values()];
  // This is a picker preference, not an inference allowlist. Keep the profile's
  // default first, even if the featured list doesn't mention it.
  const first = entries.keys().next().value;
  const selections = new Set([...(first ? [first] : []), ...featured]);
  return [...selections].flatMap((selector) => {
    const entry = entries.get(selector);
    return entry ? [entry] : [];
  });
}

function desktopCapabilityOptions(settings: DesktopBootstrapSettings | undefined) {
  const importOptions = {
    enabled: settings?.allowImport,
    automatic3pImport: settings?.automaticThirdPartyImport,
    exportEnabled: settings?.allowExport
  };
  return {
    isDesktopExtensionEnabled: settings?.allowExtensions,
    isDesktopExtensionSignatureRequired: settings?.requireSignedExtensions,
    skipApprovalsEnabled: settings?.allowSkipApprovals,
    disableBypassPermissionsMode: settings?.allowSkipApprovals === undefined ? undefined : !settings.allowSkipApprovals,
    skillScanningEnabled: settings?.scanUserSkills,
    projectsEnabled: settings?.allowProjects,
    projectCoordinatorEnabled: settings?.projectCoordinator,
    builtinBrowserEnabled: settings?.allowBrowser,
    builtinBrowserDefaultDomainPolicy: settings?.allowBrowser === true ? "allow" as const : undefined,
    artifactsEnabled: settings?.allowArtifacts,
    artifactsDeviceAccessEnabled: settings?.allowArtifactDevices,
    modelPrefer1mContext: settings?.prefer1m,
    ...(Object.values(importOptions).some((value) => value !== undefined) ? { claudeAiImport: importOptions } : {})
  };
}

export function createDesktopManagedBootstrapResponse(
  config: AppConfig,
  apiKey: ApiKeyConfig | undefined,
  gatewayUrl = process.env.CCR_DESKTOP_BOOTSTRAP_GATEWAY_URL,
  options = desktopPickerOptions()
): DesktopManagedBootstrapResult {
  const endpoint = configuredGatewayUrl(gatewayUrl);
  if (!endpoint) return bootstrapError(404, "Desktop managed bootstrap is not configured.");
  if (!apiKey) return bootstrapError(401, "A valid CCR profile API key is required.");
  const profile = profileForApiKey(config, apiKey);
  if (profile?.agent !== "claude-code" || profile.surface === "cli") {
    return bootstrapError(403, "A CCR API key for a Desktop-capable Claude Code profile is required.");
  }
  const settings = config.desktopBootstrap;
  const policy = settings?.policy;
  const showEstimatedCost = typeof policy?.inferenceModelPricingEnabled === "boolean"
    ? policy.inferenceModelPricingEnabled : settings?.showEstimatedCost ?? options.showEstimatedCost;
  const models = buildDesktopManagedModels(config, profile, { ...options, showEstimatedCost });
  const inferenceModels = models.map(({ entry }) => entry);
  const prices = models.flatMap(({ price }) => price ? [price] : []);
  const defaultEffort = settings?.defaultEffort ?? CLAUDE_DESKTOP_EFFORT_LEVELS.find((level) => level === options.defaultEffort?.trim());
  if (!inferenceModels.length) return bootstrapError(503, "No gateway models are available for this profile.");
  return {
    status: 200,
    body: {
      ...(defaultEffort ? { defaultModelEffort: defaultEffort } : {}),
      ...(profile.env?.CCR_DESKTOP_START_WITH_DEFAULT_MODEL === "1" ? { alwaysStartWithDefaultModel: true } : {}),
      ...desktopCapabilityOptions(settings),
      ...(settings?.officialPluginMarketplace ? { allowedPluginMarketplaces: [{
        source: "github" as const,
        repo: "anthropics/claude-plugins-official",
        expectedName: "claude-plugins-official",
        credentialKind: "anonymous" as const,
        installationPreference: "available" as const
      }] } : {}),
      ...policy,
      // Keep routing and credentials downstream of the policy overlay, even
      // when a caller supplies an unvalidated in-memory configuration.
      inferenceProvider: "gateway",
      inferenceCredentialKind: "static",
      inferenceGatewayApiKey: apiKey.key,
      inferenceGatewayAuthScheme: "bearer",
      inferenceGatewayBaseUrl: endpoint,
      inferenceModels,
      ...(showEstimatedCost === undefined ? {} : { inferenceModelPricingEnabled: showEstimatedCost }),
      inferenceModelPricing: showEstimatedCost ? prices : undefined
    }
  };
}

/** Preview the same bootstrap payload without placing a real CCR key in it. */
export function previewDesktopManagedBootstrap(config: AppConfig, profileId: string): Record<string, unknown> {
  const profile = config.profile.profiles.find((item) => item.id === profileId);
  if (!profile) throw new Error("Select a Claude Code profile for the Desktop bootstrap preview.");
  const result = createDesktopManagedBootstrapResponse(config, {
    id: profileApiKeyId(profile), key: "[redacted]", createdAt: ""
  });
  if (result.status !== 200) throw new Error(result.body.error.message);
  return JSON.parse(JSON.stringify(result.body, (key, value) =>
    /^(?:authorization|cookie|headers|otlpHeaders|api[-_]?key|token|password|secret|clientSecret)$/i.test(key)
      ? "[redacted]" : value));
}
