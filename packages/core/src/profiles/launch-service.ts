import { guardPrivateLaunch } from "./launch-core";
import { checkPrivateMacClient, importDatabase, importIntoPrivateInstance, protectedMacLaunch } from "../agents/catalog/managed/mac-private";
import { catalogConnection } from "../agents/catalog/profile-config";
import { clientImportUrl } from "../contracts/agent-setup";
import { startClientBridge } from "@miwu/core/agents/catalog/local-bridge";
import { isCatalogAgent, isManagedAgent, type ManagedAgent } from "@miwu/core/contracts/agent-catalog";
import { cliCommandGroups } from "@miwu/core/contracts/management";
import { launchProfileTerminal } from "./terminal";
import { distribution } from "@miwu/core/runtime/distribution";
import { bundledRestaiPath, restaiBinaryName } from "@miwu/core/runtime/restai-binary";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertAvailableGatewayModels, type AppConfig, type ProfileConfig, type ProfileOpenCommandResult, type ProfileOpenRequest, type ProfileOpenResult, type ProfileRuntimeEntry, type ProfileRuntimeStatus, type ProfileStopResult } from "@miwu/core/contracts/app";
import { botGatewayProfileEnv } from "@miwu/core/agents/bot-gateway/env";
import { applyClaudeAppGatewayConfig, readClaudeAppGatewayApiKeyCandidates } from "@miwu/core/agents/claude-app/gateway-service";
import { launchClaudeAppProfile, resolveClaudeAppProfileUserDataDir } from "@miwu/core/agents/claude-app/launch";
import { resolveClaudeCodeGatewayAuthMode } from "@miwu/core/agents/claude-code/auth-mode";
import { claudeCodeUtcTimezoneEnvOverride } from "@miwu/core/agents/claude-code/environment";
import { codexAppProfileUserDataDir, codexDesktopAppName, launchCodexAppProfile, launchWorkbuddyAppProfile, launchZcodeAppProfile, prepareCodexAppNetResponder, refreshCodexCompatibleAppProfileFiles, workbuddyDesktopAppName } from "@miwu/core/agents/codex/app-launch";
import { CodexAppMediaPreviewBridge, shouldEnableCodexMediaPreviewBridge } from "@miwu/core/agents/codex/media-preview-bridge";
import { CodexAppUsageBridge } from "@miwu/core/agents/codex/app-usage-bridge";
import { findRunningOpenCodeAppPid, launchOpenCodeAppProfile, openCodeAppLaunchSignature } from "@miwu/core/agents/opencode/app-launch";
import { writeOpenCodeGatewayConfig } from "@miwu/core/agents/opencode/profile-config";
import { codexCliMiddlewareRuntimeScript } from "@miwu/core/agents/codex/cli-middleware-runtime";
import { APP_STORAGE_NAME, CONFIGDIR } from "@miwu/core/config/constants";
import { endpoint } from "@miwu/core/gateway/core-runtime/supervisor";
import { gatewayService } from "@miwu/core/gateway/service";
import { TOOL_HUB_MCP_RUNTIME_FILE_NAME } from "@miwu/core/mcp/toolhub-config";
import { mediaToolsGatewayEndpoint } from "@miwu/core/mcp/grok-media-config";
import { buildProfileLaunchPlan, findProfileForOpen, profileLaunchSpawnCommand, profileOpenCommand, profileOpenSurfaces, resolveClaudeCodeSettingsFile, resolveProfileOpenSurface, type ProfileLaunchPlan } from "@miwu/core/profiles/launch-core";
import { profileApiKeyId } from "@miwu/core/profiles/api-key";
import { prepareProfileLaunch, cleanupGeneratedBinBackups, prepareManagedProfile, ensureToolHubMcpRuntimeFile } from "@miwu/core/profiles/service";
import { isDesktopAppRuntime } from "@miwu/core/runtime/desktop-app";
import { findRunningDesktopAppPid } from "@miwu/core/platform/desktop-app-process";
import { windowsEnvironmentChangedPowerShellLines, windowsSystemCommand } from "@miwu/core/platform/windows-system";

// Keep the original shell block delimiters so updates replace existing entries.
const pathLabel = distribution ? APP_STORAGE_NAME : "miwu";
const miwuPathBlockStart = "# >>> " + pathLabel + " CLI >>>";
const miwuPathBlockEnd = "# <<< " + pathLabel + " CLI <<<";
export const desktopCliCommandName = distribution?.cliCommand ?? "miwu-app";
const desktopCliRuntimeFileName = "miwu-cli.js";
const desktopCliCommandNameEnv = "MIWU_CLI_COMMAND_NAME";
export const MIWU_CLI_COMPANION_RUNTIME_FILE_NAMES = [
  "browser-web-search-proxy-mcp.js",
  restaiBinaryName,
  "RESTAI-LICENSE",
  "fusion-tool-fallback-mcp.js",
  "fusion-vision-mcp.js",
  "media-tools-proxy-mcp.js",
  "query-worker.js",
  "local-agent-auth-provider-hook.js",
  "request-log-worker.js",
  "route-script-worker.js",
  "undici-proxy-agent.js",
  "upstream-header-sanitizer.js"
] as const;
let claudeAppBotWorker: ChildProcess | undefined;
let claudeAppBotWorkerProfileId: string | undefined;
let claudeAppBotWorkerStateDir: string | undefined;
let openCodeAppBotWorker: ChildProcess | undefined;
let openCodeAppBotWorkerProfileId: string | undefined;
let openCodeAppBotWorkerSignature: string | undefined;
let openCodeAppBotWorkerStateDir: string | undefined;
const codexAppBotWorkers = new Map<string, { agent: ProfileConfig["agent"]; child: ChildProcess; stateDir?: string }>();
const codexAppMediaPreviewBridges = new Map<string, { bridge: CodexAppMediaPreviewBridge; signature: string }>();
const codexAppUsageBridges = new Map<string, { bridge: CodexAppUsageBridge; userDataDir: string }>();

type ProfileOpenCommandOptions = {
  commandName?: string;
  ensureLauncher?: boolean;
};

export class ProfileGatewayUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileGatewayUnavailableError";
  }
}

export type MiwuCliLauncherPreparation = {
  binDir: string;
  persistentPathRequired: boolean;
};

type EnsureMiwuCliLauncherOptions = {
  preparation?: MiwuCliLauncherPreparation;
  persistPath?: boolean;
};

type ProfileAppLaunchResult = {
  child: ChildProcess;
  command: string;
  launchSignature?: string;
  pidIsLauncher?: boolean;
  pid?: number;
  userDataDir: string;
};

type RunningProfileApp = ProfileRuntimeEntry & {
  privateImportFingerprint?: string;
  child?: ChildProcess;
  command: string;
  launchSignature?: string;
  monitor?: NodeJS.Timeout;
  closeBridge?: () => void;
  pidIsLauncher?: boolean;
  spawnError?: string;
  stopRequested?: boolean;
  userDataDir: string;
};

process.once("exit", () => {
  stopClaudeAppBotWorker();
  stopOpenCodeAppBotWorker();
  stopCodexAppBotWorker();
  stopCodexAppMediaPreviewBridge();
  stopCodexAppUsageBridge();
});

export async function getProfileOpenCommand(config: AppConfig, request: ProfileOpenRequest, options: ProfileOpenCommandOptions = {}): Promise<ProfileOpenCommandResult> {
  assertAvailableGatewayModels(config);
  const profile = findProfileForOpen(config, request.profileId);
  if (!isManagedAgent(profile.agent)) await prepareProfileLaunch(config, profile);
  const surface = resolveProfileOpenSurface(profile, request.surface);
  if (profile.agent === "claude-design" && !isDesktopAppRuntime()) {
    throw new Error("Claude Design profiles can only be opened from miwu Desktop.");
  }
  if (options.ensureLauncher) {
    ensureMiwuCliLauncher(config);
  }
  return {
    command: profileOpenCommand(profile, surface, options.commandName ?? "miwu", commandProfileRef(config, profile)),
    profileId: profile.id,
    profileName: profile.name,
    surface
  };
}

export async function openProfileFromMiwu(config: AppConfig, request: ProfileOpenRequest): Promise<ProfileOpenResult> {
  assertAvailableGatewayModels(config);
  const profile = findProfileForOpen(config, request.profileId);
  const surface = resolveProfileOpenSurface(profile, request.surface);
  if (isManagedAgent(profile.agent)) {
    return openManagedProfile(config, profile, profile.agent, surface);
  }
  await prepareProfileLaunch(config, profile);
  if (profile.agent === "claude-design") {
    throw new Error("Claude Design profiles can only be opened from miwu Desktop.");
  }
  if ((profile.agent === "claude-code" || profile.agent === "claude-desktop") && surface === "app") {
    return openClaudeAppProfile(config, profile);
  }
  if ((profile.agent === "codex" || profile.agent === "workbuddy" || profile.agent === "zcode") && surface === "app") {
    return await openCodexAppProfile(config, profile);
  }
  if (profile.agent === "opencode" && surface === "app") {
    return await openOpenCodeAppProfile(config, profile);
  }
  const launchConfig = profile.agent === "antigravity" || isCatalogAgent(profile.agent) ? profileGatewayConfigFor(config, profile) : config;
  const plan = buildProfileLaunchPlan(CONFIGDIR, profile, surface, [], launchConfig);
  if (profile.agent === "antigravity" && surface === "app") {
    // Keep all active profile keys on the shared gateway. Only the child
    // process receives the selected profile's key.
    const status = await gatewayService.ensureStarted(config);
    if (status.state !== "running") throw new Error(status.lastError || "miwu gateway did not start.");
    return openAntigravityAppProfile(profile, plan);
  }
  if (path.isAbsolute(plan.command) && !existsSync(plan.command)) {
    throw new Error(`Profile launcher was not found: ${plan.command}. Re-save the profile and try again.`);
  }

  if (surface !== "cli") throw new Error("Unsupported App profile.");
  if (runningProfileApp(profile.id, surface) || startingCli.has(profile.id)) {
    throw new Error(`CLI already running for ${profile.name || profile.id}.`);
  }
  startingCli.add(profile.id);
  let bridge: Awaited<ReturnType<typeof startClientBridge>> | undefined;
  try {
    const status = await gatewayService.ensureStarted(config);
    if (status.state !== "running") throw new Error(status.lastError || "miwu gateway did not start.");
    if (plan.bridge) bridge = await startClientBridge(plan.bridge);
    const pid = await launchProfileTerminal({
      ...guardPrivateLaunch(plan),
      env: { ...plan.env, ...bridge?.env, ...botGatewayProfileEnv(config, profile, surface) }
    });
    await sleep(250);
    if (!isProcessAlive(pid)) throw new Error(`CLI exited while starting ${profile.name || profile.id}.`);
    const entry = registerExistingProfileApp(profile, surface, { command: plan.command, pid, userDataDir: "" });
    entry.closeBridge = bridge?.close;
    bridge = undefined;
  } finally {
    bridge?.close();
    startingCli.delete(profile.id);
  }

  return {
    message: `Opened ${profile.name || profile.id}.`,
    profileId: profile.id,
    profileName: profile.name,
    surface
  };
}

// Some clients create their database on first run, or only accept settings
// over a live local API. Others must read the complete config at startup.
const configureAfterStart = new Set<ManagedAgent>([
  "avibe", "hanako", "kun", "nowledge-mem", "shelley",
  "copilot-app", "newmax", "wox", "infinitary", "pi-desktop", "pi-roam",
  "aionui", "cherrystudio", "cindy"
]);
const startingManaged = new Map<ManagedAgent, Promise<ProfileOpenResult>>();

