import { importCcrHistory } from "@miwu/core/storage/ccr-history";
import { createHash } from "node:crypto";
import { undoSettings, undoValuesEqual } from "@miwu/core/contracts/undo";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  APP_CONFIG_DB_FILE,
  CCR_CONFIG_DB_FILE,
  DATADIR,
  LEGACY_ACTIVE_CONFIG_FILE,
  LEGACY_API_KEYS_DB_FILES,
  LEGACY_CONFIG_FILE,
  ONBOARDING_FINISHED_AT_SETTING_KEY,
  ONBOARDING_FINISHED_FILE
} from "@miwu/core/config/constants";
import type { ApiKeyConfig, ApiKeyLimitConfig } from "@miwu/core/contracts/app";
import { createSqliteDatabase, runSqliteTransaction, type DatabaseSync } from "@miwu/core/storage/sqlite-native";

type SqlDatabase = DatabaseSync;
type SqlValue = bigint | Buffer | number | string | null;

type StoredApiKeyRow = {
  createdAt: string;
  encryption: string;
  expiresAt: string;
  id: string;
  limitsJson: string;
  name: string;
  storedKey: string;
};

const appConfigKey = "default";
type CompanionSetting = { key: string; value: unknown };
const plainStorage = "plain";
const privateDirMode = 0o700;
const privateFileMode = 0o600;
const backupDedupMigrationId = "legacy-storage-backup-dedup-v1";
const cleanupQueueBackfillMigrationId = "legacy-storage-cleanup-queue-v1";
const unifiedConfigMigrationId = "unified-config-store-v1";
const legacyJsonConfigFiles = [
  LEGACY_ACTIVE_CONFIG_FILE,
  LEGACY_CONFIG_FILE
];

type ConfigRepositoryOptions = {
  removeFile?: (file: string) => void;
};

export class AppConfigConflictError extends Error {
  readonly statusCode = 409;
  constructor() {
    super("Configuration changed since it was loaded. Reload the configuration and reapply your changes before saving.");
    this.name = "AppConfigConflictError";
  }
}

export function parseAppConfigJson(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    // V8 syntax errors can echo credentials from the input. Keep only the location.
    const location = formatError(error).match(/at position \d+(?: \(line \d+ column \d+\))?/)?.[0];
    throw new Error(`Invalid configuration JSON${location ? " " + location : ""}.`);
  }
  if (!isObject(value)) throw new Error("The configuration must be a JSON object.");
  return value;
}

/** Theme and gateway credentials have independent, atomic save operations. */
export function appConfigRevision(value: unknown): string {
  const { theme: _theme, configRevision: _revision, APIKEY: _key, APIKEYS: _keys, ...settings } =
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return createHash("sha256").update(JSON.stringify(settings)).digest("hex");
}

// Store the inverse only for changed settings. The previous length is
// sufficient for an append, without copying other providers' credentials.
function recipeInverse(current: Record<string, unknown>, next: unknown) {
  if (!isObject(next)) throw new Error("Invalid recipe settings.");
  const changes: Record<string, unknown> = Object.create(null);
  for (const key of new Set([...Object.keys(current), ...Object.keys(next)])) {
    const before = current[key], after = next[key];
    // The inverse must restore the exact serialized revision, including key order.
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    changes[key] = Array.isArray(before) && Array.isArray(after) && JSON.stringify(after.slice(0, before.length)) === JSON.stringify(before)
      ? { length: before.length } : { value: before };
  }
  return changes;
}

export class ConfigRepository {
  private database?: SqlDatabase;
  private initPromise?: Promise<SqlDatabase>;
  private readonly removeFile: (file: string) => void;

  constructor(
    private readonly dbFile: string,
    options: ConfigRepositoryOptions = {}
  ) {
    this.removeFile = options.removeFile ?? ((file) => rmSync(file, { force: true }));
  }

  async readAppConfig(): Promise<unknown | undefined> {
    return this.readSetting(appConfigKey);
  }

  async readSetting(key: string): Promise<unknown | undefined> {
    const database = await this.getDatabase();
    const row = queryRows(database, "SELECT value_json FROM app_config WHERE key = ? LIMIT 1", [key])[0];
    if (!row) return undefined;
    const valueJson = readString(row.value_json);
    if (!valueJson) throw new Error(`Empty value in app_config for "${key}".`);
    return key === appConfigKey ? parseAppConfigJson(valueJson) : JSON.parse(valueJson) as unknown;
  }

