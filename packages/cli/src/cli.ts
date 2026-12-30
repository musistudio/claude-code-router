#!/usr/bin/env node
import { startClientBridge } from "@miwu/core/agents/catalog/local-bridge";
import { runCloudCommand } from "./cloud-command";
import { runRecipeCommand } from "./recipe-command";
import { runManagementCommand } from "./management-command";
import { runPluginDebugChild } from "./plugin-debug";
import { pluginGuide } from "./plugin-guide";
import { cliCommandName, printCommandHelp } from "./help";
import { cliCommandGroups, managementGroups as management } from "@miwu/core/contracts/management";
import { closeRequestLogRuntime } from "@miwu/core/observability/request-log-store";
import { startCliBridge } from "@miwu/core/runtime/cli-bridge";
import { invoke, loadSettings, owner } from "./management-client";
import { reportError } from "./cli-error";
import { sdkTypes } from "./plugin-sdk";
import { runAddProviderCommand, runImportCurlCommand, runScanProvidersCommand } from "./provider-command";
import { accountCommand } from "./account-command";
import { runClaudePool } from "./claude-pool";
import { parseProfileArgs, runProfileChild, type ProfileCliOptions } from "./profile-command";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { botGatewayProfileEnv } from "@miwu/core/agents/bot-gateway/env";
import { applyClaudeAppGatewayConfig } from "@miwu/core/agents/claude-app/gateway-service";
import { launchClaudeAppProfile, resolveClaudeAppProfileUserDataDir } from "@miwu/core/agents/claude-app/launch";
import { codexDesktopAppName, launchZcodeAppProfile } from "@miwu/core/agents/codex/app-launch";
import { CONFIGDIR } from "@miwu/core/config/constants";
import { APP_NAME } from "@miwu/core/runtime/app-paths";
import { installSocketTypeOfServiceCompat } from "@miwu/core/platform/socket-compat";
import { refreshModelCatalog, resolveModelCatalogPath } from "@miwu/core/models/catalog-file";
import { isManagedAgent } from "@miwu/core/contracts/agent-catalog";
import { prepareProfileLaunch, applyProfileRuntimeConfig, prepareManagedProfile } from "@miwu/core/profiles/service";
import { ensureProfileGateway, ProfileGatewayUnavailableError } from "@miwu/core/profiles/launch-service";
import { guardPrivateLaunch, buildProfileLaunchPlan, findProfileForOpen, resolveProfileOpenSurface, shouldAutoStartProfileGateway } from "@miwu/core/profiles/launch-core";
import { openSystemExternal, startWebManagementServer, runLocalManagementAction } from "@miwu/core/web/management-server";
import { assertAvailableGatewayModels, type AppConfig, type GatewayStatus, type ProfileConfig, type ProfileOpenResult } from "@miwu/core/contracts/app";

installSocketTypeOfServiceCompat();

type WebCliOptions = {
  command: "start" | "ui" | "web";
  daemon: boolean;
  daemonChild: boolean;
  ensureGatewayRunning: boolean;
  help: boolean;
  host?: string;
  open: boolean;
  port?: number;
  profileManaged: boolean;
  silentStartup?: boolean;
  startGateway: boolean;
};

type StopCliOptions = {
  command: "stop";
  help: boolean;
};

type CliOptions = ProfileCliOptions | StopCliOptions | WebCliOptions;

type ServiceState = {
  host?: string;
  pid: number;
  profileManaged: boolean;
  serviceToken?: string;
  startedAt: string;
  startGateway: boolean;
  url: string;
};

const serviceStateFileName = "service.json";
const serviceStartLockFileName = "service-start.lock";
const profileGatewayLeaseDirName = "profile-gateway-leases";
const serviceInstanceTokenEnv = "MIWU_SERVICE_INSTANCE_TOKEN";
const serviceRpcTimeoutMs = 2_000;
const serviceStartTimeoutMs = 30_000;
const serviceStopTimeoutMs = 10_000;
const profileGatewayIdleGraceMs = 2_000;
const profileGatewayLeasePollMs = 500;
const webAuthHeader = "x-miwu-web-auth";
const webAuthQueryParam = "miwu_web_token";
const prepareProfileOnlyEnv = "MIWU_CLI_PREPARE_PROFILE_ONLY";

const argv = process.argv.slice(2);
if (argv[0] === "--json" && (management.includes(argv[1]) || argv[1] === "help")) {
  argv.shift();
  argv.push("--json");
}
const [group, action, ...rest] = management.includes(argv[0]) ? argv.filter(arg => arg !== "--json") : argv;

