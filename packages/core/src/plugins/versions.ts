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

export type PluginMetadata = {
  author?: string;
  homepage?: string;
  repository?: string;
};

function readAuthor(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const name = trimmed.replace(/\s*<[^>]*>/g, "").replace(/\s*\([^)]*\)/g, "").trim();
    return (name || trimmed).slice(0, 80);
  }
  if (value && typeof value === "object" && !Array.isArray(value) && "name" in value && typeof value.name === "string") {
    const trimmed = value.name.trim();
    return trimmed ? trimmed.slice(0, 80) : undefined;
  }
  return undefined;
}

function readHttpUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function readRepositoryUrl(value: unknown, allowGithubShorthand = false): string | undefined {
  const raw = typeof value === "string"
    ? value
    : value && typeof value === "object" && !Array.isArray(value) && "url" in value && typeof value.url === "string"
      ? value.url
      : undefined;
  if (!raw) return undefined;
  let normalized = raw.trim();
  if (!normalized || normalized.length > 500) return undefined;
  normalized = normalized.replace(/^git\+/, "");
  const sshMatch = normalized.match(/^ssh:\/\/git@github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i)
    ?? normalized.match(/^git@github\.com:([^/]+\/[^/]+?)(?:\.git)?\/?$/i)
    ?? normalized.match(/^github:([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
  if (sshMatch) {
    return `https://github.com/${sshMatch[1]}`;
  }
  if (allowGithubShorthand && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(normalized)) {
    return `https://github.com/${normalized.replace(/\.git$/i, "")}`;
  }
  if (/^https?:\/\//i.test(normalized)) {
    normalized = normalized.replace(/\.git$/i, "");
    return readHttpUrl(normalized);
  }
  return undefined;
}

export function pluginMetadata(manifest?: Record<string, unknown>, pkg?: Record<string, unknown>): PluginMetadata {
  const author = readAuthor(manifest?.author) ?? readAuthor(pkg?.author);
  const repository =
    readRepositoryUrl(manifest?.github, true) ??
    readRepositoryUrl(manifest?.repository) ??
    readRepositoryUrl(pkg?.github, true) ??
    readRepositoryUrl(pkg?.repository);
  const homepage =
    readHttpUrl(manifest?.homepage) ??
    readHttpUrl(manifest?.website) ??
    readHttpUrl(manifest?.url) ??
    readHttpUrl(pkg?.homepage) ??
    readHttpUrl(pkg?.website);
  return {
    ...(author ? { author } : {}),
    ...(homepage ? { homepage } : {}),
    ...(repository ? { repository } : {})
  };
}

export function localRelease(manifest?: Record<string, unknown>, pkg?: Record<string, unknown>) {
  const version = manifest?.version ?? pkg?.version;
  const engines = pluginEngines(manifest?.engines) ?? pluginEngines(pkg?.engines);
  assertPluginEngine(engines);
  return {
    ...pluginMetadata(manifest, pkg),
    ...(typeof version === "string" && version.trim() ? { version: version.trim() } : {}),
    ...(engines ? { engines } : {})
  };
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
