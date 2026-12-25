import { profileAllowedRouteFallback, profileDeniedModel } from "@ccr/core/profiles/model-allowlist";
import { ROUTER_MAX_RETRY_AFTER_MS } from "@ccr/core/contracts/app";
import { adaptRouteRequestBody } from "@ccr/core/routing/protocol-adapter";
import { requestProtocolForPath, shouldApplyGatewayRouting } from "@ccr/core/routing/protocol-endpoints";
import { profileApiKeyId } from "@ccr/core/profiles/api-key";
import { loadAppConfig, saveRecipeConfig } from "@ccr/core/config/config";
import { configRepository } from "@ccr/core/config/config-repository";
import type { AppConfig, GatewayStatus } from "@ccr/core/contracts/app";
import { ClaudeCodeRouterPlugin } from "@ccr/core/gateway/claude-code-router-plugin";
import { mergeGlobalMcpServers } from "@ccr/core/mcp/toolhub-config";
import { listMcpServerTools } from "@ccr/core/mcp/tool-discovery";
import { createRouteExecutionPlan } from "@ccr/core/routing/execution-plan";
import { capabilities, exportRecipe, parseRecipe, planRecipe, verifyProviderTargets, type Bindings, type RecipeKind } from "./engine";
import { recipeSchema } from "./schema";
import { listRecipes } from "./catalog";

export type RecipeRequest = {
  action: "catalog" | "capabilities" | "schema" | "inspect" | "validate" | "preview" | "apply" | "rollback" | "export" | "simulate" | "explain";
  document?: unknown;
  bindings?: Bindings;
  kind?: RecipeKind;
  select?: string;
  token?: string;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  path?: string;
  profile?: string;
  draftRule?: AppConfig["Router"]["rules"][number];
};
type Activate = (before: AppConfig, after: AppConfig) => Promise<unknown>;

// A restart can resolve with an error status. In that case the caller will
// restore the checkpoint and this callback must also restart the old settings.
export function recipeActivation(
  gateway: { getStatus(): GatewayStatus; restart(config: AppConfig): Promise<GatewayStatus> },
  applyConfig: Activate
): Activate {
  const active = ["starting", "running"].includes(gateway.getStatus().state);
  let attempted = false;
  return async (before, after) => {
    const recovering = attempted;
    attempted = true;
    await applyConfig(before, after);
    if (!active) return;
    const status = gateway.getStatus();
    if (status.state === "error" || status.state === "stopped") {
      if (recovering) {
        const recovered = await gateway.restart(after);
        if (recovered.state === "running" || recovered.state === "starting") return;
      }
      throw new Error(status.lastError || "The gateway did not start.");
    }
  };
}