async function main(): Promise<void> {
  if (process.send && process.env.MIWU_INTERNAL_PLUGIN_DEBUG_CHILD === "1") return runPluginDebugChild();
  const ownArgs = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv;
  if (group === "plugin" && action === "docs") {
    const topics = rest.filter(value => value !== "--help" && value !== "-h");
    if (topics.length > 1 || topics.length && !pluginGuide(topics[0])) throw new Error("Unknown plugin docs topic. See help plugin.");
    return printCommandHelp(["plugin", topics[0] ?? "develop"], ownArgs.includes("--json"));
  }
  const help = ownArgs.some(arg => arg === "--help" || arg === "-h");
  const service = ["start", "ui", "serve", "web", "stop"].includes(group);
  if (group === "help" || (help && (!service || ownArgs.includes("--json"))) ||
      (management.includes(group) && ((!action && !["doctor", "request", "describe"].includes(group)) || action === "help"))) {
    const topics = ownArgs.filter(value => !value.startsWith("-") && value !== "help");
    printCommandHelp(group !== "help" && !cliCommandGroups.includes(group) ? [] : topics, ownArgs.includes("--json"), 0, ownArgs.includes("--full"));
    return;
  }
  if (group === "plugin" && action === "sdk" && rest.includes("--types")) {
    if (rest.length !== 1 || argv.includes("--json")) throw Error("Use plugin sdk --types alone to print TypeScript declarations.");
    process.stdout.write(sdkTypes());
    return;
  }
  if (group === "account") {
    if (!action || action === "help") return printCommandHelp(["account"], ownArgs.includes("--json"));
    process.exitCode = await accountCommand(argv.slice(1));
    return;
  }
  if (management.includes(group) && !(group === "config" && ["diff", "rollback"].includes(action))) {
    try {
      await runManagementCommand(group, action, rest);
    } finally {
      await closeRequestLogRuntime();
    }
    return;
  }
  if (["recipe", "schema", "capabilities", "config", "routing"].includes(group)) {
    try {
      await runRecipeCommand(argv.filter(arg => arg !== "--json"));
    } finally {
      if (group === "routing") await closeRequestLogRuntime();
    }
    return;
  }
  if (group === "cloud") {
    await runCloudCommand(argv.slice(1));
    return;
  }
  if (["add", "import-curl"].includes(group) && (argv.includes("--json") || argv.includes("--dry-run") || argv.includes("--revision"))) {
    await runManagementCommand("provider", group, argv.slice(1));
    return;
  }
  if (group === "add") {
    await runAddProviderCommand(argv.slice(1));
    return;
  }
  if (group === "import-curl") {
    await runImportCurlCommand(argv.slice(1));
    return;
  }
  if (group === "scan") {
    await runScanProvidersCommand(argv.slice(1));
    return;
  }
  if (group === "run" && action === "--claude-pool") {
    process.exitCode = await runClaudePool(await loadSettings(), rest);
    return;
  }
  const options = group === "run" ? parseProfileArgs(argv.slice(1)) : parseArgs(argv);
  if (!options.help && options.command !== "stop" && (options.command !== "profile" || options.profileRef)) await refreshModelCatalog();
  if (options.command === "start") {
    if (options.help) {
      printStartHelp(0);
      return;
    }
    await startService(options);
    return;
  }
  if (options.command === "ui") {
    if (options.help) {
      printUiHelp(0);
      return;
    }
    await openManagementUi(options);
    return;
  }
  if (options.command === "stop") {
    if (options.help) {
      printStopHelp(0);
      return;
    }
    await stopService();
    return;
  }
  if (options.command === "web") {
    if (options.help) {
      printWebHelp(0);
      return;
    }
    if (options.daemon) {
      await startService({
        ...options,
        command: "start"
      });
      return;
    }
    await runWebServer(options);
    return;
  }

  const profileOptions = options as ProfileCliOptions;
  if (profileOptions.help || !profileOptions.profileRef) {
    printCommandHelp([], false, profileOptions.help ? 0 : 2);
    return;
  }

  const configDir = CONFIGDIR;
  const config = await loadSettings();
  assertAvailableGatewayModels(config);
  const profile = findProfileForOpen(config, profileOptions.profileRef);
  const resolvedSurface = resolveProfileOpenSurface(profile, profileOptions.surface);
  const managed = isManagedAgent(profile.agent);
  const sharedScience = profile.agent === "claude-science" && profile.scope === "global";
  const liveClient = (sharedScience || (managed && ["shelley", "avibe", "pi-roam"].includes(profile.agent))) &&
    !profileOptions.agentArgs.length && process.env[prepareProfileOnlyEnv] !== "1";
  if (managed && resolvedSurface === "app" && profileOptions.agentArgs.length) {
    throw new Error("Managed desktop profiles do not accept command line arguments.");
  }
  if ((resolvedSurface === "app" || liveClient) && !profileOptions.agentArgs.length && owner() === "desktop") {
    const result = await invoke("openProfile", [{ profileId: profile.id, surface: resolvedSurface }]) as ProfileOpenResult;
    process.stdout.write(result.message + "\n");
    return;
  }
  if (!managed && !liveClient) await prepareProfileLaunch(config, profile);
  if (profile.agent === "zcode" && profileOptions.agentArgs.length > 0) {
    throw new Error("ZCode profiles can only open the app; agent arguments are not supported.");
  }
  if (profile.agent === "claude-design") {
    throw new Error("Claude Design profiles can only be opened from miwu Desktop.");
  }
  if ((profile.agent === "claude-code" || profile.agent === "claude-desktop") && resolvedSurface === "app" && profileOptions.agentArgs.length > 0) {
    throw new Error("Claude App profiles do not support agent arguments.");
  }
  if (profile.agent === "antigravity" && resolvedSurface === "app" && profileOptions.agentArgs.length > 0) {
    throw new Error("Antigravity App profiles do not support agent arguments.");
  }
  if (liveClient || ((managed || profile.agent === "codex" || profile.agent === "antigravity") && resolvedSurface === "app" && profileOptions.agentArgs.length === 0)) {
    const state = await startService({
      command: "start",
      daemon: false,
      daemonChild: false,
      ensureGatewayRunning: true,
      help: false,
      open: false,
      profileManaged: false,
      startGateway: false
    });
    const opened = await callServiceRpc<ProfileOpenResult>(state, "openProfile", [{ profileId: profile.id, surface: resolvedSurface }], 30_000);
    process.stdout.write(`${opened.message}\n`);
    return;
  }

  const installManaged = managed ? await prepareManagedProfile(config, profile.id) : undefined;
  const autoStartProfileGateway = shouldAutoStartProfileGateway(profile, resolvedSurface);
  let profileGatewayLease = autoStartProfileGateway ? acquireManagedProfileGatewayLease() : undefined;
  try {
    let launchConfig: AppConfig;
    try {
      launchConfig = await ensureProfileGateway(config, profile, resolvedSurface === "app" ? profileAppName(profile) : profile.name || profile.id || "profile", {
        reuseExisting: true,
        startIfMissing: false
      });
    } catch (error) {
      if (!autoStartProfileGateway || !(error instanceof ProfileGatewayUnavailableError)) {
        throw error;
      }
      profileGatewayLease ??= createProfileGatewayLease();
      await startService({
        command: "start",
        daemon: false,
        daemonChild: false,
        ensureGatewayRunning: true,
        help: false,
        open: false,
        profileManaged: true,
        // Preserve agy stdout for --output-format json and stream-json.
        silentStartup: profile.agent === "antigravity",
        startGateway: true
      });
      launchConfig = await ensureProfileGateway(config, profile, profile.name || profile.id || "profile", {
        reuseExisting: true,
        startIfMissing: false
      });
    }

    if (resolvedSurface === "cli") {
      const runtimeResult = installManaged ? await installManaged() : await applyProfileRuntimeConfig(launchConfig, profile, launchConfig.APIKEY);
      if (!runtimeResult.ok) {
        throw new Error(runtimeResult.message);
      }
    }
    if (resolvedSurface === "cli" && process.env[prepareProfileOnlyEnv] === "1") {
      return;
    }
    if ((profile.agent === "claude-code" || profile.agent === "claude-desktop") && resolvedSurface === "app") {
      if (profile.scope === "global") applyClaudeAppGatewayConfig(launchConfig);
      applyClaudeAppGatewayConfig(launchConfig, {
        ...(profile.agent === "claude-desktop" && { defaultModel: profile.model }),
        backup: false,
        dataDir: resolveClaudeAppProfileUserDataDir(configDir, profile),
        refreshModelDiscoveryCache: true
      });
      const launch = await launchClaudeAppProfile(configDir, profile, launchConfig);
      const spawnError = await waitForImmediateSpawnError(launch.child, 500);
      if (spawnError) {
        throw new Error(`Failed to open Claude App: ${spawnError}`);
      }
      process.stdout.write(`Opened Claude App with ${profile.name || profile.id}.\n`);
      return;
    }
    if (profile.agent === "zcode" && resolvedSurface === "app" && profileOptions.agentArgs.length === 0) {
      const launch = await launchZcodeAppProfile(configDir, profile, launchConfig);
      const spawnError = await waitForImmediateSpawnError(launch.child, 500);
      if (spawnError) {
        throw new Error(`Failed to open ZCode App: ${spawnError}`);
      }
      process.stdout.write(`Opened ZCode App with ${profile.name || profile.id}.\n`);
      return;
    }

    const plan = buildProfileLaunchPlan(configDir, profile, resolvedSurface, profileOptions.agentArgs, launchConfig);
    const bridge = plan.bridge && await startClientBridge(plan.bridge);
    try {
      process.exitCode = await runProfileChild(guardPrivateLaunch(plan), {
        ...process.env,
        ...plan.env,
        ...bridge?.env,
        ...botGatewayProfileEnv(launchConfig, profile, resolvedSurface)
      });
    } finally {
      bridge?.close();
    }
  } finally {
    profileGatewayLease?.release();
  }
}

