import type { GatewayProviderConfig } from "@miwu/core/contracts/app";

// Both prefixes identify middleware owned by an imported local account.
// Preserve stored keys because the gateway uses them as hook identifiers.
export function isLocalAgentProviderPluginKey(key: unknown): key is string {
  return typeof key === "string" && /^(?:miwu|ccr)-local-agent-/i.test(key.trim());
}

export const localAgentProviderApiKey = "miwu-local-agent-login";

export function isLocalAgentLogin(value: unknown): boolean {
  return value === localAgentProviderApiKey || value === "ccr-local-agent-login";
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const providerNamePlaceholder = "__MIWU_PROVIDER_NAME__";
const providerNameSlugPlaceholder = "__MIWU_PROVIDER_NAME_SLUG__";
const providerInternalNamePlaceholder = "__MIWU_PROVIDER_INTERNAL_NAME__";

export function materializeProviderPluginTemplates(
  templates: unknown[],
  providerName: string,
  protocol: GatewayProviderConfig["type"],
  providerId: string
): unknown[] {
  if (templates.length === 0) {
    return [];
  }
  // The core gateway matches provider plugins against the provider's runtime
  // identifier (provider.id, or its slug), not the human-readable display name
  // — the internal name here must mirror providerCapabilityInternalName() in
  // gateway/service.ts or the plugin's auth-header override silently never applies.
  const internalName = protocol ? `${providerId}::${protocol}` : providerId;
  const replacements: Record<string, string> = {
    [providerInternalNamePlaceholder]: internalName,
    [providerNamePlaceholder]: providerName,
    [providerNameSlugPlaceholder]: providerNameSlug(providerName)
  };
  return templates.map((template) => replaceProviderPluginPlaceholders(template, replacements));
}

function replaceProviderPluginPlaceholders(value: unknown, replacements: Record<string, string>): unknown {
  if (typeof value === "string") {
    return Object.entries(replacements).reduce((result, [search, replacement]) => result.split(search).join(replacement), value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceProviderPluginPlaceholders(item, replacements));
  }
  if (isPlainRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceProviderPluginPlaceholders(item, replacements)])
    );
  }
  return value;
}

export function mergeProviderPlugins(current: unknown[] | undefined, additions: unknown[]): unknown[] | undefined {
  if (additions.length === 0) {
    return current;
  }
  const addedKeys = new Set(additions.map(providerPluginKey).filter((key): key is string => Boolean(key)));
  const retained = (current ?? []).filter((plugin) => {
    const key = providerPluginKey(plugin);
    return !key || !addedKeys.has(key);
  });
  return [...retained, ...additions];
}

function providerPluginKey(value: unknown): string | undefined {
  if (!isPlainRecord(value) || typeof value.key !== "string") return;
  // Re-importing a CCR account replaces its old templates instead of adding a second set.
  return value.key.trim().replace(/^ccr-local-agent-/i, "miwu-local-agent-") || undefined;
}

export function providerNameSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "provider";
}
