import {
  isGatewayProviderEnabled, type AppConfig, type ProfileConfig, type RouterFallbackConfig, type RouterRule, type VirtualModelProfileConfig
} from "@miwu/core/contracts/app";
import { configuredScheduler } from "@miwu/core/contracts/account-scheduler";
import { normalizeProviderModelSelector } from "./common";
import { profileAgentLabel, profileModelMatchesQuery } from "./profiles";
import { rewriteModelTargets } from "./provider-references";
import { resolveProviderModelSelector } from "./provider-pipeline";
import {
  formatRouterRuleCondition, fusionModelNameFromSelector, fusionModelSelector, providerModelDisplayName, routerRuleRewritesFromRule, virtualModelCatalogNames
} from "./providers";

type Role = "model" | "opusModel" | "sonnetModel" | "haikuModel" | "smallFastModel" | "fableModel" | "codexNativeImageModel";

export type RouteDestination = {
  key: string;
  providerName: string;
  providerIndex?: number;
  virtualModelIndex?: number;
  model: string;
  available: boolean;
};

export type RouteBinding = {
  id: string;
  sourceId: string;
  label: string;
  detail?: string;
  value: string;
  target?: RouteDestination;
  defaultOption?: string;
  role?: Role;
  ruleIndex?: number;
  rewriteIndex?: number;
  fallbackIndex?: number;
  inactive?: boolean;
};

export type RouteSource = {
  id: string;
  profileIndex?: number;
  name: string;
  color: string;
  routes: RouteBinding[];
};

export type RouteUsage = { source: RouteSource; routes: RouteBinding[] };

// Index actual bindings before focus and pagination hide other users.
export function modelUsageByTarget(sources: RouteSource[], groupBy: "key" | "providerName" = "key") {
  const usage = new Map<string, RouteUsage[]>();
  for (const source of sources) {
    const byTarget = new Map<string, RouteBinding[]>();
    for (const route of source.routes) {
      if (!route.target) continue;
      const key = route.target[groupBy];
      let routes = byTarget.get(key);
      if (!routes) {
        routes = [];
        byTarget.set(key, routes);
        const users = usage.get(key) ?? [];
        users.push({ source, routes });
        usage.set(key, users);
      }
      routes.push(route);
    }
  }
  return usage;
}

const colors = ["#4675da", "#d26a41", "#129478", "#9460db", "#1892ad", "#d35282"];

function toolDestination(vm: VirtualModelProfileConfig, virtualModelIndex: number, providers: AppConfig["Providers"], alias: string): RouteDestination {
  const base = resolveProviderModelSelector(vm.baseModel?.fixedModel, providers);
  const provider = base && providers[base.providerIndex];
  return {
    virtualModelIndex, model: base?.model ?? alias, providerIndex: base?.providerIndex,
    providerName: base?.providerName ?? "Fusion", key: fusionModelSelector(alias),
    available: vm.enabled !== false && (!vm.baseModel?.fixedModel ||
      !!(base && provider && isGatewayProviderEnabled(provider) && provider.models.includes(base.model)))
  };
}

function resolveDestination(config: AppConfig, value: string): RouteDestination | undefined {
  if (value.startsWith("group/")) {
    const scheduler = configuredScheduler(config);
    const group = scheduler?.mode === "enforce" && scheduler.groups.find(g => "group/" + g.id === value);
    if (group) return { key: value, providerName: "group", model: group.id,
      available: group.members.some(m => {
        const match = resolveProviderModelSelector(m.model, config.Providers);
        return !!match && isGatewayProviderEnabled(config.Providers[match.providerIndex]);
      }) };
  }
  const match = resolveProviderModelSelector(value, config.Providers);
  if (match) {
    const provider = config.Providers[match.providerIndex];
    return {
      ...match, key: `${match.providerName}/${match.model}`,
      available: isGatewayProviderEnabled(provider) && provider.models.includes(match.model)
    };
  }
  const model = fusionModelNameFromSelector(normalizeProviderModelSelector(value));
  const virtualModelIndex = config.virtualModelProfiles?.findIndex(vm =>
    [vm.key, vm.displayName, ...virtualModelCatalogNames(vm).map(fusionModelNameFromSelector)]
      .some(alias => alias?.toLowerCase() === model.toLowerCase())) ?? -1;
  const vm = config.virtualModelProfiles?.[virtualModelIndex];
  return vm && toolDestination(vm, virtualModelIndex, config.Providers, model);
}

