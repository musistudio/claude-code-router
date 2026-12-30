import compare from "semver/functions/compare";
import prerelease from "semver/functions/prerelease";
import valid from "semver/functions/valid";
import satisfies from "semver/functions/satisfies";
import validRange from "semver/ranges/valid";
import type { GatewayPluginConfig, PluginEngines, PluginMarketplaceEntry } from "../contracts/app";
import packageJson from "../../package.json";

export const pluginHostVersion = packageJson.version;

export function pluginEngines(value: unknown): PluginEngines | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected a plugin engines object.");
  if (!("miwu" in value)) return;
  const range = value.miwu;
  if (typeof range !== "string" || !range.trim() || range.length > 256 || !validRange(range)) {
    throw Error("Invalid engines.miwu version range.");
  }
  return { miwu: range.trim() };
}

export function supportsHost(engines?: PluginEngines, host = pluginHostVersion) {
  return !engines || satisfies(host, engines.miwu);
}

export function assertPluginEngine(engines?: PluginEngines) {
  if (engines && !supportsHost(engines)) throw Error(`Plugin requires miwu ${engines.miwu}. Current version is ${pluginHostVersion}.`);
}

export function localRelease(manifest?: Record<string, unknown>, pkg?: Record<string, unknown>) {
  const version = manifest?.version ?? pkg?.version;
  const engines = pluginEngines(manifest?.engines) ?? pluginEngines(pkg?.engines);
  assertPluginEngine(engines);
  return { ...(typeof version === "string" ? { version: version.trim() } : {}), ...(engines ? { engines } : {}) };
}

export function isPreview(version?: string) {
  return !!version && !!prerelease(version);
}

// Legacy labels remain installable, but are never ordered as SemVer releases.
export function newestFirst(a: PluginMarketplaceEntry, b: PluginMarketplaceEntry) {
  const left = valid(a.version);
  const right = valid(b.version);
  return left && right ? compare(right, left) : Number(!!right) - Number(!!left);
}

export function releasesFor(entries: PluginMarketplaceEntry[], id: string) {
  return entries.filter(entry => entry.id === id).sort(newestFirst);
}

export function marketManaged(plugin: GatewayPluginConfig) {
  return !!(plugin.module && plugin.integrity) || !!(plugin.marketplaceApp && !plugin.module && (plugin.apps?.length || plugin.pages?.length));
}

export function sameReleaseKind(current: GatewayPluginConfig, candidate: {
  id: string; runtime?: string; marketplaceApp?: true; modulePath: string; integrity?: string;
}) {
  if (current.id !== candidate.id || current.runtime !== candidate.runtime || !marketManaged(current)) return false;
  return current.marketplaceApp ? !!candidate.marketplaceApp && !candidate.modulePath :
    !!candidate.integrity && !!candidate.modulePath;
}

export function recommendedRelease(entries: PluginMarketplaceEntry[], current?: GatewayPluginConfig) {
  const preview = isPreview(current?.version);
  return entries.filter(entry => entry.compatible !== false && (preview || !isPreview(entry.version)) &&
    (!current || sameReleaseKind(current, entry)))
    .sort(newestFirst)[0];
}

export function compareVersions(target?: string, current?: string) {
  const next = valid(target);
  const prior = valid(current);
  return next && prior ? compare(next, prior) : undefined;
}

export function pluginUpdate(current: GatewayPluginConfig, entries: PluginMarketplaceEntry[]) {
  if (!marketManaged(current)) return;
  const latest = recommendedRelease(entries, current);
  if (!latest || (current.integrity && current.integrity === latest.integrity) || compareVersions(latest.version, current.version) !== 1) return;
  return latest;
}

export function availableUpdates(plugins: GatewayPluginConfig[], entries: PluginMarketplaceEntry[]) {
  return plugins.flatMap(plugin => {
    const update = !plugin.versionPinned && pluginUpdate(plugin, entries);
    return update ? [update] : [];
  });
}