  async replaceAppConfig(value: unknown): Promise<void> {
    const database = await this.getDatabase();
    replaceAppConfigRow(database, appConfigKey, value);
    secureDatabaseFilePermissions(this.dbFile);
  }

  async updateAppConfig(update: (current: unknown | undefined) => unknown, checkpoint = false, setting?: CompanionSetting): Promise<void> {
    const database = await this.getDatabase();
    runTransaction(database, () => {
      const row = database.prepare("SELECT value_json FROM app_config WHERE key = ?").get(appConfigKey) as { value_json: string } | undefined;
      const current = row ? parseAppConfigJson(row.value_json) : undefined;
      const next = update(current);
      const revision = appConfigRevision(next);
      const previousRevision = appConfigRevision(current);
      if (checkpoint && current && isObject(next)) {
        replaceJsonRow(database, "runtime_state", "recipeUndo", {
          revision, token: revision, previous: recipeInverse(undoSettings(current), undoSettings(next))
        });
      } else if (revision !== previousRevision) {
        if (current && isObject(next) && undoValuesEqual(undoSettings(current), undoSettings(next))) {
          // Keep the original token returned by apply, including for older checkpoints.
          database.prepare(`UPDATE runtime_state SET value_json = json_set(value_json,
            '$.revision', ?, '$.token', COALESCE(json_extract(value_json, '$.token'), ?))
            WHERE key = 'recipeUndo' AND json_extract(value_json, '$.revision') = ?`)
            .run(revision, previousRevision, previousRevision);
        } else {
          database.prepare("DELETE FROM runtime_state WHERE key = ?").run("recipeUndo");
        }
      }
      replaceAppConfigRow(database, appConfigKey, next);
      if (setting) {
        if (setting.key === appConfigKey) throw Error("A companion setting cannot replace the app configuration.");
        replaceAppConfigRow(database, setting.key, setting.value);
      }
    });
    secureDatabaseFilePermissions(this.dbFile);
  }

  async undoRecipe(token: string): Promise<void> {
    const database = await this.getDatabase();
    runTransaction(database, () => {
      const row = database.prepare("SELECT value_json FROM runtime_state WHERE key = ?").get("recipeUndo") as { value_json: string } | undefined;
      if (!row) throw new Error("No recipe change to undo.");
      const undo = parseAppConfigJson(row.value_json);
      const stored = database.prepare("SELECT value_json FROM app_config WHERE key = ?").get(appConfigKey) as { value_json: string };
      const current = parseAppConfigJson(stored.value_json);
      if ((undo.token ?? undo.revision) !== token || undo.revision !== appConfigRevision(current) || !isObject(undo.previous)) {
        throw new AppConfigConflictError();
      }
      for (const [key, change] of Object.entries(undo.previous)) {
        if (!isObject(change)) throw new Error("Invalid recipe checkpoint.");
        if (typeof change.length === "number" && Array.isArray(current[key])) current[key] = current[key].slice(0, change.length);
        else if (Object.hasOwn(change, "value")) current[key] = change.value;
        else delete current[key];
      }
      replaceAppConfigRow(database, appConfigKey, current);
      database.prepare("DELETE FROM runtime_state WHERE key = ?").run("recipeUndo");
    });
  }

  async replaceSetting(key: string, value: unknown): Promise<void> {
    const database = await this.getDatabase();
    replaceAppConfigRow(database, key, value);
    secureDatabaseFilePermissions(this.dbFile);
  }

  async readRuntimeState(key: string): Promise<unknown | undefined> {
    const database = await this.getDatabase();
    const row = queryRows(database, "SELECT value_json FROM runtime_state WHERE key = ? LIMIT 1", [key])[0];
    const valueJson = readString(row?.value_json);
    return valueJson ? JSON.parse(valueJson) as unknown : undefined;
  }

  async replaceRuntimeState(key: string, value: unknown): Promise<void> {
    const database = await this.getDatabase();
    replaceJsonRow(database, "runtime_state", key, value);
    secureDatabaseFilePermissions(this.dbFile);
  }

  async deleteRuntimeState(key: string): Promise<void> {
    const database = await this.getDatabase();
    database.prepare("DELETE FROM runtime_state WHERE key = ?").run(key);
    secureDatabaseFilePermissions(this.dbFile);
  }

