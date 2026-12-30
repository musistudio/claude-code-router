import { statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWindowsDesktopAppCandidate, windowsDesktopAppCandidates } from "@miwu/core/platform/windows-app-discovery";

const windowsApp = {
  appDirs: ["Antigravity", "Google Antigravity"],
  exeNames: ["Antigravity.exe"],
  packageKeywords: ["antigravity"],
  vendorDirs: ["Google"],
  whereNames: ["Antigravity"]
};

function* appCandidates(): Iterable<string> {
  if (process.platform === "darwin") {
    yield "/Applications/Antigravity.app";
    yield path.join(os.homedir(), "Applications", "Antigravity.app");
  } else if (process.platform === "win32") {
    yield* windowsDesktopAppCandidates(windowsApp);
  } else {
    yield "/opt/Antigravity/antigravity";
    yield "/opt/antigravity/antigravity";
    for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
      yield path.join(dir, "antigravity");
    }
  }
}

export function expandHome(file: string): string {
  return /^~[/\\]/.test(file) ? path.join(os.homedir(), file.slice(2)) : file;
}

export function isFile(file: string): boolean {
  try {
    return statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

export function findInstalledAntigravityAppExecutable(appPath?: string): string | undefined {
  const override = appPath?.trim() || process.env.MIWU_ANTIGRAVITY_APP_PATH?.trim() || process.env.ANTIGRAVITY_APP_PATH?.trim();
  for (const candidate of override ? [override] : appCandidates()) {
    const file = path.resolve(expandHome(candidate));
    if (process.platform === "win32") {
      const executable = normalizeWindowsDesktopAppCandidate(file, windowsApp);
      if (executable) return executable;
    } else {
      const executable = file.endsWith(".app") ? path.join(file, "Contents", "MacOS", "Antigravity") : file;
      if (isFile(executable)) return executable;
    }
  }
  return undefined;
}
