import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readlinkSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { syncScienceDaemon } from "../agents/catalog/science";
import { configureDim, dimSocket } from "../agents/catalog/dim";
import { catalogConnection, catalogProfileDir, catalogSettings } from "@miwu/core/agents/catalog/profile-config";
import { checkPrivatePath } from "../agents/catalog/managed/files";
import { globalCatalogFiles, writeGlobalCatalogFiles } from "../agents/catalog/global-settings";
import { applyManagedClient, managedClientFiles, restoreInactiveClients } from "../agents/catalog/managed";
import { hasGlobalCatalogHome, isCatalogAgent, isManagedAgent } from "@miwu/core/contracts/agent-catalog";
import { fileContent } from "@miwu/core/contracts/agent-setup";
import { profileConnections } from "./connection-status";
import { CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY_ENV, CODEX_NATIVE_IMAGE_GENERATION_HEADER, CODEX_NATIVE_IMAGE_GENERATION_MARKER, NO_AVAILABLE_GATEWAY_MODELS_MESSAGE, agentDisplayName, availableGatewayModelIds, enforceSingleEnabledGlobalProfilePerAgent, hasAvailableGatewayModels, isGatewayProviderEnabled, type AppConfig, type ProfileApplyResult, type ProfileClientApplyStatus, type ProfileClientKind, type ProfileConfig } from "@miwu/core/contracts/app";
import { resolveRuntimeAppPath } from "@miwu/core/runtime/app-paths";
import { syncAntigravityTools } from "@miwu/core/agents/antigravity/mcp";
import { antigravityGatewayEnv } from "@miwu/core/agents/antigravity/launch";
import { CLAUDE_CODE_AUTH_MODE_ENV, resolveClaudeCodeGatewayAuthMode, type ClaudeCodeGatewayAuthMode } from "@miwu/core/agents/claude-code/auth-mode";
import { CLAUDE_CONFIG_DIR_ENV, claudeCodeConfigDirEnv, isDefaultClaudeConfigDir, resolveClaudeCodeGlobalConfigFile } from "@miwu/core/agents/claude-code/config-home";
import { updatePersistedApiKeys } from "@miwu/core/config/config-repository";
import { disableGlobalAgentProfile } from "@miwu/core/config/config";
import { botGatewayProfileEnv } from "@miwu/core/agents/bot-gateway/env";
import {
  CLAUDE_CODE_MANAGED_MODEL_ENV_KEYS,
  CLAUDE_CODE_MCP_CONFIG_ENV,
  CODEXL_CLAUDE_CODE_MCP_CONFIG_ENV,
  type ClaudeCodeModelSelection,
  claudeCodeFirstPartyProviderEnvKeys,
  claudeCodeGatewayCompatibilityEnvKeys,
  claudeCodeGatewayEnvKeys,
  claudeCodeWifEnvKeys,
  claudeCodeModelEnv,
  claudeCodeMcpConfigEnv,
  claudeCodeUtcTimezoneEnvOverride,
  clearClaudeCodeManagedModelEnv,
  isClaudeCodeManagedModelEnvKey,
  normalizeClaudeCodeClientModel
} from "@miwu/core/agents/claude-code/environment";
import { invalidClaudeAgentField } from "@miwu/core/agents/claude-code/subagents";
import { gatewayImageSearch, gatewayServerTools } from "@miwu/core/contracts/mcp";
import { writeCodexCompatibleAppModelCatalog } from "@miwu/core/agents/codex/app-launch";
import { codexCliMiddlewareRuntimeScript } from "@miwu/core/agents/codex/cli-middleware-runtime";
import { buildCodexModelCatalog, serializeCodexModelCatalog } from "@miwu/core/agents/codex/model-catalog";
import {
  isManagedKiloConfigContent,
  kiloProviderId,
  resolveKiloConfigFile,
  writeKiloGatewayConfig
} from "@miwu/core/agents/kilo/profile-config";
import {
  isManagedOpenCodeConfigContent,
  openCodeProviderId,
  resolveOpenCodeConfigFile,
  writeOpenCodeGatewayConfig
} from "@miwu/core/agents/opencode/profile-config";
import {
  piWrapperFilename,
  resolvePiAgentDir,
  writePiGatewayConfig
} from "@miwu/core/agents/pi/profile-config";
import { CONFIGDIR } from "@miwu/core/config/constants";
import { pruneInactiveProfileApiKeysFromList, syncProfileApiKeys } from "@miwu/core/profiles/api-key";
import { profileAllowedModels } from "@miwu/core/profiles/model-allowlist";
import { applyClaudeAppGatewayConfig, getClaudeAppGatewayPaths, refreshClaudeAppModelDiscoveryCache } from "@miwu/core/agents/claude-app/gateway-service";
import { resolveClaudeAppProfileUserDataDir } from "@miwu/core/agents/claude-app/launch";
import { resolveCodexConfigFile as launchConfigFile } from "./launch-core";
import { resolveZcodeConfigFile, writeZcodeGatewayConfig, zcodeHomeFromConfigFile } from "@miwu/core/agents/zcode/profile-config";
import { CONTEXT_ARCHIVE_MCP_SERVER_NAME } from "@miwu/core/gateway/context-archive";
import { claudeClientDiscoveryPayloads, createClaudeCliAutoCompactWindows } from "@miwu/core/gateway/features/model-discovery";
import { claudeCodeOneMillionContextSuffix } from "@miwu/core/gateway/internal/shared";
import { modelRegistryForConfig, normalizeRouteSelector } from "@miwu/core/routing/model-registry";
import { responsesTransportForModel } from "@miwu/core/providers/runtime-topology";
import { findModelCatalogEntry, modelCatalogMaxInputTokens, readCatalogCapability, type ModelCatalogEntry } from "@miwu/core/gateway/model-catalog";
import { windowsBatchEscapeValue as cmdValue, windowsBatchSetLine as cmdSetLine } from "@miwu/core/platform/windows-batch";
import {
  TOOL_HUB_MCP_RUNTIME_FILE_NAME,
  TOOL_HUB_MCP_SERVER_NAME,
  bundledToolHubMcpEntryPath,
  bundledToolHubMcpEntryPathCandidates,
  directAgentServer,
  directMcpServers,
  toolHubClaudeCodeMcpConfig,
  toolHubMcpRuntimeConfig,
  type ClaudeCodeMcpServerConfig,
  type ToolHubMcpRuntimeConfig
} from "@miwu/core/mcp/toolhub-config";
import { createToolHubRuntimeReader } from "../mcp/toolhub-runtime-reader";
import { getCatalogProviderId } from "@miwu/core/providers/model-catalog";
import { resolveUsageModelAttribution } from "@miwu/core/usage/model-attribution";

const managedRootStart = "# BEGIN MIWU managed profile";
const managedRootEnd = "# END MIWU managed profile";
const managedProviderStart = "# BEGIN MIWU managed Codex provider";
const managedProviderEnd = "# END MIWU managed Codex provider";
const managedToolHubMcpStart = "# BEGIN MIWU managed ToolHub MCP";
const managedToolHubMcpEnd = "# END MIWU managed ToolHub MCP";
const managedContextArchiveMcpStart = "# BEGIN MIWU managed Context Archive MCP";
const managedContextArchiveMcpEnd = "# END MIWU managed Context Archive MCP";
const managedConfiguredModelPrefix = "# MIWU configured model = ";
const originalBackupSuffix = ".miwu-original";
const originalMissingSuffix = ".miwu-original-missing";
const globalProfileTakeoverFile = path.join(CONFIGDIR, "global-profile-takeover.json");
const fallbackClientToken = "miwu-local";
const privateDirMode = 0o700;
const privateExecutableMode = 0o700;
const privateFileMode = 0o600;
const publicExecutableMode = 0o755;
const claudeCodeWifFederationRuleId = "miwu-local";
const claudeCodeWifOrganizationId = "miwu-local";
const claudeModelDiscoveryFingerprintStateFile = path.join(CONFIGDIR, "claude-model-discovery-fingerprint.json");
const claudeCodeNoProxyEnvKeys = [
  "NO_PROXY",
  "no_proxy"
] as const;
const claudeCodeApiKeyHelperConflictPaths = [
  "autoMode"
] as const;
let ownedGlobalProfileTakeovers: GlobalProfileTakeoverRecord[] | undefined;

type GlobalProfileTakeoverRecord = {
  agent: ProfileClientKind;
  codexHome?: string;
  configFile?: string;
  id: string;
  name: string;
  providerId?: string;
  settingsFile?: string;
};

type ApplyProfileConfigOptions = {
  retryApproval?: boolean;
  excludeAgents?: readonly ProfileClientKind[];
};

export async function recoverGlobalAgentProfile(profileId: string) {
  // Persist the opt-out before touching files, so a failed restore cannot cause
  // the next startup to silently reinstall the broken override.
  const config = await disableGlobalAgentProfile(profileId);
  const profile = config.profile.profiles.find(profile => profile.id === profileId)!;
  try {
    if (profile.agent === "claude-code") {
      const file = resolveClaudeCodeSettingsFile(profile);
      if (existsSync(file) && !parseJsonContent(readFileSync(file, "utf8"))) throw new Error("The current Claude Code settings file is not valid JSON.");
      const result = restoreGlobalConfigFile(file, {
        isManagedContent: (content) => {
          const settings = parseJsonContent(content);
          const env = settings && isRecord(settings.env) ? settings.env : {};
          return Boolean(settings && (isManagedClaudeCodeApiKeyHelper(settings.apiKeyHelper) ||
            (env.ANTHROPIC_FEDERATION_RULE_ID === claudeCodeWifFederationRuleId && env.ANTHROPIC_ORGANIZATION_ID === claudeCodeWifOrganizationId) ||
            claudeCodeGatewayEnvKeys.every(key => normalizeUrlForMatch(String(env[key] || "")) === normalizeUrlForMatch(gatewayEndpoint(config)))));
        },
        mode: privateFileMode,
        restoreContent: (current, original) => restoreClaudeCodeOwnedSettings(profile, current, original)
      });
      return { config, status: disabledRestoreStatus(profile.agent, file, "Claude Code profile is disabled.", result, profile.name || profile.id) };
    }
    return { config, status: disabledProfileStatus(profile) };
  } catch (error) {
    return { config, status: { client: profile.agent, enabled: false, ok: false, path: profilePath(profile),
      message: `This profile is disabled, but its original settings could not be restored: ${formatError(error)}` } };
  }
}

function restoreClaudeCodeOwnedSettings(profile: ProfileConfig, current: string, original: string): string {
  const settings = parseJsonContent(current);
  const saved = parseJsonContent(original);
  if (!settings || !saved) throw new Error("Cannot restore Claude Code settings: the current file or original backup is not valid JSON.");
  const next = cloneJsonObject(settings);
  const state = readClaudeCodeProfileSettingsState(profile);
  const stillOwned = (parts: string[]) => !state.applied ||
    state.applied[JSON.stringify(parts)] === claudeSettingFingerprint(readJsonPath(settings, parts));
  const env = isRecord(next.env) ? { ...next.env } : {};
  const savedEnv = isRecord(saved.env) ? saved.env : {};
  for (const key of new Set([...Object.keys(env), ...Object.keys(savedEnv), ...state.envKeys])) {
    const managedTimezone = key === "TZ" && env.TZ === "UTC";
    if (!isManagedClaudeCodeSettingsEnvKey(key) && !state.envKeys.includes(key) && !managedTimezone) continue;
    if (!stillOwned(["env", key])) continue;
    if (hasOwn(savedEnv, key)) env[key] = savedEnv[key]; else delete env[key];
  }
  if (Object.keys(env).length || hasOwn(saved, "env")) next.env = env; else delete next.env;
  if (stillOwned(["apiKeyHelper"]) && (state.applied || isManagedClaudeCodeApiKeyHelper(next.apiKeyHelper))) {
    if (hasOwn(saved, "apiKeyHelper")) next.apiKeyHelper = saved.apiKeyHelper; else delete next.apiKeyHelper;
  }
  const paths = state.applied ? new Set([...state.paths, ...claudeCodeApiKeyHelperConflictPaths]) : state.paths;
  for (const value of paths) {
    const parts = parseClaudeCodeSettingsPath(value);
    if (!stillOwned(parts)) continue;
    const originalValue = readJsonPath(saved, parts);
    deleteJsonPath(next, parts);
    if (originalValue === undefined) continue;
    let parent = next;
    for (const part of parts.slice(0, -1)) {
      if (!hasOwn(parent, part) || !isRecord(parent[part])) Object.defineProperty(parent, part, { value: {}, enumerable: true, writable: true, configurable: true });
      parent = parent[part] as Record<string, unknown>;
    }
    Object.defineProperty(parent, parts.at(-1)!, { value: originalValue, enumerable: true, writable: true, configurable: true });
  }
  return isDeepStrictEqual(next, saved) ? original : `${JSON.stringify(next, null, 2)}\n`;
}

// Resolve the selected key before starting the gateway, then install only
// this client's settings. A launch must not open unrelated import dialogs.
export async function prepareManagedProfile(config: AppConfig, id: string) {
  const profile = profileEntries(config).find(p => p.id === id);
  if (!profile?.enabled || !isManagedAgent(profile.agent)) throw new Error("Enable the managed profile before launching.");
  const agent = profile.agent;
  const token = hasAvailableGatewayModels(config)
    ? (await ensureProfileApiKeys(config, [profile])).get(profile.id) ?? "" : "";
  return async (retryApproval = false) => {
    const appliedAt = new Date().toISOString();
    const status = token
      ? await applyManagedClient(CONFIGDIR, config, profile, agent, token, retryApproval)
      : unavailableModelStatus(profile, profilePath(profile));
    const entry = { ...status, profileId: profile.id, appliedAt };
    profileConnections?.applied(entry);
    return entry;
  };
}

export async function retryManagedProfile(config: AppConfig, id: string): Promise<ProfileApplyResult> {
  const apply = await prepareManagedProfile(config, id);
  const entry = await apply(true);
  return { appliedAt: entry.appliedAt, enabled: true, clients: [entry] };
}

// Launching an isolated profile must not reapply other clients' shared settings.
export async function prepareProfileLaunch(config: AppConfig, profile: ProfileConfig) {
  if (profile.scope !== "miwu") {
    const applied = await applyProfileConfig(config);
    const failure = applied.clients.find(row => row.profileId === profile.id && !row.ok);
    if (failure) throw new Error(failure.message);
    return;
  }
  if (config.profile.enabled === false || !profile.enabled) throw new Error("Enable the profile before launching.");
  const token = (await ensureProfileApiKeys(config, [profile])).get(profile.id);
  if (!token) throw new Error("Missing profile API key.");
  const status = await applyProfileRuntimeConfig(config, profile, token);
  profileConnections?.applied({ ...status, profileId: profile.id, appliedAt: new Date().toISOString() });
  if (!status.ok) throw new Error(status.message);
}

export async function applyProfileConfig(
  config: AppConfig,
  options: ApplyProfileConfigOptions = {}
): Promise<ProfileApplyResult> {
  cleanupGeneratedBinBackups();
  const appliedAt = new Date().toISOString();
  const excludedAgents = new Set(options.excludeAgents ?? []);
  const allProfiles = profileEntries(config);
  if (!hasAvailableGatewayModels(config) || !allProfiles.some(p => p.enabled && p.agent === "claude-science" && p.scope === "global")) {
    await syncScienceDaemon();
  }
  const session = profileConnections;
  const profiles = allProfiles.filter(profile => {
    if (!excludedAgents.has(profile.agent)) return true;
    session?.skipped(profile);
    return false;
  });
  function record(profile: ProfileConfig, status: ProfileClientApplyStatus) {
    const entry = { ...status, profileId: profile.id, appliedAt };
    session?.applied(entry);
    return entry;
  }
  if (!excludedAgents.has("antigravity")) {
    const agy = allProfiles.filter(p => p.agent === "antigravity");
    const available = hasAvailableGatewayModels(config);
    const cleanup = (home: string) => {
      try {
        syncAntigravityTools(home);
      } catch (error) {
        // A read-only client config must not prevent other profiles applying.
        console.warn("Antigravity MCP cleanup failed:", formatError(error));
      }
    };
    if (!available || !agy.some(p => isGlobalProfile(p) && p.enabled)) cleanup(resolveRuntimeAppPath("home"));
    for (const profile of agy) {
      if (!isGlobalProfile(profile) && (!profile.enabled || !available)) cleanup(catalogProfileDir(CONFIGDIR, profile));
    }
  }
  cleanupInactiveOpenCodeWrappers(allProfiles);
  cleanupInactiveKiloWrappers(allProfiles);
  cleanupInactiveClaudeCodeGeneratedFiles(allProfiles);
  await pruneInactiveProfileApiKeys(config, allProfiles);
  const result: ProfileApplyResult = {
    appliedAt,
    clients: restoreInactiveClients(CONFIGDIR, allProfiles),
    enabled: profiles.some((profile) => profile.enabled)
  };
  const takeoverStatuses = synchronizeGlobalProfileTakeovers(
    profiles,
    result.enabled && hasAvailableGatewayModels(config),
    excludedAgents
  );

  if (!result.enabled) {
    result.clients.push(...profiles.map(profile => record(profile, disabledProfileStatus(profile))));
    result.clients.push(...takeoverStatuses);
    result.clients.push(...restoreInactiveGlobalProfileConfigs(profiles));
    return result;
  }

  if (!hasAvailableGatewayModels(config)) {
    const managedCleanupResult = cleanupManagedClaudeCodeToolHubArtifacts(profiles, { includeActive: true });
    result.clients.push(...profiles.map((profile) => {
      const cleanupResult = profile.agent === "claude-code"
        ? cleanupClaudeCodeUnavailableProfileArtifacts(profile)
        : { ok: true };
      const cleanupMessage = [managedCleanupResult, cleanupResult]
        .filter((item) => !item.ok)
        .map((item) => item.message)
        .filter(Boolean)
        .join("; ");
      const status = profile.enabled
        ? unavailableModelStatus(profile, profilePath(profile))
        : disabledProfileStatus(profile);
      if (cleanupMessage) {
        return record(profile, { ...status, ok: false, message: `Failed to clean stale ToolHub config: ${cleanupMessage}` });
      }
      return record(profile, profile.enabled ? { ...status, ok: true, skipped: true, changed: false } : status);
    }));
    result.clients.push(...takeoverStatuses);
    result.clients.push(...restoreInactiveGlobalProfileConfigs(profiles));
    return result;
  }

  const profileApiKeys = await ensureProfileApiKeys(config, profiles);

  for (const profile of profiles) {
    const token = profileApiKeys.get(profile.id) ?? fallbackClientToken;
    const status = profile.enabled && isManagedAgent(profile.agent)
      ? await applyManagedClient(CONFIGDIR, config, profile, profile.agent, profileApiKeys.get(profile.id) ?? "", options.retryApproval)
      : await applySingleProfile(config, profile, token, appliedAt);
    result.clients.push(record(profile, status));
  }
  syncClaudeCodeManagedGatewaySettings(config, profiles);
  result.clients.push(...takeoverStatuses);
  cleanupManagedClaudeCodeToolHubArtifacts(profiles, { includeActive: false });
  result.clients.push(...restoreInactiveGlobalProfileConfigs(profiles));
  return result;
}

function cleanupManagedClaudeCodeToolHubArtifacts(
  profiles: ProfileConfig[],
  options: { includeActive: boolean }
): { changed?: boolean; message?: string; ok: boolean } {
  const activeToolHubFiles = new Set(profiles
    .filter((profile) => profile.agent === "claude-code")
    .map((profile) => normalizedFileKey(claudeCodeToolHubMcpConfigFile(profile))));
  const activeGeneratedSettingsFiles = new Set(profiles
    .filter((profile) => profile.agent === "claude-code" && isGeneratedProfileScope(profile.scope))
    .map((profile) => normalizedFileKey(resolveClaudeCodeSettingsFile(profile))));
  const errors: string[] = [];
  let changed = false;

  for (const file of managedClaudeCodeToolHubMcpConfigFiles()) {
    if (!options.includeActive && activeToolHubFiles.has(normalizedFileKey(file))) {
      continue;
    }
    try {
      rmSync(file, { force: true });
      changed = true;
    } catch (error) {
      errors.push(`${file}: ${formatError(error)}`);
    }
  }

  for (const file of managedClaudeCodeSettingsFiles()) {
    if (!options.includeActive && activeGeneratedSettingsFiles.has(normalizedFileKey(file))) {
      continue;
    }
    try {
      changed = cleanupClaudeCodeToolHubSettingsFile(file, { backup: false }).changed || changed;
    } catch (error) {
      errors.push(`${file}: ${formatError(error)}`);
    }
  }

  return errors.length > 0
    ? { changed, message: errors.join("; "), ok: false }
    : { changed, ok: true };
}

function managedClaudeCodeToolHubMcpConfigFiles(): string[] {
  return managedClaudeCodeGeneratedFiles("toolhub-mcp.json");
}

function managedClaudeCodeSettingsFiles(): string[] {
  return managedClaudeCodeGeneratedFiles("settings.json");
}