  async listApiKeys(): Promise<ApiKeyConfig[]> {
    const database = await this.getDatabase();
    return listApiKeys(database);
  }

  async replaceApiKeys(apiKeys: ApiKeyConfig[]): Promise<ApiKeyConfig[]> {
    const normalized = uniqueApiKeyConfigs(apiKeys);
    const database = await this.getDatabase();
    runTransaction(database, () => replaceApiKeyRows(database, normalized));
    secureDatabaseFilePermissions(this.dbFile);
    return normalized;
  }

  async updateApiKeys(update: (current: ApiKeyConfig[]) => ApiKeyConfig[]): Promise<ApiKeyConfig[]> {
    const database = await this.getDatabase();
    let result: ApiKeyConfig[] = [];
    runTransaction(database, () => {
      const current = listApiKeys(database);
      result = uniqueApiKeyConfigs(update(current));
      if (JSON.stringify(result) !== JSON.stringify(current)) {
        replaceApiKeyRows(database, result);
      }
    });
    secureDatabaseFilePermissions(this.dbFile);
    return result;
  }

  async replaceConfigSnapshot(value: unknown, apiKeys: ApiKeyConfig[], expectedRevision?: string): Promise<ApiKeyConfig[]> {
    const normalized = uniqueApiKeyConfigs(apiKeys);
    const database = await this.getDatabase();
    runTransaction(database, () => {
      if (expectedRevision !== undefined) {
        const row = database.prepare("SELECT value_json FROM app_config WHERE key = ?").get(appConfigKey) as { value_json: string } | undefined;
        if (appConfigRevision(row ? parseAppConfigJson(row.value_json) : undefined) !== expectedRevision) throw new AppConfigConflictError();
      }
      replaceAppConfigRow(database, appConfigKey, value);
      replaceApiKeyRows(database, normalized);
    });
    secureDatabaseFilePermissions(this.dbFile);
    return normalized;
  }

  async archiveLegacyJsonConfigFiles(files: string[]): Promise<void> {
    const requestedFiles = uniquePaths(files);
    const unsupportedFiles = requestedFiles.filter(
      (file) => !legacyJsonConfigFiles.some((candidate) => samePath(candidate, file))
    );
    if (unsupportedFiles.length > 0) {
      throw new Error(`Refusing to archive unknown legacy JSON config file: ${unsupportedFiles.join(", ")}`);
    }
    if (requestedFiles.length === 0) {
      return;
    }
    const database = await this.getDatabase();
    archiveAndRemoveFiles(database, requestedFiles, "legacy-json-config", this.removeFile);
  }

  private async getDatabase(): Promise<SqlDatabase> {
    if (this.database) {
      return this.database;
    }
    this.initPromise ??= this.open().catch((error) => {
      this.initPromise = undefined;
      throw error;
    });
    return this.initPromise;
  }

  private async open(): Promise<SqlDatabase> {
    const dbDir = dirname(this.dbFile);
    mkdirSync(dbDir, { mode: privateDirMode, recursive: true });
    securePathPermissions(dbDir, privateDirMode);
    const database = createSqliteDatabase(this.dbFile);
    try {
      configureSqliteDatabase(database);
      createSchema(database);
      migrateLegacySqliteStores(database, this.removeFile);
      if (CCR_CONFIG_DB_FILE && samePath(this.dbFile, APP_CONFIG_DB_FILE)) {
        importCcrConfig(database, CCR_CONFIG_DB_FILE);
        try {
          await importCcrHistory(database, dirname(CCR_CONFIG_DB_FILE), dbDir, DATADIR);
        } catch (error) {
          // A locked profile or unavailable volume must not prevent loading
          // the user's settings. An incomplete import has no completion marker.
          console.warn(`[config] CCR history import will retry on next launch: ${formatError(error)}`);
        }
      }
      migrateLegacyOnboardingMarker(database, this.removeFile);
      drainLegacyCleanup(database, this.removeFile, "legacy-json-config");
    } catch (error) {
      database.close();
      throw error;
    }

    this.database = database;
    secureDatabaseFilePermissions(this.dbFile);
    return database;
  }
}

export const configRepository = new ConfigRepository(APP_CONFIG_DB_FILE);

