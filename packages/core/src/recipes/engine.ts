import { createHash } from "node:crypto";
import {
  availableGatewayModelIds, type AppConfig, type GatewayProviderConfig, type ProfileConfig,
  type RouterRule, type RouterFallbackConfig, type VirtualModelProfileConfig
} from "@miwu/core/contracts/app";
import { compileRouterConfig } from "@miwu/core/routing/config-compiler";
import { ModelRegistry } from "@miwu/core/routing/model-registry";
import { validateRemoteManifestProvider } from "@miwu/core/providers/manifest-service";
import { providerIdentitySafetyIssue } from "@miwu/core/providers/presets/index";
import { decodeProviderRecipeLink } from "@miwu/core/providers/quick-import";
import { recipeKinds, validateDocument } from "./schema";

type Inputs = Record<string, { title: string; type: "model" | "tool" }>;
type Provider = GatewayProviderConfig & { baseUrl: string };
type Virtual = VirtualModelProfileConfig;
type Specs = {
  provider: Provider;
  routing: { rules: RouterRule[]; fallback?: RouterFallbackConfig };
  "virtual-model": Virtual;
  profile: Pick<ProfileConfig, "id" | "name" | "agent" | "model" | "availableModels" | "routing"> &
    { providers?: Provider[]; virtualModels?: Virtual[] };
};
export type RecipeKind = typeof recipeKinds[number];
export type Recipe = {
  schemaVersion: 1; id: string; name: string; version: string; description?: string; inputs?: Inputs;
} & { [K in RecipeKind]: { kind: K; spec: Specs[K] } }[RecipeKind];
export type Bindings = Record<string, string>;
export type RecipePreview = { changes: string[]; warnings: string[]; tools: string[]; token: string; resolved: Recipe };

const unsafe = /^(?:__proto__|prototype|constructor|authorization|cookie|set-cookie|x-api-key|api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret|private[-_]?key)$/i;
const suspicious = /(?:\bBearer\s+\S+|\bsk-[\w-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY|(?:api[-_]?key|password|authorization|access[-_]?token|cookie)\s*[:=]\s*\S+|\$[A-Za-z_]\w*|\x00)/i;
function inspect(value: unknown, depth = 0) {
  if (depth > 24) throw new Error("Recipe nesting limit exceeded.");
  if (typeof value === "string" && suspicious.test(value)) throw new Error("Remove secrets or environment references before sharing.");
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (unsafe.test(key) || suspicious.test(key)) throw new Error("Unsafe property in recipe.");
      inspect(child, depth + 1);
    }
  }
}
export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export function parseRecipe(input: unknown): Recipe {
  let value = input;
  if (typeof value === "string") {
    if (Buffer.byteLength(value) > 524288) throw new Error("Recipe exceeds 512 KiB.");
    if (/^miwu:\/\/recipe\b/i.test(value.trim())) {
      value = decodeProviderRecipeLink(value);
      if (!value) throw new Error("Invalid provider link.");
    } else {
      try { value = JSON.parse(value); } catch { throw new Error("Invalid recipe JSON."); }
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a recipe document.");
  inspect(value);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > 524288) throw new Error("Recipe exceeds 512 KiB.");
  const data = JSON.parse(json);
  if (data.version === 1 && data.baseUrl && !data.kind) {
    const { version: _, ...spec } = data;
    return parseRecipe({ schemaVersion: 1, kind: "provider", version: "1", name: spec.name, id: "provider-" + digest(spec).slice(0, 12), spec });
  }
  validateDocument(data, data.kind);
  const recipe: Recipe = data;
  if (recipe.kind === "provider") checkProvider(recipe.spec);
  if (recipe.kind === "profile") recipe.spec.providers?.forEach(checkProvider);
  return recipe;
}

function unique(values: string[], label: string) {
  const seen = new Set<string>();
  for (const value of values) {
    const key = value.trim().toLowerCase();
    if (seen.has(key)) throw new Error("Duplicate " + label + ": " + value);
    seen.add(key);
  }
}

function checkProvider(p: Provider) {
  if (p.name.toLowerCase() === "fusion") throw new Error("Invalid provider name.");
  const identityIssue = providerIdentitySafetyIssue({ baseUrl: p.baseUrl, name: p.name });
  if (identityIssue) throw new Error(identityIssue.message);
  unique(p.models, "model");
  const target = (value: string) => {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        /^(localhost|.*\.(?:localhost|local|internal|home|lan)|\[.*\]|[0-9.]+)$/i.test(url.hostname) || value.includes("${")) {
      throw new Error("Use a public HTTPS hostname without query, fragment or credentials.");
    }
    return url.origin;
  };
  const origin = target(p.baseUrl);
  for (const value of Object.values(p.extraHeaders ?? {})) {
    if (typeof value !== "string" || /[\r\n]/.test(value)) throw new Error("Invalid header value.");
  }
  function checkEndpoint(value: string) {
    if (target(new URL(value, p.baseUrl).href) !== origin) throw new Error("Provider endpoints must share the provider origin.");
  }
  for (const capability of p.capabilities ?? []) {
    target(capability.baseUrl);
    checkEndpoint(capability.baseUrl);
    if (capability.endpoint) checkEndpoint(capability.endpoint);
  }
  for (const c of p.account?.connectors ?? []) {
    if (c.type === "http-json") {
      target(c.endpoint);
      checkEndpoint(c.endpoint);
    }
    if (c.type === "standard") {
      if (c.endpoint) checkEndpoint(c.endpoint);
      c.endpoints?.forEach(checkEndpoint);
    }
  }
}

