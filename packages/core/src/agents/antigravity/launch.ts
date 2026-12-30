import os from "node:os";
import path from "node:path";
import { availableGatewayModelIds, type AppConfig, type ProfileConfig, type ProfileOpenSurface } from "@miwu/core/contracts/app";
import { endpoint } from "@miwu/core/gateway/core-runtime/supervisor";
import { expandHome, isFile, findInstalledAntigravityAppExecutable } from "./app-discovery";
export { findInstalledAntigravityAppExecutable } from "./app-discovery";
import { profileAllowedModels } from "@miwu/core/profiles/model-allowlist";
import type { ProfileLaunchPlan } from "@miwu/core/profiles/launch-core";
import { normalizeRouteSelector } from "@miwu/core/routing/model-registry";

function cliExecutable(profile: ProfileConfig): string {
  const override = profile.env?.MIWU_AGY_BIN?.trim() || process.env.MIWU_AGY_BIN?.trim();
  if (override) return expandHome(override);
  // Desktop launches on macOS may not inherit the shell's ~/.local/bin.
  const name = process.platform === "win32" ? "agy.exe" : "agy";
  const dirs = [...(profile.env?.PATH || process.env.PATH || "").split(path.delimiter), path.join(os.homedir(), ".local", "bin")];
  const file = dirs.filter(Boolean).map(dir => path.join(dir, name)).find(isFile);
  if (!file) throw new Error("Antigravity CLI was not found. Install agy or set MIWU_AGY_BIN in the profile.");
  return file;
}

export function antigravityGatewayEnv(config: AppConfig, profile: ProfileConfig, token: string): Record<string, string> {
  const url = endpoint(config.gateway.host, config.gateway.port);
  const host = new URL(url).hostname;
  if (host !== "localhost" && host !== "[::1]" && !/^127(?:\.\d{1,3}){3}$/.test(host)) {
    throw new Error("Antigravity requires a loopback address for an HTTP gateway. Bind miwu to 127.0.0.1 or all interfaces.");
  }
  if (!token.trim()) throw new Error("Antigravity requires a miwu profile API key.");
  const allowed = profileAllowedModels(profile) ?? availableGatewayModelIds(config);
  const preferred = allowed.find(model => model.startsWith(`${config.preferredProvider}/`));
  const selected = normalizeRouteSelector(profile.model) || preferred || allowed[0];
  if (!selected) throw new Error("Antigravity requires at least one configured model.");
  const models = [...new Set([selected, ...allowed])];
  if (models.some(model => /[,\r\n]/.test(model))) {
    throw new Error("Antigravity model IDs cannot contain commas or line breaks.");
  }
  function tierModel(key: string): string {
    const override = profile.env?.[key]?.trim();
    if (!override) return selected;
    const model = normalizeRouteSelector(override);
    if (!model || !models.includes(model)) throw new Error(key + " must name a model allowed by this profile.");
    return model;
  }
  // agy appends /v1/chat/completions. Pin background requests to an allowed
  // model too, so utility tasks never fall back to an unconfigured Google ID.
  return {
    AGY_LLM_GATEWAY_URL: url,
    AGY_LLM_GATEWAY_API_KEY: token,
    AGY_LLM_GATEWAY_WIRE_PROTOCOL: "openai",
    AGY_LLM_GATEWAY_HEADERS: JSON.stringify({ "x-miwu-client": "antigravity", "x-miwu-profile": profile.id }),
    AGY_LLM_GATEWAY_MODELS: models.join(","),
    AGY_LLM_GATEWAY_TIER_PRO: tierModel("AGY_LLM_GATEWAY_TIER_PRO"),
    AGY_LLM_GATEWAY_TIER_FLASH: tierModel("AGY_LLM_GATEWAY_TIER_FLASH"),
    AGY_LLM_GATEWAY_TIER_FLASH_LITE: tierModel("AGY_LLM_GATEWAY_TIER_FLASH_LITE")
  };
}

export function antigravityLaunchPlan(
  config: AppConfig,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[],
  home: string
): ProfileLaunchPlan {
  const isolated = profile.scope !== "global";
  const env = {
    ...profile.env,
    ...(isolated && { HOME: home, USERPROFILE: home, CFFIXED_USER_HOME: home,
      XDG_CONFIG_HOME: path.join(home, ".config"), APPDATA: path.join(home, "roaming"),
      LOCALAPPDATA: path.join(home, "local"), GEMINI_CLI_HOME: home }),
    ...antigravityGatewayEnv(config, profile, config.APIKEY),
    MIWU_PROFILE_SURFACE: surface
  };
  if (surface === "app") {
    if (extraArgs.length) throw new Error("Antigravity App profiles do not support agent arguments.");
    const command = findInstalledAntigravityAppExecutable(profile.appPath);
    if (!command) throw new Error("Antigravity App was not found. Install it or set APP_PATH in the profile.");
    return { args: isolated ? ["--user-data-dir=" + path.join(home, "app")] : [], command, env, profile, surface };
  }

  // A shared agy server can retain a different profile's gateway and token.
  if (extraArgs.some(arg => /^--(?:server(?:=true)?|no-server=false)$/.test(arg))) {
    throw new Error("Antigravity profiles cannot attach to a shared agy server.");
  }
  const args = extraArgs.includes("--no-server") ? [] : ["--no-server"];
  const model = normalizeRouteSelector(profile.model);
  if (model && !extraArgs.some(arg => /^--model(?:=|$)/.test(arg))) args.push("--model", model);
  return { args: [...args, ...extraArgs], command: cliExecutable(profile), env, profile, surface };
}