// Log workers must see retention changes without running config migrations.
export function readRequestLogRetentionDays(dbFile = APP_CONFIG_DB_FILE): unknown {
  if (!existsSync(dbFile)) return undefined;
  const db = createSqliteDatabase(dbFile, { readOnly: true, timeout: 100 });
  try {
    return db.prepare("SELECT json_extract(value_json, '$.observability.requestLogRetentionDays') AS days FROM app_config WHERE key = ?")
      .get(appConfigKey)?.days;
  } finally {
    db.close();
  }
}

export async function loadPersistedAppConfig(): Promise<unknown | undefined> {
  return configRepository.readAppConfig();
}

export async function loadPersistedAppSetting(key: string): Promise<unknown | undefined> {
  return configRepository.readSetting(key);
}

export async function replacePersistedAppConfig(value: unknown): Promise<void> {
  await configRepository.replaceAppConfig(value);
}

export async function updatePersistedAppConfig(
  update: (current: unknown | undefined) => unknown, checkpoint = false, setting?: CompanionSetting
): Promise<void> {
  await configRepository.updateAppConfig(update, checkpoint, setting);
}

export async function replacePersistedAppSetting(key: string, value: unknown): Promise<void> {
  await configRepository.replaceSetting(key, value);
}

export async function loadPersistedRuntimeState(key: string): Promise<unknown | undefined> {
  return configRepository.readRuntimeState(key);
}

export async function replacePersistedRuntimeState(key: string, value: unknown): Promise<void> {
  await configRepository.replaceRuntimeState(key, value);
}

export async function deletePersistedRuntimeState(key: string): Promise<void> {
  await configRepository.deleteRuntimeState(key);
}

export async function loadPersistedApiKeys(): Promise<ApiKeyConfig[]> {
  return configRepository.listApiKeys();
}

export async function replacePersistedApiKeys(apiKeys: ApiKeyConfig[]): Promise<ApiKeyConfig[]> {
  return configRepository.replaceApiKeys(apiKeys);
}

export async function updatePersistedApiKeys(update: (current: ApiKeyConfig[]) => ApiKeyConfig[]): Promise<ApiKeyConfig[]> {
  return configRepository.updateApiKeys(update);
}

export async function replacePersistedConfigSnapshot(value: unknown, apiKeys: ApiKeyConfig[], expectedRevision?: string): Promise<ApiKeyConfig[]> {
  return configRepository.replaceConfigSnapshot(value, apiKeys, expectedRevision);
}

export async function archiveLegacyJsonConfigFiles(files: string[]): Promise<void> {
  await configRepository.archiveLegacyJsonConfigFiles(files);
}