function parseArgs(args: string[]): CliOptions {
  if (args[0] === "start") {
    return parseWebArgs(args.slice(1), "start");
  }
  if (args[0] === "ui") {
    return parseWebArgs(args.slice(1), "ui", true);
  }
  if (args[0] === "stop") {
    return parseStopArgs(args.slice(1));
  }
  if (args[0] === "serve" || args[0] === "web") {
    return parseWebArgs(args.slice(1), "web");
  }

  return parseProfileArgs(args);
}

function profileAppName(profile: Pick<ProfileConfig, "agent">): string {
  if (profile.agent === "claude-code" || profile.agent === "claude-desktop") {
    return "Claude App";
  }
  if (profile.agent === "zcode") {
    return "ZCode App";
  }
  if (profile.agent === "claude-design") {
    return "Claude Design";
  }
  return codexDesktopAppName;
}

function parseStopArgs(args: string[]): StopCliOptions {
  const options: StopCliOptions = {
    command: "stop",
    help: false
  };
  for (const arg of args) {
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    throw new Error(`Unknown stop option: ${arg}`);
  }
  return options;
}

function parseWebArgs(args: string[], command: WebCliOptions["command"], defaultOpen = false): WebCliOptions {
  const options: WebCliOptions = {
    command,
    daemon: false,
    daemonChild: false,
    ensureGatewayRunning: false,
    help: false,
    open: defaultOpen,
    profileManaged: false,
    startGateway: true
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--open") {
      options.open = true;
      continue;
    }
    if (arg === "--no-open") {
      options.open = false;
      continue;
    }
    if (arg === "--gateway") {
      options.startGateway = true;
      continue;
    }
    if (arg === "--no-gateway") {
      options.startGateway = false;
      continue;
    }
    if (arg === "--daemon" || arg === "--daemon-child") {
      if (arg === "--daemon") {
        options.daemon = true;
      } else {
        options.daemonChild = true;
      }
      continue;
    }
    if (arg === "--profile-managed") {
      options.profileManaged = true;
      continue;
    }
    if (arg === "--host") {
      index += 1;
      options.host = requiredArg(args[index], "--host");
      continue;
    }
    if (arg.startsWith("--host=")) {
      options.host = requiredArg(arg.slice("--host=".length), "--host");
      continue;
    }
    if (arg === "--port") {
      index += 1;
      options.port = parsePort(requiredArg(args[index], "--port"));
      continue;
    }
    if (arg.startsWith("--port=")) {
      options.port = parsePort(requiredArg(arg.slice("--port=".length), "--port"));
      continue;
    }
    throw new Error(`Unknown web option: ${arg}`);
  }
  return options;
}

