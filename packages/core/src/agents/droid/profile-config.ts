import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildCodexModelCatalogIds } from "@ccr/core/agents/codex/model-catalog";
import type { AppConfig, GatewayProviderConfig, ProfileConfig, ProviderModelMetadata } from "@ccr/core/contracts/app";
import {
  findModelCatalogEntry,
  findProviderModelCatalogEntry,
  modelCatalogMaxInputTokens,
  modelCatalogMaxOutputTokens,
  type ModelCatalogEntry
} from "@ccr/core/gateway/model-catalog";
import { profileAllowedModels } from "@ccr/core/profiles/model-allowlist";
import { modelRegistryForConfig } from "@ccr/core/routing/model-registry";
import { resolveUsageModelAttribution } from "@ccr/core/usage/model-attribution";

export type DroidProfileConfigWriteResult = {
  backupFile?: string;
  changed: boolean;
  file: string;
  model: string;
  modelId: string;
};

const privateDirMode = 0o700;
const privateFileMode = 0o600;
const originalBackupSuffix = ".ccr-original";
const originalMissingSuffix = ".ccr-original-missing";
const droidManagedModelIdPrefix = "custom:ccr-";

type DroidModelResolutionConfig = Pick<AppConfig, "Providers" | "virtualModelProfiles">;

type DroidResolvedModelMetadata = {
  catalogEntry?: ModelCatalogEntry;
  providerMetadata?: ProviderModelMetadata;
};

export function resolveDroidSettingsFile(
  configDir: string,
  profile: Pick<ProfileConfig, "agent" | "configFile" | "id" | "name" | "scope">
): string {
  if (profile.scope === "global") {
    const configured = profile.configFile?.trim();
    return configured ? resolveUserPath(configured) : resolveUserPath("~/.factory/settings.json");
  }
  const slug = sanitizePathSegment(profile.id || profile.name || "droid") || "droid";
  const baseDir = path.join(configDir, "profiles", slug);
  return path.join(profile.scope === "custom" ? path.join(baseDir, "custom") : baseDir, "droid", "settings.json");
}

export function droidWrapperFilename(profile: Pick<ProfileConfig, "agent" | "id" | "name">): string {
  const slug = sanitizePathSegment(profile.id || profile.name || profile.agent) || "droid";
  return process.platform === "win32"
    ? `ccr-droid-wrapper-${slug}.cmd`
    : `ccr-droid-wrapper-${slug}`;
}

export function writeDroidProfileConfig(
  configDir: string,
  config: AppConfig,
  profile: ProfileConfig,
  token: string,
  defaultModel: string
): DroidProfileConfigWriteResult {
  const file = resolveDroidSettingsFile(configDir, profile);
  const catalogModels = droidProfileModels(config, profile, defaultModel);
  const model = catalogModels.includes(defaultModel) ? defaultModel : catalogModels[0] || defaultModel || "default";
  const models = catalogModels.includes(model) ? catalogModels : uniqueStrings([model, ...catalogModels]);
  const entries = models.map((item) => droidCustomModelEntry(profile, config, item, token));
  const modelId = droidManagedModelEntryId(profile, model);
  if (profile.scope === "global") {
    const current = readDroidSettingsObject(file);
    const preserved = Array.isArray(current.customModels)
      ? current.customModels.filter((entry) => !isDroidManagedModelEntry(entry))
      : [];
    const next = {
      ...current,
      customModels: [...preserved, ...entries],
      model: modelId
    };
    const writeResult = writeDroidGlobalFile(file, `${JSON.stringify(next, null, 2)}\n`);
    return {
      ...writeResult,
      file,
      model,
      modelId
    };
  }
  const content = `${JSON.stringify({ model: modelId, customModels: entries }, null, 2)}\n`;
  const changed = writeDroidRuntimeFileIfChanged(file, content);
  return {
    changed,
    file,
    model,
    modelId
  };
}

export function isDroidManagedSettingsContent(content: string): boolean {
  const settings = parseJsonObject(content);
  if (!settings) {
    return false;
  }
  const customModels = Array.isArray(settings.customModels) ? settings.customModels : [];
  return customModels.some(isDroidManagedModelEntry) ||
    (typeof settings.model === "string" && settings.model.startsWith(droidManagedModelIdPrefix));
}

export function restoreDroidOwnedSettings(current: string, original: string): string {
  const settings = parseJsonObject(current);
  const saved = parseJsonObject(original);
  if (!settings || !saved) {
    throw new Error("Cannot restore Droid settings: the current file or original backup is not valid JSON.");
  }
  const next = { ...settings };
  if (Array.isArray(next.customModels)) {
    const remaining = next.customModels.filter((entry) => !isDroidManagedModelEntry(entry));
    if (remaining.length > 0) {
      next.customModels = remaining;
    } else if (hasOwn(saved, "customModels")) {
      next.customModels = saved.customModels;
    } else {
      delete next.customModels;
    }
  }
  if (typeof next.model === "string" && next.model.startsWith(droidManagedModelIdPrefix)) {
    if (hasOwn(saved, "model")) {
      next.model = saved.model;
    } else {
      delete next.model;
    }
  }
  return jsonValuesEqual(next, saved) ? original : `${JSON.stringify(next, null, 2)}\n`;
}

function droidProfileModels(config: AppConfig, profile: ProfileConfig, defaultModel: string): string[] {
  return uniqueStrings([
    defaultModel,
    ...buildCodexModelCatalogIds(config, defaultModel, { allowedModels: profileAllowedModels({ ...profile, model: defaultModel }) })
  ].filter(Boolean));
}

