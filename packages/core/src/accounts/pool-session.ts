import { randomUUID } from "node:crypto";
import type { AccountGroup, AccountQuota, PoolEvent } from "@miwu/core/contracts/app";
import { codexAuthIdentity, resolveCodex } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account";
import { fetchWithAccountProxy } from "@miwu/core/proxy/system-proxy-fetch";
import { readLoginQuota } from "./account-folder";
import { findGroup, poolGroups, publishPoolEvent } from "./groups";
import { codexMembers, memberCredential, type Member } from "./pool-members";
import { capacity, rankAvailable } from "./quota-checks";
import { accountProxy, displayProxy, verifyAccountExit } from "./proxy";
import { accountFolder, autoSwitchGeneration, reserveLogin, switchPolicy } from "./state";

export type PoolRoute = { subject: string; url: string };
export type PoolResolver = () => Promise<PoolRoute | undefined>;
export type PoolOptions = { groupId?: string; agent?: "codex" | "pi"; model?: string };
type Binding = { member: Member; baseline: string; version: number; checkedAt: number; lastUsed: number; initializing?: Promise<void> };
type Credential = Awaited<ReturnType<typeof memberCredential>>;
export type PoolLogin = PoolRoute & {
  auth?: ReturnType<typeof codexAuthIdentity>; token: string; release: () => void;
};

function routeFor(subject: string) {
  const node = accountProxy("codex", subject);
  if (!node) throw Error("pool_proxy_required");
  return { subject, url: node.url, assignment: node.assignment };
}

// One instance per launcher, with an independent selection per native thread.
// Only an explicit system change can rebase an ungrouped terminal. Automatic
// failover never writes auth.json or changes another task's selection.
export class PoolSession {
  private readonly id = randomUUID().slice(0, 8);
  private readonly bindings = new Map<string, Binding>();
  private readonly group?: AccountGroup;
  private readonly directory = accountFolder("codex");
  private members = new Map<string, Member>();
  private stopped = false;
  private timer?: ReturnType<typeof setInterval>;

  constructor(private resolve: PoolResolver, private fetchProxy: typeof fetchWithAccountProxy,
    private options: PoolOptions = {}) {
    if (options.groupId) this.group = findGroup(options.groupId);
  }

  async open() {
    this.members = await codexMembers();
    if (this.group) routeFor(this.initial().subject);
    this.timer = setInterval(() => void this.poll().catch(() => {}), 60000);
    this.timer.unref();
  }

  close() { this.stopped = true; clearInterval(this.timer); this.bindings.clear(); }

  private initial() {
    for (const id of this.group?.members ?? []) {
      const member = this.members.get(id);
      if (member) return member;
    }
    throw Error("group_missing");
  }

  private allowed(member: Member, baseline: string) {
    if (this.stopped) return false;
    if (this.group) return this.group.members.includes(member.subject) &&
      findGroup(this.group.id).members.includes(member.subject);
    if (member.subject === baseline) return true;
    const outside = poolGroups().groups.some(g => g.members.includes(baseline) || g.members.includes(member.subject));
    return !outside && !!this.directory && this.directory === accountFolder("codex") &&
      this.members.get(baseline)?.directory === this.directory && member.directory === this.directory;
  }

  private async base() {
    if (this.group) return this.initial();
    const route = await this.resolve();
    if (!route) throw Error("pool_proxy_required");
    if (!this.members.has(route.subject)) this.members = await codexMembers();
    const member = this.members.get(route.subject);
    if (!member) throw Error("pool_changed");
    return member;
  }