export async function simulate(config: AppConfig, request: RecipeRequest) {
  if (!request.body || Array.isArray(request.body) || typeof request.body !== "object") throw new Error("Provide a JSON request body.");
  const path = request.path ?? "/v1/messages";
  if (typeof path !== "string" || !path.startsWith("/") || /[?#\s]/.test(path) || !shouldApplyGatewayRouting("POST", path)) {
    throw new Error("Unsupported routing path.");
  }
  const safe = structuredClone(config);
  const headers: Record<string, string> = Object.fromEntries(
    Object.entries(request.headers ?? {}).filter(([key]) => !/^x-auth-(api-key-id|sub)$/i.test(key))
  );
  const profile = safe.profile.profiles.find(p => p.id === request.profile && p.enabled);
  if (request.profile) {
    if (!profile || !safe.profile.enabled) throw new Error("Unknown or disabled routing profile.");
    headers["x-auth-api-key-id"] = headers["x-auth-sub"] = profileApiKeyId(profile.id);
  }
  if (request.draftRule) {
    const rule = structuredClone(request.draftRule);
    if (request.document || rule.type === "script" || !rule.id) throw new Error("Preview one declarative rule at a time.");
    const existing = safe.Router.rules.findIndex(item => item.id === rule.id);
    if (existing < 0) safe.Router.rules.push(rule);
    else safe.Router.rules[existing] = rule;
  }
  const omittedScripts = safe.Router.rules.filter(r => r.type === "script").map(r => r.id);
  if (safe.CUSTOM_ROUTER_PATH) omittedScripts.push("custom-router");
  safe.CUSTOM_ROUTER_PATH = "";
  safe.Router.rules = safe.Router.rules.filter(r => r.type !== "script");
  for (const profile of safe.profile.profiles) {
    if (!profile.routing) continue;
    profile.routing.rules = profile.routing.rules.filter(rule => {
      if (rule.type !== "script") return true;
      omittedScripts.push(["profile", profile.id, rule.id].join(":"));
      return false;
    });
  }
  const adapted = adaptRouteRequestBody(path, request.body);
  const steps: string[] = adapted.modelLocation === "path" ? ["protocol-adapter.route-input"] : [];
  const { decision, body } = await new ClaudeCodeRouterPlugin(safe).routeRequest({
    body: adapted.body, headers, method: "POST", url: path,
    trace: { capture: step => steps.push(step.name) }
  });
  const model = typeof body.model === "string" ? body.model : decision.model;
  const requestedModel = typeof adapted.body.model === "string" ? adapted.body.model : undefined;
  const deniedModel = profileDeniedModel(safe, profile, requestedModel, model);
  const configuredFallback = decision.fallback ?? safe.Router.fallback;
  const fallback = profileAllowedRouteFallback(safe, profile, configuredFallback);
  const plan = createRouteExecutionPlan({ bodyModel: model, fallback, hasRequestBody: true });
  const attempts = deniedModel ? [] : plan.attempts.map(a => a.model);
  return {
    path, protocol: requestProtocolForPath(path), profile: request.profile, requestedModel, model,
    source: decision.source, reason: decision.reason, attempts, deniedModel, omittedScripts,
    ...(request.action === "explain" ? {
      steps, diagnostics: decision.diagnostics, fallback,
      excludedFallbacks: configuredFallback.models.filter(item => !fallback.models.includes(item)),
      omittedPlugins: safe.plugins.filter(plugin => plugin.enabled !== false).map(plugin => plugin.id),
      maxRetryWaitMs: Math.max(0, attempts.length - 1) * ROUTER_MAX_RETRY_AFTER_MS
    } : {})
  };
}

async function verifyTools(config: AppConfig, tools: string[]) {
  if (!tools.length) return;
  // Never accept a server definition from a recipe. Discovery is deliberately
  // deferred to the explicitly confirmed operation, not preview or validation.
  const servers = mergeGlobalMcpServers(config).filter(s => !("enabled" in s) || s.enabled !== false);
  const names = (await Promise.all(servers.map(s => listMcpServerTools(s)))).flat().map(t => t.name);
  for (const tool of tools) {
    if (names.filter(n => n === tool).length !== 1) throw new Error("Missing or ambiguous local MCP tool: " + tool);
  }
}

export async function recipeCommand(request: RecipeRequest, activate?: Activate): Promise<unknown> {
  if (request.action === "schema") return recipeSchema;
  if (request.action === "catalog") return listRecipes();
  if (request.action === "inspect") return parseRecipe(request.document);
  const config = await loadAppConfig();
  if (request.action === "capabilities") {
    const undo = await configRepository.readRuntimeState("recipeUndo") as { revision?: string } | undefined;
    return { ...capabilities(config), undo: undo?.revision === config.configRevision ? undo?.revision : undefined };
  }
  if (request.action === "export" && request.kind) return exportRecipe(config, request.kind, request.select);
  if (request.action === "rollback") {
    if (!request.token || request.token !== config.configRevision) throw new Error("Check the current undo revision before rollback.");
    await configRepository.undoRecipe(request.token);
    const restored = await loadAppConfig();
    await activate?.(config, restored);
    return { restored: true, revision: restored.configRevision };
  }
  if (request.action === "simulate" || request.action === "explain") {
    return simulate(request.document ? planRecipe(config, request.document, request.bindings).next : config, request);
  }
  if (!["preview", "validate", "apply"].includes(request.action)) throw new Error("Invalid recipe command.");
  const { next, preview, providers } = planRecipe(config, request.document, request.bindings);
  if (request.action === "validate") return { valid: true, warnings: preview.warnings, tools: preview.tools };
  if (request.action === "preview") return preview;
  if (!request.token || request.token !== preview.token) throw new Error("Preview again before applying. Configuration or bindings changed.");
  await verifyProviderTargets(providers);
  await verifyTools(config, preview.tools);
  const saved = await saveRecipeConfig(next);
  try {
    await activate?.(config, saved);
  } catch (error) {
    await configRepository.undoRecipe(saved.configRevision!);
    await activate?.(saved, await loadAppConfig());
    throw error;
  }
  return { applied: true, revision: saved.configRevision, changes: preview.changes };
}
