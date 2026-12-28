import { execFile } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { promisify } from "node:util";
import type { SchedulerVendor } from "@miwu/core/contracts/app";
import { claudeStatusIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/claude-account";
import { codexIdentity } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account";
import { assertSystemHome, home, nativeClient, readFile } from "./account-home";
import { checkConnection, requireDirect } from "./connection";
import { directSelection, enrolled, reserveLogin, saveSelection } from "./state";

export const fileStore = ["-c", 'cli_auth_credentials_store="file"'];

export function systemClient(vendor: SchedulerVendor) {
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

async function verifiedClient(vendor: SchedulerVendor, id: string, args: string[], cwd: string) {
  const entry = enrolled(vendor, id);
  const { command, env } = systemClient(vendor);
  const codex = vendor === "codex";
  const dir = home(id);
  requireDirect(checkConnection(vendor, id, args, cwd, env));
  env[codex ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] = dir;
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
    const status = codex ? [...fileStore, "login", "status"] : ["auth", "status", "--json"];
    const { stdout } = await promisify(execFile)(command, status, {
      env, cwd, windowsHide: true, timeout: 15000, maxBuffer: 262144, encoding: "utf8"
    });
    if (codex) {
      const auth = readFile(id, "auth.json");
      if (auth.OPENAI_API_KEY || (auth.auth_mode && auth.auth_mode !== "chatgpt")) throw Error();
    } else if (!JSON.parse(stdout).configDirectory) throw Error();
    const identity = codex ? codexIdentity(id) : claudeStatusIdentity(id, stdout);
    if (entry.subject !== identity.subject) throw Error();
  } catch { throw Error("reauth"); }
  return { command, env, args: codex ? [...fileStore, ...args] : args };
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

export async function runDirect(vendor: SchedulerVendor, args: string[], once: string | undefined,
  run: (plan: { command: string; args: string[] }, env: NodeJS.ProcessEnv, started?: (pid: number) => void) => Promise<number>) {
  const id = once ?? directSelection().defaults[vendor];
  if (id === undefined) {
    const { command, env } = systemClient(vendor);
    return run({ command, args }, env);
  }
  enrolled(vendor, id);
  const activity = reserveLogin(id, "native");
  try {
    const plan = await verifiedClient(vendor, id, args, process.cwd());
    return await run(plan, plan.env, activity.attach);
  } finally { activity.release(); }
}