// Only configured destinations belong on the map. An allowlist, an unused Fusion
// definition or a dynamic script does not by itself send traffic to a model.
export function buildRouteSources(config: AppConfig, t: (key: string) => string, includeInactive = false): RouteSource[] {
  function buildSource(profile: ProfileConfig | undefined, profileIndex?: number): RouteSource {
    const id = profile ? `agent:${profile.id}` : "gateway";
    const routes: RouteBinding[] = [];
    const router = profile ? profile.routing : config.Router;
    function add(row: Omit<RouteBinding, "sourceId" | "target">) {
      const inactive = row.ruleIndex !== undefined && (profile?.routing?.enabled === false || !router?.rules[row.ruleIndex].enabled);
      routes.push({ ...row, inactive, id: `${id}:${row.id}`, sourceId: id, target: row.value ? resolveDestination(config, row.value) : undefined });
    }
    function addRole(role: Role, label: string, defaultOption?: string) {
      add({ role, label, value: profile?.[role] || "", id: role, defaultOption });
    }
    if (profile && profile.agent !== "claude-design") {
      const required = ["claude-code", "kimi"].includes(profile.agent) || profile.availableModels?.length;
      addRole("model", t("Primary model"), required ? undefined : t("Follows gateway default"));
      if (profile.agent === "claude-code") {
        const inherit = t("Keep Claude Code default");
        addRole("opusModel", "Opus", inherit);
        addRole("sonnetModel", "Sonnet", inherit);
        const separateFast = profile.smallFastModel && profile.smallFastModel !== profile.haikuModel;
        addRole("haikuModel", separateFast ? "Haiku" : "Haiku / Fast", inherit);
        if (separateFast) addRole("smallFastModel", "Fast", inherit);
        addRole("fableModel", "Fable", inherit);
      }
      if (profile.agent === "codex" && profile.codexNativeImageGeneration) {
        addRole("codexNativeImageModel", t("Image generation model"), t("Codex default (gpt-image-2)"));
      }
    }
    function fallbackRows(fallback?: RouterFallbackConfig, rule?: RouterRule, ruleIndex?: number) {
      if (fallback?.mode !== "model-chain") return;
      fallback.models.forEach((value, fallbackIndex) => add({
        id: `${rule?.id ?? "default"}:fallback:${fallbackIndex}`, ruleIndex, fallbackIndex, value,
        label: `${rule ? rule.name + " · " : ""}${t("Fallback")} ${fallbackIndex + 1}`,
        detail: rule && formatRouterRuleCondition(rule)
      }));
    }
    if (includeInactive || profile?.routing?.enabled !== false) {
      router?.rules.forEach((rule, ruleIndex) => {
        if (!rule.enabled && !includeInactive) return;
        const label = rule.name || t("Rule");
        const detail = formatRouterRuleCondition(rule);
        const before = routes.length;
        routerRuleRewritesFromRule(rule).forEach((rewrite, rewriteIndex) => {
          if (rewrite.key !== "request.body.model" || !rewrite.value || (rewrite.operation ?? "set") !== "set") return;
          add({ label, detail, id: `rule:${rule.id}:${rewriteIndex}`, value: rewrite.value, ruleIndex, rewriteIndex });
        });
        if (before === routes.length) add({ id: `rule:${rule.id}`, value: "", ruleIndex, label, detail });
        fallbackRows(rule.fallback, rule, ruleIndex);
      });
    }
    if (!profile) fallbackRows(config.Router.fallback);
    return {
      id, profileIndex, routes,
      name: profile ? profile.name || t(profileAgentLabel(profile.agent)) : t("Global rules"),
      color: profileIndex === undefined ? "#788197" : colors[profileIndex % colors.length]
    };
  }
  const sources = config.profile.profiles.map(buildSource);
  const gateway = buildSource(undefined);
  if (gateway.routes.length) sources.push(gateway);
  return sources;
}

export function roleModelPatch(profile: ProfileConfig, role: Role, value: string): Partial<ProfileConfig> {
  if (role === "haikuModel" && (!profile.smallFastModel || profile.smallFastModel === profile.haikuModel)) {
    return { haikuModel: value, smallFastModel: value };
  }
  return { [role]: value };
}

export function replaceFallbackModel(fallback: RouterFallbackConfig, index: number, value: string): RouterFallbackConfig {
  const models = value ? fallback.models.map((model, i) => i === index ? value : model)
    : fallback.models.filter((_, i) => i !== index);
  return { ...fallback, models, mode: models.length ? fallback.mode : "off" };
}