async function startService(options: WebCliOptions): Promise<ServiceState> {
  const releaseStartLock = await acquireServiceStartLock();
  try {
    const current = readServiceState();
    const currentVerification = current ? await verifyServiceState(current) : undefined;
    if (current && currentVerification?.ok) {
      return reuseRunningService(current, options);
    }
    if (current) {
      clearServiceState(current.pid);
    }

    const serviceToken = generateServiceToken();
    const childArgs = [
      currentCliScript(),
      "serve",
      "--daemon-child",
      ...(options.profileManaged ? ["--profile-managed"] : []),
      ...(options.host ? ["--host", options.host] : []),
      ...(options.port ? ["--port", String(options.port)] : []),
      "--no-open",
      ...(options.startGateway ? [] : ["--no-gateway"])
    ];
    const child = spawn(process.execPath, childArgs, {
      detached: true,
      env: serviceChildEnv(serviceToken),
      stdio: "ignore",
      windowsHide: true
    });
    const spawnError = await waitForImmediateSpawnError(child, 1000);
    if (spawnError) {
      throw new Error(`Failed to start miwu service: ${spawnError}`);
    }
    child.unref();

    const state = await waitForServiceState(child.pid, serviceStartTimeoutMs);
    if (!state) {
      throw new Error(`miwu service did not report ready within ${serviceStartTimeoutMs}ms.`);
    }
    if (!options.silentStartup) process.stdout.write(`miwu service started at ${state.url} (pid ${state.pid}).\n`);
    if (options.open) {
      await openManagementUrl(state.url);
    }
    return state;
  } finally {
    releaseStartLock();
  }
}

