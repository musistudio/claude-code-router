import { resolveProviderModelSelector } from "./provider-pipeline";
import type { AppConfig, RouterRule } from "@ccr/core/contracts/app";

/** Rename stored selectors without touching credentials, URLs, prompts or scripts. */
export function renameProviderReferences(config: AppConfig, previousName: string, nextName: string): AppConfig {
  if (previousName === nextName) return config;
  const next = structuredClone(config);
  const rewrite = (value: string): string => {
    const trimmed = value.trim();
    for (const separator of ["/", ","]) {
      const prefix = `${previousName}${separator}`;
      if (trimmed.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase()) {
        return `${nextName}/${trimmed.slice(prefix.length).trim()}`;
      }
    }
    return value;
  };
  rewriteModelTargets(next, rewrite, { previousName, nextName });
  return next;
}

/** Mutate a draft, including dormant rules, fallback chains and legacy selectors.
 * Match conditions describe incoming traffic and only change on provider rename. */
export function rewriteModelTargets(
  next: AppConfig,
  rewrite: (value: string, location: string) => string,
  rename?: { previousName: string; nextName: string }
) {
  let location = "Router";
  const fields = (value: object | undefined, names: string[], lists: string[] = []) => {
    if (!value) return;
    const record = value as Record<string, unknown>;
    for (const name of names) {
      if (typeof record[name] === "string") record[name] = rewrite(record[name], location);
    }
    for (const name of lists) {
      if (Array.isArray(record[name])) record[name] = record[name].map((item) => typeof item === "string" ? rewrite(item, location) : item);
    }
  };
  const rules = (items: RouterRule[]) => {
    const parent = location;
    for (const rule of items) {
      location = [parent, rule.name || rule.id].join(" · ");
      fields(rule, ["target"]);
      fields(rule.fallback, [], ["models"]);
      if (rename && rule.type === "model-prefix") fields(rule, ["pattern"]);
      if (rename && rule.condition) {
        rule.condition.right = rewritePathValue(rule.condition.left, rule.condition.right);
      }
      for (const change of [...(rule.rewrites ?? []), ...(rule.rewrite ? [rule.rewrite] : [])]) {
        if (change.value) change.value = rewritePathValue(change.key, change.value);
        if (rename && change.match) change.match = rewritePathValue(change.key, change.match);
      }
    }
  };
  const rewritePathValue = (field: string, value: string): string => {
    if (field.trim() === "request.body.model") return rewrite(value, location);
    const providerFields = ["request.body.provider", "request.header.x-target-provider", "request.header.x-gateway-target-provider"];
    return rename && providerFields.includes(field.trim()) && value.trim().toLowerCase() === rename.previousName.toLowerCase() ? rename.nextName : value;
  };
  if (rename && next.preferredProvider === rename.previousName) next.preferredProvider = rename.nextName;
  fields(next.Router.fallback, [], ["models"]);
  rules(next.Router.rules);
  const modelFields = ["model", "fableModel", "haikuModel", "opusModel", "sonnetModel", "smallFastModel"];
  location = "Claude Code";
  fields(next.profile.claudeCode, modelFields);
  location = "Codex";
  fields(next.profile.codex, ["model", "codexNativeImageModel"]);
  for (const profile of next.profile.profiles) {
    location = profile.name || profile.agent;
    fields(profile, modelFields, ["availableModels"]);
    if (profile.agent === "codex") fields(profile, ["codexNativeImageModel"]);
    if (profile.routing) rules(profile.routing.rules);
  }
  for (const profile of next.virtualModelProfiles ?? []) {
    location = "Fusion · " + profile.id;
    fields(profile.baseModel, ["fixedModel"]);
    const vision = profile.metadata?.fusionVision;
    if (isRecord(vision)) fields(vision, ["model", "modelSelector"], ["fallbackModels"]);
    const media = profile.metadata?.fusionMedia;
    if (isRecord(media)) fields(media, ["imageModelSelector", "videoModelSelector"], ["imageFallbackModelSelectors", "videoFallbackModelSelectors"]);
  }
  location = "ToolHub";
  fields(next.toolHub?.llm, ["model"]);
  for (const plugin of next.plugins ?? []) {
    if (plugin.id !== "claude-design" && plugin.id !== "cursor-proxy") continue;
    if (!isRecord(plugin.config)) continue;
    if (rename && plugin.config.targetProvider === rename.previousName) plugin.config.targetProvider = rename.nextName;
    location = plugin.id;
    fields(plugin.config, ["targetModel"]);
    const routing = plugin.config.routing;
    if (!isRecord(routing)) continue;
    fields(routing, ["default", "defaultTarget"]);
    if (isRecord(routing.modelMap)) {
      for (const [model, target] of Object.entries(routing.modelMap)) {
        if (typeof target === "string") routing.modelMap[model] = rewrite(target, location);
      }
    }
    if (Array.isArray(routing.rules)) {
      for (const rule of routing.rules) if (isRecord(rule)) fields(rule, ["target"]);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Review every stored target, including hidden profiles, fallback rules and Fusion models. */
export function providerRemovalPlan(config: AppConfig, index: number, replacements: ReadonlyMap<string, string> = new Map(), disable = false) {
  const provider = config.Providers[index];
  if (!provider) throw new Error("Provider no longer exists.");
  const next = structuredClone(config);
  const remaining = next.Providers.filter((_, i) => i !== index);
  const choices = remaining.filter(p => p.enabled !== false)
    .flatMap(p => p.models.map(model => [p.name, model].join("/")));
  const targets = new Map<string, number>();
  const locations = new Map<string, Set<string>>();
  let complete = true;
  rewriteModelTargets(next, (value, location) => {
    const match = resolveProviderModelSelector(value, config.Providers);
    if (!match || match.providerIndex !== index) return value;
    const key = [provider.name, match.model].join("/");
    locations.set(key, (locations.get(key) ?? new Set<string>()).add(location));
    targets.set(key, (targets.get(key) ?? 0) + 1);
    const replacement = replacements.get(key);
    if (replacement && choices.includes(replacement)) return replacement;
    complete = false;
    return value;
  });
  if (next.preferredProvider === provider.name) {
    next.preferredProvider = remaining.find(p => p.enabled !== false)?.name ?? "";
  }
  if (disable) next.Providers[index].enabled = false;
  else next.Providers = remaining;
  return { choices, targets, locations, next: complete ? next : undefined };
}
