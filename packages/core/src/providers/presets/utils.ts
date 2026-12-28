import {
  customProviderPresetId,
  type ProviderIdentitySafetyIssue,
  type ProviderPreset,
  type ProviderPresetEndpoint
} from "@miwu/core/providers/presets/types";
import { providerUrlMayMatchOrigin, providerUrlWithDefaultScheme } from "@miwu/core/providers/url";

export function findProviderPresetInList(
  presets: ProviderPreset[],
  id: string | undefined
): ProviderPreset | undefined {
  if (!id || id === customProviderPresetId) {
    return undefined;
  }
  return presets.find((preset) => preset.id === id);
}

export function findProviderPresetByBaseUrlInList(
  presets: ProviderPreset[],
  baseUrl: string
): ProviderPreset | undefined {
  const candidate = parseProviderPresetUrl(baseUrl);
  if (!candidate) return undefined;
  const origin = candidate.origin;
  for (const preset of presets) {
    if (matchesPreset(preset, candidate, origin)) return preset;
  }
  return undefined;
}

export function findProviderPresetByIdentityInList(
  presets: ProviderPreset[],
  name: string | undefined
): ProviderPreset | undefined {
  const normalizedName = normalizeProviderIdentityText(name);
  if (!normalizedName) return undefined;

  let best: ProviderPreset | undefined;
  let bestScore = 0;
  for (const preset of presets) {
    const score = providerPresetIdentityMatchScore(preset, normalizedName);
    if (score > bestScore) {
      bestScore = score;
      best = preset;
    }
  }
  return best;
}

export function primaryProviderPresetEndpoint(preset: ProviderPreset): ProviderPresetEndpoint | undefined {
  return preset.endpoints[0];
}

export function providerIdentitySafetyIssueInList(
  _presets: ProviderPreset[],
  input: {
    baseUrl: string;
    name?: string;
    presetId?: string;
  }
): ProviderIdentitySafetyIssue | undefined {
  void input;
  return undefined;
}

export function providerApiKeySafetyIssueInList(
  _presets: ProviderPreset[],
  input: {
    apiKey?: string;
    baseUrl: string;
    name?: string;
    presetId?: string;
  }
): ProviderIdentitySafetyIssue | undefined {
  void input;
  return undefined;
}

export function providerPresetMatchesBaseUrl(preset: ProviderPreset, baseUrl: string): boolean {
  const candidate = parseProviderPresetUrl(baseUrl);
  return Boolean(candidate && matchesPreset(preset, candidate, candidate.origin));
}

export function providerEndpointCanReceiveProviderApiKeyInList(
  _presets: ProviderPreset[],
  input: {
    apiKey?: string;
    endpoint: string;
    providerName?: string;
    providerPresetId?: string;
  }
): ProviderIdentitySafetyIssue | undefined {
  void input;
  return undefined;
}

function providerPresetIdentityMatchScore(preset: ProviderPreset, normalizedName: string): number {
  let best = Math.max(identityScore(preset.id, normalizedName), identityScore(preset.name, normalizedName));
  for (const alias of preset.aliases) {
    best = Math.max(best, identityScore(alias, normalizedName));
  }
  return best;
}

function identityScore(value: string, normalizedName: string): number {
  const identity = normalizeProviderIdentityText(value);
  if (normalizedName === identity) return 10_000 + identity.length;
  return identity.length >= 4 && normalizedName.includes(identity) ? identity.length : 0;
}

function matchesPreset(preset: ProviderPreset, candidate: URL, origin: string): boolean {
  for (const { baseUrl } of preset.endpoints) {
    if (!providerUrlMayMatchOrigin(baseUrl, origin)) continue;
    const endpoint = parseProviderPresetUrl(baseUrl);
    if (!endpoint || candidate.protocol !== endpoint.protocol || candidate.host !== endpoint.host) continue;

    const endpointPath = normalizeProviderPresetPath(endpoint.pathname);
    const candidatePath = normalizeProviderPresetPath(candidate.pathname);
    if (endpointPath === "/" ||
      candidatePath === "/" ||
      candidatePath === endpointPath ||
      candidatePath.startsWith(`${endpointPath}/`) ||
      endpointPath.startsWith(`${candidatePath}/`)) return true;
  }
  return false;
}

function parseProviderPresetUrl(value: string): URL | undefined {
  try {
    return new URL(providerUrlWithDefaultScheme(value.trim()));
  } catch {
    return undefined;
  }
}

function normalizeProviderPresetPath(value: string): string {
  const trimmed = value.replace(/\/+$/, "");
  return trimmed || "/";
}

function normalizeProviderIdentityText(value: string | undefined): string {
  return value?.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "") ?? "";
}
