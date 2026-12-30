import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import type { AccountGroup, AccountGroupChange, AccountGroups, PoolEvent } from "@miwu/core/contracts/app";
import { digest } from "@miwu/core/plugins/built-ins/account-scheduler/strategies";
import { runSqliteTransaction } from "@miwu/core/storage/sqlite-native";
import { db, hasAccountDatabase, poolGroups } from "./database";
import { checkNodeOwners, proxySettings } from "./proxy";

export { poolGroups };

export function findGroup(ref: string) {
  const all = poolGroups().groups;
  const group = all.find(g => g.id === ref) ?? all.find(g => g.name === ref);
  if (!group) throw Error("group_missing");
  return group;
}

export function editGroups(change: AccountGroupChange, catalog: AccountGroups) {
  const sql = db();
  return runSqliteTransaction(sql, () => {
    const { revision, groups } = poolGroups();
    if (revision !== change.revision || catalog.revision !== revision) throw Error("pool_changed");
    const old = groups.find(g => g.id === change.id);
    if (change.id !== undefined && !old) throw Error("group_missing");
    if (change.action === "group-delete") {
      if (!old || old.profiles.length || sql.prepare("SELECT 1 FROM project_pools WHERE group_id=?").get(old.id))
        throw Error("group_in_use");
      groups.splice(groups.indexOf(old), 1);
    } else {
      const name = typeof change.name === "string" && change.name.trim();
      if (!name || name.length > 48 || /[\x00-\x1f\x7f]/.test(name) || (!old && groups.length >= 64) ||
          groups.some(g => g !== old && g.name.toLowerCase() === name.toLowerCase())) throw Error("invalid_group_name");
      const checked = (values: string[], available: { key: string }[]) => {
        const allowed = new Set(available.map(v => v.key));
        if (!Array.isArray(values) || values.length > 512 || values.some(v => !allowed.has(v))) throw Error("pool_changed");
        return [...new Set(values)];
      };
      const members = checked(change.members, catalog.members);
      const profiles = checked(change.profiles, catalog.profiles);
      if (!members.length) throw Error("empty_group");
      if (profiles.length && !catalog.enforced) throw Error("scheduler_required");
      if (groups.some(g => g !== old && g.profiles.some(p => profiles.includes(p)))) throw Error("profile_bound");
      const exits: Record<string, string> = {};
      const nodes = new Set(proxySettings().pools.flatMap(p => p.nodes.map(n => n.id)));
      for (const [key, node] of Object.entries(change.exits ?? {})) {
        if (!members.includes(key) || !nodes.has(node) || !catalog.members.some(m => m.key === key && m.kind === "gateway"))
          throw Error("proxy_changed");
        exits[key] = node;
      }
      const next: AccountGroup = { id: old?.id ?? randomUUID(), name, members, profiles, exits };
      if (old) groups[groups.indexOf(old)] = next;
      else groups.push(next);
    }
    checkNodeOwners(groups);
    sql.prepare("INSERT OR REPLACE INTO account_groups VALUES(1,?,?)").run(revision + 1, JSON.stringify(groups));
    sql.prepare("UPDATE auto_switch SET generation=?").run(randomUUID());
    return { ...catalog, revision: revision + 1, groups };
  }, "immediate");
}

// Project bindings live outside project files. An untrusted checkout cannot
// select a different account by committing a configuration file.
function project(agent: string) { return digest(agent, realpathSync(process.cwd())); }
export function bindProject(agent: string, ref?: string) {
  const sql = db();
  runSqliteTransaction(sql, () => {
    if (!ref) sql.prepare("DELETE FROM project_pools WHERE project=?").run(project(agent));
    else sql.prepare("INSERT OR REPLACE INTO project_pools VALUES(?,?)").run(project(agent), findGroup(ref).id);
  }, "immediate");
}
export function projectGroup(agent: string) {
  const row = hasAccountDatabase() && db().prepare("SELECT group_id FROM project_pools WHERE project=?").get(project(agent));
  return row ? findGroup(String(row.group_id)) : undefined;
}

export function publishPoolEvent(event: PoolEvent) {
  const sql = db();
  sql.prepare("INSERT OR REPLACE INTO pool_events VALUES(?,?,?)").run(event.session, event.at, JSON.stringify(event));
  sql.prepare("DELETE FROM pool_events WHERE id NOT IN (SELECT id FROM pool_events ORDER BY at DESC LIMIT 64)").run();
}

export function latestPoolEvent() {
  const row = hasAccountDatabase() && db().prepare("SELECT event FROM pool_events ORDER BY at DESC, rowid DESC LIMIT 1").get();
  return row ? JSON.parse(String(row.event)) as PoolEvent : undefined;
}

export function profilePool(id?: string) {
  return id ? poolGroups().groups.find(group => group.profiles.includes(id)) : undefined;
}