export function replaceRuleModel(rule: RouterRule, route: RouteBinding, value: string): RouterRule {
  if (route.fallbackIndex !== undefined && rule.fallback) {
    return { ...rule, fallback: replaceFallbackModel(rule.fallback, route.fallbackIndex, value) };
  }
  if (route.rewriteIndex === undefined) return rule;
  const changes = routerRuleRewritesFromRule(rule);
  if (!value) {
    // Keep a single-action rule valid and reversible. With multiple actions
    // remove only the specified model assignment.
    if (changes.length <= 1) return { ...rule, enabled: false };
    const remaining = changes.filter((_, i) => i !== route.rewriteIndex);
    return {
      ...rule, rewrites: remaining, rewrite: rule.rewrite ? remaining[0] : undefined,
      target: rule.target ? remaining.find(row => row.key === "request.body.model")?.value : undefined
    };
  }
  const rewrites = changes.map((rewrite, i) =>
    i === route.rewriteIndex ? { ...rewrite, value } : rewrite);
  // Older configurations can contain both representations of the same rewrite.
  return {
    ...rule, rewrites,
    ...(rule.rewrite ? { rewrite: rewrites[0] } : {}),
    ...(rule.target && route.rewriteIndex === 0 ? { target: value } : {})
  };
}

export function canBindRoute(route: RouteBinding) {
  return !!route.role || route.rewriteIndex !== undefined || route.fallbackIndex !== undefined;
}

// Update a draft atomically with the tool profile. A user may opt in just one
// role even when several roles originally pointed at the same base model.
export function toolRouteBindings(config: AppConfig, model: string, editIndex?: number) {
  return buildRouteSources(config, key => key, editIndex !== undefined).flatMap(source => source.routes
    .filter(row => canBindRoute(row) && row.role !== "codexNativeImageModel" && row.target &&
      (editIndex === undefined ? row.target.key === model : row.target.virtualModelIndex === editIndex))
    .map(route => ({ source, route })));
}

export function setToolRouteModel(config: AppConfig, model: string, next: string, ids: string[], editIndex?: number) {
  for (const { source, route } of toolRouteBindings(config, model, editIndex)) {
    if (!ids.includes(route.id)) continue;
    const agent = source.profileIndex === undefined ? undefined : config.profile.profiles[source.profileIndex];
    if (agent && route.role) {
      Object.assign(agent, roleModelPatch(agent, route.role, next));
    } else if (route.ruleIndex !== undefined) {
      const rules = (agent ? agent.routing : config.Router)?.rules;
      if (rules) rules[route.ruleIndex] = replaceRuleModel(rules[route.ruleIndex], route, next);
    } else if (route.fallbackIndex !== undefined) {
      config.Router.fallback = replaceFallbackModel(config.Router.fallback, route.fallbackIndex, next);
    }
  }
}

export function detachModelTools(config: AppConfig, index: number, routeIds?: string[]) {
  const profile = config.virtualModelProfiles?.[index];
  if (!profile) return;
  const base = profile.baseModel?.fixedModel;
  if (base) {
    if (routeIds && toolRouteBindings(config, base, index).some(({ route }) => !routeIds.includes(route.id))) {
      setToolRouteModel(config, base, base, routeIds, index);
      return;
    }
    rewriteModelTargets(config, value => resolveDestination(config, value)?.virtualModelIndex === index ? base : value);
    for (const agent of config.profile.profiles) {
      if (agent.availableModels?.includes(base)) agent.availableModels = [...new Set(agent.availableModels)];
    }
  }
  config.virtualModelProfiles?.splice(index, 1);
}

export function canUseRouteProvider(route: RouteBinding, provider: AppConfig["Providers"][number]) {
  return isGatewayProviderEnabled(provider) && provider.models.some(Boolean) &&
    (route.role !== "codexNativeImageModel" || !!provider.capabilities?.some(c => c.type === "openai_image_generations"));
}

type Link = { source: RouteSource; route: RouteBinding; y: number; sourceY: number; targetY?: number };
type ModelNode = { target: RouteDestination; links: Link[]; y: number; providerY: number };
type ProviderNode = { name: string; providerIndex?: number; models: ModelNode[]; y: number };
type RouteRow = { source: RouteSource; bindings: RouteBinding[]; y: number };

// Summaries are view-only. Editing one always opens its owning agent first.
function overviewRows(rows: RouteBinding[], dense: boolean): RouteBinding[][] {
  if (!dense || rows.length < 3) return rows.map(row => [row]);
  const buckets = new Map<string, RouteBinding[]>();
  for (const row of rows) {
    const key = row.role === "model" ? row.id : row.target?.providerName ?? row.id;
    const group = buckets.get(key) ?? [];
    group.push(row);
    buckets.set(key, group);
  }
  const groups = [...buckets.values()];
  return groups.length <= 4 ? groups : [...groups.slice(0, 3), groups.slice(3).flat()];
}