  async bind(thread: string, newTask = false) {
    const base = await this.base();
    let binding = this.bindings.get(thread);
    if (!binding || binding.baseline !== base.subject) {
      const first = !binding && newTask;
      binding = { member: base, baseline: base.subject, version: 0, checkedAt: Date.now(), lastUsed: Date.now() };
      this.bindings.set(thread, binding);
      if (first) binding.initializing = this.selectInitial(binding);
    }
    if (binding.initializing) {
      try { await binding.initializing; }
      catch (error) {
        if (this.bindings.get(thread) === binding) this.bindings.delete(thread);
        throw error;
      } finally { binding.initializing = undefined; }
    }
    if (!this.allowed(binding.member, binding.baseline)) throw Error("pool_changed");
    binding.lastUsed = Date.now();
    return binding;
  }

  private candidates() {
    return this.group ? this.group.members.flatMap(id => this.members.get(id) ?? []) : [...this.members.values()];
  }

  // Choose once before the first turn. Never rebalance an active conversation
  // just because another login has an earlier reset.
  private async selectInitial(binding: Binding) {
    const generation = autoSwitchGeneration("codex");
    if (!generation) return;
    const policy = switchPolicy("codex");
    if (policy.strategy !== "earliest-reset") return;
    const { baseline } = binding;
    const valid = () => !this.stopped && !binding.version && autoSwitchGeneration("codex") === generation;
    const candidates = this.candidates().filter(m => this.allowed(m, baseline));
    if (candidates.length < 2) return;
    let current: AccountQuota | undefined;
    const ranked = await rankAvailable(candidates, async member => {
      const quota = await this.readQuota(member);
      if (member.subject === baseline) current = quota;
      return quota;
    }, valid, policy, 0);
    if ((await this.base()).subject !== baseline) throw Error("pool_changed");
    const best = ranked[0];
    if (!valid() || !current || capacity(current) === undefined || !best || best.source.subject === baseline ||
        (capacity(best.quota) ?? 0) <= policy.threshold || !this.allowed(best.source, baseline)) return;
    binding.member = best.source;
    binding.version++;
    this.event(best.source, "quota");
  }

  // An auxiliary CONNECT tunnel has no thread id. Reject ambiguous routing.
  async auxiliary() {
    const base = await this.base();
    const active = [...this.bindings.values()].filter(b => b.baseline === base.subject);
    if (new Set(active.map(b => b.member.subject)).size > 1) return;
    const member = active[0]?.member ?? base;
    if (!this.allowed(member, base.subject)) return;
    const route = await this.verifiedRoute(member);
    await memberCredential(member);
    if (!this.allowed(member, base.subject) || routeFor(member.subject).url !== route.url) return;
    return route;
  }

  event(member: Member, reason: PoolEvent["reason"]) {
    const proxy = displayProxy("codex", member.subject);
    publishPoolEvent({ at: Date.now(), session: this.id, agent: this.options.agent ?? "codex", group: this.group?.name,
      label: member.label, node: proxy && new URL(proxy.url).origin, reason });
  }

  private async verifiedRoute(member: Member) {
    try {
      const route = routeFor(member.subject);
      await verifyAccountExit(route.assignment.nodeId, route.url, this.fetchProxy);
      return route;
    } catch (error) {
      this.event(member, "proxy");
      throw error;
    }
  }

  private async credentials(member: Member, rejected?: string): Promise<Credential> {
    const item = await memberCredential(member);
    if (item.auth.OPENAI_API_KEY) return item;
    const auth = codexAuthIdentity(item.auth);
    if (!member.saved) {
      if (auth.expires > 0 && auth.expires <= Date.now()) throw Error("reauth");
      return item;
    }
    if (rejected && auth.token !== rejected) return item;
    if (rejected || auth.expires > 0 && auth.expires < Date.now() + 120000) {
      await resolveCodex(member.saved, rejected);
      return memberCredential(member);
    }
    return item;
  }

