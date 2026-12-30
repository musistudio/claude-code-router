import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { isGatewayProviderEnabled, type AppConfig, type ProfileClientKind, type ProfileConfig, type RequestRouteTraceChange, type RouterBuiltInAgentRuleId, type RouterFallbackConfig, type RouterRule, type RouterRuleCondition } from "@ccr/core/contracts/app";
import { CONFIGDIR } from "@ccr/core/config/constants";
import { applyAgentRequestEnrichers } from "@ccr/core/agents/request-enricher";
import { buildClaudeAppGatewayModelRoutes, decodeClaudeAppGatewayRouteId, type ClaudeAppGatewayModelRoute, resolveClaudeAppGatewayRouteModel, stripClaudeAppGatewayOneMillionContextSuffix } from "@ccr/core/agents/claude-app/gateway-routes";
import { claudeAppGatewayModelRouteOptions } from "@ccr/core/gateway/internal/shared";
import { compileRouterConfig, type CompiledProfileRoutingConfig, type CompiledRouterConfig, type CompiledRouterRule } from "@ccr/core/routing/config-compiler";
import type { RouteDecision, RouteDiagnostic, RouteModelRef, RouteRequest, RouteSource } from "@ccr/core/routing/contracts";
import { ModelRegistry, normalizeRouteSelector, parseProviderModelSelector } from "@ccr/core/routing/model-registry";
import { requestProtocolForPath } from "@ccr/core/routing/protocol-endpoints";
import { RoutePolicyEngine, type RoutePolicy } from "@ccr/core/routing/policy-engine";
import type { RouteTraceObserver } from "@ccr/core/observability/route-trace";
import { applyCompiledRouteRewrite, isBodyModelCompiledRewrite, type CompiledRouteRewrite } from "@ccr/core/routing/rewrite";
import { buildRouteScriptInput } from "@ccr/core/routing/route-script-context";
import { normalizeRouteScriptResult } from "@ccr/core/routing/route-script-result";
import { calculateTokenCount } from "@ccr/core/routing/token-estimator";
import type { RouteScriptRuntime } from "@ccr/core/routing/route-script-runtime";
import { profileApiKeyId } from "@ccr/core/profiles/api-key";
import { isModelAllowedForProfile } from "@ccr/core/profiles/model-allowlist";

export { normalizeRouteSelector } from "@ccr/core/routing/model-registry";

type HeaderValue = string | string[] | undefined;

export type MutableRequestLike = RouteRequest;

export type ClaudeCodeRouterPluginOptions = {
  scriptRuntime?: RouteScriptRuntime;
  scriptValidationErrors?: ReadonlyMap<string, string>;
};

export type ClaudeCodeRouteDecision = {
  diagnostics: RouteDiagnostic[];
  fallback: RouterFallbackConfig;
  model?: string;
  reason: string;
  rejection?: {
    code: "model_not_configured";
    message: string;
    model: string;
  };
  sessionId?: string;
  source: RouteSource;
  tokenCount: number;
};

type UnknownModelRejection = NonNullable<ClaudeCodeRouteDecision["rejection"]>;
type ConfiguredRouteDecision = Omit<RouteDecision, "diagnostics"> & {
  rejection?: UnknownModelRejection;
};
type ResolvedConfiguredRouteDecision = ConfiguredRouteDecision & {
  policyId: string;
  ruleId?: string;
  ruleName?: string;
};

const requireFromHere = createRequire(__filename);

export class ClaudeCodeRouterPlugin {
  private readonly compiled: CompiledRouterConfig;
  private readonly event = new EventEmitter();
  private readonly requiresProviderTokenCount: boolean;
  private readonly scriptRuntime?: RouteScriptRuntime;

  constructor(private readonly config: AppConfig, options: ClaudeCodeRouterPluginOptions = {}) {
    this.compiled = compileRouterConfig(config, { scriptValidationErrors: options.scriptValidationErrors });
    this.scriptRuntime = options.scriptRuntime;
    // Provider selection consumes a plain token value after routing, including
    // Fusion base models. Keep that value when its routing setting is enabled.
    this.requiresProviderTokenCount = config.Providers.some(provider =>
      Object.values(provider.modelMetadata ?? {}).some(metadata => metadata.openRouterDiscountRouting?.enabled));
  }

  async routeRequest(input: {
    body: Record<string, unknown>;
    bodyOwnership?: "borrowed" | "owned";
    headers: Record<string, HeaderValue>;
    method: string;
    trace?: RouteTraceObserver;
    url: string;
  }): Promise<{ body: Record<string, unknown>; decision: ClaudeCodeRouteDecision }> {
    const body = input.bodyOwnership === "owned" ? input.body : cloneRecord(input.body);
    const request: MutableRequestLike = {
      body,
      headers: input.headers,
      log: console,
      method: input.method,
      url: input.url
    };
    applyAgentRequestEnrichers(request, [{
      enrich: (matchedRequest) => {
        const profile = resolveBuiltInAgentProfile(matchedRequest, this.config, "claude-code");
        injectClaudeCodeAgentToolDescription(matchedRequest.body, this.config, profile);
        injectClaudeCodeToolHubInstructions(matchedRequest.body, this.config);
        matchedRequest.builtInClaudeCodeSubagent = removeClaudeCodeBillingSystemHeader(matchedRequest.body);
        matchedRequest.builtInSubagentModel = extractAndRemoveClaudeCodeSubagentModelTag(matchedRequest.body);
      },
      id: "claude-code",
      matches: (candidate) => builtInAgentRouteMatches(candidate, this.config, "claude-code")
    }]);
    const sessionId = resolveSessionId(body, input.headers);
    let tokenCount: number | undefined;
    request.sessionId = sessionId;
    Object.defineProperty(request, "tokenCount", {
      enumerable: true,
      get: () => tokenCount ??= calculateTokenCount(body.messages, body.system, body.tools),
      set: (value: number) => { tokenCount = value; }
    });

    const customRouteStartedAt = Date.now();
    const requestedCustomModel = await this.resolveCustomRoute(request);
    if (this.config.CUSTOM_ROUTER_PATH) {
      input.trace?.capture({
        durationMs: Date.now() - customRouteStartedAt,
        kind: "decision",
        name: "customer.custom-router",
        phase: "routing",
        startedAtMs: customRouteStartedAt,
        target: requestedCustomModel ? { model: requestedCustomModel } : undefined
      });
    }
    const customModel = this.compiled.modelRegistry.resolve(requestedCustomModel);
    const customDiagnostic: RouteDiagnostic[] = requestedCustomModel && !customModel
      ? [{
          code: "custom-model-not-configured",
          message: `Custom router returned unconfigured model "${requestedCustomModel}".`,
          model: requestedCustomModel,
          source: "custom"
        }]
      : [];
    const routeDecisionStartedAt = Date.now();
    const runtimeDiagnostics: RouteDiagnostic[] = [];
    const configuredDecision = await resolveConfiguredRouteDecision(request, this.config, this.compiled, customModel, {
      knownTokenCount: () => tokenCount,
      runtimeDiagnostics,
      scriptRuntime: this.scriptRuntime,
      trace: input.trace
    });
    const traceDecision = {
      diagnostics: [...this.compiled.diagnostics, ...customDiagnostic, ...runtimeDiagnostics],
      policyId: configuredDecision.policyId,
      reason: configuredDecision.reason,
      ...(configuredDecision.ruleId ? { ruleId: configuredDecision.ruleId } : {}),
      ...(configuredDecision.ruleName ? { ruleName: configuredDecision.ruleName } : {}),
      source: configuredDecision.source
    };
    const previousModel = body.model;
    const selectedModel = configuredDecision.model?.selector;
    const modelChange: RequestRouteTraceChange | undefined = selectedModel === undefined || Object.is(previousModel, selectedModel)
      ? undefined
      : {
          ...(previousModel === undefined ? {} : { before: previousModel }),
          after: selectedModel,
          operation: previousModel === undefined ? "add" : "replace",
          path: "/body/model",
          scope: "body"
        };
    if (modelChange) {
      body.model = selectedModel;
    }
    input.trace?.capture({
      changes: modelChange ? [modelChange] : [],
      decision: traceDecision,
      durationMs: Date.now() - routeDecisionStartedAt,
      kind: "decision",
      name: routeDecisionTraceName(configuredDecision),
      phase: "routing",
      startedAtMs: routeDecisionStartedAt,
      target: configuredDecision.model ? {
        model: configuredDecision.model.selector,
        ...(configuredDecision.model.kind === "provider" ? { provider: configuredDecision.model.provider.name } : {})
      } : undefined
    });
    if (configuredDecision.rewrites.length) {
      for (const rewrite of configuredDecision.rewrites) {
        if (selectedModel !== undefined && isBodyModelCompiledRewrite(rewrite)) {
          continue;
        }
        const rewriteStartedAt = Date.now();
        const change = applyCompiledRouteRewrite(rewrite, request);
        input.trace?.capture({
          changes: change ? [change] : [],
          decision: traceDecision,
          durationMs: Date.now() - rewriteStartedAt,
          kind: "mutation",
          name: `customer.rewrite:${rewrite.operation ?? "set"}:${rewrite.key}`,
          phase: "routing",
          startedAtMs: rewriteStartedAt
        });
      }
    }
    const routedModel = configuredDecision.model?.selector ?? readString(body.model);

    return {
      body,
      decision: {
        diagnostics: [...this.compiled.diagnostics, ...customDiagnostic, ...runtimeDiagnostics],
        fallback: configuredDecision.fallback,
        model: routedModel,
        reason: configuredDecision.reason,
        ...(configuredDecision.rejection ? { rejection: configuredDecision.rejection } : {}),
        sessionId,
        source: configuredDecision.source,
        tokenCount: this.requiresProviderTokenCount ? request.tokenCount ?? 0 : tokenCount ?? 0
      }
    };
  }

