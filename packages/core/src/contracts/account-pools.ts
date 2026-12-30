import type { AppConfig, GatewayProviderConfig, SchedulerAccount } from "./app";
import { catalogClient } from "./agent-catalog";
import { activeAccountGroup, claudeAccountBase, claudeAccountId, claudePoolId, codexAccountBase, codexAccountId, codexPoolId,
  parseSchedulerConfig, schedulerId, type SchedulerConfig } from "./account-scheduler";

export type AccountSelection = { selected: string[]; accounts: SchedulerAccount[]; models: string[] };

// A client may use a profile without supporting native credential management.
// Reconnection is an explicit, tested capability, never inferred from protocol.
export function poolClient(agent: string) {
  switch (agent) {
    case "codex": case "pi": return { login: "codex", reconnect: true } as const;
    case "claude-code": return { login: "claude-code", reconnect: false } as const;
    case "opencode": case "kilo": case "kimi": case "grok":
      return { login: undefined, reconnect: false } as const;
    default: {
      const client = catalogClient(agent);
      if (client?.mode === "launch" && client.surface === "cli")
        return { login: undefined, reconnect: false } as const;
    }
  }
}

const pools = [
  { id: codexPoolId, name: "Codex-OAuth", type: "openai_responses", base: codexAccountBase,
    vendor: "codex", prefix: "codex:", accountId: codexAccountId, affinity: "turn" },
  { id: claudePoolId, name: "Claude-OAuth", type: "anthropic_messages", base: claudeAccountBase,
    vendor: "claude-code", prefix: "claude:", accountId: claudeAccountId, affinity: "session" }
] as const;

export type ScheduledLogin = Pick<SchedulerAccount, "id" | "vendor" | "label"> & { enabled: boolean };

export function scheduledLogins(providers: GatewayProviderConfig[]): ScheduledLogin[] {
  return pools.flatMap(spec => {
    const pool = providers.find(p => p.id === spec.id);
    return (pool?.credentials ?? []).flatMap(c => {
      const id = spec.accountId(c.authRef);
      return id ? [{ id, vendor: spec.vendor, label: c.label || c.name || id.slice(0, 8),
        enabled: pool?.enabled !== false && c.enabled !== false }] : [];
    });
  });
}

export function poolSelection(config: AppConfig, settings: SchedulerConfig) {
  return pools.flatMap(spec => {
    const provider = config.Providers.find(p => p.id === spec.id);
    const group = activeAccountGroup(settings, spec.vendor);
    if (!provider && spec.id === claudePoolId) return settings.claudeAccounts ?? [];
    const selected = (provider?.credentials ?? []).flatMap(c => {
      const id = spec.accountId(c.authRef);
      return id && c.enabled !== false ? [id] : [];
    });
    return group ? group.members.filter(id => selected.includes(id)) : selected;
  });
}

function updatePool(config: AppConfig, spec: typeof pools[number], enabled: boolean, settings: SchedulerConfig, selection?: AccountSelection) {
  const group = activeAccountGroup(settings, spec.vendor);
  const selected = new Set(selection?.selected.filter(id => !group || group.members.includes(id)));
  const chosen = selection?.accounts.filter(a => a.vendor === spec.vendor && selected.has(a.id)) ?? [];
  let pool = config.Providers.find(p => p.id === spec.id);
  if (pool && (pool.api_base_url !== spec.base || pool.type !== spec.type || pool.api_key || pool.apiKey || pool.apikey ||
      pool.credentials?.some(c => !spec.accountId(c.authRef)))) {
    if (chosen.length) throw Error("Provider ID already in use · " + spec.id);
    return settings;
  }
  if (!pool && chosen.length) {
    const names = new Set(config.Providers.map(p => p.name.toLowerCase()));
    let name: string = spec.name;
    for (let n = 2; names.has(name.toLowerCase()); n++) name = spec.name + "-" + n;
    const models = spec.id === claudePoolId
      ? ["claude-sonnet-5", "claude-opus-5", "claude-haiku-4-5", "claude-sonnet-4-6", "claude-opus-4-6"]
      : selection?.models.length ? selection.models : ["gpt-5-codex"];
    pool = { id: spec.id, name, type: spec.type, api_base_url: spec.base, models, credentials: [] };
    config.Providers = [...config.Providers, pool];
    // A newly enrolled pool should inherit an explicit earliest-reset default.
    // Keep the original smart preset for existing onboarding flows.
    const preset = settings.defaultPolicy.strategy === "earliest-reset" ? {} : { strategy: "smart" as const };
    settings = { ...settings, providers: { ...settings.providers,
      [spec.id]: { ...preset, affinity: spec.affinity, ...settings.providers[spec.id] } } };
  }
  if (!pool) return settings;
  if (selection) {
    const credentials: NonNullable<GatewayProviderConfig["credentials"]> = (pool.credentials ?? []).flatMap(row => {
      const id = spec.accountId(row.authRef);
      if (!id || !selection.accounts.some(a => a.vendor === spec.vendor && a.id === id)) return [];
      return [{ ...row, enabled: selected.has(id) }];
    });
    for (const a of chosen) {
      const authRef = spec.prefix + a.id;
      if (!credentials.some(c => c.authRef === authRef))
        credentials.push({ id: a.id, name: a.label, authRef, enabled: true });
    }
    pool.credentials = credentials;
  }
  pool.enabled = enabled && !!pool.credentials?.some(c => c.enabled !== false);
  return settings;
}

export function applyScheduler(config: AppConfig, enabled: boolean, settings: SchedulerConfig, selection?: AccountSelection) {
  for (const spec of pools) settings = updatePool(config, spec, enabled, settings, selection);
  // Provider rows own membership, including edits in the credential editor.
  const { claudeAccounts, ...saved } = settings;
  config.plugins = [...config.plugins.filter(p => p.id !== schedulerId), { id: schedulerId, enabled, config: saved }];
  return config;
}

// Upgrade the previous launch-only selection once. Preserve other providers,
// the user's defaults and the plugin's position in the execution order.
export function migrateClaudePool(config: AppConfig) {
  const plugin = config.plugins.find(p => p.id === schedulerId);
  if (!plugin?.config || plugin.module || plugin.runtime || plugin.coreGateway ||
      typeof plugin.config !== "object" || !("claudeAccounts" in plugin.config)) return false;
  const settings = parseSchedulerConfig(plugin.config);
  const { claudeAccounts: ids = [], ...rest } = settings;
  if (!ids.length || config.Providers.some(p => p.id === claudePoolId)) return false;
  plugin.config = updatePool(config, pools[1], plugin.enabled !== false, { ...rest }, {
    selected: ids, models: [], accounts: ids.map((id, i) => ({
      id, vendor: "claude-code", label: "Claude " + (i + 1), state: "ready"
    }))
  });
  return true;
}