function createSchema(database: SqlDatabase): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      encrypted_key TEXT NOT NULL,
      encryption TEXT NOT NULL DEFAULT '${plainStorage}',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL DEFAULT '',
      limits_json TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS api_keys_created_at_idx ON api_keys(created_at);

    CREATE TABLE IF NOT EXISTS config_schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS runtime_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS legacy_storage_backups (
      id TEXT PRIMARY KEY,
      source_path TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      content BLOB NOT NULL,
      archived_at TEXT NOT NULL
    );

    DELETE FROM legacy_storage_backups
    WHERE NOT EXISTS (
      SELECT 1
      FROM config_schema_migrations
      WHERE id = '${backupDedupMigrationId}'
    )
    AND rowid NOT IN (
      SELECT MIN(rowid)
      FROM legacy_storage_backups
      GROUP BY source_path, source_kind, sha256
    );

    CREATE UNIQUE INDEX IF NOT EXISTS legacy_storage_backups_content_idx
    ON legacy_storage_backups(source_kind, source_path, sha256);

    INSERT OR IGNORE INTO config_schema_migrations (id, applied_at, details_json)
    VALUES ('${backupDedupMigrationId}', '${new Date().toISOString()}', '');

    CREATE TABLE IF NOT EXISTS legacy_storage_cleanup (
      source_path TEXT PRIMARY KEY,
      source_kind TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      queued_at TEXT NOT NULL
    );

    INSERT OR IGNORE INTO legacy_storage_cleanup (
      source_path,
      source_kind,
      sha256,
      queued_at
    )
    SELECT
      source_path,
      source_kind,
      sha256,
      archived_at
    FROM legacy_storage_backups
    WHERE NOT EXISTS (
      SELECT 1
      FROM config_schema_migrations
      WHERE id = '${cleanupQueueBackfillMigrationId}'
    );

    INSERT OR IGNORE INTO config_schema_migrations (id, applied_at, details_json)
    VALUES ('${cleanupQueueBackfillMigrationId}', '${new Date().toISOString()}', '');
  `);
}

function migrateCcrProfileEnv(json: string): string {
  const config = parseAppConfigJson(json);
  const profiles = isObject(config.profile) ? config.profile.profiles : undefined;
  if (!Array.isArray(profiles)) return json;
  for (const profile of profiles) {
    if (!isObject(profile) || !isObject(profile.env)) continue;
    for (const suffix of ["NATIVE", "URL", "MESSAGES", "AUTH_FILE"]) {
      const key = "CCR_CODEX_GATEWAY_" + suffix;
      if (Object.hasOwn(profile.env, key)) profile.env["MIWU_CODEX_GATEWAY_" + suffix] ??= profile.env[key];
    }
  }
  return JSON.stringify(config);
}

// CCR may still be installed. Never enqueue its live database for legacy cleanup.
function importCcrConfig(database: SqlDatabase, file: string): void {
  const migration = "ccr-config-v1";
  if (!existsSync(file) || legacyJsonConfigFiles.some(path => existsSync(path))) return;
  runTransaction(database, () => {
    if (database.prepare("SELECT 1 FROM config_schema_migrations WHERE id = ?").get(migration) ||
        database.prepare("SELECT 1 FROM app_config WHERE key = ?").get(appConfigKey) ||
        database.prepare("SELECT 1 FROM api_keys LIMIT 1").get()) return;

    const source = createSqliteDatabase(file, { readOnly: true });
    try {
      runSqliteTransaction(source, () => {
        const settings = queryRows(source, "SELECT key, value_json, updated_at FROM app_config");
        const raw = settings.find(row => row.key === appConfigKey);
        if (!raw) return;
        raw.value_json = migrateCcrProfileEnv(readString(raw.value_json) ?? "");
        const insert = database.prepare("INSERT INTO app_config (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING");
        for (const row of settings) insert.run(row.key, row.value_json, row.updated_at);
        if (source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='api_keys'").get()) {
          insertRawApiKeyRows(database, queryRows(source, "SELECT * FROM api_keys ORDER BY rowid"));
        }
        database.prepare("INSERT INTO config_schema_migrations (id, applied_at) VALUES (?, ?)").run(migration, new Date().toISOString());
      });
    } finally {
      source.close();
    }
  });
}

function migrateLegacySqliteStores(database: SqlDatabase, removeFile: (file: string) => void): void {
  const legacyApiKeys = readLegacyApiKeyRows();
  const apiKeyRows = legacyApiKeys.rows;
  // A failed first import must not seed defaults that would win over the
  // original rows on the next attempt (ON CONFLICT DO NOTHING).
  if (legacyApiKeys.failure && !apiKeyRows.length && !database.prepare("SELECT 1 FROM api_keys LIMIT 1").get()) {
    throw legacyApiKeys.failure;
  }
  const failedFiles = uniquePaths(legacyApiKeys.failedFiles);
  const readableFiles = uniquePaths(legacyApiKeys.readableFiles)
    .filter((file) => !failedFiles.some((failedFile) => samePath(file, failedFile)));
  const backups = collectFileBackups(readableFiles.flatMap(sqliteDataFiles), "legacy-sqlite-config");

  runTransaction(database, () => {
    insertRawApiKeyRows(database, apiKeyRows);
    insertLegacyBackups(database, backups);
  });

  const cleanupFailures = drainLegacyCleanup(database, removeFile, "legacy-sqlite-config");
  const incompleteFiles = uniquePaths([...failedFiles, ...cleanupFailures]);
  runTransaction(database, () => {
    if (incompleteFiles.length > 0) {
      database.prepare("DELETE FROM config_schema_migrations WHERE id = ?").run(unifiedConfigMigrationId);
      return;
    }
    database.prepare(`
      INSERT INTO config_schema_migrations (id, applied_at, details_json)
      VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        applied_at = excluded.applied_at,
        details_json = excluded.details_json
    `).run(
      unifiedConfigMigrationId,
      new Date().toISOString(),
      JSON.stringify({
        apiKeyRows: apiKeyRows.length,
        archivedFiles: backups.length
      })
    );
  });

  if (incompleteFiles.length > 0) {
    console.warn(
      `[config] Preserving legacy SQLite source${incompleteFiles.length === 1 ? "" : "s"} for a future migration retry: ${incompleteFiles.join(", ")}`
    );
  }
}

function migrateLegacyOnboardingMarker(database: SqlDatabase, removeFile: (file: string) => void): void {
  if (!existsSync(ONBOARDING_FINISHED_FILE)) {
    drainLegacyCleanup(database, removeFile, "legacy-onboarding-state");
    return;
  }
  const backup = collectFileBackups([ONBOARDING_FINISHED_FILE], "legacy-onboarding-state")[0];
  if (!backup) {
    return;
  }
  const existing = queryRows(
    database,
    "SELECT key FROM app_config WHERE key = ? LIMIT 1",
    [ONBOARDING_FINISHED_AT_SETTING_KEY]
  ).length > 0;

  runTransaction(database, () => {
    if (!existing) {
      const finishedAt = statSync(ONBOARDING_FINISHED_FILE).mtime.toISOString();
      replaceAppConfigRow(database, ONBOARDING_FINISHED_AT_SETTING_KEY, finishedAt);
    }
    insertLegacyBackups(database, [backup]);
  });
  drainLegacyCleanup(database, removeFile, "legacy-onboarding-state");
}

function archiveAndRemoveFiles(
  database: SqlDatabase,
  files: string[],
  sourceKind: string,
  removeFile: (file: string) => void
): void {
  const backups = collectFileBackups(uniquePaths(files), sourceKind);
  if (backups.length > 0) {
    runTransaction(database, () => insertLegacyBackups(database, backups));
  }
  drainLegacyCleanup(database, removeFile, sourceKind);
}

type LegacyBackup = {
  content: Buffer;
  id: string;
  sha256: string;
  sourceKind: string;
  sourcePath: string;
};

function collectFileBackups(files: string[], sourceKind: string): LegacyBackup[] {
  return files.flatMap((file): LegacyBackup[] => {
    if (!existsSync(file) || samePath(file, APP_CONFIG_DB_FILE)) {
      return [];
    }
    const content = readFileSync(file);
    const sha256 = createHash("sha256").update(content).digest("hex");
    return [{
      content,
      id: createHash("sha256").update(`${sourceKind}\0${resolve(file)}\0${sha256}`).digest("hex"),
      sha256,
      sourceKind,
      sourcePath: resolve(file)
    }];
  });
}

function insertLegacyBackups(database: SqlDatabase, backups: LegacyBackup[]): void {
  const archivedAt = new Date().toISOString();
  const backupStatement = database.prepare(`
    INSERT OR IGNORE INTO legacy_storage_backups (
      id, source_path, source_kind, sha256, content, archived_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const cleanupStatement = database.prepare(`
    INSERT INTO legacy_storage_cleanup (
      source_path, source_kind, sha256, queued_at
    ) VALUES (?, ?, ?, ?)
    ON CONFLICT(source_path) DO UPDATE SET
      source_kind = excluded.source_kind,
      sha256 = excluded.sha256,
      queued_at = excluded.queued_at
  `);
  for (const backup of backups) {
    backupStatement.run(
      backup.id,
      backup.sourcePath,
      backup.sourceKind,
      backup.sha256,
      backup.content,
      archivedAt
    );
    cleanupStatement.run(
      backup.sourcePath,
      backup.sourceKind,
      backup.sha256,
      archivedAt
    );
  }
}