  countTokens(body: Record<string, unknown>) {
    return {
      input_tokens: calculateTokenCount(body.messages, body.system, body.tools)
    };
  }

  getRouteDiagnostics(): RouteDiagnostic[] {
    return [...this.compiled.diagnostics];
  }

  private async resolveCustomRoute(request: MutableRequestLike): Promise<string | undefined> {
    const routerPath = this.config.CUSTOM_ROUTER_PATH;
    if (!routerPath) {
      return undefined;
    }

    try {
      const resolvedRouterPath = resolveCustomRouterModule(routerPath);
      delete requireFromHere.cache[resolvedRouterPath];
      const loaded = requireFromHere(resolvedRouterPath) as unknown;
      const customRouter = typeof loaded === "function" ? loaded : readDefaultFunction(loaded);
      if (!customRouter) {
        request.log.warn(`Custom router does not export a function: ${routerPath}`);
        return undefined;
      }
      const result = await customRouter(request, this.config, { event: this.event });
      return normalizeRouteSelector(typeof result === "string" ? result : undefined);
    } catch (error) {
      request.log.error(`Failed to load custom router "${routerPath}": ${formatError(error)}`);
      return undefined;
    }
  }
}

function resolveCustomRouterModule(routerPath: string): string {
  const resolved = requireFromHere.resolve(resolveLocalModulePath(routerPath, "Custom router"));
  assertJavaScriptModulePath(resolved, "Custom router");
  return resolved;
}

