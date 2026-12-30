import { registerNativeGateway, nativeGatewayRequest } from "@miwu/core/agents/codex/app-native-gateway";
import { loadAppConfig } from "@miwu/core/config/config";
import { quarantineLegacyCodexAuth } from "@miwu/core/agents/codex/legacy-auth";
import { createHash, randomBytes } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppConfig, ProfileConfig } from "@miwu/core/contracts/app";
import { codexRemoteProfileFields } from "@miwu/core/contracts/codex-remote";
import { botGatewayProfileEnv } from "@miwu/core/agents/bot-gateway/env";
import { buildCodexModelCatalog, serializeCodexModelCatalog, type CodexModelCatalog, type CodexModelCatalogItem } from "@miwu/core/agents/codex/model-catalog";
import { CODEX_APP_NET_RESPONDER_PORT, codexAppApiBaseUrl, codexVirtualAccountRoutes, ensureCodexAppNetResponder } from "@miwu/core/agents/codex/app-net-responder";
import { codexAppSessions } from "@miwu/core/agents/codex/app-session-service";
import { codexAppApiCertificate } from "@miwu/core/agents/codex/app-api-certificate";
import { buildProfileLaunchPlan, resolveCodexConfigFile } from "@miwu/core/profiles/launch-core";
import {
  codexAppSpec, workbuddyAppSpec, zcodeAppSpec, findInstalledCodexCompatibleAppExecutable,
  isDirectory, isFile, resolveUserPath, type CodexCompatibleAppKind, type CodexCompatibleAppSpec
} from "./app-discovery";
export {
  codexDesktopAppName, workbuddyDesktopAppName, findInstalledCodexAppExecutable,
  findInstalledWorkbuddyAppExecutable, findInstalledZcodeAppExecutable, type CodexAppLookupResult
} from "./app-discovery";
import { buildZcodeModelCatalog } from "@miwu/core/agents/zcode/model-catalog";
import { writeZcodeGatewayConfig, zcodeHomeFromConfigFile } from "@miwu/core/agents/zcode/profile-config";
import { profileAllowedModels } from "@miwu/core/profiles/model-allowlist";

type CodexCompatibleAppModelCatalogConfig = Partial<Pick<AppConfig, "Providers" | "Router" | "virtualModelProfiles">>;

export type CodexAppLaunchResult = {
  child: ChildProcess;
  command: string;
  pidIsLauncher?: boolean;
  pid?: number;
  userDataDir: string;
};

export type CodexCompatibleAppModelCatalogWriteResult = {
  changed: boolean;
  file: string;
  userDataDir: string;
  legacyAuthBackup?: string;
  workbuddyModelsConfig?: WorkbuddyModelsConfigWriteResult;
  workbuddyVirtualAuth?: WorkbuddyVirtualAuthResult;
};

export type WorkbuddyModelsConfigWriteResult = {
  changed: boolean;
  file: string;
  model: string;
};

export type WorkbuddyVirtualAuthResult = {
  authFile: string;
  changed: boolean;
  configDir: string;
  homeDir: string;
  userDataDir: string;
};

const workbuddyVirtualAuthId = "workbuddy-desktop-ai";
const workbuddyVirtualAuthUserId = "miwu-local-profile";
const workbuddyVirtualAuthToken = "miwu-local-profile";
const workbuddyVirtualAuthExpiresAt = 1_999_999_999_999;

export function launchCodexAppProfile(configDir: string, profile: ProfileConfig, config?: AppConfig): Promise<CodexAppLaunchResult> {
  return launchCodexCompatibleAppProfile(configDir, profile, codexAppSpec, config);
}

export function codexAppProfileUserDataDir(configDir: string, profile: ProfileConfig): string {
  const home = codexCompatibleHomeFromConfigFile(codexAppSpec, resolveCodexConfigFile(configDir, profile));
  return codexElectronUserDataDir(home, profile, codexAppSpec);
}

export function launchZcodeAppProfile(configDir: string, profile: ProfileConfig, config?: AppConfig): Promise<CodexAppLaunchResult> {
  return launchCodexCompatibleAppProfile(configDir, profile, zcodeAppSpec, config);
}

export function launchWorkbuddyAppProfile(configDir: string, profile: ProfileConfig, config?: AppConfig): Promise<CodexAppLaunchResult> {
  return launchCodexCompatibleAppProfile(configDir, profile, workbuddyAppSpec, config);
}

export function refreshCodexCompatibleAppProfileFiles(
  configDir: string,
  profile: ProfileConfig,
  config?: AppConfig
): {
  modelCatalogChanged: boolean;
  modelCatalogFile: string;
  userDataDir: string;
  workbuddyModelsConfig?: WorkbuddyModelsConfigWriteResult;
  workbuddyVirtualAuth?: WorkbuddyVirtualAuthResult;
} {
  const spec = codexCompatibleAppSpecForProfile(profile);
  if (spec.kind === "zcode" && config?.APIKEY) {
    writeZcodeGatewayConfig(config, profile, config.APIKEY, { backup: false, configFile: resolveCodexConfigFile(configDir, profile) });
  }
  const modelCatalog = writeCodexCompatibleAppModelCatalog(configDir, profile, config);
  return {
    modelCatalogChanged: modelCatalog.changed,
    modelCatalogFile: modelCatalog.file,
    userDataDir: modelCatalog.userDataDir,
    workbuddyModelsConfig: modelCatalog.workbuddyModelsConfig,
    workbuddyVirtualAuth: modelCatalog.workbuddyVirtualAuth
  };
}

