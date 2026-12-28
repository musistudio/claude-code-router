import type { AppConfig } from "@miwu/core/contracts/app";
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
  return runProfileChild({ command: plan.command, args: [...plan.args, ...args] }, env);
}