function resolveLocalModulePath(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} path is required.`);
  }

  const expanded = expandHome(trimmed);
  if (path.isAbsolute(expanded)) {
    return expanded;
  }
  if (isProtocolSpecifier(expanded)) {
    throw new Error(`${label} must be a local JavaScript file path, not a URL or protocol specifier.`);
  }
  if (!expanded.startsWith(".")) {
    throw new Error(`${label} must be an explicit local JavaScript path. Package specifiers are not loaded from configuration.`);
  }

  const resolved = path.resolve(CONFIGDIR, expanded);
  if (!isPathInside(resolved, CONFIGDIR)) {
    throw new Error(`${label} relative paths must stay inside the CCR config directory.`);
  }
  return resolved;
}

function assertJavaScriptModulePath(resolved: string, label: string): void {
  const extension = path.extname(resolved).toLowerCase();
  if (![".cjs", ".js", ".mjs"].includes(extension)) {
    throw new Error(`${label} must resolve to a JavaScript module file.`);
  }
}

function expandHome(value: string): string {
  if (value === "~") {
    return os.homedir();
  }
  if (value.startsWith("~/")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function isProtocolSpecifier(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value);
}

function isPathInside(file: string, root: string): boolean {
  const relative = path.relative(root, file);
  return relative === "" || (Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative));
}

type RouteResolutionRuntime = {
  knownTokenCount?: () => number | undefined;
  runtimeDiagnostics: RouteDiagnostic[];
  scriptRuntime?: RouteScriptRuntime;
  trace?: RouteTraceObserver;
};

type RouteAuthContext = {
  apiKeyId?: string;
  profileId?: string;
};

async function resolveConfiguredRouteDecision(
  request: MutableRequestLike,
  config: AppConfig,
  compiled: CompiledRouterConfig,
  customModel: RouteModelRef | undefined,
  runtime: RouteResolutionRuntime
): Promise<ResolvedConfiguredRouteDecision> {
  const requestedModel = readString(request.body.model);
  const explicitModel = normalizeRouteSelector(requestedModel);
  const authenticatedProfile = resolveAuthenticatedAnyProfile(request, config);
  const auth = routeAuthContext(request, authenticatedProfile);
  const profileRouting = authenticatedProfile ? compiled.profileRoutings.find((entry) => entry.profile.id === authenticatedProfile.id && entry.active) : undefined;
  const defaultFallback = compiled.fallback;
  const strictExplicitModel = config.Router.unknownModel === "error" && parseProviderModelSelector(explicitModel)
    ? explicitModel
    : undefined;
  const resolvedExplicitModel = compiled.modelRegistry.resolve(explicitModel) ?? compiled.modelRegistry.resolve(
    explicitModel
      ? resolveClaudeAppGatewayRouteModel(explicitModel, config, claudeAppGatewayModelRouteOptions)
      : undefined
  ) ?? resolveStrictRouteModel(strictExplicitModel, request, config, compiled.modelRegistry);
  const unknownClientModel = Boolean(strictExplicitModel) && !resolvedExplicitModel;
  const explicitDecision: ConfiguredRouteDecision | undefined = resolvedExplicitModel
    ? {
        fallback: defaultFallback,
        model: resolvedExplicitModel,
        reason: "default",
        rewrites: [],
        source: "default"
      }
    : undefined;
  const builtInDecision = unknownClientModel
    ? undefined
    : resolveBuiltInAgentRouteDecision(request, config, compiled.modelRegistry, defaultFallback);
  const subagentEnvDecision = resolveBuiltInClaudeCodeSubagentEnvRouteDecision(
    request,
    config,
    compiled.modelRegistry,
    defaultFallback
  );
  const clientModelDecision = explicitDecision && explicitClientModelCanOverrideBuiltInClaudeCodeRoute(
    request,
    config,
    compiled.modelRegistry,
    explicitDecision.model
  )
    ? explicitDecision
    : undefined;
  const ruleBaseDecision = subagentEnvDecision ?? clientModelDecision ?? builtInDecision;
  const profilePolicies: Array<RoutePolicy<MutableRequestLike, ConfiguredRouteDecision>> = profileRouting
    ? profileRouting.rules.map((rule): RoutePolicy<MutableRequestLike, ConfiguredRouteDecision> => ({
        evaluate: async (context) => {
          const policyId = profileRulePolicyId(profileRouting, rule);
          const decision = await resolveRouterRule(rule, context, compiled, runtime, {
            auth,
            defaultFallback,
            policyId,
            source: "profile"
          });
          if (!decision || decision.rewrites.some(isBodyModelCompiledRewrite)) {
            return decision;
          }
          return ruleBaseDecision
            ? mergeConfiguredRouteDecisions(ruleBaseDecision, decision)
            : decision;
        },
        id: profileRulePolicyId(profileRouting, rule)
      }))
    : [];
  const policies: Array<RoutePolicy<MutableRequestLike, ConfiguredRouteDecision>> = [
    {
      evaluate: () => customModel
        ? {
            fallback: defaultFallback,
            model: customModel,
            reason: "custom-router",
            rewrites: [],
            source: "custom"
          }
        : undefined,
      id: "custom"
    },
    {
      evaluate: (context) => resolveBuiltInClaudeCodeSubagentRouteDecision(
        context,
        config,
        compiled.modelRegistry,
        defaultFallback
      ),
      id: "builtin-agent-claude-code-subagent"
    },
    ...profilePolicies,
    ...compiled.rules.map((rule): RoutePolicy<MutableRequestLike, ConfiguredRouteDecision> => ({
      evaluate: async (context) => {
        const decision = await resolveRouterRule(rule, context, compiled, runtime, {
          auth,
          defaultFallback,
          policyId: `rule:${rule.rule.id}`,
          source: "rule"
        });
        if (!decision || decision.rewrites.some(isBodyModelCompiledRewrite)) {
          return decision;
        }
        return ruleBaseDecision
          ? mergeConfiguredRouteDecisions(ruleBaseDecision, decision)
          : decision;
      },
      id: `rule:${rule.rule.id}`
    })),
    {
      evaluate: () => subagentEnvDecision,
      id: "builtin-agent-claude-code-subagent-env"
    },
    {
      evaluate: () => clientModelDecision,
      id: "client-model"
    },
    {
      evaluate: () => builtInDecision,
      id: builtInDecision ? builtInAgentPolicyId(builtInDecision) : "builtin-agent"
    },
    {
      evaluate: () => ({
        fallback: defaultFallback,
        model: undefined,
        reason: "default",
        rewrites: [],
        source: "default"
      }),
      id: "default"
    }
  ];
  const match = await new RoutePolicyEngine(policies).evaluate(request);
  if (match) {
    const compiledRule = findMatchedCompiledRule(match.policyId, compiled);
    const matchedDecision: ResolvedConfiguredRouteDecision = {
      ...match.decision,
      policyId: match.policyId,
      ...(compiledRule ? { ruleId: compiledRule.rule.id, ruleName: compiledRule.rule.name } : {})
    };
    if (matchedDecision.rejection) {
      pushUnknownModelDiagnostic(runtime, matchedDecision.rejection, matchedDecision.source);
      return matchedDecision;
    }
    if (unknownClientModel && !matchedDecision.model && !matchedDecision.rewrites.some(isBodyModelCompiledRewrite)) {
      const rejection = unknownModelRejection("Model", requestedModel ?? explicitModel ?? "");
      const decision: ResolvedConfiguredRouteDecision = {
        fallback: defaultFallback,
        model: undefined,
        policyId: "default",
        reason: "default",
        rejection,
        rewrites: [],
        source: "default"
      };
      pushUnknownModelDiagnostic(runtime, rejection, "default");
      return decision;
    }
    return matchedDecision;
  }
  return {
    fallback: defaultFallback,
    model: resolvedExplicitModel,
    policyId: "default",
    reason: "default",
    rewrites: [],
    source: "default"
  };
}

function profileRulePolicyId(
  profileRouting: CompiledProfileRoutingConfig,
  rule: CompiledRouterRule
): string {
  return `profile:${profileRouting.profile.id}:rule:${rule.rule.id}`;
}

function findMatchedCompiledRule(
  policyId: string,
  compiled: CompiledRouterConfig
): CompiledRouterRule | undefined {
  if (policyId.startsWith("rule:")) {
    return compiled.rules.find((rule) => `rule:${rule.rule.id}` === policyId);
  }
  for (const profileRouting of compiled.profileRoutings) {
    const matched = profileRouting.rules.find((rule) => profileRulePolicyId(profileRouting, rule) === policyId);
    if (matched) {
      return matched;
    }
  }
  return undefined;
}

function mergeConfiguredRouteDecisions(
  base: ConfiguredRouteDecision,
  override: ConfiguredRouteDecision
): ConfiguredRouteDecision {
  const rewrites = [...base.rewrites, ...override.rewrites];
  return {
    fallback: override.fallback ?? base.fallback,
    model: override.model ?? base.model,
    reason: override.reason,
    source: override.source,
    rewrites
  };
}

function resolveBuiltInClaudeCodeSubagentRouteDecision(
  request: MutableRequestLike,
  config: AppConfig,
  modelRegistry: ModelRegistry,
  fallback: RouterFallbackConfig
): ConfiguredRouteDecision | undefined {
  if (!builtInAgentRouteMatches(request, config, "claude-code")) {
    return undefined;
  }
  const target = normalizeRouteSelector(request.builtInSubagentModel);
  if (!target || isSubagentModelPlaceholder(target)) {
    return undefined;
  }
  const discoveredTarget = resolveClaudeAppGatewayRouteModel(target, config, claudeAppGatewayModelRouteOptions);
  const strict = config.Router.unknownModel === "error";
  const configuredTarget = modelRegistry.resolve(discoveredTarget ?? target) ??
    (strict ? resolveStrictRouteModel(target, request, config, modelRegistry) : undefined);
  if (configuredTarget) {
    return {
      fallback,
      model: configuredTarget,
      reason: "builtin:claude-code-subagent",
      rewrites: [],
      source: "subagent",
    };
  }
  if (!strict) {
    return undefined;
  }
  return {
    fallback,
    model: undefined,
    reason: "builtin:claude-code-subagent",
    rejection: unknownModelRejection("Subagent model", target),
    rewrites: [],
    source: "subagent"
  };
}

function resolveBuiltInClaudeCodeSubagentEnvRouteDecision(
  request: MutableRequestLike,
  config: AppConfig,
  modelRegistry: ModelRegistry,
  fallback: RouterFallbackConfig
): ConfiguredRouteDecision | undefined {
  if (!builtInAgentRouteMatches(request, config, "claude-code")) {
    return undefined;
  }
  if (request.builtInClaudeCodeSubagent !== true) {
    return undefined;
  }
  const profile = resolveAuthenticatedProfile(request, config, "claude-code");
  const configuredTarget = resolveConfiguredClaudeCodeModel(
    profile?.env?.[claudeCodeSubagentModelEnv],
    config,
    modelRegistry
  );
  const requestedTarget = resolveConfiguredClaudeCodeModel(
    readString(request.body.model),
    config,
    modelRegistry
  );
  if (
    !configuredTarget ||
    !requestedTarget ||
    configuredTarget.canonicalSelector.toLowerCase() !== requestedTarget.canonicalSelector.toLowerCase()
  ) {
    return undefined;
  }
  return {
    fallback,
    model: configuredTarget,
    reason: "builtin:claude-code-subagent-env",
    rewrites: [],
    source: "subagent"
  };
}

function resolveConfiguredClaudeCodeModel(
  selector: string | undefined,
  config: AppConfig,
  modelRegistry: ModelRegistry
): RouteModelRef | undefined {
  const target = normalizeRouteSelector(selector);
  const discoveredTarget = target
    ? resolveClaudeAppGatewayRouteModel(target, config, claudeAppGatewayModelRouteOptions)
    : undefined;
  const strippedTarget = target
    ? stripClaudeAppGatewayOneMillionContextSuffix(target)
    : undefined;
  const targetHasOneMillionContextSuffix = Boolean(target && strippedTarget && target !== strippedTarget);
  const candidates: Array<{ canonicalize?: boolean; selector?: string }> = [
    { selector: discoveredTarget },
    { canonicalize: targetHasOneMillionContextSuffix, selector: strippedTarget },
    { selector: target }
  ];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate.selector) {
      continue;
    }
    const key = candidate.selector.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const resolved = modelRegistry.resolve(candidate.selector);
    if (resolved) {
      return candidate.canonicalize
        ? { ...resolved, selector: resolved.canonicalSelector }
        : resolved;
    }
  }
  return undefined;
}

function explicitClientModelCanOverrideBuiltInClaudeCodeRoute(
  request: MutableRequestLike,
  config: AppConfig,
  modelRegistry: ModelRegistry,
  explicitModel: RouteModelRef | undefined
): boolean {
  if (!builtInAgentRouteMatches(request, config, "claude-code")) {
    return true;
  }
  if (request.builtInClaudeCodeSubagent === true) {
    return false;
  }
  const profile = resolveAuthenticatedProfile(request, config, "claude-code");
  const configuredSubagentModel = resolveConfiguredClaudeCodeModel(
    profile?.env?.[claudeCodeSubagentModelEnv],
    config,
    modelRegistry
  );
  return !configuredSubagentModel || !explicitModel ||
    configuredSubagentModel.canonicalSelector.toLowerCase() !== explicitModel.canonicalSelector.toLowerCase();
}

function resolveBuiltInAgentRouteDecision(
  request: MutableRequestLike,
  config: AppConfig,
  modelRegistry: ModelRegistry,
  fallback: RouterFallbackConfig
): ConfiguredRouteDecision | undefined {
  const grokInternalDecision = resolveGrokInternalRouteDecision(request, config, modelRegistry, fallback);
  if (grokInternalDecision) {
    return grokInternalDecision;
  }
  for (const agent of builtInAgentRuleIds) {
    if (!builtInAgentRouteMatches(request, config, agent)) {
      continue;
    }
    const target = agent === "claude-code"
      ? resolveBuiltInClaudeCodeRouteTarget(request, config, modelRegistry)
      : modelRegistry.resolve(resolveBuiltInAgentRouteTarget(request, config, agent));
    if (!target) {
      continue;
    }
    return {
      fallback,
      model: target,
      reason: `builtin:${agent}`,
      rewrites: [],
      source: "builtin",
    };
  }
  return undefined;
}

function resolveGrokInternalRouteDecision(
  request: MutableRequestLike,
  config: AppConfig,
  modelRegistry: ModelRegistry,
  fallback: RouterFallbackConfig
): ConfiguredRouteDecision | undefined {
  const requestedModel = normalizeRouteSelector(readString(request.body.model));
  if (requestedModel?.toLowerCase() !== "grok-build") {
    return undefined;
  }
  const profile = resolveAuthenticatedProfile(request, config, "grok");
  const userAgent = readRequestHeader(request.headers, "user-agent")?.toLowerCase() ?? "";
  const target = userAgent.includes("grok")
    ? modelRegistry.resolve(resolveGrokProfileRouteTarget(config, profile?.model))
    : undefined;
  if (!target) {
    return undefined;
  }
  return {
    fallback,
    model: target,
    reason: "builtin:grok-internal",
    rewrites: [],
    source: "builtin"
  };
}

function resolveGrokProfileRouteTarget(config: AppConfig, profileModel: string | undefined): string | undefined {
  const configured = normalizeRouteSelector(profileModel);
  if (configured) {
    return configured;
  }
  const enabledProviders = config.Providers.filter(isGatewayProviderEnabled);
  const preferred = enabledProviders.find((provider) => provider.name === config.preferredProvider) ?? enabledProviders[0];
  return preferred?.name && preferred.models[0]
    ? `${preferred.name}/${preferred.models[0]}`
    : undefined;
}

const builtInAgentRuleIds: RouterBuiltInAgentRuleId[] = ["claude-code", "codex"];

function builtInAgentRouteMatches(
  request: MutableRequestLike,
  config: AppConfig,
  agent: RouterBuiltInAgentRuleId
): boolean {
  const profile = resolveBuiltInAgentProfile(request, config, agent);
  if (!profile) {
    return false;
  }
  if (profile.routing?.enhancedRoute === false) {
    return false;
  }
  const userAgent = readRequestHeader(request.headers, "user-agent")?.toLowerCase() ?? "";
  return userAgent.includes(builtInAgentUserAgentNeedle(agent));
}

function resolveBuiltInAgentProfile(
  request: MutableRequestLike,
  config: AppConfig,
  agent: RouterBuiltInAgentRuleId
) {
  return resolveAuthenticatedProfile(request, config, agent);
}

function resolveAuthenticatedProfile(
  request: MutableRequestLike,
  config: AppConfig,
  agent: ProfileClientKind
) {
  const profile = resolveAuthenticatedAnyProfile(request, config);
  return profile?.agent === agent ? profile : undefined;
}

function resolveAuthenticatedAnyProfile(
  request: MutableRequestLike,
  config: AppConfig
) {
  if (config.profile.enabled === false) {
    return undefined;
  }
  const authenticatedApiKeyId = readRequestHeader(request.headers, "x-auth-api-key-id")?.trim();
  if (!authenticatedApiKeyId) {
    return undefined;
  }
  return config.profile.profiles.find((profile) =>
    profile.enabled &&
    profileApiKeyId(profile.id || profile.name || profile.agent) === authenticatedApiKeyId
  );
}

function routeAuthContext(
  request: MutableRequestLike,
  profile: ProfileConfig | undefined
): RouteAuthContext {
  const apiKeyId = readRequestHeader(request.headers, "x-auth-api-key-id")?.trim();
  return {
    ...(apiKeyId ? { apiKeyId } : {}),
    ...(profile?.id ? { profileId: profile.id } : {})
  };
}

function resolveBuiltInAgentRouteTarget(
  request: MutableRequestLike,
  config: AppConfig,
  agent: RouterBuiltInAgentRuleId
): string | undefined {
  return normalizeRouteSelector(resolveBuiltInAgentProfile(request, config, agent)?.model);
}

function resolveBuiltInClaudeCodeRouteTarget(
  request: MutableRequestLike,
  config: AppConfig,
  modelRegistry: ModelRegistry
): RouteModelRef | undefined {
  return resolveConfiguredClaudeCodeModel(
    resolveBuiltInAgentRouteTarget(request, config, "claude-code"),
    config,
    modelRegistry
  );
}

function builtInAgentUserAgentNeedle(agent: RouterBuiltInAgentRuleId): string {
  return agent === "claude-code" ? "claude" : "codex";
}

const ccrSubagentModelOpenTag = "<CCR-SUBAGENT-MODEL>";
const ccrSubagentModelCloseTag = "</CCR-SUBAGENT-MODEL>";
const ccrSubagentModelTagExample = `${ccrSubagentModelOpenTag}Provider/model${ccrSubagentModelCloseTag}`;
const ccrSubagentModelPlaceholder = "provider/model";
const claudeCodeBillingSystemHeaderPrefix = "x-anthropic-billing-header";
const claudeCodeSubagentModelEnv = "CLAUDE_CODE_SUBAGENT_MODEL";
const ccrSubagentToolModelInstruction =
  `CCR subagent routing is enabled. When calling this tool, the prompt parameter MUST start with ` +
  `${ccrSubagentModelTagExample} on its own first line, replacing Provider/model with the best client model ID from the list below. ` +
  `When the tool model field accepts exact strings, set it to the same client model ID so the client initializes the child with the correct model limits. ` +
  `CCR consumes the tag, removes it from the prompt, and routes the spawned agent request to that model. ` +
  `If the model field only permits built-in aliases, leave it unset and use the tag as the routing fallback. ` +
  `Do not omit the tag or put it in description or subagent_type. ` +
  `中文要求：调用该工具时，prompt 参数第一行必须写入 ${ccrSubagentModelTagExample}，并将 Provider/model 替换成列表中的客户端模型 ID；若 model 字段支持任意字符串，也必须使用同一个 ID。`;
const ccrWorkflowSubagentModelInstruction =
  `CCR workflow subagent routing is enabled. When this workflow creates Agent/Task subagents, each spawned agent prompt MUST start with ` +
  `${ccrSubagentModelTagExample} on its own first line, replacing Provider/model with the best client model ID from the list below. ` +
  `Set each spawned agent's model option to that same client model ID when the agent API accepts exact strings. ` +
  `Put the tag inside the Agent/Task prompt created by the workflow, not in the workflow description or subagent_type. ` +
  `CCR consumes the tag from the spawned agent request, removes it, and routes that request to the selected model. ` +
  `中文要求：Workflow 中创建 Agent/Task 时，每个被创建 agent 的 prompt 第一行必须写入 ${ccrSubagentModelTagExample}，并替换成列表中的客户端模型 ID；若 agent API 支持任意模型字符串，也必须将 model 设为同一个 ID。`;