function openManagedProfile(config: AppConfig, profile: ProfileConfig, agent: ManagedAgent, surface: ProfileOpenRequest["surface"]) {
  const pending = startingManaged.get(agent);
  if (pending) return pending.then(result => {
    if (result.profileId !== profile.id) throw new Error("Another profile is starting for this client.");
    return result;
  });
  const task = launchManagedProfile(config, profile, agent, surface).finally(() => startingManaged.delete(agent));
  startingManaged.set(agent, task);
  return task;
}

async function launchManagedProfile(config: AppConfig, profile: ProfileConfig, agent: ManagedAgent, surface: ProfileOpenRequest["surface"]): Promise<ProfileOpenResult> {
  const install = await prepareManagedProfile(config, profile.id);
  const launchConfig = profileGatewayConfigFor(config, profile);
  const plan = buildProfileLaunchPlan(CONFIGDIR, profile, surface, [], launchConfig);
  if (profile.scope !== "global" && profile.scope !== "miwu") throw new Error("Choose a supported configuration scope before launching.");
  const privateData = profile.scope === "miwu" ? plan.env.HOME : undefined;
  const database = privateData && importDatabase(agent, privateData);
  const gateway = await gatewayService.ensureStarted(config);
  if (gateway.state !== "running") throw new Error(gateway.lastError || "miwu gateway did not start.");

  const name = profile.name || profile.id;
  const focus = (pid: number | undefined) => {
    if (surface === "app" && plan.command.includes(".app/Contents/MacOS/")) {
      activateProfileAppWindow({ pid, userDataDir: "" });
    }
  };
  const result = { profileId: profile.id, profileName: profile.name, surface };
  const existing = runningProfileApp(profile.id, surface);
  const launchSignature = JSON.stringify([agent, profile.scope, plan.command, privateData]);
  if (existing && surface === "app" && existing.launchSignature !== launchSignature) {
    throw new Error("Quit the running client before switching configuration scope or application.");
  }
  if (!existing && profile.scope === "miwu" && ["nextai-translator", "wox", "cindy", "nowledge-mem", "air", "air-ide", "copilot-jetbrains"].includes(agent) &&
      findRunningDesktopAppPid(plan.command)) {
    throw new Error("Quit " + name + " before opening a separate profile.");
  }
  if (!existing && privateData) await checkPrivateMacClient(agent, plan.command);
  let configured = await install();
  if (!configured.ok && (database || (privateData && agent === "nowledge-mem") || configured.launchBlocked || !configureAfterStart.has(agent))) throw new Error(configured.message);

  // A protocol import can itself open the app. Do not launch a second
  // instance or adopt a process started by the user as a stoppable child.
  const activePid = existing?.pid ?? (profile.scope === "global" && surface === "app" ? findRunningDesktopAppPid(plan.command) : undefined);
  if (activePid) {
    focus(activePid);
  } else if (surface === "cli") {
    const pid = await launchProfileTerminal({ ...plan, env: { ...plan.env, ...botGatewayProfileEnv(config, profile, surface) } });
    await sleep(250);
    if (isProcessAlive(pid)) {
      registerExistingProfileApp(profile, surface, { command: plan.command, pid, userDataDir: "" });
    } else if (agent !== "avibe") {
      throw new Error("CLI exited while starting " + name + ".");
    }
  } else {
    const env: NodeJS.ProcessEnv = { ...process.env, ...plan.env };
    delete env.ELECTRON_RUN_AS_NODE;
    if (privateData && agent === "nowledge-mem") {
      delete env.NMEM_API_URL;
      delete env.NMEM_API_KEY;
    }
    const launch = privateData ? protectedMacLaunch(agent, plan.command, plan.args, path.dirname(privateData)) : plan;
    const child = spawn(launch.command, launch.args, { detached: true, env, stdio: "ignore" });
    child.unref();
    const entry = registerProfileApp(profile, surface, { command: plan.command, child, pid: child.pid, launchSignature, userDataDir: database && privateData ? privateData : "" });
    if (await waitForStableProfileAppStart(entry, 4000, 500)) {
      focus(entry.pid);
    } else {
      cleanupProfileAppEntry(profileRuntimeKey(profile.id, surface), entry);
      // Some single-instance apps hand off to another process and exit.
      const pid = profile.scope === "global" && findRunningDesktopAppPid(plan.command);
      if (!pid) throw new Error("Failed to start " + name + ". " + (entry.spawnError || "Check the app path."));
      focus(pid);
    }
  }

  if (!configured.ok) {
    const deadline = Date.now() + 12_000;
    for (let delay = 200; !configured.ok && Date.now() < deadline; delay = Math.min(1500, delay * 2)) {
      await sleep(delay);
      configured = await install();
    }
    if (!configured.ok) throw new Error(name + " started, but miwu could not install the gateway settings. Retry automatic setup after initialization.");
  }
  if (database && privateData) {
    const entry = runningProfileApp(profile.id, surface);
    if (!entry?.child || !entry.pid || entry.userDataDir !== privateData || entry.agent !== agent) {
      throw new Error("A matching private process is required.");
    }
    const c = catalogConnection(config, profile, launchConfig.APIKEY);
    const url = clientImportUrl(agent, c.root, c.apiKey);
    if (!url) throw new Error("Missing private import.");
    const fingerprint = createHash("sha256").update(url).digest("hex");
    if (entry.privateImportFingerprint !== fingerprint) {
      await importIntoPrivateInstance(privateData, database, entry.pid,
        () => entry.child?.exitCode === null && entry.child.signalCode === null && runningProfileApp(profile.id, surface) === entry, url);
      entry.privateImportFingerprint = fingerprint;
    }
  }
  const message = configured.awaitingApproval ? "Opened " + name + ". Waiting for approval in the client."
    : activePid ? name + " is already running." : "Opened " + name + ".";
  return { ...result, message };
}