// Bind only typed references. Never interpolate JSON, instructions or URLs.
function visitReferences(recipe: Recipe, bind: (type: "model" | "tool", value: string) => string) {
  const model = (v: string) => bind("model", v);
  function routes(rules: RouterRule[]) {
    for (const r of rules) {
      if (r.target) r.target = model(r.target);
      if (r.fallback) r.fallback.models = r.fallback.models.map(model);
      for (const rw of r.rewrites ?? (r.rewrite ? [r.rewrite] : [])) {
        if (rw.key === "request.body.model" && rw.value) rw.value = model(rw.value);
      }
    }
  }
  function virtual(v: Virtual) {
    if (v.baseModel?.fixedModel) v.baseModel.fixedModel = model(v.baseModel.fixedModel);
    for (const t of v.tools) if (t.visibility === "internal") t.name = bind("tool", t.name);
  }
  if (recipe.kind === "routing") {
    routes(recipe.spec.rules);
    if (recipe.spec.fallback) recipe.spec.fallback.models = recipe.spec.fallback.models.map(model);
  } else if (recipe.kind === "virtual-model") virtual(recipe.spec);
  else if (recipe.kind === "profile") {
    const s = recipe.spec;
    s.model = model(s.model);
    if (s.availableModels) s.availableModels = s.availableModels.map(model);
    routes(s.routing?.rules ?? []);
    s.virtualModels?.forEach(virtual);
  }
}

export function resolveRecipe(input: unknown, bindings: Bindings = {}) {
  const recipe = parseRecipe(input);
  const used = new Set<string>();
  const tools = new Set<string>();
  visitReferences(recipe, (type, value) => {
    const key = /^\$\{([\w.-]+)\}$/.exec(value)?.[1];
    if (key) {
      if (!Object.hasOwn(recipe.inputs ?? {}, key) || recipe.inputs?.[key]?.type !== type) throw new Error("Invalid " + type + " input: " + key);
      if (!Object.hasOwn(bindings, key) || typeof bindings[key] !== "string" || !bindings[key].trim()) throw new Error("Bind " + type + " input: " + key);
      value = bindings[key].trim();
      used.add(key);
    }
    if (type === "tool") tools.add(value);
    return value;
  });
  if (JSON.stringify(recipe.spec).includes("${")) throw new Error("Only whole model and tool references can be bound.");
  for (const key of [...Object.keys(recipe.inputs ?? {}), ...Object.keys(bindings)]) {
    if (!used.has(key)) throw new Error("Unused binding: " + key);
  }
  delete recipe.inputs;
  return { recipe: parseRecipe(recipe), tools: [...tools] };
}

