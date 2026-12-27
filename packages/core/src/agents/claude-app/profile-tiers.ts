import type { ProfileConfig } from "@ccr/core/contracts/app";

export const claudeProfileTiers = ["sonnet", "opus", "fable", "haiku"] as const;
export type ClaudeProfileTier = typeof claudeProfileTiers[number];

export function claudeProfileTierSelector(profile: ProfileConfig | undefined, tier: string | undefined): string | undefined {
  if (profile?.agent !== "claude-code") return undefined;
  switch (tier?.trim().toLowerCase().replace(/\[1m\]$/, "")) {
    case "sonnet": return profile.sonnetModel?.trim() || undefined;
    case "opus": return profile.opusModel?.trim() || undefined;
    case "fable": return profile.fableModel?.trim() || undefined;
    case "haiku": return (profile.haikuModel || profile.smallFastModel)?.trim() || undefined;
    default: return undefined;
  }
}