async function openAntigravityAppProfile(profile: ProfileConfig, plan: ProfileLaunchPlan): Promise<ProfileOpenResult> {
  const launchSignature = createHash("sha256").update(JSON.stringify([plan.command, plan.env])).digest("hex");
  const result = { profileId: profile.id, profileName: profile.name, surface: "app" as const };
  const existing = runningProfileApp(profile.id, "app");
  if (existing?.launchSignature === launchSignature) {
    activateProfileAppWindow(existing);
    return { ...result, message: `Antigravity App is already running with ${profile.name}.` };
  }
  // Electron would otherwise forward the open request to the old process,
  // retaining its old gateway credentials and model list.
  if (existing || runningProfileAppForAgent("antigravity", "app") || findRunningDesktopAppPid(plan.command)) {
    throw new Error("Quit the running Antigravity App before opening this profile.");
  }

  const env: NodeJS.ProcessEnv = { ...process.env, ...plan.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = guardPrivateLaunch(plan);
  const child = spawn(launch.command, launch.args, { detached: true, env, stdio: "ignore" });
  child.unref();
  const entry = registerProfileApp(profile, "app", {
    child, command: plan.command, launchSignature, pid: child.pid, userDataDir: ""
  });
  if (!await waitForStableProfileAppStart(entry, 12000, 1000)) {
    cleanupProfileAppEntry(profileRuntimeKey(profile.id, "app"), entry);
    throw new Error(`Failed to open Antigravity App. ${entry.spawnError || "Quit any running instance and try again."}`);
  }
  activateProfileAppWindow(entry);
  return { ...result, message: `Opened Antigravity App with ${profile.name}.` };
}

async function openOpenCodeAppProfile(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>): Promise<ProfileOpenResult> {
  const appName = "OpenCode App";
  const profileGatewayConfig = await ensureProfileGateway(config, profile, appName);
  const configResult = writeOpenCodeGatewayConfig(
    CONFIGDIR,
    profileGatewayConfig,
    profile,
    profileGatewayConfig.APIKEY,
    { backup: false }
  );
  const botEnv = botGatewayProfileEnv(profileGatewayConfig, profile, "app");
  const launchSignature = openCodeAppLaunchSignature(profile, configResult.file, configResult.inlineConfig, botEnv);
  const existing = runningProfileApp(profile.id, "app");
  if (existing) {
    if (existing.launchSignature === launchSignature) {
      startOpenCodeAppBotWorker(
        profileGatewayConfig,
        profile,
        configResult.file,
        configResult.inlineConfig,
        launchSignature
      );
      activateProfileAppWindow(existing);
      return {
        message: `${appName} is already running with ${profile.name || profile.id}.`,
        profileId: profile.id,
        profileName: profile.name,
        surface: "app"
      };
    }
    const stopped = await stopRunningProfileApp(profileRuntimeKey(profile.id, "app"), existing);
    if (!stopped && isProfileAppRunning(existing)) {
      throw new Error(
        `${appName} is still running with stale settings for ${profile.name || profile.id}. ` +
        "Close it before reopening this profile."
      );
    }
    stopOpenCodeAppBotWorker(profile.id);
  }
  const otherProfile = runningProfileAppForAgent("opencode", "app", profile.id);
  if (otherProfile) {
    const stopped = await stopRunningProfileApp(profileRuntimeKey(otherProfile.profileId, "app"), otherProfile);
    if (!stopped && isProfileAppRunning(otherProfile)) {
      throw new Error(
        `OpenCode App is already running with ${otherProfile.profileName || otherProfile.profileId}. ` +
        "Close it before switching OpenCode App profiles."
      );
    }
    stopOpenCodeAppBotWorker(otherProfile.profileId);
  }
  const unmanagedPid = findRunningOpenCodeAppPid(profile.appPath);
  if (unmanagedPid) {
    throw new Error(
      `OpenCode App is already running outside miwu (PID ${unmanagedPid}). ` +
      "Close it before opening an OpenCode App profile."
    );
  }
  const launch = {
    ...launchOpenCodeAppProfile(
      CONFIGDIR,
      profile,
      configResult.file,
      configResult.inlineConfig,
      botEnv
    ),
    launchSignature
  };
  const entry = registerProfileApp(profile, "app", launch);
  const started = await waitForStableProfileAppStart(entry, 12000, 1000);
  if (!started) {
    cleanupProfileAppEntry(profileRuntimeKey(profile.id, "app"), entry);
    sendProfileProcessSignal(entry.pid, "SIGTERM");
    throw new Error([
      `${appName} did not stay open for ${profile.name || profile.id}.`,
      ...(entry.spawnError ? [`Error: ${entry.spawnError}`] : []),
      "Close any OpenCode App instance that was not opened by miwu, then try again.",
      `Command: ${entry.command}`,
      `User data: ${entry.userDataDir}`
    ].join(" "));
  }
  activateProfileAppWindow(entry);
  startOpenCodeAppBotWorker(
    profileGatewayConfig,
    profile,
    configResult.file,
    configResult.inlineConfig,
    launchSignature
  );
  return {
    message: `Opened ${appName} with ${profile.name || profile.id}.`,
    profileId: profile.id,
    profileName: profile.name,
    surface: "app"
  };
}

// Launch against a caller-provided gateway without starting local services or updating global settings.
export function openAppWithGateway(config: AppConfig, profile: ProfileConfig) {
  if (profile.agent === "claude-code" || profile.agent === "claude-desktop") return openClaudeAppProfile(config, profile, true);
  if (profile.agent === "codex") return openCodexAppProfile(config, profile, true);
  throw new Error("This agent does not support an external gateway.");
}

async function openCodexAppProfile(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>, externalGateway = false): Promise<ProfileOpenResult> {
  const appName = profile.agent === "zcode"
    ? "ZCode App"
    : profile.agent === "workbuddy"
      ? workbuddyDesktopAppName
      : codexDesktopAppName;
  const profileGatewayConfig = externalGateway ? config : await ensureProfileGateway(config, profile, appName);
  if (profile.agent === "codex") await prepareCodexAppNetResponder(CONFIGDIR, profile);
  const existing = runningProfileApp(profile.id, "app");
  if (existing) {
    refreshCodexCompatibleAppProfileFiles(CONFIGDIR, profile, profileGatewayConfig);
    startCodexAppBotWorker(profileGatewayConfig, profile);
    startCodexAppMediaPreviewBridge(profileGatewayConfig, profile, existing.userDataDir);
    if (!externalGateway) startCodexAppUsageBridge(profile, existing.userDataDir);
    activateProfileAppWindow(existing);
    return {
      message: `${appName} is already running with ${profile.name || profile.id}.`,
      profileId: profile.id,
      profileName: profile.name,
      surface: "app"
    };
  }
  if (profile.agent === "codex") {
    const files = refreshCodexCompatibleAppProfileFiles(CONFIGDIR, profile, profileGatewayConfig);
    const unmanagedPid = profileAppMainPid({ userDataDir: files.userDataDir });
    if (unmanagedPid) {
      const entry = registerExistingProfileApp(profile, "app", {
        command: appName,
        pid: unmanagedPid,
        userDataDir: files.userDataDir
      });
      startCodexAppBotWorker(profileGatewayConfig, profile);
      startCodexAppMediaPreviewBridge(profileGatewayConfig, profile, entry.userDataDir);
      if (!externalGateway) startCodexAppUsageBridge(profile, entry.userDataDir);
      activateProfileAppWindow(entry);
      return {
        message: `${appName} is already running with ${profile.name || profile.id}.`,
        profileId: profile.id,
        profileName: profile.name,
        surface: "app"
      };
    }
  }
  const launch = await (profile.agent === "zcode"
    ? launchZcodeAppProfile(CONFIGDIR, profile, profileGatewayConfig)
    : profile.agent === "workbuddy"
      ? launchWorkbuddyAppProfile(CONFIGDIR, profile, profileGatewayConfig)
      : launchCodexAppProfile(CONFIGDIR, profile, profileGatewayConfig));
  const entry = registerProfileApp(profile, "app", launch);
  const started = await waitForProfileAppStart(entry, 12000);
  if (!started) {
    cleanupProfileAppEntry(profileRuntimeKey(profile.id, "app"), entry);
    sendProfileProcessSignal(entry.pid, "SIGTERM");
    throw new Error([
      `${appName} did not open a window for ${profile.name || profile.id}.`,
      ...(entry.spawnError ? [`Error: ${entry.spawnError}`] : []),
      `Command: ${entry.command}`,
      `User data: ${entry.userDataDir}`
    ].join(" "));
  }
  activateProfileAppWindow(entry);
  startCodexAppBotWorker(profileGatewayConfig, profile);
  startCodexAppMediaPreviewBridge(profileGatewayConfig, profile, entry.userDataDir);
  if (!externalGateway) startCodexAppUsageBridge(profile, entry.userDataDir);
  return {
    message: `Opened ${appName} with ${profile.name || profile.id}.`,
    profileId: profile.id,
    profileName: profile.name,
    surface: "app"
  };
}

async function openClaudeAppProfile(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>, externalGateway = false): Promise<ProfileOpenResult> {
  const profileGatewayConfig = externalGateway ? config : claudeAppGatewayConfigFor(config, profile);
  const existing = runningProfileApp(profile.id, "app");
  if (existing) {
    if (!externalGateway) startClaudeAppBotWorker(config, profile);
    activateProfileAppWindow(existing);
    return {
      message: `Claude App is already running with ${profile.name || profile.id}.`,
      profileId: profile.id,
      profileName: profile.name,
      surface: "app"
    };
  }

  if (!externalGateway && profile.scope === "global") applyClaudeAppGatewayConfig(profileGatewayConfig, {
    defaultModel: profile.model
  });
  applyClaudeAppGatewayConfig(profileGatewayConfig, {
    backup: false,
    dataDir: resolveClaudeAppProfileUserDataDir(CONFIGDIR, profile),
    defaultModel: profile.model,
    refreshModelDiscoveryCache: true
  });
  if (!externalGateway) await ensureGatewayConfigRunning(profileGatewayConfig, profile, "Claude App");
  const entry = registerProfileApp(profile, "app", await launchClaudeAppProfile(CONFIGDIR, profile, profileGatewayConfig));
  const started = await waitForProfileAppStart(entry, 12000);
  if (!started) {
    cleanupProfileAppEntry(profileRuntimeKey(profile.id, "app"), entry);
    sendProfileProcessSignal(entry.pid, "SIGTERM");
    throw new Error([
      `Claude App did not open a window for ${profile.name || profile.id}.`,
      ...(entry.spawnError ? [`Error: ${entry.spawnError}`] : []),
      `Command: ${entry.command}`,
      `User data: ${entry.userDataDir}`
    ].join(" "));
  }
  activateProfileAppWindow(entry);
  if (!externalGateway) startClaudeAppBotWorker(config, profile);
  return {
    message: `Opened Claude App with ${profile.name || profile.id}.`,
    profileId: profile.id,
    profileName: profile.name,
    surface: "app"
  };
}

export async function ensureProfileGateway(
  config: AppConfig,
  profile: ReturnType<typeof findProfileForOpen>,
  appName: string,
  options: { reuseExisting?: boolean; startIfMissing?: boolean } = {}
): Promise<AppConfig> {
  const profileGatewayConfig = profileGatewayConfigFor(config, profile);
  const result = await ensureGatewayConfigRunning(profileGatewayConfig, profile, appName, options, config);
  return result.acceptedApiKey && result.acceptedApiKey !== result.config.APIKEY
    ? profileGatewayConfigWithToken(result.config, profile, result.acceptedApiKey)
    : result.config;
}

type EnsureGatewayConfigRunningResult = {
  acceptedApiKey?: string;
  config: AppConfig;
};

async function ensureGatewayConfigRunning(
  config: AppConfig,
  profile: ReturnType<typeof findProfileForOpen>,
  appName: string,
  options: { reuseExisting?: boolean; startIfMissing?: boolean } = {},
  candidateConfig: AppConfig = config
): Promise<EnsureGatewayConfigRunningResult> {
  const startIfMissing = options.startIfMissing !== false;
  if (options.reuseExisting) {
    const existingGateway = await probeExistingProfileGateway(config, profile, candidateConfig);
    if (existingGateway.state === "usable") {
      return { acceptedApiKey: existingGateway.apiKey, config };
    }
    if (existingGateway.state === "unavailable") {
      if (!startIfMissing) {
        const reason = existingGateway.reason ? `: ${existingGateway.reason}` : "";
        throw new ProfileGatewayUnavailableError(`miwu gateway is not running at ${profileGatewayEndpoint(config)}${reason}. Start miwu Desktop or run miwu start before opening ${appName}.`);
      }
    } else {
      throw new Error(existingGatewayConflictMessage(existingGateway, appName));
    }
  }

  if (!startIfMissing) {
    throw new ProfileGatewayUnavailableError(`miwu gateway is not running at ${profileGatewayEndpoint(config)}. Start miwu Desktop or run miwu start before opening ${appName}.`);
  }

  const startedStatus = await gatewayService.start(config);
  if (startedStatus.state === "running") {
    return { config };
  }

  if (options.reuseExisting && isAddressInUseError(startedStatus.lastError)) {
    const existingGateway = await probeExistingProfileGateway(config, profile, candidateConfig);
    if (existingGateway.state === "usable") {
      return { acceptedApiKey: existingGateway.apiKey, config };
    }
    throw new Error(existingGatewayConflictMessage(existingGateway, appName));
  }

  throw new Error(startedStatus.lastError || `miwu gateway did not start for ${appName}.`);
}

type ExistingProfileGatewayProbe =
  | { endpoint: string; reason?: string; state: "unavailable" }
  | { endpoint: string; message: string; state: "incompatible" }
  | { endpoint: string; status?: number; state: "not-miwu" }
  | { endpoint: string; message?: string; status: number; state: "unauthorized" }
  | { endpoint: string; status: number; state: "unusable" }
  | { apiKey?: string; endpoint: string; state: "usable" };

type ExistingGatewayHttpProbe = {
  payload?: unknown;
  reason?: string;
  status?: number;
};

const existingGatewayFetchAttempts = 3;

async function probeExistingProfileGateway(
  config: AppConfig,
  profile: ReturnType<typeof findProfileForOpen>,
  candidateConfig: AppConfig = config
): Promise<ExistingProfileGatewayProbe> {
  const endpoint = profileGatewayEndpoint(config);
  const health = await fetchExistingGateway(endpoint, "/health");
  let miwuGateway = isMiwuGatewayHealth(health.payload);
  let root: ExistingGatewayHttpProbe | undefined;
  if (!miwuGateway) {
    root = await fetchExistingGateway(endpoint, "/");
    miwuGateway = isMiwuGatewayRoot(root.payload);
  }
  if (!miwuGateway) {
    if (health.status === undefined && root?.status === undefined) {
      return { endpoint, reason: health.reason || root?.reason, state: "unavailable" };
    }
    return { endpoint, status: health.status ?? root?.status, state: "not-miwu" };
  }

  let lastUnauthorized: ExistingGatewayHttpProbe | undefined;
  for (const apiKey of existingGatewayApiKeyCandidates(config, profile, candidateConfig)) {
    const headers: Record<string, string> = {
      "user-agent": "Claude Code"
    };
    if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`;
    }
    const models = await fetchExistingGateway(endpoint, "/v1/models", { headers });
    if (models.status === 200) {
      if (requiresClaudeCodeWifGateway(profile)) {
        const rootProbe = root ?? await fetchExistingGateway(endpoint, "/");
        if (!rootSupportsClaudeCodeWif(rootProbe.payload)) {
          return {
            endpoint,
            message: "The running miwu gateway does not advertise the Claude Code WIF token endpoint. Restart miwu Desktop or run miwu start to use WIF authentication.",
            state: "incompatible"
          };
        }
      }
      return { apiKey, endpoint, state: "usable" };
    }
    if (models.status === 401 || models.status === 403) {
      lastUnauthorized = models;
      continue;
    }
    return { endpoint, status: models.status ?? 0, state: "unusable" };
  }

  if (lastUnauthorized?.status === 401 || lastUnauthorized?.status === 403) {
    return {
      endpoint,
      message: readGatewayErrorMessage(lastUnauthorized.payload),
      status: lastUnauthorized.status,
      state: "unauthorized"
    };
  }
  return { endpoint, status: 0, state: "unusable" };
}

async function fetchExistingGateway(
  endpoint: string,
  pathname: string,
  init: RequestInit = {}
): Promise<ExistingGatewayHttpProbe> {
  let reason: string | undefined;
  for (let attempt = 0; attempt < existingGatewayFetchAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1200);
    try {
      const response = await fetch(new URL(pathname, endpoint).toString(), {
        ...init,
        signal: controller.signal
      });
      return {
        payload: await readResponseJson(response),
        status: response.status
      };
    } catch (error) {
      reason = formatError(error);
    } finally {
      clearTimeout(timeout);
    }
  }
  return { reason };
}

async function readResponseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isMiwuGatewayRoot(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return value.name === "miwu" || value.plugin === "miwu";
}

function isMiwuGatewayHealth(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value.core === "string" && typeof value.status === "string" && typeof value.timestamp === "string";
}

function rootSupportsClaudeCodeWif(value: unknown): boolean {
  if (!isRecord(value) || !Array.isArray(value.endpoints)) {
    return false;
  }
  return value.endpoints.some((endpoint) =>
    typeof endpoint === "string" && endpoint.toLowerCase().includes("/v1/oauth/token")
  );
}

function requiresClaudeCodeWifGateway(profile: ReturnType<typeof findProfileForOpen>): boolean {
  return profile.agent === "claude-code" && resolveClaudeCodeGatewayAuthMode(profile) === "wif";
}

function readGatewayErrorMessage(value: unknown): string | undefined {
  if (!isRecord(value) || !isRecord(value.error)) {
    return undefined;
  }
  return typeof value.error.message === "string" ? value.error.message : undefined;
}

function existingGatewayApiKeyCandidates(
  config: AppConfig,
  profile: ReturnType<typeof findProfileForOpen>,
  candidateConfig: AppConfig
): Array<string | undefined> {
  // Another profile's key would apply its routing and model permissions.
  if (profile.agent === "antigravity") return [config.APIKEY];
  const values = [
    config.APIKEY,
    ...(Array.isArray(config.APIKEYS) ? config.APIKEYS.map((apiKey) => apiKey.key) : []),
    candidateConfig.APIKEY,
    ...(Array.isArray(candidateConfig.APIKEYS) ? candidateConfig.APIKEYS.map((apiKey) => apiKey.key) : []),
    ...readClaudeAppGatewayApiKeyCandidates(),
    ...readClaudeCodeProfileTokenCandidates(profile)
  ];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const key = value?.trim();
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(key);
  }
  return result.length > 0 ? result : [undefined];
}

function readClaudeCodeProfileTokenCandidates(profile: ReturnType<typeof findProfileForOpen>): string[] {
  return uniqueStrings([
    ...readClaudeCodeWifTokenCandidates(profile),
    ...readClaudeCodeLegacyApiKeyHelperCandidates(profile)
  ]);
}

function readClaudeCodeWifTokenCandidates(profile: ReturnType<typeof findProfileForOpen>): string[] {
  const file = path.join(CONFIGDIR, "bin", claudeCodeWifIdentityTokenFilename(profile));
  const files = [
    file,
    ...readBackupFiles(file)
  ];
  return uniqueStrings(files.map(readFirstLineToken));
}

function claudeCodeWifIdentityTokenFilename(profile: ReturnType<typeof findProfileForOpen>): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent) || "claude-code";
  return process.platform === "win32"
    ? `miwu-claude-code-wif-token-${slug}.txt`
    : `miwu-claude-code-wif-token-${slug}`;
}

function readClaudeCodeLegacyApiKeyHelperCandidates(profile: ReturnType<typeof findProfileForOpen>): string[] {
  const file = path.join(CONFIGDIR, "bin", claudeCodeLegacyApiKeyHelperFilename(profile));
  const files = [
    file,
    ...readBackupFiles(file)
  ];
  return uniqueStrings(files.map(readClaudeCodeLegacyApiKeyHelperToken));
}

function claudeCodeLegacyApiKeyHelperFilename(profile: ReturnType<typeof findProfileForOpen>): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent) || "claude-code";
  return process.platform === "win32"
    ? `miwu-claude-code-api-key-${slug}.cmd`
    : `miwu-claude-code-api-key-${slug}`;
}

function readBackupFiles(file: string): string[] {
  const dir = path.dirname(file);
  const prefix = `${path.basename(file)}.miwu-backup-`;
  try {
    return readdirSync(dir)
      .filter((entry) => entry.startsWith(prefix))
      .sort()
      .reverse()
      .map((entry) => path.join(dir, entry));
  } catch {
    return [];
  }
}

function readFirstLineToken(file: string): string {
  if (!existsSync(file)) {
    return "";
  }
  try {
    return readFileSync(file, "utf8")
      .split(/\r?\n/g)
      .map((line) => line.trim())
      .find(Boolean) || "";
  } catch {
    return "";
  }
}

function readClaudeCodeLegacyApiKeyHelperToken(file: string): string {
  if (!existsSync(file)) {
    return "";
  }
  try {
    const content = readFileSync(file, "utf8");
    for (const line of content.split(/\r?\n/g)) {
      const token = parseClaudeCodeApiKeyHelperLine(line);
      if (token) {
        return token;
      }
    }
  } catch {
    return "";
  }
  return "";
}

function parseClaudeCodeApiKeyHelperLine(line: string): string {
  const trimmed = line.trim();
  const shellPrefix = "printf '%s\\n' ";
  if (trimmed.startsWith(shellPrefix)) {
    return unquoteShellValue(trimmed.slice(shellPrefix.length).trim());
  }
  if (/^echo\s+/i.test(trimmed)) {
    return trimmed.replace(/^echo\s+/i, "").trim().replace(/^"|"$/g, "");
  }
  return "";
}

function unquoteShellValue(value: string): string {
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/'\\''/g, "'");
  }
  return value.replace(/^"|"$/g, "");
}

function existingGatewayConflictMessage(probe: ExistingProfileGatewayProbe, appName: string): string {
  if (probe.state === "unauthorized") {
    const details = probe.message ? ` ${probe.message}` : "";
    return `miwu gateway is already running at ${probe.endpoint}, but it does not accept the API key for ${appName}.${details} Restart miwu Desktop or run miwu start to refresh the gateway before opening this profile.`;
  }
  if (probe.state === "unusable") {
    return `miwu gateway is already running at ${probe.endpoint}, but it cannot serve ${appName} right now (HTTP ${probe.status}). Restart miwu Desktop or run miwu start to refresh the gateway before opening this profile.`;
  }
  if (probe.state === "incompatible") {
    return `miwu gateway is already running at ${probe.endpoint}, but it is not compatible with ${appName}. ${probe.message}`;
  }
  if (probe.state === "not-miwu") {
    return `Port ${probe.endpoint} is already in use by a non-miwu service. Stop that process or change the miwu gateway port.`;
  }
  if (probe.state === "unavailable") {
    return `miwu gateway is not reachable at ${probe.endpoint}${probe.reason ? `: ${probe.reason}` : ""}.`;
  }
  return `miwu gateway is already running at ${probe.endpoint}.`;
}

function isAddressInUseError(message: string | undefined): boolean {
  return /\bEADDRINUSE\b/i.test(message || "");
}

function profileGatewayEndpoint(config: AppConfig): string {
  const host = probeGatewayHost(config.gateway.host);
  return endpoint(host, config.gateway.port);
}

function probeGatewayHost(host: string): string {
  if (!host || host === "0.0.0.0") {
    return "127.0.0.1";
  }
  if (host === "::") {
    return "::1";
  }
  return host;
}

function profileGatewayConfigFor(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>): AppConfig {
  const token = findProfileApiKey(config, profile);
  if (!token) {
    throw new Error(`No miwu API key was found for profile "${profile.name || profile.id}". Re-save the profile and try again.`);
  }
  return profileGatewayConfigWithToken(config, profile, token);
}

function profileGatewayConfigWithToken(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>, token: string): AppConfig {
  return {
    ...config,
    APIKEY: token,
    APIKEYS: [
      {
        createdAt: new Date().toISOString(),
        id: profileApiKeyId(profile),
        key: token,
        name: `Profile: ${profile.name?.trim() || profile.id || profile.agent}`
      }
    ]
  };
}

function claudeAppGatewayConfigFor(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>): AppConfig {
  return profileGatewayConfigFor(config, profile);
}

function profileBotRuntimeStatus(profileId: string): ProfileRuntimeEntry["botGateway"] | undefined {
  const codexWorker = codexAppBotWorkers.get(profileId);
  const stateDir = claudeAppBotWorkerProfileId === profileId
    ? claudeAppBotWorkerStateDir
    : openCodeAppBotWorkerProfileId === profileId
      ? openCodeAppBotWorkerStateDir
      : codexWorker?.stateDir;
  if (!stateDir) return undefined;
  try {
    const value = JSON.parse(readFileSync(path.join(stateDir, "bot-runtime-state.json"), "utf8")) as Record<string, unknown>;
    const diagnostics = value.diagnostics && typeof value.diagnostics === "object" ? value.diagnostics as Record<string, unknown> : {};
    const outbox = Array.isArray(value.outbox) ? value.outbox : [];
    const rawState = typeof diagnostics.state === "string" ? diagnostics.state : "unknown";
    const state = rawState === "connected" || rawState === "error" || rawState === "starting" || rawState === "stopped" ? rawState : "unknown";
    return {
      state,
      outboxCount: outbox.length,
      ...(typeof diagnostics.lastDeliveryAt === "string" ? { lastDeliveryAt: diagnostics.lastDeliveryAt } : {}),
      ...(typeof diagnostics.lastDeliveryStatus === "string" ? { lastDeliveryStatus: diagnostics.lastDeliveryStatus } : {}),
      ...(typeof diagnostics.lastError === "string" && diagnostics.lastError ? { lastError: diagnostics.lastError } : {}),
      ...(typeof diagnostics.lastErrorAt === "string" ? { lastErrorAt: diagnostics.lastErrorAt } : {}),
      ...(typeof diagnostics.lastEventAt === "string" ? { lastEventAt: diagnostics.lastEventAt } : {}),
      ...(typeof diagnostics.lastEventType === "string" ? { lastEventType: diagnostics.lastEventType } : {}),
      ...(typeof diagnostics.updatedAt === "string" ? { updatedAt: diagnostics.updatedAt } : {})
    };
  } catch {
    return { state: "starting", outboxCount: 0 };
  }
}

export function getProfileRuntimeStatus(): ProfileRuntimeStatus {
  cleanupExitedProfileApps();
  return {
    profiles: [...runningProfileApps.values()]
      .filter((entry) => !entry.stopRequested)
      .map((entry) => {
        const botGateway = entry.surface === "app" ? profileBotRuntimeStatus(entry.profileId) : undefined;
        return {
          agent: entry.agent,
          ...(botGateway ? { botGateway } : {}),
          pid: entry.pid,
          profileId: entry.profileId,
          profileName: entry.profileName,
          startedAt: entry.startedAt,
          state: entry.state,
          surface: entry.surface
        };
      })
  };
}

export async function stopProfileFromMiwu(config: AppConfig, request: ProfileOpenRequest): Promise<ProfileStopResult> {
  const surface = request.surface;
  // A running session can outlive changes to the profile's enabled surfaces.
  const profile = config.profile.profiles.find(item => item.id === request.profileId)
    ?? findProfileForOpen(config, request.profileId);
  const key = profileRuntimeKey(profile.id, surface);
  const entry = runningProfileApps.get(key);
  if (!entry) {
    return {
      message: `No running ${surface === "cli" ? "CLI" : "app"} was found for ${profile.name || profile.id}.`,
      profileId: profile.id,
      profileName: profile.name,
      stopped: false,
      surface
    };
  }

  const stopped = await stopRunningProfileApp(key, entry);
  if (stopped && surface === "app") {
    if (profile.agent === "claude-code" || profile.agent === "claude-desktop") {
      stopClaudeAppBotWorker(profile.id);
    } else if (profile.agent === "opencode") {
      stopOpenCodeAppBotWorker(profile.id);
    } else if (profile.agent === "codex" || profile.agent === "zcode") {
      stopCodexAppBotWorker(profile.id);
      stopCodexAppMediaPreviewBridge(profile.id);
      stopCodexAppUsageBridge(profile.id);
    }
  }
  return {
    message: stopped
      ? `Stopped ${profile.name || profile.id}.`
      : `Stop requested for ${profile.name || profile.id}. It may take a moment to close.`,
    profileId: profile.id,
    profileName: profile.name,
    stopped,
    surface
  };
}

const startingCli = new Set<string>();
const runningProfileApps = new Map<string, RunningProfileApp>();

function registerProfileApp(
  profile: ReturnType<typeof findProfileForOpen>,
  surface: ProfileOpenRequest["surface"],
  launch: ProfileAppLaunchResult
): RunningProfileApp {
  const key = profileRuntimeKey(profile.id, surface);
  const existing = runningProfileApps.get(key);
  if (existing && isProcessAlive(existing.pid)) {
    sendProfileProcessSignal(existing.pid, "SIGTERM");
  }

  const entry: RunningProfileApp = {
    agent: profile.agent,
    child: launch.child,
    command: launch.command,
    launchSignature: launch.launchSignature,
    pid: launch.pid,
    pidIsLauncher: launch.pidIsLauncher,
    profileId: profile.id,
    profileName: profile.name,
    startedAt: new Date().toISOString(),
    state: "running",
    surface,
    userDataDir: launch.userDataDir
  };
  runningProfileApps.set(key, entry);

  launch.child.once("exit", () => {
    if (process.platform === "win32" && entry.userDataDir) {
      setTimeout(() => {
        if (isProfileAppRunning(entry)) {
          return;
        }
        cleanupProfileAppEntry(key, entry);
      }, 1500).unref();
      return;
    }
    if (entry.pidIsLauncher && isProfileAppRunning(entry)) {
      return;
    }
    cleanupProfileAppEntry(key, entry);
  });
  launch.child.once("error", (error) => {
    entry.spawnError = formatError(error);
    cleanupProfileAppEntry(key, entry);
  });
  return entry;
}

function registerExistingProfileApp(
  profile: ReturnType<typeof findProfileForOpen>,
  surface: ProfileOpenRequest["surface"],
  existing: { command: string; pid: number; userDataDir: string }
): RunningProfileApp {
  const key = profileRuntimeKey(profile.id, surface);
  const entry: RunningProfileApp = {
    agent: profile.agent,
    command: existing.command,
    pid: existing.pid,
    pidIsLauncher: surface === "app",
    profileId: profile.id,
    profileName: profile.name,
    startedAt: new Date().toISOString(),
    state: "running",
    surface,
    userDataDir: existing.userDataDir
  };
  entry.monitor = setInterval(() => {
    if (!isProfileAppRunning(entry)) cleanupProfileAppEntry(key, entry);
  }, 2_000);
  entry.monitor.unref?.();
  runningProfileApps.set(key, entry);
  return entry;
}

function activateProfileAppWindow(entry: Pick<RunningProfileApp, "pid" | "userDataDir">): void {
  if (process.platform !== "darwin") {
    return;
  }
  for (const delayMs of [250, 1200]) {
    setTimeout(() => {
      const pid = profileAppMainPid(entry) ?? entry.pid;
      if (!isProcessAlive(pid)) {
        return;
      }
      try {
        const child = spawn("/usr/bin/osascript", [
          "-e",
          `tell application "System Events" to set frontmost of the first process whose unix id is ${pid} to true`
        ], {
          detached: true,
          stdio: "ignore"
        });
        child.unref();
      } catch {
        // Activation is best-effort; the app process itself has already been started.
      }
    }, delayMs).unref();
  }
}

function runningProfileApp(profileId: string, surface: ProfileOpenRequest["surface"]): RunningProfileApp | undefined {
  const key = profileRuntimeKey(profileId, surface);
  const entry = runningProfileApps.get(key);
  if (!entry) {
    return undefined;
  }
  if (isProfileAppRunning(entry)) {
    entry.stopRequested = false;
    return entry;
  }
  cleanupProfileAppEntry(key, entry);
  return undefined;
}

function runningProfileAppForAgent(
  agent: ProfileConfig["agent"],
  surface: ProfileOpenRequest["surface"],
  excludedProfileId?: string
): RunningProfileApp | undefined {
  cleanupExitedProfileApps();
  return [...runningProfileApps.values()].find((entry) =>
    entry.agent === agent &&
    entry.surface === surface &&
    entry.profileId !== excludedProfileId &&
    isProfileAppRunning(entry)
  );
}

function cleanupExitedProfileApps(): void {
  for (const [key, entry] of runningProfileApps) {
    if (!isProfileAppRunning(entry)) {
      cleanupProfileAppEntry(key, entry);
    }
  }
}

function cleanupProfileAppEntry(key: string, entry: RunningProfileApp): void {
  if (runningProfileApps.get(key) !== entry) {
    return;
  }
  if (entry.monitor) clearInterval(entry.monitor);
  entry.closeBridge?.();
  runningProfileApps.delete(key);
  if (entry.surface === "cli") return;
  if (entry.agent === "claude-code" || entry.agent === "claude-desktop") {
    stopClaudeAppBotWorker(entry.profileId);
  }
  if (entry.agent === "opencode") {
    stopOpenCodeAppBotWorker(entry.profileId);
  }
  if (entry.agent === "codex" || entry.agent === "zcode") {
    stopCodexAppBotWorker(entry.profileId);
    stopCodexAppMediaPreviewBridge(entry.profileId);
    stopCodexAppUsageBridge(entry.profileId);
  }
}

async function stopRunningProfileApp(key: string, entry: RunningProfileApp): Promise<boolean> {
  if (!isProfileAppRunning(entry)) {
    cleanupProfileAppEntry(key, entry);
    return false;
  }

  entry.stopRequested = true;
  if (entry.surface === "cli" && entry.pid && process.platform !== "win32") {
    // Terminal shells normally give a foreground command its own process group.
    try { process.kill(-entry.pid, "SIGTERM"); }
    catch { sendProfileProcessSignal(entry.pid, "SIGTERM"); }
  } else {
    sendProfileProcessSignal(profileAppMainPid(entry) ?? entry.pid, "SIGTERM");
  }
  if (await waitForProfileAppExit(entry, 5000)) {
    cleanupProfileAppEntry(key, entry);
    return true;
  }

  entry.stopRequested = false;
  return false;
}

function profileRuntimeKey(profileId: string, surface: ProfileOpenRequest["surface"]): string {
  return `${surface}:${profileId}`;
}

function isProcessAlive(pid: number | undefined): boolean {
  if (!pid) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return nodeErrorCode(error) === "EPERM";
  }
}

type ProfileAppRunningEntry = Pick<RunningProfileApp, "pid" | "pidIsLauncher" | "userDataDir">;

type ProfileAppProcessProbe = {
  isProcessAlive: (pid: number | undefined) => boolean;
  profileAppMainPid: (entry: ProfileAppRunningEntry) => number | undefined;
};

const defaultProfileAppProcessProbe: ProfileAppProcessProbe = {
  isProcessAlive,
  profileAppMainPid
};

function profileAppRunningWithProbe(entry: ProfileAppRunningEntry, probe: ProfileAppProcessProbe): boolean {
  if (!entry.pidIsLauncher && probe.isProcessAlive(entry.pid)) {
    return true;
  }
  return Boolean(probe.profileAppMainPid(entry));
}

function isProfileAppRunning(entry: ProfileAppRunningEntry): boolean {
  return profileAppRunningWithProbe(entry, defaultProfileAppProcessProbe);
}

export function isProfileAppRunningWithProbeForTest(
  entry: ProfileAppRunningEntry,
  probe: ProfileAppProcessProbe
): boolean {
  return profileAppRunningWithProbe(entry, probe);
}

function profileAppMainPid(entry: Pick<RunningProfileApp, "userDataDir">): number | undefined {
  if (!entry.userDataDir) {
    return undefined;
  }
  const marker = normalizeProcessPath(entry.userDataDir);
  if (process.platform === "win32") {
    return windowsProfileAppMainPid(marker);
  }
  return posixProfileAppMainPid(marker);
}

function posixProfileAppMainPid(marker: string): number | undefined {
  try {
    const result = spawnSync("ps", ["-Ao", "pid=,command="], {
      encoding: "utf8"
    });
    if (result.error || result.status !== 0) {
      return undefined;
    }
    for (const line of result.stdout.split(/\r?\n/)) {
      const match = line.match(/^\s*(\d+)\s+(.+)$/);
      if (!match) {
        continue;
      }
      const pid = Number(match[1]);
      const command = match[2];
      if (!Number.isFinite(pid) || pid <= 0 || pid === process.pid) {
        continue;
      }
      if (isProfileAppMainProcessCommand(command, marker)) {
        return pid;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function isProfileAppMainProcessCommand(command: string, marker: string): boolean {
  const executable = command.trim().split(/\s+/)[0] || "";
  if (path.basename(executable) === "open") return false;
  if (/(?:^|\s)--type=/.test(command)) return false;
  // Chromium crash handlers outlive the desktop app and include its user-data
  // directory in --database. They are helpers, not evidence of a live window.
  if (/(?:^|[\\/])(?:browser_)?crashpad_handler(?:\.exe)?(?:\s|$)/i.test(command)) return false;
  if (/\bptype=crashpad-handler\b/i.test(command)) return false;
  return normalizeProcessPath(command).includes(marker);
}

export function isProfileAppMainProcessCommandForTest(command: string, userDataDir: string): boolean {
  return isProfileAppMainProcessCommand(command, normalizeProcessPath(userDataDir));
}

function normalizeProcessPath(value: string): string {
  return process.platform === "win32" ? value.replace(/\\/g, "/").toLowerCase() : value;
}

function windowsProfileAppMainPid(marker: string): number | undefined {
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$marker = ${powershellString(marker)}`,
    `$hostPid = ${process.pid}`,
    "$selfPid = $PID",
    "Get-CimInstance Win32_Process | Where-Object {",
    "  $_.ProcessId -ne $selfPid -and",
    "  $_.ProcessId -ne $hostPid -and",
    "  $_.CommandLine -and",
    "  (($_.CommandLine -replace '\\\\', '/').ToLowerInvariant().Contains($marker)) -and",
    "  ($_.CommandLine -notmatch '\\s--type=') -and",
    "  ($_.CommandLine -notmatch '(?i)(?:browser_)?crashpad_handler(?:\\.exe)?(?:\\s|$)') -and",
    "  ($_.CommandLine -notmatch '(?i)ptype=crashpad-handler')",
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
    const pid = result.stdout
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .find((value) => Number.isFinite(value) && value > 0 && value !== process.pid);
    return pid;
  } catch {
    return undefined;
  }
}

function sendProfileProcessSignal(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) {
    return;
  }
  if (process.platform === "win32") {
    const args = ["/PID", String(pid), "/T"];
    if (signal === "SIGKILL") {
      args.push("/F");
    }
    spawnSync(windowsSystemCommand("taskkill.exe"), args, {
      stdio: "ignore",
      windowsHide: true
    });
    return;
  }

  try {
    process.kill(pid, signal);
  } catch {
    // The app process may have already exited.
  }
}

