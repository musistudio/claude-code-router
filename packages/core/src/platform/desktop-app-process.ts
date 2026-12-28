import { spawnSync } from "node:child_process";
import path from "node:path";
import { windowsSystemCommand } from "@miwu/core/platform/windows-system";

export function findRunningDesktopAppPid(executable: string): number | undefined {
  return process.platform === "win32"
    ? findWindowsExecutablePid(executable)
    : findPosixExecutablePid(executable);
}

function findPosixExecutablePid(executable: string): number | undefined {
  try {
    const result = spawnSync("ps", ["-Ao", "pid=,command="], { encoding: "utf8" });
    if (result.error || result.status !== 0) {
      return undefined;
    }
    const normalizedExecutable = path.resolve(executable);
    for (const line of result.stdout.split(/\r?\n/g)) {
      const match = line.match(/^\s*(\d+)\s+(.+)$/);
      if (!match) {
        continue;
      }
      const pid = Number(match[1]);
      const command = match[2].trim();
      if (!Number.isFinite(pid) || pid <= 0 || pid === process.pid || command.includes(" --type=")) {
        continue;
      }
      if (command === normalizedExecutable || command.startsWith(`${normalizedExecutable} `)) {
        return pid;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function findWindowsExecutablePid(executable: string): number | undefined {
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$executable = ${powershellString(path.resolve(executable))}`,
    `$hostPid = ${process.pid}`,
    "$selfPid = $PID",
    "Get-CimInstance Win32_Process | Where-Object {",
    "  $_.ProcessId -ne $selfPid -and",
    "  $_.ProcessId -ne $hostPid -and",
    "  $_.ExecutablePath -and",
    "  $_.ExecutablePath.Equals($executable, [System.StringComparison]::OrdinalIgnoreCase) -and",
    "  ($_.CommandLine -notmatch '\\s--type=')",
    "} | Sort-Object ProcessId | Select-Object -First 1 -ExpandProperty ProcessId"
  ].join("\n");
  try {
    const result = spawnSync(windowsSystemCommand("powershell.exe"), [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      script
    ], {
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
      windowsHide: true
    });
    if (result.error || result.status !== 0) {
      return undefined;
    }
    return result.stdout
      .split(/\r?\n/g)
      .map((line) => Number(line.trim()))
      .find((pid) => Number.isFinite(pid) && pid > 0 && pid !== process.pid);
  } catch {
    return undefined;
  }
}

function powershellString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}
