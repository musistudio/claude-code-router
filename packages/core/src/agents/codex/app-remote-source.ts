import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppConfig, ProfileConfig } from "@miwu/core/contracts/app";
import { codexRemoteProfileFields, type CodexRemotePluginDetail, type CodexRemoteResult, type CodexRemoteSnapshot } from "@miwu/core/contracts/codex-remote";
import { queryCodexRemoteCli, queryCodexRemotePlugin } from "@miwu/core/agents/codex/remote-cli";
import { codexRemoteToken, type PrivatePluginTarget } from "@miwu/core/agents/codex/remote-cli-runtime";

type Snapshot = CodexRemoteResult<CodexRemoteSnapshot>;
type Detail = CodexRemoteResult<CodexRemotePluginDetail>;

// One source per managed window. The desktop supplies neither a profile ID,
// server address nor token. Detail references stay within the local service.
export function createCodexAppRemoteSource(
  profile: ProfileConfig,
  readConfig: () => Promise<AppConfig>,
  query = queryCodexRemoteCli,
  scope: "all" | "limits" | "plugins" = "all"
) {
  const { codexRemoteCliUrl: url, codexRemoteCliForward } = codexRemoteProfileFields(profile);
  if (!url || !codexRemoteCliForward || profile.agent !== "codex" || !profile.enabled) return;
  const authFile = (profile.env?.MIWU_CODEX_REMOTE_CLI_AUTH_FILE ?? process.env.MIWU_CODEX_REMOTE_CLI_AUTH_FILE ?? "").trim();
  const duration = Number(profile.env?.MIWU_CODEX_REMOTE_CLI_TIMEOUT_MS ?? process.env.MIWU_CODEX_REMOTE_CLI_TIMEOUT_MS);
  const timeout = Number.isFinite(duration) && duration > 0 ? Math.min(duration, 7000) : 3000;
  let pending: Promise<Snapshot | null> | undefined;
  let nextRead = 0;
  let last: Snapshot | undefined;
  let nextRef = 0;
  const targets = new Map<number, PrivatePluginTarget>();
  const details = new Map<number, Promise<Detail | null>>();

  async function active() {
    const config = await readConfig();
    const current = config.profile.profiles.find(item => item.id === profile.id);
    if (config.profile.enabled === false || !current?.enabled || current.agent !== "codex" ||
        current.surface === "cli" || current.scope !== profile.scope) return false;
    const remote = codexRemoteProfileFields(current);
    return remote.codexRemoteCliForward && remote.codexRemoteCliUrl === url &&
      (current.env?.MIWU_CODEX_REMOTE_CLI_AUTH_FILE ?? process.env.MIWU_CODEX_REMOTE_CLI_AUTH_FILE ?? "").trim() === authFile;
  }

  async function read(endpoint: string): Promise<Snapshot | null> {
    if (!await active()) return null;
    if (last && Date.now() < nextRead) return last;
    let token: string | undefined;
    try { token = await codexRemoteToken(endpoint, authFile, fs, path, os); }
    catch { targets.clear(); last = undefined; return { error: "unauthorized" }; }
    const listing = new Map<number, PrivatePluginTarget>();
    const result = await query({ url: endpoint, token }, timeout, target => {
      listing.set(++nextRef, target);
      return nextRef;
    }, scope);
    targets.clear();
    if (!await active()) return null;
    if ("data" in result) {
      for (const { plugins } of result.data.catalogs) {
        if ("error" in plugins) continue;
        for (const { detailRef } of plugins.data) {
          if (detailRef != null && listing.has(detailRef)) targets.set(detailRef, listing.get(detailRef)!);
        }
      }
    }
    last = result;
    nextRead = Date.now() + ("error" in result ? 5000 : scope === "all" ? 1000 : 55_000);
    return result;
  }

  async function readDetail(endpoint: string, ref: number): Promise<Detail | null> {
    if (!await active()) return null;
    const target = targets.get(ref);
    if (!target) return { error: "invalid" };
    let token: string | undefined;
    try { token = await codexRemoteToken(endpoint, authFile, fs, path, os); }
    catch { return { error: "unauthorized" }; }
    const result = await queryCodexRemotePlugin({ url: endpoint, token }, target, timeout);
    if (!await active()) return null;
    return targets.get(ref) === target ? result : { error: "invalid" };
  }

  return Object.assign(() => {
    pending ??= read(url).catch((): Snapshot => {
      targets.clear();
      last = undefined;
      return { error: "unavailable" };
    }).finally(() => { pending = undefined; });
    return pending;
  }, {
    listed(id: string) {
      if (!last || !("data" in last)) return;
      for (const { market, plugins } of last.data.catalogs) {
        if (market === "shares" || "error" in plugins) continue;
        const item = plugins.data.find(item => item.native?.remotePluginId === id && !item.native.disabled);
        if (item) return item;
      }
    },
    async detail(ref: unknown): Promise<Detail | null> {
      if (typeof ref !== "number" || !Number.isSafeInteger(ref) || !targets.has(ref)) return { error: "invalid" };
      const existing = details.get(ref);
      if (existing) return existing;
      if (details.size >= 4) return { error: "unavailable" };
      const task = readDetail(url, ref).catch((): Detail => ({ error: "unavailable" })).finally(() => details.delete(ref));
      details.set(ref, task);
      return task;
    }
  });
}
