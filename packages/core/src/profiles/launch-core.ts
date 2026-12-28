import { protectedMacLaunch } from "../agents/catalog/managed/mac-private";
import { supportedProfileSurfaces, fixedProfileSurface } from "@miwu/core/contracts/app";
import { isCatalogAgent } from "@miwu/core/contracts/agent-catalog";
import { catalogLaunchPlan, catalogProfileDir } from "@miwu/core/agents/catalog/profile-config";
import path from "node:path";
import { antigravityLaunchPlan } from "@miwu/core/agents/antigravity/launch";
import type { AppConfig, ProfileConfig, ProfileOpenSurface } from "@miwu/core/contracts/app";
import { claudeCodeModelEnv as claudeCodeProfileModelEnv, claudeCodeUtcTimezoneEnvOverride } from "@miwu/core/agents/claude-code/environment";
import { claudeCodeConfigDirEnv } from "@miwu/core/agents/claude-code/config-home";
import { resolveKiloConfigFile as resolveKiloProfileConfigFile } from "@miwu/core/agents/kilo/profile-config";
import { resolveOpenCodeConfigFile as resolveOpenCodeProfileConfigFile } from "@miwu/core/agents/opencode/profile-config";
import { piWrapperFilename, resolvePiAgentDir, resolvePiSessionDir } from "@miwu/core/agents/pi/profile-config";
import { resolveZcodeConfigFile } from "@miwu/core/agents/zcode/profile-config";

export type ProfileLaunchPlan = {
  cwd?: string;
  bridge?: import("../agents/catalog/local-bridge").BridgeConfig;
  args: string[];
  command: string;
  env: Record<string, string>;
  profile: ProfileConfig;
  surface: ProfileOpenSurface;
};

export type ProfileLaunchSpawnCommand = {
  args: string[];
  command: string;
  windowsVerbatimArguments?: boolean;
};

export function findProfileForOpen(config: Pick<AppConfig, "profile">, profileRef: string): ProfileConfig {
  const needle = profileRef.trim();
  if (!needle) {
    throw new Error("Profile name is required.");
  }

  const profiles = config.profile.profiles.filter((profile) => profile.enabled);
  const exactId = profiles.find((profile) => profile.id === needle);
  if (exactId) {
    return exactId;
  }

  const normalizedNeedle = normalizeLookupValue(needle);
  const matches = profiles.filter((profile) =>
    normalizeLookupValue(profile.name) === normalizedNeedle ||
    normalizeLookupValue(profile.id) === normalizedNeedle ||
    sanitizePathSegment(profile.name) === normalizedNeedle ||
    sanitizePathSegment(profile.id) === normalizedNeedle
  );
  if (matches.length === 1) {
    return matches[0];
  }
  if (matches.length > 1) {
    throw new Error(`Profile "${needle}" is ambiguous. Use the profile ID instead.`);
  }
  throw new Error(`Profile "${needle}" was not found or is disabled.`);
}

export const profileOpenSurfaces = supportedProfileSurfaces;

export function resolveProfileOpenSurface(profile: ProfileConfig, surface?: ProfileOpenSurface): ProfileOpenSurface {
  const surfaces = profileOpenSurfaces(profile);
  if (surface) {
    if (!surfaces.includes(surface)) {
      throw new Error(`${profile.name || profile.id} does not support ${surface.toUpperCase()} opening.`);
    }
    return surface;
  }
  return surfaces[0];
}

export function defaultProfileOpenSurface(profile: Pick<ProfileConfig, "agent" | "surface">): ProfileOpenSurface {
  if (profile.agent === "antigravity" && profile.surface === "app") return "app";
  return fixedProfileSurface(profile.agent) ?? "cli";
}

export function shouldAutoStartProfileGateway(
  profile: Pick<ProfileConfig, "agent">,
  surface: ProfileOpenSurface
): boolean {
  return (isCatalogAgent(profile.agent) || profile.agent === "antigravity" || profile.agent === "grok" || profile.agent === "kimi" || profile.agent === "pi") && surface === "cli";
}

export function profileOpenCommand(
  profile: ProfileConfig,
  surface: ProfileOpenSurface = defaultProfileOpenSurface(profile),
  command = "miwu",
  profileRef = profile.name?.trim() || profile.id
): string {
  const quote = process.platform === "win32" ? windowsCommandQuote : shellQuote;
  const parts = [quote(command), quote(profileRef)];
  if (surface === "app") {
    parts.push(surface);
  }
  return parts.join(" ");
}