function managedClaudeCodeGeneratedFiles(fileName: string): string[] {
  const profilesDir = path.join(CONFIGDIR, "profiles");
  let entries;
  try {
    entries = readdirSync(profilesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const profileDir = path.join(profilesDir, entry.name);
    for (const file of [
      path.join(profileDir, "claude", fileName),
      path.join(profileDir, "custom", "claude", fileName)
    ]) {
      if (existsSync(file)) {
        files.push(file);
      }
    }
  }
  return files;
}

function normalizedFileKey(file: string): string {
  const normalized = path.resolve(file);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function cleanupClaudeCodeToolHubSettingsFile(file: string, options: { backup: boolean }): { changed: boolean } {
  const settings = readJsonObject(file);
  const env = isRecord(settings.env) ? { ...settings.env } : {};
  if (!deleteClaudeCodeToolHubEnv(env)) {
    return { changed: false };
  }
  const content = `${JSON.stringify({ ...settings, env }, null, 2)}\n`;
  const writeResult = options.backup
    ? writeFileWithBackup(file, content, { mode: privateFileMode })
    : writeGeneratedFileIfChanged(file, content, { mode: privateFileMode });
  return { changed: writeResult.changed };
}

function deleteClaudeCodeToolHubEnv(env: Record<string, unknown>): boolean {
  let changed = false;
  for (const key of [CLAUDE_CODE_MCP_CONFIG_ENV, CODEXL_CLAUDE_CODE_MCP_CONFIG_ENV]) {
    if (key in env) {
      delete env[key];
      changed = true;
    }
  }
  return changed;
}

function cleanupClaudeCodeToolHubArtifacts(profile: ProfileConfig): { changed?: boolean; message?: string; ok: boolean } {
  try {
    let changed = false;
    const mcpConfigFile = claudeCodeToolHubMcpConfigFile(profile);
    if (existsSync(mcpConfigFile)) {
      rmSync(mcpConfigFile, { force: true });
      changed = true;
    }
    changed = cleanupClaudeCodeToolHubSettingsFile(resolveClaudeCodeSettingsFile(profile), { backup: true }).changed || changed;
    return { changed, ok: true };
  } catch (error) {
    return {
      message: formatError(error),
      ok: false
    };
  }
}

function cleanupClaudeCodeUnavailableProfileArtifacts(profile: ProfileConfig): { changed?: boolean; message?: string; ok: boolean } {
  const toolHubResult = cleanupClaudeCodeToolHubArtifacts(profile);
  const generatedResult = cleanupClaudeCodeGeneratedFiles(profile);
  return {
    changed: Boolean(toolHubResult.changed || generatedResult.changed),
    message: toolHubResult.message,
    ok: toolHubResult.ok
  };
}

export async function applyProfileRuntimeConfig(config: AppConfig, profile: ProfileConfig, token: string): Promise<ProfileClientApplyStatus> {
  cleanupGeneratedBinBackups();
  return applySingleProfile(config, profile, token, new Date().toISOString());
}

async function applySingleProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): Promise<ProfileClientApplyStatus> {
  if (isCatalogAgent(profile.agent) || (profile.scope === "global" && hasGlobalCatalogHome(profile.agent))) {
    if (!profile.enabled) return disabledProfileStatus(profile);
    const home = catalogProfileDir(CONFIGDIR, profile);
    const status = { appliedAt, client: profile.agent, enabled: true, path: home };
    try {
      if (profile.agent === "claude-science") {
        if (profile.scope === "global") {
          try {
            await syncScienceDaemon(catalogConnection(config, profile, token));
            return { ...status, ok: true, path: "", message: "Claude Science will connect through the shared daemon while miwu is running." };
          } catch {
            return { ...status, ok: false, path: "", message: "Install Claude Science in its standard location and quit any existing daemon before retrying. miwu could not verify its own daemon." };
          }
        }
        for (const name of [".claude-science", ".config", "roaming", "local"]) checkPrivatePath(CONFIGDIR, path.join(home, name));
        mkdirSync(home, { recursive: true, mode: privateDirMode });
      }
      if (profile.agent === "dim" && profile.scope === "global") {
        try {
          const result = await configureDim(catalogConnection(config, profile, token));
          return { ...status, ...result, ok: true, message: "Dim provider selected." };
        } catch {
          return { ...status, path: dimSocket(), ok: false, message: "Start the Dim v4 daemon and retry. Check the miwu provider in Dim." };
        }
      }
      if (profile.agent === "claude-desktop" && profile.scope === "global") {
        const { result } = applyClaudeAppGatewayConfig({ ...config, APIKEY: token, APIKEYS: [] }, { defaultModel: profile.model });
        return { ...status, path: result.configLibraryFile, ok: true, message: result.message };
      }
      const { files } = catalogSettings(CONFIGDIR, config, profile, token);
      if (profile.scope === "global") {
        const result = writeGlobalCatalogFiles(CONFIGDIR, profile.agent, files ?? {}, undefined, token, gatewayEndpoint(config));
        const toolsChanged = profile.agent === "antigravity" && syncAntigravityTools(resolveRuntimeAppPath("home"), config, token);
        return { ...status, ...result, changed: toolsChanged || result.changed, ok: true, message: "Global configuration ready." };
      }
      checkPrivatePath(CONFIGDIR, home);
      const entries = Object.entries(files ?? {});
      for (const [name] of entries) checkPrivatePath(home, path.join(home, name));
      let changed = false;
      for (const [filename, value] of entries) {
        const file = path.join(home, filename);
        const result = writeGeneratedFileIfChanged(file, fileContent(value), { mode: privateFileMode });
        changed ||= result.changed;
      }
      if (entries.length === 1) status.path = path.join(home, entries[0][0]);
      const message = entries.length ? "Isolated configuration ready." : "Configured at launch.";
      return { ...status, ok: true, changed, message };
    } catch (error) {
      return { ...status, ok: false, message: formatError(error) };
    }
  }
  switch (profile.agent) {
    case "antigravity": {
      if (!profile.enabled) return disabledProfileStatus(profile);
      const status = { appliedAt, client: profile.agent, enabled: true, path: CONFIGDIR };
      try {
        antigravityGatewayEnv(config, profile, token);
        const home = catalogProfileDir(CONFIGDIR, profile);
        for (const dir of [".gemini/config/config.json", ".antigravity/settings.json", "app", ".config", "local", "roaming"]) {
          checkPrivatePath(CONFIGDIR, path.join(home, dir));
        }
        mkdirSync(home, { recursive: true, mode: privateDirMode });
        const changed = syncAntigravityTools(home, config, token);
        status.path = home;
        return { ...status, changed, ok: true, message: "miwu will configure Antigravity when it starts." };
      } catch (error) {
        return { ...status, ok: false, message: formatError(error) };
      }
    }
    case "claude-code": return applyClaudeCodeProfile(config, profile, token, appliedAt);
    case "grok": return applyGrokProfile(config, profile, token, appliedAt);
    case "kimi": return applyKimiProfile(config, profile, token, appliedAt);
    case "pi": return applyPiProfile(config, profile, token, appliedAt);
    case "claude-design": return applyClaudeDesignProfile(profile, appliedAt);
    case "opencode": return applyOpenCodeProfile(config, profile, token, appliedAt);
    case "kilo": return applyKiloProfile(config, profile, token, appliedAt);
    case "zcode": return applyZcodeProfile(config, profile, token, appliedAt);
    case "workbuddy":
    case "codex": return applyCodexProfile(config, profile, token, appliedAt);
  }
}

function applyClaudeDesignProfile(profile: ProfileConfig, appliedAt: string): ProfileClientApplyStatus {
  return {
    appliedAt,
    client: "claude-design",
    enabled: profile.enabled,
    message: "Claude Design profile is managed by miwu Desktop.",
    ok: true,
    path: resolveUserPath(CONFIGDIR)
  };
}

function applyClaudeCodeProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): ProfileClientApplyStatus {
  const settingsFile = resolveClaudeCodeSettingsFile(profile);
  if (!profile.enabled) {
    cleanupClaudeCodeGeneratedFiles(profile);
    return restoreDisabledGlobalProfile(profile, settingsFile, "Claude Code profile is disabled.", claudeCodeManagedContentPredicate(profile));
  }

  try {
    const fingerprint = claudeProfileModelDiscoveryFingerprint(config, profile);
    if (fingerprint !== claudeProfileModelDiscoveryFingerprintState(profile.id)) {
      invalidateClaudeCodeGatewayModelCache(settingsFile);
      invalidateClaudeAppModelDiscoveryCache(profile);
      rememberClaudeProfileModelDiscoveryFingerprint(profile, fingerprint);
    }

    const endpoint = gatewayEndpoint(config);
    if (profile.surface !== "app" && profile.claudeAgents) {
      const invalid = invalidClaudeAgentField(profile.claudeAgents);
      if (invalid) throw new Error("Invalid Claude Code subagent field: " + invalid);
    }
    const currentSettings = readClaudeCodeSettingsObject(settingsFile);
    const authMode = resolveClaudeCodeGatewayAuthMode(profile);
    const profileSettingsState = readClaudeCodeProfileSettingsState(profile);
    const profileSettings = claudeCodeProfileSettings(profile, authMode);
    const profileSettingsEnv = withoutBotGatewayEnv(Object.fromEntries(stringRecord(profileSettings.env)));
    delete profileSettings.env;
    const profileEnvValues = profileEnv(profile);
    const managedProfileEnvKeys = uniqueStrings([
      ...Object.keys(profileSettingsEnv),
      ...Object.keys(profileEnvValues)
    ]);
    const managedSettingPaths = claudeCodeProfileSettingsPaths(profileSettings);
    const managedSettingComparePaths = uniquePathStrings([
      ...profileSettingsState.paths,
      ...managedSettingPaths,
      ...(authMode === "api-key-helper" ? claudeCodeApiKeyHelperConflictPaths : [])
    ]);
    const compatibleCurrentSettings = withoutClaudeCodeApiKeyHelperAuthConflicts(currentSettings, authMode);
    const settings = removeClaudeCodeProfileSettings(compatibleCurrentSettings, profileSettingsState.paths, managedSettingPaths);
    const settingsEnv = removeClaudeCodeProfileEnv(
      withoutBotGatewayEnv(Object.fromEntries(stringRecord(settings.env))),
      profileSettingsState.envKeys,
      managedProfileEnvKeys
    );
    delete settingsEnv[CLAUDE_CODE_MCP_CONFIG_ENV];
    delete settingsEnv[CODEXL_CLAUDE_CODE_MCP_CONFIG_ENV];
    const env = {
      ...settingsEnv,
      ...profileSettingsEnv,
      ...profileEnvValues
    };
    env.ANTHROPIC_BASE_URL = endpoint;
    env.ANTHROPIC_API_BASE_URL = endpoint;
    env.CLAUDE_AGENT_API_BASE_URL = endpoint;
    applyGatewayNoProxyEnv(env, config);
    applyClaudeCodeGatewayCompatibilityEnv(env);
    for (const key of claudeCodeFirstPartyProviderEnvKeys) {
      delete env[key];
    }
    for (const key of claudeCodeWifEnvKeys) {
      delete env[key];
    }
    clearClaudeCodeManagedModelEnv(env);
    Object.assign(env, claudeCodeProfileModelEnv(config, profile));
    const toolHubMcpConfigResult = writeClaudeCodeToolHubMcpConfig(config, profile, token);
    const mcpConfigEnv = claudeCodeMcpConfigEnv(toolHubMcpConfigResult.file);
    const timezoneEnv = claudeCodeUtcTimezoneEnvOverride();
    const wifResult = writeClaudeCodeWifIdentityToken(profile, token);
    const wifEnv = authMode === "wif" ? claudeCodeWifEnv(wifResult.file) : {};
    Object.assign(env, mcpConfigEnv, timezoneEnv, wifEnv);

    const helperResult = authMode === "api-key-helper" ? writeClaudeCodeApiKeyHelper(profile, token) : undefined;
    const legacyApiKeyHelperCleanupResult = authMode === "wif"
      ? cleanupClaudeCodeLegacyApiKeyHelper(profile)
      : { changed: false };
    const wrapperResult = writeClaudeCodeWrapper(config, profile, {
      remoteSyncApiKeyFile: wifResult.file,
      wifIdentityTokenFile: authMode === "wif" ? wifResult.file : undefined
    }, toolHubMcpConfigResult.file);
    const autoCompactResult = writeClaudeCodeAutoCompactWindowsCache(config, settingsFile);
    const nextSettings = claudeCodeNextSettings(settings, profileSettings, env, authMode, helperResult?.file);
    const managedEnvKeys = claudeCodeManagedSettingsEnvKeys(profileEnvValues, profileSettingsEnv, mcpConfigEnv, timezoneEnv, wifEnv);
    for (const key of profileSettingsState.envKeys) {
      managedEnvKeys.add(key);
    }
    const writeResult = writeClaudeCodeSettingsIfManagedChanged(settingsFile, currentSettings, nextSettings, managedEnvKeys, managedSettingComparePaths);
    if (isRecord(currentSettings.env)) {
      for (const key of Object.keys(currentSettings.env)) {
        if (isManagedClaudeCodeSettingsEnvKey(key)) managedEnvKeys.add(key);
      }
    }
    const settingsStateResult = writeClaudeCodeProfileSettingsState(profile, managedSettingPaths, managedProfileEnvKeys, nextSettings, managedEnvKeys);
    const changed = writeResult.changed ||
      settingsStateResult.changed ||
      Boolean(helperResult?.changed) ||
      wifResult.changed ||
      wrapperResult.changed ||
      toolHubMcpConfigResult.changed ||
      legacyApiKeyHelperCleanupResult.changed ||
      autoCompactResult.changed;
    return {
      appliedAt,
      backupFile: writeResult.backupFile ?? wrapperResult.backupFile ?? autoCompactResult.backupFile,
      changed,
      client: "claude-code",
      enabled: true,
      message: changed
        ? `Claude Code settings are managed by miwu (wrapper ${wrapperResult.file}).`
        : "Claude Code settings already match miwu.",
      ok: true,
      path: settingsFile
    };
  } catch (error) {
    return {
      client: "claude-code",
      enabled: true,
      message: formatError(error),
      ok: false,
      path: settingsFile
    };
  }
}

function invalidateClaudeCodeGatewayModelCache(settingsFile: string): void {
  const cacheFile = path.join(path.dirname(settingsFile), "cache", "gateway-models.json");
  rmSync(cacheFile, { force: true });
}

function invalidateClaudeAppModelDiscoveryCache(profile: ProfileConfig): void {
  refreshClaudeAppModelDiscoveryCache(resolveClaudeAppProfileUserDataDir(CONFIGDIR, profile));
}

function claudeProfileModelDiscoveryFingerprint(config: AppConfig, profile: ProfileConfig): string {
  const payloads = claudeClientDiscoveryPayloads(config, profile);
  return createHash("sha256")
    .update(JSON.stringify(payloads))
    .digest("hex");
}

function claudeProfileModelDiscoveryFingerprintState(profileId: string): string | undefined {
  const state = readClaudeModelDiscoveryFingerprintState();
  return isRecord(state) && typeof state[profileId] === "string" ? state[profileId] : undefined;
}

function rememberClaudeProfileModelDiscoveryFingerprint(profile: ProfileConfig, fingerprint: string): void {
  const state = readClaudeModelDiscoveryFingerprintState();
  const next = {
    ...(isRecord(state) ? state : {}),
    [profile.id]: fingerprint
  };
  writeClaudeModelDiscoveryFingerprintState(next);
}

function readClaudeModelDiscoveryFingerprintState(): Record<string, unknown> {
  if (!existsSync(claudeModelDiscoveryFingerprintStateFile)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(claudeModelDiscoveryFingerprintStateFile, "utf8")) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeClaudeModelDiscoveryFingerprintState(state: Record<string, unknown>): void {
  mkdirSync(path.dirname(claudeModelDiscoveryFingerprintStateFile), { recursive: true });
  writeFileSync(claudeModelDiscoveryFingerprintStateFile, `${JSON.stringify(state, null, 2)}\n`, { mode: privateFileMode });
}

function codexSupportsWebSockets(config: AppConfig, model: string): boolean {
  const target = modelRegistryForConfig(config).resolveProviderModel(model);
  if (!target) return false;
  const transport = responsesTransportForModel(target.provider, target.model);
  return transport === "websocket" || transport === "both";
}

function applyCodexProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): ProfileClientApplyStatus {
  const clientName = agentDisplayName(profile.agent);
  const configFile = resolveCodexConfigFile(profile);
  if (!profile.enabled) {
    return restoreDisabledGlobalProfile(
      profile,
      configFile,
      `${clientName} profile is disabled.`,
      (content) => isManagedCodexConfigContent(content, sanitizeCodexProviderId(profile.providerId || "") || "miwu")
    );
  }

  try {
    const endpoint = `${gatewayEndpoint(config).replace(/\/+$/g, "")}/v1`;
    const providerId = sanitizeCodexProviderId(profile.providerId || "") || "miwu";
    const providerName = profile.providerName?.trim() || "miwu";
    const model = normalizeClientModel(profile.model) || defaultClientModel(config);
    const source = existsSync(configFile) ? readFileSync(configFile, "utf8") : "";
    const configFormat = normalizeCodexConfigFormat(profile.configFormat);
    const modelCatalogFile = codexModelCatalogFile(configFile);
    const profileWithResolvedModel = { ...profile, model };
    const catalog = buildCodexModelCatalog(config, model, { allowedModels: profileAllowedModels(profileWithResolvedModel) });
    const json = serializeCodexModelCatalog(catalog);
    const modelCatalogResult = writeFileWithBackup(modelCatalogFile, json);
    const appModelCatalogResult = writeCodexCompatibleAppModelCatalog(CONFIGDIR, profileWithResolvedModel, config, { catalog, json });
    const showAllSessions = profile.agent === "zcode" || profile.agent === "workbuddy" ? false : Boolean(profile.showAllSessions);
    const toolHubMcpResult = writeCodexToolHubMcpRuntimeConfig(config, token);
    const nextConfig = buildCodexConfigToml(source, {
      supportsWebSockets: profile.agent === "codex" ? codexSupportsWebSockets(config, model) : undefined,
      isolatedIdentity: profile.agent === "codex" && profile.scope !== "global",
      baseUrl: endpoint,
      codexNativeImageGeneration: profile.agent === "codex" && profile.codexNativeImageGeneration === true,
      modelCatalogFile,
      configFormat,
      model,
      providerId,
      providerName,
      showAllSessions,
      token,
      codexLive: profile.agent === "codex" && gatewayServerTools(config)?.codexLive === true,
      directMcp: toolHubMcpResult.direct,
      toolHubMcp: toolHubMcpResult.runtime
    });
    const writeResult = writeFileWithBackup(configFile, nextConfig, { mode: privateFileMode });
    const separateProfileResult = maybeWriteSeparateCodexProfileFile(configFile, source, {
      configFormat,
      model,
      providerId,
      showAllSessions
    });
    const middlewareResult = profile.cliMiddleware
      ? writeCodexCliMiddleware(config, profile, {
          configFormat,
          configFile,
          modelCatalogFile,
          model,
          providerId
        })
      : undefined;
    const changed = writeResult.changed ||
      modelCatalogResult.changed ||
      appModelCatalogResult.changed ||
      toolHubMcpResult.changed ||
      Boolean(separateProfileResult?.changed) ||
      Boolean(middlewareResult?.changed);
    const extras = [
      modelCatalogFile ? `catalog ${modelCatalogFile}` : "",
      appModelCatalogResult.file ? `app catalog ${appModelCatalogResult.file}` : "",
      appModelCatalogResult.legacyAuthBackup ? `retired legacy login ${appModelCatalogResult.legacyAuthBackup}` : "",
      appModelCatalogResult.workbuddyModelsConfig?.file ? `workbuddy models ${appModelCatalogResult.workbuddyModelsConfig.file}` : "",
      toolHubMcpResult.file ? `toolhub runtime ${toolHubMcpResult.file}` : "",
      separateProfileResult?.file ? `profile ${separateProfileResult.file}` : "",
      middlewareResult?.file ? `middleware ${middlewareResult.file}` : ""
    ].filter(Boolean);
    return {
      appliedAt,
      backupFile: writeResult.backupFile,
      changed,
      client: profile.agent,
      enabled: true,
      message: changed
        ? `${clientName} config is managed by miwu${extras.length ? ` (${extras.join(", ")})` : ""}.`
        : `${clientName} config already matches miwu.`,
      ok: true,
      path: configFile
    };
  } catch (error) {
    return {
      client: profile.agent,
      enabled: true,
      message: formatError(error),
      ok: false,
      path: configFile
    };
  }
}

function applyGrokProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): ProfileClientApplyStatus {
  const wrapperFile = grokWrapperPath(profile);
  if (!profile.enabled) {
    return disabledStatus("grok", wrapperFile, "Grok CLI profile is disabled.");
  }

  try {
    const model = normalizeClientModel(profile.model) || defaultClientModel(config);
    const wrapperResult = writeGrokWrapper(config, profile, token, model);
    return {
      appliedAt,
      changed: wrapperResult.changed,
      client: "grok",
      enabled: true,
      message: wrapperResult.changed
        ? `Grok CLI is configured to use miwu (wrapper ${wrapperResult.file}).`
        : "Grok CLI already points to miwu.",
      ok: true,
      path: wrapperResult.file
    };
  } catch (error) {
    return {
      client: "grok",
      enabled: true,
      message: formatError(error),
      ok: false,
      path: wrapperFile
    };
  }
}

function applyKimiProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): ProfileClientApplyStatus {
  const wrapperFile = kimiWrapperPath(profile);
  if (!profile.enabled) {
    return disabledStatus("kimi", wrapperFile, "Kimi CLI profile is disabled.");
  }

  try {
    const models = kimiProfileModels(config, profile);
    const model = models[0];
    const wrapperResult = writeKimiWrapper(config, profile, token, model, models);
    return {
      appliedAt,
      changed: wrapperResult.changed,
      client: "kimi",
      enabled: true,
      message: wrapperResult.changed
        ? `Kimi CLI is configured to use miwu (wrapper ${wrapperResult.file}).`
        : "Kimi CLI already points to miwu.",
      ok: true,
      path: wrapperResult.file
    };
  } catch (error) {
    return {
      client: "kimi",
      enabled: true,
      message: formatError(error),
      ok: false,
      path: wrapperFile
    };
  }
}

function applyPiProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): ProfileClientApplyStatus {
  const wrapperFile = piWrapperPath(profile);
  if (!profile.enabled) {
    return disabledStatus("pi", wrapperFile, "Pi profile is disabled.");
  }

  try {
    const model = normalizeClientModel(profile.model) || defaultClientModel(config);
    const wrapperResult = writePiWrapper(config, profile, token, model);
    return {
      appliedAt,
      changed: wrapperResult.changed,
      client: "pi",
      enabled: true,
      message: wrapperResult.changed
        ? `Pi is configured to use miwu (config ${wrapperResult.configFile}, wrapper ${wrapperResult.file}).`
        : "Pi config already matches miwu.",
      ok: true,
      path: wrapperResult.configFile
    };
  } catch (error) {
    return {
      client: "pi",
      enabled: true,
      message: formatError(error),
      ok: false,
      path: wrapperFile
    };
  }
}

function applyOpenCodeProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): ProfileClientApplyStatus {
  const configFile = resolveOpenCodeConfigFile(CONFIGDIR, profile);
  const providerId = openCodeProviderId(profile);
  if (!profile.enabled) {
    return restoreDisabledGlobalProfile(
      profile,
      configFile,
      "OpenCode profile is disabled.",
      (content) => isManagedOpenCodeConfigContent(content, providerId)
    );
  }

  try {
    const configResult = writeOpenCodeGatewayConfig(CONFIGDIR, config, profile, token, { backup: true });
    const wrapperResult = writeOpenCodeWrapper(profile, configResult.file, configResult.inlineConfig);
    return {
      appliedAt,
      backupFile: configResult.backupFile,
      changed: configResult.changed || wrapperResult.changed,
      client: "opencode",
      enabled: true,
      message: configResult.changed || wrapperResult.changed
        ? `OpenCode is configured to use miwu (config ${configResult.file}, wrapper ${wrapperResult.file}).`
        : "OpenCode config already matches miwu.",
      ok: true,
      path: configResult.file
    };
  } catch (error) {
    return {
      client: "opencode",
      enabled: true,
      message: formatError(error),
      ok: false,
      path: configFile
    };
  }
}

function applyKiloProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): ProfileClientApplyStatus {
  const configFile = resolveKiloConfigFile(CONFIGDIR, profile);
  const providerId = kiloProviderId(profile);
  if (!profile.enabled) {
    return restoreDisabledGlobalProfile(
      profile,
      configFile,
      "Kilo CLI profile is disabled.",
      (content) => isManagedKiloConfigContent(content, providerId)
    );
  }

  try {
    const configResult = writeKiloGatewayConfig(CONFIGDIR, config, profile, token, { backup: true });
    const wrapperResult = writeKiloWrapper(profile, configResult.file, configResult.inlineConfig);
    return {
      appliedAt,
      backupFile: configResult.backupFile,
      changed: configResult.changed || wrapperResult.changed,
      client: "kilo",
      enabled: true,
      message: configResult.changed || wrapperResult.changed
        ? `Kilo CLI is configured to use miwu (config ${configResult.file}, wrapper ${wrapperResult.file}).`
        : "Kilo CLI config already matches miwu.",
      ok: true,
      path: configResult.file
    };
  } catch (error) {
    return {
      client: "kilo",
      enabled: true,
      message: formatError(error),
      ok: false,
      path: configFile
    };
  }
}

function applyZcodeProfile(config: AppConfig, profile: ProfileConfig, token: string, appliedAt: string): ProfileClientApplyStatus {
  const configFile = resolveCodexConfigFile(profile);
  if (!profile.enabled) {
    return restoreDisabledZcodeProfile(profile, configFile);
  }

  try {
    const providerId = sanitizeCodexProviderId(profile.providerId || "") || "miwu";
    const model = normalizeClientModel(profile.model) || defaultClientModel(config);
    const configResult = writeZcodeGatewayConfig(config, profile, token, { backup: isGlobalProfile(profile), configFile });
    const middlewareResult = profile.cliMiddleware
      ? writeCodexCliMiddleware(config, profile, {
          configFile,
          configFormat: normalizeCodexConfigFormat(profile.configFormat),
          model,
          modelCatalogFile: zcodeMiddlewareModelCatalogFile(configFile),
          providerId
        })
      : undefined;
    const changed = configResult.changed || Boolean(middlewareResult?.changed);
    const extras = [
      middlewareResult?.file ? `middleware ${middlewareResult.file}` : ""
    ].filter(Boolean);
    return {
      appliedAt,
      backupFile: configResult.backupFile,
      changed,
      client: "zcode",
      enabled: true,
      message: changed
        ? `ZCode config is managed by miwu${extras.length ? ` (${extras.join(", ")})` : ""}.`
        : "ZCode config already matches miwu.",
      ok: true,
      path: configResult.file
    };
  } catch (error) {
    return {
      client: "zcode",
      enabled: true,
      message: formatError(error),
      ok: false,
      path: configFile
    };
  }
}

function profileEntries(config: AppConfig): ProfileConfig[] {
  const profiles = enforceSingleEnabledGlobalProfilePerAgent(config.profile.profiles);
  if (config.profile.enabled !== false) {
    return profiles;
  }
  return profiles.map((profile) => profile.enabled ? { ...profile, enabled: false } : profile);
}