const ccrSubagentPromptFieldInstruction =
  `CCR subagent routing is enabled. This prompt string MUST start with ${ccrSubagentModelTagExample} on its own first line, ` +
  `with Provider/model replaced by one client model ID from the list below. When the adjacent model field accepts exact strings, use the same client model ID there. ` +
  `Put the subagent task after that line; CCR removes the tag before the subagent runs. ` +
  `中文要求：这个 prompt 字符串第一行必须是替换后的模型标签，后面再写 subagent 任务正文。`;
type ClaudeCodeSubagentToolKind = "subagent" | "workflow";
const claudeCodeAgentToolNames = new Set(["agent", "task"]);
const claudeCodeWorkflowToolNames = new Set(["workflow"]);
const ccrToolHubSystemInstructionMarker = "CCR ToolHub tool resolution is enabled.";

function claudeCodeToolName(tool: Record<string, unknown>): string | undefined {
  const functionSpec = isRecord(tool.function) ? tool.function : undefined;
  return readString(tool.name) ?? readString(functionSpec?.name);
}

function normalizeClaudeCodeToolName(toolName: string | undefined): string {
  return toolName?.toLowerCase().replace(/[-._]/g, "") ?? "";
}

function injectClaudeCodeToolHubInstructions(body: Record<string, unknown>, config: AppConfig): void {
  if (!config.toolHub?.enabled || !Array.isArray(body.tools)) {
    return;
  }
  const toolNames = claudeCodeToolHubToolNames(body.tools);
  if (!toolNames.resolve) {
    return;
  }
  const invokeName = toolNames.invoke ?? "tool_hub.invoke";
  appendSystemInstruction(body, [
    ccrToolHubSystemInstructionMarker,
    `The ToolHub search/resolution tool is ${toolNames.resolve}; call this actual tool, do not merely mention its name in text.`,
    `You MUST call the ToolHub search/resolution tool ${toolNames.resolve} before answering any request that asks about external services, installed MCP capabilities, business APIs, orders, coupons, stores, accounts, available tools, or capabilities that are not already obvious from the eager tools.`,
    `Do this even if the user did not mention ToolHub or ${toolNames.resolve}. Only skip the ToolHub search/resolution tool when the request is clearly local code/file/shell work or simple conversation that does not need an external or MCP capability.`,
    `If ${toolNames.resolve} returns selected tools, call the ToolHub invocation tool ${invokeName} to run the selected tool instead of telling the user that no such capability is available.`,
    "When the ToolHub resolve result includes executionPlanJs or workflowSketch, treat that JavaScript as the invocation dependency plan: await means serial order, and only callTool calls grouped inside the same Promise.all may be issued in parallel.",
    "Use the user's request as the task and include concise context when resolving. Do not ask the user to name the MCP tool unless the task is genuinely ambiguous after resolution."
  ].join("\n"));
}