function drainLegacyCleanup(
  database: SqlDatabase,
  removeFile: (file: string) => void,
  sourceKind: string
): string[] {
  const rows = queryRows(
    database,
    `
      SELECT source_path, sha256
      FROM legacy_storage_cleanup
      WHERE source_kind = ?
      ORDER BY queued_at, source_path
    `,
    [sourceKind]
  );
  const failedFiles: string[] = [];
  for (const row of rows) {
    const file = readString(row.source_path);
    const archivedSha256 = readString(row.sha256);
    if (!file || !archivedSha256) {
      continue;
    }
    if (!existsSync(file)) {
      deleteLegacyCleanupRow(database, file);
      continue;
    }
    try {
      const currentSha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
      if (currentSha256 !== archivedSha256) {
        const matchingBackup = queryRows(
          database,
          `
            SELECT id
            FROM legacy_storage_backups
            WHERE source_path = ? AND sha256 = ?
            LIMIT 1
          `,
          [file, currentSha256]
        )[0];
        if (!matchingBackup) {
          failedFiles.push(file);
          console.warn(`[config] Preserving changed legacy config source for a future migration retry: ${file}`);
          continue;
        }
        database.prepare(`
          UPDATE legacy_storage_cleanup
          SET sha256 = ?, queued_at = ?
          WHERE source_path = ?
        `).run(currentSha256, new Date().toISOString(), file);
      }
      removeFile(file);
      if (existsSync(file)) {
        throw new Error("source still exists after cleanup");
      }
      deleteLegacyCleanupRow(database, file);
    } catch (error) {
      failedFiles.push(file);
      console.warn(`[config] Failed to remove migrated config source ${file}: ${formatError(error)}`);
    }
  }
  return failedFiles;
}

