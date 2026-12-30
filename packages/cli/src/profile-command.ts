import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { profileLaunchSpawnCommand, type ProfileLaunchPlan } from "@miwu/core/profiles/launch-core";
import type { ProfileOpenSurface } from "@miwu/core/contracts/app";

export type ProfileCliOptions = {
  agentArgs: string[];
  command: "profile";
  help: boolean;
  profileRef: string;
  surface?: ProfileOpenSurface;
};

export function parseProfileArgs(args: string[]): ProfileCliOptions {
  const options: ProfileCliOptions = {
    agentArgs: [],
    command: "profile",
    help: false,
    profileRef: ""
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--") {
      options.agentArgs.push(...args.slice(index + 1));
      break;
    }
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--app") {
      options.surface = "app";
      continue;
    }
    if (arg === "--cli") {
      options.surface = "cli";
      continue;
    }
    if (options.profileRef && !options.surface && (arg === "cli" || arg === "app")) {
      options.surface = arg;
      continue;
    }
    if (!options.profileRef) {
      options.profileRef = arg;
      continue;
    }
    options.agentArgs.push(arg);
  }
  return options;
}

export async function runProfileChild(plan: Pick<ProfileLaunchPlan, "args" | "command" | "cwd">, env: NodeJS.ProcessEnv,
  started?: (pid: number) => void, stop?: AbortSignal): Promise<number> {
  if (stop?.aborted) return 1;
  if (path.isAbsolute(plan.command) && !existsSync(plan.command)) {
    throw new Error(`Profile launcher was not found: ${plan.command}. Open miwu once or re-save the profile.`);
  }
  const childEnv = { ...env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const launch = profileLaunchSpawnCommand(plan);
  const child = spawn(launch.command, launch.args, {
    cwd: plan.cwd,
    env: childEnv,
    stdio: "inherit",
    windowsVerbatimArguments: !!launch.windowsVerbatimArguments
  });
  if (child.pid) started?.(child.pid);
  const terminate = () => { child.kill("SIGTERM"); };
  stop?.addEventListener("abort", terminate, { once: true });
  try { return await waitForChild(child); }
  finally { stop?.removeEventListener("abort", terminate); }
}

function waitForChild(child: ReturnType<typeof spawn>): Promise<number> {
  return new Promise((resolve) => {
    child.on("exit", (code, signal) => resolve(code ?? (signal === "SIGINT" ? 130 : 1)));
    child.on("error", (error) => {
      process.stderr.write(`${error.message}\n`);
      // A failed signal does not mean the child exited. Keep the login lease.
      if (!child.pid) resolve(1);
    });
  });
}