function droidCustomModelEntry(
  profile: ProfileConfig,
  config: AppConfig,
  model: string,
  token: string
): Record<string, unknown> {
  const metadata = droidResolvedModelMetadata(config, model);
  const contextWindow = positiveNumber(metadata.providerMetadata?.contextWindow)
    ?? positiveNumber(metadata.providerMetadata?.maxContextWindow)
    ?? positiveNumber(modelCatalogMaxInputTokens(metadata.catalogEntry));
  const maxTokens = positiveNumber(metadata.providerMetadata?.maxOutputTokens)
    ?? positiveNumber(modelCatalogMaxOutputTokens(metadata.catalogEntry));
  return {
    id: droidManagedModelEntryId(profile, model),
    model,
    displayName: model,
    baseUrl: gatewayEndpoint(config),
    provider: "anthropic",
    authMode: "bearer",
    apiKey: token,
    ...(contextWindow ? { maxContextLimit: contextWindow } : {}),
    ...(maxTokens ? { maxOutputTokens: maxTokens } : {})
  };
}

function droidManagedModelEntryId(profile: ProfileConfig, model: string): string {
  const slug = sanitizePathSegment(profile.id || profile.name || profile.agent) || "droid";
  const hash = createHash("sha256").update(model).digest("hex").slice(0, 10);
  return `${droidManagedModelIdPrefix}${slug}-${hash}`;
}

function isDroidManagedModelEntry(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.id === "string" &&
    value.id.startsWith(droidManagedModelIdPrefix);
}

function droidResolvedModelMetadata(config: DroidModelResolutionConfig, model: string): DroidResolvedModelMetadata {
  const registry = modelRegistryForConfig(config);
  const attribution = resolveUsageModelAttribution(config, model);
  const physicalModel = attribution.model?.trim();
  const physicalProvider = registry.findProvider(attribution.provider);
  if (physicalProvider && physicalModel) {
    return {
      catalogEntry: findProviderModelCatalogEntry(physicalProvider, physicalModel, [model]),
      providerMetadata: providerModelMetadataFor(physicalProvider, physicalModel)
    };
  }
  if (registry.resolve(model)?.kind === "gateway") {
    return {};
  }
  return { catalogEntry: findModelCatalogEntry(physicalModel || model) };
}

function providerModelMetadataFor(provider: GatewayProviderConfig, model: string): ProviderModelMetadata | undefined {
  const metadata = provider.modelMetadata ?? {};
  const direct = metadata[model];
  if (direct) {
    return direct;
  }
  const normalized = model.trim().toLowerCase();
  const match = Object.entries(metadata).find(([candidate]) => candidate.trim().toLowerCase() === normalized);
  return match?.[1];
}

function readDroidSettingsObject(file: string): Record<string, unknown> {
  if (!existsSync(file)) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`Droid settings file is not valid JSON: ${file}. ${formatError(error)}`);
  }
  if (!isRecord(parsed)) {
    throw new Error(`Droid settings file must contain a JSON object: ${file}.`);
  }
  return parsed;
}

function writeDroidRuntimeFileIfChanged(file: string, content: string): boolean {
  mkdirSync(path.dirname(file), { mode: privateDirMode, recursive: true });
  chmodPrivateDir(path.dirname(file));
  const previous = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (previous === content) {
    chmodPrivateFile(file);
    return false;
  }
  writeFileSync(file, content, { encoding: "utf8", mode: privateFileMode });
  chmodPrivateFile(file);
  return true;
}

function writeDroidGlobalFile(file: string, content: string): { backupFile?: string; changed: boolean } {
  mkdirSync(path.dirname(file), { recursive: true });
  const previous = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (previous === content) {
    chmodPrivateFile(file);
    return { changed: false };
  }
  ensureOriginalSnapshot(file, previous);
  const backupFile = previous === undefined ? undefined : backupFilePath(file);
  if (backupFile) {
    copyFileSync(file, backupFile);
    chmodPrivateFile(backupFile);
  }
  writeFileSync(file, content, { encoding: "utf8", mode: privateFileMode });
  chmodPrivateFile(file);
  return { backupFile, changed: true };
}

function ensureOriginalSnapshot(file: string, previous: string | undefined): void {
  const originalBackup = `${file}${originalBackupSuffix}`;
  const originalMissing = `${file}${originalMissingSuffix}`;
  if (existsSync(originalBackup) || existsSync(originalMissing)) {
    return;
  }
  if (previous === undefined) {
    writeFileSync(originalMissing, "", { encoding: "utf8", mode: privateFileMode });
    chmodPrivateFile(originalMissing);
    return;
  }
  copyFileSync(file, originalBackup);
  chmodPrivateFile(originalBackup);
}

function backupFilePath(file: string): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${file}.ccr-backup-${timestamp}`;
}

function chmodPrivateDir(dir: string): void {
  if (process.platform === "win32" || !existsSync(dir)) {
    return;
  }
  try {
    chmodSync(dir, privateDirMode);
  } catch {
    // Best-effort permissions only; config writes should not fail after success.
  }
}

function chmodPrivateFile(file: string): void {
  if (process.platform === "win32" || !existsSync(file)) {
    return;
  }
  try {
    chmodSync(file, privateFileMode);
  } catch {
    // Best-effort permissions only; config writes should not fail after success.
  }
}

function parseJsonObject(content: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(content) as unknown;
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function jsonValuesEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function gatewayEndpoint(config: AppConfig): string {
  const host = config.gateway.host === "0.0.0.0" || config.gateway.host === "::" ? "127.0.0.1" : config.gateway.host;
  const normalizedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${normalizedHost}:${config.gateway.port}`;
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function positiveNumber(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : undefined;
}

function sanitizePathSegment(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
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
  return process.env.HOME || process.env.USERPROFILE || os.homedir() || ".";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
