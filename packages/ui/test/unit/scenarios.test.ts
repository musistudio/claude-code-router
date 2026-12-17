import assert from "node:assert/strict";
import test from "node:test";
import {
  applyScenarioChainToRules,
  buildScenarioRows,
  findOrphanScenarioRules,
  isScenarioRule,
  removeScenarioRulesForDeletedKeys,
  scenarioApiKeyIdFor,
  scenarioChainFromRule,
  scenarioRuleFromChain
} from "@ccr/ui/pages/home/shared/scenarios";

test("scenario rule compiles chain into primary rewrite + ordered model-chain fallback", () => {
  const rule = scenarioRuleFromChain("key-coder", "coder", ["deepseek/deepseek-chat", "provider-2/qwen-max", "provider-2/qwen-plus"], true);
  assert.ok(rule);
  assert.equal(rule.type, "condition");
  assert.equal(rule.condition.left, "request.auth.apiKeyId");
  assert.equal(rule.condition.operator, "==");
  assert.equal(rule.condition.right, "key-coder");
  assert.deepEqual(rule.rewrites, [{ key: "request.body.model", operation: "set", value: "deepseek/deepseek-chat" }]);
  assert.equal(rule.fallback.mode, "model-chain");
  assert.deepEqual(rule.fallback.models, ["provider-2/qwen-max", "provider-2/qwen-plus"]);
  assert.equal(rule.enabled, true);
});

test("chain order round-trips through rule and back (drag C B A stays C B A)", () => {
  const chain = ["provider-2/qwen-coder", "deepseek/deepseek-chat", "provider-2/qwen-max"];
  const rule = scenarioRuleFromChain("key-1", "k1", chain, true);
  assert.deepEqual(scenarioChainFromRule(rule), chain);
});

test("chain is deduped and an empty chain produces no rule", () => {
  const rule = scenarioRuleFromChain("key-1", "k1", ["a/b", " a/b ", "c/d"], true);
  assert.deepEqual(scenarioChainFromRule(rule), ["a/b", "c/d"]);
  assert.equal(scenarioRuleFromChain("key-1", "k1", ["", "  "], true), undefined);
});

test("applyScenarioChainToRules keeps scenario rules first and replaces in place", () => {
  const legacy = {
    condition: { left: "request.body.model", operator: "==", right: "claude-sonnet-4-5" },
    enabled: true,
    id: "rule-1",
    name: "Per-model chain",
    rewrites: [],
    type: "condition"
  };
  const first = applyScenarioChainToRules([legacy], "key-a", "A", ["m1", "m2"], true);
  assert.equal(isScenarioRule(first[0]), true);
  assert.equal(first[1].id, "rule-1");
  const second = applyScenarioChainToRules(first, "key-b", "B", ["m3"], true);
  assert.deepEqual(second.map((rule) => rule.id), ["scenario:key-a", "scenario:key-b", "rule-1"]);
  // update key-a chain in place, order within the scenario group stays stable
  const updated = applyScenarioChainToRules(second, "key-a", "A", ["m2", "m1"], true);
  assert.deepEqual(updated.map((rule) => rule.id), ["scenario:key-a", "scenario:key-b", "rule-1"]);
  assert.deepEqual(scenarioChainFromRule(updated.find((rule) => rule.id === "scenario:key-a")), ["m2", "m1"]);
  // clearing a chain removes the rule
  const cleared = applyScenarioChainToRules(updated, "key-b", "B", [], true);
  assert.deepEqual(cleared.map((rule) => rule.id), ["scenario:key-a", "rule-1"]);
});

test("buildScenarioRows reads chains for existing keys and flags shadowing rules", () => {
  const scenarioRule = scenarioRuleFromChain("key-a", "A", ["m1", "m2"], false);
  const shadow = {
    condition: { left: "request.auth.apiKeyId", operator: "==", right: "key-a" },
    enabled: true,
    id: "manual-auth-rule",
    name: "Manual auth rule",
    type: "condition"
  };
  const rows = buildScenarioRows({ Router: { rules: [scenarioRule, shadow] } }, [{ id: "key-a", name: "A" }, { id: "key-b", name: "B" }]);
  assert.equal(rows[0].managed, true);
  assert.equal(rows[0].enabled, false);
  assert.deepEqual(rows[0].chain, ["m1", "m2"]);
  assert.deepEqual(rows[0].shadowingRuleNames, ["Manual auth rule"]);
  assert.equal(rows[1].managed, false);
  assert.deepEqual(rows[1].chain, []);
});

test("legacy rule shapes (target / rewrite) still yield a chain", () => {
  const viaTarget = scenarioChainFromRule({
    enabled: true,
    fallback: { mode: "model-chain", models: ["m2"], retryCount: 1 },
    id: "scenario:legacy",
    name: "x",
    target: "m1",
    type: "condition",
    condition: { left: "request.auth.apiKeyId", operator: "==", right: "legacy" }
  });
  assert.deepEqual(viaTarget, ["m1", "m2"]);
  const viaRewrite = scenarioChainFromRule({
    condition: { left: "request.auth.apiKeyId", operator: "==", right: "legacy" },
    enabled: true,
    id: "scenario:legacy",
    name: "x",
    rewrite: { key: "request.body.model", operation: "set", value: "m9" },
    type: "condition"
  });
  assert.deepEqual(viaRewrite, ["m9"]);
});

test("orphan scenario rules are detected and removable", () => {
  const ruleA = scenarioRuleFromChain("key-a", "A", ["m1"], true);
  const ruleGhost = scenarioRuleFromChain("key-ghost", "ghost", ["m2"], true);
  const config = { Router: { rules: [ruleA, ruleGhost] } };
  const orphans = findOrphanScenarioRules(config, new Set(["key-a"]));
  assert.deepEqual(orphans.map((orphan) => orphan.apiKeyId), ["key-ghost"]);
  const kept = removeScenarioRulesForDeletedKeys(config.Router.rules, new Set(["key-a"]));
  assert.deepEqual(kept.map((rule) => rule.id), ["scenario:key-a"]);
});

test("non-scenario rules are never mistaken for scenarios", () => {
  const lookalike = {
    condition: { left: "request.header.x-api-key-id", operator: "==", right: "key-a" },
    enabled: true,
    id: "header-rule",
    name: "header",
    type: "condition"
  };
  assert.equal(scenarioApiKeyIdFor(lookalike), undefined);
  const prefixButNotAuth = {
    enabled: true,
    id: "scenario:weird",
    name: "prefix only",
    type: "model-prefix",
    pattern: "claude"
  };
  assert.equal(scenarioApiKeyIdFor(prefixButNotAuth), undefined);
});