export type ProviderCatalog = { provider: string; query: string; page: number };

// Coordinates are in CSS pixels vertically. All columns share one
// percentage-based horizontal scale with the SVG, even during sidebar resize.
export function computePipelineSankeyLayout(sources: RouteSource[], focusedId?: string, showUnused = false, selectedId?: string,
  providers: AppConfig["Providers"] = [], query = "", catalog?: ProviderCatalog, toolProfiles: VirtualModelProfileConfig[] = [],
  showOtherProviders = false, showSavedModels = false) {
  const focused = sources.find(source => source.id === focusedId);
  const focusedRoutes = focused?.routes.filter(row =>
    row.value || !row.role || showUnused || row.role === "model" || row.role === "codexNativeImageModel") ?? [];
  const pages: { label: string; rows: RouteBinding[] }[] = [];
  const pageSize = 6;
  if (focusedRoutes.length > pageSize) {
    const categories = [
      { label: "Role mappings", rows: focusedRoutes.filter(row => row.role) },
      { label: "Conditional routing rules", rows: focusedRoutes.filter(row => row.ruleIndex !== undefined && row.fallbackIndex === undefined) },
      { label: "Fallback", rows: focusedRoutes.filter(row => row.fallbackIndex !== undefined) }
    ];
    for (const { label, rows } of categories) {
      for (let i = 0; i < rows.length; i += pageSize) {
        pages.push({ label, rows: rows.slice(i, i + pageSize) });
      }
    }
  }
  const page = pages.find(group => group.rows.some(row => row.id === selectedId)) ?? pages[0];
  const links: Link[] = [];
  const routeRows: RouteRow[] = [];
  const dense = sources.reduce((sum, source) => sum + source.routes.filter(row => row.value || !row.role || row.role === "model").length, 0) > 10;
  const sourceNodes: Array<{ source: RouteSource; y: number }> = [];
  const providerNodes = new Map<string, ProviderNode>();
  const modelNodes = new Map<string, ModelNode>();
  function addModel(target: RouteDestination) {
    let group = providerNodes.get(target.providerName);
    if (!group) {
      group = { name: target.providerName, providerIndex: target.providerIndex, y: 0, models: [] };
      providerNodes.set(group.name, group);
    }
    const node: ModelNode = { target, y: 0, providerY: 0, links: [] };
    modelNodes.set(target.key, node);
    group.models.push(node);
    return node;
  }
  let sourceHeight = 0;
  const pitch = 74;
  const visibleSources = focused ? sources.filter(source => source.profileIndex !== undefined) : sources;
  if (focused && visibleSources.indexOf(focused) > 3) {
    visibleSources.splice(visibleSources.indexOf(focused), 1);
    visibleSources.unshift(focused);
  }
  for (const source of visibleSources) {
    const rows = !focused ? source.routes.filter(row => row.value || !row.role || row.role === "model")
      : focused === source ? page?.rows ?? focusedRoutes : [];
    const groups = overviewRows(rows, !focused && source.profileIndex !== undefined && (dense || rows.length > 6));
    const lane = focused ? 88 : Math.max(88, groups.length * pitch + 14);
    const sourceY = sourceHeight + lane / 2;
    sourceNodes.push({ source, y: sourceY });
    sourceHeight += lane;
    groups.forEach((bindings, i) => {
      const y = focused ? (i + 0.5) * pitch : sourceY + (i + 0.5 - groups.length / 2) * pitch;
      routeRows.push({ source, bindings, y });
      bindings.forEach(route => {
        const link: Link = { source, route, sourceY, y };
        links.push(link);
        const target = route.target;
        if (target) (modelNodes.get(target.key) ?? addModel(target)).links.push(link);
      });
    });
  }

  // A saved model with no route is available on demand, never an active binding.
  let savedModelCount = 0;
  const mounted = new Set([...modelNodes.values()].map(node => node.target.virtualModelIndex));
  toolProfiles.forEach((vm, index) => {
    if (mounted.has(index)) return;
    const target = toolDestination(vm, index, providers, virtualModelCatalogNames(vm)[0] || vm.key);
    if (!focused) savedModelCount++;
    if (catalog?.provider !== target.providerName && (focused || !showSavedModels)) return;
    if (!modelNodes.has(target.key)) addModel(target);
  });
  // Keep bound providers first. Unused providers are drop targets, not model bindings.
  providers.forEach(({ name }, providerIndex) => {
    if (!providerNodes.has(name)) providerNodes.set(name, { name, providerIndex, y: 0, models: [] });
  });
  const filter = query.trim().toLowerCase();
  const matching = [...providerNodes.values()].filter(group => group.name.toLowerCase().includes(filter));
  const wired = matching.filter(group => group.models.length > 0);
  // Keep a few starting points when the user hasn't connected a model yet.
  // Searching always includes the whole provider directory.
  const previewCount = wired.length || 3;
  const otherCount = !filter && matching.length > previewCount && (!focused || matching.length - wired.length > 3)
    ? matching.length - previewCount : 0;
  const groups = otherCount && !showOtherProviders ? matching.slice(0, previewCount) : matching;
  let otherProviders: { top: number; count: number } | undefined;
  // Reserve a lane per distinct provider/model pair, not per incoming route.
  // Catalog entries never become bindings and never move the incoming ports.
  const modelPitch = pitch;
  const slotHeight = (group: ProviderNode) => Math.max(1, group.models.length) * modelPitch;
  const stackHeight = (list: ProviderNode[]) => list.reduce((sum, group) => sum + slotHeight(group), 0);
  const boundHeight = stackHeight(wired);
  const routeHeight = focused ? links.length * pitch : sourceHeight;
  const contentHeight = Math.max(296, sourceHeight, routeHeight, boundHeight);
  const sourceOffset = (contentHeight - sourceHeight) / 2;
  for (const node of sourceNodes) node.y += sourceOffset;
  const focusY = sourceNodes.find(node => node.source === focused)?.y ?? contentHeight / 2;
  const routeOffset = focused ? Math.max(0, Math.min(contentHeight - routeHeight, focusY - routeHeight / 2)) : sourceOffset;
  for (const row of routeRows) row.y += routeOffset;
  for (const link of links) {
    link.y += routeOffset;
    link.sourceY += sourceOffset;
  }
  let top = wired.length ? 0 : Math.max(0, contentHeight - stackHeight(groups)) / 2;
  let remainingHeight = boundHeight;
  let catalogPage: { top: number; page: number; pages: number; total: number } | undefined;
  for (const [index, group] of groups.entries()) {
    if (otherCount && index === previewCount) {
      otherProviders = { top, count: otherCount };
      top += 44;
    }
    const bound = group.models.length;
    const slot = slotHeight(group);
    if (bound) {
      // Aim for the center of the incoming routes, reserving space for later groups.
      const incoming = group.models.flatMap(node => node.links);
      const center = incoming.length ? incoming.reduce((sum, link) => sum + link.y, 0) / incoming.length : top;
      top = Math.max(top, Math.min(center - slot / 2, contentHeight - remainingHeight));
      remainingHeight -= slot;
    }
    group.y = top + slot / 2;
    // All routes and models share the midpoint of their provider's edge.
    group.models.forEach((model, i) => {
      model.y = group.y + (i - (bound - 1) / 2) * modelPitch;
      for (const link of model.links) link.targetY = group.y;
      model.providerY = group.y;
    });
    const providerIndex = group.providerIndex;
    const provider = providerIndex === undefined ? undefined : providers[providerIndex];
    if (catalog?.provider !== group.name || !provider) {
      top += slot;
      continue;
    }
    const matches = [...new Set(provider.models)].filter(model => model && !modelNodes.has(`${group.name}/${model}`)
      && profileModelMatchesQuery(group.name, model, catalog.query, providerModelDisplayName(provider, model)));
    const pages = Math.max(1, Math.ceil(matches.length / pageSize));
    const current = Math.min(catalog.page, pages - 1);
    if (bound) top += slot;
    catalogPage = { top, page: current, pages, total: matches.length };
    top += 38;
    for (const model of matches.slice(current * pageSize, (current + 1) * pageSize)) {
      group.models.push({
        target: { key: `${group.name}/${model}`, providerName: group.name, providerIndex, model, available: isGatewayProviderEnabled(provider) },
        y: top + modelPitch / 2, providerY: group.y, links: []
      });
      top += modelPitch;
    }
    if (!bound && !matches.length) top += modelPitch - 38;
  }
  if (otherCount && !otherProviders) {
    otherProviders = { top, count: otherCount };
    top += 44;
  }
  return { sourceNodes, links, routeRows, otherProviders, savedModelCount, modelNodes: groups.flatMap(group => group.models), providerNodes: groups, height: Math.max(contentHeight, top), catalogPage,
    pages, page, routeCount: focusedRoutes.length };
}
