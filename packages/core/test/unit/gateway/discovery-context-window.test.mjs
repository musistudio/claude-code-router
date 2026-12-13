import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@ccr/core/config/default-config.ts";
import { createGatewayModelsResponse } from "@ccr/core/gateway/features/model-discovery.ts";
import { findModelCatalogEntry } from "@ccr/core/gateway/model-catalog.ts";

test("#1911 both discovery formats expose the configured context window", () => {
  const config = createDefaultAppConfig();
  config.Providers = [{ id: "local", name: "Local", type: "openai_responses", models: ["custom-model"], modelMetadata: { "custom-model": { contextWindow: 262144 } } }];
  config.profile.enabled = false;
  config.virtualModelProfiles = [];
  for (const agent of ["test-client", "claude-cli/2.1.306 (external, cli)"]) {
    const response = createGatewayModelsResponse(config, { "user-agent": agent });
    assert.ok(response.data.length > 0);
    for (const model of response.data) {
      assert.equal(model.context_window, 262144);
      assert.equal(model.max_context_window, 262144);
      assert.equal(model.max_input_tokens, 262144);
    }
  }
});

test("OpenAI-compatible /v1/models resolves catalog context windows for Fusion virtual models", () => {
  const config = createDefaultAppConfig();
  const physicalModel = "alicloud-deepseek-v4-pro";
  config.Providers = [{
    api_base_url: "http://127.0.0.1:8000/v1",
    id: "local",
    models: [physicalModel],
    name: "Local",
    type: "openai_chat_completions"
  }];
  config.profile.enabled = false;
  config.virtualModelProfiles = [{
    baseModel: { fixedModel: `Local/${physicalModel}`, mode: "fixed" },
    displayName: "Fusion",
    enabled: true,
    execution: { clientToolsPolicy: "passthrough", maxToolCalls: 2, maxTurns: 2, mode: "tool_loop", streamMode: "buffered" },
    id: "fusion",
    key: "fusion",
    match: { exactAliases: ["FusionAlias"], prefixes: ["fusion-"], suffixes: [":fusion"] },
    materialization: { enabled: true, includeInGatewayModels: true },
    tools: []
  }];

  const physical = findModelCatalogEntry(`Local/${physicalModel}`);
  assert.ok(physical?.limits?.contextTokens > 0, "expected the bundled catalog fixture to know the physical model");

  const response = createGatewayModelsResponse(config, { "user-agent": "codex-cli/0.150.0" });
  const byId = new Map(response.data.map((model) => [model.id, model]));
  for (const id of [
    `Local/${physicalModel}`,
    `Local/${physicalModel}:fusion`,
    `Local/fusion-${physicalModel}`,
    "Fusion/FusionAlias"
  ]) {
    const entry = byId.get(id);
    assert.ok(entry, `missing ${id}`);
    assert.equal(entry.context_window, physical.limits.contextTokens, id);
    assert.equal(entry.max_context_window, physical.limits.contextTokens, id);
    assert.equal(entry.max_input_tokens, physical.limits.contextTokens, id);
    assert.equal(entry.display_name, physical.displayName, id);
  }
});