// Apply the OS guard at execution, after the private home has been checked
// and created. Keep the original executable for process detection.
export function guardPrivateLaunch(plan: ProfileLaunchPlan): ProfileLaunchPlan {
  const { agent, scope } = plan.profile;
  if (scope === "global" || (agent !== "antigravity" && agent !== "claude-science")) return plan;
  if (!plan.env.HOME) throw new Error("Missing isolated client directory.");
  return { ...plan, ...protectedMacLaunch(agent, plan.command, plan.args, plan.env.HOME) };
}

export function buildProfileLaunchPlan(
  configDir: string,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[] = [],
  gatewayConfig?: AppConfig
): ProfileLaunchPlan {
  const resolvedSurface = resolveProfileOpenSurface(profile, surface);
  if (isCatalogAgent(profile.agent)) {
    return catalogLaunchPlan(configDir, profile, extraArgs, gatewayConfig);
  }
  if (profile.agent === "antigravity") {
    if (!gatewayConfig) throw new Error("Antigravity requires a running miwu gateway.");
    return antigravityLaunchPlan(gatewayConfig, profile, resolvedSurface, extraArgs, catalogProfileDir(configDir, profile));
  }
  if (profile.agent === "claude-design") {
    throw new Error("Claude Design profiles can only be opened from miwu Desktop.");
  }
  if (profile.scope === "global" && ["grok", "kimi", "pi"].includes(profile.agent)) {
    const command = profile.env?.["MIWU_" + profile.agent.toUpperCase() + "_BIN"]?.trim() || profile.agent;
    return { command, args: extraArgs, env: { ...profile.env, MIWU_PROFILE_SURFACE: "cli" }, profile, surface: resolvedSurface };
  }
  if (profile.agent === "grok") {
    return buildGrokLaunchPlan(configDir, profile, resolvedSurface, extraArgs);
  }
  if (profile.agent === "kimi") {
    return buildKimiLaunchPlan(configDir, profile, resolvedSurface, extraArgs);
  }
  if (profile.agent === "pi") {
    return buildPiLaunchPlan(configDir, profile, resolvedSurface, extraArgs);
  }
  if (profile.agent === "opencode") {
    return buildOpenCodeLaunchPlan(configDir, profile, resolvedSurface, extraArgs);
  }
  if (profile.agent === "kilo") {
    return buildKiloLaunchPlan(configDir, profile, resolvedSurface, extraArgs);
  }
  if (isCodexCompatibleAgent(profile.agent)) {
    return buildCodexLaunchPlan(configDir, profile, resolvedSurface, extraArgs);
  }
  return buildClaudeCodeLaunchPlan(configDir, profile, resolvedSurface, extraArgs);
}

function buildOpenCodeLaunchPlan(
  configDir: string,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[]
): ProfileLaunchPlan {
  if (surface !== "cli") {
    throw new Error("OpenCode App profiles must be opened through miwu Desktop.");
  }
  return {
    args: extraArgs,
    command: path.join(configDir, "bin", openCodeWrapperFilename(profile)),
    env: {
      MIWU_PROFILE_SURFACE: "cli",
      OPENCODE_CONFIG: resolveOpenCodeProfileConfigFile(configDir, profile)
    },
    profile,
    surface
  };
}

function buildKiloLaunchPlan(
  configDir: string,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[]
): ProfileLaunchPlan {
  if (surface !== "cli") {
    throw new Error("Kilo CLI profiles only support CLI opening.");
  }
  return {
    args: extraArgs,
    command: path.join(configDir, "bin", kiloWrapperFilename(profile)),
    env: {
      MIWU_PROFILE_SURFACE: "cli",
      KILO_CONFIG: resolveKiloProfileConfigFile(configDir, profile)
    },
    profile,
    surface
  };
}

function buildGrokLaunchPlan(
  configDir: string,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[]
): ProfileLaunchPlan {
  if (surface !== "cli") {
    throw new Error("Grok CLI profiles only support CLI opening.");
  }
  return {
    args: extraArgs,
    command: path.join(configDir, "bin", grokWrapperFilename(profile)),
    env: {
      MIWU_PROFILE_SURFACE: "cli"
    },
    profile,
    surface
  };
}