function claudeCodeToolHubToolNames(tools: unknown[]): { invoke?: string; resolve?: string } {
  const names: { invoke?: string; resolve?: string } = {};
  for (const tool of tools) {
    if (!isRecord(tool)) {
      continue;
    }
    const name = claudeCodeToolName(tool);
    const normalized = normalizeClaudeCodeToolName(name);
    if (normalized.endsWith("toolhubresolve") && shouldUseClaudeCodeToolHubName(names.resolve, name)) {
      names.resolve = name;
    }
    if (normalized.endsWith("toolhubinvoke") && shouldUseClaudeCodeToolHubName(names.invoke, name)) {
      names.invoke = name;
    }
  }
  return names;
}

function shouldUseClaudeCodeToolHubName(current: string | undefined, candidate: string | undefined): boolean {
  if (!candidate) {
    return false;
  }
  if (!current) {
    return true;
  }
  return claudeCodeToolHubNameScore(candidate) > claudeCodeToolHubNameScore(current);
}

function claudeCodeToolHubNameScore(name: string): number {
  const normalized = name.toLowerCase();
  if (normalized.startsWith("mcp__ccr-toolhub__") || normalized.startsWith("mcp__ccr_toolhub__")) {
    return 3;
  }
  if (normalized.startsWith("mcp__") && normalized.includes("toolhub")) {
    return 2;
  }
  if (normalized.startsWith("mcp__")) {
    return 1;
  }
  return 0;
}

function appendSystemInstruction(body: Record<string, unknown>, instruction: string): void {
  if (systemContainsInstruction(body.system, ccrToolHubSystemInstructionMarker)) {
    return;
  }
  if (typeof body.system === "string") {
    body.system = body.system.trim() ? `${body.system}\n\n${instruction}` : instruction;
    return;
  }
  if (Array.isArray(body.system)) {
    body.system.push({ text: instruction, type: "text" });
    return;
  }
  if (body.system === undefined) {
    body.system = [{ text: instruction, type: "text" }];
  }
}

function systemContainsInstruction(system: unknown, marker: string): boolean {
  if (typeof system === "string") {
    return system.includes(marker);
  }
  if (!Array.isArray(system)) {
    return false;
  }
  return system.some((block) => typeof block === "string"
    ? block.includes(marker)
    : isRecord(block) && typeof block.text === "string" && block.text.includes(marker));
}

function injectClaudeCodeAgentToolDescription(body: Record<string, unknown>, config: AppConfig, profile?: ProfileConfig): void {
  if (!Array.isArray(body.tools)) {
    return;
  }

  const instructions = claudeCodeAgentToolInstructions(config, profile);
  if (!instructions) {
    return;
  }
  for (const tool of body.tools) {
    if (!isRecord(tool)) {
      continue;
    }
    const toolKind = claudeCodeSubagentToolKind(tool);
    if (!toolKind) {
      continue;
    }
    appendToolDescriptionInstruction(tool, toolKind === "workflow" ? instructions.workflow : instructions.tool);
    if (toolKind === "subagent") {
      appendPromptSchemaDescriptionInstruction(tool, instructions.prompt);
    }
  }
}

function claudeCodeSubagentToolKind(tool: Record<string, unknown>): ClaudeCodeSubagentToolKind | undefined {
  const functionSpec = isRecord(tool.function) ? tool.function : undefined;
  const name = readString(tool.name)?.toLowerCase() ?? readString(functionSpec?.name)?.toLowerCase();
  if (!name) {
    return undefined;
  }
  if (claudeCodeAgentToolNames.has(name)) {
    return "subagent";
  }
  if (claudeCodeWorkflowToolNames.has(name)) {
    return "workflow";
  }
  return undefined;
}

function appendToolDescriptionInstruction(tool: Record<string, unknown>, instruction: string): void {
  if (isRecord(tool.function)) {
    tool.function.description = appendDescriptionInstruction(readOptionalString(tool.function.description), instruction);
    return;
  }
  tool.description = appendDescriptionInstruction(readOptionalString(tool.description), instruction);
}