async function reuseRunningService(current: ServiceState, options: WebCliOptions): Promise<ServiceState> {
  let state = current;
  if (options.startGateway && (!state.startGateway || options.ensureGatewayRunning)) {
    const gatewayStatus = await callServiceRpc<GatewayStatus>(state, "startGateway", options.profileManaged ? ["gateway-only"] : []);
    if (gatewayStatus.state !== "running") {
      throw new Error(gatewayStatus.lastError || "miwu service did not start the gateway.");
    }
    state = { ...state, startGateway: true };
  }
  if (!options.profileManaged && state.profileManaged) {
    state = { ...state, profileManaged: false };
  }
  if (state !== current) {
    writeServiceState(state);
  }
  if (!options.silentStartup) process.stdout.write(`miwu service is already running at ${state.url} (pid ${state.pid}).\n`);
  if (options.open) {
    await openManagementUrl(state.url);
  }
  return state;
}

async function openManagementUi(options: WebCliOptions): Promise<void> {
  await startService({
    ...options,
    command: "start"
  });
}

async function openManagementUrl(url: string): Promise<void> {
  try {
    await openSystemExternal(url);
    process.stdout.write(`Opened miwu management UI at ${url}\n`);
  } catch (error) {
    process.stderr.write(`Failed to open browser: ${formatError(error)}\n`);
    process.stdout.write(`miwu management UI is available at ${url}\n`);
  }
}

function serviceChildEnv(serviceToken: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  env[serviceInstanceTokenEnv] = serviceToken;
  const modelCatalogPath = resolveModelCatalogPath();
  if (modelCatalogPath) {
    env.MIWU_MODEL_CATALOG_PATH = modelCatalogPath;
  }
  if (process.versions.electron) {
    env.ELECTRON_RUN_AS_NODE = "1";
  } else {
    delete env.ELECTRON_RUN_AS_NODE;
  }
  return env;
}

