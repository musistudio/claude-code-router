import path from "node:path";
import { resolveRuntimeAppPath } from "../../../runtime/app-paths";
import { readJson, record } from "./files";

export function clientPaths(home = resolveRuntimeAppPath("home"), platform: NodeJS.Platform = process.platform, env = process.env) {
  const h = (...parts: string[]) => path.join(home, ...parts);
  const from = (key: string, fallback: string) => {
    const v = env[key]?.trim();
    return v?.startsWith("~/") ? h(v.slice(2)) : v && path.isAbsolute(v) ? v : fallback;
  };
  const config = from("XDG_CONFIG_HOME", h(".config"));
  const data = from("XDG_DATA_HOME", h(".local", "share"));
  const win = platform === "win32";
  const mac = platform === "darwin";
  const app = (...parts: string[]) => path.join(mac ? h("Library", "Application Support")
    : win ? from("APPDATA", h("AppData", "Roaming")) : config, ...parts);
  const local = from("LOCALAPPDATA", h("AppData", "Local"));
  const pointer = (file: string, key: string, fallback: string) => {
    const value = record(readJson(file))[key];
    return typeof value === "string" && path.isAbsolute(value) ? value : fallback;
  };
  return { h, app, local, home, config, data, env, from, pointer, mac, win, platform };
}
export type Paths = ReturnType<typeof clientPaths>;
