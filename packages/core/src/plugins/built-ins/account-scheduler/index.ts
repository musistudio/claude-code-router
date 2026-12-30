import type { ApiKeyLimitConfig, AppConfig, GatewayProviderConfig, GatewayProviderProtocol, GatewayProviderCapabilityProtocol, ProviderAccountSnapshot,
  ProviderCredentialConfig, ProfileConfig } from "@miwu/core/contracts/app";
import { accountPolicy, activeAccountGroup, codexPoolId, claudePoolId, type SchedulerConfig, type SchedulerStatus } from "@miwu/core/contracts/account-scheduler";
import type { ApiKeyLimitUsage } from "@miwu/core/gateway/internal/shared";
import { estimateLimitUsage, limitRules } from "@miwu/core/gateway/limits/window-limiter";
import { modelRegistryForConfig } from "@miwu/core/routing/model-registry";
import { toCoreGatewayProviders, activeProviderCredentials, providerCredentialInternalName, providerCredentialRuntimeId,
  providerCredentialSlug, providerCredentialApiKey, providerProtocolForClientProtocol } from "@miwu/core/providers/runtime-topology";
import { isModelAllowedForProfile } from "@miwu/core/profiles/model-allowlist";
import { gatewayBusy, reserveLogin } from "@miwu/core/accounts/state";
import { gatewayMember } from "@miwu/core/accounts/pool-members";
import { profilePool } from "@miwu/core/accounts/groups";
import { isEventStream, portableTurn, relayPoolStream } from "@miwu/core/accounts/pool-stream";
import type { BlockProtocol } from "@miwu/core/accounts/pool-text-block";
import { claudeStatus } from "./claude-account";
import { codexFailure, codexStatus } from "./codex-account";
import { Logins } from "./auth";
import { affinityKey, digest, quota, rank, Weights } from "./strategies";
import { classify, classifyResponse, observe, type Result, type Scope } from "./outcome";

export type RequestBudget = {
  profileId?: string;
  group?: { id: string; members: Set<string> };
  used: number; waited: number; signal: AbortSignal; sessionId?: string;
  trace?: (reason: string, detail: Record<string, unknown>) => void;
  pinned?: string; oneShot?: boolean;
  chargeGroup?: (provider: GatewayProviderConfig, model: string) => (() => void) | undefined;
};
export type Plan = {
  provider: GatewayProviderConfig; protocol: GatewayProviderCapabilityProtocol; model: string; name: string;
  usage: ApiKeyLimitUsage; headers: Record<string, string>; body: Record<string, unknown>;
  budget: RequestBudget; exclude?: Set<string>; grokResponses?: boolean; blockProtocol?: BlockProtocol;
};
type State = { version: number; until: number; failures: number; lastFailure?: number; probe: boolean; reason?: string };
type Window = { value: number; start: number };
type Seat = { name: string; id: string };
export type Lease = Seat & {
  proxyNode?: string;
  authorize?: (url: string, headers: Record<string, string>, body?: unknown) => Promise<void>;
  authorizationFailed?: boolean;
  codex?: boolean;
  codexId?: string;
  claude?: string;
  refresh?: () => Promise<boolean>;
  markSent: () => void; settle: (result: Result) => void };
type Waiter = { wake: () => void; cancel: () => void };
const providerKey = (p: GatewayProviderConfig) => p.id?.trim() || p.name;
const identity = (p: GatewayProviderConfig, c?: ProviderCredentialConfig) =>
  digest(providerKey(p), c?.id, c ? providerCredentialApiKey(c) : p.api_key ?? p.apiKey ?? p.apikey);
const poolKey = (provider: GatewayProviderConfig, id: string) => providerKey(provider) + "/" + (id || "default");
const emptyState = (): State => ({ version: 0, until: 0, failures: 0, probe: false });

