import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { isGatewayProviderEnabled, type AppConfig, type ProfileClientKind, type ProfileConfig, type RequestRouteTraceChange, type RouterFallbackConfig, type RouterRule, type RouterRuleCondition } from "@miwu/core/contracts/app";
import { CONFIGDIR } from "@miwu/core/config/constants";
import { resolveClaudeAppGatewayRouteModel } from "@miwu/core/agents/claude-app/gateway-routes";
import { claudeAppGatewayModelRouteOptions } from "@miwu/core/gateway/internal/shared";
import { compileRouterConfig, type CompiledProfileRoutingConfig, type CompiledRouterConfig, type CompiledRouterRule } from "@miwu/core/routing/config-compiler";
import type { RouteDecision, RouteDiagnostic, RouteModelRef, RouteRequest, RouteSource } from "@miwu/core/routing/contracts";
import { ModelRegistry, normalizeRouteSelector } from "@miwu/core/routing/model-registry";
import { RoutePolicyEngine, type RoutePolicy } from "@miwu/core/routing/policy-engine";
import type { RouteTraceObserver } from "@miwu/core/observability/route-trace";
import { applyCompiledRouteRewrite, isBodyModelCompiledRewrite, type CompiledRouteRewrite } from "@miwu/core/routing/rewrite";
import { buildRouteScriptInput } from "@miwu/core/routing/route-script-context";
import { normalizeRouteScriptResult } from "@miwu/core/routing/route-script-result";
import { calculateTokenCount } from "@miwu/core/routing/token-estimator";
import type { RouteScriptRuntime } from "@miwu/core/routing/route-script-runtime";
import { profileApiKeyId } from "@miwu/core/profiles/api-key";

export { normalizeRouteSelector } from "@miwu/core/routing/model-registry";

type HeaderValue = string | string[] | undefined;

export type MutableRequestLike = RouteRequest;

export type MiwuPluginOptions = {
  scriptRuntime?: RouteScriptRuntime;
  scriptValidationErrors?: ReadonlyMap<string, string>;
};

export type ClaudeCodeRouteDecision = {
  policyId: string;
  ruleId?: string;
  ruleName?: string;
  diagnostics: RouteDiagnostic[];
  fallback: RouterFallbackConfig;
  model?: string;
  reason: string;
  sessionId?: string;
  source: RouteSource;
  tokenCount: number;
};

type ConfiguredRouteDecision = Omit<RouteDecision, "diagnostics">;
type ResolvedConfiguredRouteDecision = ConfiguredRouteDecision & {
  policyId: string;
  ruleId?: string;
  ruleName?: string;
};

const requireFromHere = createRequire(__filename);

export class MiwuPlugin {
  private readonly compiled: CompiledRouterConfig;
  private readonly event = new EventEmitter();
  private readonly requiresProviderTokenCount: boolean;
  private readonly scriptRuntime?: RouteScriptRuntime;

  constructor(private readonly config: AppConfig, options: MiwuPluginOptions = {}) {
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
        ...traceDecision,
        fallback: configuredDecision.fallback,
        model: routedModel,
        sessionId,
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
    throw new Error(`${label} relative paths must stay inside the miwu config directory.`);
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

// Codex can resume a thread with just the upstream model ID, dropping the provider.
function resolveProfileModelId(registry: ModelRegistry, profile: ProfileConfig | undefined, requested?: string) {
  if (!profile?.model || !requested || requested.includes("/")) return undefined;
  const target = registry.resolve(profile.model);
  return target?.kind === "provider" && target.model.toLowerCase() === requested.toLowerCase()
    ? target
    : undefined;
}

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
  const resolvedExplicitModel = compiled.modelRegistry.resolve(explicitModel)
    ?? resolveProfileModelId(compiled.modelRegistry, authenticatedProfile, explicitModel)
    ?? compiled.modelRegistry.resolve(explicitModel
      ? resolveClaudeAppGatewayRouteModel(explicitModel, config, claudeAppGatewayModelRouteOptions)
      : undefined);
  const defaultDecision: ConfiguredRouteDecision = {
    fallback: defaultFallback,
    model: resolvedExplicitModel,
    reason: "default",
    rewrites: [],
    source: "default"
  };
  const grokDecision = resolveGrokInternalRouteDecision(request, config, compiled.modelRegistry, defaultFallback);
  const ruleBaseDecision = grokDecision ?? (resolvedExplicitModel ? defaultDecision : undefined);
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
      evaluate: () => grokDecision,
      id: "builtin-agent-grok-internal"
    },
    {
      evaluate: () => defaultDecision,
      id: "default"
    }
  ];
  const match = await new RoutePolicyEngine(policies).evaluate(request);
  if (match) {
    const compiledRule = findMatchedCompiledRule(match.policyId, compiled);
    return {
      ...match.decision,
      policyId: match.policyId,
      ...(compiledRule ? { ruleId: compiledRule.rule.id, ruleName: compiledRule.rule.name } : {})
    };
  }
  return { ...defaultDecision, policyId: "default" };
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
  if (decision.source === "builtin") {
    return `builtins.${decision.policyId}`;
  }
  return "builtins.default-route";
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