  async acquire(binding: Binding, rejected?: string): Promise<PoolLogin> {
    const member = binding.member;
    const { saved, subject } = member;
    const lease = saved && reserveLogin(saved, "gateway");
    const release = () => { if (lease) lease.release(); };
    try {
      if (!this.allowed(member, binding.baseline)) throw Error("pool_changed");
      const route = await this.verifiedRoute(member);
      const item = await this.credentials(member, rejected);
      if (!this.allowed(member, binding.baseline) || routeFor(subject).url !== route.url) throw Error("pool_changed");
      const auth = item.auth.OPENAI_API_KEY ? undefined : codexAuthIdentity(item.auth);
      const token = auth?.token ?? String(item.auth.OPENAI_API_KEY);
      if (token === rejected) throw Error("reauth");
      if (rejected) this.event(member, "refresh");
      return { ...route, auth, token, release };
    } catch (error) {
      release();
      if (error instanceof Error && error.message === "reauth") this.event(member, "reauth");
      throw error;
    }
  }

  private async readQuota(member: Member) {
    const lease = member.saved && reserveLogin(member.saved, "gateway");
    try {
      const route = await this.verifiedRoute(member);
      const item = await this.credentials(member);
      if (item.auth.OPENAI_API_KEY) return;
      const read = (credential: Credential) => readLoginQuota("codex", credential.auth, this.fetchProxy, member.subject, route.url);
      let quota = await read(item);
      if (quota.state === "reauth" && member.saved)
        quota = await read(await this.credentials(member, codexAuthIdentity(item.auth).token));
      return quota;
    } finally { if (lease) lease.release(); }
  }

  hasAlternative(binding: Binding, tried: Set<string>) {
    return [...this.members.values()].some(m => !tried.has(m.subject) && this.allowed(m, binding.baseline));
  }

  async recover(binding: Binding, rejected: string, generation: string, signal: AbortSignal,
    tried: Set<string>, background = false) {
    const { version, baseline } = binding;
    const valid = () => !this.stopped && !signal.aborted && autoSwitchGeneration("codex") === generation;
    if (!valid()) return false;
    if (binding.member.subject !== rejected) return !tried.has(binding.member.subject);
    const quota = await this.readQuota(binding.member).catch(() => undefined);
    const available = quota && capacity(quota);
    if (!valid()) return false;
    const policy = switchPolicy("codex");
    if (available === undefined || available > policy.threshold) {
      if (!background && available === undefined) this.event(binding.member, "unknown");
      return false;
    }
    const candidates = this.candidates();
    const nextIndex = candidates.findIndex(m => m.subject === rejected) + 1;
    const ranked = await rankAvailable(candidates, async member => {
      if (member.subject === rejected || tried.has(member.subject) || !this.allowed(member, baseline)) return;
      return this.readQuota(member);
    }, valid, policy, nextIndex);
    if (!valid() || (await this.base()).subject !== baseline) return false;
    if (binding.version !== version) return !tried.has(binding.member.subject);
    for (const { source, quota: candidate } of ranked) {
      if (!await memberCredential(source).catch(() => undefined)) continue;
      if (!valid() || !this.allowed(source, baseline) || !quota || (capacity(quota) ?? Infinity) > policy.threshold) return false;
      if ((capacity(candidate) ?? 0) <= policy.threshold) continue;
      if (binding.version !== version) return !tried.has(binding.member.subject);
      routeFor(source.subject);
      binding.member = source;
      binding.version++;
      binding.checkedAt = Date.now();
      this.event(source, "quota");
      return true;
    }
    if (valid()) this.event(binding.member, "empty");
    return false;
  }

  private async poll() {
    const generation = autoSwitchGeneration("codex");
    if (!generation || this.stopped) return;
    const signal = AbortSignal.timeout(25000);
    for (const binding of this.bindings.values()) {
      if (this.stopped || signal.aborted) break;
      if (Date.now() - binding.lastUsed > 300000 || Date.now() - binding.checkedAt < 55000 ||
        !this.allowed(binding.member, binding.baseline)) continue;
      binding.checkedAt = Date.now();
      await this.recover(binding, binding.member.subject, generation, signal, new Set(), true).catch(() => {});
    }
  }
}