export class AccountScheduler {
  private logins = new Logins();
  private readonly lifetime = new AbortController();
  private weights = new Weights();
  private bindings = new Map<string, { id: string; expires: number }>();
  private interrupted = new Map<string, { name: string; expires: number }>();
  private health = new Map<string, State>();
  private windows = new Map<string, Window>();
  private active = new Map<string, number>();
  private sharedLimits = new Map<string, ApiKeyLimitConfig[]>();
  private sharedCapacity = new Map<string, number>();
  private performance = new Map<string, number>();
  private snapshots = new Map<string, ProviderAccountSnapshot>();
  private queues = new Map<string, Waiter[]>();
  private fallback = new WeakSet<Response>();
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  private serial = 0;
  private decisions = 0;
  private kept = 0;
  private readonly recent: SchedulerStatus["recent"] = [];
  private readonly loginRecent: SchedulerStatus["recent"] = [];
  private readonly loginActivity = new Map<string, { key: string; sent: number; snapshot: () => ProviderAccountSnapshot | undefined }>();

  constructor(readonly settings: SchedulerConfig, private readonly now = Date.now) {}

  status(): SchedulerStatus {
    return {
      inFlight: [...this.active.values()].reduce((sum, count) => sum + count, 0),
      queued: [...this.queues.values()].reduce((sum, queue) => sum + queue.length, 0),
      decisions: this.decisions,
      kept: this.kept,
      recent: this.recent.slice()
    };
  }

  // Only managed login activity belongs on the account page. The gateway's
  // general status endpoint also counts API-key dispatches.
  accountStatus() {
    const activity = new Map<string, { inFlight: number; sent: number; usage?: number }>();
    for (const [id, entry] of this.loginActivity) {
      const reading = quota(entry.snapshot(), this.settings.defaultPolicy, this.now());
      activity.set(id, { inFlight: this.active.get(entry.key) ?? 0, sent: entry.sent,
        usage: reading.tier === 1 ? undefined : reading.usage });
    }
    return { activity, recent: this.loginRecent.slice() };
  }

  private loginSnapshot(provider: string, slot: string, direct?: ProviderAccountSnapshot) {
    const readings = this.snapshots.get(JSON.stringify([provider, slot]));
    return direct && (!readings || direct.updatedAt >= readings.updatedAt) ? direct : readings;
  }

  private accountGroup(provider: GatewayProviderConfig) {
    if (provider.id === codexPoolId || provider.id === claudePoolId)
      return activeAccountGroup(this.settings, provider.id === codexPoolId ? "codex" : "claude-code");
  }

  policy(provider: GatewayProviderConfig) {
    if (provider.id === codexPoolId || provider.id === claudePoolId) {
      const policy = accountPolicy(this.settings, provider.id === codexPoolId ? "codex" : "claude-code");
      const group = this.accountGroup(provider);
      return group ? { ...policy, strategy: group.strategy } : policy;
    }
    return { ...this.settings.defaultPolicy, ...this.settings.providers[providerKey(provider)] };
  }

