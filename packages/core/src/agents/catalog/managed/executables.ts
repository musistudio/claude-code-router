import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { agentCatalog, catalogBinaryKey, catalogClient, type ManagedAgent, type ManagedApp } from "../../../contracts/agent-catalog";
import type { ProfileConfig } from "../../../contracts/app";
import { normalizeWindowsDesktopAppCandidate, windowsDesktopAppCandidates } from "../../../platform/windows-app-discovery";
import { clientPaths, type Paths } from "./paths";

type DesktopTarget = { names: string[]; commands: string[]; windows?: string[] };
function app(name: string, command: string, aliases: string[] = [], windows?: string[]): DesktopTarget {
  return { names: [name, ...aliases], commands: [command], windows };
}

// Plug-ins are started via the IDE that actually reads their configuration.
const jetBrains = {
  names: ["IntelliJ IDEA", "IntelliJ IDEA CE", "PyCharm", "WebStorm", "GoLand", "Rider", "PhpStorm", "CLion", "RustRover", "Android Studio"],
  commands: ["idea", "pycharm", "webstorm", "goland", "rider", "phpstorm", "clion", "rustrover", "studio"],
  windows: ["idea64", "pycharm64", "webstorm64", "goland64", "rider64", "phpstorm64", "clion64", "rustrover64", "studio64"]
};
const vscode = app("Visual Studio Code", "code", ["Microsoft VS Code"], ["Code"]);
export const desktopTargets: Record<ManagedApp, DesktopTarget> = {
  "cursor-local": app("Cursor Private Inference", "cursor", ["Cursor"], ["Cursor"]),
  zed: app("Zed", "zed", ["Zed Preview", "Zed Nightly"]),
  vscode,
  "vscode-insiders": app("Visual Studio Code - Insiders", "code-insiders", ["Microsoft VS Code Insiders"], ["Code - Insiders"]),
  vscodium: app("VSCodium", "codium"),
  "zoo-code": vscode,
  "copilot-jetbrains": jetBrains,
  air: app("Air", "air", ["JetBrains Air"]),
  "air-ide": jetBrains,
  "copilot-app": app("GitHub Copilot", "github-copilot"),
  openchamber: app("OpenChamber", "openchamber"),
  "dsh-desktop": app("DSH Desktop", "dsh-desktop"),
  "ds-bot": app("DS Bot", "dsbot", ["DeepSeek Bot"]),
  "grok-app": app("Grok App", "grok-app", ["GrokApp"]),
  "workbuddy-ai": app("WorkBuddy AI", "workbuddy-ai"),
  pencil: app("Pencil", "pencil", ["pen.dev"]),
  infinitary: app("Infinitary", "infinitary"),
  paseo: app("Paseo", "paseo"),
  openpencil: app("OpenPencil", "openpencil"),
  openbot: app("OpenBot", "openbot"),
  "craft-agents": app("Craft Agents", "craft-agents", ["@craft-agentelectron"], ["Craft Agents"]),
  obsidian: app("Obsidian", "obsidian"),
  "tuanjie-cowork": app("Tuanjie Cowork", "cowork", [], ["cowork"]),
  newmax: app("NewMax", "newmax"),
  popagent: app("PopAgent", "popagent"),
  "pi-desktop": app("PI-Desktop", "pi-desktop"),
  liveagent: app("LiveAgent", "liveagent"),
  raycast: app("Raycast", "raycast"),
  tinycast: app("Tinycast", "tinycast"),
  wox: app("Wox", "wox"),
  juggler: app("Juggler", "juggler"),
  "nextai-translator": app("NextAI Translator", "nextai-translator", ["OpenAI Translator"]),
  deeptutor: app("Open DeepTutor", "open-deeptutor"),
  kirocrew: app("KiroCrew", "kirocrew", ["Kiro Crew"]),
  t3code: app("T3 Code", "t3", ["T3 Code (Beta)", "T3 Code (Nightly)", "T3 Code (Alpha)"]),
  orca: app("Orca", "orca"),
  openmausbot: app("OpenMausBot", "openmausbot"),
  kun: app("Kun", "kun"),
  "nowledge-mem": app("Nowledge Mem", "nowledge-mem"),
  hanako: app("HanaAgent", "hanaagent", ["OpenHanako"]),
  alma: app("Alma", "alma"),
  cindy: app("Cindy", "cindy"),
  aionui: app("AionUi", "aionui"),
  cherrystudio: app("Cherry Studio", "cherry-studio"),
  lody: app("Lody", "lody", ["Lody OSS", "Lody Nightly"])
};

function executable(file: string) {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch { return false; }
}

