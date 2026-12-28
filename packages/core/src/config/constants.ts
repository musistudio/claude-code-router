import { distribution } from "@miwu/core/runtime/distribution";
import path from "node:path";
import { APP_NAME, APP_STORAGE_NAME, LEGACY_APP_NAME, LEGACY_CONFIGDIR, resolveRuntimeAppPath, resolveRuntimeConfigDir, resolveRuntimeDataDir } from "@miwu/core/runtime/app-paths";
import { copyMissingDirectoryContents } from "@miwu/core/storage/migration";

export { IPC_CHANNELS } from "@miwu/core/contracts/ipc-channels";
export const LEGACY_CONFIG_FILE = path.join(LEGACY_CONFIGDIR, "config.json");

export { APP_NAME, APP_STORAGE_NAME, LEGACY_CONFIGDIR };

export const CONFIGDIR = resolveRuntimeConfigDir();
export const LEGACY_WINDOWS_CONFIGDIR = distribution ? CONFIGDIR : path.join(resolveRuntimeAppPath("appData"), LEGACY_APP_NAME);
export const LEGACY_WINDOWS_CONFIG_FILE = path.join(LEGACY_WINDOWS_CONFIGDIR, "config.json");
export const LEGACY_ACTIVE_CONFIG_FILE = path.join(CONFIGDIR, "config.json");
export const ONBOARDING_FINISHED_FILE = path.join(CONFIGDIR, ".onboard_finished");
export const ONBOARDING_FINISHED_AT_SETTING_KEY = "onboardingFinishedAt";
export const DATADIR = resolveRuntimeDataDir();
export const APP_CONFIG_DB_FILE = path.join(CONFIGDIR, "config.sqlite");
export const LEGACY_API_KEYS_DB_FILE = path.join(DATADIR, "api-keys.sqlite");
export const LEGACY_APP_CONFIG_DB_FILES = process.platform === "win32" ? [path.join(LEGACY_WINDOWS_CONFIGDIR, "config.sqlite")] : [];
export const LEGACY_API_KEYS_DB_FILES = [
  LEGACY_API_KEYS_DB_FILE,
  ...(process.platform === "win32" ? [path.join(LEGACY_WINDOWS_CONFIGDIR, "api-keys.sqlite")] : [])
];
export const PROVIDER_ICON_CACHE_DIR = path.join(DATADIR, "provider-icons");
export const REQUEST_LOGS_DB_FILE = path.join(DATADIR, "request-logs.sqlite");
export const REQUEST_LOG_BODIES_DIR = path.join(DATADIR, "request-log-bodies");
export const CONTEXT_ARCHIVE_DB_FILE = path.join(DATADIR, "context-archive.sqlite");
export const RAW_TRACE_SPOOL_DIR = path.join(DATADIR, "raw-trace-spool");
export const USAGE_DB_FILE = path.join(DATADIR, "usage.sqlite");

if (process.platform === "win32" && !distribution) {
  copyMissingDirectoryContents(LEGACY_WINDOWS_CONFIGDIR, CONFIGDIR, "Windows app data directory");
}