async function waitForProfileAppStart(entry: Pick<RunningProfileApp, "pid" | "pidIsLauncher" | "spawnError" | "userDataDir">, timeoutMs: number): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (entry.spawnError) {
      return false;
    }
    if (isProfileAppRunning(entry)) {
      return true;
    }
    if (process.platform !== "win32" && !entry.pidIsLauncher && !isProcessAlive(entry.pid)) {
      return false;
    }
    await sleep(100);
  }
  return !entry.spawnError && isProfileAppRunning(entry);
}

async function waitForStableProfileAppStart(
  entry: Pick<RunningProfileApp, "pid" | "pidIsLauncher" | "spawnError" | "userDataDir">,
  timeoutMs: number,
  stableMs: number
): Promise<boolean> {
  const startedAt = Date.now();
  let runningSince: number | undefined;
  while (Date.now() - startedAt < timeoutMs) {
    if (entry.spawnError) {
      return false;
    }
    const running = isProfileAppRunning(entry);
    if (running) {
      runningSince ??= Date.now();
      if (Date.now() - runningSince >= stableMs) {
        return true;
      }
    } else {
      runningSince = undefined;
      if (!entry.pidIsLauncher && !isProcessAlive(entry.pid)) {
        return false;
      }
    }
    await sleep(100);
  }
  return false;
}

