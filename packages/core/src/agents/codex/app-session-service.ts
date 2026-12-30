import { loadAppConfig } from "@miwu/core/config/config";
import type { ProfileConfig } from "@miwu/core/contracts/app";
import { getProviderAccountSnapshots } from "@miwu/core/providers/account-service";
import { codexAccountUsageData, codexNativeUsageData, codexProviderRateLimits, readCodexAppUsage } from "@miwu/core/agents/codex/app-usage";
import { createCodexGatewayReader } from "@miwu/core/agents/codex/app-gateway-status";
import { createCodexAppRemoteSource } from "@miwu/core/agents/codex/app-remote-source";
import { readListedPlugin, readPluginDirectory } from "@miwu/core/agents/codex/app-plugin-directory";

type Session = {
  profileId: string;
  selected?: string;
  selection: number;
  gateway: ReturnType<typeof createCodexGatewayReader>;
  remote: ReturnType<typeof createCodexAppRemoteSource>;
  directory: ReturnType<typeof createCodexAppRemoteSource>;
};

type Context = { accountId: string; authorization?: string; language?: string };

// A slow optional gateway must not exhaust the desktop's usage request timeout.
// Leave the shared reads running so their results can populate the next refresh.
async function within<T>(task: Promise<T> | undefined, ms: number): Promise<T | null> {
  if (!task) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([task, new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), ms);
      timer.unref();
    })]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// The desktop API is shared by multiple windows. Bind both transports to the
// same launch, never to a display name, a caller-supplied profile or a token from a real account.
export function createCodexAppSessionService(readConfig = loadAppConfig, snapshots = getProviderAccountSnapshots) {
  const sessions = new Map<string, Session>();

  function register(profile: ProfileConfig, key: string) {
    if (!profile.enabled || profile.agent !== "codex" || profile.surface === "cli" || profile.scope === "global" || !/^[\w-]{43}$/.test(key)) return;
    if (sessions.has(key)) return;
    remove(profile.id);
    sessions.set(key, {
      profileId: profile.id, selection: 0,
      gateway: createCodexGatewayReader(profile, readConfig),
      remote: createCodexAppRemoteSource(profile, readConfig, undefined, "limits"),
      directory: createCodexAppRemoteSource(profile, readConfig, undefined, "plugins")
    });
  }

  function remove(profileId: string, key?: string) {
    for (const [id, entry] of sessions) {
      if (entry.profileId === profileId && (!key || key === id)) sessions.delete(id);
    }
  }

  async function active(session: Session) {
    const config = await readConfig();
    const profile = config.profile.profiles.find(item => item.id === session.profileId);
    if (config.profile.enabled === false || !profile?.enabled || profile.agent !== "codex" ||
        profile.surface === "cli" || profile.scope === "global") return;
    return { config, profile };
  }

  async function appServerRead(authorization: string | undefined, input: unknown) {
    const key = authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
    const session = key && sessions.get(key);
    if (!session || !input || typeof input !== "object") return;
    const { kind, model, pluginId } = input as { kind?: unknown; model?: unknown; pluginId?: unknown };
    if (kind === "plugin" && session.directory) {
      const result = await readListedPlugin(session.directory, pluginId);
      if (sessions.get(key) === session) return result;
      return;
    }
    if (kind !== "read" && kind !== "select") return;
    if (kind === "select" && model === undefined) return;
    if (model !== undefined && (typeof model !== "string" || !model.trim() || model.length > 512)) return;
    const sequence = kind === "select" ? ++session.selection : 0;
    const current = await active(session);
    if (!current || sessions.get(key) !== session) return;
    const { config, profile } = current;
    const usage = await readCodexAppUsage(config, profile, model ?? session.selected,
      kind === "select" ? async () => [] : name => snapshots(name, {}, config));
    if (sessions.get(key) !== session || !usage.provider) return;
    if (kind === "select") {
      if (sequence === session.selection) session.selected = usage.model;
      return { ok: true };
    }
    return codexProviderRateLimits(usage);
  }

  function virtualSession({ accountId, authorization }: Context) {
    const payload = authorization?.match(/^Bearer [\w-]+\.([\w-]+)\.miwu-virtual$/i)?.[1];
    if (!payload || accountId !== "miwu-virtual-account") return;
    let claims;
    try { claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return; }
    const auth = claims?.["https://api.openai.com/auth"];
    const key = claims?.miwu_usage;
    const session = sessions.get(key);
    if (session && auth?.chatgpt_account_id === accountId && auth.chatgpt_user_id === "miwu-virtual-user") return { key, session };
  }

  async function plugins(url: URL, context: Context) {
    const bound = virtualSession(context);
    if (!bound?.session.directory) return;
    const result = await readPluginDirectory(url, bound.session.directory);
    if (sessions.get(bound.key) === bound.session) return result;
  }

  async function account(context: Context) {
    const { accountId, language } = context;
    const identity = { account_id: accountId, user_id: "miwu-virtual-user", plan_type: "plus" };
    const empty = () => ({ ...identity, ...codexNativeUsageData({ model: "", models: [], snapshots: [] }) });
    const bound = virtualSession(context);
    if (!bound) return empty();
    const { key, session } = bound;
    const current = await active(session);
    if (!current || sessions.get(key) !== session) return empty();
    const { config, profile } = current;
    const selectedModel = () => session.selected ?? profile.model;
    const read = (model: string) => readCodexAppUsage(config, profile, model, name => snapshots(name, {}, config));
    const model = selectedModel();
    const [initial, remote, gateway] = await Promise.all([
      within(read(model), 5500),
      within(session.remote?.(), 2500),
      within(session.gateway?.(), 2500)
    ]);
    if (sessions.get(key) !== session) return empty();
    // A model switch can race a slow balance lookup. Retry once for the new provider.
    const selected = selectedModel();
    const latest = selected === model ? initial : await within(read(selected), 2000);
    if (sessions.get(key) !== session || selected !== selectedModel()) return empty();
    const usage = latest ?? { model: selected, models: [], snapshots: [], error: true };
    const limits = remote && "data" in remote && "data" in remote.data.limits ? remote.data.limits.data : [];
    return { ...identity, ...codexAccountUsageData(codexNativeUsageData(usage), limits, gateway, !language || /^zh/i.test(language)) };
  }

  function retain(enabled: Set<string>) {
    for (const [key, entry] of sessions) if (!enabled.has(entry.profileId)) sessions.delete(key);
  }

  return { register, remove, retain, appServerRead, account, plugins };
}

export const codexAppSessions = createCodexAppSessionService();