  start(config: AppConfig, read: (config: AppConfig) => Promise<ProviderAccountSnapshot[]>) {
    this.logins.configure(config);
    const ids = new Set<string>();
    const keys = new Set<string>();
    const sources = config.Providers.filter(provider => {
      const id = providerKey(provider);
      if (ids.has(id)) throw new Error("Duplicate provider id for account-scheduler: " + id);
      ids.add(id);
      const slugs = new Set<string>();
      for (const c of provider.credentials ?? []) {
        const key = providerCredentialRuntimeId(provider, c);
        const slug = providerCredentialSlug(key);
        if (!slug || slugs.has(slug)) throw new Error("Duplicate credential slug for account-scheduler: " + id);
        slugs.add(slug);
        keys.add(poolKey(provider, key));
      }
      if (!slugs.size) keys.add(poolKey(provider, ""));
      const p = this.policy(provider);
      if (provider.enabled !== false) {
        for (const c of provider.credentials?.length ? activeProviderCredentials(provider) : [undefined]) {
          const slot = c ? providerCredentialRuntimeId(provider, c) : "";
          const pool = this.settings.quotaPools[poolKey(provider, slot)];
          const login = this.logins.get(provider, slot);
          const shared = login?.account ?? (pool ? "pool/" + pool : undefined);
          if (!shared) continue;
          const limits = this.sharedLimits.get(shared) ?? [];
          if (c?.limits) limits.push(c.limits);
          this.sharedLimits.set(shared, limits);
          const managedId = login && ("codex" in login ? login.codex : "claude" in login ? login.claude : undefined);
          const limit = managedId ? this.settings.accountLimits?.[managedId]?.maxInFlightPerAccount : undefined;
          this.sharedCapacity.set(shared, Math.min(this.sharedCapacity.get(shared) ?? Infinity, limit ?? p.maxInFlightPerAccount));
          if (managedId && (id === codexPoolId || id === claudePoolId)) {
            this.loginActivity.set(managedId, { key: shared, sent: 0, snapshot: () => this.loginSnapshot(provider.name, slot,
              (id === codexPoolId ? codexStatus(managedId) : claudeStatus(managedId)).snapshot) });
          }
        }
      }
      return provider.credentials?.some(c => c.authRef?.startsWith("codex:")) || p.strictQuota || p.hardUsagePercent < 100 ||
        ["smart", "earliest-reset", "usage", "pace"].includes(p.strategy);
    });
    for (const key of Object.keys(this.settings.quotaPools)) {
      if (!keys.has(key)) throw new Error("Unknown quota pool member: " + key);
    }
    for (const key of Object.keys(this.settings.providers)) {
      if (!ids.has(key)) throw new Error("Unknown scheduler provider: " + key);
    }
    if (this.settings.groups.length && config.Providers.some(p => p.name === "group" || p.id === "group"))
      throw new Error("The group/ prefix conflicts with a configured provider");
    if (!sources.length) return;
    let pending = false;
    const refresh = async () => {
      if (pending || this.stopped) return;
      pending = true;
      try {
        const values = await read({ ...config, Providers: config.Providers.filter(p => sources.includes(p) || this.logins.get(p, "")) });
        if (!this.stopped) this.updateSnapshots(values);
      } catch { /* Staleness policy applies while a connector is unavailable. */ }
      finally { pending = false; }
    };
    void refresh();
    this.timer = setInterval(refresh, 15000);
    this.timer.unref();
  }

  updateSnapshots(values: ProviderAccountSnapshot[]) {
    for (const value of values) this.snapshots.set(JSON.stringify([value.provider, value.credentialId ?? ""]), value);
  }

  stop() {
    this.stopped = true;
    this.lifetime.abort();
    clearInterval(this.timer);
    for (const queue of this.queues.values()) for (const item of [...queue]) item.cancel();
  }

  begin(signal?: AbortSignal, timeout = 600000, trace?: RequestBudget["trace"]): RequestBudget {
    const deadline = AbortSignal.timeout(timeout > 0 ? timeout : 600000);
    return { used: 0, waited: 0, signal: AbortSignal.any([deadline, this.lifetime.signal, ...(signal ? [signal] : [])]), trace };
  }

  retryWait(response: Response, budget: RequestBudget, attempt: number) {
    if (response.status < 500 && response.status !== 408) return;
    const retry = response.headers.get("retry-after")?.trim();
    const wait = retry ? (/^\d+(\.\d+)?$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - this.now()) : 0;
    const ms = Math.max(250 * 2 ** Math.min(attempt, 6), wait || 0);
    if (ms <= this.settings.maxWaitMs - budget.waited) return ms;
  }

  mayFallback(response: Response, budget: RequestBudget) {
    return !budget.oneShot && !budget.pinned && !budget.signal.aborted &&
      budget.used < this.settings.maxUpstreamAttempts && this.fallback.has(response);
  }