async function waitForProfileAppExit(entry: Pick<RunningProfileApp, "pid" | "pidIsLauncher" | "userDataDir">, timeoutMs: number): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (!isProfileAppRunning(entry)) {
      return true;
    }
    await sleep(100);
  }
  return !isProfileAppRunning(entry);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nodeErrorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

function startClaudeAppBotWorker(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>): void {
  const botEnv = botGatewayProfileEnv(config, profile, "app");
  stopClaudeAppBotWorker();
  if (botEnv.MIWU_BOT_GATEWAY_ENABLED !== "true") {
    return;
  }

  const runtimeFile = path.join(CONFIGDIR, "bin", "miwu-codex-cli-middleware.js");
  ensureBotWorkerRuntime(runtimeFile);

  const settingsFile = resolveClaudeCodeSettingsFile(CONFIGDIR, profile);
  const settingsEnv = readClaudeCodeSettingsEnv(settingsFile);
  const claudeAppUserDataDir = resolveClaudeAppProfileUserDataDir(CONFIGDIR, profile);
  const nodeLaunch = nodeRuntimeLaunch();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...stringRecord(profile.env),
    ...settingsEnv,
    ...botEnv,
    ...(nodeLaunch.electronRunAsNode ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    MIWU_CLAUDE_BASE_CONFIG_DIR: path.dirname(settingsFile),
    CLAUDE_CONFIG_DIR: path.dirname(settingsFile),
    CLAUDE_USER_DATA_DIR: claudeAppUserDataDir,
    MIWU_CLAUDE_APP_USER_DATA_PATH: claudeAppUserDataDir,
    MIWU_CLAUDE_CODE_BOT_WORKER: "1",
    MIWU_CLAUDE_CODE_MODEL: profile.model.trim(),
    MIWU_CODEX_MODEL: profile.model.trim(),
    MIWU_CODEX_WORKSPACE_NAME: profile.name || profile.id,
    MIWU_PROFILE_SURFACE: "app",
    CODEXL_CODEX_WORKSPACE_NAME: profile.name || profile.id,
    CODEXL_PROFILE_SURFACE: "app",
    ...claudeCodeUtcTimezoneEnvOverride()
  };
  delete env.ELECTRON_NO_ATTACH_CONSOLE;

  const child = spawn(nodeLaunch.command, [runtimeFile, "claude-bot-worker", "--workspace-name", profile.name || profile.id], {
    detached: false,
    env,
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true
  });
  claudeAppBotWorker = child;
  claudeAppBotWorkerProfileId = profile.id;
  claudeAppBotWorkerStateDir = botEnv.MIWU_BOT_GATEWAY_STATE_DIR;
  child.stderr?.on("data", (chunk) => {
    console.warn(`[profile] Claude App bot worker stderr: ${chunk.toString("utf8").trim()}`);
  });
  child.once("exit", (code, signal) => {
    if (claudeAppBotWorker === child) {
      claudeAppBotWorker = undefined;
      claudeAppBotWorkerProfileId = undefined;
      claudeAppBotWorkerStateDir = undefined;
    }
    if (code && code !== 0) {
      console.warn(`[profile] Claude App bot worker exited: code=${code}${signal ? ` signal=${signal}` : ""}`);
    }
  });
  child.once("error", (error) => {
    if (claudeAppBotWorker === child) {
      claudeAppBotWorker = undefined;
      claudeAppBotWorkerProfileId = undefined;
      claudeAppBotWorkerStateDir = undefined;
    }
    console.warn(`[profile] Claude App bot worker failed: ${formatError(error)}`);
  });
}