function appendPromptSchemaDescriptionInstruction(tool: Record<string, unknown>, instruction: string): void {
  const functionSpec = isRecord(tool.function) ? tool.function : undefined;
  const schema = isRecord(tool.input_schema)
    ? tool.input_schema
    : isRecord(tool.inputSchema)
      ? tool.inputSchema
      : isRecord(functionSpec?.parameters)
        ? functionSpec.parameters
        : undefined;
  const properties = isRecord(schema?.properties) ? schema.properties : undefined;
  const prompt = isRecord(properties?.prompt) ? properties.prompt : undefined;
  if (!prompt) {
    return;
  }
  prompt.description = appendDescriptionInstruction(readOptionalString(prompt.description), instruction);
}

function appendDescriptionInstruction(description: string | undefined, instruction: string): string {
  const existing = description?.trim() ?? "";
  if (existing.includes(ccrSubagentModelOpenTag)) {
    return existing;
  }
  return existing ? `${existing}\n\n${instruction}` : instruction;
}

function claudeCodeAgentToolInstructions(config: AppConfig, profile?: ProfileConfig): { prompt: string; tool: string; workflow: string } | undefined {
  const modelRows = configuredSubagentModelDescriptionRows(config, profile);
  if (modelRows.length === 0) {
    return undefined;
  }
  const modelList = [
    "Configured CCR gateway models (client model -> CCR target):",
    ...modelRows
  ].join("\n");
  return {
    prompt: [
      ccrSubagentPromptFieldInstruction,
      "",
      modelList
    ].join("\n"),
    tool: [
      ccrSubagentToolModelInstruction,
      "",
      modelList
    ].join("\n"),
    workflow: [
      ccrWorkflowSubagentModelInstruction,
      "",
      modelList
    ].join("\n")
  };
}

function configuredSubagentModelDescriptionRows(config: AppConfig, profile?: ProfileConfig): string[] {
  const routeByTarget = new Map<string, ClaudeAppGatewayModelRoute>();
  for (const route of buildClaudeAppGatewayModelRoutes(config, claudeAppGatewayModelRouteOptions)) {
    if (!isModelAllowedForProfile(config, profile, route.targetModel)) {
      continue;
    }
    const key = route.targetModel.toLowerCase();
    const current = routeByTarget.get(key);
    if (!current || (current.oneMillionContext && !route.oneMillionContext)) {
      routeByTarget.set(key, route);
    }
  }
  const candidates: Array<{ key: string; row: string; selector: string }> = [];
  for (const provider of config.Providers) {
    const providerName = provider.name?.trim();
    if (!isGatewayProviderEnabled(provider) || !providerName || !Array.isArray(provider.models)) {
      continue;
    }
    for (const rawModel of provider.models) {
      const model = rawModel.trim();
      const description = provider.modelDescriptions?.[model]?.trim();
      if (!model || !description) {
        continue;
      }
      const selector = `${providerName}/${model}`;
      const key = selector.toLowerCase();
      const clientModel = routeByTarget.get(key)?.id;
      if (!clientModel) {
        continue;
      }
      const displayName = provider.modelDisplayNames?.[model]?.trim();
      const label = displayName && displayName !== model ? `${selector} (${displayName})` : selector;
      candidates.push({
        key,
        row: `- ${clientModel} -> ${label}: ${singleLineText(description, 320)}`,
        selector
      });
    }
  }
  candidates.sort(compareSubagentModelDescriptionRows);

  const rows: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate.key)) {
      continue;
    }
    seen.add(candidate.key);
    rows.push(candidate.row);
  }
  return rows;
}

function compareSubagentModelDescriptionRows(
  left: { key: string; row: string; selector: string },
  right: { key: string; row: string; selector: string }
): number {
  return compareCodeUnitStrings(left.key, right.key) ||
    compareCodeUnitStrings(left.selector, right.selector) ||
    compareCodeUnitStrings(left.row, right.row);
}

function compareCodeUnitStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function removeClaudeCodeBillingSystemHeader(body: Record<string, unknown>): boolean {
  const system = body.system;
  if (!Array.isArray(system) || system.length === 0) {
    return false;
  }
  const firstBlock = system[0];
  const firstText = typeof firstBlock === "string"
    ? firstBlock
    : isRecord(firstBlock) && firstBlock.type === "text" && typeof firstBlock.text === "string"
      ? firstBlock.text
      : undefined;
  if (!firstText?.startsWith(claudeCodeBillingSystemHeaderPrefix)) {
    return false;
  }
  const isSubagent = claudeCodeBillingMetadataIsSubagent(firstText);
  system.shift();
  if (system.length === 0) {
    delete body.system;
  }
  return isSubagent;
}

function claudeCodeBillingMetadataIsSubagent(text: string): boolean {
  const prefix = `${claudeCodeBillingSystemHeaderPrefix}:`;
  if (!text.startsWith(prefix)) {
    return false;
  }
  const payload = text.slice(prefix.length).trim();
  if (!payload) {
    return false;
  }
  if (payload.startsWith("{")) {
    try {
      const metadata = JSON.parse(payload) as unknown;
      return isRecord(metadata) && metadata.cc_is_subagent === true;
    } catch {
      return false;
    }
  }
  const values = payload
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const separator = part.indexOf("=");
      if (separator < 0 || part.slice(0, separator).trim() !== "cc_is_subagent") {
        return [];
      }
      return [part.slice(separator + 1).trim()];
    });
  return values.length === 1 && values[0] === "true";
}

function extractAndRemoveClaudeCodeSubagentModelTag(body: Record<string, unknown>): string | undefined {
  const systemModel = extractAndRemoveSystemSubagentModelTag(body);
  if (systemModel) {
    return systemModel;
  }
  return extractAndRemoveMessageSubagentModelTag(body);
}

function extractAndRemoveSystemSubagentModelTag(body: Record<string, unknown>): string | undefined {
  const system = body.system;
  if (typeof system === "string") {
    return extractAndRemoveSubagentModelTagFromText(system, (text) => {
      body.system = text;
    });
  }
  if (!Array.isArray(system)) {
    return undefined;
  }
  for (let index = 0; index < system.length; index += 1) {
    const block = system[index];
    const model = extractAndRemoveSubagentModelTagFromContentBlock(block, (text) => {
      if (typeof block === "string") {
        system[index] = text;
      } else if (isRecord(block)) {
        block.text = text;
      }
    });
    if (model) {
      return model;
    }
  }
  return undefined;
}

function extractAndRemoveMessageSubagentModelTag(body: Record<string, unknown>): string | undefined {
  if (!Array.isArray(body.messages)) {
    return undefined;
  }
  const limit = Math.min(body.messages.length, 2);
  for (let index = 0; index < limit; index += 1) {
    const message = body.messages[index];
    if (!isRecord(message) || message.role !== "user") {
      continue;
    }
    const model = extractAndRemoveSubagentModelTagFromMessage(message);
    if (model) {
      return model;
    }
  }
  return undefined;
}

function extractAndRemoveSubagentModelTagFromMessage(message: Record<string, unknown>): string | undefined {
  if (typeof message.content === "string") {
    return extractAndRemoveSubagentModelTagFromText(message.content, (text) => {
      message.content = text;
    });
  }
  if (!Array.isArray(message.content)) {
    return undefined;
  }
  const content = message.content;
  for (let index = 0; index < content.length; index += 1) {
    const block = content[index];
    const model = extractAndRemoveSubagentModelTagFromContentBlock(block, (text) => {
      if (typeof block === "string") {
        content[index] = text;
      } else if (isRecord(block)) {
        block.text = text;
      }
    });
    if (model) {
      return model;
    }
  }
  return undefined;
}

