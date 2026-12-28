import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { windowsSystemCommand } from "@miwu/core/platform/windows-system";
import type { ProfileLaunchPlan } from "./launch-core";

type TerminalPlan = Pick<ProfileLaunchPlan, "command" | "args" | "env" | "cwd"> & { unset?: string[] };

function quote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

// The terminal launcher may immediately exit or reuse an existing window.
// Report the shell PID just before exec, so MIWU owns only this CLI session.
export async function launchPosixTerminal(plan: TerminalPlan, open: (file: string) => Promise<void>): Promise<number> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "miwu-cli-"));
  const script = path.join(dir, "launch.command");
  const pidFile = path.join(dir, "pid");
  try {
    const unset = (plan.unset ?? []).map(key => {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) throw new Error("Invalid environment variable.");
      return "unset " + key;
    });
    const exports = Object.entries(plan.env).map(([key, value]) => {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) throw new Error("Invalid profile environment variable.");
      return "export " + key + "=" + quote(value);
    });
    // Parse the whole block before signalling readiness. The file is private
    // and removed immediately after handoff, including on launch failure.
    writeFileSync(script, [
      "#!/bin/sh", "set -e", "{", ...unset, ...exports,
      ...(plan.cwd ? ["cd " + quote(plan.cwd)] : []),
      'echo "$$" > ' + quote(pidFile),
      "exec " + [plan.command, ...plan.args].map(quote).join(" "),
      "}", ""
    ].join("\n"), { mode: 0o700, flag: "wx" });
    await open(script);
    for (let attempt = 0; attempt < 200; attempt++) {
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, "utf8").trim());
        if (Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid) return pid;
      }
      await delay(50);
    }
    throw new Error("The terminal did not start the CLI within 10 seconds.");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

export async function launchProfileTerminal(plan: TerminalPlan): Promise<number> {
  if (process.platform === "win32") {
    // Reconnect the detached console's handles instead of inheriting Electron's
    // noninteractive streams. Keep profile values out of the command string.
    const env = { ...process.env, ...plan.env };
    for (const key of plan.unset ?? []) delete env[key];
    const args = [plan.command, ...plan.args].map((value, index) => {
      if (/["\r\n]/.test(value)) throw new Error("Invalid Windows terminal argument.");
      const key = "MIWU_TERMINAL_ARG_" + index;
      env[key] = value;
      return '"%' + key + '%"';
    });
    const command = '"' + args.join(" ") + ' <CONIN$ >CONOUT$ 2>&1"';
    const child = spawn(windowsSystemCommand("cmd.exe"), ["/d", "/v:off", "/s", "/c", command], {
      detached: true, cwd: plan.cwd ?? os.homedir(), env, windowsVerbatimArguments: true, stdio: "ignore"
    });
    await once(child, "spawn");
    child.unref();
    return child.pid!;
  }

  return launchPosixTerminal(plan, async file => {
    const [command, ...args] = process.platform === "darwin"
      ? ["/usr/bin/open", "-a", "Terminal", file]
      : existsSync("/usr/bin/x-terminal-emulator") ? ["/usr/bin/x-terminal-emulator", "-e", file]
      : existsSync("/usr/bin/gnome-terminal") ? ["/usr/bin/gnome-terminal", "--", file]
      : ["xterm", "-e", file];
    const child = spawn(command, args, { cwd: os.homedir(), detached: true, stdio: "ignore" });
    await once(child, "spawn");
    child.unref();
  });
}