async function runWebServer(options: WebCliOptions): Promise<void> {
  const runtime = await startWebManagementServer({
    host: options.host,
    open: options.open,
    port: options.port,
    startGateway: options.startGateway,
    gatewayOnly: options.profileManaged
  });
  const closeBridge = await startCliBridge("service", runLocalManagementAction).catch(async error => {
    await runtime.close();
    throw error;
  });
  if (options.daemonChild) {
    const serviceToken = process.env[serviceInstanceTokenEnv]?.trim() || undefined;
    writeServiceState({
      host: options.host,
      pid: process.pid,
      profileManaged: options.profileManaged,
      ...(serviceToken ? { serviceToken } : {}),
      startedAt: new Date().toISOString(),
      startGateway: options.startGateway,
      url: runtime.url
    });
  }
  process.stdout.write(`miwu web management is running at ${runtime.url}\n`);

  let closing = false;
  let profileLeaseMonitor: NodeJS.Timeout | undefined;
  let profileGatewayIdleSince: number | undefined;
  const shutdown = (signal: NodeJS.Signals) => {
    if (closing) {
      return;
    }
    closing = true;
    if (profileLeaseMonitor) {
      clearInterval(profileLeaseMonitor);
    }
    closeBridge();
    void runtime.close().finally(() => {
      if (options.daemonChild) {
        clearServiceState(process.pid);
      }
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  if (options.daemonChild && options.profileManaged) {
    profileLeaseMonitor = setInterval(() => {
      const state = readServiceState();
      if (!state || state.pid !== process.pid || !state.profileManaged) {
        if (profileLeaseMonitor) {
          clearInterval(profileLeaseMonitor);
          profileLeaseMonitor = undefined;
        }
        return;
      }
      if (activeProfileGatewayLeaseCount() > 0) {
        profileGatewayIdleSince = undefined;
        return;
      }
      profileGatewayIdleSince ??= Date.now();
      if (Date.now() - profileGatewayIdleSince >= profileGatewayIdleGraceMs) {
        shutdown("SIGTERM");
      }
    }, profileGatewayLeasePollMs);
    profileLeaseMonitor.unref?.();
  }
  await new Promise(() => undefined);
}

async function stopService(): Promise<void> {
  const state = readServiceState();
  if (!state) {
    process.stdout.write("miwu service is not running.\n");
    return;
  }
  const verification = await verifyServiceState(state);
  if (!verification.ok) {
    clearServiceState(state.pid);
    process.stdout.write("miwu service is not running.\n");
    return;
  }

  await callServiceRpc(state, "quitApp");
  const stopped = verification.trustedPid
    ? await waitForProcessExit(state.pid, serviceStopTimeoutMs)
    : await waitForServiceUnavailable(state, serviceStopTimeoutMs);
  if (!stopped) {
    throw new Error(`miwu service did not stop within ${serviceStopTimeoutMs}ms.`);
  }
  clearServiceState(state.pid);
  process.stdout.write("miwu service stopped.\n");
}

function printStartHelp(exitCode: number): void {
  const command = cliCommandName();
  const output = [
    "Usage:",
    `  ${command} start [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]`,
    "",
    "Options:",
    "  --daemon         Run the management server in the background (default for start).",
    "  --host <host>    Management server host. Defaults to MIWU_WEB_HOST or 127.0.0.1.",
    "  --port <port>    Management server port. Defaults to MIWU_WEB_PORT or 3458.",
    "  --open           Open the management page in the default browser.",
    "  --no-open        Do not open the management page.",
    "  --gateway        Start the configured model gateway (default).",
    "  --no-gateway     Start only the web management server.",
    "",
    "Environment:",
    "  MIWU_WEB_HOST        Default management server host.",
    "  MIWU_WEB_PORT        Default management server port.",
    "  MIWU_WEB_AUTH_TOKEN  Use this token for management UI and RPC authentication."
  ].join("\n");
  const stream = exitCode === 0 ? process.stdout : process.stderr;
  stream.write(`${output}\n`);
  process.exitCode = exitCode;
}

function printUiHelp(exitCode: number): void {
  const command = cliCommandName();
  const output = [
    "Usage:",
    `  ${command} ui [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]`,
    "",
    "Starts the background miwu service if needed and opens the management UI in the default browser.",
    "",
    "Options:",
    "  --daemon         Run the management server in the background (default for ui).",
    "  --host <host>    Management server host. Defaults to MIWU_WEB_HOST or 127.0.0.1.",
    "  --port <port>    Management server port. Defaults to MIWU_WEB_PORT or 3458.",
    "  --open           Open the management page (default).",
    "  --no-open        Start or find the service and print the management URL without opening a browser.",
    "  --gateway        Start the configured model gateway (default).",
    "  --no-gateway     Start only the web management server when the service is not already running.",
    "",
    "Environment:",
    "  MIWU_WEB_HOST        Default management server host.",
    "  MIWU_WEB_PORT        Default management server port.",
    "  MIWU_WEB_AUTH_TOKEN  Use this token for management UI and RPC authentication."
  ].join("\n");
  const stream = exitCode === 0 ? process.stdout : process.stderr;
  stream.write(`${output}\n`);
  process.exitCode = exitCode;
}

function printStopHelp(exitCode: number): void {
  const command = cliCommandName();
  const output = [
    "Usage:",
    `  ${command} stop`,
    "",
    `Stops the background miwu service started by \`${command} start\`.`
  ].join("\n");
  const stream = exitCode === 0 ? process.stdout : process.stderr;
  stream.write(`${output}\n`);
  process.exitCode = exitCode;
}

function printWebHelp(exitCode: number): void {
  const command = cliCommandName();
  const output = [
    "Usage:",
    `  ${command} serve [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]`,
    "",
    `Runs in the foreground by default. ${command} web is an alias.`,
    "",
    "Options:",
    "  --daemon         Start the management server in the background instead of the foreground.",
    "  --host <host>    Management server host. Defaults to MIWU_WEB_HOST or 127.0.0.1.",
    "  --port <port>    Management server port. Defaults to MIWU_WEB_PORT or 3458.",
    "  --open           Open the management page in the default browser.",
    "  --no-open        Do not open the management page (default).",
    "  --gateway        Start the configured model gateway (default).",
    "  --no-gateway     Start only the web management server.",
    "",
    "Environment:",
    "  MIWU_WEB_HOST        Default management server host.",
    "  MIWU_WEB_PORT        Default management server port.",
    "  MIWU_WEB_AUTH_TOKEN  Use this token for management UI and RPC authentication."
  ].join("\n");
  const stream = exitCode === 0 ? process.stdout : process.stderr;
  stream.write(`${output}\n`);
  process.exitCode = exitCode;
}

function readServiceState(): ServiceState | undefined {
  const file = serviceStateFile();
  if (!existsSync(file)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<ServiceState>;
    const pid = Number(parsed.pid);
    if (!Number.isInteger(pid) || pid <= 0 || typeof parsed.url !== "string") {
      return undefined;
    }
    return {
      host: parsed.host,
      pid,
      profileManaged: parsed.profileManaged === true,
      serviceToken: typeof parsed.serviceToken === "string" && parsed.serviceToken.trim() ? parsed.serviceToken.trim() : undefined,
      startedAt: parsed.startedAt || "",
      startGateway: parsed.startGateway !== false,
      url: parsed.url
    };
  } catch {
    return undefined;
  }
}

function writeServiceState(state: ServiceState): void {
  const file = serviceStateFile();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function clearServiceState(pid?: number): void {
  const state = readServiceState();
  if (pid !== undefined && state && state.pid !== pid) {
    return;
  }
  try {
    unlinkSync(serviceStateFile());
  } catch {
    // Stale state cleanup is best effort.
  }
}

function serviceStateFile(): string {
  return path.join(CONFIGDIR, serviceStateFileName);
}

type ProfileGatewayLease = {
  release: () => void;
};

function acquireManagedProfileGatewayLease(): ProfileGatewayLease | undefined {
  const state = readServiceState();
  return state?.profileManaged && isProcessRunning(state.pid)
    ? createProfileGatewayLease()
    : undefined;
}

function createProfileGatewayLease(): ProfileGatewayLease {
  const dir = profileGatewayLeaseDir();
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const file = path.join(dir, `${process.pid}-${randomBytes(12).toString("hex")}.json`);
  writeFileSync(file, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600
  });
  let released = false;
  return {
    release: () => {
      if (released) {
        return;
      }
      released = true;
      try {
        unlinkSync(file);
      } catch {
        // The service also removes stale leases after an abnormal client exit.
      }
    }
  };
}

function activeProfileGatewayLeaseCount(): number {
  let entries: string[];
  try {
    entries = readdirSync(profileGatewayLeaseDir());
  } catch {
    return 0;
  }
  let active = 0;
  for (const entry of entries) {
    const file = path.join(profileGatewayLeaseDir(), entry);
    const lease = readJsonRecord(file);
    const pid = Number(lease?.pid);
    if (!Number.isInteger(pid) || pid <= 0 || !isProcessRunning(pid)) {
      try {
        unlinkSync(file);
      } catch {
        // Stale lease cleanup is best effort.
      }
      continue;
    }
    active += 1;
  }
  return active;
}

function profileGatewayLeaseDir(): string {
  return path.join(CONFIGDIR, profileGatewayLeaseDirName);
}

async function acquireServiceStartLock(): Promise<() => void> {
  const file = path.join(CONFIGDIR, serviceStartLockFileName);
  const token = randomBytes(16).toString("hex");
  const deadline = Date.now() + serviceStartTimeoutMs + 5_000;
  mkdirSync(path.dirname(file), { recursive: true });

  while (Date.now() < deadline) {
    try {
      writeFileSync(file, `${JSON.stringify({ pid: process.pid, token })}\n`, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600
      });
      return () => {
        const lock = readJsonRecord(file);
        if (lock?.token !== token) {
          return;
        }
        try {
          unlinkSync(file);
        } catch {
          // Lock release is best effort; stale owners are cleaned below.
        }
      };
    } catch (error) {
      const code = errorCode(error);
      if (code !== "EEXIST") {
        throw error;
      }
      const lock = readJsonRecord(file);
      const ownerPid = Number(lock?.pid);
      if (!Number.isInteger(ownerPid) || ownerPid <= 0 || !isProcessRunning(ownerPid)) {
        try {
          unlinkSync(file);
        } catch {
          // Another starter may have replaced the lock; retry normally.
        }
        continue;
      }
      await delay(100);
    }
  }
  throw new Error(`Timed out waiting for the miwu service startup lock after ${serviceStartTimeoutMs + 5_000}ms.`);
}

function readJsonRecord(file: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}

function currentCliScript(): string {
  return __filename;
}

async function waitForServiceState(pid: number | undefined, timeoutMs: number): Promise<ServiceState | undefined> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const state = readServiceState();
    if (state && (!pid || state.pid === pid) && (await verifyServiceState(state)).ok) {
      return state;
    }
    await delay(150);
  }
  return undefined;
}

