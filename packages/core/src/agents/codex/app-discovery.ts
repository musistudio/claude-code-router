import { readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWindowsDesktopAppCandidate, windowsDesktopAppCandidates } from "@miwu/core/platform/windows-app-discovery";

export type CodexAppLookupResult = {
  checked: string[];
  executable?: string;
};

export type CodexCompatibleAppKind = "codex" | "workbuddy" | "zcode";

export type CodexCompatibleAppSpec = {
  bundledCliNames: string[];
  defaultCliCommand: string;
  displayName: string;
  envPathKeys: string[];
  kind: CodexCompatibleAppKind;
  linuxCandidates: string[];
  macAppNames: string[];
  modelCatalogFilename: string;
  userDataDirName: string;
  windowsAppDirs: string[];
  windowsExeNames: string[];
  windowsPackageKeywords: string[];
  windowsVendorDirs: string[];
  windowsWhereNames: string[];
};

export const codexDesktopAppName = "ChatGPT";
export const workbuddyDesktopAppName = "WorkBuddy AI";

export const codexAppSpec: CodexCompatibleAppSpec = {
  // New ChatGPT builds package the matching CLI under codex-cli. Prefer it
  // over legacy entries so startup checks never fall back to an older PATH CLI.
  bundledCliNames: ["codex-cli/bin/codex", "codex-cli/CodexCLI.app/Contents/MacOS/codex", "codex", "Codex", "OpenAI Codex"],
  defaultCliCommand: "codex",
  displayName: codexDesktopAppName,
  envPathKeys: ["MIWU_CHATGPT_APP_PATH", "CHATGPT_APP_PATH", "CODEXL_CHATGPT_PATH", "MIWU_CODEX_APP_PATH", "CODEX_APP_PATH", "CODEXL_CODEX_PATH"],
  kind: "codex",
  linuxCandidates: [
    "/opt/ChatGPT/chatgpt",
    "/opt/ChatGPT/ChatGPT",
    "/opt/OpenAI ChatGPT/chatgpt",
    "/opt/OpenAI ChatGPT/ChatGPT",
    "/usr/local/bin/chatgpt-app",
    "/usr/bin/chatgpt-app",
    "/opt/Codex/codex",
    "/opt/Codex/Codex",
    "/opt/OpenAI Codex/codex",
    "/opt/OpenAI Codex/Codex",
    "/usr/local/bin/codex-app",
    "/usr/bin/codex-app"
  ],
  macAppNames: ["ChatGPT.app", "OpenAI ChatGPT.app", "Codex.app", "OpenAI Codex.app"],
  modelCatalogFilename: "miwu-codex-model-catalog.json",
  userDataDirName: "codex-app-user-data",
  windowsAppDirs: ["ChatGPT", "OpenAI ChatGPT", "OpenAIChatGPT", "Codex", "OpenAI Codex", "OpenAICodex"],
  windowsExeNames: [
    "ChatGPT.exe",
    "chatgpt.exe",
    "OpenAI ChatGPT.exe",
    "OpenAIChatGPT.exe",
    "OpenAIChatGPTApp.exe",
    "chatgpt-app.exe",
    "openai-chatgpt.exe",
    "Codex.exe",
    "codex.exe",
    "OpenAI Codex.exe",
    "OpenAICodex.exe",
    "OpenAICodexApp.exe",
    "codex-app.exe",
    "openai-codex.exe"
  ],
  windowsPackageKeywords: ["chatgpt", "openaichatgpt", "codex", "openaicodex"],
  windowsVendorDirs: ["OpenAI"],
  windowsWhereNames: [
    "ChatGPT",
    "chatgpt",
    "OpenAI ChatGPT",
    "OpenAIChatGPT",
    "OpenAIChatGPTApp",
    "chatgpt-app",
    "openai-chatgpt",
    "Codex",
    "codex",
    "OpenAI Codex",
    "OpenAICodex",
    "OpenAICodexApp",
    "codex-app",
    "openai-codex"
  ]
};

