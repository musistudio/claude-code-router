import type { ProfileConfig } from "./app";

type ProfileApiKeySource = Pick<ProfileConfig, "agent" | "id" | "name">;

export function profileApiKeyId(profile: ProfileApiKeySource | string): string {
  const value = typeof profile === "string" ? profile : profile.id || profile.name || profile.agent;
  return `profile:${sanitizeProfileKeySegment(value) || "profile"}`;
}

export function profileIdFromApiKeyId(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed?.startsWith("profile:")) {
    return undefined;
  }
  return trimmed.slice("profile:".length) || undefined;
}

export function sanitizeProfileKeySegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
}