async function waitForProcessExit(pid: number, timeoutMs: number): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (!isProcessRunning(pid)) {
      return true;
    }
    await delay(150);
  }
  return !isProcessRunning(pid);
}

function isProcessRunning(pid: number | undefined): boolean {
  if (!pid || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : undefined;
    return code === "EPERM";
  }
}

type ServiceStateVerification =
  | { ok: true; trustedPid: boolean }
  | { ok: false };

type ServiceIdentity = {
  pid?: unknown;
  serviceTokenConfigured?: unknown;
  serviceTokenMatches?: unknown;
};

async function recognizesService(state: ServiceState): Promise<boolean> {
  const info = await callServiceRpc<{ name?: unknown }>(state, "getAppInfo").catch(() => undefined);
  return info?.name === APP_NAME;
}

async function verifyServiceState(state: ServiceState): Promise<ServiceStateVerification> {
  if (!isProcessRunning(state.pid)) {
    return { ok: false };
  }

  if (state.serviceToken) {
    const identity = await callServiceRpc<ServiceIdentity>(state, "getServiceIdentity", [state.serviceToken]).catch(() => undefined);
    if (identity?.serviceTokenMatches === true && Number(identity.pid) === state.pid) {
      return { ok: true, trustedPid: true };
    }
    return { ok: false };
  }

  return await recognizesService(state)
    ? { ok: true, trustedPid: false }
    : { ok: false };
}

