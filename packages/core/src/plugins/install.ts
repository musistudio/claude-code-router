import { GATEWAY_PLUGIN_SURFACE_IDS, type AppConfig, type GatewayPluginConfig, type GatewayPluginPermission, type GatewayPluginSurfacesConfig, type PluginDependency, type PluginMarketplaceEntry } from "@miwu/core/contracts/app";

export type PluginInstallCandidate = {
  version?: string;
  runtime?: "application-v1";
  integrity?: string;
  apps?: PluginMarketplaceEntry["apps"];
  dependencies: PluginDependency[];
  id: string;
  modulePath: string;
  name?: string;
  permissions?: GatewayPluginPermission[];
  surfaces?: GatewayPluginSurfacesConfig;
};

export function resolvePluginInstallPlan(
  root: PluginInstallCandidate,
  marketplace: PluginMarketplaceEntry[],
  installedPlugins: AppConfig["plugins"]
): { items: PluginInstallCandidate[]; missing: string[] } {
  const installedById = new Map(installedPlugins.map((plugin) => [plugin.id, plugin]));
  const marketplaceById = new Map(marketplace.map((entry) => [entry.id, entry]));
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
    for (const dependency of candidate.dependencies) {
      const dependencyCandidate = pluginDependencyCandidate(dependency, marketplaceById);
      if (dependency.integrity && dependencyCandidate && dependencyCandidate.integrity !== dependency.integrity) {
        missing.add(dependency.id);
        continue;
      }
      if (!dependencyCandidate) {
        const installedDependency = installedById.get(dependency.id);
        if (!installedDependency || (dependency.integrity && installedDependency.integrity !== dependency.integrity) ||
            !installedPluginSatisfiesDependency(installedDependency, dependency)) {
          missing.add(dependency.id);
        }
        continue;
      }
      visit(dependencyCandidate);
    }
    visiting.delete(candidate.id);
    planned.set(candidate.id, candidate);
  }

  visit(root);
  return {
    items: [...planned.values()],
    missing: [...missing]
  };
}

export function pluginDependencyCandidate(
  dependency: PluginDependency,
  marketplaceById: Map<string, PluginMarketplaceEntry>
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

  const entry = marketplaceById.get(dependency.id);
  if (!entry) {
    return undefined;
  }
  return {
    apps: entry.apps,
    dependencies: entry.dependencies,
    id: entry.id,
    ...(entry.version ? { version: entry.version } : {}),
    ...(entry.runtime ? { runtime: entry.runtime } : {}),
    ...(entry.integrity ? { integrity: entry.integrity } : {}),
    modulePath: entry.modulePath,
    name: entry.name,
    permissions: entry.permissions,
    surfaces: dependency.surfaces ?? entry.surfaces
  };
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

export function replacePinnedExtension(item: GatewayPluginConfig, candidate: PluginInstallCandidate): GatewayPluginConfig {
  const { module, integrity, apps, version, runtime, permissions, surfaces } = item;
  if (!module || !integrity || !candidate.modulePath || !candidate.integrity || candidate.id !== item.id ||
      candidate.integrity === integrity || candidate.runtime !== runtime) {
    throw new Error("Cannot replace this pinned release.");
  }
  return {
    ...item,
    module: candidate.modulePath,
    integrity: candidate.integrity,
    permissions: candidate.permissions,
    apps: candidate.apps,
    surfaces: candidate.surfaces,
    version: candidate.version,
    browserGrant: undefined,
    applicationGrant: undefined,
    previousRelease: { module, integrity, apps, version, runtime, permissions, surfaces }
  };
}

export function restorePinnedExtension(item: GatewayPluginConfig): GatewayPluginConfig {
  const previous = item.previousRelease;
  if (!previous || !previous.integrity || !previous.module || previous.runtime !== item.runtime) {
    throw new Error("No compatible previous release.");
  }
  return {
    ...item,
    module: previous.module,
    integrity: previous.integrity,
    permissions: previous.permissions,
    apps: previous.apps,
    surfaces: previous.surfaces,
    version: previous.version,
    previousRelease: undefined,
    browserGrant: undefined,
    applicationGrant: undefined
  };
}