function deleteLegacyCleanupRow(database: SqlDatabase, file: string): void {
  database.prepare("DELETE FROM legacy_storage_cleanup WHERE source_path = ?").run(file);
}

type LegacySqliteReadResult<Row> = {
  failure?: Error;
  failedFiles: string[];
  readableFiles: string[];
  rows: Row[];
};

function readLegacyApiKeyRows(): LegacySqliteReadResult<Record<string, SqlValue>> {
  const result: LegacySqliteReadResult<Record<string, SqlValue>> = {
    failedFiles: [],
    readableFiles: [],
    rows: []
  };
  for (const dbFile of LEGACY_API_KEYS_DB_FILES) {
    if (!existsSync(dbFile) || samePath(dbFile, APP_CONFIG_DB_FILE)) {
      continue;
    }
    let database: SqlDatabase | undefined;
    try {
      database = createSqliteDatabase(dbFile, { readOnly: true });
      const rows = queryRows(database, `
        SELECT id, name, encrypted_key, encryption, created_at, expires_at, limits_json
        FROM api_keys
        ORDER BY rowid
      `);
      result.readableFiles.push(dbFile);
      result.rows.push(...rows);
    } catch (error) {
      result.failedFiles.push(dbFile);
      result.failure ??= new Error(`Failed to read legacy API key database ${dbFile}: ${formatError(error)}`, { cause: error });
      console.warn(`[config] ${result.failure.message}`);
    } finally {
      database?.close();
    }
  }
  return result;
}

function insertRawApiKeyRows(database: SqlDatabase, rows: Array<Record<string, SqlValue>>): void {
  const statement = database.prepare(`
    INSERT OR IGNORE INTO api_keys (
      id, name, encrypted_key, encryption, created_at, expires_at, limits_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of rows) {
    const stored = toStoredApiKeyRow(row);
    if (!stored) {
      continue;
    }
    statement.run(
      stored.id,
      stored.name,
      stored.storedKey,
      stored.encryption,
      stored.createdAt,
      stored.expiresAt,
      stored.limitsJson
    );
  }
}

function replaceAppConfigRow(database: SqlDatabase, key: string, value: unknown): void {
  replaceJsonRow(database, "app_config", key, value);
}

function replaceJsonRow(database: SqlDatabase, table: "app_config" | "runtime_state", key: string, value: unknown): void {
  database.prepare(`
    INSERT INTO ${table} (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), new Date().toISOString());
}

function listApiKeys(database: SqlDatabase): ApiKeyConfig[] {
  const rows = queryRows(database, `
    SELECT id, name, encrypted_key, encryption, created_at, expires_at, limits_json
    FROM api_keys
    ORDER BY rowid
  `);
  return uniqueApiKeyConfigs(rows.map(toApiKeyConfig));
}