function dirs(path: string) {
  try { return readdirSync(path, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort().reverse(); }
  catch { return []; }
}

function macExecutable(bundle: string) {
  if (!existsSync(bundle)) return;
  const contents = join(bundle, "Contents");
  const dir = join(contents, "MacOS");
  const plist = join(contents, "Info.plist");
  if (existsSync(plist)) {
    const info = spawnSync("/usr/bin/plutil", ["-extract", "CFBundleExecutable", "raw", "-o", "-", plist],
      { encoding: "utf8", timeout: 1500, windowsHide: true });
    const name = info.stdout?.trim();
    if (info.status === 0 && name && basename(name) === name && executable(join(dir, name))) return join(dir, name);
  }
  for (const name of [basename(bundle, ".app"), "Electron"]) {
    if (executable(join(dir, name))) return join(dir, name);
  }
}

function* onPath(names: string[], p: Paths, customPath?: string) {
  const folders = [...(customPath || p.env.PATH || "").split(delimiter), p.h(".local", "bin"), p.h(".bun", "bin"),
    p.h(".cargo", "bin"), p.h("bin"), ...(p.win ? [p.app("npm")] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/snap/bin"])];
  for (const dir of new Set(folders.filter(isAbsolute))) {
    for (const name of names) {
      for (const suffix of p.win && !/\.(exe|cmd|bat)$/i.test(name) ? [".exe", ".cmd", ".bat"] : [""]) {
        const file = join(dir, name + suffix);
        if (executable(file)) yield file;
      }
    }
  }
}

function* desktopExecutables(spec: DesktopTarget, p: Paths) {
  if (p.mac) {
    for (const root of [p.h("Applications"), "/Applications", p.h("Applications", "JetBrains Toolbox"), "/Applications/JetBrains Toolbox"]) {
      for (const name of spec.names) {
        const exe = macExecutable(join(root, name + ".app"));
        if (exe) yield exe;
      }
    }
  } else if (p.win) {
    const exeNames = (spec.windows ?? spec.names).map(name => name + ".exe");
    if (spec === jetBrains) {
      for (const root of [join(p.local, "Programs"), join(p.env.ProgramFiles || "C:\\Program Files", "JetBrains")]) {
        for (const folder of dirs(root).filter(name => spec.names.some(prefix => name.startsWith(prefix)))) {
          for (const exe of exeNames) {
            const file = join(root, folder, "bin", exe);
            if (executable(file)) yield file;
          }
        }
      }
    }
    const options = { appDirs: spec.names, exeNames, packageKeywords: spec.names, vendorDirs: ["JetBrains", "Microsoft"], whereNames: exeNames };
    for (const candidate of windowsDesktopAppCandidates(options)) {
      const exe = normalizeWindowsDesktopAppCandidate(candidate, options);
      if (exe) yield exe;
    }
  } else {
    for (const root of ["/opt", "/usr/share", p.h(".local", "share")]) {
      for (const name of [...spec.names, ...spec.commands]) {
        for (const command of spec.commands) {
          for (const file of [join(root, name, command), join(root, name, "bin", command + ".sh")]) {
            if (executable(file)) yield file;
          }
        }
      }
    }
  }
  yield* onPath(spec.commands, p);
}

// Standard Cursor shares the product's install directory, but cannot use
// the private inference endpoint. Never silently fall back to it.
function privateCursor(file: string) {
  const dir = dirname(file);
  for (const base of [join(dir, "..", "Resources"), join(dir, "resources"), join(dir, "..", "resources")]) {
    try {
      const product = JSON.parse(readFileSync(join(base, "app", "product.json"), "utf8"));
      if (product.nameShort === "Cursor Private Inference") return true;
    } catch { /* Not a Cursor install. */ }
  }
  return false;
}

export function managedExecutable(agent: ManagedAgent, profile: Pick<ProfileConfig, "appPath" | "env">, p = clientPaths()) {
  const client = catalogClient(agent)!;
  const key = catalogBinaryKey(agent);
  const override = (client.surface === "app" ? profile.appPath?.trim() : "") || profile.env?.[key]?.trim() || p.env[key]?.trim();
  if (override) {
    const path = override.startsWith("~/") ? p.h(override.slice(2)) : override;
    const file = p.mac && path.endsWith(".app") ? macExecutable(resolve(path))
      : isAbsolute(path) ? path : onPath([path], p, profile.env?.PATH).next().value;
    if (file && executable(file) && (agent !== "cursor-local" || privateCursor(file))) return file;
    throw new Error(client.name + " could not be started. Check " + (profile.appPath ? "the app path" : key) + ".");
  }
  if (client.surface === "cli") {
    const names = [client.command!];
    if (agent === "commandcode") names.push("commandcode", "cmdc");
    const command = onPath(names, p, profile.env?.PATH).next().value;
    if (command) return command;
    throw new Error(client.name + " was not found. Install " + client.command + " or set " + key + " in the profile.");
  }
  const target = desktopTargets[agent as ManagedApp];
  for (const file of desktopExecutables(target, p)) {
    if (agent !== "cursor-local" || privateCursor(file)) return file;
  }
  const name = target === jetBrains ? "a JetBrains IDE" : target === vscode ? "Visual Studio Code" : agentCatalog[agent].name;
  throw new Error("Could not find " + name + ". Install it or set the app path in the profile.");
}