function extractAndRemoveSubagentModelTagFromContentBlock(
  block: unknown,
  replace: (text: string) => void
): string | undefined {
  if (typeof block === "string") {
    return extractAndRemoveSubagentModelTagFromText(block, replace);
  }
  if (!isRecord(block) || typeof block.text !== "string") {
    return undefined;
  }
  return extractAndRemoveSubagentModelTagFromText(block.text, replace);
}

function extractAndRemoveSubagentModelTagFromText(
  text: string,
  replace: (text: string) => void
): string | undefined {
  const openIndex = text.indexOf(ccrSubagentModelOpenTag);
  if (openIndex < 0) {
    return undefined;
  }
  const modelStart = openIndex + ccrSubagentModelOpenTag.length;
  const closeIndex = text.indexOf(ccrSubagentModelCloseTag, modelStart);
  if (closeIndex < 0) {
    return undefined;
  }
  const model = normalizeRouteSelector(text.slice(modelStart, closeIndex));
  if (!model) {
    return undefined;
  }
  const nextText = `${text.slice(0, openIndex)}${text.slice(closeIndex + ccrSubagentModelCloseTag.length)}`;
  replace(nextText);
  return model;
}

async function resolveRouterRule(
  compiledRule: CompiledRouterRule,
  request: MutableRequestLike,
  compiled: CompiledRouterConfig,
  runtime: RouteResolutionRuntime,
  options: {
    auth: RouteAuthContext;
    defaultFallback: RouterFallbackConfig;
    policyId: string;
    source: "profile" | "rule";
  }
): Promise<ConfiguredRouteDecision | undefined> {
  if (!compiledRule.active) {
    return undefined;
  }
  const rule = compiledRule.rule;
  const fallback = rule.fallback ?? options.defaultFallback;

  const rewrites = compiledRule.rewrites;

  if (rule.type === "script") {
    // Evaluate the optional prefilter before taking a body snapshot or sending
    // anything to a worker. Rules without a condition retain existing behavior.
    if (rule.condition && !routerRuleConditionMatches(rule.condition, request, options.auth)) return undefined;
    if (!rule.script || !runtime.scriptRuntime) {
      runtime.runtimeDiagnostics.push({
        code: "script-runtime-error",
        message: `Router script "${rule.name}" runtime is unavailable.`,
        ruleId: rule.id,
        source: options.source
      });
      return undefined;
    }
    const context = buildRouteScriptInput(request, {
      deferTokenCount: true,
      profileId: options.auth.profileId,
      tokenCount: runtime.knownTokenCount?.()
    });
    const startedAtMs = Date.now();
    const execution = await runtime.scriptRuntime.execute(rule.id, rule.script, context);
    if (execution.tokenCount !== undefined) request.tokenCount = execution.tokenCount;
    if (execution.status !== "ok") {
      const timeout = execution.status === "timeout";
      const diagnostic: RouteDiagnostic = {
        code: timeout ? "script-timeout" : "script-runtime-error",
        message: `Router script "${rule.name}" ${timeout ? "timed out" : "failed"}: ${execution.error ?? execution.status}`,
        ruleId: rule.id,
        source: options.source
      };
      runtime.runtimeDiagnostics.push(diagnostic);
      runtime.trace?.capture({
        decision: { diagnostics: [diagnostic], policyId: options.policyId, ruleId: rule.id, ruleName: rule.name, source: options.source },
        durationMs: execution.durationMs,
        kind: "decision",
        name: `customer.script:${rule.id}`,
        outcome: { error: diagnostic.message },
        phase: "routing",
        startedAtMs,
        status: "error"
      });
      return undefined;
    }
    const normalized = normalizeRouteScriptResult({
      compiledRule,
      defaultFallback: options.defaultFallback,
      modelRegistry: compiled.modelRegistry,
      source: options.source,
      value: execution.value
    });
    runtime.runtimeDiagnostics.push(...normalized.diagnostics);
    runtime.trace?.capture({
      decision: {
        diagnostics: normalized.diagnostics,
        policyId: options.policyId,
        reason: normalized.matched ? routerRuleReason(rule, options.source, options.policyId, "script") : undefined,
        ruleId: rule.id,
        ruleName: rule.name,
        source: options.source
      },
      durationMs: execution.durationMs,
      kind: "decision",
      name: `customer.script:${rule.id}`,
      ...(normalized.diagnostics.length ? { outcome: { error: normalized.diagnostics[0].message } } : {}),
      phase: "routing",
      startedAtMs,
      status: normalized.diagnostics.length ? "error" : normalized.matched ? "ok" : "noop",
      target: normalized.model ? {
        model: normalized.model.selector,
        ...(normalized.model.kind === "provider" ? { provider: normalized.model.provider.name } : {})
      } : undefined
    });
    return normalized.matched
      ? {
          fallback: normalized.fallback ?? fallback,
          model: normalized.model,
          reason: routerRuleReason(rule, options.source, options.policyId, "script"),
          rewrites: normalized.rewrites,
          source: options.source
        }
      : undefined;
  }

  if (rule.type === "condition") {
    return rule.condition && routerRuleConditionMatches(rule.condition, request, options.auth)
      ? routerRuleRewriteDecision(rule, rewrites, fallback, compiledRule.model, options.source, options.policyId)
      : undefined;
  }

  if (rule.type === "model-prefix") {
    const pattern = readString(rule.pattern);
    const requestedModel = readString(request.body.model);
    return pattern && requestedModel?.startsWith(pattern)
      ? routerRuleRewriteDecision(rule, rewrites, fallback, compiledRule.model, options.source, options.policyId)
      : undefined;
  }

  return undefined;
}

function routerRuleRewriteDecision(
  rule: RouterRule,
  rewrites: CompiledRouteRewrite[],
  fallback: RouterFallbackConfig,
  model: RouteModelRef | undefined,
  source: "profile" | "rule",
  policyId?: string
): ConfiguredRouteDecision {
  return {
    fallback,
    model,
    reason: routerRuleReason(rule, source, policyId),
    rewrites,
    source
  };
}

function routeDecisionTraceName(decision: ResolvedConfiguredRouteDecision): string {
  if (decision.source === "custom") {
    return "customer.custom-router-decision";
  }
  if (decision.source === "rule") {
    return "customer.rule-decision";
  }
  if (decision.source === "profile") {
    return "customer.profile-rule-decision";
  }
  if (decision.source === "subagent") {
    return `builtins.${decision.policyId}`;
  }
  if (decision.source === "builtin") {
    return `builtins.${decision.policyId}`;
  }
  return "builtins.default-route";
}

function builtInAgentPolicyId(decision: ConfiguredRouteDecision): string {
  const builtInRoute = decision.reason.startsWith("builtin:")
    ? decision.reason.slice("builtin:".length)
    : "agent";
  return `builtin-agent-${builtInRoute}`;
}

function routerRuleConditionMatches(
  condition: RouterRuleCondition,
  request: MutableRequestLike,
  auth: RouteAuthContext
): boolean {
  if (condition.left.trim().startsWith("response.")) {
    return false;
  }
  const actual = resolveRouterConditionValue(condition.left, request, auth);
  const expected = parseConditionLiteral(condition.right);

  if (condition.operator === "starts-with") {
    const actualText = conditionComparableText(actual);
    const expectedText = conditionComparableText(expected);
    return actualText !== undefined && expectedText !== undefined && actualText.startsWith(expectedText);
  }

  if (condition.operator === "contains" || condition.operator === "not-contains" || condition.operator === "contains-deep") {
    const matched = condition.operator === "contains-deep"
      ? valueContainsDeep(actual, expected)
      : valueContains(actual, expected);
    return condition.operator === "not-contains" ? !matched : matched;
  }

  if (condition.operator === "==" || condition.operator === "!=") {
    const matched = valuesEqual(actual, expected);
    return condition.operator === "==" ? matched : !matched;
  }

  const actualNumber = numberValue(actual);
  const expectedNumber = numberValue(expected);
  if (actualNumber !== undefined && expectedNumber !== undefined) {
    if (condition.operator === ">") return actualNumber > expectedNumber;
    if (condition.operator === ">=") return actualNumber >= expectedNumber;
    if (condition.operator === "<") return actualNumber < expectedNumber;
    if (condition.operator === "<=") return actualNumber <= expectedNumber;
  }

  const actualText = conditionComparableText(actual);
  const expectedText = conditionComparableText(expected);
  if (actualText === undefined || expectedText === undefined) {
    return false;
  }
  if (condition.operator === ">") return actualText > expectedText;
  if (condition.operator === ">=") return actualText >= expectedText;
  if (condition.operator === "<") return actualText < expectedText;
  if (condition.operator === "<=") return actualText <= expectedText;
  return false;
}