function buildKimiLaunchPlan(
  configDir: string,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[]
): ProfileLaunchPlan {
  if (surface !== "cli") {
    throw new Error("Kimi CLI profiles only support CLI opening.");
  }
  return {
    args: extraArgs,
    command: path.join(configDir, "bin", kimiWrapperFilename(profile)),
    env: {
      MIWU_PROFILE_SURFACE: "cli"
    },
    profile,
    surface
  };
}

function buildPiLaunchPlan(
  configDir: string,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[]
): ProfileLaunchPlan {
  if (surface !== "cli") {
    throw new Error("Pi profiles only support CLI opening.");
  }
  return {
    args: extraArgs,
    command: path.join(configDir, "bin", piWrapperFilename(profile)),
    env: {
      MIWU_PROFILE_SURFACE: "cli",
      PI_CODING_AGENT_DIR: resolvePiAgentDir(configDir, profile),
      PI_CODING_AGENT_SESSION_DIR: resolvePiSessionDir(configDir, profile)
    },
    profile,
    surface
  };
}

export function profileLaunchSpawnCommand(plan: Pick<ProfileLaunchPlan, "args" | "command">): ProfileLaunchSpawnCommand {
  if (!isWindowsCommandScript(plan.command)) {
    return {
      args: plan.args,
      command: plan.command
    };
  }
  let cmdLine = `"${plan.command}"`;
  if (plan.args && plan.args.length > 0) {
    cmdLine += " " + plan.args.join(" ");
  }
  return {
    args: ["/d", "/v:off", "/c", cmdLine],
    command: process.env.ComSpec || process.env.COMSPEC || "cmd.exe",
    windowsVerbatimArguments: true
  };
}

export function miwuManagedProfileDir(configDir: string, profile: ProfileConfig): string {
  const slug = sanitizePathSegment(profile.id || profile.name || profile.agent);
  const baseDir = path.join(configDir, "profiles", slug || "profile");
  return profile.scope === "custom" ? path.join(baseDir, "custom") : baseDir;
}

export function resolveClaudeCodeSettingsFile(configDir: string, profile: ProfileConfig): string {
  if (profile.agent === "claude-desktop") return path.join(catalogProfileDir(configDir, profile), "settings.json");
  if (isGeneratedProfileScope(profile.scope)) {
    return path.join(miwuManagedProfileDir(configDir, profile), "claude", "settings.json");
  }
  return resolveUserPath(profile.settingsFile || "~/.claude/settings.json");
}

export function resolveCodexConfigFile(configDir: string, profile: ProfileConfig): string {
  if (profile.agent === "zcode") {
    return profile.scope === "miwu"
      ? path.join(miwuManagedProfileDir(configDir, profile), "zcode", "cli", "config.json")
      : resolveZcodeConfigFile(profile);
  }
  if (isGeneratedProfileScope(profile.scope)) {
    return path.join(miwuManagedProfileDir(configDir, profile), codexConfigSubdir(profile.agent), "config.toml");
  }
  const codexHome = profile.codexHome?.trim();
  if (codexHome) {
    return path.join(resolveUserPath(codexHome), "config.toml");
  }
  return resolveUserPath(profile.configFile || defaultCodexConfigFile(profile.agent));
}

export function resolveOpenCodeConfigFile(configDir: string, profile: ProfileConfig): string {
  return resolveOpenCodeProfileConfigFile(configDir, profile);
}

export function resolveKiloConfigFile(configDir: string, profile: ProfileConfig): string {
  return resolveKiloProfileConfigFile(configDir, profile);
}

function buildCodexLaunchPlan(
  configDir: string,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[]
): ProfileLaunchPlan {
  const providerId = sanitizeCodexProviderId(profile.providerId || "") || "miwu";
  const launcher = path.join(configDir, "bin", codexMiddlewareFilename(profile, providerId));
  return {
    args: surface === "app" && extraArgs.length === 0 ? ["app"] : extraArgs,
    command: launcher,
    env: {
      // A desktop app starts before its CLI middleware. Give it the public profile variables too.
      ...(surface === "app" ? Object.fromEntries(Object.entries(profile.env ?? {}).filter(([key]) =>
        /^[a-z_][a-z0-9_]*$/i.test(key) && !/^(MIWU|CODEXL|ELECTRON|NODE)_/i.test(key))) : {}),
      MIWU_PROFILE_SURFACE: surface
    },
    profile,
    surface
  };
}