  group(config: AppConfig, selector: string, client: GatewayProviderProtocol, profile?: ProfileConfig,
    context?: Pick<Plan, "budget" | "usage" | "headers" | "body">) {
    const group = this.settings.groups.find(g => "group/" + g.id === selector);
    if (!group) return;
    if (!isModelAllowedForProfile(config, profile, selector)) return [];
    const entries = group.members.flatMap(m => {
      const target = modelRegistryForConfig(config).resolveProviderModel(m.model);
      if (!target || target.provider.enabled === false || !target.provider.models.includes(target.model) ||
        !isModelAllowedForProfile(config, profile, m.model)) return [];
      const protocol = providerProtocolForClientProtocol(target.provider, client, target.model);
      if (!protocol) return [];
      const name = toCoreGatewayProviders(target.provider).find(p => p.type === protocol)?.name;
      if (!name) return [];
      const ready = !context || !!this.inspect({ ...context, ...target, name, protocol }).winner;
      return [{ ...m, id: m.model, target, ready }];
    });
    const available = entries.filter(m => m.ready);
    if (!available.length) return entries.map(m => m.model);
    const order = this.weights.order("group/" + group.id, available);
    if (context && group.strategy === "weighted") {
      // Advance only for a member that actually acquires a seat. Changing keys
      // within that member must not advance the group a second time.
      context.budget.chargeGroup = (provider, model) => {
        const member = available.find(m => providerKey(m.target.provider) === providerKey(provider) && m.target.model === model);
        if (!member) return;
        const undo = order.charge(member);
        context.budget.chargeGroup = undefined;
        return undo;
      };
    }
    return (group.strategy === "priority" ? available : order.ranked).map(m => m.model);
  }