export const zcodeAppSpec: CodexCompatibleAppSpec = {
  bundledCliNames: ["glm/zcode.cjs", "zcode", "ZCode", "Z Code", "z-code", "zai-code", "codex", "Codex"],
  defaultCliCommand: "zcode",
  displayName: "ZCode App",
  envPathKeys: ["MIWU_ZCODE_APP_PATH", "ZCODE_APP_PATH", "CODEXL_ZCODE_PATH"],
  kind: "zcode",
  linuxCandidates: [
    "/opt/ZCode/zcode",
    "/opt/ZCode/ZCode",
    "/opt/Z Code/zcode",
    "/opt/Z.AI Code/zcode",
    "/usr/local/bin/zcode",
    "/usr/bin/zcode",
    "/usr/local/bin/z-code",
    "/usr/bin/z-code",
    "/usr/local/bin/zai-code",
    "/usr/bin/zai-code"
  ],
  macAppNames: ["ZCode.app", "Z Code.app", "Z.AI Code.app", "ZAI Code.app"],
  modelCatalogFilename: "miwu-zcode-model-catalog.json",
  userDataDirName: "zcode-app-user-data",
  windowsAppDirs: ["ZCode", "Z Code", "ZAI Code", "Z.AI Code", "Zhipu ZCode"],
  windowsExeNames: [
    "ZCode.exe",
    "zcode.exe",
    "Z Code.exe",
    "ZAI Code.exe",
    "ZAICode.exe",
    "z-code.exe",
    "zai-code.exe"
  ],
  windowsPackageKeywords: ["zcode", "z-code", "zaicode", "zai-code"],
  windowsVendorDirs: ["ZCode", "Z.AI", "ZAI", "Zhipu", "ZhipuAI"],
  windowsWhereNames: [
    "ZCode",
    "zcode",
    "Z Code",
    "ZAI Code",
    "ZAICode",
    "z-code",
    "zai-code"
  ]
};

export const workbuddyAppSpec: CodexCompatibleAppSpec = {
  bundledCliNames: [
    "app.asar.unpacked/cli/bin/codebuddy",
    "app.asar.unpacked/cli/bin/cbc",
    "app.asar.unpacked/cli/bin/cbc-prewarm",
    "codebuddy",
    "CodeBuddy",
    "workbuddy",
    "WorkBuddy"
  ],
  defaultCliCommand: "codebuddy",
  displayName: workbuddyDesktopAppName,
  envPathKeys: ["MIWU_WORKBUDDY_APP_PATH", "WORKBUDDY_APP_PATH", "CODEXL_WORKBUDDY_PATH"],
  kind: "workbuddy",
  linuxCandidates: [
    "/opt/WorkBuddy AI/workbuddy-ai",
    "/opt/WorkBuddy AI/WorkBuddyAI",
    "/opt/WorkBuddy/workbuddy",
    "/opt/WorkBuddy/WorkBuddy",
    "/usr/local/bin/workbuddy-ai",
    "/usr/bin/workbuddy-ai",
    "/usr/local/bin/workbuddy",
    "/usr/bin/workbuddy"
  ],
  macAppNames: ["WorkBuddy AI.app", "WorkBuddy.app", "WorkBuddyAI.app", "Workbuddy.app"],
  modelCatalogFilename: "miwu-workbuddy-model-catalog.json",
  userDataDirName: "workbuddy-app-user-data",
  windowsAppDirs: ["WorkBuddy AI", "WorkBuddyAI", "WorkBuddy", "Workbuddy", "CodeBuddy"],
  windowsExeNames: [
    "WorkBuddy AI.exe",
    "WorkBuddyAI.exe",
    "WorkBuddy.exe",
    "workbuddy-ai.exe",
    "workbuddy.exe",
    "CodeBuddy.exe",
    "codebuddy.exe"
  ],
  windowsPackageKeywords: ["workbuddy", "workbuddyai", "workbuddy-ai", "codebuddy"],
  windowsVendorDirs: ["WorkBuddy", "WorkBuddy AI", "CodeBuddy"],
  windowsWhereNames: [
    "WorkBuddy AI",
    "WorkBuddyAI",
    "WorkBuddy",
    "workbuddy-ai",
    "workbuddy",
    "CodeBuddy",
    "codebuddy"
  ]
};

export function findInstalledCodexAppExecutable(profileAppPath?: string): CodexAppLookupResult {
  return findInstalledCodexCompatibleAppExecutable(codexAppSpec, profileAppPath);
}

export function findInstalledZcodeAppExecutable(profileAppPath?: string): CodexAppLookupResult {
  return findInstalledCodexCompatibleAppExecutable(zcodeAppSpec, profileAppPath);
}

export function findInstalledWorkbuddyAppExecutable(profileAppPath?: string): CodexAppLookupResult {
  return findInstalledCodexCompatibleAppExecutable(workbuddyAppSpec, profileAppPath);
}