function buildClaudeCodeLaunchPlan(
  configDir: string,
  profile: ProfileConfig,
  surface: ProfileOpenSurface,
  extraArgs: string[]
): ProfileLaunchPlan {
  if (surface === "app") {
    throw new Error("Claude App opening is available from the miwu desktop app.");
  }
  const settingsFile = resolveClaudeCodeSettingsFile(configDir, profile);
  const launcher = path.join(configDir, "bin", claudeCodeWrapperFilename(profile));
  return {
    args: extraArgs,
    command: launcher,
    env: {
      ...claudeCodeConfigDirEnv(path.dirname(settingsFile), homeDir()),
      MIWU_PROFILE_SURFACE: surface,
      ...claudeCodeProfileModelEnv(profile),
      ...claudeCodeUtcTimezoneEnvOverride()
    },
    profile,
    surface
  };
}

function isCodexCompatibleAgent(agent: ProfileConfig["agent"]): boolean {
  return agent === "codex" || agent === "workbuddy" || agent === "zcode";
}

function defaultCodexConfigFile(agent: ProfileConfig["agent"]): string {
  return agent === "zcode"
    ? "~/.zcode/cli/config.json"
    : agent === "workbuddy"
      ? "~/.workbuddy/config.toml"
    : agent === "pi"
      ? "~/.pi/agent"
      : agent === "claude-design"
        ? "~/.miwu/claude-design"
        : "~/.codex/config.toml";
}

function codexConfigSubdir(agent: ProfileConfig["agent"]): string {
  return agent === "zcode" ? "zcode" : agent === "workbuddy" ? "workbuddy" : "codex";
}

function claudeCodeWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizePathSegment(profile.id || profile.name || profile.agent) || "claude-code";
  return process.platform === "win32"
    ? `miwu-claude-code-wrapper-${slug}.cmd`
    : `miwu-claude-code-wrapper-${slug}`;
}

function grokWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizePathSegment(profile.id || profile.name || profile.agent) || "grok";
  return process.platform === "win32"
    ? `miwu-grok-cli-wrapper-${slug}.cmd`
    : `miwu-grok-cli-wrapper-${slug}`;
}

function kimiWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizePathSegment(profile.id || profile.name || profile.agent) || "kimi";
  return process.platform === "win32"
    ? `miwu-kimi-cli-wrapper-${slug}.cmd`
    : `miwu-kimi-cli-wrapper-${slug}`;
}

function openCodeWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizePathSegment(profile.id || profile.name || profile.agent) || "opencode";
  return process.platform === "win32"
    ? `miwu-opencode-wrapper-${slug}.cmd`
    : `miwu-opencode-wrapper-${slug}`;
}

function kiloWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizePathSegment(profile.id || profile.name || profile.agent) || "kilo";
  return process.platform === "win32"
    ? `miwu-kilo-wrapper-${slug}.cmd`
    : `miwu-kilo-wrapper-${slug}`;
}

function codexMiddlewareFilename(profile: ProfileConfig, providerId: string): string {
  const slug = sanitizeCodexProviderId(profile.id || profile.name || providerId) || "codex";
  return process.platform === "win32"
    ? `miwu-codex-cli-stdio-${slug}.cmd`
    : `miwu-codex-cli-stdio-${slug}`;
}

function isGeneratedProfileScope(value: ProfileConfig["scope"]): boolean {
  return value === "miwu" || value === "custom";
}

function resolveUserPath(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "~") {
    return homeDir();
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(homeDir(), trimmed.slice(2));
  }
  return path.resolve(trimmed || ".");
}

function homeDir(): string {
  return process.env.HOME || process.env.USERPROFILE || ".";
}

function sanitizeCodexProviderId(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
}

function sanitizePathSegment(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
}

function normalizeLookupValue(value: string): string {
  return value.trim().toLowerCase();
}

function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:-]+$/.test(value)
    ? value
    : `'${value.replace(/'/g, "'\\''")}'`;
}

function windowsCommandQuote(value: string): string {
  const normalized = value.replace(/\r?\n/g, " ");
  return /^[A-Za-z0-9_.:/\\-]+$/.test(normalized)
    ? normalized
    : `"${normalized.replace(/"/g, '\\"')}"`;
}

function isWindowsCommandScript(command: string): boolean {
  return process.platform === "win32" && /\.(?:bat|cmd)$/i.test(path.basename(command));
}