function startOpenCodeAppBotWorker(
  config: AppConfig,
  profile: ReturnType<typeof findProfileForOpen>,
  configFile: string,
  inlineConfig: string,
  launchSignature: string
): void {
  const botEnv = botGatewayProfileEnv(config, profile, "app");
  if (botEnv.MIWU_BOT_GATEWAY_ENABLED !== "true") {
    stopOpenCodeAppBotWorker(profile.id);
    return;
  }
  if (
    openCodeAppBotWorker &&
    !openCodeAppBotWorker.killed &&
    openCodeAppBotWorker.exitCode === null &&
    openCodeAppBotWorkerProfileId === profile.id &&
    openCodeAppBotWorkerSignature === launchSignature
  ) {
    return;
  }

  stopOpenCodeAppBotWorker();
  const runtimeFile = path.join(CONFIGDIR, "bin", "miwu-codex-cli-middleware.js");
  ensureBotWorkerRuntime(runtimeFile);
  const nodeLaunch = nodeRuntimeLaunch();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...stringRecord(profile.env),
    ...botEnv,
    ...(nodeLaunch.electronRunAsNode ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    MIWU_OPENCODE_BOT_WORKER: "1",
    MIWU_OPENCODE_WORKSPACE_NAME: profile.name || profile.id,
    MIWU_PROFILE_SURFACE: "app",
    OPENCODE_CLIENT: "cli",
    OPENCODE_CONFIG: configFile,
    OPENCODE_CONFIG_CONTENT: inlineConfig
  };
  delete env.ELECTRON_NO_ATTACH_CONSOLE;

  const child = spawn(nodeLaunch.command, [runtimeFile, "opencode-bot-worker", "--workspace-name", profile.name || profile.id], {
    detached: false,
    env,
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true
  });
  openCodeAppBotWorker = child;
  openCodeAppBotWorkerProfileId = profile.id;
  openCodeAppBotWorkerSignature = launchSignature;
  openCodeAppBotWorkerStateDir = botEnv.MIWU_BOT_GATEWAY_STATE_DIR;
  child.stderr?.on("data", (chunk) => {
    console.warn(`[profile] OpenCode App bot worker stderr: ${chunk.toString("utf8").trim()}`);
  });
  child.once("exit", (code, signal) => {
    if (openCodeAppBotWorker === child) {
      openCodeAppBotWorker = undefined;
      openCodeAppBotWorkerProfileId = undefined;
      openCodeAppBotWorkerSignature = undefined;
      openCodeAppBotWorkerStateDir = undefined;
    }
    if (code && code !== 0) {
      console.warn(`[profile] OpenCode App bot worker exited: code=${code}${signal ? ` signal=${signal}` : ""}`);
    }
  });
  child.once("error", (error) => {
    if (openCodeAppBotWorker === child) {
      openCodeAppBotWorker = undefined;
      openCodeAppBotWorkerProfileId = undefined;
      openCodeAppBotWorkerSignature = undefined;
      openCodeAppBotWorkerStateDir = undefined;
    }
    console.warn(`[profile] OpenCode App bot worker failed: ${formatError(error)}`);
  });
}

function startCodexAppBotWorker(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>): void {
  const botEnv = botGatewayProfileEnv(config, profile, "app");
  if (botEnv.MIWU_BOT_GATEWAY_ENABLED !== "true") {
    stopCodexAppBotWorker(profile.id);
    return;
  }
  const existing = codexAppBotWorkers.get(profile.id);
  if (existing && !existing.child.killed && existing.child.exitCode === null) {
    return;
  }
  stopCodexAppBotWorker(profile.id);
  const plan = buildProfileLaunchPlan(CONFIGDIR, profile, "app", ["codex-bot-worker", "--workspace-name", profile.name || profile.id]);
  const launch = profileLaunchSpawnCommand(plan);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...plan.env,
    ...botEnv,
    MIWU_CODEX_BOT_WORKER: "1",
    MIWU_PROFILE_SURFACE: "app",
    CODEXL_PROFILE_SURFACE: "app"
  };
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  const child = spawn(launch.command, launch.args, {
    detached: false,
    env,
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
    windowsVerbatimArguments: launch.windowsVerbatimArguments
  });
  codexAppBotWorkers.set(profile.id, { agent: profile.agent, child, stateDir: botEnv.MIWU_BOT_GATEWAY_STATE_DIR });
  child.stderr?.on("data", (chunk) => {
    console.warn(`[profile] ${profile.agent === "zcode" ? "ZCode" : "Codex"} App bot worker stderr: ${chunk.toString("utf8").trim()}`);
  });
  child.once("exit", (code, signal) => {
    if (codexAppBotWorkers.get(profile.id)?.child === child) codexAppBotWorkers.delete(profile.id);
    if (code && code !== 0) {
      console.warn(`[profile] ${profile.agent === "zcode" ? "ZCode" : "Codex"} App bot worker exited: code=${code}${signal ? ` signal=${signal}` : ""}`);
    }
  });
  child.once("error", (error) => {
    if (codexAppBotWorkers.get(profile.id)?.child === child) codexAppBotWorkers.delete(profile.id);
    console.warn(`[profile] ${profile.agent === "zcode" ? "ZCode" : "Codex"} App bot worker failed: ${formatError(error)}`);
  });
}

/** Resume the native usage adapter for managed Codex windows surviving a miwu restart. */
export async function syncRunningCodexAppUsageBridges(config: AppConfig): Promise<void> {
  const enabled = new Set<string>();
  for (const profile of config.profile.profiles) {
    if (config.profile.enabled === false || !profile.enabled || profile.agent !== "codex" || !profileOpenSurfaces(profile).includes("app")) continue;
    enabled.add(profile.id);
    const userDataDir = codexAppProfileUserDataDir(CONFIGDIR, profile);
    if (profileAppMainPid({ userDataDir })) {
      await prepareCodexAppNetResponder(CONFIGDIR, profile);
      startCodexAppUsageBridge(profile, userDataDir);
    }
  }
  for (const id of codexAppUsageBridges.keys()) if (!enabled.has(id)) stopCodexAppUsageBridge(id);
}

function startCodexAppUsageBridge(profile: ProfileConfig, userDataDir: string): void {
  if (profile.agent !== "codex") return;
  const existing = codexAppUsageBridges.get(profile.id);
  if (existing?.userDataDir === userDataDir) return;
  existing?.bridge.stop();
  const bridge = new CodexAppUsageBridge({ profile, userDataDir });
  codexAppUsageBridges.set(profile.id, { bridge, userDataDir });
  bridge.start();
}

function stopCodexAppUsageBridge(profileId?: string): void {
  for (const [id, entry] of codexAppUsageBridges) {
    if (profileId && id !== profileId) continue;
    codexAppUsageBridges.delete(id);
    entry.bridge.stop();
  }
}

function startCodexAppMediaPreviewBridge(
  config: AppConfig,
  profile: ReturnType<typeof findProfileForOpen>,
  userDataDir: string
): void {
  if (profile.agent !== "codex" || !shouldEnableCodexMediaPreviewBridge(config.mediaTools.enabled)) {
    stopCodexAppMediaPreviewBridge(profile.id);
    return;
  }
  const bridge = new CodexAppMediaPreviewBridge({
    endpoint: mediaToolsGatewayEndpoint(config),
    profileId: profile.id,
    userDataDir
  });
  const existing = codexAppMediaPreviewBridges.get(profile.id);
  if (existing?.signature === bridge.signature) return;
  existing?.bridge.stop();
  codexAppMediaPreviewBridges.set(profile.id, { bridge, signature: bridge.signature });
  bridge.start();
}

