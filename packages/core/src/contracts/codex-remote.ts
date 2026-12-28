// Credentials for the MIWU preview stay separate from native App forwarding.
export type CodexRemoteQuery = { url: string; token?: string };

export function codexRemoteProfileFields(profile: { codexRemoteCliUrl?: unknown; codexRemoteCliForward?: unknown; surface?: unknown }) {
  const url = codexRemoteCliUrl(profile.codexRemoteCliUrl);
  return {
    codexRemoteCliUrl: url,
    codexRemoteCliForward: url && profile.surface !== "cli" && profile.codexRemoteCliForward === true ? true : undefined
  };
}

export const privateCodexMarkets = ["created-by-me-remote", "shared-with-me", "workspace-directory"] as const;
export type CodexRemoteMarket = typeof privateCodexMarkets[number] | "shares";
export type CodexRemoteLimit = {
  id?: string;
  name: string;
  windows: { usedPercent: number; minutes?: number; resetsAt?: number }[];
  balance?: string;
  unlimited?: boolean;
};
export type CodexRemoteError = "invalid" | "unavailable" | "unauthorized" | "timeout" | "protocol" | "rejected" | "loginRequired" | "unsupported";
export type CodexRemoteResult<T> = { data: T } | { error: CodexRemoteError };
export type CodexRemotePlugin = {
  name: string;
  version?: string;
  summary?: string;
  developer?: string;
  category?: string;
  detailRef?: number;
  // Present only in managed App snapshots. The native detail router uses the
  // service ID, whereas the catalog title is a localized display name.
  native?: { pluginName: string; remotePluginId: string; marketplace: string; disabled: boolean };
};
export type CodexRemotePluginDetail = {
  description?: string;
  skills: string[];
  apps: string[];
  mcpServers: string[];
};
export type CodexRemoteSnapshot = {
  limits: CodexRemoteResult<CodexRemoteLimit[]>;
  catalogs: {
    market: CodexRemoteMarket;
    plugins: CodexRemoteResult<CodexRemotePlugin[]>;
  }[];
};

export function codexRemoteCliUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const input = value.trim();
  if (input.length > 2048 || !/^wss?:\/\/[^/]/i.test(input) || /[\s\\?#@\x00-\x1f\x7f]/.test(input)) return;
  try {
    const url = new URL(input);
    const local = url.hostname === "localhost" || url.hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
    if (url.protocol === "wss:" || (url.protocol === "ws:" && local)) return input;
  } catch {
    // An invalid optional endpoint must not prevent loading a local profile.
  }
}
