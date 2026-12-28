import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const electronRoot = path.join(projectRoot, "packages", "electron");
export const trayGlassSource = path.join(electronRoot, "native", "tray-glass.m");
export const trayGlassOutput = path.join(electronRoot, "dist", "main", "tray-glass.node");

function resolveNodeIncludeDir() {
  const candidates = [
    process.env.MIWU_NODE_INCLUDE_DIR,
    path.resolve(path.dirname(process.execPath), "..", "include", "node"),
    "/opt/homebrew/include/node",
    "/usr/local/include/node"
  ].filter(Boolean);

  for (const dir of candidates) {
    if (existsSync(path.join(dir, "node_api.h"))) {
      return dir;
    }
  }
  return undefined;
}

function resolveMacOsSdkPath() {
  try {
    const sdk = execFileSync("xcrun", ["--show-sdk-path"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return sdk || undefined;
  } catch {
    return undefined;
  }
}

function resolveTargetArchFlags() {
  const requested = (process.env.MIWU_MACOS_NATIVE_ARCH || process.arch).trim();
  if (requested === "universal") {
    return ["-arch", "arm64", "-arch", "x86_64"];
  }
  if (requested === "x64" || requested === "x86_64") {
    return ["-arch", "x86_64"];
  }
  return ["-arch", "arm64"];
}

export function buildTrayGlassAddon({ force = false } = {}) {
  if (process.platform !== "darwin") {
    return { built: false, reason: "non-darwin" };
  }
  if (!existsSync(trayGlassSource)) {
    return { built: false, reason: "missing-source" };
  }
  if (!force && existsSync(trayGlassOutput)) {
    const srcMtime = statSync(trayGlassSource).mtimeMs;
    const outMtime = statSync(trayGlassOutput).mtimeMs;
    if (outMtime >= srcMtime) {
      return { built: false, output: trayGlassOutput, reason: "up-to-date" };
    }
  }

  const nodeIncludeDir = resolveNodeIncludeDir();
  if (!nodeIncludeDir) {
    console.warn("[tray-glass] Node N-API headers (node_api.h) not found; skipping native Liquid Glass addon.");
    return { built: false, reason: "missing-headers" };
  }

  const sdkPath = resolveMacOsSdkPath();
  mkdirSync(path.dirname(trayGlassOutput), { recursive: true });
  const args = [
    "-ObjC",
    "-fobjc-arc",
    "-O2",
    "-shared",
    "-undefined",
    "dynamic_lookup",
    "-mmacosx-version-min=13.0",
    ...resolveTargetArchFlags(),
    ...(sdkPath ? ["-isysroot", sdkPath] : []),
    `-I${nodeIncludeDir}`,
    "-framework",
    "Cocoa",
    "-framework",
    "QuartzCore",
    trayGlassSource,
    "-o",
    trayGlassOutput
  ];

  execFileSync("clang", args, { cwd: projectRoot, stdio: "inherit" });
  return { built: true, output: trayGlassOutput };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = buildTrayGlassAddon({ force: process.argv.includes("--force") });
  console.log(`[tray-glass] ${result.built ? `built ${result.output}` : `skipped (${result.reason})`}`);
}