function readClaudeCodeSettingsEnv(settingsFile: string): Record<string, string> {
  if (!existsSync(settingsFile)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(settingsFile, "utf8")) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.env)) {
      return {};
    }
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.env)) {
      if (isEnvName(key) && typeof value === "string") {
        env[key] = value;
      }
    }
    return env;
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEnvName(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

function ensureBotWorkerRuntime(runtimeFile: string): void {
  const content = codexCliMiddlewareRuntimeScript();
  const existing = existsSync(runtimeFile) ? readFileSync(runtimeFile, "utf8") : "";
  if (existing !== content) {
    mkdirSync(path.dirname(runtimeFile), { recursive: true });
    writeFileSync(runtimeFile, content);
    if (process.platform !== "win32") {
      chmodSync(runtimeFile, 0o755);
    }
  }
  if (
    !content.includes("MIWU_CLAUDE_CODE_BOT_WORKER") ||
    !content.includes("claude-bot-worker") ||
    !content.includes("MIWU_OPENCODE_BOT_WORKER") ||
    !content.includes("opencode-bot-worker") ||
    !content.includes("MIWU_CODEX_BOT_WORKER") ||
    !content.includes("codex-bot-worker")
  ) {
    throw new Error("Bot worker runtime does not contain all required entrypoints.");
  }
}

function stopClaudeAppBotWorker(profileId?: string): void {
  if (profileId && claudeAppBotWorkerProfileId && claudeAppBotWorkerProfileId !== profileId) {
    return;
  }
  const child = claudeAppBotWorker;
  claudeAppBotWorker = undefined;
  claudeAppBotWorkerProfileId = undefined;
  claudeAppBotWorkerStateDir = undefined;
  if (!child || child.killed) {
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    // The worker may have already exited.
  }
}

function stopOpenCodeAppBotWorker(profileId?: string): void {
  if (profileId && openCodeAppBotWorkerProfileId && openCodeAppBotWorkerProfileId !== profileId) {
    return;
  }
  const child = openCodeAppBotWorker;
  openCodeAppBotWorker = undefined;
  openCodeAppBotWorkerProfileId = undefined;
  openCodeAppBotWorkerSignature = undefined;
  openCodeAppBotWorkerStateDir = undefined;
  if (!child || child.killed) {
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    // The worker may have already exited.
  }
}

function stopCodexAppBotWorker(profileId?: string): void {
  const entries = profileId
    ? [[profileId, codexAppBotWorkers.get(profileId)] as const]
    : [...codexAppBotWorkers.entries()];
  for (const [id, entry] of entries) {
    if (!entry) continue;
    codexAppBotWorkers.delete(id);
    if (entry.child.killed) continue;
    try {
      entry.child.kill("SIGTERM");
    } catch {
      // The worker may have already exited.
    }
  }
}

function stopCodexAppMediaPreviewBridge(profileId?: string): void {
  const entries = profileId
    ? [[profileId, codexAppMediaPreviewBridges.get(profileId)] as const]
    : [...codexAppMediaPreviewBridges.entries()];
  for (const [id, entry] of entries) {
    if (!entry) continue;
    codexAppMediaPreviewBridges.delete(id);
    entry.bridge.stop();
  }
}

function nodeRuntimeLaunch(): { command: string; electronRunAsNode: boolean } {
  const configured = process.env.MIWU_NODE_BIN?.trim();
  if (configured) {
    return { command: configured, electronRunAsNode: false };
  }
  return {
    command: process.execPath,
    electronRunAsNode: Boolean(process.versions.electron)
  };
}

function commandProfileRef(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>): string {
  const name = profile.name?.trim();
  if (!name) {
    return profile.id;
  }
  const normalizedName = name.toLowerCase();
  const duplicateName = config.profile.profiles.some((item) =>
    item.enabled &&
    item.id !== profile.id &&
    item.name.trim().toLowerCase() === normalizedName
  );
  return duplicateName || cliCommandGroups.includes(normalizedName) ? profile.id : name;
}

export function prepareMiwuCliLauncherRuntime(): MiwuCliLauncherPreparation {
  const binDir = path.join(CONFIGDIR, "bin");
  const persistentPathRequired = !processPathIncludes(binDir);
  mkdirSync(binDir, { recursive: true });
  cleanupGeneratedBinBackups();
  cleanupLegacyMiwuCliLauncher(binDir);

  const runtimeFile = path.join(binDir, desktopCliRuntimeFileName);
  const runtimeSource = findBundledMiwuCliSource();
  syncRuntimeFile(runtimeSource, runtimeFile);
  chmodSafe(runtimeFile);
  if (distribution?.bundleCliTools !== false) {
    syncMiwuCliCompanionRuntimes(runtimeSource, binDir);
    syncMiwuCliModelCatalog(runtimeSource, binDir);
    ensureToolHubMcpRuntimeFile(path.join(binDir, TOOL_HUB_MCP_RUNTIME_FILE_NAME), false);
  }
  prependProcessPath(binDir);

  return { binDir, persistentPathRequired };
}

export function syncMiwuCliCompanionRuntimes(runtimeSource: string, binDir: string): string[] {
  const sourceDir = path.dirname(runtimeSource);
  const synced: string[] = [];
  for (const fileName of MIWU_CLI_COMPANION_RUNTIME_FILE_NAMES) {
    const source = fileName === restaiBinaryName ? bundledRestaiPath(sourceDir) : path.join(sourceDir, fileName);
    if (!existsSync(source)) continue;
    const destination = path.join(binDir, fileName);
    syncRuntimeFile(source, destination);
    chmodSafe(destination);
    synced.push(destination);
  }
  return synced;
}

export function syncMiwuCliModelCatalog(runtimeSource: string, binDir: string): string | undefined {
  const sourceDir = path.dirname(runtimeSource);
  const unpacked = sourceDir.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  const source = [
    path.join(unpacked, "..", "models.json"),
    path.join(sourceDir, "..", "models.json"),
    path.join(sourceDir, "models.json")
  ].find((candidate) => existsSync(candidate));
  if (!source) {
    return undefined;
  }
  const destination = path.join(binDir, "..", "models.json");
  syncRuntimeFile(source, destination);
  return destination;
}

export function persistPreparedMiwuCliPath(preparation: MiwuCliLauncherPreparation): void {
  if (!preparation.persistentPathRequired) {
    return;
  }
  persistMiwuBinOnPath(preparation.binDir);
}

export function ensureMiwuCliLauncher(config?: AppConfig, options: EnsureMiwuCliLauncherOptions = {}): string {
  const preparation = options.preparation ?? prepareMiwuCliLauncherRuntime();
  const { binDir } = preparation;
  const runtimeFile = path.join(binDir, desktopCliRuntimeFileName);

  const launcherFile = path.join(binDir, process.platform === "win32" ? `${desktopCliCommandName}.cmd` : desktopCliCommandName);
  const launcherContent = process.platform === "win32"
    ? windowsMiwuLauncher(runtimeFile, config)
    : posixMiwuLauncher(runtimeFile);
  writeFileIfChanged(launcherFile, launcherContent);
  chmodSafe(launcherFile);
  if (options.persistPath !== false) {
    persistPreparedMiwuCliPath(preparation);
  }

  return launcherFile;
}

function cleanupLegacyMiwuCliLauncher(binDir: string): void {
  const legacyLauncherFile = path.join(binDir, process.platform === "win32" ? "miwu.cmd" : "miwu");
  if (!existsSync(legacyLauncherFile)) {
    return;
  }
  try {
    const source = readFileSync(legacyLauncherFile, "utf8");
    if (!isLegacyManagedMiwuCliLauncher(source)) {
      return;
    }
    rmSync(legacyLauncherFile, { force: true });
  } catch (error) {
    console.warn(`[profile] Failed to remove legacy miwu launcher: ${formatError(error)}`);
  }
}

function isLegacyManagedMiwuCliLauncher(source: string): boolean {
  return source.includes("MIWU_CLI_NODE_PATH") &&
    source.includes(desktopCliRuntimeFileName) &&
    source.includes("ELECTRON_RUN_AS_NODE=1") &&
    source.includes("MIWU_NODE_BIN");
}

function findBundledMiwuCliSource(): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    path.join(__dirname, "cli.js"),
    ...(resourcesPath
      ? [
          path.join(resourcesPath, "app.asar", "dist", "main", "cli.js"),
          path.join(resourcesPath, "app", "dist", "main", "cli.js")
        ]
      : []),
    path.join(process.cwd(), "dist", "main", "cli.js")
  ];
  const source = candidates.find((candidate) => existsSync(candidate));
  if (!source) {
    throw new Error(`miwu CLI runtime was not found. Rebuild or reinstall miwu and try again. Checked: ${candidates.join(", ")}`);
  }
  return source;
}

function posixMiwuLauncher(runtimeFile: string): string {
  const nodePath = bundledNodePath();
  return [
    "#!/bin/sh",
    `${desktopCliCommandNameEnv}=${shQuote(desktopCliCommandName)}`,
    `export ${desktopCliCommandNameEnv}`,
    `MIWU_CLI_NODE_PATH=${shQuote(nodePath)}`,
    'if [ -n "$NODE_PATH" ]; then',
    '  export NODE_PATH="$MIWU_CLI_NODE_PATH:$NODE_PATH"',
    "else",
    '  export NODE_PATH="$MIWU_CLI_NODE_PATH"',
    "fi",
    'if [ -n "$MIWU_NODE_BIN" ]; then',
    `  exec "$MIWU_NODE_BIN" ${shQuote(runtimeFile)} "$@"`,
    "fi",
    `ELECTRON_RUN_AS_NODE=1 exec ${shQuote(process.execPath)} ${shQuote(runtimeFile)} "$@"`
  ].join("\n") + "\n";
}

export function windowsMiwuLauncher(runtimeFile: string, config?: AppConfig): string {
  const nodePath = bundledNodePath();
  const dispatches = config ? windowsProfileCliDispatches(config) : [];
  return [
    "@echo off",
    "setlocal",
    `set "${desktopCliCommandNameEnv}=${desktopCliCommandName}"`,
    `set "MIWU_CLI_RUNTIME=${cmdEnvValue(runtimeFile)}"`,
    `set "MIWU_CLI_NODE_PATH=${cmdEnvValue(nodePath)}"`,
    "if defined NODE_PATH (",
    "  set \"NODE_PATH=%MIWU_CLI_NODE_PATH%;%NODE_PATH%\"",
    ") else (",
    "  set \"NODE_PATH=%MIWU_CLI_NODE_PATH%\"",
    ")",
    ...(dispatches.length > 0
      ? [
          "if /I \"%~2\"==\"app\" goto miwu_run_cli",
          "if /I \"%~2\"==\"--app\" goto miwu_run_cli",
          ...dispatches.map((dispatch, index) => `if /I \"%~1\"==\"${cmdValue(dispatch.profileRef)}\" goto miwu_profile_${index}`),
          ":miwu_run_cli"
        ]
      : []),
    "if defined MIWU_NODE_BIN (",
    '  "%MIWU_NODE_BIN%" "%MIWU_CLI_RUNTIME%" %*',
    "  exit /b %ERRORLEVEL%",
    ")",
    "set \"ELECTRON_RUN_AS_NODE=1\"",
    `${cmdQuote(process.execPath)} "%MIWU_CLI_RUNTIME%" %*`,
    "exit /b %ERRORLEVEL%",
    ...dispatches.flatMap((dispatch, index) => [
      `:miwu_profile_${index}`,
      "set \"MIWU_CLI_PREPARE_PROFILE_ONLY=1\"",
      "set \"ELECTRON_RUN_AS_NODE=1\"",
      `${cmdQuote(process.execPath)} "%MIWU_CLI_RUNTIME%" %*`,
      "if errorlevel 1 exit /b %ERRORLEVEL%",
      "set \"MIWU_CLI_PREPARE_PROFILE_ONLY=\"",
      "set \"ELECTRON_RUN_AS_NODE=\"",
      "set \"MIWU_CLI_DIRECT_PROFILE_DISPATCH=1\"",
      `call ${cmdQuote(dispatch.launcher)} %*`,
      "exit /b %ERRORLEVEL%"
    ])
  ].join("\r\n") + "\r\n";
}