async function ensureProfileApiKeys(config: AppConfig, profiles: ProfileConfig[]): Promise<Map<string, string>> {
  let tokens = new Map<string, string>();
  config.APIKEYS = await updatePersistedApiKeys((current) => {
    const result = syncProfileApiKeys(current, profiles);
    tokens = result.tokens;
    return result.apiKeys;
  });
  config.APIKEY = config.APIKEYS[0]?.key ?? "";
  return tokens;
}

async function pruneInactiveProfileApiKeys(config: AppConfig, profiles: ProfileConfig[]): Promise<void> {
  config.APIKEYS = await updatePersistedApiKeys((current) =>
    pruneInactiveProfileApiKeysFromList(current, profiles).apiKeys
  );
  config.APIKEY = config.APIKEYS[0]?.key ?? "";
}

// Resolve paths through the same functions used by apply. This never reads or writes client files.
export function previewGlobalProfileFiles(input: Pick<ProfileConfig, "agent" | "settingsFile" | "configFile" | "codexHome">): string[] {
  const profile: ProfileConfig = {
    agent: input.agent, configFile: input.configFile, settingsFile: input.settingsFile, codexHome: input.codexHome,
    id: "preview", name: "preview", enabled: true, model: "", scope: "global"
  };
  if (profile.agent === "dim") return [dimSocket()];
  if (profile.agent === "claude-desktop") {
    const paths = getClaudeAppGatewayPaths();
    return [paths.rootConfigFile, paths.configLibraryFile, paths.metaFile];
  }
  if (isManagedAgent(profile.agent)) return managedClientFiles(CONFIGDIR, profile.agent);
  if (hasGlobalCatalogHome(profile.agent)) return globalCatalogFiles(profile.agent);
  if (!["claude-code", "opencode", "kilo", "zcode", "workbuddy", "codex"].includes(profile.agent)) return [];
  const file = profilePath(profile);
  return ["codex", "workbuddy"].includes(profile.agent) ? [file, codexModelCatalogFile(file)] : [file];
}

function profilePath(profile: ProfileConfig): string {
  if (isCatalogAgent(profile.agent)) return catalogProfileDir(CONFIGDIR, profile);
  if (profile.agent === "antigravity") return CONFIGDIR;
  return profile.agent === "claude-code"
    ? resolveClaudeCodeSettingsFile(profile)
    : profile.agent === "grok"
      ? grokWrapperPath(profile)
      : profile.agent === "kimi"
        ? kimiWrapperPath(profile)
        : profile.agent === "pi"
          ? path.join(resolvePiAgentDir(CONFIGDIR, profile), "models.json")
          : profile.agent === "claude-design"
            ? CONFIGDIR
            : profile.agent === "opencode"
              ? resolveOpenCodeConfigFile(CONFIGDIR, profile)
              : profile.agent === "kilo"
                ? resolveKiloConfigFile(CONFIGDIR, profile)
                : resolveCodexConfigFile(profile);
}

function resolveClaudeCodeSettingsFile(profile: ProfileConfig): string {
  if (isGeneratedProfileScope(profile.scope)) {
    return path.join(miwuManagedProfileDir(profile), "claude", "settings.json");
  }
  return resolveUserPath(profile.settingsFile || "~/.claude/settings.json");
}

function claudeCodeToolHubMcpConfigFile(profile: ProfileConfig): string {
  return path.join(miwuManagedProfileDir(profile), "claude", "toolhub-mcp.json");
}

function claudeCodeProfileSettingsStateFile(profile: ProfileConfig): string {
  return path.join(miwuManagedProfileDir(profile), "claude", "settings-state.json");
}

function readClaudeCodeProfileSettingsState(profile: ProfileConfig) {
  const state = readJsonObject(claudeCodeProfileSettingsStateFile(profile));
  const paths = Array.isArray(state.paths)
    ? state.paths.filter((item): item is string => typeof item === "string")
    : [];
  const envKeys = Array.isArray(state.envKeys)
    ? state.envKeys.filter((item): item is string => typeof item === "string")
    : [];
  return {
    applied: state.file === resolveClaudeCodeSettingsFile(profile) && isRecord(state.applied) ? state.applied : undefined,
    envKeys: uniqueStrings(envKeys),
    paths: uniquePathStrings(paths)
  };
}

function claudeCodeManagedContentPredicate(profile: ProfileConfig): (content: string) => boolean {
  const profileSettings = claudeCodeProfileSettings(profile);
  delete profileSettings.env;
  const managedSettingPaths = uniquePathStrings([
    ...readClaudeCodeProfileSettingsState(profile).paths,
    ...claudeCodeProfileSettingsPaths(profileSettings)
  ]);
  return (content) => isManagedClaudeCodeSettingsContent(content, managedSettingPaths);
}

function claudeSettingFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value) ?? "absent").digest("hex");
}

function writeClaudeCodeProfileSettingsState(
  profile: ProfileConfig,
  paths: string[],
  envKeys: string[],
  settings: Record<string, unknown>,
  managedEnvKeys: Set<string>
): { changed: boolean } {
  const file = claudeCodeProfileSettingsStateFile(profile);
  // The user can edit the global file while the gateway runs. Remember only
  // fingerprints of managed fields, never a second copy of their credentials.
  const applied: Record<string, string> = {};
  if (isGlobalProfile(profile)) {
    const env = isRecord(settings.env) ? settings.env : {};
    // Keep fingerprints for absent model keys too. Applying the profile twice
    // must not lose track of model overrides deleted by the first apply.
    const keys = new Set([...managedEnvKeys, ...CLAUDE_CODE_MANAGED_MODEL_ENV_KEYS, ...Object.keys(env).filter(isManagedClaudeCodeSettingsEnvKey)]);
    const ownedPaths = isManagedClaudeCodeApiKeyHelper(settings.apiKeyHelper) ? [...paths, ...claudeCodeApiKeyHelperConflictPaths] : paths;
    for (const parts of [["apiKeyHelper"], ...ownedPaths.map(parseClaudeCodeSettingsPath), ...Array.from(keys, key => ["env", key])]) {
      applied[JSON.stringify(parts)] = claudeSettingFingerprint(readJsonPath(settings, parts));
    }
  }
  const content = `${JSON.stringify({
    version: 1,
    ...(isGlobalProfile(profile) && { file: resolveClaudeCodeSettingsFile(profile), applied }),
    envKeys: uniqueStrings(envKeys),
    paths: uniquePathStrings(paths)
  }, null, 2)}\n`;
  return writeGeneratedFileIfChanged(file, content, { mode: privateFileMode });
}

function writeClaudeCodeToolHubMcpConfig(config: AppConfig, profile: ProfileConfig, token: string): { changed: boolean; file?: string } {
  const file = claudeCodeToolHubMcpConfigFile(profile);
  const entryPath = path.join(CONFIGDIR, "bin", TOOL_HUB_MCP_RUNTIME_FILE_NAME);
  const mcpConfig = toolHubClaudeCodeMcpConfig(config, {
    entryPath,
    resolver: {
      apiKey: token,
      baseUrl: `${gatewayEndpoint(config).replace(/\/+$/g, "")}/v1`,
      model: toolHubResolverModel(config)
    }
  });
  if (!mcpConfig) {
    if (existsSync(file)) {
      rmSync(file, { force: true });
      return { changed: true };
    }
    return { changed: false };
  }

  const usesRuntime = Object.values(mcpConfig.mcpServers).some(server => "command" in server && server.args?.[0] === entryPath);
  const runtimeResult = usesRuntime ? ensureToolHubMcpRuntimeFile(entryPath) : { changed: false };
  const writeResult = writeGeneratedFileIfChanged(file, `${JSON.stringify(mcpConfig, null, 2)}\n`, { mode: privateFileMode });
  return { changed: runtimeResult.changed || writeResult.changed, file };
}

type CodexDirectServer = {
  server: ClaudeCodeMcpServerConfig;
  name: string;
  requestTimeoutMs: number;
  startupTimeoutMs: number;
};

function writeCodexToolHubMcpRuntimeConfig(config: AppConfig, token: string): {
  changed: boolean; file?: string; runtime?: ToolHubMcpRuntimeConfig; direct: CodexDirectServer[];
} {
  const entryPath = path.join(CONFIGDIR, "bin", TOOL_HUB_MCP_RUNTIME_FILE_NAME);
  const runtime = toolHubMcpRuntimeConfig(config, undefined, {
    entryPath,
    resolver: {
      apiKey: token,
      baseUrl: `${gatewayEndpoint(config).replace(/\/+$/g, "")}/v1`,
      model: toolHubResolverModel(config)
    }
  });
  const direct = directMcpServers(config, token).map(server => ({
    name: server.name, requestTimeoutMs: server.requestTimeoutMs, startupTimeoutMs: server.startupTimeoutMs,
    server: directAgentServer(server, "codex", entryPath)
  }));
  if (!runtime && !direct.some(({ server }) => "command" in server && server.args?.[0] === entryPath)) {
    return { changed: false, direct };
  }

  const runtimeResult = ensureToolHubMcpRuntimeFile(entryPath);
  return {
    direct,
    changed: runtimeResult.changed,
    file: entryPath,
    runtime
  };
}

const readToolHubRuntime = createToolHubRuntimeReader(bundledToolHubMcpEntryPath(), bundledToolHubMcpEntryPathCandidates);

export function ensureToolHubMcpRuntimeFile(file: string, required = true): { changed: boolean } {
  const script = readToolHubRuntime();
  if (!script) {
    if (!required) return { changed: false };
    throw new Error("ToolHub MCP runtime was not found. Rebuild or reinstall miwu and try again.");
  }
  return writeGeneratedFileIfChanged(file, script, { mode: publicExecutableMode });
}

function resolveCodexConfigFile(profile: ProfileConfig): string {
  if (profile.agent === "zcode") {
    return launchConfigFile(CONFIGDIR, profile);
  }
  if (isGeneratedProfileScope(profile.scope)) {
    return path.join(miwuManagedProfileDir(profile), codexConfigSubdir(profile.agent), "config.toml");
  }
  const codexHome = profile.codexHome?.trim();
  if (codexHome) {
    return path.join(resolveUserPath(codexHome), "config.toml");
  }
  return resolveUserPath(profile.configFile || defaultCodexConfigFile(profile.agent));
}

function codexModelCatalogFile(configFile: string): string {
  return path.join(path.dirname(configFile), "miwu-model-catalog.json");
}

function zcodeMiddlewareModelCatalogFile(configFile: string): string {
  return path.join(path.dirname(configFile), "miwu-zcode-middleware-model-catalog.json");
}

function miwuManagedProfileDir(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent);
  const baseDir = path.join(CONFIGDIR, "profiles", slug || "profile");
  return profile.scope === "custom" ? path.join(baseDir, "custom") : baseDir;
}

function buildCodexConfigToml(
  source: string,
  values: {
    supportsWebSockets?: boolean;
    isolatedIdentity?: boolean;
    baseUrl: string;
    codexNativeImageGeneration: boolean;
    modelCatalogFile: string;
    configFormat: "legacy" | "separate_profile_files";
    model: string;
    providerId: string;
    providerName: string;
    showAllSessions: boolean;
    token: string;
    codexLive: boolean;
    directMcp: CodexDirectServer[];
    toolHubMcp?: ToolHubMcpRuntimeConfig;
  }
): string {
  let content = removeManagedMarkerLines(removeManagedDirectServers(source), [
    managedRootStart,
    managedRootEnd,
    managedProviderStart,
    managedProviderEnd,
    managedToolHubMcpStart,
    managedToolHubMcpEnd,
    managedContextArchiveMcpStart,
    managedContextArchiveMcpEnd
  ]);
  content = removeCodexProviderTable(content, values.providerId);
  content = removeCodexMcpServerTable(content, TOOL_HUB_MCP_SERVER_NAME, { includeChildTables: !values.toolHubMcp });
  content = removeCodexMcpServerTable(content, CONTEXT_ARCHIVE_MCP_SERVER_NAME, { includeChildTables: true });
  if (values.configFormat === "separate_profile_files") {
    content = removeCodexProfileTable(content, values.providerId);
  }
  const imageHeader = updateCodexImageGenerationHeader(content, values.providerId, values.codexNativeImageGeneration);
  content = imageHeader.content;

  const firstTableIndex = firstTomlTableIndex(content);
  const liveSetting = 'web_search = "live" # managed by ToolHub';
  const rootSource = (firstTableIndex === -1 ? content : content.slice(0, firstTableIndex))
    .split("\n").filter(line => line.trim() !== liveSetting).join("\n");
  const restSource = firstTableIndex === -1 ? "" : content.slice(firstTableIndex);
  const modelAssignment = managedModelAssignment(rootSource, values.model);
  const showAllSessionsAssignment = rootTomlAssignment(rootSource, "show_all_sessions")
    ?? (values.showAllSessions ? "show_all_sessions = true" : undefined);
  const cleanedRoot = removeManagedConfiguredModelLine(removeRootTomlKeys(
    rootSource,
    ["model", "model_catalog_json", "model_provider", "show_all_sessions", ...(values.isolatedIdentity ? ["cli_auth_credentials_store"] : [])]
  ));
  const rootBlock = [
    managedRootStart,
    `model_provider = ${tomlString(values.providerId)}`,
    ...(values.isolatedIdentity ? ['cli_auth_credentials_store = "file"'] : []),
    modelAssignment,
    ...(values.codexLive && !rootTomlAssignment(rootSource, "web_search") ? [liveSetting] : []),
    `model_catalog_json = ${tomlString(values.modelCatalogFile)}`,
    `${managedConfiguredModelPrefix}${tomlString(values.model)}`,
    ...(showAllSessionsAssignment ? [showAllSessionsAssignment] : []),
    managedRootEnd,
    ""
  ].join("\n");
  const providerBlock = [
    "",
    managedProviderStart,
    `[model_providers.${tomlKey(values.providerId)}]`,
    `name = ${tomlString(values.providerName)}`,
    `base_url = ${tomlString(values.baseUrl)}`,
    `experimental_bearer_token = ${tomlString(values.token)}`,
    'wire_api = "responses"',
    ...(values.supportsWebSockets === undefined ? [] : [`supports_websockets = ${values.supportsWebSockets}`]),
    ...(imageHeader.inline ? [`http_headers = ${tomlInlineStringTable({ [CODEX_NATIVE_IMAGE_GENERATION_HEADER]: CODEX_NATIVE_IMAGE_GENERATION_MARKER })}`] : []),
    managedProviderEnd,
    ""
  ].join("\n");
  const directBlock = buildCodexDirectServers(values.directMcp, restSource);
  const toolHubMcpBlock = buildCodexToolHubMcpBlock(values.toolHubMcp);

  return `${rootBlock}${trimLeadingBlankLines(cleanedRoot)}${restSource}${providerBlock}${directBlock}${toolHubMcpBlock}`.replace(/\n{4,}/g, "\n\n\n");
}

