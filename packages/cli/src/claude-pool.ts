import type { AppConfig } from "@miwu/core/contracts/app";
import { assignedRoute, withSessionProxy } from "@miwu/core/accounts/session-proxy";
import { enrolled } from "@miwu/core/accounts/state";
import { claudeOverrides, selectClaude } from "@miwu/core/plugins/built-ins/account-scheduler/claude-account";
import { runProfileChild } from "./profile-command";

// Backward-compatible direct launch only. Profile traffic always uses the
// regular gateway, including Claude-OAuth, with no extra process listener.
export async function runClaudePool(config: AppConfig, args: string[]) {
  if (args[0] === "--gateway" || args[0] === "--auto-resume")
    throw Error("Select Claude-OAuth in a Claude Code profile, apply it, then run claude.");
  if (args[0] === "--direct") args = args.slice(1);
  if (args[0] === "--") args = args.slice(1);
  const plan = await selectClaude(config);
  const env: NodeJS.ProcessEnv = { ...process.env, ...plan.env };
  for (const key of claudeOverrides) delete env[key];
  const child = { command: plan.command, args: [...plan.args, ...args] };
  if (!Object.hasOwn(plan.env, "HTTPS_PROXY")) return runProfileChild(child, env);
  const { subject } = enrolled("claude-code", plan.id);
  return withSessionProxy(async () => assignedRoute("claude-code", subject),
    proxy => runProfileChild(child, { ...env, ...proxy }));
}