function windowsProfileCliDispatches(config: AppConfig): Array<{ launcher: string; profileRef: string }> {
  const dispatches: Array<{ launcher: string; profileRef: string }> = [];
  const refs = new Set<string>();
  for (const profile of config.profile.profiles) {
    // Antigravity is spawned directly with a process-local environment, not a batch wrapper.
    if (isCatalogAgent(profile.agent) || profile.agent === "antigravity" || !profile.enabled || !profileOpenSurfaces(profile).includes("cli")) {
      continue;
    }
    const launcher = buildProfileLaunchPlan(CONFIGDIR, profile, "cli").command;
    for (const profileRef of uniqueStrings([commandProfileRef(config, profile), profile.id])) {
      const normalized = profileRef.trim().toLowerCase();
      if (!normalized || cliCommandGroups.includes(normalized) || refs.has(normalized)) {
        continue;
      }
      refs.add(normalized);
      dispatches.push({ launcher, profileRef });
    }
  }
  return dispatches;
}

function bundledNodePath(): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    path.join(__dirname, "..", "..", "node_modules"),
    ...(resourcesPath
      ? [
          path.join(resourcesPath, "app.asar", "node_modules"),
          path.join(resourcesPath, "app.asar.unpacked", "node_modules"),
          path.join(resourcesPath, "app", "node_modules")
        ]
      : []),
    path.join(process.cwd(), "node_modules")
  ];
  return uniqueStrings(candidates).join(path.delimiter);
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    result.push(value);
  }
  return result;
}

// Startup checks the native host and model catalog (tens of MB each).
// Verify the bytes even for same-size replacements, without decoding text
// or holding two copies of every runtime in the Electron main process.
function syncRuntimeFile(source: string, destination: string): void {
  const existing = statSync(destination, { throwIfNoEntry: false });
  // Opening a descriptor inside ASAR extracts a temporary file. Electron can
  // read the packed entry directly, while the installed copy is always loose.
  const packed = /[\\/]app\.asar[\\/]/.test(source) ? readFileSync(source) : undefined;
  const size = packed?.length ?? statSync(source).size;
  if (existing?.size === size && runtimeFilesEqual(packed ?? source, destination, size)) return;
  if (path.basename(source) === restaiBinaryName) {
    copyFileSync(source, destination);
  } else if (!packed && size > 256 * 1024) {
    // Avoid materializing a full catalog buffer on first launch. A packaged
    // source may be read-only, whereas the installed copy must be updatable.
    copyFileSync(source, destination);
    chmodSync(destination, existing ? existing.mode & 0o777 : 0o666 & ~process.umask());
  } else {
    writeFileSync(destination, packed ?? readFileSync(source));
  }
}

function runtimeFilesEqual(source: string | Buffer, destination: string, size: number): boolean {
  const chunk = 256 * 1024;
  if (size <= chunk) return readFileSync(destination).equals(typeof source === "string" ? readFileSync(source) : source);
  const expected = typeof source === "string" ? Buffer.allocUnsafe(chunk) : source;
  const actual = Buffer.allocUnsafe(chunk);
  const target = openSync(destination, "r");
  let input: number | undefined;
  try {
    if (typeof source === "string") input = openSync(source, "r");
    for (let offset = 0; offset < size; offset += chunk) {
      const length = Math.min(size - offset, chunk);
      if (input !== undefined && readSync(input, expected, 0, length, offset) !== length) return false;
      if (readSync(target, actual, 0, length, offset) !== length) return false;
      const start = input === undefined ? offset : 0;
      if (actual.compare(expected, start, start + length, 0, length) !== 0) return false;
    }
    return true;
  } finally {
    closeSync(target);
    if (input !== undefined) closeSync(input);
  }
}

function writeFileIfChanged(file: string, content: string): void {
  if (existsSync(file) && readFileSync(file, "utf8") === content) {
    return;
  }
  writeFileSync(file, content, "utf8");
}

function persistMiwuBinOnPath(binDir: string): void {
  try {
    if (process.platform === "win32") {
      ensureWindowsUserPath(binDir);
      return;
    }
    ensurePosixShellPath(binDir);
  } catch (error) {
    console.warn(`[profile] Failed to persist miwu PATH: ${formatError(error)}`);
  }
}

function processPathIncludes(binDir: string): boolean {
  const pathKey = process.platform === "win32"
    ? Object.keys(process.env).find((key) => key.toLowerCase() === "path") || "Path"
    : "PATH";
  return pathSegmentsInclude((process.env[pathKey] || "").split(path.delimiter).filter(Boolean), binDir);
}

function prependProcessPath(binDir: string): void {
  const pathKey = process.platform === "win32"
    ? Object.keys(process.env).find((key) => key.toLowerCase() === "path") || "Path"
    : "PATH";
  const delimiter = path.delimiter;
  const currentPath = process.env[pathKey] || "";
  const segments = currentPath.split(delimiter).filter(Boolean);
  if (pathSegmentsInclude(segments, binDir)) {
    return;
  }
  process.env[pathKey] = [binDir, ...segments].join(delimiter);
}

function ensureWindowsUserPath(binDir: string): boolean {
  const broadcastLines = windowsEnvironmentChangedPowerShellLines().map((line) => `  ${line}`);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$bin = ${powershellString(binDir)}`,
    "$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')",
    "$segments = @()",
    "if (-not [string]::IsNullOrWhiteSpace($userPath)) {",
    "  $segments = $userPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }",
    "}",
    "$expandedBin = [Environment]::ExpandEnvironmentVariables($bin).TrimEnd('\\\\')",
    "$expandedSegments = $segments | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\\\\') }",
    "if ($expandedSegments -notcontains $expandedBin) {",
    "  [Environment]::SetEnvironmentVariable('Path', ((@($bin) + $segments) -join ';'), 'User')",
    ...broadcastLines,
    "  Write-Output 'CHANGED'",
    "} else {",
    "  Write-Output 'UNCHANGED'",
    "}"
  ].join("\n");
  const result = spawnSync(windowsSystemCommand("powershell.exe"), [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    script
  ], {
    encoding: "utf8",
    windowsHide: true
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `powershell.exe exited with ${result.status}`).trim());
  }
  return result.stdout.trim().split(/\r?\n/).includes("CHANGED");
}

function ensurePosixShellPath(binDir: string): void {
  const shellName = path.basename(process.env.SHELL || "").toLowerCase();
  if (shellName.includes("fish")) {
    ensureFishPathBlock(path.join(os.homedir(), ".config", "fish", "conf.d", distribution ? pathLabel + ".fish" : "miwu.fish"), binDir);
    return;
  }
  ensureShellRcPathBlock(preferredShellRcFile(shellName), binDir);
}

function preferredShellRcFile(shellName = path.basename(process.env.SHELL || "").toLowerCase()): string {
  const home = os.homedir();
  if (shellName.includes("zsh")) {
    return path.join(home, ".zshrc");
  }
  if (shellName.includes("bash")) {
    if (process.platform === "darwin") {
      const bashProfile = path.join(home, ".bash_profile");
      return existsSync(bashProfile) ? bashProfile : path.join(home, ".bashrc");
    }
    return path.join(home, ".bashrc");
  }
  return path.join(home, ".profile");
}

function pathSegmentsInclude(segments: string[], target: string): boolean {
  if (process.platform === "win32") {
    const normalizedTarget = normalizeWindowsPathSegment(target);
    return segments.some((segment) => normalizeWindowsPathSegment(segment) === normalizedTarget);
  }
  return segments.includes(target);
}

function normalizeWindowsPathSegment(value: string): string {
  return value.trim().replace(/[\\/]+$/g, "").toLowerCase();
}

function ensureShellRcPathBlock(rcFile: string, binDir: string): void {
  mkdirSync(path.dirname(rcFile), { recursive: true });
  const source = existsSync(rcFile) ? readFileSync(rcFile, "utf8") : "";
  const block = shellRcPathBlock();
  const managedPattern = new RegExp(
    `\\n?${escapeRegExp(miwuPathBlockStart)}[\\s\\S]*?${escapeRegExp(miwuPathBlockEnd)}\\n?`,
    "m"
  );
  if (managedPattern.test(source)) {
    const next = ensureTrailingNewline(source.replace(managedPattern, `\n${block}\n`)).replace(/^\n+/, "");
    writeFileIfChanged(rcFile, next);
    return;
  }
  if (shellRcAlreadyAddsMiwuBin(source, binDir)) {
    return;
  }

  const separator = source.trim() ? (source.endsWith("\n") ? "\n" : "\n\n") : "";
  writeFileIfChanged(rcFile, `${source}${separator}${block}\n`);
}

function shellRcPathBlock(): string {
  const binDir = `$HOME/.${APP_STORAGE_NAME}/bin`;
  return [
    miwuPathBlockStart,
    `# Added by ${pathLabel}. Enables the ${desktopCliCommandName} command in new shells.`,
    'case ":$PATH:" in',
    `  *":${binDir}:"*) ;;`,
    `  *) export PATH="${binDir}:$PATH" ;;`,
    "esac",
    miwuPathBlockEnd
  ].join("\n");
}

function ensureFishPathBlock(file: string, binDir: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const source = existsSync(file) ? readFileSync(file, "utf8") : "";
  const block = fishPathBlock();
  const managedPattern = new RegExp(
    `\\n?${escapeRegExp(miwuPathBlockStart)}[\\s\\S]*?${escapeRegExp(miwuPathBlockEnd)}\\n?`,
    "m"
  );
  if (managedPattern.test(source)) {
    const next = ensureTrailingNewline(source.replace(managedPattern, `\n${block}\n`)).replace(/^\n+/, "");
    writeFileIfChanged(file, next);
    return;
  }
  if (shellRcAlreadyAddsMiwuBin(source, binDir)) {
    return;
  }

  const separator = source.trim() ? (source.endsWith("\n") ? "\n" : "\n\n") : "";
  writeFileIfChanged(file, `${source}${separator}${block}\n`);
}

function fishPathBlock(): string {
  return [
    miwuPathBlockStart,
    `# Added by ${pathLabel}. Enables the ${desktopCliCommandName} command in new shells.`,
    `set -l miwu_bin "$HOME/.${APP_STORAGE_NAME}/bin"`,
    "if not contains $miwu_bin $PATH",
    "    set -gx PATH $miwu_bin $PATH",
    "end",
    miwuPathBlockEnd
  ].join("\n");
}

function shellRcAlreadyAddsMiwuBin(source: string, binDir: string): boolean {
  return source.includes(`$HOME/.${APP_STORAGE_NAME}/bin`) ||
    source.includes(`~/.${APP_STORAGE_NAME}/bin`) ||
    source.includes(binDir);
}

function ensureTrailingNewline(value: string): string {
  return value.endsWith("\n") ? value : `${value}\n`;
}

function chmodSafe(file: string): void {
  if (process.platform === "win32") {
    return;
  }
  try {
    chmodSync(file, 0o755);
  } catch {
    // The launcher can still be shown; execution will surface the filesystem error.
  }
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function cmdQuote(value: string): string {
  return `"${cmdValue(value)}"`;
}

function cmdEnvValue(value: string): string {
  return cmdValue(value);
}

function cmdValue(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\^/g, "^^")
    .replace(/%/g, "%%")
    .replace(/"/g, '^"')
    .replace(/[&|<>()]/g, "^$&");
}

function powershellString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stringRecord(value: Record<string, string> | undefined): Record<string, string> {
  if (!value || typeof value !== "object") {
    return {};
  }
  return Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === "string"));
}

function findProfileApiKey(config: AppConfig, profile: ReturnType<typeof findProfileForOpen>): string {
  const keyId = profileApiKeyId(profile);
  const key = config.APIKEYS.find((apiKey) => apiKey.id === keyId)?.key.trim();
  if (profile.agent === "antigravity" || isManagedAgent(profile.agent)) return key || "";
  return key || config.APIKEYS.find((apiKey) => apiKey.key.trim())?.key.trim() || config.APIKEY.trim();
}

function sanitizeProfilePathSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
}
