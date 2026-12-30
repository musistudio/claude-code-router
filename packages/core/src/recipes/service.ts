import { pluginService } from "@miwu/core/plugins/service";
import { configuredScheduler, schedulerId } from "@miwu/core/contracts/account-scheduler";
import { AccountScheduler } from "@miwu/core/plugins/built-ins/account-scheduler";
import { modelRegistryForConfig } from "@miwu/core/routing/model-registry";
import { providerProtocolForClientProtocol } from "@miwu/core/providers/runtime-topology";
import { estimateLimitUsage } from "@miwu/core/gateway/limits/window-limiter";
import { profileAllowedRouteFallback, profileDeniedModel } from "@miwu/core/profiles/model-allowlist";
import { ROUTER_MAX_RETRY_AFTER_MS } from "@miwu/core/contracts/app";
import { adaptRouteRequestBody } from "@miwu/core/routing/protocol-adapter";
import { requestProtocolForPath, shouldApplyGatewayRouting } from "@miwu/core/routing/protocol-endpoints";
import { profileApiKeyId } from "@miwu/core/profiles/api-key";
import { loadAppConfig, saveRecipeConfig } from "@miwu/core/config/config";
import { configRepository } from "@miwu/core/config/config-repository";
import { isSensitiveRequestLogHeaderName } from "@miwu/core/observability/sensitive-headers";
import type { AppConfig, GatewayStatus } from "@miwu/core/contracts/app";
import { MiwuPlugin } from "@miwu/core/gateway/miwu-plugin";
import { mergeGlobalMcpServers } from "@miwu/core/contracts/mcp";
import { listMcpServerTools } from "@miwu/core/mcp/tool-discovery";
import { createRouteExecutionPlan } from "@miwu/core/routing/execution-plan";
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
  live?: boolean;
  historyId?: number;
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
  const { decision, body } = await new MiwuPlugin(safe).routeRequest({
    body: adapted.body, headers, method: "POST", url: path,
    trace: { capture: step => steps.push(step.name) }
  });
  const model = typeof body.model === "string" ? body.model : decision.model;
  const requestedModel = typeof adapted.body.model === "string" ? adapted.body.model : undefined;
  const deniedModel = profileDeniedModel(safe, profile, requestedModel, model);
  const configuredFallback = decision.fallback ?? safe.Router.fallback;
  const fallback = profileAllowedRouteFallback(safe, profile, configuredFallback);
  const plan = createRouteExecutionPlan({ bodyModel: model, fallback, hasRequestBody: true });
  const settings = configuredScheduler(safe);
  const live = request.live && !request.document && settings && pluginService.scheduler &&
    JSON.stringify(pluginService.scheduler.settings) === JSON.stringify(settings) ? pluginService.scheduler : undefined;
  const scheduler = live ?? (settings && new AccountScheduler(settings));
  const client = requestProtocolForPath(path);
  const excludedGroups: string[] = [];
  const context = scheduler ? { headers, body, usage: estimateLimitUsage("POST", Buffer.from(JSON.stringify(body))),
    budget: { ...scheduler.begin(), sessionId: decision.sessionId } } : undefined;
  const attempts = deniedModel ? [] : plan.attempts.flatMap(({ model }) => {
    if (!model || !client || !scheduler) return [model];
    const group = scheduler.group(safe, model, client, profile, live ? context : undefined);
    if (group && !group.length) excludedGroups.push(model);
    return group ?? [model];
  });
  const accountPlan = scheduler && client ? {
    maxAttempts: scheduler.settings.maxUpstreamAttempts, excludedGroups,
    state: live ? "live" : "static", sampledAt: live ? new Date().toISOString() : undefined,
    unknown: live ? [] : ["usage", "cooldowns", "inFlight", "affinity", "rotation"],
    choices: attempts.flatMap(selector => {
      if (!selector) return [];
      const target = modelRegistryForConfig(safe).resolveProviderModel(selector);
      const protocol = target && providerProtocolForClientProtocol(target.provider, client, target.model);
      if (!target || !protocol) return [];
      const preview = scheduler.preview({ provider: target.provider, model: target.model, protocol, name: target.provider.name,
        ...context! });
      return [{ model: selector, ...preview }];
    })
  } : undefined;
  return {
    path, protocol: requestProtocolForPath(path), profile: request.profile, requestedModel, model,
    source: decision.source, reason: decision.reason, attempts, deniedModel: deniedModel ?? excludedGroups[0], omittedScripts,
    ...(accountPlan ? { accountPlan } : {}),
    ...(request.action === "explain" ? {
      steps, diagnostics: decision.diagnostics, fallback,
      excludedFallbacks: configuredFallback.models.filter(item => !fallback.models.includes(item)),
      omittedPlugins: safe.plugins.filter(plugin => plugin.enabled !== false && plugin.id !== schedulerId).map(plugin => plugin.id),
      maxRetryWaitMs: scheduler ? scheduler.settings.maxWaitMs : Math.max(0, attempts.length - 1) * ROUTER_MAX_RETRY_AFTER_MS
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
    const undo = await configRepository.readRuntimeState("recipeUndo") as { revision: string; token?: string } | undefined;
    return { ...capabilities(config), undo: undo && undo.revision === config.configRevision ? undo.token ?? undo.revision : undefined };
  }
  if (request.action === "export" && request.kind) return exportRecipe(config, request.kind, request.select);
  if (request.action === "rollback") {
    if (!request.token) throw new Error("Check the current undo revision before rollback.");
    await configRepository.undoRecipe(request.token);
    const restored = await loadAppConfig();
    await activate?.(config, restored);
    return { restored: true, revision: restored.configRevision };
  }
  if (request.action === "simulate" || request.action === "explain") {
    const target = request.document ? planRecipe(config, request.document, request.bindings).next : config;
    if (request.historyId !== undefined) {
      if (!Number.isSafeInteger(request.historyId) || request.historyId < 1 || request.body) throw Error("Invalid request log ID");
      const { getRequestLogDetail } = await import("../observability/request-log-store.js");
      const entry = await getRequestLogDetail({ id: request.historyId });
      const payload = entry?.requestBody;
      const unknown = { history: { id: request.historyId, uncertain: true, reason: "missing_or_incomplete_body" } };
      if (!entry || !payload || payload.preview || payload.truncated || payload.encoding !== "utf8") return unknown;
      let body;
      try { body = JSON.parse(payload.text); } catch { return unknown; }
      if (!body || typeof body !== "object" || Array.isArray(body)) return unknown;
      // Replay the same case-insensitive header lookup as the router. Never
      // replay credentials, redaction placeholders or internal auth context.
      const headers: Record<string, string> = Object.create(null);
      for (const [key, value] of Object.entries(entry.requestHeaders)) {
        const name = key.trim().toLowerCase();
        const first = Array.isArray(value) ? value[0] : value;
        if (isSensitiveRequestLogHeaderName(name) || name.startsWith("x-miwu-") ||
            typeof first !== "string" || first === "[redacted]") continue;
        headers[name] = first;
      }
      for (const [key, value] of Object.entries(request.headers ?? {})) headers[key.toLowerCase()] = value;
      const simulated = await simulate(target, { ...request, path: request.path ?? entry.path, headers, body, live: false });
      return { ...simulated, history: { id: entry.id, originalModel: entry.resolvedModel ?? entry.model,
        sampledAt: entry.createdAt, uncertain: true, reason: "historical_scheduler_state_unavailable" } };
    }
    return simulate(target, request);
  }
  if (!["preview", "validate", "apply"].includes(request.action)) throw new Error("Invalid recipe command.");
  const { next, preview, providers } = planRecipe(config, request.document, request.bindings);
  if (request.action === "validate") return { valid: true, warnings: preview.warnings, tools: preview.tools };
  if (request.action === "preview") return preview;
  if (!request.token || request.token !== preview.token) throw new Error("Preview again before applying. Configuration or bindings changed.");
  await verifyProviderTargets(providers);
  await verifyTools(config, preview.tools);
  const saved = await commitSettings(config, next, activate);
  return { applied: true, revision: saved.configRevision, changes: preview.changes };
}

// Only the private CLI bridge may submit a staged config. Public recipes
// still require document validation, target checks and their preview token.
export async function commitSettings(config: AppConfig, next: AppConfig, activate?: Activate) {
  if (!config.configRevision || next.configRevision !== config.configRevision) {
    throw Error("Configuration changed. Preview again before applying.");
  }
  const saved = await saveRecipeConfig(next);
  try {
    await activate?.(config, saved);
  } catch (error) {
    await configRepository.undoRecipe(saved.configRevision!);
    await activate?.(saved, await loadAppConfig());
    throw error;
  }
  return saved;
}
