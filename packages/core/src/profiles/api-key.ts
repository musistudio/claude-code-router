import { profileApiKeyId } from "../contracts/profile-key";
export { profileApiKeyId, profileIdFromApiKeyId, sanitizeProfileKeySegment } from "../contracts/profile-key";
import { randomBytes } from "node:crypto";
import type { ApiKeyConfig, ProfileConfig } from "@miwu/core/contracts/app";

type ProfileApiKeySource = Pick<ProfileConfig, "agent" | "id" | "name">;

type ProfileApiKeySyncOptions = {
  generateKey?: () => string;
  now?: () => string;
};

export type ProfileApiKeySyncResult = {
  apiKeys: ApiKeyConfig[];
  changed: boolean;
  tokens: Map<string, string>;
};

export function syncProfileApiKeys(
  apiKeys: ApiKeyConfig[],
  profiles: ProfileConfig[],
  options: ProfileApiKeySyncOptions = {}
): ProfileApiKeySyncResult {
  const nextApiKeys = [...apiKeys];
  const byId = new Map(nextApiKeys.map((apiKey, index) => [apiKey.id || `key-${index + 1}`, { apiKey, index }]));
  const tokens = new Map<string, string>();
  const generateKey = options.generateKey ?? generateProfileApiKey;
  const now = options.now ?? (() => new Date().toISOString());
  let changed = false;

  for (const profile of profiles.filter((candidate) => candidate.enabled)) {
    const id = profileApiKeyId(profile);
    const name = profileApiKeyName(profile);
    const existing = byId.get(id);
    if (existing?.apiKey.key.trim()) {
      tokens.set(profile.id, existing.apiKey.key.trim());
      if (existing.apiKey.name !== name) {
        nextApiKeys[existing.index] = {
          ...existing.apiKey,
          name
        };
        changed = true;
      }
      continue;
    }

    const apiKey: ApiKeyConfig = {
      createdAt: now(),
      id,
      key: generateKey(),
      name
    };
    nextApiKeys.push(apiKey);
    byId.set(id, { apiKey, index: nextApiKeys.length - 1 });
    tokens.set(profile.id, apiKey.key);
    changed = true;
  }

  return {
    apiKeys: nextApiKeys,
    changed,
    tokens
  };
}

export function pruneInactiveProfileApiKeysFromList(
  apiKeys: ApiKeyConfig[],
  profiles: ProfileConfig[]
): { apiKeys: ApiKeyConfig[]; changed: boolean } {
  const activeIds = new Set(profiles
    .filter((profile) => profile.enabled)
    .map(profileApiKeyId));
  const retained = apiKeys.filter((apiKey) =>
    !apiKey.id.startsWith("profile:") || activeIds.has(apiKey.id)
  );
  return {
    apiKeys: retained,
    changed: retained.length !== apiKeys.length
  };
}

export function profileApiKeyName(profile: ProfileApiKeySource): string {
  return `Profile: ${profile.name?.trim() || profile.id || profile.agent}`;
}

export function generateProfileApiKey(): string {
  return `miwu-profile-${randomBase64Url(24)}`;
}

function randomBase64Url(byteLength: number): string {
  return randomBytes(byteLength).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
