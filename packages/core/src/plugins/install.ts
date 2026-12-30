import { assertPluginEngine, compareVersions, recommendedRelease, sameReleaseKind } from "./versions";
import { GATEWAY_PLUGIN_SURFACE_IDS, type AppConfig, type GatewayPluginConfig, type GatewayPluginPermission, type GatewayPluginSurfacesConfig, type PluginDependency, type PluginEngines, type PluginModulesRequest, type PluginMarketplaceEntry } from "@miwu/core/contracts/app";

export type PluginInstallCandidate = {
  author?: string;
  homepage?: string;
  repository?: string;
  marketplaceApp?: true;
  version?: string;
  engines?: PluginEngines;
  compatible?: boolean;
  runtime?: "application-v1";
  integrity?: string;
  apps?: PluginMarketplaceEntry["apps"];
  pages?: PluginMarketplaceEntry["pages"];
  dependencies: PluginDependency[];
  id: string;
  modulePath: string;
  name?: string;
  permissions?: GatewayPluginPermission[];
  surfaces?: GatewayPluginSurfacesConfig;
};

export function resolvePluginInstallPlan(
  root: PluginInstallCandidate | PluginInstallCandidate[],
  marketplace: PluginMarketplaceEntry[],
  installedPlugins: AppConfig["plugins"]
): { items: PluginInstallCandidate[]; missing: string[] } {
  const installedById = new Map(installedPlugins.map((plugin) => [plugin.id, plugin]));
  const roots = Array.isArray(root) ? root : [root];
  const requested = new Map(roots.map(item => [item.id, item]));
  const byId = new Map<string, PluginMarketplaceEntry[]>();
  for (const entry of marketplace) {
    const releases = byId.get(entry.id) ?? [];
    releases.push(entry);
    byId.set(entry.id, releases);
  }
  const planned = new Map<string, PluginInstallCandidate>();
  const missing = new Set<string>();
  const visiting = new Set<string>();

  function visit(candidate: PluginInstallCandidate) {
    const installedPlugin = installedById.get(candidate.id);
    if (installedPlugin) {
      if ((candidate.integrity && installedPlugin.integrity !== candidate.integrity) || !installedPluginSatisfiesDependency(installedPlugin, candidate)) {
        missing.add(candidate.id);
      }
      return;
    }
    const previous = planned.get(candidate.id);
    if (previous) {
      if (previous.integrity !== candidate.integrity || previous.modulePath !== candidate.modulePath ||
          !pluginSurfacesSatisfy(previous.surfaces, candidate.surfaces)) missing.add(candidate.id);
      return;
    }
    if (visiting.has(candidate.id)) {
      missing.add(candidate.id);
      return;
    }

    visiting.add(candidate.id);
    if (candidate.compatible === false) missing.add(candidate.id);
    for (const dependency of candidate.dependencies) {
      const installed = installedById.get(dependency.id);
      if (installed) {
        if ((dependency.integrity && installed.integrity !== dependency.integrity) ||
            !installedPluginSatisfiesDependency(installed, dependency)) missing.add(dependency.id);
        continue;
      }
      const selected = requested.get(dependency.id) ?? planned.get(dependency.id);
      const next = selected ?? pluginDependencyCandidate(dependency, byId.get(dependency.id) ?? []);
      if (!next || (dependency.integrity && next.integrity !== dependency.integrity) ||
          (dependency.modulePath && dependency.modulePath !== next.modulePath) ||
          !pluginSurfacesSatisfy(next.surfaces, dependency.surfaces)) {
        missing.add(dependency.id);
        continue;
      }
      visit(next);
    }
    visiting.delete(candidate.id);
    planned.set(candidate.id, candidate);
  }

  roots.forEach(visit);
  return {
    items: [...planned.values()],
    missing: [...missing]
  };
}

export function pluginDependencyCandidate(
  dependency: PluginDependency,
  releases: PluginMarketplaceEntry[]
): PluginInstallCandidate | undefined {
  if (dependency.modulePath) {
    return {
      dependencies: [],
      id: dependency.id,
      ...(dependency.integrity ? { integrity: dependency.integrity } : {}),
      modulePath: dependency.modulePath,
      name: dependency.name,
      permissions: dependency.permissions,
      surfaces: dependency.surfaces
    };
  }

  const entry = recommendedRelease(releases.filter(item => !dependency.integrity || item.integrity === dependency.integrity));
  if (!entry || !dependency.surfaces || entry.surfaces) return entry;
  return { ...entry, surfaces: dependency.surfaces };
}

function installedPluginSatisfiesDependency(
  installedPlugin: AppConfig["plugins"][number],
  dependency: Pick<PluginInstallCandidate, "surfaces"> | Pick<PluginDependency, "surfaces">
): boolean {
  if (installedPlugin.enabled === false) {
    return false;
  }
  return pluginSurfacesSatisfy(installedPlugin.surfaces, dependency.surfaces);
}