function resolveRouterConditionValue(
  path: string,
  request: MutableRequestLike,
  auth: RouteAuthContext
): unknown {
  const parts = path
    .split(".")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return undefined;
  }

  const [scope, section, ...rest] = parts;
  if (scope === "response") {
    return undefined;
  }
  if (scope !== "request") {
    return undefined;
  }

  if (section === "header" || section === "headers") {
    return readRequestHeader(request.headers, rest.join("."));
  }
  if (section === "auth") {
    const key = rest.join(".").trim();
    if (key === "apiKeyId" || key === "api_key_id" || key === "keyId" || key === "key_id" || key === "sub") {
      return auth.apiKeyId;
    }
    if (key === "profileId" || key === "profile_id") {
      return auth.profileId;
    }
    return undefined;
  }
  if (section === "body") {
    return readPathValue(request.body, rest);
  }
  if (section === "method") {
    return request.method;
  }
  if (section === "url") {
    return request.url;
  }
  if (section === "tokenCount" || section === "token_count") {
    return request.tokenCount;
  }
  if (section === "sessionId" || section === "session_id") {
    return request.sessionId;
  }

  return readPathValue(request.body, [section, ...rest].filter(Boolean));
}

function readRequestHeader(headers: Record<string, HeaderValue>, name: string): string | undefined {
  const normalized = name.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }
  const direct = readHeader(headers[normalized]);
  if (direct !== undefined) {
    return direct;
  }
  const matchedKey = Object.keys(headers).find((key) => key.toLowerCase() === normalized);
  return matchedKey ? readHeader(headers[matchedKey]) : undefined;
}

function readPathValue(value: unknown, path: string[]): unknown {
  return path.reduce<unknown>((current, part) => {
    if (Array.isArray(current)) {
      const index = Number(part);
      return Number.isInteger(index) ? current[index] : undefined;
    }
    return isRecord(current) ? current[part] : undefined;
  }, value);
}

function parseConditionLiteral(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (trimmed === "undefined") return undefined;
  const json = parseJsonLiteral(trimmed);
  if (json.ok) return json.value;
  if (
    (trimmed.startsWith("\"") && trimmed.endsWith("\"")) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  const parsedNumber = Number(trimmed);
  return trimmed && Number.isFinite(parsedNumber) ? parsedNumber : trimmed;
}

function valuesEqual(actual: unknown, expected: unknown): boolean {
  if (actual === expected) {
    return true;
  }
  const actualNumber = numberValue(actual);
  const expectedNumber = numberValue(expected);
  if (actualNumber !== undefined && expectedNumber !== undefined) {
    return actualNumber === expectedNumber;
  }
  return conditionComparableText(actual) === conditionComparableText(expected);
}

function valueContains(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(actual)) {
    return actual.some((item) => arrayElementMatches(item, expected));
  }
  if (typeof actual === "string") {
    const expectedText = conditionComparableText(expected);
    return expectedText !== undefined && actual.includes(expectedText);
  }
  return false;
}

function valueContainsDeep(actual: unknown, expected: unknown): boolean {
  if (valueContains(actual, expected) || valuesEqual(actual, expected)) {
    return true;
  }
  if (Array.isArray(actual)) {
    return actual.some((item) => valueContainsDeep(item, expected));
  }
  if (isRecord(actual)) {
    return Object.values(actual).some((item) => valueContainsDeep(item, expected));
  }
  const actualText = conditionComparableText(actual);
  const expectedText = conditionComparableText(expected);
  return actualText !== undefined && expectedText !== undefined && actualText.includes(expectedText);
}

function arrayElementMatches(actual: unknown, expected: unknown): boolean {
  if (isRecord(expected) && isRecord(actual)) {
    return Object.entries(expected).every(([key, expectedValue]) => arrayElementMatches(actual[key], expectedValue));
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    return expected.length === actual.length && expected.every((item, index) => arrayElementMatches(actual[index], item));
  }
  return valuesEqual(actual, expected);
}

function parseJsonLiteral(value: string): { ok: true; value: unknown } | { ok: false } {
  if (!value || (!value.startsWith("{") && !value.startsWith("["))) {
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(value) as unknown };
  } catch {
    return { ok: false };
  }
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function conditionComparableText(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return value.map((item) => conditionComparableText(item)).filter((item): item is string => item !== undefined).join(",");
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

function singleLineText(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}...`;
}

function routerRuleReason(
  rule: RouterRule,
  source: "profile" | "rule" = "rule",
  policyId?: string,
  kind: "rule" | "script" = "rule"
): string {
  if (source === "profile") {
    return policyId ?? `profile:${kind}:${rule.id}`;
  }
  if (kind === "script") {
    return `script:${rule.id}`;
  }
  if (rule.id.startsWith("legacy-")) {
    return rule.id.replace(/^legacy-/, "");
  }
  return `rule:${rule.id}`;
}

function isSubagentModelPlaceholder(model: string): boolean {
  return model.trim().toLowerCase() === ccrSubagentModelPlaceholder;
}

/**
 * Strict mode must neither reject nor replace a configured model, so it also
 * accepts the "[1m]" suffix and ids that only the request protocol disambiguates.
 */
function resolveStrictRouteModel(
  selector: string | undefined,
  request: MutableRequestLike,
  config: AppConfig,
  modelRegistry: ModelRegistry
): RouteModelRef | undefined {
  return resolveConfiguredClaudeCodeModel(selector, config, modelRegistry) ??
    modelRegistry.resolve(selector, { protocol: requestProtocolForPath(request.url.split("?", 1)[0]) });
}

function unknownModelRejection(subject: "Model" | "Subagent model", value: string): UnknownModelRejection {
  const decoded = decodeClaudeAppGatewayRouteId(value);
  return {
    code: "model_not_configured",
    message: `${subject} "${value}"${decoded ? ` (decoded: "${decoded}")` : ""} is not configured in CCR.`,
    model: value
  };
}

function pushUnknownModelDiagnostic(
  runtime: RouteResolutionRuntime,
  rejection: UnknownModelRejection,
  source: RouteSource
): void {
  runtime.runtimeDiagnostics.push({
    code: source === "subagent" ? "subagent-model-not-configured" : "client-model-not-configured",
    message: rejection.message,
    model: rejection.model,
    source
  });
}

function resolveSessionId(body: Record<string, unknown>, headers: Record<string, HeaderValue>): string | undefined {
  const fromHeader = readHeader(headers["x-claude-code-session-id"]) || readHeader(headers["x-claude-session-id"]);
  if (fromHeader) {
    return fromHeader;
  }

  const metadata = body.metadata;
  if (isRecord(metadata) && typeof metadata.user_id === "string") {
    const parts = metadata.user_id.split("_session_");
    if (parts.length > 1) {
      return parts.at(-1);
    }
  }

  return undefined;
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readDefaultFunction(value: unknown): ((...args: unknown[]) => unknown) | undefined {
  if (isRecord(value) && typeof value.default === "function") {
    return value.default as (...args: unknown[]) => unknown;
  }
  return undefined;
}

function readHeader(value: HeaderValue): string | undefined {
  if (Array.isArray(value)) {
    return value[0]?.trim();
  }
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