export function findInstalledCodexCompatibleAppExecutable(spec: CodexCompatibleAppSpec, profileAppPath?: string): CodexAppLookupResult {
  const checked: string[] = [];
  const profileCandidate = findFirstExecutable(profileCodexAppPathCandidates(profileAppPath), checked, spec);
  if (profileCandidate) {
    return { checked, executable: profileCandidate };
  }

  const envCandidate = findFirstExecutable(envCodexAppPathCandidates(spec), checked, spec);
  if (envCandidate) {
    return { checked, executable: envCandidate };
  }

  if (process.platform === "darwin") {
    return { checked, executable: findFirstExecutable(macCodexAppCandidates(spec), checked, spec) };
  }
  if (process.platform === "win32") {
    return { checked, executable: findFirstExecutable(windowsCodexAppCandidates(spec), checked, spec) };
  }
  return { checked, executable: findFirstExecutable(linuxCodexAppCandidates(spec), checked, spec) };
}

function findFirstExecutable(candidates: Iterable<string>, checked: string[], spec: CodexCompatibleAppSpec): string | undefined {
  for (const candidate of candidates) {
    if (!candidate || checked.includes(candidate)) {
      continue;
    }
    checked.push(candidate);
    const executable = normalizeCodexAppCandidate(candidate, spec);
    if (executable) {
      return executable;
    }
  }
  return undefined;
}

function envCodexAppPathCandidates(spec: CodexCompatibleAppSpec): string[] {
  return spec.envPathKeys
    .map((key) => process.env[key]?.trim() || "")
    .filter(Boolean)
    .map(resolveUserPath);
}

function profileCodexAppPathCandidates(value: string | undefined): string[] {
  const trimmed = value?.trim() || "";
  return trimmed ? [resolveUserPath(trimmed)] : [];
}

function macCodexAppCandidates(spec: CodexCompatibleAppSpec): string[] {
  const roots = [
    "/Applications",
    path.join(os.homedir(), "Applications")
  ];
  return roots.flatMap((root) => spec.macAppNames.map((name) => path.join(root, name)));
}

function windowsCodexAppCandidates(spec: CodexCompatibleAppSpec): Iterable<string> {
  return windowsDesktopAppCandidates({
    appDirs: spec.windowsAppDirs,
    exeNames: spec.windowsExeNames,
    packageKeywords: spec.windowsPackageKeywords,
    vendorDirs: spec.windowsVendorDirs,
    whereNames: spec.windowsWhereNames
  });
}

function linuxCodexAppCandidates(spec: CodexCompatibleAppSpec): string[] {
  return spec.linuxCandidates;
}

function normalizeCodexAppCandidate(candidate: string, spec: CodexCompatibleAppSpec): string | undefined {
  if (process.platform === "darwin") {
    if (candidate.endsWith(".app")) {
      return executableFromMacAppBundle(candidate, spec);
    }
    return isFile(candidate) ? candidate : undefined;
  }
  if (process.platform === "win32") {
    return normalizeWindowsCodexAppCandidate(candidate, spec);
  }
  return isFile(candidate) ? candidate : undefined;
}

function executableFromMacAppBundle(appPath: string, spec: CodexCompatibleAppSpec): string | undefined {
  if (!isDirectory(appPath)) {
    return undefined;
  }
  const infoPath = path.join(appPath, "Contents", "Info.plist");
  const macosDir = path.join(appPath, "Contents", "MacOS");
  const bundleExecutable = readBundleExecutable(infoPath);
  if (bundleExecutable) {
    const executable = path.join(macosDir, bundleExecutable);
    if (isFile(executable)) {
      return executable;
    }
  }

  const appName = path.basename(appPath, ".app");
  for (const name of [appName, ...spec.bundledCliNames]) {
    const executable = path.join(macosDir, name);
    if (isFile(executable)) {
      return executable;
    }
  }

  try {
    return readdirSync(macosDir)
      .map((entry) => path.join(macosDir, entry))
      .find((entry) => isFile(entry));
  } catch {
    return undefined;
  }
}

function readBundleExecutable(infoPath: string): string | undefined {
  if (!isFile(infoPath)) {
    return undefined;
  }
  try {
    const content = readFileSync(infoPath, "utf8");
    return content.match(/<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/)?.[1]?.trim();
  } catch {
    return undefined;
  }
}

function normalizeWindowsCodexAppCandidate(candidate: string, spec: CodexCompatibleAppSpec): string | undefined {
  return normalizeWindowsDesktopAppCandidate(candidate, {
    exeNames: spec.windowsExeNames,
    packageKeywords: spec.windowsPackageKeywords
  });
}

export function resolveUserPath(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "~") {
    return os.homedir();
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function isDirectory(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}