  private inspect(input: Plan) {
    const { provider, protocol, model, budget } = input;
    const now = this.now();
    const policy = this.policy(provider);
    const pool = providerKey(provider);
    const accountGroup = this.accountGroup(provider);
    const group = profilePool(budget.profileId);
    // Keep the original allowlist across account retries and model fallback.
    // A concurrent unbind must not broaden the scope of an in-flight turn.
    if (group) budget.group ??= { id: group.id, members: new Set(group.members) };
    const sticky = affinityKey(policy, JSON.stringify([budget.profileId, group?.id, pool, model]), input.headers, input.body, budget.sessionId);
    const binding = sticky ? this.bindings.get(sticky) : undefined;
    const active = activeProviderCredentials(provider);
    const credentials: (ProviderCredentialConfig | undefined)[] = provider.credentials?.length ? active : [undefined];
    const readingsByAccount: { account: string; inFlight: number; usage?: number; updatedAt?: number; tier: number; speedMs?: number }[] = [];
    const blocked: { reason: string; account: string; until: number; busy: boolean }[] = [];
    const candidates = credentials.flatMap((credential, index) => {
      const member = group && gatewayMember(provider, credential);
      if (budget.group && (group?.id !== budget.group.id || !member ||
          !group.members.includes(member) || !budget.group.members.has(member))) return [];
      const proxyNode = member ? group?.exits?.[member] : undefined;
      const id = credential ? providerCredentialRuntimeId(provider, credential) : "";
      const name = credential ? providerCredentialInternalName(provider, protocol, credential) : input.name;
      const login = this.logins.get(provider, id);
      const managedId = login && ("codex" in login ? login.codex : "claude" in login ? login.claude : undefined);
      // Group membership is an additional allowlist, including on retries.
      const position = accountGroup ? accountGroup.members.indexOf(managedId ?? "") : index;
      if (position < 0) return [];
      const account = login?.account ?? identity(provider, credential);
      if (credential?.authRef && !login) {
        blocked.push({ reason: "authorization_unavailable", account: account.slice(0,10), until: Infinity, busy: false });
        return [];
      }
      if (input.exclude?.has(name) || (budget.pinned && budget.pinned !== name)) return [];
      if (managedId && gatewayBusy(managedId)) {
        blocked.push({ reason: "upstream_unavailable", account: account.slice(0,10), until: Infinity, busy: false });
        return [];
      }
      const shared = this.settings.quotaPools[poolKey(provider, id)];
      const key = shared && !login ? "pool/" + shared : account;
      const scopes = {
        auth: "auth/" + account, account: "account/" + key, model: JSON.stringify([account, model]),
        endpoint: JSON.stringify([pool, protocol, provider.api_base_url ?? provider.baseUrl ?? provider.baseurl])
      };
      const states = (Object.keys(scopes) as Scope[]).map(scope => {
        const state = this.health.get(scopes[scope]) ?? emptyState();
        return { state, scope, key: scopes[scope], version: state.version };
      });
      const claude = login && "claude" in login ? claudeStatus(login.claude) : undefined;
      const direct = login && "codex" in login ? codexStatus(login.codex).snapshot : claude?.snapshot;
      const snapshot = login && "provider" in login ? this.loginSnapshot(login.provider, "") : this.loginSnapshot(provider.name, id, direct);
      const limitsForLogin = managedId && this.settings.accountLimits?.[managedId];
      const q = quota(snapshot, limitsForLogin ? { ...policy, ...limitsForLogin } : policy, now);
      if (claude && claude.state !== "ready") {
        blocked.push({ reason: claude.state === "limited" ? "rate_limit" : "credential_invalid",
          account: account.slice(0,10), until: Date.parse(claude.retryAt ?? "") || Infinity, busy: false });
        return [];
      }
      const slots = this.active.get(key) ?? 0;
      readingsByAccount.push({ account: account.slice(0,10), inFlight: slots, usage: q.tier === 1 ? undefined : q.usage,
        updatedAt: q.updated || undefined, tier: q.tier, speedMs: this.performance.get(scopes.model) });
      let until = q.blocked ? Infinity : 0;
      let reason = q.blocked ? "quota_unavailable" : "";
      const busy = slots >= (q.near ? 1 : this.sharedCapacity.get(key) ?? policy.maxInFlightPerAccount) || states.some(s => s.state.probe);
      for (const { state } of states) {
        if (state.until > now && state.until > until) {
          until = state.until;
          reason = state.reason ?? "cooldown";
        }
      }
      let utilization = 0;
      const limits = new Map<string, ReturnType<typeof limitRules>[number]>();
      for (const config of this.sharedLimits.get(key) ?? [credential?.limits]) {
        for (const rule of limitRules(config, input.usage)) {
          const bucket = rule.name + "/" + rule.windowMs;
          if ((limits.get(bucket)?.limit ?? Infinity) > rule.limit) limits.set(bucket, rule);
        }
      }
      const rules = [...limits.values(), { name: "recent", metric: "requests", windowMs: 60000, limit: Infinity, requested: 1 }];
      const reservations = rules.map(rule => {
        const k = JSON.stringify([key, rule.name, rule.windowMs]);
        const start = Math.floor(now / rule.windowMs) * rule.windowMs;
        const current = this.windows.get(k);
        const counter = current?.start === start ? current : { value: 0, start };
        const projected = counter.value + rule.requested;
        utilization = Math.max(utilization, projected / rule.limit);
        if (projected > rule.limit && start + rule.windowMs > until) {
          until = rule.requested > rule.limit ? Infinity : start + rule.windowMs;
          reason = "local_" + rule.name;
        }
        return { k, counter, rule };
      });
      if (reason || busy) {
        blocked.push({ reason: reason || "capacity_busy", account: account.slice(0, 10), until, busy: !reason && busy });
        return [];
      }
      return [{ id, name, key, account, login, managedId, proxyNode, states, reservations, utilization, quota: q,
        label: credential?.label || credential?.name || managedId?.slice(0, 8) || id,
        weight: Math.max(1, credential?.weight ?? 1),
        priority: (accountGroup ? undefined : credential?.priority) ?? (policy.strategy === "priority" ? position + 1 : 1),
        recent: reservations.at(-1)!.counter.value, speed: this.performance.get(scopes.model), speedKey: scopes.model }];
    });
    const ranked = rank(candidates, policy.strategy);
    const weighted = policy.strategy === "weighted" && ranked.length
      ? this.weights.order(JSON.stringify([pool, ranked[0].priority]), ranked) : undefined;
    const kept = binding && binding.expires > now && ranked.find(c => c.account === binding.id && c.quota.tier <= ranked[0].quota.tier);
    const winner = kept || weighted?.ranked[0] || ranked[0];
    return { winner, weighted, sticky, kept: !!kept, policy, blocked, pool, now, readingsByAccount };
  }

  preview(input: Plan) {
    const { winner, blocked, kept, policy, readingsByAccount } = this.inspect(input);
    return { accounts: readingsByAccount, credentialId: winner?.id, strategy: policy.strategy, kept, blocked, available: !!winner };
  }