function updateCodexImageGenerationHeader(content: string, providerId: string, enabled: boolean): { content: string; inline: boolean } {
  const headerTables = [providerId, tomlQuotedKey(providerId)].map((key) => `[model_providers.${key}.http_headers]`);
  const lines = content.split("\n");
  const start = lines.findIndex((line) => headerTables.includes(line.split("#", 1)[0].trim()));
  if (start < 0) return { content, inline: enabled };

  const nextTable = lines.findIndex((line, index) => index > start && /^\s*\[/.test(line));
  const end = nextTable < 0 ? lines.length : nextTable;
  const marker = `${CODEX_NATIVE_IMAGE_GENERATION_HEADER} = ${tomlString(CODEX_NATIVE_IMAGE_GENERATION_MARKER)}`;
  const headers = lines.slice(start + 1, end).filter((line) => line.trim() !== marker);
  // Honor an explicit actor header and avoid defining the same TOML table twice.
  if (enabled && !headers.some((line) => /^\s*["']?x-openai-actor-authorization["']?\s*=/i.test(line))) {
    headers.unshift(marker);
  }
  lines.splice(start + 1, end - start - 1, ...headers);
  return { content: lines.join("\n"), inline: false };
}

// Only replace complete generated tables. Keep user-defined servers, including
// those with the same name, and any additional per-tool permission tables.
function removeManagedDirectServers(source: string): string {
  return source.replace(/^# BEGIN MIWU direct MCP\r?\n\[mcp_servers\.[^\n]+\]\r?\n(?:[a-z_]+ = [^\n]*\n)*# END MIWU direct MCP\r?\n?/gm, "");
}

function buildCodexDirectServers(entries: CodexDirectServer[], source: string): string {
  const tables = new Set(source.split(/\r?\n/).map(line => line.trim().replace(/\s*#.*$/, "")));
  return entries.map(({ name, server, startupTimeoutMs, requestTimeoutMs }) => {
    if ([tomlKey(name), tomlQuotedKey(name), "'" + name + "'"].some(key => tables.has("[mcp_servers." + key + "]"))) return "";
    const lines = "command" in server ? [
      "command = " + tomlString(server.command),
      "args = " + tomlStringArray(server.args ?? []),
      ...(server.cwd ? ["cwd = " + tomlString(server.cwd)] : []),
      ...(server.env && Object.keys(server.env).length ? ["env = " + tomlInlineStringTable(server.env)] : [])
    ] : [
      "url = " + tomlString(server.url),
      ...(server.headers && Object.keys(server.headers).length ? ["http_headers = " + tomlInlineStringTable(server.headers)] : [])
    ];
    return [
      "", "# BEGIN MIWU direct MCP", "[mcp_servers." + tomlKey(name) + "]", ...lines,
      "startup_timeout_sec = " + Math.max(1, Math.ceil(startupTimeoutMs / 1000)),
      "tool_timeout_sec = " + Math.max(1, Math.ceil(requestTimeoutMs / 1000)),
      "# END MIWU direct MCP", ""
    ].join("\n");
  }).join("");
}

function buildCodexToolHubMcpBlock(runtime: ToolHubMcpRuntimeConfig | undefined): string {
  if (!runtime) {
    return "";
  }

  const serverTable = `mcp_servers.${tomlKey(TOOL_HUB_MCP_SERVER_NAME)}`;
  return [
    "",
    managedToolHubMcpStart,
    `[${serverTable}]`,
    `command = ${tomlString(runtime.command)}`,
    `args = ${tomlStringArray(runtime.args)}`,
    "",
    `[${serverTable}.env]`,
    ...Object.entries(runtime.env).map(([key, value]) => `${tomlKey(key)} = ${tomlString(value)}`),
    managedToolHubMcpEnd,
    ""
  ].join("\n");
}

function maybeWriteSeparateCodexProfileFile(
  configFile: string,
  source: string,
  values: {
    configFormat: "legacy" | "separate_profile_files";
    model: string;
    providerId: string;
    showAllSessions: boolean;
  }
): { changed: boolean; file: string } | undefined {
  if (values.configFormat !== "separate_profile_files") {
    return undefined;
  }
  const file = path.join(path.dirname(configFile), `${values.providerId}.config.toml`);
  const previous = existsSync(file)
    ? readFileSync(file, "utf8")
    : legacyCodexProfileTableBody(source, values.providerId);
  const next = buildSeparateCodexProfileToml(previous, values);
  const writeResult = writeFileWithBackup(file, next, { mode: privateFileMode });
  return {
    changed: writeResult.changed,
    file
  };
}

function buildSeparateCodexProfileToml(
  source: string,
  values: {
    model: string;
    providerId: string;
    showAllSessions: boolean;
  }
): string {
  const firstTableIndex = firstTomlTableIndex(source);
  const rootSource = firstTableIndex === -1 ? source : source.slice(0, firstTableIndex);
  let restSource = firstTableIndex === -1 ? "" : source.slice(firstTableIndex);
  restSource = removeCodexMcpServerTable(restSource, TOOL_HUB_MCP_SERVER_NAME, { includeChildTables: true });
  restSource = removeCodexMcpServerTable(restSource, CONTEXT_ARCHIVE_MCP_SERVER_NAME, { includeChildTables: true });
  const modelAssignment = managedModelAssignment(rootSource, values.model);
  const showAllSessionsAssignment = rootTomlAssignment(rootSource, "show_all_sessions")
    ?? (values.showAllSessions ? "show_all_sessions = true" : undefined);
  const cleanedRoot = removeManagedConfiguredModelLine(removeRootTomlKeys(
    rootSource,
    ["model", "model_provider", "show_all_sessions"]
  ));
  const rootBlock = [
    `model_provider = ${tomlString(values.providerId)}`,
    modelAssignment,
    `${managedConfiguredModelPrefix}${tomlString(values.model)}`,
    ...(showAllSessionsAssignment ? [showAllSessionsAssignment] : []),
    ""
  ].join("\n");
  return ensureTrailingNewline(`${rootBlock}${trimLeadingBlankLines(cleanedRoot)}${restSource}`.replace(/\n{4,}/g, "\n\n\n"));
}

function claudeCodeNextSettings(
  settings: Record<string, unknown>,
  profileSettings: Record<string, unknown>,
  env: Record<string, string>,
  authMode: ClaudeCodeGatewayAuthMode,
  apiKeyHelperFile: string | undefined
): Record<string, unknown> {
  const mergedSettings = mergeClaudeCodeSettings(settings, profileSettings);
  if (authMode === "api-key-helper" && apiKeyHelperFile) {
    return {
      ...mergedSettings,
      apiKeyHelper: process.platform === "win32" ? `"${apiKeyHelperFile}"` : apiKeyHelperFile,
      env
    };
  }
  return {
    ...withoutManagedClaudeCodeApiKeyHelper(mergedSettings),
    env
  };
}

function claudeCodeProfileSettings(
  profile: ProfileConfig,
  authMode = resolveClaudeCodeGatewayAuthMode(profile)
): Record<string, unknown> {
  return withoutClaudeCodeApiKeyHelperAuthConflicts(sanitizeClaudeCodeJsonObject(profile.claudeSettings), authMode);
}

function withoutClaudeCodeApiKeyHelperAuthConflicts(
  settings: Record<string, unknown>,
  authMode: ClaudeCodeGatewayAuthMode
): Record<string, unknown> {
  if (authMode !== "api-key-helper" || settings.autoMode !== true) {
    return settings;
  }
  const compatibleSettings = { ...settings };
  delete compatibleSettings.autoMode;
  return compatibleSettings;
}

function sanitizeClaudeCodeJsonObject(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    return {};
  }
  const result: Record<string, unknown> = {};
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const key = rawKey.trim();
    if (!key || key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    const item = sanitizeClaudeCodeJsonValue(rawValue);
    if (item !== undefined) {
      result[key] = item;
    }
  }
  return result;
}

function sanitizeClaudeCodeJsonValue(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    return value
      .map(sanitizeClaudeCodeJsonValue)
      .filter((item) => item !== undefined);
  }
  if (isRecord(value)) {
    return sanitizeClaudeCodeJsonObject(value);
  }
  return undefined;
}

function mergeClaudeCodeSettings(
  settings: Record<string, unknown>,
  profileSettings: Record<string, unknown>
): Record<string, unknown> {
  const merged = { ...settings };
  for (const [key, value] of Object.entries(profileSettings)) {
    const current = merged[key];
    merged[key] = isRecord(current) && isRecord(value)
      ? mergeClaudeCodeSettings(current, value)
      : value;
  }
  return merged;
}

function removeClaudeCodeProfileSettings(
  settings: Record<string, unknown>,
  previousPaths: string[],
  currentPaths: string[]
): Record<string, unknown> {
  const currentPathSet = new Set(currentPaths);
  const removedPaths = previousPaths.filter((item) => !currentPathSet.has(item));
  if (removedPaths.length === 0) {
    return settings;
  }

  const next = cloneJsonObject(settings);
  for (const item of removedPaths) {
    deleteJsonPath(next, parseClaudeCodeSettingsPath(item));
  }
  return next;
}

function removeClaudeCodeProfileEnv(
  env: Record<string, string>,
  previousKeys: string[],
  currentKeys: string[]
): Record<string, string> {
  const currentKeySet = new Set(currentKeys);
  const removedKeys = previousKeys.filter((key) => !currentKeySet.has(key));
  if (removedKeys.length === 0) {
    return env;
  }
  const next = { ...env };
  for (const key of removedKeys) {
    delete next[key];
  }
  return next;
}

function cloneJsonObject(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function claudeCodeProfileSettingsPaths(settings: Record<string, unknown>): string[] {
  return uniquePathStrings(collectClaudeCodeSettingsPaths(settings));
}

function collectClaudeCodeSettingsPaths(value: unknown, parent: string[] = []): string[] {
  if (!isRecord(value) || Object.keys(value).length === 0) {
    return parent.length ? [formatClaudeCodeSettingsPath(parent)] : [];
  }
  return Object.entries(value).flatMap(([key, item]) => {
    const nextParent = [...parent, key];
    if (isRecord(item) && Object.keys(item).length > 0) {
      return collectClaudeCodeSettingsPaths(item, nextParent);
    }
    return [formatClaudeCodeSettingsPath(nextParent)];
  });
}

function formatClaudeCodeSettingsPath(pathParts: string[]): string {
  return pathParts.join(".");
}

function parseClaudeCodeSettingsPath(value: string): string[] {
  return value.split(".").map((part) => part.trim()).filter(Boolean);
}

function uniquePathStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = formatClaudeCodeSettingsPath(parseClaudeCodeSettingsPath(value));
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function deleteJsonPath(target: Record<string, unknown>, pathParts: string[]): boolean {
  if (pathParts.length === 0) {
    return false;
  }
  const [key, ...rest] = pathParts;
  if (!key || !hasOwn(target, key)) {
    return false;
  }
  if (rest.length === 0) {
    delete target[key];
    return true;
  }
  const child = target[key];
  if (!isRecord(child)) {
    return false;
  }
  const changed = deleteJsonPath(child, rest);
  if (changed && Object.keys(child).length === 0) {
    delete target[key];
  }
  return changed;
}

function writeClaudeCodeWifIdentityToken(profile: ProfileConfig, token: string): { changed: boolean; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const file = path.join(binDir, claudeCodeWifIdentityTokenFilename(profile));
  const writeResult = writeGeneratedFileIfChanged(file, `${token}\n`, { mode: privateFileMode });
  return {
    changed: writeResult.changed,
    file
  };
}

function claudeCodeWifIdentityTokenFilename(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent) || "claude-code";
  return process.platform === "win32"
    ? `miwu-claude-code-wif-token-${slug}.txt`
    : `miwu-claude-code-wif-token-${slug}`;
}

function writeClaudeCodeApiKeyHelper(profile: ProfileConfig, token: string): { changed: boolean; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const file = path.join(binDir, claudeCodeLegacyApiKeyHelperFilename(profile));
  const content = process.platform === "win32"
    ? claudeCodeApiKeyHelperCmdScript(token)
    : claudeCodeApiKeyHelperShellScript(token);
  const writeResult = writeGeneratedFileIfChanged(file, content, { mode: privateExecutableMode });
  return {
    changed: writeResult.changed,
    file
  };
}

function cleanupClaudeCodeLegacyApiKeyHelper(profile: ProfileConfig): { changed: boolean } {
  const file = path.join(CONFIGDIR, "bin", claudeCodeLegacyApiKeyHelperFilename(profile));
  if (!existsSync(file)) {
    return { changed: false };
  }
  rmSync(file, { force: true });
  return { changed: true };
}

function claudeCodeLegacyApiKeyHelperFilename(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent) || "claude-code";
  return process.platform === "win32"
    ? `miwu-claude-code-api-key-${slug}.cmd`
    : `miwu-claude-code-api-key-${slug}`;
}

function claudeCodeApiKeyHelperShellScript(token: string): string {
  return [
    "#!/bin/sh",
    `printf '%s\\n' ${shellQuote(token)}`,
    ""
  ].join("\n");
}

function claudeCodeApiKeyHelperCmdScript(token: string): string {
  return [
    "@echo off",
    `echo ${cmdValue(token)}`,
    ""
  ].join("\r\n");
}

function cleanupClaudeCodeGeneratedFiles(profile: ProfileConfig): { changed: boolean } {
  const binDir = path.join(CONFIGDIR, "bin");
  let changed = false;
  for (const fileName of [claudeCodeLegacyApiKeyHelperFilename(profile), claudeCodeWifIdentityTokenFilename(profile), claudeCodeWrapperFilename(profile), claudeCodeAgentsFilename(profile)]) {
    const file = path.join(binDir, fileName);
    if (!existsSync(file)) {
      continue;
    }
    rmSync(file, { force: true });
    changed = true;
  }
  return { changed };
}

function claudeCodeWifEnv(identityTokenFile: string): Record<string, string> {
  return {
    ANTHROPIC_FEDERATION_RULE_ID: claudeCodeWifFederationRuleId,
    ANTHROPIC_IDENTITY_TOKEN_FILE: identityTokenFile,
    ANTHROPIC_ORGANIZATION_ID: claudeCodeWifOrganizationId
  };
}

function writeClaudeCodeWrapper(
  config: AppConfig,
  profile: ProfileConfig,
  auth: { remoteSyncApiKeyFile: string; wifIdentityTokenFile?: string },
  mcpConfigFile: string | undefined
): { backupFile?: string; changed: boolean; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const runtimeFile = path.join(binDir, codexMiddlewareRuntimeFilename());
  const runtimeResult = writeGeneratedFileIfChanged(runtimeFile, codexCliMiddlewareRuntimeScript(), { mode: publicExecutableMode });
  const agentsFile = path.join(binDir, claudeCodeAgentsFilename(profile));
  const agentsChanged = hasClaudeCodeAgents(profile)
    ? writeGeneratedFileIfChanged(agentsFile, JSON.stringify(profile.claudeAgents), { mode: privateFileMode }).changed
    : false;
  const file = path.join(binDir, claudeCodeWrapperFilename(profile));
  const content = process.platform === "win32"
    ? claudeCodeWrapperCmdScript(config, profile, runtimeFile, auth, mcpConfigFile)
    : claudeCodeWrapperShellScript(config, profile, runtimeFile, auth, mcpConfigFile);
  const writeResult = writeGeneratedFileIfChanged(file, content, { mode: privateExecutableMode });
  return {
    changed: writeResult.changed || runtimeResult.changed || agentsChanged,
    file
  };
}

function hasClaudeCodeAgents(profile: ProfileConfig): boolean {
  return profile.surface !== "app" && Object.keys(profile.claudeAgents ?? {}).length > 0;
}

function claudeCodeAgentsFilename(profile: ProfileConfig): string {
  return claudeCodeWrapperFilename(profile) + ".agents.json";
}

function claudeCodeWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent).toLowerCase() || "claude-code";
  return process.platform === "win32"
    ? `miwu-claude-code-wrapper-${slug}.cmd`
    : `miwu-claude-code-wrapper-${slug}`;
}

function claudeCodeWrapperShellScript(
  config: AppConfig,
  profile: ProfileConfig,
  runtimeFile: string,
  auth: { remoteSyncApiKeyFile: string; wifIdentityTokenFile?: string },
  mcpConfigFile: string | undefined
): string {
  const realClaude = profile.env?.MIWU_CLAUDE_CODE_BIN?.trim() || "claude";
  const surface = normalizeProfileSurface(profile.surface);
  const remoteEndpoint = `${gatewayEndpoint(config)}/__miwu/remote`;
  const settingsDir = path.dirname(resolveClaudeCodeSettingsFile(profile));
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => key !== "MIWU_CLAUDE_CODE_BIN" && !isClaudeCodeManagedModelEnvKey(key) && !isClaudeCodeFirstPartyProviderEnvKey(key) && !isClaudeCodeWifEnvKey(key))
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`);
  const botEnvExports = shellBotGatewayEnvExports(config, profile);
  return [
    "#!/bin/sh",
    ...envExports,
    ...claudeCodeFirstPartyProviderEnvKeys.map((key) => `unset ${key}`),
    ...(isDefaultClaudeConfigDir(settingsDir) ? [`unset ${CLAUDE_CONFIG_DIR_ENV}`] : []),
    ...shellEnvExports(claudeCodeRuntimeEnv(config, profile, settingsDir, auth.wifIdentityTokenFile)),
    ...shellEnvExports(claudeCodeMcpConfigEnv(mcpConfigFile)),
    ...shellEnvExports(claudeCodeUtcTimezoneEnvOverride()),
    `: "\${MIWU_PROFILE_SURFACE:=${surface}}"`,
    "export MIWU_PROFILE_SURFACE",
    ...botEnvExports,
    `export MIWU_CLAUDE_CODE_WRAPPER=1`,
    `export MIWU_CLAUDE_CODE_AGENTS_FILE=${shellQuote(hasClaudeCodeAgents(profile) ? path.join(CONFIGDIR, "bin", claudeCodeAgentsFilename(profile)) : "")}`,
    `export MIWU_REAL_CLAUDE_CODE_BIN=${shellQuote(realClaude)}`,
    `export CODEXL_CLAUDE_CODE_BIN=${shellQuote(realClaude)}`,
    `if [ -z "\${MIWU_REMOTE_SYNC_ENABLED:-}" ]; then MIWU_REMOTE_SYNC_ENABLED=1; fi`,
    `if [ -z "\${MIWU_REMOTE_SYNC_ENDPOINT:-}" ]; then MIWU_REMOTE_SYNC_ENDPOINT=${shellQuote(remoteEndpoint)}; fi`,
    `if [ -z "\${MIWU_REMOTE_SYNC_API_KEY_FILE:-}" ]; then MIWU_REMOTE_SYNC_API_KEY_FILE=${shellQuote(auth.remoteSyncApiKeyFile)}; fi`,
    `if [ -z "\${MIWU_REMOTE_SYNC_PROFILE_ID:-}" ]; then MIWU_REMOTE_SYNC_PROFILE_ID=${shellQuote(profile.id || profile.name || "claude-code")}; fi`,
    `if [ -z "\${MIWU_REMOTE_SYNC_PROFILE_NAME:-}" ]; then MIWU_REMOTE_SYNC_PROFILE_NAME=${shellQuote(profile.name || profile.id || "Claude Code")}; fi`,
    "export MIWU_REMOTE_SYNC_ENABLED MIWU_REMOTE_SYNC_ENDPOINT MIWU_REMOTE_SYNC_API_KEY_FILE MIWU_REMOTE_SYNC_PROFILE_ID MIWU_REMOTE_SYNC_PROFILE_NAME",
    ...nodeRuntimeShellExecLines(runtimeFile),
    ""
  ].join("\n");
}

function claudeCodeWrapperCmdScript(
  config: AppConfig,
  profile: ProfileConfig,
  runtimeFile: string,
  auth: { remoteSyncApiKeyFile: string; wifIdentityTokenFile?: string },
  mcpConfigFile: string | undefined
): string {
  const realClaude = profile.env?.MIWU_CLAUDE_CODE_BIN?.trim() || "claude";
  const surface = normalizeProfileSurface(profile.surface);
  const remoteEndpoint = `${gatewayEndpoint(config)}/__miwu/remote`;
  const settingsDir = path.dirname(resolveClaudeCodeSettingsFile(profile));
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => key !== "MIWU_CLAUDE_CODE_BIN" && !isClaudeCodeManagedModelEnvKey(key) && !isClaudeCodeFirstPartyProviderEnvKey(key) && !isClaudeCodeWifEnvKey(key))
    .map(([key, value]) => cmdSetLine(key, value));
  const botEnvExports = cmdBotGatewayEnvExports(config, profile);
  return [
    "@echo off",
    ...envExports,
    ...claudeCodeFirstPartyProviderEnvKeys.map((key) => cmdSetLine(key, "")),
    ...(isDefaultClaudeConfigDir(settingsDir) ? [cmdSetLine(CLAUDE_CONFIG_DIR_ENV, "")] : []),
    ...cmdEnvExports(claudeCodeRuntimeEnv(config, profile, settingsDir, auth.wifIdentityTokenFile)),
    ...cmdEnvExports(claudeCodeMcpConfigEnv(mcpConfigFile)),
    ...cmdEnvExports(claudeCodeUtcTimezoneEnvOverride()),
    `if not defined MIWU_PROFILE_SURFACE ${cmdSetLine("MIWU_PROFILE_SURFACE", surface)}`,
    ...botEnvExports,
    cmdSetLine("MIWU_CLAUDE_CODE_WRAPPER", "1"),
    cmdSetLine("MIWU_CLAUDE_CODE_AGENTS_FILE", hasClaudeCodeAgents(profile) ? path.join(CONFIGDIR, "bin", claudeCodeAgentsFilename(profile)) : ""),
    cmdSetLine("MIWU_REAL_CLAUDE_CODE_BIN", realClaude),
    cmdSetLine("CODEXL_CLAUDE_CODE_BIN", realClaude),
    `if not defined MIWU_REMOTE_SYNC_ENABLED ${cmdSetLine("MIWU_REMOTE_SYNC_ENABLED", "1")}`,
    `if not defined MIWU_REMOTE_SYNC_ENDPOINT ${cmdSetLine("MIWU_REMOTE_SYNC_ENDPOINT", remoteEndpoint)}`,
    `if not defined MIWU_REMOTE_SYNC_API_KEY_FILE ${cmdSetLine("MIWU_REMOTE_SYNC_API_KEY_FILE", auth.remoteSyncApiKeyFile)}`,
    `if not defined MIWU_REMOTE_SYNC_PROFILE_ID ${cmdSetLine("MIWU_REMOTE_SYNC_PROFILE_ID", profile.id || profile.name || "claude-code")}`,
    `if not defined MIWU_REMOTE_SYNC_PROFILE_NAME ${cmdSetLine("MIWU_REMOTE_SYNC_PROFILE_NAME", profile.name || profile.id || "Claude Code")}`,
    ...nodeRuntimeCmdExecLines(runtimeFile),
    ""
  ].join("\r\n");
}

function writeOpenCodeWrapper(
  profile: ProfileConfig,
  configFile: string,
  inlineConfig: string
): { changed: boolean; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const file = openCodeWrapperPath(profile);
  const content = process.platform === "win32"
    ? openCodeWrapperCmdScript(profile, configFile, inlineConfig)
    : openCodeWrapperShellScript(profile, configFile, inlineConfig);
  const writeResult = writeGeneratedFileIfChanged(file, content, { mode: privateExecutableMode });
  return { changed: writeResult.changed, file };
}

function openCodeWrapperPath(profile: ProfileConfig): string {
  return path.join(CONFIGDIR, "bin", openCodeWrapperFilename(profile));
}

function openCodeWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent).toLowerCase() || "opencode";
  return process.platform === "win32"
    ? `miwu-opencode-wrapper-${slug}.cmd`
    : `miwu-opencode-wrapper-${slug}`;
}

function openCodeWrapperShellScript(profile: ProfileConfig, configFile: string, inlineConfig: string): string {
  const realOpenCode = profile.env?.MIWU_OPENCODE_BIN?.trim() || profile.env?.OPENCODE_BIN?.trim() || "opencode";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => !isOpenCodeManagedEnvKey(key))
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`);
  return [
    "#!/bin/sh",
    ...envExports,
    `export OPENCODE_CONFIG=${shellQuote(configFile)}`,
    `export OPENCODE_CONFIG_CONTENT=${shellQuote(inlineConfig)}`,
    "export OPENCODE_CLIENT=cli",
    "export MIWU_PROFILE_SURFACE=cli",
    `exec ${shellQuote(realOpenCode)} "$@"`,
    ""
  ].join("\n");
}

function openCodeWrapperCmdScript(profile: ProfileConfig, configFile: string, inlineConfig: string): string {
  const realOpenCode = profile.env?.MIWU_OPENCODE_BIN?.trim() || profile.env?.OPENCODE_BIN?.trim() || "opencode";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => !isOpenCodeManagedEnvKey(key))
    .map(([key, value]) => cmdSetLine(key, value));
  return [
    "@echo off",
    ...envExports,
    cmdSetLine("OPENCODE_CONFIG", configFile),
    cmdSetLine("OPENCODE_CONFIG_CONTENT", inlineConfig),
    cmdSetLine("OPENCODE_CLIENT", "cli"),
    cmdSetLine("MIWU_PROFILE_SURFACE", "cli"),
    `${cmdQuote(realOpenCode)} %*`,
    "exit /b %ERRORLEVEL%",
    ""
  ].join("\r\n");
}

function isOpenCodeManagedEnvKey(key: string): boolean {
  return key === "MIWU_OPENCODE_BIN" ||
    key === "OPENCODE_BIN" ||
    key === "OPENCODE_CLIENT" ||
    key === "OPENCODE_CONFIG" ||
    key === "OPENCODE_CONFIG_CONTENT" ||
    key === "MIWU_PROFILE_SURFACE";
}

function writeKiloWrapper(
  profile: ProfileConfig,
  configFile: string,
  inlineConfig: string
): { changed: boolean; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const file = kiloWrapperPath(profile);
  const content = process.platform === "win32"
    ? kiloWrapperCmdScript(profile, configFile, inlineConfig)
    : kiloWrapperShellScript(profile, configFile, inlineConfig);
  const writeResult = writeGeneratedFileIfChanged(file, content, { mode: privateExecutableMode });
  return { changed: writeResult.changed, file };
}

function kiloWrapperPath(profile: ProfileConfig): string {
  return path.join(CONFIGDIR, "bin", kiloWrapperFilename(profile));
}

function kiloWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent).toLowerCase() || "kilo";
  return process.platform === "win32"
    ? `miwu-kilo-wrapper-${slug}.cmd`
    : `miwu-kilo-wrapper-${slug}`;
}

function kiloWrapperShellScript(profile: ProfileConfig, configFile: string, inlineConfig: string): string {
  const realKilo = profile.env?.MIWU_KILO_BIN?.trim() || profile.env?.KILO_BIN?.trim() || "kilo";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => !isKiloManagedEnvKey(key))
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`);
  return [
    "#!/bin/sh",
    ...envExports,
    `export KILO_CONFIG=${shellQuote(configFile)}`,
    `export KILO_CONFIG_CONTENT=${shellQuote(inlineConfig)}`,
    "export MIWU_PROFILE_SURFACE=cli",
    `exec ${shellQuote(realKilo)} "$@"`,
    ""
  ].join("\n");
}

function kiloWrapperCmdScript(profile: ProfileConfig, configFile: string, inlineConfig: string): string {
  const realKilo = profile.env?.MIWU_KILO_BIN?.trim() || profile.env?.KILO_BIN?.trim() || "kilo";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => !isKiloManagedEnvKey(key))
    .map(([key, value]) => cmdSetLine(key, value));
  return [
    "@echo off",
    ...envExports,
    cmdSetLine("KILO_CONFIG", configFile),
    cmdSetLine("KILO_CONFIG_CONTENT", inlineConfig),
    cmdSetLine("MIWU_PROFILE_SURFACE", "cli"),
    `${cmdQuote(realKilo)} %*`,
    "exit /b %ERRORLEVEL%",
    ""
  ].join("\r\n");
}

function isKiloManagedEnvKey(key: string): boolean {
  return key === "MIWU_KILO_BIN" ||
    key === "KILO_BIN" ||
    key === "KILO_CONFIG" ||
    key === "KILO_CONFIG_CONTENT" ||
    key === "KILO_CONFIG_DIR" ||
    key === "KILO_PROVIDER" ||
    key === "MIWU_PROFILE_SURFACE";
}

function writeKimiWrapper(
  config: AppConfig,
  profile: ProfileConfig,
  token: string,
  model: string,
  models: string[]
): { changed: boolean; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const profileHome = ensureKimiProfileHome(profile);
  const configResult = writeKimiProfileConfig(config, profile, token, model, models, profileHome);
  const file = kimiWrapperPath(profile);
  const content = process.platform === "win32"
    ? kimiWrapperCmdScript(config, profile, profileHome)
    : kimiWrapperShellScript(config, profile, profileHome);
  const writeResult = writeGeneratedFileIfChanged(file, content, { mode: privateExecutableMode });
  return { changed: configResult.changed || writeResult.changed, file };
}

function kimiWrapperPath(profile: ProfileConfig): string {
  return path.join(CONFIGDIR, "bin", kimiWrapperFilename(profile));
}

function kimiWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent).toLowerCase() || "kimi";
  return process.platform === "win32"
    ? `miwu-kimi-cli-wrapper-${slug}.cmd`
    : `miwu-kimi-cli-wrapper-${slug}`;
}

function kimiWrapperShellScript(config: AppConfig, profile: ProfileConfig, profileHome: string): string {
  const realKimi = profile.env?.MIWU_KIMI_BIN?.trim() || profile.env?.KIMI_BIN?.trim() || "kimi";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => !isKimiManagedEnvKey(key))
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`);
  const noProxyHosts = gatewayNoProxyHosts(config);
  return [
    "#!/bin/sh",
    ...envExports,
    `if [ -n "\${NO_PROXY:-}" ]; then NO_PROXY="$NO_PROXY,${noProxyHosts}"; else NO_PROXY=${shellQuote(noProxyHosts)}; fi`,
    `if [ -n "\${no_proxy:-}" ]; then no_proxy="$no_proxy,${noProxyHosts}"; else no_proxy=${shellQuote(noProxyHosts)}; fi`,
    "export NO_PROXY no_proxy",
    `unset ${kimiSingleModelEnvNames.join(" ")}`,
    `export KIMI_CODE_HOME=${shellQuote(profileHome)}`,
    "export MIWU_PROFILE_SURFACE=cli",
    `exec ${shellQuote(realKimi)} "$@"`,
    ""
  ].join("\n");
}

function kimiWrapperCmdScript(config: AppConfig, profile: ProfileConfig, profileHome: string): string {
  const realKimi = profile.env?.MIWU_KIMI_BIN?.trim() || profile.env?.KIMI_BIN?.trim() || "kimi";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => !isKimiManagedEnvKey(key))
    .map(([key, value]) => cmdSetLine(key, value));
  const noProxyHosts = gatewayNoProxyHosts(config);
  return [
    "@echo off",
    ...envExports,
    `set "NO_PROXY=%NO_PROXY%,${cmdValue(noProxyHosts)}"`,
    `set "no_proxy=%no_proxy%,${cmdValue(noProxyHosts)}"`,
    ...kimiSingleModelEnvNames.map((key) => cmdSetLine(key, "")),
    cmdSetLine("KIMI_CODE_HOME", profileHome),
    cmdSetLine("MIWU_PROFILE_SURFACE", "cli"),
    `${cmdQuote(realKimi)} %*`,
    "exit /b %ERRORLEVEL%",
    ""
  ].join("\r\n");
}

const kimiSingleModelEnvNames = [
  "KIMI_MODEL_NAME",
  "KIMI_MODEL_API_KEY",
  "KIMI_MODEL_PROVIDER_TYPE",
  "KIMI_MODEL_BASE_URL",
  "KIMI_MODEL_MAX_CONTEXT_SIZE",
  "KIMI_MODEL_CAPABILITIES",
  "KIMI_MODEL_DISPLAY_NAME",
  "KIMI_MODEL_MAX_OUTPUT_SIZE",
  "KIMI_MODEL_REASONING_KEY",
  "KIMI_MODEL_THINKING_EFFORT",
  "KIMI_MODEL_ADAPTIVE_THINKING",
  "KIMI_MODEL_THINKING_KEEP",
  "KIMI_CODE_CUSTOM_HEADERS"
] as const;

function isKimiManagedEnvKey(key: string): boolean {
  return key === "MIWU_KIMI_BIN" ||
    key === "KIMI_BIN" ||
    key === "MIWU_KIMI_SOURCE_HOME" ||
    key === "KIMI_CODE_HOME" ||
    kimiSingleModelEnvNames.some((name) => key === name) ||
    key === "MIWU_PROFILE_SURFACE";
}

function writePiWrapper(
  config: AppConfig,
  profile: ProfileConfig,
  token: string,
  defaultModel: string
): { changed: boolean; configFile: string; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const configResult = writePiGatewayConfig(CONFIGDIR, config, profile, token, defaultModel);
  const file = piWrapperPath(profile);
  const runtimeFile = path.join(binDir, codexMiddlewareRuntimeFilename());
  const runtimeResult = process.platform === "win32"
    ? writeGeneratedFileIfChanged(runtimeFile, codexCliMiddlewareRuntimeScript(), { mode: publicExecutableMode })
    : { changed: false };
  const content = process.platform === "win32"
    ? piWrapperCmdScript(config, profile, configResult, runtimeFile)
    : piWrapperShellScript(config, profile, configResult);
  const writeResult = writeGeneratedFileIfChanged(file, content, { mode: privateExecutableMode });
  return {
    changed: configResult.changed || writeResult.changed || runtimeResult.changed,
    configFile: configResult.file,
    file
  };
}