function pluginSurfacesSatisfy(installedSurfaces: GatewayPluginSurfacesConfig | undefined, requiredSurfaces: GatewayPluginSurfacesConfig | undefined): boolean {
  if (!requiredSurfaces) {
    return true;
  }
  return GATEWAY_PLUGIN_SURFACE_IDS.every((surface) => requiredSurfaces[surface] !== true || installedSurfaces?.[surface] !== false);
}

function releaseRequirements(candidate: PluginInstallCandidate) {
  return candidate.dependencies.length ? candidate.dependencies.map(({ id, integrity, surfaces }) =>
    ({ id, integrity, surfaces })) : undefined;
}

export function pluginFromCandidate(candidate: PluginInstallCandidate): GatewayPluginConfig {
  const { id, author, homepage, repository, apps, pages, version, engines, runtime, integrity, modulePath, permissions, surfaces } = candidate;
  return {
    id, enabled: true,
    ...(author ? { author } : {}),
    ...(homepage ? { homepage } : {}),
    ...(repository ? { repository } : {}),
    apps, pages, version, engines, runtime, integrity, marketplaceApp: candidate.marketplaceApp, module: modulePath || undefined,
    permissions, surfaces, requirements: releaseRequirements(candidate)
  };
}

export function pluginModules(items: PluginInstallCandidate[]): PluginModulesRequest {
  return { modules: items.flatMap(({ id, integrity, modulePath }) =>
    integrity && modulePath ? [{ id, integrity, modulePath }] : []) };
}

// Verify both new dependencies and existing consumers of a replaced release.
// Unrelated broken plugins must not block a different plugin's update.
export function checkPluginRequirements(plugins: GatewayPluginConfig[], changed: Set<string>) {
  const byId = new Map(plugins.map(plugin => [plugin.id, plugin]));
  for (const plugin of plugins) {
    for (const dependency of plugin.requirements ?? []) {
      if (!changed.has(plugin.id) && !changed.has(dependency.id)) continue;
      const installed = byId.get(dependency.id);
      if (!installed || (dependency.integrity && installed.integrity !== dependency.integrity) ||
          !installedPluginSatisfiesDependency(installed, dependency)) {
        throw Error(`Incompatible dependency: ${plugin.id} requires ${dependency.id}.`);
      }
    }
  }
}

export function applyPluginPlan(plugins: GatewayPluginConfig[], items: PluginInstallCandidate[]) {
  const next = [...plugins];
  for (const candidate of items) {
    if (candidate.pages?.length && !candidate.permissions?.includes("pages")) throw Error("Missing pages permission: " + candidate.id);
    if (candidate.compatible === false) throw Error("Incompatible plugin: " + candidate.id);
    const index = next.findIndex(plugin => plugin.id === candidate.id);
    if (index < 0) next.push(pluginFromCandidate(candidate));
    else next[index] = replacePinnedExtension(next[index], candidate);
  }
  checkPluginRequirements(next, new Set(items.map(item => item.id)));
  return next;
}

export function replacePinnedExtension(item: GatewayPluginConfig, candidate: PluginInstallCandidate): GatewayPluginConfig {
  const { author, homepage, repository, module, integrity, apps, pages, version, engines, requirements, runtime, permissions, surfaces } = item;
  if (!sameReleaseKind(item, candidate) || candidate.compatible === false ||
      (integrity && candidate.integrity === integrity) || (item.marketplaceApp && ((!candidate.apps?.length && !candidate.pages?.length) || version === candidate.version)) ||
      compareVersions(candidate.version, version) === 0) {
    throw new Error("Cannot replace this pinned release.");
  }
  return {
    ...item,
    author: candidate.author,
    homepage: candidate.homepage,
    repository: candidate.repository,
    module: candidate.modulePath || undefined,
    integrity: candidate.integrity,
    permissions: candidate.permissions,
    apps: candidate.apps,
    pages: candidate.pages,
    surfaces: candidate.surfaces,
    version: candidate.version,
    engines: candidate.engines,
    requirements: releaseRequirements(candidate),
    browserGrant: undefined,
    applicationGrant: undefined,
    previousRelease: { author, homepage, repository, marketplaceApp: item.marketplaceApp, module, integrity, apps, pages, version, engines, requirements, runtime, permissions, surfaces }
  };
}

export function restorePinnedExtension(item: GatewayPluginConfig): GatewayPluginConfig {
  const previous = item.previousRelease;
  if (!previous || previous.runtime !== item.runtime || (item.marketplaceApp
    ? !previous.marketplaceApp || previous.module || (!previous.apps?.length && !previous.pages?.length)
    : !previous.integrity || !previous.module)) {
    throw new Error("No compatible previous release.");
  }
  assertPluginEngine(previous.engines);
  return {
    ...item,
    author: previous.author,
    homepage: previous.homepage,
    repository: previous.repository,
    module: previous.module,
    integrity: previous.integrity,
    permissions: previous.permissions,
    apps: previous.apps,
    pages: previous.pages,
    surfaces: previous.surfaces,
    version: previous.version,
    engines: previous.engines,
    requirements: previous.requirements,
    previousRelease: undefined,
    browserGrant: undefined,
    applicationGrant: undefined
  };
}
