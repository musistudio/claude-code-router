import { execFile } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { SchedulerVendor } from "@miwu/core/contracts/app";
import { claudeStatusIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/claude-account";
import { codexIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account";
import { checkedFolderItem, manageAccountFolder, nativeLoginIdentity, proxySubject } from "./account-folder";
import { systemAuthDirectory, systemSessions } from "./auth-only";
import { withCodexPool } from "./codex-pool";
import { projectGroup } from "./groups";
import { accountProxy, hasProxyPool, proxyEnvironment } from "./proxy";
import { assignedRoute, withSessionProxy } from "./session-proxy";
import { accounts, assertSystemHome, home, nativeClient, readFile } from "./account-home";
import { checkConnection, requireDirect } from "./connection";
import { directSelection, enrolled, reserveLogin, saveSelection } from "./state";

export const fileStore = ["-c", 'cli_auth_credentials_store="file"'];

export function systemClient(vendor: SchedulerVendor | "pi") {
  const { command, env: resolved } = nativeClient(vendor);
  // Resolve binaries directly, never through a shell function. In particular
  // don't recursively run MIWU if it was symlinked as the native command.
  const actual = realpathSync(command);
  if (process.argv[1] && path.isAbsolute(process.argv[1]) && existsSync(process.argv[1]) && actual === realpathSync(process.argv[1]))
    throw Error("recursive_launcher");
  const env = { ...process.env };
  // A desktop launch can locate an npm CLI outside its inherited PATH.
  if (!env.PATH?.split(path.delimiter).includes(path.dirname(command))) env.PATH = resolved.PATH;
  delete env.ELECTRON_RUN_AS_NODE;
  return { command, env };
}

export function systemLoginClient(vendor: SchedulerVendor) {
  const { command, env } = systemClient(vendor);
  const codex = vendor === "codex";
  const dir = path.resolve((codex ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR) || path.join(homedir(), codex ? ".codex" : ".claude"));
  assertSystemHome(dir);
  requireDirect(checkConnection(vendor));
  return { command, env, dir };
}

async function loginStatus(vendor: SchedulerVendor, command: string, env: NodeJS.ProcessEnv, cwd: string, timeout: number) {
  const args = vendor === "codex" ? [...fileStore, "login", "status"] : ["auth", "status", "--json"];
  const { stdout } = await promisify(execFile)(command, args, {
    env, cwd, windowsHide: true, timeout, maxBuffer: 262144, encoding: "utf8"
  });
  return stdout;
}

async function verifiedClient(vendor: SchedulerVendor, id: string, args: string[], cwd: string) {
  const entry = enrolled(vendor, id);
  const { command, env } = systemClient(vendor);
  const codex = vendor === "codex";
  const dir = home(id);
  requireDirect(checkConnection(vendor, id, args, cwd, env));
  env[codex ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] = dir;
  const proxy = accountProxy(vendor, entry.subject);
  // Never allow a normal launch to replace this saved identity. Explicit
  // account management uses a separate path with a mutation lock.
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    if (codex ? args[i] === "logout" || (args[i] === "login" && args[i + 1] !== "status")
      : args[i] === "auth" && ["login", "logout"].includes(args[i + 1]))
      throw Error("use_account_manager");
    if (["-c", "--config", "-m", "--model", "-C", "--cd", "--profile", "-p"].includes(args[i])) i++;
    else if (!args[i].startsWith("-")) break;
  }
  try {
    const stdout = await loginStatus(vendor, command, { ...env, ...proxyEnvironment(proxy?.url) }, cwd, 15000);
    if (codex) {
      const auth = readFile(id, "auth.json");
      if (auth.OPENAI_API_KEY || (auth.auth_mode && auth.auth_mode !== "chatgpt")) throw Error();
    } else if (!JSON.parse(stdout).configDirectory) throw Error();
    const identity = codex ? codexIdentity(id) : claudeStatusIdentity(id, stdout);
    if (entry.subject !== identity.subject) throw Error();
  } catch { throw Error("reauth"); }
  return { command, env, args: codex ? [...fileStore, ...args] : args, proxied: !!proxy, subject: entry.subject };
}

export async function chooseDirect(vendor: SchedulerVendor, id: string, revision = directSelection().revision) {
  // The saved choice is project-independent. Check project overrides again at launch.
  enrolled(vendor, id);
  const activity = reserveLogin(id, "native");
  try {
    await verifiedClient(vendor, id, [], homedir());
    return saveSelection(vendor, id, revision);
  } finally { activity.release(); }
}

// Revalidate the matching file, not the entire pool, on subsequent connections.
// Always read the node again since the desktop may have changed it independently.
function poolResolver(vendor: SchedulerVendor) {
  let cached: { identity: string; subject: string; valid: () => Promise<boolean> } | undefined;
  return async () => {
    if (!hasProxyPool(vendor)) return;
    const identity = await nativeLoginIdentity(vendor);
    if (!identity) return;
    if (cached?.identity !== identity || !await cached.valid().catch(() => false)) {
      const subject = proxySubject(vendor, identity);
      const saved = accounts().find(a => a.vendor === vendor && a.subject === subject);
      if (saved) {
        cached = { identity, subject, valid: async () => enrolled(vendor, saved.id).subject === subject };
      } else {
        const folder = await manageAccountFolder({ action: "pool-list", vendor }, async () => undefined);
        const file = folder?.files.find(f => f.current);
        if (!file || identity !== await nativeLoginIdentity(vendor)) return;
        const valid = async () => (await checkedFolderItem({ vendor, name: file.name, id: file.id })).identity === identity;
        cached = { identity, subject, valid };
      }
    }
    return assignedRoute(vendor, cached.subject);
  };
}

export async function currentPoolProxy(vendor: SchedulerVendor) {
  return (await poolResolver(vendor)())?.url;
}

type RunNative = (plan: { command: string; args: string[] }, env: NodeJS.ProcessEnv,
  started?: (pid: number) => void, stop?: AbortSignal) => Promise<number>;

// Status is a preflight, not evidence about another process's in-memory login.
// Only a fresh file-backed client ever receives the next identity's listener.
async function verifyClaudePoolLogin(command: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  try {
    const info = JSON.parse(await loginStatus("claude-code", command, env, process.cwd(), 6000));
    if (info.loggedIn !== true || info.authMethod !== "claude.ai" ||
        (info.configDirectory && realpathSync(info.configDirectory) !== realpathSync(env.CLAUDE_CONFIG_DIR!)))
      throw Error();
  } catch { if (!signal.aborted) throw Error("reauth"); }
}

async function runClaudeFilePool(command: string, args: string[], env: NodeJS.ProcessEnv,
  resolve: ReturnType<typeof poolResolver>, run: RunNative, interactive: boolean) {
  const vendor = "claude-code";
  const dir = systemAuthDirectory(vendor);
  const authFile = path.join(dir, ".credentials.json");
  const sessions = systemSessions(vendor, dir);
  const relaunch = interactive && args.length === 0;
  const plan = { command, args };
  env.CLAUDE_CONFIG_DIR = dir;
  for (;;) {
    // Register before resolving the identity so a concurrent writer either
    // waits for this reader or finishes before we read the file.
    while (sessions.changing()) await delay(40);
    const lease = sessions.enter(relaunch);
    try {
      if (sessions.changing()) continue;
      const route = await resolve();
      if (!route) throw Error("pool_proxy_required");
      requireDirect(checkConnection(vendor, undefined, args, process.cwd(), env, true));
      const stop = new AbortController();
      const result = await withSessionProxy(resolve, async proxy => {
        const clientEnv = { ...env, ...proxy };
        await verifyClaudePoolLogin(command, clientEnv, stop.signal);
        if (stop.signal.aborted || sessions.changing() || (await resolve())?.subject !== route.subject) {
          stop.abort();
          return 1;
        }
        return run(plan, clientEnv, undefined, stop.signal);
      }, { authFile, subject: route.subject, changing: sessions.changing, stop: () => stop.abort() });
      if (!stop.signal.aborted) return result;
      if (!relaunch) throw Error("pool_changed");
      // Never resume a conversation or replay a prompt under another login.
      console.error("miwu is reloading the system login in this terminal. Previous tasks will not be replayed.");
    } finally { lease.release(); }
  }
}

export async function runDirect(vendor: SchedulerVendor, args: string[], once: string | undefined,
  run: RunNative, interactive = !!(process.stdin.isTTY && process.stdout.isTTY), groupId?: string) {
  const id = once ?? directSelection().defaults[vendor];
  if (id === undefined || id === "pool") {
    const { command, env } = systemClient(vendor);
    const resolve = poolResolver(vendor);
    const group = vendor === "codex" ? groupId ?? projectGroup("codex")?.id : undefined;
    const route = group ? undefined : await resolve();
    if (id === "pool" && !route && !group) throw Error("pool_proxy_required");
    if ((route || group) && vendor === "codex") {
      requireDirect(checkConnection(vendor, undefined, args, process.cwd(), env, true));
      // The CLI only authenticates to the local provider. It cannot cache the
      // pool's OAuth token, and no account switch has to signal this process.
      return withCodexPool(resolve, (overrides, local, auxiliary) =>
        withSessionProxy(auxiliary, proxy =>
          run({ command, args: [...overrides, ...args] }, { ...env, ...proxy, ...local }), "drain"),
      undefined, { groupId: group });
    }
    if (route) return runClaudeFilePool(command, args, env, resolve, run, interactive);
    return run({ command, args }, env);
  }
  enrolled(vendor, id);
  const activity = reserveLogin(id, "native");
  try {
    const plan = await verifiedClient(vendor, id, args, process.cwd());
    if (plan.proxied) {
      // A dedicated account never follows changes to the system login.
      return await withSessionProxy(async () => assignedRoute(vendor, plan.subject),
        proxy => run(plan, { ...plan.env, ...proxy }, activity.attach));
    }
    return await run(plan, plan.env, activity.attach);
  } finally { activity.release(); }
}