export function writeCodexCompatibleAppModelCatalog(
  configDir: string,
  profile: ProfileConfig,
  config?: AppConfig,
  prepared?: { catalog: CodexModelCatalog; json: string }
): CodexCompatibleAppModelCatalogWriteResult {
  const spec = codexCompatibleAppSpecForProfile(profile);
  const configFile = resolveCodexConfigFile(configDir, profile);
  const codexHome = codexCompatibleHomeFromConfigFile(spec, configFile);
  let legacyAuthBackup: string | undefined;
  if (spec.kind === "codex") {
    removeLegacyCodexVirtualAuthMarker(codexHome);
    if (profile.scope !== "global") legacyAuthBackup = quarantineLegacyCodexAuth(configDir, codexHome);
  }
  const userDataDir = codexElectronUserDataDir(codexHome, profile, spec);
  mkdirSync(userDataDir, { recursive: true });
  const file = codexAppModelCatalogFile(userDataDir, spec);
  const catalog = codexCompatibleAppModelCatalog(config, profile.model, spec.kind, profileAllowedModels(profile), prepared?.catalog);
  const content = prepared && catalog === prepared.catalog ? prepared.json : serializeCodexModelCatalog(catalog);
  const previous = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (previous !== content) {
    writeFileSync(file, content, "utf8");
  }
  const workbuddyModelsConfig = spec.kind === "workbuddy"
    ? writeWorkbuddyModelsConfig(codexHome, profile, config)
    : undefined;
  const workbuddyVirtualAuth = spec.kind === "workbuddy"
    ? prepareWorkbuddyAppVirtualAuth(codexHome, userDataDir, profile)
    : undefined;
  return {
    changed: previous !== content || Boolean(workbuddyModelsConfig?.changed) || Boolean(legacyAuthBackup),
    ...(legacyAuthBackup ? { legacyAuthBackup } : {}),
    file,
    userDataDir,
    workbuddyModelsConfig,
    workbuddyVirtualAuth
  };
}

export function writeWorkbuddyModelsConfig(
  workbuddyConfigDir: string,
  profile: ProfileConfig,
  config?: AppConfig
): WorkbuddyModelsConfigWriteResult {
  const file = path.join(workbuddyConfigDir, "models.json");
  const model = workbuddySelectedModel(profile, config);
  const content = `${JSON.stringify(workbuddyModelsConfig(model, profile, config), null, 2)}\n`;
  mkdirSync(path.dirname(file), { recursive: true });
  const previous = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (previous !== content) {
    writeFileSync(file, content, "utf8");
  }
  return { changed: previous !== content, file, model };
}

function workbuddySelectedModel(
  profile: Pick<ProfileConfig, "model">,
  config?: CodexCompatibleAppModelCatalogConfig
): string {
  const configured = profile.model?.trim();
  if (configured) {
    return configured;
  }
  return codexCompatibleAppModelCatalog(config, undefined, "workbuddy").models[0]?.slug || "gpt-5-codex";
}

function workbuddyModelsConfig(
  defaultModel: string,
  profile: ProfileConfig,
  config?: AppConfig
): Record<string, unknown> {
  const allowedModels = profileAllowedModels(profile);
  const catalogItems = codexCompatibleAppModelCatalog(config, defaultModel, "workbuddy", allowedModels).models;
  const models = catalogItems.map((catalogItem) =>
    workbuddyModelConfig(catalogItem.slug || catalogItem.id || catalogItem.model, defaultModel, profile, catalogItem, config)
  );
  if (models.length === 0) {
    models.push(workbuddyModelConfig(defaultModel, defaultModel, profile, undefined, config));
  }
  return {
    availableModels: models.map((item) => String(item.id || "")),
    models
  };
}

function workbuddyModelConfig(
  model: string,
  defaultModel: string,
  profile: Pick<ProfileConfig, "name" | "providerName">,
  catalogItem: CodexModelCatalogItem | undefined,
  config?: AppConfig
): Record<string, unknown> {
  const vendor = workbuddyModelVendor(model, profile.providerName);
  const displayName = model.includes("/") ? model : `${vendor} / ${model}`;
  const workbuddyModel: Record<string, unknown> = {
    apiKey: "${MIWU_PROFILE_API_KEY}",
    disabled: false,
    id: model,
    isDefault: model === defaultModel,
    name: displayName,
    supportsImages: Boolean(catalogItem?.supports_image_detail_original),
    supportsReasoning: Boolean(catalogItem?.supports_reasoning_summaries),
    supportsToolCall: true,
    tags: ["chat", "custom"],
    url: workbuddyGatewayBaseUrl(config),
    vendor
  };
  const maxInputTokens = catalogItem?.context_window;
  if (typeof maxInputTokens === "number" && Number.isFinite(maxInputTokens) && maxInputTokens > 0) {
    workbuddyModel.maxInputTokens = Math.trunc(maxInputTokens);
  }
  const reasoningEfforts = catalogItem?.supported_reasoning_efforts;
  if (Array.isArray(reasoningEfforts) && reasoningEfforts.length > 0) {
    workbuddyModel.reasoning = {
      ...(catalogItem?.default_reasoning_effort ? { defaultEffort: catalogItem.default_reasoning_effort } : {}),
      supportedEfforts: reasoningEfforts
    };
  }
  return workbuddyModel;
}