function piWrapperPath(profile: ProfileConfig): string {
  return path.join(CONFIGDIR, "bin", piWrapperFilename(profile));
}

function piWrapperShellScript(
  config: AppConfig,
  profile: ProfileConfig,
  piConfig: { model: string; profileHome: string; providerId: string; sessionDir: string }
): string {
  const realPi = profile.env?.MIWU_PI_BIN?.trim() || profile.env?.PI_BIN?.trim() || "pi";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => !isPiManagedEnvKey(key))
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`);
  const noProxyHosts = gatewayNoProxyHosts(config);
  return [
    "#!/bin/sh",
    ...envExports,
    `if [ -n "\${NO_PROXY:-}" ]; then NO_PROXY="$NO_PROXY,${noProxyHosts}"; else NO_PROXY=${shellQuote(noProxyHosts)}; fi`,
    `if [ -n "\${no_proxy:-}" ]; then no_proxy="$no_proxy,${noProxyHosts}"; else no_proxy=${shellQuote(noProxyHosts)}; fi`,
    "export NO_PROXY no_proxy",
    `export PI_CODING_AGENT_DIR=${shellQuote(piConfig.profileHome)}`,
    `export PI_CODING_AGENT_SESSION_DIR=${shellQuote(piConfig.sessionDir)}`,
    `export PI_SKIP_VERSION_CHECK=${shellQuote(profile.env?.PI_SKIP_VERSION_CHECK?.trim() || "1")}`,
    "export MIWU_PROFILE_SURFACE=cli",
    `exec ${shellQuote(realPi)} --provider ${shellQuote(piConfig.providerId)} --model ${shellQuote(piConfig.model)} "$@"`,
    ""
  ].join("\n");
}

function piWrapperCmdScript(
  config: AppConfig,
  profile: ProfileConfig,
  piConfig: { model: string; profileHome: string; providerId: string; sessionDir: string },
  runtimeFile: string
): string {
  const realPi = profile.env?.MIWU_PI_BIN?.trim() || profile.env?.PI_BIN?.trim() || "pi";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => !isPiManagedEnvKey(key))
    .map(([key, value]) => cmdSetLine(key, value));
  const noProxyHosts = gatewayNoProxyHosts(config);
  return [
    "@echo off",
    "setlocal",
    ...envExports,
    `set "NO_PROXY=%NO_PROXY%,${cmdValue(noProxyHosts)}"`,
    `set "no_proxy=%no_proxy%,${cmdValue(noProxyHosts)}"`,
    cmdSetLine("PI_CODING_AGENT_DIR", piConfig.profileHome),
    cmdSetLine("PI_CODING_AGENT_SESSION_DIR", piConfig.sessionDir),
    cmdSetLine("PI_SKIP_VERSION_CHECK", profile.env?.PI_SKIP_VERSION_CHECK?.trim() || "1"),
    cmdSetLine("MIWU_PROFILE_SURFACE", "cli"),
    cmdSetLine("MIWU_PI_WRAPPER", "1"),
    cmdSetLine("MIWU_REAL_PI_BIN", realPi),
    cmdSetLine("MIWU_PI_PROVIDER", piConfig.providerId),
    cmdSetLine("MIWU_PI_MODEL", piConfig.model),
    ...nodeRuntimeCmdExecLines(runtimeFile),
    ""
  ].join("\r\n");
}

function isPiManagedEnvKey(key: string): boolean {
  return key === "MIWU_PI_BIN" ||
    key === "PI_BIN" ||
    key === "PI_CODING_AGENT_DIR" ||
    key === "PI_CODING_AGENT_SESSION_DIR" ||
    key === "PI_SKIP_VERSION_CHECK" ||
    key === "MIWU_PROFILE_SURFACE";
}

function kimiProfileModels(config: AppConfig, profile: ProfileConfig): string[] {
  const configured = (profile.availableModels ?? [])
    .map((candidate) => normalizeClientModel(candidate))
    .filter(Boolean);
  const available = configured.length > 0 ? configured : availableGatewayModelIds(config);
  const defaultModel = normalizeClientModel(profile.model) || available[0] || defaultClientModel(config);
  return uniqueOrderedStrings([defaultModel, ...available]);
}

function writeKimiProfileConfig(
  config: AppConfig,
  profile: ProfileConfig,
  token: string,
  defaultModel: string,
  models: string[],
  profileHome: string
): { changed: boolean; file: string } {
  const sourceConfig = path.join(resolveKimiSourceHome(profile), "config.toml");
  const source = existsSync(sourceConfig) ? readFileSync(sourceConfig, "utf8") : "";
  const content = buildKimiProfileConfigToml(source, config, profile, token, defaultModel, models);
  const file = path.join(profileHome, "config.toml");
  const result = writeGeneratedFileIfChanged(file, content, { mode: privateFileMode });
  return { changed: result.changed, file };
}

function buildKimiProfileConfigToml(
  source: string,
  config: AppConfig,
  profile: ProfileConfig,
  token: string,
  defaultModel: string,
  models: string[]
): string {
  const preserved = stripKimiProviderAndModelConfig(source);
  const firstTableIndex = firstTomlTableIndex(preserved);
  const rootSource = firstTableIndex === -1 ? preserved : preserved.slice(0, firstTableIndex);
  const restSource = firstTableIndex === -1 ? "" : preserved.slice(firstTableIndex);
  const providerId = "miwu";
  const baseUrl = `${gatewayEndpoint(config).replace(/\/+$/g, "")}/v1`;
  const headers = kimiProfileCustomHeaderEntries(profile);
  const providerBlock = [
    `[providers.${tomlQuotedKey(providerId)}]`,
    'type = "openai"',
    `base_url = ${tomlString(baseUrl)}`,
    `api_key = ${tomlString(token)}`,
    "",
    `[providers.${tomlQuotedKey(providerId)}.custom_headers]`,
    ...Object.entries(headers).map(([key, value]) => `${tomlQuotedKey(key)} = ${tomlString(value)}`),
    ""
  ];
  const modelBlocks = models.flatMap((model) => {
    const metadata = kimiProfileModelMetadata(config, model);
    return [
      `[models.${tomlQuotedKey(model)}]`,
      `provider = ${tomlString(providerId)}`,
      `model = ${tomlString(model)}`,
      `max_context_size = ${metadata.contextWindow}`,
      `capabilities = [${metadata.capabilities.map((capability) => tomlString(capability)).join(", ")}]`,
      ...(metadata.supportEfforts.length > 0
        ? [`support_efforts = [${metadata.supportEfforts.map((effort) => tomlString(effort)).join(", ")}]`]
        : []),
      ...(metadata.defaultEffort ? [`default_effort = ${tomlString(metadata.defaultEffort)}`] : []),
      `display_name = ${tomlString(metadata.displayName)}`,
      ""
    ];
  });
  return [
    "# Generated by miwu for this Kimi CLI profile.",
    `default_model = ${tomlString(defaultModel)}`,
    trimLeadingBlankLines(rootSource).trimEnd(),
    "",
    ...providerBlock,
    ...modelBlocks,
    trimLeadingBlankLines(restSource).trimEnd(),
    ""
  ].filter((line, index, values) => line !== "" || index === values.length - 1 || values[index - 1] !== "").join("\n");
}

function stripKimiProviderAndModelConfig(source: string): string {
  const kept: string[] = [];
  let inRoot = true;
  let skipTable = false;
  for (const line of source.split(/(?<=\n)/)) {
    const trimmed = line.trim();
    const table = trimmed.match(/^\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/);
    if (table) {
      inRoot = false;
      skipTable = /^(?:providers|models)(?:\.|$)/.test(table[1]);
      if (!skipTable) {
        kept.push(line);
      }
      continue;
    }
    if (skipTable || (inRoot && /^default_model\s*=/.test(trimmed))) {
      continue;
    }
    kept.push(line);
  }
  return kept.join("");
}

function kimiProfileCustomHeaderEntries(profile: ProfileConfig): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of profile.env?.KIMI_CODE_CUSTOM_HEADERS?.split(/\r?\n/) ?? []) {
    const separator = line.indexOf(":");
    const key = separator > 0 ? line.slice(0, separator).trim() : "";
    const value = separator > 0 ? line.slice(separator + 1).trim() : "";
    if (key && value) {
      headers[key] = value;
    }
  }
  headers["x-miwu-client"] = "kimi";
  headers["x-miwu-profile"] = profile.id || profile.name || "kimi";
  return headers;
}

function kimiProfileModelMetadata(config: AppConfig, selector: string): {
  capabilities: string[];
  contextWindow: number;
  defaultEffort?: string;
  displayName: string;
  supportEfforts: string[];
} {
  const attribution = resolveUsageModelAttribution(config, selector);
  const provider = config.Providers.find((candidate) =>
    isGatewayProviderEnabled(candidate) &&
    candidate.name.toLowerCase() === attribution.provider?.toLowerCase()
  );
  const model = attribution.model?.trim() || selector;
  const metadata = providerModelMetadataForKimi(provider, model);
  const configuredContextWindow = kimiPositiveInteger(metadata?.maxContextWindow ?? metadata?.contextWindow);
  const physicalSelector = provider ? `${provider.name}/${model}` : selector;
  const catalogProvider = provider
    ? getCatalogProviderId({ baseUrl: providerBaseUrl(provider), name: provider.name })
    : undefined;
  const catalogSelectors = uniqueOrderedStrings([
    catalogProvider ? `${catalogProvider}/${model}` : "",
    physicalSelector,
    selector
  ]);
  const catalogEntries = catalogSelectors
    .map((candidate) => findModelCatalogEntry(candidate))
    .filter((entry): entry is ModelCatalogEntry => entry !== undefined);
  const catalogContextWindow = catalogEntries.reduce((resolved, entry) =>
    resolved || modelCatalogMaxInputTokens(entry), 0
  );
  const contextWindow = configuredContextWindow ?? (catalogContextWindow > 0 ? catalogContextWindow : 262_144);
  const reasoning = kimiProfileReasoningMetadata(metadata, catalogEntries[0]);

  const logicalProvider = config.Providers.find((candidate) =>
    isGatewayProviderEnabled(candidate) &&
    selector.toLowerCase().startsWith(`${candidate.name}/`.toLowerCase())
  );
  if (!logicalProvider) {
    return { contextWindow, displayName: selector, ...reasoning };
  }
  const logicalModel = selector.slice(logicalProvider.name.length + 1);
  const modelName = providerModelDisplayNameForKimi(logicalProvider, logicalModel) || logicalModel;
  return { contextWindow, displayName: `${logicalProvider.name} / ${modelName}`, ...reasoning };
}

function kimiProfileReasoningMetadata(
  metadata: ReturnType<typeof providerModelMetadataForKimi>,
  catalogEntry: ModelCatalogEntry | undefined
): { capabilities: string[]; defaultEffort?: string; supportEfforts: string[] } {
  const configuredEfforts = metadata?.supportedReasoningLevels === undefined
    ? []
    : uniqueOrderedStrings(metadata.supportedReasoningLevels
        .map((level) => level.effort.trim().toLowerCase())
        .filter((effort) => effort !== "off" && effort !== "none"));
  const catalogCapabilities = catalogEntry?.capabilities ?? {};
  const catalogInputModalities = new Set(
    (catalogEntry?.modalities?.input ?? []).map((modality) => modality.trim().toLowerCase())
  );
  const supportsImageInput = metadata?.capabilities?.imageInput ??
    (
      readCatalogCapability(catalogCapabilities, "imageInput") ||
      readCatalogCapability(catalogCapabilities, "vision") ||
      catalogInputModalities.has("image")
    );
  const capabilities = [
    "tool_use",
    ...(supportsImageInput ? ["image_in"] : [])
  ];
  const supportsReasoning = metadata?.supportsReasoningSummaries ??
    (configuredEfforts.length > 0 || readCatalogCapability(catalogCapabilities, "reasoning"));
  if (!supportsReasoning) {
    return { capabilities, supportEfforts: [] };
  }

  capabilities.push(catalogCapabilities.noneReasoningEffort === false ? "always_thinking" : "thinking");
  const configuredDefault = metadata?.defaultReasoningLevel?.trim().toLowerCase();
  const defaultEffort = configuredDefault && configuredEfforts.includes(configuredDefault)
    ? configuredDefault
    : undefined;
  return {
    capabilities,
    ...(defaultEffort ? { defaultEffort } : {}),
    supportEfforts: configuredEfforts
  };
}

function providerModelMetadataForKimi(provider: AppConfig["Providers"][number] | undefined, model: string) {
  const entries = Object.entries(provider?.modelMetadata ?? {});
  return entries.find(([candidate]) => candidate.trim().toLowerCase() === model.toLowerCase())?.[1];
}

function providerModelDisplayNameForKimi(provider: AppConfig["Providers"][number], model: string): string | undefined {
  return Object.entries(provider.modelDisplayNames ?? {})
    .find(([candidate]) => candidate.trim().toLowerCase() === model.toLowerCase())?.[1]
    ?.trim();
}

function kimiPositiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : undefined;
}

function ensureKimiProfileHome(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent).toLowerCase() || "kimi";
  const profileHome = path.join(CONFIGDIR, "profiles", slug, "kimi");
  const sourceHome = resolveKimiSourceHome(profile);
  mkdirSync(profileHome, { mode: privateDirMode, recursive: true });
  if (path.resolve(sourceHome) === path.resolve(profileHome)) {
    return profileHome;
  }
  for (const entry of [
    "AGENTS.md",
    "tui.toml",
    "mcp.json",
    "skills",
    "plugins",
    "session_index.jsonl",
    "credentials",
    "sessions",
    "bin",
    "logs",
    "updates",
    "user-history",
    "device_id"
  ]) {
    linkProfileHomeEntry(path.join(sourceHome, entry), path.join(profileHome, entry));
  }
  return profileHome;
}

export function resolveKimiSourceHome(profile: Pick<ProfileConfig, "env">): string {
  const explicitRoot = profile.env?.MIWU_KIMI_SOURCE_HOME?.trim() ||
    profile.env?.KIMI_CODE_HOME?.trim() ||
    process.env.KIMI_CODE_HOME?.trim();
  if (explicitRoot) {
    return resolveUserPath(explicitRoot);
  }
  const internalHome = process.env.MIWU_INTERNAL_HOME_DIR?.trim();
  return internalHome
    ? path.join(internalHome, ".kimi-code")
    : resolveUserPath("~/.kimi-code");
}

function writeGrokWrapper(config: AppConfig, profile: ProfileConfig, token: string, model: string): { changed: boolean; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const profileHome = ensureGrokProfileHome(profile);
  const file = grokWrapperPath(profile);
  const content = process.platform === "win32"
    ? grokWrapperCmdScript(config, profile, token, model, profileHome)
    : grokWrapperShellScript(config, profile, token, model, profileHome);
  const writeResult = writeGeneratedFileIfChanged(file, content, { mode: privateExecutableMode });
  return {
    changed: writeResult.changed,
    file
  };
}

function grokWrapperPath(profile: ProfileConfig): string {
  return path.join(CONFIGDIR, "bin", grokWrapperFilename(profile));
}

function grokWrapperFilename(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent).toLowerCase() || "grok";
  return process.platform === "win32"
    ? `miwu-grok-cli-wrapper-${slug}.cmd`
    : `miwu-grok-cli-wrapper-${slug}`;
}

function grokWrapperShellScript(config: AppConfig, profile: ProfileConfig, token: string, model: string, profileHome: string): string {
  const realGrok = profile.env?.MIWU_GROK_BIN?.trim() || "grok";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => key !== "MIWU_GROK_BIN" && !isGrokManagedEnvKey(key))
    .map(([key, value]) => `export ${key}=${shellQuote(value)}`);
  const gatewayBaseUrl = `${gatewayEndpoint(config).replace(/\/+$/g, "")}/v1`;
  const noProxyHosts = gatewayNoProxyHosts(config);
  return [
    "#!/bin/sh",
    ...envExports,
    `if [ -n "\${NO_PROXY:-}" ]; then NO_PROXY="$NO_PROXY,${noProxyHosts}"; else NO_PROXY=${shellQuote(noProxyHosts)}; fi`,
    `if [ -n "\${no_proxy:-}" ]; then no_proxy="$no_proxy,${noProxyHosts}"; else no_proxy=${shellQuote(noProxyHosts)}; fi`,
    "export NO_PROXY no_proxy",
    `export GROK_MODELS_BASE_URL=${shellQuote(gatewayBaseUrl)}`,
    `export GROK_MODELS_LIST_URL=${shellQuote(`${gatewayBaseUrl}/models`)}`,
    `export XAI_API_KEY=${shellQuote(token)}`,
    `export GROK_DEFAULT_MODEL=${shellQuote(model)}`,
    `export GROK_HOME=${shellQuote(profileHome)}`,
    `export MIWU_PROFILE_SURFACE=cli`,
    `exec ${shellQuote(realGrok)} "$@"`,
    ""
  ].join("\n");
}

function grokWrapperCmdScript(config: AppConfig, profile: ProfileConfig, token: string, model: string, profileHome: string): string {
  const realGrok = profile.env?.MIWU_GROK_BIN?.trim() || "grok";
  const envExports = Object.entries(profileEnv(profile))
    .filter(([key]) => key !== "MIWU_GROK_BIN" && !isGrokManagedEnvKey(key))
    .map(([key, value]) => cmdSetLine(key, value));
  const gatewayBaseUrl = `${gatewayEndpoint(config).replace(/\/+$/g, "")}/v1`;
  const noProxyHosts = gatewayNoProxyHosts(config);
  return [
    "@echo off",
    ...envExports,
    `set "NO_PROXY=%NO_PROXY%,${cmdValue(noProxyHosts)}"`,
    `set "no_proxy=%no_proxy%,${cmdValue(noProxyHosts)}"`,
    cmdSetLine("GROK_MODELS_BASE_URL", gatewayBaseUrl),
    cmdSetLine("GROK_MODELS_LIST_URL", `${gatewayBaseUrl}/models`),
    cmdSetLine("XAI_API_KEY", token),
    cmdSetLine("GROK_DEFAULT_MODEL", model),
    cmdSetLine("GROK_HOME", profileHome),
    cmdSetLine("MIWU_PROFILE_SURFACE", "cli"),
    `${cmdQuote(realGrok)} %*`,
    "exit /b %ERRORLEVEL%",
    ""
  ].join("\r\n");
}

function gatewayNoProxyHosts(config: AppConfig): string {
  const configuredHost = config.gateway.host === "0.0.0.0" || config.gateway.host === "::"
    ? "127.0.0.1"
    : config.gateway.host?.trim().replace(/^\[|\]$/g, "") || "127.0.0.1";
  return [...new Set([configuredHost, "127.0.0.1", "localhost", "::1"])].join(",");
}

function applyGatewayNoProxyEnv(env: Record<string, string>, config: AppConfig): void {
  const hosts = gatewayNoProxyHosts(config).split(",");
  env.NO_PROXY = mergeNoProxyHosts(env.NO_PROXY, hosts);
  env.no_proxy = mergeNoProxyHosts(env.no_proxy, hosts);
}

function applyClaudeCodeGatewayCompatibilityEnv(env: Record<string, string>): void {
  env.CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT = "1";
}

function syncClaudeCodeManagedGatewaySettings(config: AppConfig, profiles: ProfileConfig[]): void {
  const claudeProfiles = profiles.filter((profile) => profile.agent === "claude-code");
  if (claudeProfiles.length === 0) {
    return;
  }
  const files = uniqueResolvedPaths([
    ...claudeProfiles.map(resolveClaudeCodeSettingsFile),
    ...managedClaudeCodeSettingsFiles()
  ]);
  for (const file of files) {
    syncClaudeCodeManagedGatewaySettingsFile(config, file);
  }
}

function syncClaudeCodeManagedGatewaySettingsFile(config: AppConfig, file: string): void {
  if (!existsSync(file)) {
    return;
  }
  let settings: Record<string, unknown>;
  try {
    settings = readClaudeCodeSettingsObject(file);
  } catch {
    return;
  }
  if (!isRecord(settings.env)) {
    return;
  }
  const env = Object.fromEntries(stringRecord(settings.env));
  if (!isManagedClaudeCodeGatewayEnv(env, config)) {
    return;
  }
  const nextEnv = { ...env };
  for (const key of claudeCodeGatewayEnvKeys) {
    nextEnv[key] = gatewayEndpoint(config);
  }
  applyGatewayNoProxyEnv(nextEnv, config);
  applyClaudeCodeGatewayCompatibilityEnv(nextEnv);
  const nextSettings = {
    ...settings,
    env: {
      ...settings.env,
      ...nextEnv
    }
  };
  if (!claudeCodeSettingsManagedFieldsChanged(settings, nextSettings, claudeCodeManagedGatewaySyncEnvKeys())) {
    chmodFileIfRequested(file, privateFileMode);
    return;
  }
  writeFileWithBackup(file, `${JSON.stringify(nextSettings, null, 2)}\n`, { mode: privateFileMode });
}

function claudeCodeManagedGatewaySyncEnvKeys(): Set<string> {
  return new Set([
    ...claudeCodeGatewayEnvKeys,
    ...claudeCodeNoProxyEnvKeys,
    ...claudeCodeGatewayCompatibilityEnvKeys
  ]);
}

function isManagedClaudeCodeGatewayEnv(env: Record<string, string>, config: AppConfig): boolean {
  const endpoint = normalizeUrlForMatch(gatewayEndpoint(config));
  const baseUrl = normalizeUrlForMatch(env.ANTHROPIC_BASE_URL);
  const apiBaseUrl = normalizeUrlForMatch(env.ANTHROPIC_API_BASE_URL);
  if (baseUrl === endpoint && apiBaseUrl === endpoint) {
    return true;
  }
  return env.ANTHROPIC_FEDERATION_RULE_ID === claudeCodeWifFederationRuleId &&
    env.ANTHROPIC_ORGANIZATION_ID === claudeCodeWifOrganizationId &&
    [baseUrl, apiBaseUrl, normalizeUrlForMatch(env.CLAUDE_AGENT_API_BASE_URL)].includes(endpoint);
}

function mergeNoProxyHosts(current: string | undefined, hosts: string[]): string {
  const values = [
    ...(current ?? "").split(","),
    ...hosts
  ].map((value) => value.trim()).filter(Boolean);
  return [...new Set(values)].join(",");
}

function isGrokManagedEnvKey(key: string): boolean {
  return key === "GROK_MODELS_BASE_URL" ||
    key === "GROK_MODELS_LIST_URL" ||
    key === "GROK_DEFAULT_MODEL" ||
    key === "GROK_HOME" ||
    key === "GROK_STORAGE_DIR" ||
    key === "GROK_CONFIG_DIR" ||
    key === "XAI_API_KEY" ||
    key === "MIWU_PROFILE_SURFACE";
}

function ensureGrokProfileHome(profile: ProfileConfig): string {
  const slug = sanitizeProfilePathSegment(profile.id || profile.name || profile.agent).toLowerCase() || "grok";
  const profileHome = path.join(CONFIGDIR, "profiles", slug, "grok");
  const sourceHome = resolveGrokSourceHome(profile);
  mkdirSync(profileHome, { mode: privateDirMode, recursive: true });

  if (path.resolve(sourceHome) === path.resolve(profileHome)) {
    return profileHome;
  }

  ensureGrokProfileConfigCopy(
    path.join(sourceHome, "config.toml"),
    path.join(profileHome, "config.toml")
  );
  for (const entry of [
    "agents",
    "commands",
    "downloads",
    "hooks",
    "marketplace-cache",
    "plugins",
    "sessions",
    "skills",
    "upload_queue",
    "worktrees.db"
  ]) {
    linkProfileHomeEntry(path.join(sourceHome, entry), path.join(profileHome, entry));
  }
  return profileHome;
}

export function resolveGrokSourceHome(profile: Pick<ProfileConfig, "env">): string {
  const explicitRoot = profile.env?.GROK_HOME?.trim() ||
    profile.env?.GROK_STORAGE_DIR?.trim() ||
    profile.env?.GROK_CONFIG_DIR?.trim() ||
    process.env.GROK_HOME?.trim() ||
    process.env.GROK_STORAGE_DIR?.trim() ||
    process.env.GROK_CONFIG_DIR?.trim();
  if (explicitRoot) {
    return resolveUserPath(explicitRoot);
  }
  const internalHome = process.env.MIWU_INTERNAL_HOME_DIR?.trim();
  return internalHome
    ? path.join(internalHome, ".grok")
    : resolveUserPath("~/.grok");
}

function ensureGrokProfileConfigCopy(source: string, target: string): void {
  let targetStat: ReturnType<typeof lstatSync> | undefined;
  try {
    targetStat = lstatSync(target);
  } catch {
    targetStat = undefined;
  }

  if (targetStat?.isSymbolicLink()) {
    let content: Buffer | undefined;
    try {
      content = readFileSync(target);
    } catch {
      if (existsSync(source)) {
        content = readFileSync(source);
      }
    }
    rmSync(target, { force: true });
    if (content) {
      writeFileSync(target, content, { mode: privateFileMode });
      chmodSync(target, privateFileMode);
    }
    return;
  }

  if (targetStat || !existsSync(source)) {
    return;
  }
  copyFileSync(source, target);
  chmodSync(target, privateFileMode);
}

function linkProfileHomeEntry(source: string, target: string): void {
  if (!existsSync(source) || pathEntryExists(target)) {
    return;
  }
  const sourceStat = statSync(source);
  try {
    symlinkSync(source, target, sourceStat.isDirectory() && process.platform === "win32" ? "junction" : undefined);
  } catch {
    if (sourceStat.isFile()) {
      copyFileSync(source, target);
      chmodSync(target, privateFileMode);
    }
  }
}

function pathEntryExists(file: string): boolean {
  try {
    const stat = lstatSync(file);
    if (!stat.isSymbolicLink()) {
      return true;
    }
    const target = readlinkSync(file);
    return Boolean(target);
  } catch {
    return false;
  }
}

function writeCodexCliMiddleware(
  config: AppConfig,
  profile: ProfileConfig,
  values: {
    configFormat: "legacy" | "separate_profile_files";
    configFile: string;
    modelCatalogFile: string;
    model: string;
    providerId: string;
  }
): { changed: boolean; file: string } {
  const binDir = path.join(CONFIGDIR, "bin");
  mkdirSync(binDir, { mode: privateDirMode, recursive: true });
  const runtimeFile = path.join(binDir, codexMiddlewareRuntimeFilename());
  const runtimeResult = writeGeneratedFileIfChanged(runtimeFile, codexCliMiddlewareRuntimeScript(), { mode: publicExecutableMode });
  const file = path.join(binDir, codexMiddlewareFilename(profile, values.providerId));
  const content = process.platform === "win32"
    ? codexMiddlewareCmdScript(config, profile, values, runtimeFile)
    : codexMiddlewareShellScript(config, profile, values, runtimeFile);
  const writeResult = writeGeneratedFileIfChanged(file, content, { mode: privateExecutableMode });
  return {
    changed: writeResult.changed || runtimeResult.changed,
    file
  };
}

function claudeCodeRuntimeEnv(config: AppConfig, profile: ProfileConfig, settingsDir: string, wifIdentityTokenFile?: string): Record<string, string> {
  const endpoint = gatewayEndpoint(config);
  const env: Record<string, string> = {
    ANTHROPIC_API_BASE_URL: endpoint,
    ANTHROPIC_BASE_URL: endpoint,
    CLAUDE_AGENT_API_BASE_URL: endpoint,
    ...claudeCodeConfigDirEnv(settingsDir)
  };
  if (wifIdentityTokenFile) {
    Object.assign(env, claudeCodeWifEnv(wifIdentityTokenFile));
  }
  Object.assign(env, claudeCodeProfileModelEnv(config, profile));
  applyGatewayNoProxyEnv(env, config);
  applyClaudeCodeGatewayCompatibilityEnv(env);
  return env;
}

function claudeCodeProfileModelEnv(config: AppConfig, profile: ProfileConfig): Record<string, string> {
  return claudeCodeModelEnv(claudeCodeProfileModelSelection(config, profile));
}

function claudeCodeProfileModelSelection(config: AppConfig, profile: ProfileConfig): ClaudeCodeModelSelection {
  const autoCompactWindows = createClaudeCliAutoCompactWindows(config);
  return {
    fableModel: claudeCodeOneMillionContextModel(autoCompactWindows, profile.fableModel),
    haikuModel: claudeCodeOneMillionContextModel(autoCompactWindows, profile.haikuModel),
    model: claudeCodeOneMillionContextModel(autoCompactWindows, profile.model),
    opusModel: claudeCodeOneMillionContextModel(autoCompactWindows, profile.opusModel),
    smallFastModel: claudeCodeOneMillionContextModel(autoCompactWindows, profile.smallFastModel),
    sonnetModel: claudeCodeOneMillionContextModel(autoCompactWindows, profile.sonnetModel)
  };
}

function claudeCodeOneMillionContextModel(autoCompactWindows: Record<string, number>, model: string | undefined): string | undefined {
  const normalized = normalizeClaudeCodeClientModel(model);
  if (!normalized) {
    return model;
  }
  if (hasClaudeCodeOneMillionContextSuffix(normalized)) {
    return normalized;
  }
  const compactWindow = autoCompactWindows[normalized] ?? autoCompactWindows[normalized.toLowerCase()];
  return compactWindow !== undefined && compactWindow >= 1_000_000
    ? `${normalized}${claudeCodeOneMillionContextSuffix}`
    : normalized;
}

function hasClaudeCodeOneMillionContextSuffix(model: string): boolean {
  return model.trim().toLowerCase().endsWith(claudeCodeOneMillionContextSuffix);
}

function writeClaudeCodeAutoCompactWindowsCache(
  config: AppConfig,
  settingsFile: string
): { backupFile?: string; changed: boolean; file: string } {
  const file = resolveClaudeCodeGlobalConfigFile(path.dirname(settingsFile));
  const current = readClaudeCodeGlobalConfigObject(file);
  const next = {
    ...current,
    autoCompactWindowsCache: createClaudeCliAutoCompactWindows(config)
  };
  const writeResult = writeFileWithBackup(file, `${JSON.stringify(next, null, 2)}\n`, { mode: privateFileMode });
  return { ...writeResult, file };
}

function readClaudeCodeGlobalConfigObject(file: string): Record<string, unknown> {
  if (!existsSync(file)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (isRecord(parsed)) {
      return parsed;
    }
    throw new Error("root value is not an object");
  } catch (error) {
    throw new Error(`Claude Code global config file is not valid JSON: ${file}. ${safeJsonError(error)}`);
  }
}

function codexMiddlewareRuntimeFilename(): string {
  return "miwu-codex-cli-middleware.js";
}

function codexMiddlewareFilename(profile: ProfileConfig, providerId: string): string {
  const slug = sanitizeCodexProviderId(profile.id || profile.name || providerId) || "codex";
  return process.platform === "win32"
    ? `miwu-codex-cli-stdio-${slug}.cmd`
    : `miwu-codex-cli-stdio-${slug}`;
}

function shellProfileSurfaceExports(surface: "auto" | "cli" | "app"): string[] {
  return [
    "if [ -z \"${MIWU_PROFILE_SURFACE:-}\" ]; then",
    "  case \"${1:-}\" in",
    "    app|app-server) MIWU_PROFILE_SURFACE=app ;;",
    `    *) MIWU_PROFILE_SURFACE=${shellQuote(surface)} ;;`,
    "  esac",
    "fi",
    "export MIWU_PROFILE_SURFACE"
  ];
}

function shellCodexlProfileSurfaceExports(): string[] {
  return [
    "if [ -z \"${CODEXL_PROFILE_SURFACE:-}\" ]; then",
    "  CODEXL_PROFILE_SURFACE=$MIWU_PROFILE_SURFACE",
    "fi",
    "export CODEXL_PROFILE_SURFACE"
  ];
}

function nodeRuntimeShellExecLines(runtimeFile: string): string[] {
  return [
    "if [ -n \"${MIWU_NODE_BIN:-}\" ]; then",
    `  exec "$MIWU_NODE_BIN" ${shellQuote(runtimeFile)} "$@"`,
    "fi",
    "if command -v node >/dev/null 2>&1; then",
    `  exec node ${shellQuote(runtimeFile)} "$@"`,
    "fi",
    `ELECTRON_RUN_AS_NODE=1 exec ${shellQuote(process.execPath)} ${shellQuote(runtimeFile)} "$@"`
  ];
}

function codexMiddlewareShellScript(
  config: AppConfig,
  profile: ProfileConfig,
  values: {
    configFormat: "legacy" | "separate_profile_files";
    configFile: string;
    modelCatalogFile: string;
    model: string;
    providerId: string;
  },
  runtimeFile: string
): string {
  const codexCli = profile.codexCliPath?.trim() || defaultCodexCliCommand(profile.agent);
  const codexHome = profile.codexHome?.trim() || defaultCodexCompatibleHome(profile.agent, values.configFile);
  const resolvedCodexHome = resolveUserPath(codexHome);
  const remoteFrontendMode = normalizeCodexRemoteFrontendMode(profile.remoteFrontendMode);
  const surface = profile.agent === "workbuddy" || profile.agent === "zcode" ? "app" : normalizeProfileSurface(profile.surface);
  const envExports = Object.entries(profileEnv(profile)).map(([key, value]) => `export ${key}=${shellQuote(value)}`);
  const botEnvExports = shellBotGatewayEnvExports(config, profile);
  const agentEnvExports = profile.agent === "zcode"
    ? [
        `export ZCODE_HOME=${shellQuote(resolvedCodexHome)}`,
        `export ZCODE_STORAGE_DIR=${shellQuote(resolvedCodexHome)}`,
        "if [ -z \"${MIWU_REAL_ZCODE_CLI_PATH:-}\" ]; then",
        `  MIWU_REAL_ZCODE_CLI_PATH=${shellQuote(codexCli)}`,
        "fi",
        "export MIWU_REAL_ZCODE_CLI_PATH",
        `export MIWU_ZCODE_PROFILE=${shellQuote(values.providerId)}`,
        `export MIWU_ZCODE_MODEL=${shellQuote(values.model)}`,
        `export MIWU_ZCODE_MODEL_CATALOG_FILE=${shellQuote(values.modelCatalogFile)}`,
        `export MIWU_ZCODE_MODEL_PROVIDER=${shellQuote(values.providerId)}`,
        `export MIWU_ZCODE_PROFILE_CONFIG_FORMAT=${shellQuote(values.configFormat)}`,
        `export MIWU_PROFILE_SCOPE=${shellQuote(normalizeProfileScope(profile.scope))}`,
        `export MIWU_ZCODE_REMOTE_FRONTEND_MODE=${shellQuote(remoteFrontendMode)}`,
        "if [ -z \"${CODEXL_REAL_ZCODE_CLI_PATH:-}\" ]; then",
        "  CODEXL_REAL_ZCODE_CLI_PATH=$MIWU_REAL_ZCODE_CLI_PATH",
        "fi",
        "export CODEXL_REAL_ZCODE_CLI_PATH",
        `export CODEXL_ZCODE_PROFILE=${shellQuote(values.providerId)}`,
        `export CODEXL_ZCODE_MODEL_CATALOG_FILE=${shellQuote(values.modelCatalogFile)}`,
        `export CODEXL_ZCODE_MODEL_PROVIDER=${shellQuote(values.providerId)}`,
        `export CODEXL_ZCODE_WORKSPACE_NAME=${shellQuote(profile.name || values.providerId)}`,
        `export CODEXL_ZCODE_PROFILE_CONFIG_FORMAT=${shellQuote(values.configFormat)}`,
        `export CODEXL_ZCODE_CORE_MODE=${shellQuote(remoteFrontendMode)}`
      ]
    : [
        `export CODEX_HOME=${shellQuote(resolvedCodexHome)}`,
        ...(profile.agent === "workbuddy"
          ? [
              `export WORKBUDDY_HOME=${shellQuote(resolvedCodexHome)}`,
              `export WORKBUDDY_CONFIG_DIR=${shellQuote(resolvedCodexHome)}`,
              `export CODEBUDDY_CONFIG_DIR=${shellQuote(resolvedCodexHome)}`,
              `export CODEBUDDY_HOME=${shellQuote(resolvedCodexHome)}`
            ]
          : []),
        "if [ -z \"${MIWU_REAL_CODEX_CLI_PATH:-}\" ]; then",
        `  MIWU_REAL_CODEX_CLI_PATH=${shellQuote(codexCli)}`,
        "fi",
        "export MIWU_REAL_CODEX_CLI_PATH",
        "if [ -z \"${MIWU_BUNDLED_CODEX_CLI_PATH:-}\" ]; then",
        "  MIWU_BUNDLED_CODEX_CLI_PATH=$MIWU_REAL_CODEX_CLI_PATH",
        "fi",
        "export MIWU_BUNDLED_CODEX_CLI_PATH",
        `export MIWU_CODEX_PROFILE=${shellQuote(values.providerId)}`,
        `export MIWU_CODEX_MODEL=${shellQuote(values.model)}`,
        `export MIWU_CODEX_MODEL_CATALOG_FILE=${shellQuote(values.modelCatalogFile)}`,
        `export MIWU_CODEX_MODEL_PROVIDER=${shellQuote(values.providerId)}`,
        `export MIWU_CODEX_PROFILE_CONFIG_FORMAT=${shellQuote(values.configFormat)}`,
        `export MIWU_PROFILE_SCOPE=${shellQuote(normalizeProfileScope(profile.scope))}`,
        `export MIWU_CODEX_REMOTE_FRONTEND_MODE=${shellQuote(remoteFrontendMode)}`,
        "if [ -z \"${CODEXL_REAL_CODEX_CLI_PATH:-}\" ]; then",
        "  CODEXL_REAL_CODEX_CLI_PATH=$MIWU_REAL_CODEX_CLI_PATH",
        "fi",
        "export CODEXL_REAL_CODEX_CLI_PATH",
        "if [ -z \"${CODEXL_BUNDLED_CODEX_CLI_PATH:-}\" ]; then",
        "  CODEXL_BUNDLED_CODEX_CLI_PATH=$MIWU_BUNDLED_CODEX_CLI_PATH",
        "fi",
        "export CODEXL_BUNDLED_CODEX_CLI_PATH",
        `export CODEXL_CODEX_PROFILE=${shellQuote(values.providerId)}`,
        `export CODEXL_CODEX_MODEL_CATALOG_FILE=${shellQuote(values.modelCatalogFile)}`,
        `export CODEXL_CODEX_MODEL_PROVIDER=${shellQuote(values.providerId)}`,
        `export CODEXL_CODEX_WORKSPACE_NAME=${shellQuote(profile.name || values.providerId)}`,
        `export CODEXL_CODEX_PROFILE_CONFIG_FORMAT=${shellQuote(values.configFormat)}`,
        `export CODEXL_CODEX_CORE_MODE=${shellQuote(remoteFrontendMode)}`
      ];
  return [
    "#!/bin/sh",
    ...envExports,
    ...agentEnvExports,
    ...(profile.agent === "codex" ? shellEnvExports({
      MIWU_CODEX_ISOLATED_IDENTITY: normalizeProfileScope(profile.scope) === "global" ? "0" : "1",
      CODEXL_CODEX_ISOLATED_IDENTITY: normalizeProfileScope(profile.scope) === "global" ? "0" : "1",
      MIWU_TOOLHUB_WEB_SEARCH: gatewayServerTools(config) ? "1" : "0",
      MIWU_TOOLHUB_IMAGE_SEARCH: gatewayImageSearch(config) ? "1" : "0",
      MIWU_CODEX_NATIVE_IMAGE_GENERATION: profile.codexNativeImageGeneration ? "1" : "0"
    }) : []),
    ...shellProfileSurfaceExports(surface),
    ...botEnvExports,
    ...shellCodexlProfileSurfaceExports(),
    ...(profile.agent === "codex" ? codexNativeHelperBypassShellLines() : []),
    ...nodeRuntimeShellExecLines(runtimeFile),
    ""
  ].join("\n");
}

function cmdProfileSurfaceExports(surface: "auto" | "cli" | "app"): string[] {
  return [
    "if not defined MIWU_PROFILE_SURFACE (",
    "  if \"%~1\"==\"app\" (",
    cmdSetLine("MIWU_PROFILE_SURFACE", "app", "    "),
    "  ) else if \"%~1\"==\"app-server\" (",
    cmdSetLine("MIWU_PROFILE_SURFACE", "app", "    "),
    "  ) else (",
    cmdSetLine("MIWU_PROFILE_SURFACE", surface, "    "),
    "  )",
    ")"
  ];
}

function cmdCodexlProfileSurfaceExports(): string[] {
  return [
    "if not defined CODEXL_PROFILE_SURFACE set \"CODEXL_PROFILE_SURFACE=%MIWU_PROFILE_SURFACE%\""
  ];
}

function codexNativeHelperBypassShellLines(): string[] {
  return [
    "# Browser's native-pipe authorizer requires helper processes to bypass the miwu middleware.",
    "if [ \"${1:-}\" = 'sandbox' ] || { [ \"${1:-}\" = 'app-server' ] && [ \"${2:-}\" = '--listen' ] && [ \"${3:-}\" = 'stdio://' ]; }; then",
    "  unset CODEX_CLI_PATH",
    "  exec \"$MIWU_BUNDLED_CODEX_CLI_PATH\" \"$@\"",
    "fi"
  ];
}

function nodeRuntimeCmdExecLines(runtimeFile: string): string[] {
  const quotedRuntime = cmdQuote(runtimeFile);
  const quotedHost = cmdQuote(process.execPath);
  return [
    "if not defined MIWU_NODE_BIN goto miwu_try_system_node",
    `"%MIWU_NODE_BIN%" ${quotedRuntime} %*`,
    "exit /b %ERRORLEVEL%",
    ":miwu_try_system_node",
    "where node >nul 2>nul",
    "if errorlevel 1 goto miwu_use_electron_node",
    `node ${quotedRuntime} %*`,
    "exit /b %ERRORLEVEL%",
    ":miwu_use_electron_node",
    "set \"ELECTRON_RUN_AS_NODE=1\"",
    `${quotedHost} ${quotedRuntime} %*`,
    "exit /b %ERRORLEVEL%"
  ];
}

function codexMiddlewareCmdScript(
  config: AppConfig,
  profile: ProfileConfig,
  values: {
    configFormat: "legacy" | "separate_profile_files";
    configFile: string;
    modelCatalogFile: string;
    model: string;
    providerId: string;
  },
  runtimeFile: string
): string {
  const codexCli = profile.codexCliPath?.trim() || defaultCodexCliCommand(profile.agent);
  const codexHome = profile.codexHome?.trim() || defaultCodexCompatibleHome(profile.agent, values.configFile);
  const resolvedCodexHome = resolveUserPath(codexHome);
  const remoteFrontendMode = normalizeCodexRemoteFrontendMode(profile.remoteFrontendMode);
  const surface = profile.agent === "workbuddy" || profile.agent === "zcode" ? "app" : normalizeProfileSurface(profile.surface);
  const workspaceName = profile.name || values.providerId;
  const envExports = Object.entries(profileEnv(profile)).map(([key, value]) => cmdSetLine(key, value));
  const botEnvExports = cmdBotGatewayEnvExports(config, profile);
  const agentEnvExports = profile.agent === "zcode"
    ? [
        cmdSetLine("ZCODE_HOME", resolvedCodexHome),
        cmdSetLine("ZCODE_STORAGE_DIR", resolvedCodexHome),
        `if not defined MIWU_REAL_ZCODE_CLI_PATH ${cmdSetLine("MIWU_REAL_ZCODE_CLI_PATH", codexCli)}`,
        cmdSetLine("MIWU_ZCODE_PROFILE", values.providerId),
        cmdSetLine("MIWU_ZCODE_MODEL", values.model),
        cmdSetLine("MIWU_ZCODE_MODEL_CATALOG_FILE", values.modelCatalogFile),
        cmdSetLine("MIWU_ZCODE_MODEL_PROVIDER", values.providerId),
        cmdSetLine("MIWU_ZCODE_PROFILE_CONFIG_FORMAT", values.configFormat),
        cmdSetLine("MIWU_PROFILE_SCOPE", normalizeProfileScope(profile.scope)),
        cmdSetLine("MIWU_ZCODE_REMOTE_FRONTEND_MODE", remoteFrontendMode),
        "if not defined CODEXL_REAL_ZCODE_CLI_PATH set \"CODEXL_REAL_ZCODE_CLI_PATH=%MIWU_REAL_ZCODE_CLI_PATH%\"",
        cmdSetLine("CODEXL_ZCODE_PROFILE", values.providerId),
        cmdSetLine("CODEXL_ZCODE_MODEL_CATALOG_FILE", values.modelCatalogFile),
        cmdSetLine("CODEXL_ZCODE_MODEL_PROVIDER", values.providerId),
        cmdSetLine("CODEXL_ZCODE_WORKSPACE_NAME", workspaceName),
        cmdSetLine("CODEXL_ZCODE_PROFILE_CONFIG_FORMAT", values.configFormat),
        cmdSetLine("CODEXL_ZCODE_CORE_MODE", remoteFrontendMode)
      ]
    : [
        cmdSetLine("CODEX_HOME", resolvedCodexHome),
        ...(profile.agent === "workbuddy"
          ? [
              cmdSetLine("WORKBUDDY_HOME", resolvedCodexHome),
              cmdSetLine("WORKBUDDY_CONFIG_DIR", resolvedCodexHome),
              cmdSetLine("CODEBUDDY_CONFIG_DIR", resolvedCodexHome),
              cmdSetLine("CODEBUDDY_HOME", resolvedCodexHome)
            ]
          : []),
        `if not defined MIWU_REAL_CODEX_CLI_PATH ${cmdSetLine("MIWU_REAL_CODEX_CLI_PATH", codexCli)}`,
        "if not defined MIWU_BUNDLED_CODEX_CLI_PATH set \"MIWU_BUNDLED_CODEX_CLI_PATH=%MIWU_REAL_CODEX_CLI_PATH%\"",
        cmdSetLine("MIWU_CODEX_PROFILE", values.providerId),
        cmdSetLine("MIWU_CODEX_MODEL", values.model),
        cmdSetLine("MIWU_CODEX_MODEL_CATALOG_FILE", values.modelCatalogFile),
        cmdSetLine("MIWU_CODEX_MODEL_PROVIDER", values.providerId),
        cmdSetLine("MIWU_CODEX_PROFILE_CONFIG_FORMAT", values.configFormat),
        cmdSetLine("MIWU_PROFILE_SCOPE", normalizeProfileScope(profile.scope)),
        cmdSetLine("MIWU_CODEX_REMOTE_FRONTEND_MODE", remoteFrontendMode),
        "if not defined CODEXL_REAL_CODEX_CLI_PATH set \"CODEXL_REAL_CODEX_CLI_PATH=%MIWU_REAL_CODEX_CLI_PATH%\"",
        "if not defined CODEXL_BUNDLED_CODEX_CLI_PATH set \"CODEXL_BUNDLED_CODEX_CLI_PATH=%MIWU_BUNDLED_CODEX_CLI_PATH%\"",
        cmdSetLine("CODEXL_CODEX_PROFILE", values.providerId),
        cmdSetLine("CODEXL_CODEX_MODEL_CATALOG_FILE", values.modelCatalogFile),
        cmdSetLine("CODEXL_CODEX_MODEL_PROVIDER", values.providerId),
        cmdSetLine("CODEXL_CODEX_WORKSPACE_NAME", workspaceName),
        cmdSetLine("CODEXL_CODEX_PROFILE_CONFIG_FORMAT", values.configFormat),
        cmdSetLine("CODEXL_CODEX_CORE_MODE", remoteFrontendMode)
      ];
  return [
    "@echo off",
    ...envExports,
    ...agentEnvExports,
    ...(profile.agent === "codex" ? cmdEnvExports({
      MIWU_CODEX_ISOLATED_IDENTITY: normalizeProfileScope(profile.scope) === "global" ? "0" : "1",
      CODEXL_CODEX_ISOLATED_IDENTITY: normalizeProfileScope(profile.scope) === "global" ? "0" : "1",
      MIWU_TOOLHUB_WEB_SEARCH: gatewayServerTools(config) ? "1" : "0",
      MIWU_TOOLHUB_IMAGE_SEARCH: gatewayImageSearch(config) ? "1" : "0",
      MIWU_CODEX_NATIVE_IMAGE_GENERATION: profile.codexNativeImageGeneration ? "1" : "0"
    }) : []),
    ...cmdProfileSurfaceExports(surface),
    ...botEnvExports,
    ...cmdCodexlProfileSurfaceExports(),
    ...nodeRuntimeCmdExecLines(runtimeFile),
    ""
  ].join("\r\n");
}

function shellBotGatewayEnvExports(config: AppConfig, profile: ProfileConfig): string[] {
  return [
    'if [ "$MIWU_PROFILE_SURFACE" = "app" ]; then',
    ...Object.entries(botGatewayProfileEnv(config, profile, "app")).map(([key, value]) => `  export ${key}=${shellQuote(value)}`),
    "else",
    ...Object.entries(botGatewayProfileEnv(config, profile, "cli")).map(([key, value]) => `  export ${key}=${shellQuote(value)}`),
    "fi"
  ];
}

function shellEnvExports(env: Record<string, string>): string[] {
  return Object.entries(env).map(([key, value]) => `export ${key}=${shellQuote(value)}`);
}

function cmdBotGatewayEnvExports(config: AppConfig, profile: ProfileConfig): string[] {
  return [
    `if /I "%MIWU_PROFILE_SURFACE%"=="app" (`,
    ...Object.entries(botGatewayProfileEnv(config, profile, "app")).map(([key, value]) => cmdSetLine(key, value, "  ")),
    ") else (",
    ...Object.entries(botGatewayProfileEnv(config, profile, "cli")).map(([key, value]) => cmdSetLine(key, value, "  ")),
    ")"
  ];
}

function cmdEnvExports(env: Record<string, string>): string[] {
  return Object.entries(env).map(([key, value]) => cmdSetLine(key, value));
}

function withoutBotGatewayEnv(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter(([key]) => !isBotGatewayEnvKey(key)));
}

function isBotGatewayEnvKey(key: string): boolean {
  return key === "BOT_GATEWAY_STATE_DIR" ||
    key.startsWith("MIWU_BOT_") ||
    key.startsWith("CODEXL_BOT_") ||
    key === "MIWU_BOT_GATEWAY_SDK_MODULE";
}

function removeRootTomlKeys(source: string, keys: string[]): string {
  const keyPattern = keys.map(escapeRegExp).join("|");
  const pattern = new RegExp(`^\\s*(?:${keyPattern})\\s*=.*(?:\\n|$)`, "gm");
  return source.replace(pattern, "");
}

function rootTomlAssignment(source: string, key: string): string | undefined {
  const rootEnd = firstTomlTableIndex(source);
  const rootSource = rootEnd === -1 ? source : source.slice(0, rootEnd);
  const pattern = new RegExp(`^\\s*${escapeRegExp(key)}\\s*=.*$`, "m");
  return rootSource.match(pattern)?.[0].trim();
}

function managedModelAssignment(source: string, configuredModel: string): string {
  const currentAssignment = rootTomlAssignment(source, "model");
  const previousConfiguredModel = managedConfiguredModel(source);
  const configuredModelChanged = previousConfiguredModel !== undefined && previousConfiguredModel !== tomlString(configuredModel);
  return currentAssignment && !configuredModelChanged
    ? currentAssignment
    : `model = ${tomlString(configuredModel)}`;
}

function managedConfiguredModel(source: string): string | undefined {
  const pattern = new RegExp(`^\\s*${escapeRegExp(managedConfiguredModelPrefix)}(.+?)\\s*$`, "m");
  return source.match(pattern)?.[1];
}

function removeManagedConfiguredModelLine(source: string): string {
  const pattern = new RegExp(`^\\s*${escapeRegExp(managedConfiguredModelPrefix)}.*(?:\\n|$)`, "gm");
  return source.replace(pattern, "");
}

function removeCodexProviderTable(source: string, providerId: string): string {
  return removeTomlTable(source, "model_providers", providerId);
}

function removeCodexProfileTable(source: string, providerId: string): string {
  return removeTomlTable(source, "profiles", providerId);
}

function removeCodexMcpServerTable(
  source: string,
  serverName: string,
  options: { includeChildTables?: boolean } = {}
): string {
  const lines = source.split(/(?<=\n)/);
  const headers = new Set([
    `[mcp_servers.${serverName}]`,
    `[mcp_servers.${tomlQuotedKey(serverName)}]`,
    `[mcp_servers.${serverName}.env]`,
    `[mcp_servers.${tomlQuotedKey(serverName)}.env]`,
    `[mcp_servers.${serverName}.http_headers]`,
    `[mcp_servers.${tomlQuotedKey(serverName)}.http_headers]`,
    `[mcp_servers.${serverName}.env_http_headers]`,
    `[mcp_servers.${tomlQuotedKey(serverName)}.env_http_headers]`
  ]);
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!headers.has(trimmed) && !isCodexMcpServerChildTable(trimmed, serverName, Boolean(options.includeChildTables))) {
      kept.push(line);
      continue;
    }

    index += 1;
    while (index < lines.length && !/^\s*\[/.test(lines[index])) {
      index += 1;
    }
    index -= 1;
  }
  return kept.join("");
}

function isCodexMcpServerChildTable(trimmedLine: string, serverName: string, enabled: boolean): boolean {
  if (!enabled) {
    return false;
  }
  return trimmedLine.startsWith(`[mcp_servers.${serverName}.`) ||
    trimmedLine.startsWith(`[mcp_servers.${tomlQuotedKey(serverName)}.`);
}

function removeTomlTable(source: string, section: string, name: string): string {
  const lines = source.split(/(?<=\n)/);
  const headers = new Set([
    `[${section}.${name}]`,
    `[${section}.${tomlQuotedKey(name)}]`
  ]);
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!headers.has(line.trim())) {
      kept.push(line);
      continue;
    }

    index += 1;
    while (index < lines.length && !/^\s*\[/.test(lines[index])) {
      index += 1;
    }
    index -= 1;
  }
  return kept.join("");
}

function legacyCodexProfileTableBody(source: string, providerId: string): string {
  const headers = new Set([
    `[profiles.${providerId}]`,
    `[profiles.${tomlQuotedKey(providerId)}]`
  ]);
  const lines: string[] = [];
  let inTarget = false;
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^\s*\[/.test(trimmed)) {
      if (inTarget) {
        break;
      }
      inTarget = headers.has(trimmed);
      continue;
    }
    if (inTarget) {
      lines.push(line);
    }
  }
  return lines.join("\n").trim();
}

function removeManagedMarkerLines(source: string, markers: string[]): string {
  const markerPattern = markers.map(escapeRegExp).join("|");
  const pattern = new RegExp(`^\\s*(?:${markerPattern})\\s*(?:\\n|$)`, "gm");
  return source.replace(pattern, "");
}

function firstTomlTableIndex(source: string): number {
  const match = source.match(/^\s*\[/m);
  return match?.index ?? -1;
}

function readJsonObject(file: string): Record<string, unknown> {
  if (!existsSync(file)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// V8's JSON errors can echo a snippet of a private settings file.
function safeJsonError(error: unknown): string {
  if (!(error instanceof SyntaxError)) return formatError(error);
  return error.message.match(/at position \d+(?: \(line \d+ column \d+\))?/)?.[0] ?? "Check the JSON syntax.";
}

function readClaudeCodeSettingsObject(file: string): Record<string, unknown> {
  if (!existsSync(file)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (isRecord(parsed)) {
      return parsed;
    }
    throw new Error("root value is not an object");
  } catch (error) {
    throw new Error(`Claude Code settings file is not valid JSON: ${file}. ${safeJsonError(error)}`);
  }
}

function writeClaudeCodeSettingsIfManagedChanged(
  file: string,
  settings: Record<string, unknown>,
  nextSettings: Record<string, unknown>,
  managedEnvKeys: Set<string>,
  managedSettingPaths: string[] = []
): { backupFile?: string; changed: boolean } {
  if (!claudeCodeSettingsManagedFieldsChanged(settings, nextSettings, managedEnvKeys, managedSettingPaths)) {
    chmodFileIfRequested(file, privateFileMode);
    return { changed: false };
  }
  return writeFileWithBackup(file, `${JSON.stringify(nextSettings, null, 2)}\n`, { mode: privateFileMode });
}

function claudeCodeSettingsManagedFieldsChanged(
  settings: Record<string, unknown>,
  nextSettings: Record<string, unknown>,
  managedEnvKeys: Set<string>,
  managedSettingPaths: string[] = []
): boolean {
  if (settings.apiKeyHelper !== nextSettings.apiKeyHelper) {
    return true;
  }

  const settingsEnv = isRecord(settings.env) ? settings.env : {};
  const nextEnv = isRecord(nextSettings.env) ? nextSettings.env : {};
  const envKeys = new Set(managedEnvKeys);
  for (const key of [...Object.keys(settingsEnv), ...Object.keys(nextEnv)]) {
    if (isManagedClaudeCodeSettingsEnvKey(key)) {
      envKeys.add(key);
    }
  }

  for (const key of envKeys) {
    if (settingsEnv[key] !== nextEnv[key]) {
      return true;
    }
  }

  for (const pathValue of managedSettingPaths) {
    const pathParts = parseClaudeCodeSettingsPath(pathValue);
    if (!jsonValuesEqual(readJsonPath(settings, pathParts), readJsonPath(nextSettings, pathParts))) {
      return true;
    }
  }
  return false;
}

function readJsonPath(value: Record<string, unknown>, pathParts: string[]): unknown {
  let current: unknown = value;
  for (const key of pathParts) {
    if (!isRecord(current) || !hasOwn(current, key)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}

function jsonValuesEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function withoutManagedClaudeCodeApiKeyHelper(settings: Record<string, unknown>): Record<string, unknown> {
  const nextSettings = { ...settings };
  if (isManagedClaudeCodeApiKeyHelper(nextSettings.apiKeyHelper)) {
    delete nextSettings.apiKeyHelper;
  }
  return nextSettings;
}

function isManagedClaudeCodeApiKeyHelper(value: unknown): boolean {
  return typeof value === "string" && value.includes("miwu-claude-code-api-key-");
}

function claudeCodeManagedSettingsEnvKeys(
  profileEnvValues: Record<string, string>,
  profileSettingsEnv: Record<string, string>,
  mcpConfigEnv: Record<string, string>,
  timezoneEnv: Record<string, string>,
  wifEnv: Record<string, string>
): Set<string> {
  return new Set([
    ...claudeCodeGatewayEnvKeys,
    ...claudeCodeNoProxyEnvKeys,
    ...claudeCodeGatewayCompatibilityEnvKeys,
    ...claudeCodeFirstPartyProviderEnvKeys,
    ...claudeCodeWifEnvKeys,
    ...Object.keys(profileEnvValues),
    ...Object.keys(profileSettingsEnv),
    ...Object.keys(mcpConfigEnv),
    ...Object.keys(wifEnv),
    ...Object.keys(timezoneEnv),
    CLAUDE_CODE_MCP_CONFIG_ENV,
    CODEXL_CLAUDE_CODE_MCP_CONFIG_ENV
  ]);
}

function isManagedClaudeCodeSettingsEnvKey(key: string): boolean {
  return (claudeCodeGatewayEnvKeys as readonly string[]).includes(key) ||
    (claudeCodeNoProxyEnvKeys as readonly string[]).includes(key) ||
    (claudeCodeGatewayCompatibilityEnvKeys as readonly string[]).includes(key) ||
    isClaudeCodeFirstPartyProviderEnvKey(key) ||
    isClaudeCodeWifEnvKey(key) ||
    key === CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY_ENV ||
    key === CLAUDE_CODE_MCP_CONFIG_ENV ||
    key === CODEXL_CLAUDE_CODE_MCP_CONFIG_ENV ||
    isClaudeCodeManagedModelEnvKey(key) ||
    isBotGatewayEnvKey(key);
}

function isClaudeCodeFirstPartyProviderEnvKey(key: string): boolean {
  return (claudeCodeFirstPartyProviderEnvKeys as readonly string[]).includes(key);
}

function isClaudeCodeWifEnvKey(key: string): boolean {
  return (claudeCodeWifEnvKeys as readonly string[]).includes(key);
}

function writeFileWithBackup(
  file: string,
  content: string,
  options: { mode?: number } = {}
): { backupFile?: string; changed: boolean } {
  mkdirSync(path.dirname(file), { recursive: true });
  const previous = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (previous === content) {
    chmodFileIfRequested(file, options.mode);
    return { changed: false };
  }
  ensureOriginalSnapshot(file, previous, options.mode);
  const backupFile = previous === undefined ? undefined : backupFilePath(file);
  if (backupFile) {
    copyFileSync(file, backupFile);
    chmodFileIfRequested(backupFile, options.mode);
  }
  writeFileSync(file, content, options.mode === undefined ? "utf8" : { encoding: "utf8", mode: options.mode });
  chmodFileIfRequested(file, options.mode);
  return { backupFile, changed: true };
}

function writeGeneratedFileIfChanged(
  file: string,
  content: string,
  options: { mode?: number } = {}
): { changed: boolean } {
  mkdirSync(path.dirname(file), { recursive: true });
  const previous = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (previous === content) {
    chmodFileIfRequested(file, options.mode);
    return { changed: false };
  }
  writeFileSync(file, content, options.mode === undefined ? "utf8" : { encoding: "utf8", mode: options.mode });
  chmodFileIfRequested(file, options.mode);
  return { changed: true };
}

export function cleanupGeneratedBinBackups(configDir = CONFIGDIR): number {
  const binDir = path.join(configDir, "bin");
  let entries: string[];
  try {
    entries = readdirSync(binDir);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    const baseName = generatedBinBackupBaseName(entry);
    if (!baseName || !isManagedGeneratedBinFile(baseName)) {
      continue;
    }
    try {
      rmSync(path.join(binDir, entry), { force: true });
      removed += 1;
    } catch {
      // Cleanup is best effort; stale backups should never block profile launch.
    }
  }
  return removed;
}

function cleanupInactiveOpenCodeWrappers(profiles: ProfileConfig[]): number {
  const binDir = path.join(CONFIGDIR, "bin");
  const activeFiles = new Set(profiles
    .filter((profile) => profile.agent === "opencode" && profile.enabled)
    .map(openCodeWrapperFilename));
  let entries: string[];
  try {
    entries = readdirSync(binDir);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.startsWith("miwu-opencode-wrapper-") || activeFiles.has(entry)) {
      continue;
    }
    rmSync(path.join(binDir, entry), { force: true });
    removed += 1;
  }
  return removed;
}

function cleanupInactiveKiloWrappers(profiles: ProfileConfig[]): number {
  const binDir = path.join(CONFIGDIR, "bin");
  const activeFiles = new Set(profiles
    .filter((profile) => profile.agent === "kilo" && profile.enabled)
    .map(kiloWrapperFilename));
  let entries: string[];
  try {
    entries = readdirSync(binDir);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.startsWith("miwu-kilo-wrapper-") || activeFiles.has(entry)) {
      continue;
    }
    rmSync(path.join(binDir, entry), { force: true });
    removed += 1;
  }
  return removed;
}

function cleanupInactiveClaudeCodeGeneratedFiles(profiles: ProfileConfig[]): number {
  const binDir = path.join(CONFIGDIR, "bin");
  const activeFiles = new Set(profiles
    .filter((profile) => profile.agent === "claude-code" && profile.enabled)
    .flatMap((profile) => [
      ...(resolveClaudeCodeGatewayAuthMode(profile) === "api-key-helper" ? [claudeCodeLegacyApiKeyHelperFilename(profile)] : []),
      claudeCodeWifIdentityTokenFilename(profile),
      claudeCodeWrapperFilename(profile),
      ...(hasClaudeCodeAgents(profile) ? [claudeCodeAgentsFilename(profile)] : [])
    ]));
  let entries: string[];
  try {
    entries = readdirSync(binDir);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!isClaudeCodeGeneratedRuntimeFile(entry) || activeFiles.has(entry)) {
      continue;
    }
    rmSync(path.join(binDir, entry), { force: true });
    removed += 1;
  }
  return removed;
}

function isClaudeCodeGeneratedRuntimeFile(fileName: string): boolean {
  return fileName.startsWith("miwu-claude-code-api-key-") ||
    fileName.startsWith("miwu-claude-code-wif-token-") ||
    fileName.startsWith("miwu-claude-code-wrapper-");
}

function generatedBinBackupBaseName(entry: string): string | undefined {
  const backupMarker = ".miwu-backup-";
  const backupIndex = entry.indexOf(backupMarker);
  if (backupIndex !== -1) {
    return entry.slice(0, backupIndex);
  }
  for (const suffix of [originalMissingSuffix, originalBackupSuffix]) {
    if (entry.endsWith(suffix)) {
      return entry.slice(0, -suffix.length);
    }
  }
  return undefined;
}

function isManagedGeneratedBinFile(fileName: string): boolean {
  const normalized = fileName.replace(/\.cmd$/i, "");
  return normalized === "miwu" ||
    normalized === "miwu-app" ||
    normalized === "miwu-cli.js" ||
    normalized === TOOL_HUB_MCP_RUNTIME_FILE_NAME ||
    normalized === codexMiddlewareRuntimeFilename() ||
    normalized.startsWith("miwu-claude-code-api-key-") ||
    normalized.startsWith("miwu-claude-code-wif-token-") ||
    normalized.startsWith("miwu-claude-code-wrapper-") ||
    normalized.startsWith("miwu-grok-cli-wrapper-") ||
    normalized.startsWith("miwu-kimi-cli-wrapper-") ||
    normalized.startsWith("miwu-pi-wrapper-") ||
    normalized.startsWith("miwu-opencode-wrapper-") ||
    normalized.startsWith("miwu-kilo-wrapper-") ||
    normalized.startsWith("miwu-codex-cli-stdio-");
}

type RestoreFileResult = {
  backupFile?: string;
  changed: boolean;
  file: string;
  missingBackup: boolean;
  restored: boolean;
};

function restoreDisabledGlobalProfile(
  profile: ProfileConfig,
  file: string,
  disabledMessage: string,
  isManagedContent: (content: string) => boolean
): ProfileClientApplyStatus {
  if (!isGlobalProfile(profile)) {
    return disabledStatus(profile.agent, file, disabledMessage);
  }

  const trackedClaude = profile.agent === "claude-code" && readClaudeCodeProfileSettingsState(profile).applied;
  const restoreResult = restoreGlobalConfigFile(file, {
    isManagedContent: trackedClaude ? content => {
      const settings = parseJsonContent(content);
      if (!settings) return false;
      const env = isRecord(settings.env) ? settings.env : {};
      return isManagedClaudeCodeApiKeyHelper(settings.apiKeyHelper) ||
        (env.ANTHROPIC_FEDERATION_RULE_ID === claudeCodeWifFederationRuleId && env.ANTHROPIC_ORGANIZATION_ID === claudeCodeWifOrganizationId) ||
        claudeCodeGatewayEnvKeys.every(key => typeof env[key] === "string" &&
          trackedClaude[JSON.stringify(["env", key])] === claudeSettingFingerprint(env[key]));
    } : isManagedContent,
    mode: privateFileMode,
    restoreContent: trackedClaude ? (current, original) => restoreClaudeCodeOwnedSettings(profile, current, original) : undefined
  });
  return disabledRestoreStatus(profile.agent, file, disabledMessage, restoreResult, profile.name || profile.id || profile.agent);
}

function disabledProfileStatus(profile: ProfileConfig): ProfileClientApplyStatus {
  if (isCatalogAgent(profile.agent)) {
    return disabledStatus(profile.agent, profilePath(profile), agentDisplayName(profile.agent) + " profile is disabled.");
  }
  if (profile.agent === "antigravity") {
    return disabledStatus("antigravity", CONFIGDIR, "Antigravity profile is disabled.");
  }
  if (profile.agent === "claude-code") {
    return restoreDisabledGlobalProfile(profile, resolveClaudeCodeSettingsFile(profile), "Claude Code profile is disabled.", claudeCodeManagedContentPredicate(profile));
  }
  if (profile.agent === "zcode") {
    return restoreDisabledZcodeProfile(profile, resolveCodexConfigFile(profile));
  }
  if (profile.agent === "grok") {
    return disabledStatus("grok", grokWrapperPath(profile), "Grok CLI profile is disabled.");
  }
  if (profile.agent === "kimi") {
    return disabledStatus("kimi", kimiWrapperPath(profile), "Kimi CLI profile is disabled.");
  }
  if (profile.agent === "pi") {
    return disabledStatus("pi", piWrapperPath(profile), "Pi profile is disabled.");
  }
  if (profile.agent === "claude-design") {
    return disabledStatus("claude-design", CONFIGDIR, "Claude Design profile is disabled.");
  }
  if (profile.agent === "opencode") {
    const providerId = openCodeProviderId(profile);
    return restoreDisabledGlobalProfile(
      profile,
      resolveOpenCodeConfigFile(CONFIGDIR, profile),
      "OpenCode profile is disabled.",
      (content) => isManagedOpenCodeConfigContent(content, providerId)
    );
  }
  if (profile.agent === "kilo") {
    const providerId = kiloProviderId(profile);
    return restoreDisabledGlobalProfile(
      profile,
      resolveKiloConfigFile(CONFIGDIR, profile),
      "Kilo CLI profile is disabled.",
      (content) => isManagedKiloConfigContent(content, providerId)
    );
  }
  const providerId = sanitizeCodexProviderId(profile.providerId || "") || "miwu";
  const clientName = agentDisplayName(profile.agent);
  return restoreDisabledGlobalProfile(
    profile,
    resolveCodexConfigFile(profile),
    `${clientName} profile is disabled.`,
    (content) => isManagedCodexConfigContent(content, providerId)
  );
}

export function restoreInactiveGlobalProfileConfigs(profiles: ProfileConfig[]): ProfileClientApplyStatus[] {
  const statuses: ProfileClientApplyStatus[] = [];
  if (!profiles.some((profile) => profile.agent === "claude-code" && profile.enabled && isGlobalProfile(profile))) {
    for (const file of uniqueResolvedPaths([
      "~/.claude/settings.json",
      ...profiles
        .filter((profile) => profile.agent === "claude-code")
        .map((profile) => profile.settingsFile || "")
        .filter(Boolean)
    ])) {
      const restoreResult = restoreGlobalConfigFile(file, {
        isManagedContent: isManagedClaudeCodeSettingsContent,
        mode: privateFileMode
      });
      if (restoreResult.changed || restoreResult.missingBackup) {
        statuses.push(inactiveGlobalCleanupStatus("claude-code", file, restoreResult));
      }
    }
  }
  const codexProfiles = profiles.filter((profile) => profile.agent === "codex");
  if (codexProfiles.length > 0 && !codexProfiles.some((profile) => profile.enabled && isGlobalProfile(profile))) {
    const providerIds = codexCompatibleProviderIds(codexProfiles);
    for (const file of uniqueResolvedPaths([
      ...codexProfiles.map(globalCodexConfigCandidate)
    ])) {
      const restoreResult = restoreGlobalConfigFile(file, {
        isManagedContent: (content) => providerIds.some((providerId) => isManagedCodexConfigContent(content, providerId)),
        mode: privateFileMode
      });
      if (restoreResult.changed || restoreResult.missingBackup) {
        statuses.push(inactiveGlobalCleanupStatus("codex", file, restoreResult));
      }
    }
  }
  const workbuddyProfiles = profiles.filter((profile) => profile.agent === "workbuddy");
  if (workbuddyProfiles.length > 0 && !workbuddyProfiles.some((profile) => profile.enabled && isGlobalProfile(profile))) {
    const providerIds = codexCompatibleProviderIds(workbuddyProfiles);
    for (const file of uniqueResolvedPaths([
      ...workbuddyProfiles.map(globalCodexConfigCandidate)
    ])) {
      const restoreResult = restoreGlobalConfigFile(file, {
        isManagedContent: (content) => providerIds.some((providerId) => isManagedCodexConfigContent(content, providerId)),
        mode: privateFileMode
      });
      if (restoreResult.changed || restoreResult.missingBackup) {
        statuses.push(inactiveGlobalCleanupStatus("workbuddy", file, restoreResult));
      }
    }
  }
  const openCodeProfiles = profiles.filter((profile) => profile.agent === "opencode");
  if (openCodeProfiles.length > 0 && !openCodeProfiles.some((profile) => profile.enabled && isGlobalProfile(profile))) {
    const providerIds = [...new Set([
      "miwu",
      ...openCodeProfiles.map(openCodeProviderId)
    ])];
    for (const file of uniqueResolvedPaths(openCodeProfiles.map(globalOpenCodeConfigCandidate))) {
      const restoreResult = restoreGlobalConfigFile(file, {
        isManagedContent: (content) => providerIds.some((providerId) => isManagedOpenCodeConfigContent(content, providerId)),
        mode: privateFileMode
      });
      if (restoreResult.changed || restoreResult.missingBackup) {
        statuses.push(inactiveGlobalCleanupStatus("opencode", file, restoreResult));
      }
    }
  }
  const kiloProfiles = profiles.filter((profile) => profile.agent === "kilo");
  if (kiloProfiles.length > 0 && !kiloProfiles.some((profile) => profile.enabled && isGlobalProfile(profile))) {
    const providerIds = [...new Set([
      "miwu",
      ...kiloProfiles.map(kiloProviderId)
    ])];
    for (const file of uniqueResolvedPaths(kiloProfiles.map(globalKiloConfigCandidate))) {
      const restoreResult = restoreGlobalConfigFile(file, {
        isManagedContent: (content) => providerIds.some((providerId) => isManagedKiloConfigContent(content, providerId)),
        mode: privateFileMode
      });
      if (restoreResult.changed || restoreResult.missingBackup) {
        statuses.push(inactiveGlobalCleanupStatus("kilo", file, restoreResult));
      }
    }
  }
  const zcodeProfiles = profiles.filter((profile) => profile.agent === "zcode");
  if (zcodeProfiles.length > 0 && !zcodeProfiles.some((profile) => profile.enabled && isGlobalProfile(profile))) {
    const providerIds = [...new Set([
      "miwu",
      ...zcodeProfiles.map((profile) => sanitizeCodexProviderId(profile.providerId || "")).filter(Boolean)
    ])];
    const configFiles = uniqueResolvedPaths([
      ...zcodeProfiles.map((profile) => resolveZcodeConfigFile(profile))
    ]);
    for (const configFile of configFiles) {
      const storageRoot = zcodeHomeFromConfigFile(configFile);
      for (const file of [
        configFile,
        path.join(storageRoot, "v2", "config.json"),
        path.join(storageRoot, "v2", "bots-model-cache.v2.json")
      ]) {
        const restoreResult = restoreGlobalConfigFile(file, {
          isManagedContent: (content) => providerIds.some((providerId) => isManagedZcodeConfigContent(content, providerId)),
          mode: privateFileMode
        });
        if (restoreResult.changed || restoreResult.missingBackup) {
          statuses.push(inactiveGlobalCleanupStatus("zcode", file, restoreResult));
        }
      }
    }
  }
  return statuses;
}

function globalCodexConfigCandidate(profile: ProfileConfig): string {
  const codexHome = profile.codexHome?.trim();
  if (codexHome) {
    return path.join(resolveUserPath(codexHome), "config.toml");
  }
  return profile.configFile || defaultCodexConfigFile(profile.agent);
}

function codexCompatibleProviderIds(profiles: ProfileConfig[]): string[] {
  return [...new Set([
    "miwu",
    ...profiles.map((profile) => sanitizeCodexProviderId(profile.providerId || "")).filter(Boolean)
  ])];
}

function globalOpenCodeConfigCandidate(profile: ProfileConfig): string {
  return resolveOpenCodeConfigFile(CONFIGDIR, { ...profile, scope: "global" });
}

function globalKiloConfigCandidate(profile: ProfileConfig): string {
  return resolveKiloConfigFile(CONFIGDIR, { ...profile, scope: "global" });
}

export function restoreGlobalProfileConfigsOnExit(
  profiles: ProfileConfig[],
  options: { manageMarker?: boolean } = {}
): ProfileClientApplyStatus[] {
  const manageMarker = options.manageMarker !== false;
  const records = dedupeGlobalProfileTakeovers([
    ...(manageMarker ? ownedGlobalProfileTakeovers ?? readGlobalProfileTakeoverMarker() : []),
    ...globalProfileTakeoverRecords(profiles)
  ]);
  const statuses = restoreGlobalProfileTakeoverRecords(records);
  if (manageMarker && statuses.every((status) => status.ok)) {
    clearGlobalProfileTakeoverMarker();
    ownedGlobalProfileTakeovers = [];
  }
  return statuses;
}

function synchronizeGlobalProfileTakeovers(
  profiles: ProfileConfig[],
  canTakeOver: boolean,
  excludedAgents: ReadonlySet<ProfileClientKind> = new Set()
): ProfileClientApplyStatus[] {
  const next = canTakeOver ? globalProfileTakeoverRecords(profiles) : [];
  const previous = ownedGlobalProfileTakeovers ?? readGlobalProfileTakeoverMarker();
  const preserved = previous.filter((record) => excludedAgents.has(record.agent));
  const restorable = previous.filter((record) => !excludedAgents.has(record.agent));
  if (JSON.stringify(restorable) === JSON.stringify(next)) {
    storeGlobalProfileTakeoverRecords(dedupeGlobalProfileTakeovers([...preserved, ...next]));
    return [];
  }

  const statuses = restorable.length > 0 ? restoreGlobalProfileTakeoverRecords(restorable) : [];
  const markerRecords = statuses.every((status) => status.ok)
    ? dedupeGlobalProfileTakeovers([...preserved, ...next])
    : dedupeGlobalProfileTakeovers([...preserved, ...restorable, ...next]);
  storeGlobalProfileTakeoverRecords(markerRecords);
  return statuses;
}

function storeGlobalProfileTakeoverRecords(records: GlobalProfileTakeoverRecord[]): void {
  const previous = ownedGlobalProfileTakeovers;
  ownedGlobalProfileTakeovers = records;
  if (JSON.stringify(previous) === JSON.stringify(records)) {
    return;
  }
  if (records.length > 0) {
    writeGlobalProfileTakeoverMarker(records);
  } else {
    clearGlobalProfileTakeoverMarker();
  }
}

function globalProfileTakeoverRecords(profiles: ProfileConfig[]): GlobalProfileTakeoverRecord[] {
  return dedupeGlobalProfileTakeovers(profiles
    .filter((profile) => profile.enabled && !isCatalogAgent(profile.agent) && !hasGlobalCatalogHome(profile.agent) && isGlobalProfile(profile))
    .map((profile) => ({
      agent: profile.agent,
      codexHome: profile.codexHome?.trim() || undefined,
      configFile: profile.configFile?.trim() || undefined,
      id: profile.id,
      name: profile.name,
      providerId: profile.providerId?.trim() || undefined,
      settingsFile: profile.settingsFile?.trim() || undefined
    })));
}

function restoreGlobalProfileTakeoverRecords(records: GlobalProfileTakeoverRecord[]): ProfileClientApplyStatus[] {
  return records.map((record) => disabledProfileStatus({
    ...record,
    enabled: false,
    env: {},
    model: "",
    scope: "global",
    surface: "auto"
  }));
}

function dedupeGlobalProfileTakeovers(records: GlobalProfileTakeoverRecord[]): GlobalProfileTakeoverRecord[] {
  const seen = new Set<string>();
  return records.filter((record) => {
    const key = JSON.stringify(record);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function readGlobalProfileTakeoverMarker(): GlobalProfileTakeoverRecord[] {
  try {
    const parsed = JSON.parse(readFileSync(globalProfileTakeoverFile, "utf8")) as { profiles?: unknown };
    if (!Array.isArray(parsed.profiles)) {
      return [];
    }
    return parsed.profiles.filter((value): value is GlobalProfileTakeoverRecord =>
      isRecord(value) &&
      (value.agent === "claude-code" || value.agent === "codex" || value.agent === "opencode" || value.agent === "kilo" || value.agent === "workbuddy" || value.agent === "zcode") &&
      typeof value.id === "string" &&
      typeof value.name === "string"
    );
  } catch {
    return [];
  }
}

function writeGlobalProfileTakeoverMarker(records: GlobalProfileTakeoverRecord[]): void {
  mkdirSync(path.dirname(globalProfileTakeoverFile), { recursive: true });
  writeFileSync(globalProfileTakeoverFile, `${JSON.stringify({ profiles: records, version: 1 }, null, 2)}\n`, {
    encoding: "utf8",
    mode: privateFileMode
  });
}

function clearGlobalProfileTakeoverMarker(): void {
  rmSync(globalProfileTakeoverFile, { force: true });
}

function inactiveGlobalCleanupStatus(
  client: ProfileClientKind,
  file: string,
  restoreResult: RestoreFileResult
): ProfileClientApplyStatus {
  return {
    backupFile: restoreResult.backupFile,
    client,
    enabled: false,
    message: restoreResult.missingBackup
      ? `No active global ${agentDisplayName(client)} profile is configured, but the global config is managed by miwu and no original backup was found.`
      : `${agentDisplayName(client)} global config was restored because no active global profile is configured.`,
    ok: !restoreResult.missingBackup,
    path: resolveUserPath(file)
  };
}

function uniqueResolvedPaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of paths) {
    const resolved = resolveUserPath(item);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(resolved);
  }
  return result;
}

function uniqueOrderedStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function restoreDisabledZcodeProfile(profile: ProfileConfig, configFile: string): ProfileClientApplyStatus {
  const disabledMessage = "ZCode profile is disabled.";
  if (!isGlobalProfile(profile)) {
    return disabledStatus("zcode", configFile, disabledMessage);
  }

  const providerId = sanitizeCodexProviderId(profile.providerId || "") || "miwu";
  const storageRoot = zcodeHomeFromConfigFile(configFile);
  const files = [
    configFile,
    path.join(storageRoot, "v2", "config.json"),
    path.join(storageRoot, "v2", "bots-model-cache.v2.json")
  ];
  const results = files.map((file) =>
    restoreGlobalConfigFile(file, {
      isManagedContent: (content) => isManagedZcodeConfigContent(content, providerId),
      mode: privateFileMode
    })
  );
  const changed = results.some((result) => result.changed);
  const restored = results.some((result) => result.restored);
  const missingBackup = results.some((result) => result.missingBackup);
  return {
    backupFile: results.find((result) => result.backupFile)?.backupFile,
    client: "zcode",
    enabled: false,
    message: missingBackup
      ? `${disabledMessage} No original ZCode config backup was found for ${profile.name || profile.id || "this profile"}.`
      : restored
        ? changed
          ? "ZCode config was restored from the miwu backup because the global profile is disabled."
          : "ZCode config already matches the miwu backup; profile is disabled."
        : disabledMessage,
    ok: !missingBackup,
    path: resolveUserPath(configFile)
  };
}

function disabledRestoreStatus(
  client: ProfileClientKind,
  file: string,
  disabledMessage: string,
  restoreResult: RestoreFileResult,
  profileName: string
): ProfileClientApplyStatus {
  return {
    backupFile: restoreResult.backupFile,
    client,
    enabled: false,
    message: restoreResult.missingBackup
      ? `${disabledMessage} No original ${agentDisplayName(client)} config backup was found for ${profileName}.`
      : restoreResult.restored
        ? restoreResult.changed
          ? `${agentDisplayName(client)} config was restored from the miwu backup because the global profile is disabled.`
          : `${agentDisplayName(client)} config already matches the miwu backup; profile is disabled.`
        : disabledMessage,
    ok: !restoreResult.missingBackup,
    path: resolveUserPath(file)
  };
}

function restoreGlobalConfigFile(
  file: string,
  options: {
    isManagedContent: (content: string) => boolean;
    mode?: number;
    restoreContent?: (current: string, original: string) => string;
  }
): RestoreFileResult {
  const current = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const currentManaged = current !== undefined && options.isManagedContent(current);
  if (current !== undefined && !currentManaged) {
    return { changed: false, file, missingBackup: false, restored: false };
  }

  const snapshot = originalSnapshotCandidate(file, options.isManagedContent);
  if (snapshot) {
    const restoredContent = current !== undefined && options.restoreContent ? options.restoreContent(current, snapshot.content) : snapshot.content;
    if (current === restoredContent) {
      chmodFileIfRequested(file, options.mode);
      return { changed: false, file, missingBackup: false, restored: true };
    }

    const backupFile = current === undefined ? undefined : backupCurrentConfigFile(file, options.mode);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, restoredContent, options.mode === undefined ? "utf8" : { encoding: "utf8", mode: options.mode });
    chmodFileIfRequested(file, options.mode);
    return { backupFile, changed: true, file, missingBackup: false, restored: true };
  }

  if (existsSync(originalMissingFilePath(file))) {
    if (currentManaged) {
      const backupFile = backupCurrentConfigFile(file, options.mode);
      const remaining = current !== undefined && options.restoreContent ? options.restoreContent(current, "{}\n") : undefined;
      if (remaining && Object.keys(parseJsonContent(remaining) ?? {}).length > 0) {
        writeFileSync(file, remaining, options.mode === undefined ? "utf8" : { encoding: "utf8", mode: options.mode });
        return { backupFile, changed: true, file, missingBackup: false, restored: true };
      }
      rmSync(file, { force: true });
      return { backupFile, changed: true, file, missingBackup: false, restored: true };
    }
    return { changed: false, file, missingBackup: false, restored: current === undefined };
  }

  return {
    changed: false,
    file,
    missingBackup: Boolean(currentManaged),
    restored: false
  };
}

function originalSnapshotCandidate(
  file: string,
  isManagedContent: (content: string) => boolean
): { content: string; file: string } | undefined {
  // Prefer the most recent non-MIWU snapshot captured immediately before the
  // latest takeover. The permanent .miwu-original file can be stale when the
  // user changes the agent config between separate MIWU sessions.
  for (const candidate of [...backupFiles(file).reverse(), originalBackupFilePath(file)]) {
    if (!existsSync(candidate)) {
      continue;
    }
    const content = readFileSync(candidate, "utf8");
    if (!isManagedContent(content)) {
      return { content, file: candidate };
    }
  }
  return undefined;
}

function backupCurrentConfigFile(file: string, mode: number | undefined): string {
  const backupFile = backupFilePath(file);
  copyFileSync(file, backupFile);
  chmodFileIfRequested(backupFile, mode);
  return backupFile;
}

function backupFiles(file: string): string[] {
  const dir = path.dirname(file);
  const prefix = `${path.basename(file)}.miwu-backup-`;
  try {
    return readdirSync(dir)
      .filter((entry) => entry.startsWith(prefix))
      .sort()
      .map((entry) => path.join(dir, entry));
  } catch {
    return [];
  }
}

function ensureOriginalSnapshot(file: string, previous: string | undefined, mode: number | undefined): void {
  const originalBackup = originalBackupFilePath(file);
  const originalMissing = originalMissingFilePath(file);
  if (existsSync(originalBackup) || existsSync(originalMissing)) {
    return;
  }
  if (previous === undefined) {
    writeFileSync(originalMissing, "", "utf8");
    chmodFileIfRequested(originalMissing, mode);
    return;
  }
  copyFileSync(file, originalBackup);
  chmodFileIfRequested(originalBackup, mode);
}

function chmodFileIfRequested(file: string, mode: number | undefined): void {
  if (mode === undefined || process.platform === "win32") {
    return;
  }
  try {
    chmodSync(file, mode);
  } catch {
    // Best effort; the write itself should still succeed on filesystems without chmod.
  }
}

function backupFilePath(file: string): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${file}.miwu-backup-${timestamp}`;
}

function originalBackupFilePath(file: string): string {
  return `${file}${originalBackupSuffix}`;
}

function originalMissingFilePath(file: string): string {
  return `${file}${originalMissingSuffix}`;
}

function disabledStatus(client: ProfileClientKind, file: string, message: string): ProfileClientApplyStatus {
  return {
    client,
    enabled: false,
    message,
    ok: true,
    path: resolveUserPath(file)
  };
}

function unavailableModelStatus(profile: ProfileConfig, file: string): ProfileClientApplyStatus {
  return {
    client: profile.agent,
    enabled: true,
    message: NO_AVAILABLE_GATEWAY_MODELS_MESSAGE,
    ok: false,
    path: resolveUserPath(file)
  };
}

function isGlobalProfile(profile: ProfileConfig): boolean {
  return normalizeProfileScope(profile.scope) === "global";
}

function isManagedClaudeCodeSettingsContent(content: string, managedSettingPaths: string[] = []): boolean {
  const settings = parseJsonContent(content);
  if (!settings) {
    return false;
  }
  if (!isPureManagedClaudeCodeSettings(settings, managedSettingPaths)) {
    return false;
  }
  if (isManagedClaudeCodeApiKeyHelper(settings.apiKeyHelper)) {
    return true;
  }
  const env = isRecord(settings.env) ? settings.env : {};
  return typeof env.ANTHROPIC_BASE_URL === "string" &&
    typeof env.ANTHROPIC_API_BASE_URL === "string" &&
    typeof env.CLAUDE_AGENT_API_BASE_URL === "string";
}

function isPureManagedClaudeCodeSettings(settings: Record<string, unknown>, managedSettingPaths: string[] = []): boolean {
  const extraSettings = Object.fromEntries(Object.entries(settings).filter(([key]) => key !== "apiKeyHelper" && key !== "env"));
  const extraPaths = collectClaudeCodeSettingsPaths(extraSettings);
  if (extraPaths.some((pathValue) => !isClaudeCodeProfileManagedSettingsPath(pathValue, managedSettingPaths))) {
    return false;
  }
  if ("apiKeyHelper" in settings && typeof settings.apiKeyHelper !== "string") {
    return false;
  }
  if (!("env" in settings)) {
    return true;
  }
  if (!isRecord(settings.env)) {
    return false;
  }
  return Object.keys(settings.env).every((key) => isManagedClaudeCodeSettingsEnvKey(key) || (key === "TZ" && (settings.env as Record<string, unknown>).TZ === "UTC"));
}

function isClaudeCodeProfileManagedSettingsPath(pathValue: string, managedSettingPaths: string[]): boolean {
  const normalized = formatClaudeCodeSettingsPath(parseClaudeCodeSettingsPath(pathValue));
  return Boolean(normalized) && uniquePathStrings(managedSettingPaths).some((managedPath) =>
    normalized === managedPath ||
    normalized.startsWith(`${managedPath}.`) ||
    managedPath.startsWith(`${normalized}.`)
  );
}

function isManagedCodexConfigContent(content: string, providerId: string): boolean {
  if (content.includes(managedRootStart) || content.includes(managedProviderStart)) {
    return true;
  }
  const escapedProvider = escapeRegExp(providerId);
  return new RegExp(`^\\s*\\[model_providers\\.(?:${escapedProvider}|${escapeRegExp(tomlQuotedKey(providerId))})\\]`, "m").test(content);
}

function isManagedZcodeConfigContent(content: string, providerId: string): boolean {
  const config = parseJsonContent(content);
  if (!config) {
    return false;
  }
  if (isRecord(config.provider) && hasOwn(config.provider, providerId)) {
    return true;
  }
  if (isRecord(config.model) && typeof config.model.main === "string" && config.model.main.startsWith(`${providerId}/`)) {
    return true;
  }
  for (const key of ["defaultModel", "lastUsed", "lastUsedModel"]) {
    const modelRef = config[key];
    if (isRecord(modelRef) && modelRef.providerId === providerId) {
      return true;
    }
  }
  return Array.isArray(config.providers) && config.providers.some((provider) =>
    isRecord(provider) && provider.id === providerId
  );
}

function parseJsonContent(content: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(content) as unknown;
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function gatewayEndpoint(config: AppConfig): string {
  const host = config.gateway.host === "0.0.0.0" ? "127.0.0.1" : config.gateway.host || "127.0.0.1";
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${formattedHost}:${config.gateway.port}`;
}

function defaultClientModel(config: AppConfig): string {
  const enabledProviders = config.Providers.filter(isGatewayProviderEnabled);
  const preferred = enabledProviders.find((provider) => provider.name === config.preferredProvider) ?? enabledProviders[0];
  if (preferred?.name && preferred.models[0]) {
    return `${preferred.name}/${preferred.models[0]}`;
  }
  return "gpt-5-codex";
}

function toolHubResolverModel(config: AppConfig): string {
  const model = config.toolHub.llm.model.trim();
  if (!model) {
    return "";
  }
  if (model.includes("/")) {
    return model;
  }
  const baseUrl = normalizeUrlForMatch(config.toolHub.llm.baseUrl);
  const enabledProviders = config.Providers.filter(isGatewayProviderEnabled);
  const provider = enabledProviders.find((candidate) =>
    candidate.models.includes(model) &&
    (!baseUrl || normalizeUrlForMatch(providerBaseUrl(candidate)) === baseUrl)
  ) ?? enabledProviders.find((candidate) => candidate.models.includes(model));
  return provider?.name ? `${provider.name}/${model}` : model;
}

function providerBaseUrl(provider: AppConfig["Providers"][number]): string {
  return provider.api_base_url || provider.baseUrl || provider.baseurl || "";
}

function normalizeUrlForMatch(value: string | undefined): string {
  return (value || "").trim().replace(/\/+$/g, "");
}

function normalizeClientModel(value: string | undefined): string {
  return normalizeRouteSelector(value)?.trim() || "";
}

function resolveUserPath(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "~") {
    return os.homedir();
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed || ".");
}

function sanitizeCodexProviderId(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
}

function sanitizeProfilePathSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
}

function normalizeCodexConfigFormat(_value: ProfileConfig["configFormat"]): "legacy" | "separate_profile_files" {
  return "separate_profile_files";
}

function normalizeCodexRemoteFrontendMode(value: ProfileConfig["remoteFrontendMode"]): "app" | "cli" | "claude-code" {
  return value === "cli" || value === "claude-code" ? value : "app";
}

function normalizeProfileScope(value: ProfileConfig["scope"]): "miwu" | "global" | "custom" {
  return value === "miwu" || value === "custom" ? value : "global";
}

function isGeneratedProfileScope(value: ProfileConfig["scope"]): boolean {
  return value === "miwu" || value === "custom";
}

function normalizeProfileSurface(value: ProfileConfig["surface"]): "auto" | "cli" | "app" {
  return value === "cli" || value === "app" ? value : "auto";
}

function defaultCodexConfigFile(agent: ProfileConfig["agent"]): string {
  return agent === "zcode"
    ? "~/.zcode/cli/config.json"
    : agent === "kilo"
      ? "~/.config/kilo/kilo.jsonc"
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

function defaultCodexCliCommand(agent: ProfileConfig["agent"]): string {
  return agent === "zcode" ? "zcode" : agent === "workbuddy" ? "codebuddy" : "codex";
}

function defaultCodexCompatibleHome(agent: ProfileConfig["agent"], configFile: string): string {
  return agent === "zcode" ? zcodeHomeFromConfigFile(configFile) : path.dirname(configFile);
}

function profileEnv(profile: ProfileConfig): Record<string, string> {
  return stringRecord(profile.env).filter(([key]) => isEnvName(key)).reduce<Record<string, string>>((result, [key, value]) => {
    // Do not let a saved shell override reactivate forwarding or replace the App's validated URL.
    if (profile.agent === "codex" && key.toUpperCase() === "MIWU_CODEX_REMOTE_CLI_URL") return result;
    if (key === CLAUDE_CODE_AUTH_MODE_ENV) {
      return result;
    }
    if (profile.agent !== "claude-code" && key === CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY_ENV) {
      return result;
    }
    result[key] = value;
    return result;
  }, {});
}

function stringRecord(value: unknown): Array<[string, string]> {
  if (!isRecord(value)) {
    return [];
  }
  return Object.entries(value)
    .map(([key, itemValue]) => [key.trim(), itemValue] as const)
    .filter((entry): entry is [string, string] => Boolean(entry[0]) && typeof entry[1] === "string");
}

function isEnvName(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

function tomlKey(value: string): string {
  return /^[A-Za-z0-9_-]+$/.test(value) ? value : tomlQuotedKey(value);
}

function tomlQuotedKey(value: string): string {
  return tomlString(value);
}

function tomlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
}

function tomlStringArray(values: string[]): string {
  return `[${values.map((value) => tomlString(value)).join(", ")}]`;
}

function tomlInlineStringTable(values: Record<string, string>): string {
  return `{ ${Object.entries(values)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${tomlKey(key)} = ${tomlString(value)}`)
    .join(", ")} }`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function cmdQuote(value: string): string {
  return `"${cmdValue(value)}"`;
}

function trimLeadingBlankLines(value: string): string {
  return value.replace(/^\s*\n/g, "");
}

function ensureTrailingNewline(value: string): string {
  return value.endsWith("\n") ? value : `${value}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
