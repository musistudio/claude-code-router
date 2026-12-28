import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

export const restaiBinaryName = process.platform === "win32" ? "miwu-restai.exe" : "miwu-restai";
const target = `${process.platform}-${process.arch}`;

// The npm package ships one host per target. Local builds, Electron and
// installed profile launchers keep a single host next to the JS bundle.
export function bundledRestaiPath(dir: string): string {
  const base = dir.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  const native = join(base, "native");
  return existsSync(native) ? join(native, target, restaiBinaryName) : join(base, restaiBinaryName);
}

export function resolveRestaiBinary(dir = __dirname): string {
  const override = process.env.MIWU_RESTAI_BIN?.trim();
  const binary = override ? resolve(override) : bundledRestaiPath(dir);
  if (!existsSync(binary)) {
    throw new Error(`Missing native RestAI host for ${target}: ${binary}. Run npm run build:restai or set MIWU_RESTAI_BIN.`);
  }
  return binary;
}