async function waitForServiceUnavailable(state: ServiceState, timeoutMs: number): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (!(await recognizesService(state))) {
      return true;
    }
    await delay(150);
  }
  return !(await recognizesService(state));
}

async function callServiceRpc<T>(state: ServiceState, method: string, args: unknown[] = [], timeoutMs = serviceRpcTimeoutMs): Promise<T> {
  const endpoint = serviceRpcEndpoint(state.url);
  const authToken = serviceAuthToken(state.url);
  if (!endpoint || !authToken) {
    throw new Error("miwu service state does not include a usable management URL.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpoint, {
      body: JSON.stringify({ args, method }),
      headers: {
        "content-type": "application/json",
        [webAuthHeader]: authToken
      },
      method: "POST",
      signal: controller.signal
    });
    const payload = await response.json().catch(() => undefined) as { ok?: boolean; value?: T } | undefined;
    if (!response.ok || !payload?.ok) {
      throw new Error(`miwu service RPC ${method} failed with HTTP ${response.status}`);
    }
    return payload.value as T;
  } finally {
    clearTimeout(timer);
  }
}

function serviceRpcEndpoint(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}/api/miwu/rpc`;
  } catch {
    return undefined;
  }
}

function serviceAuthToken(url: string): string {
  try {
    return new URL(url).searchParams.get(webAuthQueryParam)?.trim() ?? "";
  } catch {
    return "";
  }
}

function generateServiceToken(): string {
  return randomBytes(32).toString("base64url");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function requiredArg(value: string | undefined, option: string): string {
  if (!value?.trim()) {
    throw new Error(`${option} requires a value.`);
  }
  return value.trim();
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid port: ${value}`);
  }
  return port;
}

function waitForImmediateSpawnError(child: ReturnType<typeof spawn>, timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (message: string | undefined) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      child.off("error", onError);
      child.off("spawn", onSpawn);
      resolve(message);
    };
    const onError = (error: Error) => finish(formatError(error));
    const onSpawn = () => finish(undefined);
    child.once("error", onError);
    child.once("spawn", onSpawn);
    timer = setTimeout(() => finish(undefined), timeoutMs);
    timer.unref?.();
  });
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

main().catch((error) => {
  reportError(error, argv.includes("--json"));
  process.exitCode = 1;
});