export function planRecipe(config: AppConfig, input: unknown, bindings: Bindings = {}) {
  const { recipe, tools } = resolveRecipe(input, bindings);
  const next = structuredClone(config);
  const changes: string[] = [];
  const warnings: string[] = [];
  const providers = recipe.kind === "provider" ? [recipe.spec] : recipe.kind === "profile" ? recipe.spec.providers ?? [] : [];
  const virtuals = recipe.kind === "virtual-model" ? [recipe.spec] : recipe.kind === "profile" ? recipe.spec.virtualModels ?? [] : [];
  for (const p of providers) {
    unique([...next.Providers.map(item => item.name), p.name], "provider");
    next.Providers.push({ ...p, enabled: true, autoFetchModels: false });
    changes.push("+ Provider " + p.name + " → " + p.baseUrl);
    warnings.push("No credentials imported. Configure access locally before using " + p.name + ".");
  }
  let registry = new ModelRegistry(next);
  const requireModel = (model: string) => {
    if (!registry.isConfigured(model)) throw new Error("Unknown or disabled model: " + model);
  };
  for (const v of virtuals) {
    const existing = next.virtualModelProfiles ??= [];
    unique([...existing.map(item => item.id), v.id], "virtual model id");
    unique([...existing.map(item => item.key), v.key], "virtual model key");
    for (const key of ["exactAliases", "prefixes", "suffixes"] as const) {
      const normalize = (s: string) => key === "exactAliases" ? s.replace(/^fusion\//i, "") : s;
      unique([...new Set(existing.flatMap(item => item.match?.[key] ?? []).map(normalize)), ...v.match[key].map(normalize)], "virtual model match");
    }
    if (!v.match.exactAliases.length && !v.match.prefixes.length && !v.match.suffixes.length) throw new Error("A virtual model needs a match.");
    if (v.baseModel?.mode === "fixed") requireModel(v.baseModel.fixedModel ?? "");
    unique(v.tools.map(t => t.name), "tool");
    if (v.tools.some(t => t.visibility === "internal") && v.execution.mode !== "tool_loop") throw new Error("Internal tools require tool_loop.");
    if (v.instructions) warnings.push("Review instructions for " + v.displayName + " before applying.");
    existing.push({ ...v, enabled: v.enabled ?? true });
    registry = new ModelRegistry(next);
    changes.push("+ Virtual model " + v.displayName + " (" + v.execution.mode + ")");
  }
  const checkRules = (rules: RouterRule[], previous: RouterRule[]) => {
    unique([...new Set(previous.map(r => r.id)), ...rules.map(r => r.id)], "route id");
    for (const rule of rules) {
      if (rule.type === "condition" ? !rule.condition || rule.pattern : !rule.pattern || rule.condition) throw new Error("Invalid rule match: " + rule.id);
      if ([rule.target, rule.rewrite, rule.rewrites].filter(Boolean).length !== 1) throw new Error("Specify one route action: " + rule.id);
      if (rule.target) requireModel(rule.target);
      rule.fallback?.models.forEach(requireModel);
      const rewrites = rule.rewrites ?? (rule.rewrite ? [rule.rewrite] : []);
      for (const r of rewrites) {
        if (r.key === "request.body.model" && ((r.operation ?? "set") !== "set" || !r.value)) throw new Error("Model rewrites must set a model.");
        if (r.key === "request.body.model") requireModel(r.value!);
      }
      if (previous.some(p => p.enabled && ((p.pattern && rule.pattern?.startsWith(p.pattern)) ||
        (p.condition && JSON.stringify(p.condition) === JSON.stringify(rule.condition))))) warnings.push("Earlier rule may shadow " + rule.name);
      rule.enabled ??= true;
      previous.push(rule);
      changes.push("+ Rule #" + previous.length + " " + rule.name);
    }
  };
  if (recipe.kind === "routing") {
    checkRules(recipe.spec.rules, next.Router.rules);
    if (recipe.spec.fallback) {
      recipe.spec.fallback.models.forEach(requireModel);
      changes.push("Fallback " + JSON.stringify(next.Router.fallback) + " → " + JSON.stringify(recipe.spec.fallback));
      next.Router.fallback = recipe.spec.fallback;
    }
  }
  if (recipe.kind === "profile") {
    const { providers: _, virtualModels: __, ...p } = recipe.spec;
    unique([...next.profile.profiles.map(item => item.id), p.id], "profile");
    requireModel(p.model);
    p.availableModels?.forEach(requireModel);
    checkRules(p.routing?.rules ?? [], []);
    next.profile.profiles.push({ ...p, scope: "miwu", enabled: true });
    if (!next.profile.enabled) warnings.push("Profiles are disabled locally. Enable profiles separately to use this profile.");
    changes.push("+ miwu profile " + p.name + " → " + p.model);
  }
  if (!changes.length) throw new Error("Empty recipe.");
  const previous = new Set(compileRouterConfig(config).diagnostics.map(d => JSON.stringify(d)));
  for (const d of compileRouterConfig(next).diagnostics) if (!previous.has(JSON.stringify(d))) throw new Error(d.message);
  if (tools.length) warnings.push("Internal tools execute locally. Confirm tool access before applying.");
  const preview: RecipePreview = { resolved: recipe, changes, warnings, tools, token: digest([config.configRevision, recipe]) };
  return { next, preview, providers };
}

export async function verifyProviderTargets(providers: Provider[]) {
  for (const provider of providers) await validateRemoteManifestProvider(provider);
}

export function exportRecipe(config: AppConfig, kind: RecipeKind, select?: string): Recipe {
  const find = <T>(items: T[], match: (item: T) => boolean) => {
    const item = items.find(match);
    if (!item) throw new Error("Choose a configured " + kind + ".");
    return item;
  };
  let spec: unknown;
  if (kind === "provider") {
    const p = find(config.Providers, p => p.name === select || p.id === select && !!select);
    const { name, models, type, forwardThinkingParameters, supportsDeferredTools, modelDisplayNames, modelDescriptions, modelMetadata, capabilities, account, extraBody } = p;
    const extraHeaders = Object.fromEntries(Object.entries(p.extraHeaders ?? {}).filter(([k]) => ["X-Team", "HTTP-Referer", "X-Title", "anthropic-version"].includes(k)));
    spec = { name, models, type, extraBody, ...(Object.keys(extraHeaders).length ? { extraHeaders } : {}), baseUrl: p.baseUrl || p.api_base_url || p.baseurl, forwardThinkingParameters, supportsDeferredTools,
      modelDisplayNames, modelDescriptions, modelMetadata, capabilities,
      account: account?.connectors?.length ? { connectors: account.connectors, enabled: account.enabled } : undefined };
  } else if (kind === "routing") {
    const rules = select ? [find(config.Router.rules, r => r.id === select)] : config.Router.rules;
    spec = { rules: rules.map(publicRule), ...(!select ? { fallback: config.Router.fallback } : {}) };
  } else if (kind === "virtual-model") {
    const { metadata, ...v } = find(config.virtualModelProfiles ?? [], v => v.id === select);
    if (metadata && Object.keys(metadata).length) throw new Error("Private virtual model metadata is not portable.");
    spec = v;
  } else if (kind === "profile") {
    const { id, name, agent, model, availableModels, routing } = find(config.profile.profiles, p => p.id === select);
    spec = { id, name, agent, model, availableModels, routing: routing && { ...routing, rules: routing.rules.map(publicRule) } };
  } else throw new Error("Unknown recipe kind.");
  const recipe = parseRecipe({ schemaVersion: 1, version: "1.0.0", id: kind + "-" + digest(spec).slice(0, 12), name: select || kind, kind, spec });
  const inputs: Inputs = {};
  const refs = new Map<string, string>();
  visitReferences(recipe, (type, value) => {
    const key = type + ":" + value;
    if (!refs.has(key)) {
      const id = type + (refs.size + 1);
      refs.set(key, id);
      inputs[id] = { title: id, type };
    }
    return "${" + refs.get(key) + "}";
  });
  if (refs.size) recipe.inputs = inputs;
  return parseRecipe(recipe);
}

function publicRule(rule: RouterRule) {
  if (rule.type === "script" || rule.script) throw new Error("Scripts must remain local.");
  const { id, name, enabled, type, condition, pattern, fallback, target, rewrite, rewrites } = rule;
  return { id, name, enabled, type, condition, pattern: condition ? undefined : pattern, fallback,
    ...(rewrites?.length ? { rewrites } : rewrite ? { rewrite } : { target }) };
}

export function capabilities(config: AppConfig) {
  return { schemaVersion: 1, kinds: recipeKinds, models: availableGatewayModelIds(config),
    providers: config.Providers.map(p => p.name), routing: config.Router.rules.filter(r => r.type !== "script").map(r => r.id),
    profiles: config.profile.profiles.map(p => p.id), virtualModels: config.virtualModelProfiles?.map(p => p.id) ?? [] };
}