function replaceApiKeyRows(database: SqlDatabase, apiKeys: ApiKeyConfig[]): void {
  const statement = database.prepare(`
    INSERT INTO api_keys (
      id, name, encrypted_key, encryption, created_at, expires_at, limits_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  database.exec("DELETE FROM api_keys");
  for (const apiKey of apiKeys) {
    statement.run(
      apiKey.id,
      apiKey.name ?? "",
      apiKey.key,
      plainStorage,
      apiKey.createdAt,
      apiKey.expiresAt ?? "",
      apiKey.limits ? JSON.stringify(apiKey.limits) : ""
    );
  }
}

function toApiKeyConfig(row: Record<string, SqlValue>): ApiKeyConfig | undefined {
  const stored = toStoredApiKeyRow(row);
  if (!stored) {
    return undefined;
  }
  if (stored.encryption !== plainStorage) {
    console.warn(`[api-keys] Stored API key uses unsupported storage "${stored.encryption}". Re-save the API key to migrate it.`);
    return undefined;
  }
  const key = stored.storedKey.trim();
  if (!key) {
    return undefined;
  }
  const limits = parseApiKeyLimits(stored.limitsJson);
  return {
    createdAt: stored.createdAt,
    ...(stored.expiresAt ? { expiresAt: stored.expiresAt } : {}),
    id: stored.id,
    key,
    ...(limits ? { limits } : {}),
    ...(stored.name ? { name: stored.name } : {})
  };
}

function toStoredApiKeyRow(row: Record<string, SqlValue>): StoredApiKeyRow | undefined {
  const id = readString(row.id);
  const storedKey = readString(row.encrypted_key);
  if (!id || !storedKey) {
    return undefined;
  }
  return {
    createdAt: readString(row.created_at) || new Date(0).toISOString(),
    encryption: readString(row.encryption) || plainStorage,
    expiresAt: readString(row.expires_at) || "",
    id,
    limitsJson: readString(row.limits_json) || "",
    name: readString(row.name) || "",
    storedKey
  };
}

function parseApiKeyLimits(value: string): ApiKeyLimitConfig | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!isObject(parsed)) {
      return undefined;
    }
    const limits: ApiKeyLimitConfig = {};
    for (const key of ["ipd", "iph", "ipm", "maxRequests", "maxTokens", "quotaWindowMs", "rpd", "rph", "rpm", "tpd", "tph", "tpm", "windowMs"] as const) {
      const limit = readPositiveInteger(parsed[key]);
      if (limit) {
        limits[key] = limit;
      }
    }
    return Object.keys(limits).length ? limits : undefined;
  } catch {
    return undefined;
  }
}

function uniqueApiKeyConfigs(values: Array<ApiKeyConfig | undefined>): ApiKeyConfig[] {
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();
  const result: ApiKeyConfig[] = [];
  for (const [index, value] of values.entries()) {
    const key = value?.key.trim();
    if (!value || !key || seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);
    const id = uniqueApiKeyId(value.id || `key-${index + 1}`, seenIds, index);
    result.push({
      createdAt: value.createdAt || new Date(0).toISOString(),
      ...(value.expiresAt ? { expiresAt: value.expiresAt } : {}),
      id,
      key,
      ...(value.limits ? { limits: value.limits } : {}),
      ...(value.name ? { name: value.name } : {})
    });
  }
  return result;
}

function uniqueApiKeyId(id: string, seenIds: Set<string>, index: number): string {
  const base = id.trim() || `key-${index + 1}`;
  let candidate = base;
  let suffix = 2;
  while (seenIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  seenIds.add(candidate);
  return candidate;
}

function runTransaction(database: SqlDatabase, operation: () => void): void {
  runSqliteTransaction(database, operation, "immediate");
}

function sqliteDataFiles(file: string): string[] {
  return [file, `${file}-wal`, `${file}-shm`];
}

function configureSqliteDatabase(database: SqlDatabase): void {
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA synchronous = NORMAL");
  database.exec("PRAGMA busy_timeout = 5000");
}

function queryRows(database: SqlDatabase, sql: string, params: SqlValue[] = []): Array<Record<string, SqlValue>> {
  return database.prepare(sql).all(...params) as Array<Record<string, SqlValue>>;
}

function readPositiveInteger(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.ceil(number) : undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function secureDatabaseFilePermissions(file: string): void {
  securePathPermissions(file, privateFileMode);
  securePathPermissions(`${file}-wal`, privateFileMode);
  securePathPermissions(`${file}-shm`, privateFileMode);
}

function securePathPermissions(file: string, mode: number): void {
  if (process.platform === "win32" || !existsSync(file)) {
    return;
  }
  try {
    chmodSync(file, mode);
  } catch {
    // Best effort for filesystems that do not support chmod.
  }
}

function uniquePaths(files: string[]): string[] {
  const seen = new Set<string>();
  return files.filter((file) => {
    const normalized = resolve(file).toLowerCase();
    if (seen.has(normalized)) {
      return false;
    }
    seen.add(normalized);
    return true;
  });
}

function samePath(left: string, right: string): boolean {
  return resolve(left).toLowerCase() === resolve(right).toLowerCase();
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