  private reject(input: Plan, reason: string, status = 503, until = 0) {
    const headers = new Headers();
    if (Number.isFinite(until) && until > this.now())
      headers.set("retry-after", String(Math.max(1, Math.ceil((until - this.now()) / 1000))));
    input.budget.trace?.(reason, { status });
    const response = Response.json({ error: { code: reason, message: "No eligible upstream account" } }, { status, headers });
    if (this.policy(input.provider).onExhausted === "next-allowed-model") this.fallback.add(response);
    return response;
  }

  async acquire(input: Plan): Promise<Lease | Response> {
    const { budget } = input;
    budget.signal.throwIfAborted();
    if (this.stopped || budget.used >= this.settings.maxUpstreamAttempts) return this.reject(input, "attempt_limit");
    const view = this.inspect(input);
    const { winner, policy, blocked, pool, now, sticky, weighted } = view;
    if (blocked.length) budget.trace?.("candidate_excluded", { blocked });
    if (!winner) {
      if (blocked.some(b => b.busy) && !input.exclude?.size) return this.wait(input);
      const until = Math.min(...blocked.map(b => b.until));
      const limited = blocked.some(b => !b.busy && !["upstream_unavailable", "credential_invalid"].includes(b.reason));
      return this.reject(input, budget.pinned ? "owner_unavailable" : "pool_exhausted", limited ? 429 : 503, until);
    }

    // No asynchronous operation between inspection and the final reservation.
    let activity: ReturnType<typeof reserveLogin> | undefined;
    if (winner.managedId) {
      try { activity = reserveLogin(winner.managedId, "gateway"); }
      catch { return this.reject(input, "upstream_unavailable"); }
    }
    const leaseId = ++this.serial;
    const rollbackGroup = budget.chargeGroup?.(input.provider, input.model);
    const rollback = weighted?.charge(winner);
    const { key, account, states, reservations, name, id } = winner;
    this.active.set(key, (this.active.get(key) ?? 0) + 1);
    for (const { counter, k, rule } of reservations) {
      this.windows.set(k, counter);
      counter.value += rule.requested;
    }
    for (const entry of states) {
      this.health.set(entry.key, entry.state);
      if (entry.state.until > 0) entry.state.probe = true;
    }
    const binding = { id: account, expires: now + 1800000 };
    if (sticky) {
      if (this.bindings.size >= 8192) this.bindings.delete(this.bindings.keys().next().value!);
      this.bindings.set(sticky, binding);
    }
    const detail = { leaseId, account: account.slice(0, 10), strategy: policy.strategy, pool,
      inFlight: this.active.get(key), waitedMs: budget.waited, quotaUpdated: winner.quota.updated || undefined };
    budget.trace?.(view.kept ? "session_kept" : "capacity_reserved", detail);
    let sent = false, settled = false;
    const markSent = () => {
      if (settled || sent) return;
      budget.signal.throwIfAborted();
      sent = true;
      budget.used++;
      // Only count dispatched requests, never previews or rolled-back seats.
      // Retain display fields only. No request bodies, session identifiers or auth material.
      this.decisions++;
      if (view.kept) this.kept++;
      this.recent.unshift({
        id: leaseId, at: this.now(), provider: input.provider.name, model: input.model,
        credential: winner.label, strategy: policy.strategy, kept: view.kept, waitedMs: budget.waited
      });
      if (this.recent.length > 30) this.recent.pop();
      const activity = winner.managedId && this.loginActivity.get(winner.managedId);
      if (activity) {
        activity.sent++;
        this.loginRecent.unshift(this.recent[0]);
        if (this.loginRecent.length > 30) this.loginRecent.pop();
      }
    };
    const login = winner.login;
    const codex = login && "codex" in login ? login.codex : undefined;
    const settle = (result: Result) => {
      if (settled) return;
      settled = true;
      activity?.release();
      const end = this.now();
      if (!sent) { rollback?.(); rollbackGroup?.(); }
      for (const { counter, rule } of reservations) {
        if (!sent) counter.value -= rule.requested;
        else if (rule.metric === "tokens" && result.tokens != null) counter.value += result.tokens - rule.requested;
      }
      const success = sent && result.status >= 200 && result.status < 300;
      const failure = result.failure ?? (sent && (result.status === 429 || result.status >= 500) ? classify(result.status, new Headers(), "", end) : undefined);
      if (codex && sent && failure && failure.scope !== "model") {
        codexFailure(codex, result.status, failure.until);
        if (failure.scope === "auth") failure.until = end + 30000;
      }
      if (lease.claude && failure?.scope === "auth") failure.until = end + 15000;
      let stale = false;
      for (const { state, scope, version } of states) {
        if (state.version === version) state.probe = false;
        if (failure?.scope === scope && (sent || lease.authorizationFailed)) {
          if (scope === "endpoint") {
            if (end - (state.lastFailure ?? 0) > 10000) state.failures = 0;
            state.failures++;
            if (state.failures >= 3) state.until = Math.max(state.until, end + 15000);
          } else {
            if (state.version === version) state.failures++;
            const pause = Math.min(300000, 5000 * 2 ** Math.min(6, state.failures - 1) + Math.random() * 250);
            state.until = Math.max(state.until, failure.until ?? end + pause);
          }
          state.lastFailure = end;
          state.reason = failure.reason;
          state.version++;
          state.probe = false;
        } else if (success && state.version === version) {
          state.failures = state.until = 0;
          state.reason = undefined;
        } else if (success) stale = true;
      }
      if (sticky && !success && this.bindings.get(sticky) === binding) this.bindings.delete(sticky);
      if (success) {
        const first = result.first ?? end;
        const cost = first - now + (result.output ? (end - first) * 200 / result.output : 0);
        const prior = this.performance.get(winner.speedKey);
        this.performance.set(winner.speedKey, prior == null ? cost : prior * 0.8 + cost * 0.2);
      }
      this.active.set(key, (this.active.get(key) ?? 1) - 1);
      budget.trace?.(failure?.reason ?? (stale ? "stale_success_ignored" : "settled"), {
        ...detail, status: result.status, sent, scope: failure?.scope, estimated: result.tokens == null,
        startedOutput: !!result.first, inFlight: this.active.get(key)
      });
      // Shared quota pools may span providers.
      for (const queue of this.queues.values()) queue[0]?.wake();
    };
    const lease: Lease = { id, name, markSent, settle, codex: !!codex, codexId: codex, proxyNode: winner.proxyNode };
    if (login && "claude" in login) lease.claude = login.claude;
    else if (login) lease.authorize = async (url, headers, body) => {
      try { lease.refresh = await this.logins.prepare(login, url, headers, body); }
      catch (error) { lease.authorizationFailed = true; throw error; }
      if (this.stopped || settled) throw Error("Account authorization cancelled");
      budget.signal.throwIfAborted();
    };
    return lease;
  }