function workbuddyModelVendor(model: string, providerName?: string): string {
  const slashIndex = model.indexOf("/");
  if (slashIndex > 0) {
    const provider = model.slice(0, slashIndex).trim();
    if (provider) {
      return provider;
    }
  }
  return providerName?.trim() || "miwu";
}

function workbuddyGatewayBaseUrl(config?: Pick<AppConfig, "gateway">): string {
  if (!config?.gateway) {
    return "${MIWU_WORKBUDDY_GATEWAY_BASE_URL}";
  }
  const host = config.gateway.host === "0.0.0.0" || config.gateway.host === "::"
    ? "127.0.0.1"
    : config.gateway.host || "127.0.0.1";
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${formattedHost}:${config.gateway.port}/v1`;
}

function codexCompatibleAppSpecForProfile(profile: Pick<ProfileConfig, "agent">): CodexCompatibleAppSpec {
  if (profile.agent === "zcode") {
    return zcodeAppSpec;
  }
  if (profile.agent === "workbuddy") {
    return workbuddyAppSpec;
  }
  return codexAppSpec;
}

function codexCompatibleAppModelCatalog(
  config?: CodexCompatibleAppModelCatalogConfig,
  selectedModel?: string,
  kind: CodexCompatibleAppKind = "codex",
  allowedModels?: string[],
  prepared?: CodexModelCatalog
): CodexModelCatalog {
  const catalog = kind === "zcode"
    ? buildZcodeModelCatalog(config, selectedModel, { allowedModels })
    : prepared ?? buildCodexModelCatalog(config, selectedModel, { allowedModels });
  // Most catalogs need no app-only reasoning fallbacks. Share the CLI's
  // serialized output in that case, without mutating its original items.
  const models = catalog.models.map((model) => codexCompatibleAppModelCatalogItem(model, config));
  return models.every((model, i) => model === catalog.models[i]) ? catalog : { models };
}

function codexCompatibleAppModelCatalogItem(
  model: CodexModelCatalogItem,
  config?: CodexCompatibleAppModelCatalogConfig
): CodexModelCatalogItem {
  const fallbackReasoningLevels = codexCompatibleAppOpenAiReasoningFallbackLevels(model.slug, config);
  if (!fallbackReasoningLevels) {
    return model;
  }
  return {
    ...model,
    defaultReasoningEffort: "medium",
    default_reasoning_effort: "medium",
    default_reasoning_level: "medium",
    supportedReasoningEfforts: fallbackReasoningLevels.map((level) => ({
      description: level.description,
      reasoningEffort: level.effort,
      reasoning_effort: level.effort
    })),
    supported_reasoning_efforts: fallbackReasoningLevels.map((level) => level.effort),
    supported_reasoning_levels: fallbackReasoningLevels,
    supports_reasoning_summaries: true
  };
}

function codexCompatibleAppOpenAiReasoningFallbackLevels(
  catalogModel: string,
  config?: CodexCompatibleAppModelCatalogConfig
): Array<{ description: string; effort: string }> | undefined {
  const selector = parseCodexCompatibleCatalogModelSelector(catalogModel);
  if (!selector) {
    return undefined;
  }
  if (providerHasExplicitModelMetadata(config, selector.provider, selector.model)) {
    return undefined;
  }
  const normalizedModel = selector.model.trim().toLowerCase();
  if (codexCompatibleAppOpenAiSupportsXHighFallback(normalizedModel)) {
    return [
      { effort: "minimal", description: "Minimal reasoning" },
      { effort: "low", description: "Low reasoning" },
      { effort: "medium", description: "Medium reasoning" },
      { effort: "high", description: "High reasoning" },
      { effort: "xhigh", description: "Extra high reasoning" }
    ];
  }
  return /^gpt-[0-9]/.test(normalizedModel) || /^o[0-9]/.test(normalizedModel)
    ? [
        { effort: "minimal", description: "Minimal reasoning" },
        { effort: "low", description: "Low reasoning" },
        { effort: "medium", description: "Medium reasoning" },
        { effort: "high", description: "High reasoning" }
      ]
    : undefined;
}

function codexCompatibleAppOpenAiSupportsXHighFallback(model: string): boolean {
  const match = model.match(/^gpt-(\d+)(?:[.-](\d+))?/);
  if (!match) return false;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2] || "0", 10);
  return major > 5 || (major === 5 && minor >= 6);
}

function providerHasExplicitModelMetadata(
  config: CodexCompatibleAppModelCatalogConfig | undefined,
  providerName: string,
  modelName: string
): boolean {
  const normalizedProviderName = providerName.trim().toLowerCase();
  const normalizedModelName = modelName.trim().toLowerCase();
  const provider = (config?.Providers ?? []).find((candidate) => candidate.name.trim().toLowerCase() === normalizedProviderName);
  return Boolean(
    provider?.modelMetadata &&
    Object.keys(provider.modelMetadata).some((candidate) => candidate.trim().toLowerCase() === normalizedModelName)
  );
}

function parseCodexCompatibleCatalogModelSelector(model: string): { model: string; provider: string } | undefined {
  const slashIndex = model.indexOf("/");
  if (slashIndex <= 0 || slashIndex >= model.length - 1) {
    return undefined;
  }
  return {
    provider: model.slice(0, slashIndex),
    model: model.slice(slashIndex + 1)
  };
}

export function removeLegacyCodexVirtualAuthMarker(codexHome: string): boolean {
  const authFile = path.join(codexHome, "auth.json");
  if (!isFile(authFile)) {
    return false;
  }
  try {
    const value = JSON.parse(readFileSync(authFile, "utf8")) as Record<string, unknown>;
    const keys = Object.keys(value).sort();
    if (
      keys.length !== 2 ||
      keys[0] !== "OPENAI_API_KEY" ||
      keys[1] !== "auth_mode" ||
      value.auth_mode !== "apikey" ||
      value.OPENAI_API_KEY !== "miwu-local-profile"
    ) {
      return false;
    }
    unlinkSync(authFile);
    return true;
  } catch {
    return false;
  }
}

async function launchCodexCompatibleAppProfile(
  configDir: string,
  profile: ProfileConfig,
  spec: CodexCompatibleAppSpec,
  config?: AppConfig
): Promise<CodexAppLaunchResult> {
  const lookup = findInstalledCodexCompatibleAppExecutable(spec, profile.appPath);
  if (!lookup.executable) {
    throw new Error([
      `${spec.displayName} was not found. Install ${spec.displayName} or set ${spec.envPathKeys[1]} to its executable, then try again.`,
      lookup.checked.length ? `Checked: ${lookup.checked.join(", ")}` : ""
    ].filter(Boolean).join(" "));
  }

  const plan = buildProfileLaunchPlan(configDir, profile, "app");
  if (path.isAbsolute(plan.command) && !existsSync(plan.command)) {
    throw new Error(`Profile launcher was not found: ${plan.command}. Re-save the profile and try again.`);
  }

  const configFile = resolveCodexConfigFile(configDir, profile);
  const codexHome = codexCompatibleHomeFromConfigFile(spec, configFile);
  const { modelCatalogFile, userDataDir, workbuddyVirtualAuth } = refreshCodexCompatibleAppProfileFiles(configDir, profile, config);
  const netResponderPort = codexAppUsesSharedAccount(configDir, profile) ? undefined : codexAppNetResponderPort(spec.kind);
  const localApi = netResponderPort ? await prepareCodexAppNetResponder(configDir, profile) : undefined;

  const appEnv: Record<string, string> = {
    ...plan.env,
    ...(config ? botGatewayProfileEnv(config, profile, "app") : {}),
    ...codexProfileEnv(profile, lookup.executable, spec),
    CODEXL_PROFILE_SURFACE: "app",
    MIWU_PROFILE_SURFACE: "app",
    ...codexAppAgentEnv(spec, plan.command, codexHome, userDataDir, modelCatalogFile, workbuddyVirtualAuth),
    ...codexCompatibleAppGatewayEnv(spec, config),
    ...codexAppNetResponderEnv(spec.kind, netResponderPort),
    ELECTRON_ENABLE_LOGGING: "1"
  };
  const env: NodeJS.ProcessEnv = codexAppAccountNetworkEnv(configDir, profile, {
    ...process.env,
    ...appEnv
  });
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MIWU_CODEX_MODEL_CATALOG_B64;
  delete env.CODEXL_CODEX_MODEL_CATALOG_B64;
  delete env.MIWU_ZCODE_MODEL_CATALOG_B64;
  delete env.CODEXL_ZCODE_MODEL_CATALOG_B64;
  sanitizeCodexCompatibleAppEnv(env, spec.kind);

  const native = spec.kind === "codex" && localApi ? registerNativeGateway(profile, loadAppConfig) : undefined;
  if (native) env.MIWU_CODEX_NATIVE_BINDING = native.key;
  else delete env.MIWU_CODEX_NATIVE_BINDING;
  delete env.MIWU_CODEX_USAGE_BINDING;
  delete env.MIWU_CODEX_USAGE_CA;
  if (localApi && spec.kind === "codex" && profile.enabled && profile.scope !== "global") {
    const key = randomBytes(32).toString("base64url");
    // Keep the binding in the private API directory to resume a surviving
    // managed desktop after a miwu restart. Rotate on every new launch.
    writeFileSync(usageBindingPath(configDir, profile), key, { mode: 0o600 });
    codexAppSessions.register(profile, key);
    env.MIWU_CODEX_USAGE_BINDING = key;
    env.MIWU_CODEX_USAGE_CA = Buffer.from(localApi.certificate).toString("base64");
  }
  const launch = codexAppLaunchCommand(lookup.executable, userDataDir, localApi?.certificateSpki);
  const child = spawn(launch.command, launch.args, {
    detached: true,
    env,
    stdio: "ignore"
  });
  if (native) {
    child.once("exit", native.dispose);
    child.once("error", native.dispose);
  }
  const key = env.MIWU_CODEX_USAGE_BINDING;
  if (key) {
    const release = () => codexAppSessions.remove(profile.id, key);
    child.once("exit", release);
    child.once("error", release);
  }
  child.unref();

  return {
    child,
    command: launch.command,
    pidIsLauncher: launch.pidIsLauncher,
    pid: child.pid,
    userDataDir
  };
}

function codexCompatibleAppGatewayEnv(spec: CodexCompatibleAppSpec, config?: AppConfig): Record<string, string> {
  if (spec.kind !== "workbuddy" || !config) {
    return {};
  }
  const baseUrl = workbuddyGatewayBaseUrl(config);
  const apiKey = config.APIKEY?.trim() || "";
  return {
    ...(apiKey ? { MIWU_PROFILE_API_KEY: apiKey, CODEXL_PROFILE_API_KEY: apiKey } : {}),
    MIWU_WORKBUDDY_GATEWAY_BASE_URL: baseUrl,
    CODEXL_WORKBUDDY_GATEWAY_BASE_URL: baseUrl
  };
}

export function codexProfileEnvForTest(profile: ProfileConfig, appExecutable: string): Record<string, string> {
  return codexProfileEnv(profile, appExecutable, codexAppSpec);
}

function codexProfileEnv(profile: ProfileConfig, appExecutable: string, spec: CodexCompatibleAppSpec): Record<string, string> {
  const providerId = sanitizeCodexProviderId(profile.providerId || "") || "miwu";
  const realCliPath = profile.codexCliPath?.trim() || bundledCodexCliPath(appExecutable, spec) || spec.defaultCliCommand;
  const remoteFrontendMode = normalizeCodexRemoteFrontendMode(profile.remoteFrontendMode);
  const isolatedIdentity = spec.kind === "codex" && profile.scope !== "global";
  if (spec.kind === "zcode") {
    return {
      ...(profile.model.trim() ? { MIWU_ZCODE_MODEL: profile.model.trim() } : {}),
      MIWU_ZCODE_MODEL_PROVIDER: providerId,
      MIWU_ZCODE_PROFILE: providerId,
      MIWU_ZCODE_REMOTE_FRONTEND_MODE: remoteFrontendMode,
      MIWU_REAL_ZCODE_CLI_PATH: realCliPath,
      CODEXL_REAL_ZCODE_CLI_PATH: realCliPath,
      CODEXL_ZCODE_CORE_MODE: remoteFrontendMode,
      CODEXL_ZCODE_MODEL_PROVIDER: providerId,
      CODEXL_ZCODE_PROFILE: providerId,
      CODEXL_ZCODE_WORKSPACE_NAME: profile.name || providerId
    };
  }
  const remote = codexRemoteProfileFields(profile);
  const codexEnv = {
    // Only an explicitly opted-in App launch can route native reads remotely.
    MIWU_CODEX_REMOTE_CLI_URL: spec.kind === "codex" && remote.codexRemoteCliForward ? remote.codexRemoteCliUrl ?? "" : "",
    ...(profile.model.trim() ? { MIWU_CODEX_MODEL: profile.model.trim() } : {}),
    ...(process.env.MIWU_CODEX_CLI_MIDDLEWARE_LOG?.trim()
      ? { MIWU_CODEX_CLI_MIDDLEWARE_LOG: process.env.MIWU_CODEX_CLI_MIDDLEWARE_LOG.trim() }
      : {}),
    ...(isolatedIdentity ? {
      MIWU_CODEX_ISOLATED_IDENTITY: "1",
      CODEXL_CODEX_ISOLATED_IDENTITY: "1",
      MIWU_CODEX_CHATGPT_AUTH_FILE: "",
      CODEXL_CODEX_CHATGPT_AUTH_FILE: ""
    } : {
      ...(spec.kind === "codex" ? { MIWU_CODEX_ISOLATED_IDENTITY: "0", CODEXL_CODEX_ISOLATED_IDENTITY: "0" } : {}),
      ...codexSharedChatGptAuthEnv()
    }),
    MIWU_CODEX_MODEL_PROVIDER: providerId,
    MIWU_CODEX_PROFILE: providerId,
    MIWU_CODEX_REMOTE_FRONTEND_MODE: remoteFrontendMode,
    MIWU_BUNDLED_CODEX_CLI_PATH: realCliPath,
    MIWU_REAL_CODEX_CLI_PATH: realCliPath,
    CODEXL_BUNDLED_CODEX_CLI_PATH: realCliPath,
    CODEXL_CODEX_CORE_MODE: remoteFrontendMode,
    CODEXL_CODEX_MODEL_PROVIDER: providerId,
    CODEXL_CODEX_PROFILE: providerId,
    CODEXL_CODEX_WORKSPACE_NAME: profile.name || providerId,
    CODEXL_REAL_CODEX_CLI_PATH: realCliPath
  };
  if (spec.kind !== "workbuddy") {
    return codexEnv;
  }
  return {
    ...codexEnv,
    ...(profile.model.trim() ? { MIWU_WORKBUDDY_MODEL: profile.model.trim() } : {}),
    MIWU_REAL_WORKBUDDY_CLI_PATH: realCliPath,
    MIWU_WORKBUDDY_MODEL_PROVIDER: providerId,
    MIWU_WORKBUDDY_PROFILE: providerId,
    MIWU_WORKBUDDY_REMOTE_FRONTEND_MODE: remoteFrontendMode,
    CODEXL_REAL_WORKBUDDY_CLI_PATH: realCliPath,
    CODEXL_WORKBUDDY_CORE_MODE: remoteFrontendMode,
    CODEXL_WORKBUDDY_MODEL_PROVIDER: providerId,
    CODEXL_WORKBUDDY_PROFILE: providerId,
    CODEXL_WORKBUDDY_WORKSPACE_NAME: profile.name || providerId
  };
}

function codexSharedChatGptAuthEnv(homeDir = os.homedir()): Record<string, string> {
  const authFile = codexSharedChatGptAuthFile(homeDir);
  if (!authFile) {
    return {};
  }
  return {
    MIWU_CODEX_CHATGPT_AUTH_FILE: authFile,
    CODEXL_CODEX_CHATGPT_AUTH_FILE: authFile
  };
}

function codexSharedChatGptAuthFile(homeDir: string): string | undefined {
  for (const configured of [
    process.env.MIWU_CODEX_CHATGPT_AUTH_FILE,
    process.env.CODEXL_CODEX_CHATGPT_AUTH_FILE
  ]) {
    const resolved = configured?.trim() ? resolveUserPath(configured) : "";
    if (resolved && isUsableChatGptAuthFile(resolved)) {
      return resolved;
    }
  }

  const defaultAuthFile = path.join(homeDir, ".codex", "auth.json");
  return isUsableChatGptAuthFile(defaultAuthFile) ? defaultAuthFile : undefined;
}

function isUsableChatGptAuthFile(authFile: string): boolean {
  if (!isFile(authFile)) return false;
  try {
    const value = JSON.parse(readFileSync(authFile, "utf8")) as Record<string, unknown>;
    if (value.auth_mode !== undefined && value.auth_mode !== "chatgpt") return false;
    const tokens = isRecord(value.tokens) ? value.tokens : undefined;
    const authToken = stringValue(tokens?.access_token) || stringValue(tokens?.accessToken);
    return usableChatGptAuthToken(authToken);
  } catch {
    return false;
  }
}

function usableChatGptAuthToken(token: string | undefined): boolean {
  if (!token) return false;
  const claims = jwtPayloadClaims(token);
  const expiresAt = Number(claims?.exp);
  return !Number.isFinite(expiresAt) || expiresAt > Math.floor(Date.now() / 1000) + 30;
}

function jwtPayloadClaims(token: string): Record<string, unknown> | undefined {
  const payload = token.split(".")[1];
  if (!payload) return undefined;
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const value = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function codexSharedChatGptAuthEnvForTest(homeDir?: string): Record<string, string> {
  return codexSharedChatGptAuthEnv(homeDir);
}

function codexAppAgentEnv(
  spec: CodexCompatibleAppSpec,
  launcher: string,
  home: string,
  userDataDir: string,
  modelCatalogFile: string,
  workbuddyVirtualAuth?: WorkbuddyVirtualAuthResult
): Record<string, string> {
  if (spec.kind === "zcode") {
    return {
        MIWU_ZCODE_MODEL_CATALOG_FILE: modelCatalogFile,
        CODEXL_ZCODE_MODEL_CATALOG_FILE: modelCatalogFile,
        ZCODE_CLI_PATH: launcher,
        ZCODE_ELECTRON_USER_DATA_PATH: userDataDir,
        ZCODE_HOME: home,
        ZCODE_STORAGE_DIR: home
      };
  }
  const codexEnv = {
    MIWU_CODEX_MODEL_CATALOG_FILE: modelCatalogFile,
    CODEX_CLI_PATH: launcher,
    CODEX_ELECTRON_USER_DATA_PATH: userDataDir,
    CODEX_HOME: home,
    CODEXL_CODEX_MODEL_CATALOG_FILE: modelCatalogFile
  };
  if (spec.kind !== "workbuddy") {
    return codexEnv;
  }
  return {
    ...codexEnv,
    MIWU_WORKBUDDY_MODEL_CATALOG_FILE: modelCatalogFile,
    ...(workbuddyVirtualAuth ? workbuddyVirtualAuthEnv(workbuddyVirtualAuth) : {}),
    CODEBUDDY_CLI_PATH: launcher,
    CODEBUDDY_CONFIG_DIR: home,
    CODEBUDDY_ELECTRON_USER_DATA_PATH: userDataDir,
    CODEBUDDY_HOME: home,
    CODEXL_WORKBUDDY_MODEL_CATALOG_FILE: modelCatalogFile,
    WORKBUDDY_CLI_PATH: launcher,
    WORKBUDDY_CONFIG_DIR: home,
    WORKBUDDY_ELECTRON_USER_DATA_PATH: userDataDir,
    WORKBUDDY_HOME: home
  };
}

export function prepareWorkbuddyAppVirtualAuth(
  configDir: string,
  userDataDir: string,
  profile: Pick<ProfileConfig, "id" | "name">
): WorkbuddyVirtualAuthResult {
  const homeDir = workbuddyAppVirtualHomeDir(configDir);
  const authFile = workbuddyAppVirtualAuthFile(homeDir);
  const account = workbuddyVirtualAuthAccount(profile);
  const session = {
    account,
    accounts: [account],
    allAccounts: [account],
    auth: {
      accessToken: workbuddyVirtualAuthToken,
      domain: "www.workbuddy.ai",
      expiresAt: workbuddyVirtualAuthExpiresAt,
      expiresIn: workbuddyVirtualAuthExpiresAt,
      lastRefreshTime: Date.now(),
      refreshExpiresAt: workbuddyVirtualAuthExpiresAt,
      refreshExpiresIn: workbuddyVirtualAuthExpiresAt,
      refreshToken: "",
      scope: "",
      tokenType: "Bearer"
    }
  };
  const content = `${JSON.stringify(session, null, 2)}\n`;
  mkdirSync(path.dirname(authFile), { recursive: true });
  const logoutMarker = `${authFile}.logged-out`;
  if (existsSync(logoutMarker)) {
    unlinkSync(logoutMarker);
  }
  const previous = existsSync(authFile) ? readFileSync(authFile, "utf8") : undefined;
  if (previous !== content) {
    writeFileSync(authFile, content, "utf8");
  }
  return {
    authFile,
    changed: previous !== content,
    configDir,
    homeDir,
    userDataDir
  };
}

function workbuddyVirtualAuthAccount(profile: Pick<ProfileConfig, "id" | "name">): Record<string, unknown> {
  return {
    avatarUrl: "",
    lastLogin: true,
    nickname: profile.name?.trim() || "miwu",
    pluginEnabled: true,
    type: "personal",
    uid: workbuddyVirtualAuthUserId
  };
}

function workbuddyVirtualAuthEnv(result: WorkbuddyVirtualAuthResult): Record<string, string> {
  return {
    APPDATA: path.join(result.homeDir, "AppData", "Roaming"),
    MIWU_WORKBUDDY_VIRTUAL_AUTH_FILE: result.authFile,
    CODEXL_WORKBUDDY_VIRTUAL_AUTH_FILE: result.authFile,
    HOME: result.homeDir,
    LOCALAPPDATA: path.join(result.homeDir, "AppData", "Local"),
    USERPROFILE: result.homeDir,
    WORKBUDDY_USER_DATA_DIR: result.userDataDir
  };
}

function workbuddyAppVirtualHomeDir(configDir: string): string {
  return path.join(configDir, ".miwu", "workbuddy-app-home");
}

function workbuddyAppVirtualAuthFile(homeDir: string): string {
  return path.join(workbuddySharedAuthDir(homeDir), `${workbuddyVirtualAuthId}.info`);
}

function workbuddySharedAuthDir(homeDir: string): string {
  if (process.platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", "CodeBuddyExtension", "Data", "Public", "auth");
  }
  if (process.platform === "win32") {
    return path.join(homeDir, "AppData", "Local", "CodeBuddyExtension", "Data", "Public", "auth");
  }
  return path.join(homeDir, ".local", "share", "CodeBuddyExtension", "Data", "Public", "auth");
}

function sanitizeCodexCompatibleAppEnv(env: NodeJS.ProcessEnv, kind: CodexCompatibleAppKind): void {
  const blockedPrefixes = kind === "zcode"
    ? ["MIWU_CODEX_", "CODEXL_CODEX_", "MIWU_WORKBUDDY_", "CODEXL_WORKBUDDY_"]
    : kind === "workbuddy"
      ? ["MIWU_ZCODE_", "CODEXL_ZCODE_"]
      : ["MIWU_ZCODE_", "CODEXL_ZCODE_", "MIWU_WORKBUDDY_", "CODEXL_WORKBUDDY_"];
  for (const key of Object.keys(env)) {
    if (blockedPrefixes.some((prefix) => key.startsWith(prefix))) {
      delete env[key];
    }
  }
  if (kind === "zcode") {
    delete env.CODEX_CLI_PATH;
    delete env.CODEX_ELECTRON_USER_DATA_PATH;
    delete env.CODEX_HOME;
    delete env.WORKBUDDY_CLI_PATH;
    delete env.WORKBUDDY_ELECTRON_USER_DATA_PATH;
    delete env.WORKBUDDY_HOME;
    delete env.CODEBUDDY_CLI_PATH;
    delete env.CODEBUDDY_CONFIG_DIR;
    delete env.CODEBUDDY_ELECTRON_USER_DATA_PATH;
    delete env.CODEBUDDY_HOME;
    return;
  }
  delete env.ZCODE_CLI_PATH;
  delete env.ZCODE_ELECTRON_USER_DATA_PATH;
  delete env.ZCODE_HOME;
  delete env.ZCODE_STORAGE_DIR;
  if (kind === "codex") {
    delete env.WORKBUDDY_CLI_PATH;
    delete env.WORKBUDDY_ELECTRON_USER_DATA_PATH;
    delete env.WORKBUDDY_HOME;
    delete env.CODEBUDDY_CLI_PATH;
    delete env.CODEBUDDY_CONFIG_DIR;
    delete env.CODEBUDDY_ELECTRON_USER_DATA_PATH;
    delete env.CODEBUDDY_HOME;
  }
}

function bundledCodexCliPath(appExecutable: string, spec: CodexCompatibleAppSpec): string | undefined {
  if (process.platform === "darwin") {
    const appBundle = macAppBundleFromExecutable(appExecutable);
    if (!appBundle) {
      return undefined;
    }
    for (const name of spec.bundledCliNames) {
      const candidate = path.join(appBundle, "Contents", "Resources", name);
      if (isFile(candidate)) {
        return candidate;
      }
    }
    return undefined;
  }

  if (process.platform === "win32") {
    const appDir = path.dirname(appExecutable);
    const resourceDir = path.join(appDir, "resources");
    for (const name of spec.windowsExeNames) {
      const candidate = path.join(resourceDir, name);
      if (isFile(candidate)) {
        return candidate;
      }
    }
  }

  return undefined;
}

function codexElectronArgs(userDataDir: string, certificateSpki?: string): string[] {
  return [
    `--user-data-dir=${userDataDir}`,
    ...(certificateSpki && /^[A-Za-z0-9+/]{43}=$/.test(certificateSpki)
      ? [`--ignore-certificate-errors-spki-list=${certificateSpki}`] : []),
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows"
  ];
}

export const codexElectronArgsForTest = codexElectronArgs;

function codexAppLaunchCommand(executable: string, userDataDir: string, certificateSpki?: string): { args: string[]; command: string; pidIsLauncher?: boolean } {
  return {
    command: executable,
    args: codexElectronArgs(userDataDir, certificateSpki)
  };
}

function codexAppNetResponderDisabled(): boolean {
  const disabled = (value: string | undefined) => value !== undefined && value !== "" && value !== "0" && value !== "false";
  return disabled(process.env.MIWU_CODEX_APP_NET_RESPONDER_DISABLE) ||
    disabled(process.env.CODEXL_CODEX_APP_NET_RESPONDER_DISABLE) ||
    disabled(process.env.MIWU_CODEX_APP_INSPECTOR_DISABLE) ||
    disabled(process.env.CODEXL_CODEX_APP_INSPECTOR_DISABLE);
}

function codexAppNetResponderPort(kind: CodexCompatibleAppKind): number | undefined {
  if (kind !== "codex" || codexAppNetResponderDisabled()) return undefined;
  // The desktop app only attaches auth to `localhost:8000` literally, so the
  // responder must use the fixed dev port; a busy port is logged and retried
  // on the next launch.
  return CODEX_APP_NET_RESPONDER_PORT;
}

export function codexAppUsesSharedAccount(configDir: string, profile: ProfileConfig): boolean {
  if (profile.agent !== "codex" || profile.scope !== "global") return false;
  const configFile = resolveCodexConfigFile(configDir, profile);
  const home = codexCompatibleHomeFromConfigFile(codexAppSpec, configFile);
  return isUsableChatGptAuthFile(path.join(home, "auth.json")) || Boolean(codexSharedChatGptAuthFile(os.homedir()));
}

export function codexAppAccountNetworkEnv(configDir: string, profile: ProfileConfig, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!codexAppUsesSharedAccount(configDir, profile)) return env;
  const result = { ...env };
  try {
    const url = new URL(result.CODEX_API_BASE_URL || "");
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.port === String(CODEX_APP_NET_RESPONDER_PORT)) {
      delete result.CODEX_API_BASE_URL;
    }
  } catch {}
  delete result.MIWU_CODEX_WORKSPACE_BACKEND_ORIGIN;
  return result;
}

function usageBindingPath(configDir: string, profile: ProfileConfig) {
  const id = createHash("sha256").update(profile.id).digest("hex");
  return path.join(configDir, "codex-desktop-api", "usage-" + id);
}

export function resumeCodexAppSession(configDir: string, profile: ProfileConfig) {
  if (profile.scope === "global" || codexAppNetResponderDisabled()) return;
  try {
    codexAppSessions.register(profile, readFileSync(usageBindingPath(configDir, profile), "utf8"));
  } catch {
    // An older managed window will get a binding on its next launch.
    return undefined;
  }
}

export async function prepareCodexAppNetResponder(configDir: string, profile?: ProfileConfig): Promise<{ certificateSpki: string; certificate: string } | undefined> {
  if (profile && codexAppUsesSharedAccount(configDir, profile)) return undefined;
  const port = codexAppNetResponderPort("codex");
  if (!port) return;
  const logPath = path.join(configDir, "codex-app-inspector.log");
  try {
    const certificate = codexAppApiCertificate(configDir);
    await ensureCodexAppNetResponder({
      listenPort: port, logPath, tls: certificate, nativeGatewayRequest,
      routes: codexVirtualAccountRoutes(codexAppSessions.account),
      appServerRead: codexAppSessions.appServerRead, pluginDirectory: codexAppSessions.plugins
    });
    return { certificateSpki: certificate.spki, certificate: certificate.cert };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      appendFileSync(logPath, JSON.stringify({ ts: Date.now(), event: "responder-start-error", error: message }) + "\n", "utf8");
    } catch {
    }
    throw new Error(`ChatGPT local account API could not start at ${codexAppApiBaseUrl(port)}: ${message}`);
  }
}

export function codexAppNetResponderEnv(kind: CodexCompatibleAppKind, port: number | undefined): Record<string, string> {
  if (kind !== "codex" || !port) return {};
  return {
    CODEX_API_BASE_URL: codexAppApiBaseUrl(port),
    MIWU_CODEX_WORKSPACE_BACKEND_ORIGIN: codexAppApiBaseUrl(port)
  };
}

function macAppBundleFromExecutable(executable: string): string | undefined {
  const marker = ".app/Contents/MacOS/";
  const index = executable.indexOf(marker);
  if (index < 0) {
    return undefined;
  }
  const appBundle = executable.slice(0, index + ".app".length);
  return isDirectory(appBundle) ? appBundle : undefined;
}

function codexElectronUserDataDir(codexHome: string, profile: ProfileConfig, spec: CodexCompatibleAppSpec): string {
  return path.join(
    codexHome,
    ".miwu",
    spec.userDataDirName,
    sanitizeProfilePathSegment(profile.id || profile.name || "default") || "default"
  );
}

function codexAppModelCatalogFile(userDataDir: string, spec: CodexCompatibleAppSpec): string {
  return path.join(userDataDir, spec.modelCatalogFilename);
}

function codexCompatibleHomeFromConfigFile(spec: CodexCompatibleAppSpec, configFile: string): string {
  return spec.kind === "zcode" ? zcodeHomeFromConfigFile(configFile) : path.dirname(configFile);
}

function normalizeCodexRemoteFrontendMode(value: ProfileConfig["remoteFrontendMode"]): "app" | "cli" | "claude-code" {
  return value === "cli" || value === "claude-code" ? value : "app";
}

function sanitizeCodexProviderId(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
}

function sanitizeProfilePathSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
}
