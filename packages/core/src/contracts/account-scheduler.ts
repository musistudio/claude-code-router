import type { AppConfig } from "./app";

export const claudePoolId = "miwu-claude-accounts";
// A reserved marker for the in-process transport. Never a network target.
export const claudeAccountBase = "https://claude-code.miwu.invalid";
export const codexPoolId = "miwu-codex-accounts";
export const codexAccountBase = "https://chatgpt.com/backend-api/codex";
export const accountIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export function codexAccountId(ref?: string) {
  const id = ref?.startsWith("codex:") ? ref.slice(6) : "";
  return accountIdPattern.test(id) ? id : undefined;
}

export function claudeAccountId(ref?: string) {
  const id = ref?.startsWith("claude:") ? ref.slice(7) : "";
  return accountIdPattern.test(id) ? id : undefined;
}

export const schedulerId = "account-scheduler";
export const strategies = ["priority", "weighted", "smart", "usage", "pace", "fastest"] as const;
export type SchedulerPolicy = {
  strategy: typeof strategies[number];
  affinity: "off" | "turn" | "session";
  maxInFlightPerAccount: number;
  queueLimit: number;
  queueWaitMs: number;
  onExhausted: "reject" | "next-allowed-model";
  hardUsagePercent: number;
  strictQuota: boolean;
};
export type ModelGroup = {
  id: string;
  strategy: "weighted" | "priority";
  members: { model: string; weight: number }[];
};
export type SchedulerConfig = {
  mode: "shadow" | "enforce";
  maxUpstreamAttempts: number;
  maxWaitMs: number;
  defaultPolicy: SchedulerPolicy;
  providers: Record<string, Partial<SchedulerPolicy>>;
  quotaPools: Record<string, string>;
  groups: ModelGroup[];
  claudeAccounts?: string[];
};

const defaults: SchedulerPolicy = {
  strategy: "priority", affinity: "off", maxInFlightPerAccount: 2,
  queueLimit: 8, queueWaitMs: 250, onExhausted: "reject", hardUsagePercent: 100, strictQuota: false
};

function invalid(field: string): never { throw new Error("Invalid account-scheduler setting: " + field); }
function object(value: unknown, field: string, keys?: string[]): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(field);
  for (const key of Object.keys(value)) {
    if (Object.hasOwn(Object.prototype, key) || (keys && !keys.includes(key))) invalid(field + "." + key);
  }
  return value as Record<string, unknown>;
}
function integer(value: unknown, field: string, min: number, max: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) invalid(field);
  return value;
}
function policy(value: unknown): Partial<SchedulerPolicy> {
  const p = object(value, "policy", Object.keys(defaults));
  const full = { ...defaults, ...p };
  if (!strategies.includes(full.strategy)) invalid("strategy");
  if (!["off", "turn", "session"].includes(full.affinity)) invalid("affinity");
  if (!["reject", "next-allowed-model"].includes(full.onExhausted)) invalid("onExhausted");
  if (typeof full.strictQuota !== "boolean") invalid("strictQuota");
  integer(full.maxInFlightPerAccount, "maxInFlightPerAccount", 1, 10000);
  integer(full.queueLimit, "queueLimit", 0, 10000);
  integer(full.queueWaitMs, "queueWaitMs", 0, 60000);
  integer(full.hardUsagePercent, "hardUsagePercent", 1, 100);
  return p;
}
export function parseSchedulerConfig(value?: unknown): SchedulerConfig {
  const c = object(value, "config", ["mode", "maxUpstreamAttempts", "maxWaitMs", "defaultPolicy", "providers", "groups", "quotaPools", "claudeAccounts", "claudeGateway", "claudeAutoResume"]);
  if (c.claudeGateway !== undefined && typeof c.claudeGateway !== "boolean") invalid("claudeGateway");
  if (c.claudeAutoResume !== undefined && typeof c.claudeAutoResume !== "boolean") invalid("claudeAutoResume");
  const claudeAccounts = c.claudeAccounts ?? [];
  if (!Array.isArray(claudeAccounts) || claudeAccounts.some(id => typeof id !== "string" || !accountIdPattern.test(id)))
    invalid("claudeAccounts");
  if (c.mode !== undefined && c.mode !== "shadow" && c.mode !== "enforce") invalid("mode");
  const providers = Object.fromEntries(Object.entries(object(c.providers, "providers")).map(([id, p]) => [id, policy(p)]));
  const quotaPools = object(c.quotaPools, "quotaPools");
  for (const [key, pool] of Object.entries(quotaPools)) {
    if (!key.includes("/") || typeof pool !== "string" || !pool.trim()) invalid("quotaPools");
  }
  const seen = new Set<string>();
  const groups = c.groups === undefined ? [] : c.groups;
  if (!Array.isArray(groups)) invalid("groups");
  return {
    mode: c.mode ?? "shadow",
    ...(claudeAccounts.length ? { claudeAccounts: [...new Set<string>(claudeAccounts)] } : {}),
    maxUpstreamAttempts: integer(c.maxUpstreamAttempts === undefined ? 4 : c.maxUpstreamAttempts, "maxUpstreamAttempts", 1, 32),
    maxWaitMs: integer(c.maxWaitMs === undefined ? 1500 : c.maxWaitMs, "maxWaitMs", 0, 60000),
    defaultPolicy: { ...defaults, ...policy(c.defaultPolicy) },
    providers, quotaPools: quotaPools as Record<string, string>,
    groups: groups.map((item): ModelGroup => {
      const { id, strategy, members } = object(item, "group", ["id", "strategy", "members"]);
      if (typeof id !== "string" || !/^[\w.-]+$/.test(id) || seen.has(id)) invalid("group.id");
      seen.add(id);
      if (strategy !== "priority" && strategy !== "weighted") invalid("group.strategy");
      if (!Array.isArray(members) || !members.length) invalid("group.members");
      const unique = new Set<string>();
      return { id, strategy, members: members.map(entry => {
        const { model, weight = 1 } = object(entry, "member", ["model", "weight"]);
        if (typeof model !== "string" || !/^[^/\s]+\/.+/.test(model) || model.startsWith("group/") || unique.has(model)) invalid("member.model");
        unique.add(model);
        return { model, weight: integer(weight, "member.weight", 1, 1000000) };
      }) };
    })
  };
}

export function configuredScheduler(config: Partial<Pick<AppConfig, "plugins">>) {
  const active = config.plugins?.filter(p => p.id === schedulerId && p.enabled !== false) ?? [];
  if (!active.length) return;
  if (active.length > 1 || active[0].module || active[0].runtime || active[0].coreGateway) invalid("reserved plugin id");
  return parseSchedulerConfig(active[0].config);
}

// A display-only option for inference pickers. Never add this to the transport registry.
export function schedulerModelOptions(config: Pick<AppConfig, "Providers" | "plugins">): AppConfig["Providers"] {
  const active = configuredScheduler(config);
  return active?.mode === "enforce" && active.groups.length
    ? [...config.Providers, { name: "group", models: active.groups.map(g => g.id) }]
    : config.Providers;
}
