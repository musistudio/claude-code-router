// Scenario chains: one API key = one scenario = one ordered model chain.
//
// A scenario is compiled into a normal Router condition rule so the core
// engine handles it without any backend change:
//   - condition: request.auth.apiKeyId == <key id>   (identity header the
//     gateway itself injects after API key authentication, clients cannot
//     spoof it: gateway/request/pipeline.ts strips inbound copies)
//   - rewrites:  request.body.model = chain[0]       (primary model)
//   - fallback:  model-chain over chain.slice(1)     (ordered failover,
//     any upstream status >= 400 advances the chain)

import type {
  AppConfig,
  RouterRule,
  RouterRuleRewrite
} from "@ccr/core/contracts/app";
import { normalizeRouterFallbackConfig } from "./routing";
import { normalizeProviderModelSelector, uniqueStrings } from "./common";

export const scenarioRuleIdPrefix = "scenario:";
export const scenarioConditionLeft = "request.auth.apiKeyId";
export const scenarioModelRewriteKey = "request.body.model";

export function scenarioRuleIdFor(apiKeyId: string): string {
  return scenarioRuleIdPrefix + apiKeyId;
}

export function scenarioApiKeyIdFor(rule: RouterRule): string | undefined {
  if (!rule.id?.startsWith(scenarioRuleIdPrefix)) {
    return undefined;
  }
  if (rule.type !== "condition" || rule.condition?.left !== scenarioConditionLeft) {
    return undefined;
  }
  return rule.condition.right.trim() || undefined;
}

export function isScenarioRule(rule: RouterRule): boolean {
  return scenarioApiKeyIdFor(rule) !== undefined;
}

function scenarioPrimaryModelFromRule(rule: RouterRule): string | undefined {
  const fromRewrites = (rule.rewrites ?? []).find(
    (rewrite) => rewrite.key === scenarioModelRewriteKey && (rewrite.operation ?? "set") === "set" && rewrite.value
  );
  const value =
    fromRewrites?.value ??
    (rule.rewrite?.key === scenarioModelRewriteKey && (rule.rewrite.operation ?? "set") === "set"
      ? rule.rewrite.value
      : undefined) ??
    rule.target;
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function scenarioChainFromRule(rule: RouterRule | undefined): string[] {
  if (!rule) {
    return [];
  }
  const primary = scenarioPrimaryModelFromRule(rule);
  const rest = rule.fallback?.mode === "model-chain" ? rule.fallback.models : [];
  return uniqueStrings([primary, ...rest].filter((model): model is string => Boolean(model)));
}

export function scenarioRuleFromChain(
  apiKeyId: string,
  apiKeyName: string,
  chain: string[],
  enabled: boolean
): RouterRule | undefined {
  const models = uniqueStrings(
    chain
      .map((model) => model.trim())
      .filter(Boolean)
      .map((model) => normalizeProviderModelSelector(model))
      .filter((model): model is string => Boolean(model))
  );
  if (!models.length) {
    return undefined;
  }
  const [primary, ...rest] = models;
  const rewrite: RouterRuleRewrite = {
    key: scenarioModelRewriteKey,
    operation: "set",
    value: primary
  };
  return {
    condition: {
      left: scenarioConditionLeft,
      operator: "==",
      right: apiKeyId
    },
    enabled,
    fallback: normalizeRouterFallbackConfig({ mode: "model-chain", models: rest, retryCount: 1 }),
    id: scenarioRuleIdFor(apiKeyId),
    name: "Scenario - " + (apiKeyName || apiKeyId),
    rewrites: [rewrite],
    type: "condition"
  };
}

export function applyScenarioChainToRules(
  rules: RouterRule[],
  apiKeyId: string,
  apiKeyName: string,
  chain: string[],
  enabled: boolean
): RouterRule[] {
  const keyed = new Map<string, RouterRule>();
  const orderedIds: string[] = [];
  const nonScenarioRules: RouterRule[] = [];
  for (const rule of rules) {
    const scenarioId = scenarioApiKeyIdFor(rule);
    if (scenarioId === undefined) {
      nonScenarioRules.push(rule);
      continue;
    }
    if (!keyed.has(scenarioId)) {
      orderedIds.push(scenarioId);
    }
    // Collapse duplicate scenario rules for the same key (last one wins).
    keyed.set(scenarioId, rule);
  }
  const scenarioRule = scenarioRuleFromChain(apiKeyId, apiKeyName, chain, enabled);
  if (scenarioRule) {
    if (!keyed.has(apiKeyId)) {
      orderedIds.push(apiKeyId);
    }
    keyed.set(apiKeyId, scenarioRule);
  } else {
    const at = orderedIds.indexOf(apiKeyId);
    if (at >= 0) {
      orderedIds.splice(at, 1);
    }
    keyed.delete(apiKeyId);
  }
  return [
    ...orderedIds.map((id) => keyed.get(id)!).filter((rule) => rule !== undefined),
    ...nonScenarioRules
  ];
}

export type ScenarioRow = {
  apiKeyId: string;
  chain: string[];
  enabled: boolean;
  managed: boolean;
  name: string;
  shadowingRuleNames: string[];
};

export function buildScenarioRows(
  config: Pick<AppConfig, "Router">,
  apiKeys: Array<{ id: string; name: string }>
): ScenarioRow[] {
  const rules = config.Router.rules ?? [];
  return apiKeys.map((apiKey) => {
    const rule = rules.find((candidate) => scenarioApiKeyIdFor(candidate) === apiKey.id);
    return {
      apiKeyId: apiKey.id,
      chain: scenarioChainFromRule(rule),
      enabled: rule?.enabled ?? true,
      managed: Boolean(rule),
      name: apiKey.name,
      shadowingRuleNames: rules
        .filter(
          (candidate) =>
            !isScenarioRule(candidate) &&
            candidate.type === "condition" &&
            candidate.condition?.left.startsWith("request.auth") &&
            candidate.condition.right === apiKey.id
        )
        .map((candidate) => candidate.name)
    };
  });
}

export type OrphanScenarioRule = {
  apiKeyId: string;
  ruleId: string;
  ruleName: string;
};

export function findOrphanScenarioRules(
  config: Pick<AppConfig, "Router">,
  knownApiKeyIds: Set<string>
): OrphanScenarioRule[] {
  return (config.Router.rules ?? [])
    .map((rule) => {
      const apiKeyId = scenarioApiKeyIdFor(rule);
      return apiKeyId && !knownApiKeyIds.has(apiKeyId)
        ? { apiKeyId, ruleId: rule.id, ruleName: rule.name }
        : undefined;
    })
    .filter((item): item is OrphanScenarioRule => Boolean(item));
}

export function removeScenarioRulesForDeletedKeys(
  rules: RouterRule[],
  knownApiKeyIds: Set<string>
): RouterRule[] {
  return rules.filter((rule) => {
    const apiKeyId = scenarioApiKeyIdFor(rule);
    return !apiKeyId || knownApiKeyIds.has(apiKeyId);
  });
}
