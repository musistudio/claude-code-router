import type { AccountGroups, AppConfig, GatewayProviderConfig, ProviderCredentialConfig } from "@miwu/core/contracts/app";
import { configuredScheduler, claudeAccountId, codexAccountId } from "@miwu/core/contracts/account-scheduler";
import { digest } from "@miwu/core/plugins/built-ins/account-scheduler/strategies";
import { providerCredentialRuntimeId } from "@miwu/core/providers/runtime-topology";
import { accounts, account, home } from "./account-home";
import { manageAccountFolder, readCandidate } from "./account-folder";
import { accountFolder } from "./state";
import { poolGroups } from "./groups";

export type Member = { subject: string; label: string; saved?: string; file?: string; directory?: string };

// One identity can occur in several files and as a saved browser login.
// Prefer the managed credential, retaining folder membership for scope checks.
export async function codexMembers(includeFolder = true) {
  const result = new Map<string, Member>();
  const directory = includeFolder && accountFolder("codex");
  if (directory) {
    await manageAccountFolder({ action: "pool-list", vendor: "codex" }, async () => undefined, (file, subject) => {
      if (!result.has(subject)) result.set(subject, {
        subject, file: file.name, directory, label: file.email || file.name
      });
    });
    if (accountFolder("codex") !== directory) throw Error("pool_changed");
  }
  for (const saved of accounts()) {
    if (saved.vendor !== "codex") continue;
    result.set(saved.subject, { ...result.get(saved.subject), subject: saved.subject, saved: saved.id, label: saved.label });
  }
  return result;
}

export async function memberCredential(member: Member) {
  const { saved, directory, file, subject } = member;
  if (saved && account(saved).subject !== subject) throw Error("pool_changed");
  if (!saved && (!file || !directory || directory !== accountFolder("codex"))) throw Error("pool_changed");
  const item = await readCandidate(saved ? home(saved) : directory!, saved ? "auth.json" : file!, "codex");
  if (item.identity !== subject) throw Error("pool_changed");
  return item;
}

// Never bind to a credential's mutable array index. A provider without stable
// credential ids needs an explicit id before granular routing is available.
export function gatewayMember(provider: GatewayProviderConfig, credential?: ProviderCredentialConfig) {
  const id = codexAccountId(credential?.authRef) ?? claudeAccountId(credential?.authRef);
  if (id) {
    try { return account(id).subject; } catch { return undefined; }
  }
  if (credential && !credential.id?.trim() && !credential.authRef) return;
  return digest("gateway", provider.id || provider.name,
    credential?.authRef || (credential ? providerCredentialRuntimeId(provider, credential) : "default"));
}

export async function groupCatalog(config: AppConfig, includeFolder: boolean): Promise<AccountGroups> {
  const settings = poolGroups();
  const members: AccountGroups["members"] = [];
  for (const member of (await codexMembers(includeFolder)).values())
    members.push({ key: member.subject, label: member.label, kind: "codex" });
  for (const saved of accounts()) if (saved.vendor === "claude-code")
    members.push({ key: saved.subject, label: saved.label, kind: saved.vendor });
  for (const provider of config.Providers ?? []) {
    if (provider.enabled === false) continue;
    for (const c of provider.credentials?.length ? provider.credentials : [undefined]) {
      if (c?.enabled === false) continue;
      const key = gatewayMember(provider, c);
      if (!key || members.some(m => m.key === key)) continue;
      const suffix = c?.label || c?.name || c?.id;
      members.push({ key, kind: "gateway", label: provider.name + (suffix ? " · " + suffix : "") });
    }
  }
  const profiles = (config.profile?.profiles ?? []).filter(p => p.id).map(p => ({ key: p.id, label: p.agent + " · " + p.name }));
  return { ...settings, members, profiles, enforced: !!configuredScheduler(config) };
}