  private wait(input: Plan): Promise<Lease | Response> | Response {
    const { budget } = input;
    const policy = this.policy(input.provider);
    const key = providerKey(input.provider);
    const queue = this.queues.get(key) ?? [];
    const max = Math.min(policy.queueWaitMs, this.settings.maxWaitMs - budget.waited);
    if (max <= 0 || queue.length >= policy.queueLimit) return this.reject(input, "capacity_busy");
    this.queues.set(key, queue);
    const start = this.now();
    return new Promise((resolve, reject) => {
      const remove = () => {
        clearTimeout(timer);
        budget.signal.removeEventListener("abort", cancel);
        queue.splice(queue.indexOf(item), 1);
        budget.waited += Math.max(0, this.now() - start);
      };
      const cancel = () => { remove(); reject(budget.signal.reason ?? new Error("Scheduler stopped")); };
      const item = { cancel, wake: () => {
        if (queue[0] !== item || !this.inspect(input).winner) return;
        remove();
        resolve(this.acquire(input));
      } };
      const timer = setTimeout(() => { remove(); resolve(this.reject(input, "queue_timeout")); }, max);
      queue.push(item);
      budget.signal.addEventListener("abort", cancel, { once: true });
    });
  }

  async dispatch(input: Plan, send: (lease: Lease, body: Plan["body"]) => Promise<Response>): Promise<Response> {
    const { budget } = input;
    const group = profilePool(budget.profileId);
    const recover = !input.exclude && group && group.members.length > 1 && !budget.pinned && !budget.oneShot && portableTurn(input.body);
    const exclude = new Set(input.exclude);
    // Grok retries the original Responses input on an interrupted stream. A
    // cross-protocol conversion may hide the vendor error. Route that exact
    // retry elsewhere without treating a generic failure as global exhaustion.
    const session = input.headers["x-grok-session-id"] || input.body.prompt_cache_key;
    const key = recover && input.grokResponses && typeof session === "string" && session && Array.isArray(input.body.input)
      ? digest(budget.profileId, group.id, group.members, providerKey(input.provider), input.model, session, input.body.input) : undefined;
    const previous = key ? this.interrupted.get(key) : undefined;
    const reconnecting = previous && previous.expires > this.now();
    if (reconnecting) exclude.add(previous.name);
    const pinned = budget.pinned;
    const refreshed = new Set<string>();
    for (;;) {
      const lease = await this.acquire({ ...input, exclude });
      if (lease instanceof Response) { budget.pinned = pinned; return lease; }
      let response: Response;
      try {
        response = await send(lease, input.body);
      } catch (error) {
        budget.pinned = pinned;
        if (lease.authorizationFailed && !budget.signal.aborted) {
          lease.settle({ status: 401, failure: { reason: "credential_invalid", scope: "auth", next: "account", until: this.now() + 15000 } });
          exclude.add(lease.name);
          if (!budget.oneShot && !pinned && this.inspect({ ...input, exclude }).winner) continue;
          return this.reject(input, "authorization_unavailable");
        }
        const network = error instanceof TypeError && error.message === "fetch failed";
        lease.settle({ status: budget.signal.aborted ? 499 : network ? 502 : 400 });
        if (!network || budget.signal.aborted) throw error;
        const unavailable = Response.json({ error: { code: "upstream_unavailable" } }, { status: 502 });
        this.fallback.add(unavailable);
        return unavailable;
      }
      if (response.ok) {
        budget.pinned = pinned;
        const observed = observe(response, lease.settle, budget.signal);
        if (!recover || lease.claude || !isEventStream(observed) || budget.used >= this.settings.maxUpstreamAttempts)
          return observed;
        exclude.add(lease.name);
        if (!this.inspect({ ...input, exclude }).winner) return observed;
        const interrupted = key && !reconnecting ? () => {
          if (this.interrupted.size >= 1024) this.interrupted.delete(this.interrupted.keys().next().value!);
          this.interrupted.set(key, { name: lease.name, expires: this.now() + 120000 });
        } : undefined;
        return relayPoolStream(observed, input.body, budget.signal, async body => {
          if (profilePool(budget.profileId)?.id !== group.id || budget.signal.aborted) return;
          const usage = body === input.body ? input.usage : estimateLimitUsage("POST", Buffer.from(JSON.stringify(body)));
          const next = { ...input, body, usage, exclude };
          if (!this.inspect(next).winner) return;
          budget.trace?.(body === input.body ? "quota_retry_before_delivery" : "quota_resume_text",
            { pool: group.id, attempt: budget.used });
          return this.dispatch(next, send);
        }, interrupted, input.blockProtocol);
      }
      if (response.status === 401 && lease.refresh && !refreshed.has(lease.name) && !budget.oneShot &&
          budget.used < this.settings.maxUpstreamAttempts && await lease.refresh().catch(() => false)) {
        refreshed.add(lease.name);
        budget.pinned = lease.name;
        lease.settle({ status: 401 });
        void response.body?.cancel().catch(() => {});
        continue;
      }
      budget.pinned = pinned;
      const failure = await classifyResponse(response, this.now());
      lease.settle({ status: response.status, failure });
      exclude.add(lease.name);
      if (failure.next === "stop" || budget.oneShot || budget.pinned || budget.used >= this.settings.maxUpstreamAttempts) return response;
      if (failure.next === "account" && this.inspect({ ...input, exclude }).winner) {
        void response.body?.cancel().catch(() => {});
        continue;
      }
      if (failure.next === "model" || this.policy(input.provider).onExhausted === "next-allowed-model")
        this.fallback.add(response);
      return response;
    }
  }
}
