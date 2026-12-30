import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { EventEmitter } from "node:events";
import { isMainThread } from "node:worker_threads";
import { isDesktopAppRuntime } from "@miwu/core/runtime/desktop-app";
import { UsagePollGate, usageRevision } from "./source-revision";
import { UsageQueryClient, usageQueryIdleMs } from "./query-client";
import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { decodeClaudeAppGatewayRouteId } from "@miwu/core/agents/claude-app/gateway-routes";
import { REQUEST_LOGS_DB_FILE, USAGE_DB_FILE } from "@miwu/core/config/constants";
import { estimateUsageCostUsd, providerModelPricingForUsage } from "@miwu/core/models/pricing-service";
import { createSqliteDatabase, runSqliteTransaction, type DatabaseSync } from "@miwu/core/storage/sqlite-native";
import { normalizeUsageInputTokens } from "@miwu/core/usage/normalization";
import { isKnownProviderSelector, resolveUsageModelAttribution } from "@miwu/core/usage/model-attribution";
import { modelRegistryForConfig } from "@miwu/core/routing/model-registry";
import type {
  AppConfig,
  GatewayProviderProtocol,
  ProviderModelPricing,
  UsageComparisonRow,
  UsageStatsFilter,
  UsageStatsPollResult,
  UsageRoutePoint,
  UsageSeriesPoint,
  UsageStatsRange,
  UsageStatsResetResult,
  UsageStatsSnapshot,
  UsageTotals
} from "@miwu/core/contracts/app";

type SqlDatabase = DatabaseSync;
type SqlValue = bigint | Buffer | number | string | null;

type UsageNumbers = {
  cacheReadTokens?: number;
  cacheWrite1hTokens?: number;
  cacheWrite5mTokens?: number;
  cacheWriteTokens?: number;
  inputIncludesCacheTokens?: boolean;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
};

export type UsageEventInput = {
  client?: string;
  costSource?: string;
  costUsd?: number;
  createdAt?: string;
  credentialId?: string;
  durationMs: number;
  logicalModel?: string;
  method: string;
  model?: string;
  modelIsRouteSelector?: boolean;
  path: string;
  provider?: string;
  pricing?: ProviderModelPricing;
  requestId?: string;
  statusCode: number;
  usage?: UsageNumbers;
};

export type UsageCaptureInput = {
  globalBilling?: unknown;
  bodyText: string;
  client?: string;
  config?: Pick<AppConfig, "Providers" | "virtualModelProfiles">;
  durationMs: number;
  fallbackModel?: string;
  method: string;
  path: string;
  providerName?: string;
  providerProtocol?: GatewayProviderProtocol;
  requestId?: string;
  responseHeaders: Headers;
  statusCode: number;
};

type UsageStatsQueryOptions = {
  includeProxy?: boolean;
};

type UsageMeter = Pick<UsageTotals, "requestCount" | "totalTokens" | "avgDurationMs">;

const maxCachedRoutePoints = 8_192;

type WorkerPollResult = UsageStatsPollResult & { oldest?: string | null };

type UsageCache = {
  revision?: string;
  lastStatsAt?: number;
  snapshots: Map<string, { period: string; revision: string; snapshot?: UsageStatsSnapshot }>;
  totals: Map<string, UsageTotals | UsageMeter>;
};

function cacheResult<T>(cache: Map<string, T>, key: string, result: T, limit: number) {
  if (cache.size >= limit && !cache.has(key)) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
}

type UsageStoreOptions = {
  cacheStats?: boolean;
  estimateCost?: typeof estimateUsageCostUsd;
  requestLogDbFile?: string;
};

type UsageWhereClause = {
  params: SqlValue[];
  where: string;
};

type StoredUsageEvent = {
  cacheReadTokens: number;
  cacheWriteTokens: number;
  client: string;
  costSource: string;
  costUsd: number | null;
  createdAt: string;
  credentialId: string;
  durationMs: number;
  id: number;
  inputTokens: number;
  logicalModel: string;
  method: string;
  model: string;
  outputTokens: number;
  path: string;
  provider: string;
  requestId: string;
  statusCode: number;
  totalTokens: number;
};

type UsageSnapshot = UsageNumbers & {
  model?: string;
};

const usageEvents = new EventEmitter();
const usageStatsRanges = new Set<UsageStatsRange>(["today", "24h", "7d", "30d"]);
const usageStatsResetAtKey = "usage_stats_reset_at";
const emptyTotals: UsageTotals = {
  attemptCount: 0,
  clientRequestCount: 0,
  firstAttemptFailureCount: 0,
  recoveredRequestCount: 0,
  successCount: 0,
  unpricedAttemptCount: 0,
  costStatus: "complete",
  avgDurationMs: 0,
  cacheRatio: 0,
  cacheTokens: 0,
  costUsd: 0,
  errorCount: 0,
  inputTokens: 0,
  outputTokens: 0,
  requestCount: 0,
  successRate: 0,
  totalTokens: 0
};

export class UsageStore {
  private database?: SqlDatabase;
  private readonly cache?: UsageCache;
  private logMonitor?: { database: SqlDatabase; identity: string; scan?: { revision: string; since: number } };
  private readonly estimateCost: typeof estimateUsageCostUsd;
  private initPromise?: Promise<SqlDatabase>;
  private readonly requestLogDbFile?: string;
  private requestLogBackfillFailureLogged = false;

  constructor(private readonly dbFile: string, options: UsageStoreOptions = {}) {
    if (options.cacheStats) this.cache = { snapshots: new Map(), totals: new Map() };
    this.estimateCost = options.estimateCost ?? estimateUsageCostUsd;
    this.requestLogDbFile = options.requestLogDbFile;
  }

  async record(event: UsageEventInput): Promise<void> {
    const database = await this.getDatabase();
    const usage = event.usage ?? {};
    const inputTokens = normalizeCount(usage.inputTokens);
    const outputTokens = normalizeCount(usage.outputTokens);
    const cacheReadTokens = normalizeCount(usage.cacheReadTokens);
    const cacheWrite1hTokens = normalizeCount(usage.cacheWrite1hTokens);
    const cacheWrite5mTokens = normalizeCount(usage.cacheWrite5mTokens);
    const cacheWriteTokens = normalizeCount(usage.cacheWriteTokens);
    const cacheTokens = cacheReadTokens + cacheWriteTokens;
    const totalTokens = normalizeCount(usage.totalTokens) || inputTokens + outputTokens + cacheTokens;
    const route = event.modelIsRouteSelector === false ? {} : splitRouteSelector(event.model);
    const model = normalizeLabel(route.model ?? event.model, "unknown");
    const provider = normalizeLabel(event.provider ?? route.provider, "unknown");
    const logicalModel = normalizeLabel(event.logicalModel ?? event.model, model);
    const credentialId = normalizeLabel(event.credentialId, "");
    const explicitCost = normalizeOptionalCost(event.costUsd);
    const estimatedCost = explicitCost === undefined
      ? await this.estimateCost({
          cacheReadTokens,
          cacheWrite1hTokens,
          cacheWrite5mTokens,
          cacheWriteTokens,
          inputTokens,
          model,
          outputTokens,
          pricing: event.pricing,
          provider
        })
      : undefined;
    const costUsd = explicitCost ?? estimatedCost?.amountUsd;
    const costSource = explicitCost === undefined
      ? estimatedCost?.source ?? ""
      : normalizeLabel(event.costSource, "gateway_billing");

    const statement = database.prepare(`
      INSERT INTO usage_events (
        created_at,
        request_id,
        client,
        method,
        path,
        model,
        logical_model,
        provider,
        credential_id,
        status_code,
        duration_ms,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_write_tokens,
        total_tokens,
        cost_usd,
        cost_source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    statement.run(
      event.createdAt ?? new Date().toISOString(),
      event.requestId ?? "",
      normalizeLabel(event.client, "unknown"),
      event.method,
      event.path,
      model,
      logicalModel,
      provider,
      credentialId,
      normalizeCount(event.statusCode),
      normalizeCount(event.durationMs),
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      totalTokens,
      costUsd ?? null,
      costSource
    );
    usageEvents.emit("recorded");
  }

  async recordCapture(input: UsageCaptureInput): Promise<void> {
    const headersUsage = extractUsageFromBillingHeaders(input.responseHeaders);
    const bodyUsage = extractUsageFromBody(input.bodyText);
    // Normalize each source under its own convention before merging them: on a
    // translated response the billing headers and the body state input tokens
    // differently, and one shared rule is wrong for one of them.
    const usage = mergeUsageSnapshots(
      normalizeUsageInputTokens(headersUsage, {
        path: input.path,
        providerProtocol: input.providerProtocol,
        source: "providerBilling"
      }),
      normalizeUsageInputTokens(bodyUsage, {
        path: input.path,
        source: "responseBody"
      })
    );
    const fallbackAttribution = resolveUsageModelAttribution(input.config, input.fallbackModel);
    const responseAttribution = resolveUsageResponseModelAttribution(input.config, bodyUsage?.model);
    const route = splitRouteSelector(input.fallbackModel);
    const reportedProvider =
      input.providerName ??
      readHeader(input.responseHeaders, "x-gateway-target-provider-name") ??
      readHeader(input.responseHeaders, "x-gateway-target-provider") ??
      responseAttribution.provider ??
      fallbackAttribution.provider ??
      route.provider;
    const provider = input.config
      ? modelRegistryForConfig(input.config).findProvider(reportedProvider)?.name ?? reportedProvider
      : reportedProvider;
    const model = responseAttribution.model ?? fallbackAttribution.model ?? route.model ?? input.fallbackModel;

    await this.record({
      durationMs: input.durationMs,
      method: input.method,
      logicalModel: fallbackAttribution.logicalModel ?? input.fallbackModel,
      model,
      modelIsRouteSelector: false,
      path: input.path,
      client: input.client,
      provider,
      // Price the model that actually served the request. After a rewrite or
      // fallback the display model is still the requested alias.
      pricing: providerModelPricingForUsage(
        input.config,
        provider,
        fallbackAttribution.model ?? input.fallbackModel ?? model,
        input.providerProtocol, input.globalBilling
      ),
      credentialId: readCredentialId(input.responseHeaders),
      requestId: input.requestId,
      statusCode: input.statusCode,
      usage
    });
  }

  async hasRequestId(requestId: string): Promise<boolean> {
    const normalizedRequestId = requestId.trim();
    if (!normalizedRequestId) {
      return false;
    }
    const database = await this.getDatabase();
    return queryRows(
      database,
      "SELECT 1 FROM usage_events WHERE request_id = ? LIMIT 1",
      [normalizedRequestId]
    ).length > 0;
  }

  async getStats(range: UsageStatsRange | null | undefined = "7d", filter: UsageStatsFilter | null | undefined = {}): Promise<UsageStatsSnapshot> {
    // Without a previous revision the result always includes the snapshot.
    return (await this.readStats(range, filter)).snapshot!;
  }

  async pollStats(range: UsageStatsRange, filter: UsageStatsFilter, previousRevision?: string): Promise<WorkerPollResult> {
    return this.readStats(range, filter, previousRevision);
  }

  private async readStats(range: UsageStatsRange | null, filter: UsageStatsFilter | null, previousRevision?: string):
    Promise<WorkerPollResult> {
    const database = await this.getDatabase();
    const now = new Date();
    const normalizedRange = normalizeUsageRange(range);
    const since = getRangeSince(normalizedRange, now);
    this.backfillFromRequestLogs(database, since);
    const query = buildUsageWhereClause(since, filter);

    // All reads must describe the same snapshot, even if the gateway
    // records another request on a different connection during aggregation.
    return runSqliteTransaction(database, () => {
      const cache = this.cache;
      const generatedAt = now.toISOString();
      if (cache) cache.lastStatsAt = now.getTime();
      const source = cache && usageCacheKey(database, cache, query);
      const totalsKey = source?.key ?? "";
      const oldest = this.requestLogBackfillFailureLogged ? undefined : source?.oldest;
      // Replace expired rolling windows in place. A quiet database can still
      // lose an old event every poll, and each chart may contain many routes.
      const key = cache ? JSON.stringify([normalizedRange, query.where, query.params.slice(1)]) : "";
      const period = cache ? JSON.stringify([floorHour(now).getTime(), now.getTimezoneOffset(), totalsKey]) : "";
      const cached = cache?.snapshots.get(key);
      if (cached?.period === period) {
        const { revision, snapshot } = cached;
        if (revision === previousRevision) return { revision, generatedAt, oldest };
        if (snapshot) return { revision, generatedAt, oldest, snapshot: { ...snapshot, generatedAt } };
      }
      const snapshot = {
        clientModels: readClientModelRows(database, query),
        generatedAt,
        models: readModelRows(database, query),
        providerModels: readProviderModelRows(database, query),
        range: normalizedRange,
        recentRequests: readRecentRequestRows(database, query),
        ...readUsageSeries(database, normalizedRange, now, query)
      };
      if (!cache) return { generatedAt, revision: undefined, snapshot };
      // Identify a specific cache entry, never a DB-local version or a
      // serialized filter. A restarted worker must always send a fresh copy.
      const revision = cached?.period === period ? cached.revision : randomUUID();
      // A single high-cardinality chart can contain tens of thousands of
      // routes. Keep the active chart hot without retaining eight such copies.
      cache.snapshots.delete(key);
      cacheResult(cache.snapshots, key, { period, revision, snapshot }, 8);
      let routes = 0;
      for (const entry of [...cache.snapshots.values()].reverse()) {
        routes += entry.snapshot?.routeSeries?.length ?? 0;
        // A matching poll needs only the revision, even after eviction.
        if (routes > maxCachedRoutePoints && entry.snapshot !== snapshot) entry.snapshot = undefined;
      }
      cacheResult(cache.totals, totalsKey, snapshot.totals, 32);
      return { generatedAt, revision, oldest, snapshot };
    });
  }

  async getTotalsSince(since: Date, filter: UsageStatsFilter | null | undefined = {}, options: UsageStatsQueryOptions | null | undefined = {}): Promise<UsageTotals> {
    return this.readTotalsSince(since, filter, options, (database, query, cached) =>
      cached && "costUsd" in cached ? cached : readUsageTotals(database, query)
    );
  }

  async getMeterSince(since: Date, filter?: UsageStatsFilter | null): Promise<UsageMeter> {
    const { requestCount, avgDurationMs, totalTokens } = await this.readTotalsSince(since, filter, undefined,
      (database, query, cached) => cached ?? readUsageMeter(database, query)
    );
    return { requestCount, avgDurationMs, totalTokens };
  }

  private async readTotalsSince<T extends UsageMeter>(
    since: Date,
    filter: UsageStatsFilter | null | undefined,
    options: UsageStatsQueryOptions | null | undefined,
    read: (database: SqlDatabase, query: UsageWhereClause, cached?: UsageTotals | UsageMeter) => T
  ): Promise<T> {
    const database = await this.getDatabase();
    this.backfillFromRequestLogs(database, since);
    const query = buildUsageWhereClause(since, filter, options);
    const cache = this.cache;
    if (!cache) return read(database, query);
    // Tray meters may keep the worker running long after the dashboard closes.
    if (cache.lastStatsAt !== undefined && Date.now() - cache.lastStatsAt >= usageQueryIdleMs) {
      for (const entry of cache.snapshots.values()) entry.snapshot = undefined;
      cache.lastStatsAt = undefined;
    }
    return runSqliteTransaction(database, () => {
      const { key } = usageCacheKey(database, cache, query);
      const cached = cache.totals.get(key);
      const totals = read(database, query, cached);
      if (totals !== cached) cacheResult(cache.totals, key, totals, 32);
      return { ...totals };
    });
  }

  async resetStatistics(): Promise<UsageStatsResetResult> {
    const database = await this.getDatabase();
    const resetAt = new Date().toISOString();
    let deletedEvents = 0;

    runSqliteTransaction(database, () => {
      const result = database.prepare("DELETE FROM usage_events").run();
      deletedEvents = Number(result.changes);
      database.prepare(`
        INSERT INTO usage_metadata (key, value)
        VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(usageStatsResetAtKey, resetAt);
    });

    usageEvents.emit("recorded");
    return { deletedEvents, resetAt };
  }

  private async getDatabase(): Promise<SqlDatabase> {
    if (this.database) {
      return this.database;
    }

    this.initPromise ??= this.open();
    return this.initPromise;
  }

  private async open(): Promise<SqlDatabase> {
    mkdirSync(dirname(this.dbFile), { recursive: true });
    const database = createSqliteDatabase(this.dbFile);
    configureSqliteDatabase(database);
    // SQLite's localtime modifier can call the OS for every row. Use the
    // same local calendar (including DST) as the chart's bucket labels.
    database.function("usage_bucket", (value, unit) =>
      formatBucketKey(new Date(String(value)), unit === "hour" ? "hour" : "day")
    );

    database.exec(`
      CREATE TABLE IF NOT EXISTS usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        request_id TEXT NOT NULL DEFAULT '',
        client TEXT NOT NULL DEFAULT 'unknown',
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT 'unknown',
        logical_model TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT 'unknown',
        credential_id TEXT NOT NULL DEFAULT '',
        status_code INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL,
        cost_source TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS usage_events_created_at_idx ON usage_events(created_at);
      CREATE INDEX IF NOT EXISTS usage_events_model_idx ON usage_events(model);
      CREATE INDEX IF NOT EXISTS usage_events_path_idx ON usage_events(path);
      CREATE INDEX IF NOT EXISTS usage_events_request_id_idx ON usage_events(request_id);
      CREATE TABLE IF NOT EXISTS usage_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    ensureUsageSchema(database);

    this.database = database;
    return database;
  }

  // data_version is comparable only on a persistent connection. Keep a
  // read-only monitor in the desktop worker so an unchanged log database
  // doesn't need to be attached and joined on every poll.
  private backfillRevision(database: SqlDatabase, file: string): string | undefined {
    if (!this.cache) return;
    try {
      const stat = statSync(file, { bigint: true });
      const identity = `${stat.dev}:${stat.ino}`;
      if (this.logMonitor?.identity !== identity) {
        this.logMonitor?.database.close();
        this.logMonitor = undefined;
        this.logMonitor = { database: createSqliteDatabase(file, { readOnly: true }), identity };
      }
      const logs = this.logMonitor.database.prepare("PRAGMA data_version").get()!;
      const usage = database.prepare("SELECT data_version, total_changes() AS changes FROM pragma_data_version").get()!;
      return JSON.stringify([logs.data_version, usage.data_version, usage.changes]);
    } catch {
      // Monitoring is optional. Always try the normal backfill on failure.
      return;
    }
  }

  private backfillFromRequestLogs(database: SqlDatabase, since: Date): void {
    const requestLogDbFile = this.requestLogDbFile;
    if (!requestLogDbFile || !existsSync(requestLogDbFile)) {
      this.logMonitor?.database.close();
      this.logMonitor = undefined;
      return;
    }
    // Sample before the scan: any concurrent commit forces another check.
    const revision = this.backfillRevision(database, requestLogDbFile);
    const monitor = this.logMonitor;
    if (revision && monitor?.scan?.revision === revision && monitor.scan.since <= since.getTime()) return;
    const backfillSince = usageBackfillSinceAfterReset(database, since);

    let tempRequestLogDbFile: string | undefined;
    try {
      try {
        this.backfillFromAttachedRequestLog(database, requestLogDbFile, backfillSince);
        if (revision && monitor) monitor.scan = { revision, since: since.getTime() };
      } catch {
        tempRequestLogDbFile = copySqliteDatabaseToTemp(requestLogDbFile);
        this.backfillFromAttachedRequestLog(database, tempRequestLogDbFile, backfillSince);
      }
      this.requestLogBackfillFailureLogged = false;
    } catch (error) {
      if (!this.requestLogBackfillFailureLogged) {
        console.warn(`[usage] Failed to backfill usage from request logs: ${formatError(error)}`);
        this.requestLogBackfillFailureLogged = true;
      }
    } finally {
      if (tempRequestLogDbFile) {
        cleanupSqliteTempCopy(tempRequestLogDbFile);
      }
    }
  }

  private backfillFromAttachedRequestLog(database: SqlDatabase, requestLogDbFile: string, since: Date): void {
    database.exec(`ATTACH DATABASE ${sqlString(requestLogDbFile)} AS request_log_source`);
    try {
      const missingEvents = `
          FROM request_log_source.request_logs AS logs
          WHERE logs.source_usage_id IS NULL
            AND logs.path NOT LIKE ?
            AND logs.created_at >= ?
            AND NOT EXISTS (
              SELECT 1
              FROM usage_events AS existing
              WHERE (
                logs.request_id <> ''
                AND existing.request_id = logs.request_id
              ) OR (
                logs.request_id = ''
                AND existing.created_at = logs.created_at
                AND existing.path = logs.path
                AND existing.model = logs.model
              )
            )`;
      // Most refreshes only see events that have already been recorded.
      // Avoid holding the writer lock while scanning those logs.
      if (!database.prepare(`SELECT 1 ${missingEvents} LIMIT 1`).get("%/count_tokens%", since.toISOString())) return;
      database.prepare(`
          INSERT INTO usage_events (
            created_at,
            request_id,
            client,
            method,
            path,
            model,
            logical_model,
            provider,
            credential_id,
            status_code,
            duration_ms,
            input_tokens,
            output_tokens,
            cache_read_tokens,
            cache_write_tokens,
            total_tokens,
            cost_usd,
            cost_source
          )
          SELECT
            logs.created_at,
            logs.request_id,
            logs.client,
            logs.method,
            logs.path,
            logs.model,
            logs.model,
            logs.provider,
            logs.credential_id,
            logs.status_code,
            logs.duration_ms,
            logs.input_tokens,
            logs.output_tokens,
            logs.cache_read_tokens,
            logs.cache_write_tokens,
            logs.total_tokens,
            logs.cost_usd,
            'request_log'
          ${missingEvents}
        `).run("%/count_tokens%", since.toISOString());
    } finally {
      database.exec("DETACH DATABASE request_log_source");
    }
  }
}

export const usageStore = new UsageStore(USAGE_DB_FILE, { requestLogDbFile: REQUEST_LOGS_DB_FILE });

// Only the desktop host shares its event loop with window and menu handling.
// Writes stay on the existing gateway connection, reads use a dedicated worker.
const usageQueries = isMainThread && isDesktopAppRuntime()
  ? new UsageQueryClient({ dbFile: USAGE_DB_FILE, requestLogDbFile: REQUEST_LOGS_DB_FILE, idleTimeoutMs: 30_000 })
  : usageStore;

export function onUsageRecorded(listener: () => void): () => void {
  usageEvents.on("recorded", listener);
  return () => {
    usageEvents.off("recorded", listener);
  };
}

function ensureUsageSchema(database: SqlDatabase): void {
  const columns = new Set(
    queryRows(database, "PRAGMA table_info(usage_events)")
      .map((row) => String(row.name ?? ""))
      .filter(Boolean)
  );

  if (!columns.has("client")) {
    database.exec("ALTER TABLE usage_events ADD COLUMN client TEXT NOT NULL DEFAULT 'unknown'");
  }
  if (!columns.has("cost_usd")) {
    database.exec("ALTER TABLE usage_events ADD COLUMN cost_usd REAL");
  }
  if (!columns.has("cost_source")) {
    database.exec("ALTER TABLE usage_events ADD COLUMN cost_source TEXT NOT NULL DEFAULT ''");
  }
  if (!columns.has("logical_model")) {
    database.exec("ALTER TABLE usage_events ADD COLUMN logical_model TEXT NOT NULL DEFAULT ''");
    database.exec("UPDATE usage_events SET logical_model = model WHERE logical_model = ''");
  }
  if (!columns.has("credential_id")) {
    database.exec("ALTER TABLE usage_events ADD COLUMN credential_id TEXT NOT NULL DEFAULT ''");
  }
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_client_idx ON usage_events(client)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_created_at_idx ON usage_events(created_at)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_credential_id_idx ON usage_events(credential_id)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_model_idx ON usage_events(model)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_path_idx ON usage_events(path)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_request_id_idx ON usage_events(request_id)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_created_filter_idx ON usage_events(created_at, provider, model, credential_id)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_provider_created_at_idx ON usage_events(provider, created_at)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_model_created_at_idx ON usage_events(model, created_at)");
  database.exec("CREATE INDEX IF NOT EXISTS usage_events_credential_created_at_idx ON usage_events(credential_id, created_at)");
}

export async function getUsageStats(range?: UsageStatsRange | null, filter?: UsageStatsFilter | null): Promise<UsageStatsSnapshot> {
  try {
    return await usageQueries.getStats(range, filter);
  } catch (error) {
    console.warn(`[usage] Failed to read usage stats: ${formatError(error)}`);
    return emptySnapshot(normalizeUsageRange(range));
  }
}

function usageSourcesMissing(): boolean {
  return !existsSync(USAGE_DB_FILE) && !existsSync(REQUEST_LOGS_DB_FILE);
}

const desktopPoll = new UsagePollGate();

export async function pollUsageStats(range: UsageStatsRange, filter: UsageStatsFilter, previousRevision?: string): Promise<UsageStatsPollResult> {
  try {
    // A new profile has no data to aggregate. Keep the zero chart current
    // across hour boundaries without a SQLite worker or repeated IPC payloads.
    if (usageSourcesMissing()) {
      const now = new Date();
      const normalized = normalizeUsageRange(range);
      const revision = `empty:${normalized}:${floorHour(now).getTime()}:${now.getTimezoneOffset()}`;
      const generatedAt = now.toISOString();
      if (previousRevision === revision) return { generatedAt, revision };
      return { generatedAt, revision, snapshot: { ...emptySnapshot(normalized, now), routeSeries: [] } };
    }
    if (usageQueries === usageStore) return await usageQueries.pollStats(range, filter, previousRevision);

    // Sample before the read so a concurrent write always invalidates the next
    // poll. The oldest event can leave a rolling range even on a quiet DB.
    const now = new Date();
    const files = await usageRevision([USAGE_DB_FILE, REQUEST_LOGS_DB_FILE], now);
    const key = JSON.stringify([range, normalizeUsageFilter(filter), floorHour(now).getTime()]);
    const since = getRangeSince(normalizeUsageRange(range), now).toISOString();
    if (desktopPoll.unchanged(key, files, previousRevision, now, since)) {
      return { generatedAt: now.toISOString(), revision: previousRevision };
    }
    const { oldest, ...result } = await usageQueries.pollStats(range, filter, previousRevision);
    desktopPoll.remember(key, files, result.revision, now, since, oldest);
    return result;
  } catch (error) {
    console.warn(`[usage] Failed to read usage stats: ${formatError(error)}`);
    const snapshot = emptySnapshot(normalizeUsageRange(range));
    return { snapshot, generatedAt: snapshot.generatedAt };
  }
}

export async function resetOverviewStatistics(): Promise<UsageStatsResetResult> {
  try {
    const result = await usageQueries.resetStatistics();
    if (usageQueries !== usageStore) usageEvents.emit("recorded");
    return result;
  } catch (error) {
    console.warn(`[usage] Failed to reset overview statistics: ${formatError(error)}`);
    throw error;
  }
}

export async function getTodayUsageTotals(filter?: UsageStatsFilter | null, options?: UsageStatsQueryOptions | null): Promise<UsageTotals> {
  try {
    return await usageQueries.getTotalsSince(floorDay(new Date()), filter, options);
  } catch (error) {
    console.warn(`[usage] Failed to read today's usage totals: ${formatError(error)}`);
    return { ...emptyTotals };
  }
}

export async function getUsageMeterSince(since: Date, filter?: UsageStatsFilter | null): Promise<UsageMeter> {
  try {
    return await usageQueries.getMeterSince(since, filter);
  } catch (error) {
    console.warn(`[usage] Failed to read usage meter: ${formatError(error)}`);
    return { avgDurationMs: 0, requestCount: 0, totalTokens: 0 };
  }
}

export async function getTodayUsageTokenCount(): Promise<number> {
  // Avoid starting a worker and creating a database just to show zero in
  // the tray. Recheck both sources on every refresh so backfill still works.
  if (usageSourcesMissing()) return 0;
  return (await getUsageMeterSince(floorDay(new Date()), { includeProxy: true })).totalTokens;
}

export async function getUsageTotalsSince(since: Date, filter?: UsageStatsFilter | null, options?: UsageStatsQueryOptions | null): Promise<UsageTotals> {
  try {
    return await usageQueries.getTotalsSince(since, filter, options);
  } catch (error) {
    console.warn(`[usage] Failed to read usage totals: ${formatError(error)}`);
    return { ...emptyTotals };
  }
}

export async function recordGatewayUsageCapture(input: UsageCaptureInput): Promise<void> {
  try {
    await usageStore.recordCapture(input);
  } catch (error) {
    console.warn(`[usage] Failed to record usage: ${formatError(error)}`);
  }
}

export async function recordGatewayUsageCaptureIfMissing(input: UsageCaptureInput): Promise<void> {
  try {
    const requestId = input.requestId?.trim();
    if (requestId && await usageStore.hasRequestId(requestId)) {
      return;
    }
    await usageStore.recordCapture(input);
  } catch (error) {
    console.warn(`[usage] Failed to record usage: ${formatError(error)}`);
  }
}

function resolveUsageResponseModelAttribution(
  config: Pick<AppConfig, "Providers" | "virtualModelProfiles"> | undefined,
  model: string | undefined
) {
  const decodedClaudeRouteModel = model ? decodeClaudeAppGatewayRouteId(model) : undefined;
  if (decodedClaudeRouteModel) {
    const attribution = resolveUsageModelAttribution(config, decodedClaudeRouteModel);
    return !config || attribution.provider ? attribution : {};
  }
  if (config && model && isKnownProviderSelector(config, model)) {
    // The gateway rewrites the response model back to the selector the client
    // requested, so a "provider/model" string here is a client-visible route
    // selector, not the physical model. Attribute through the selector so
    // per-model stats aggregate on the bare model name the provider is
    // configured with; physical echoes (unknown provider or no slash) still
    // fall through and are kept verbatim.
    const attribution = resolveUsageModelAttribution(config, model);
    if (attribution.provider) {
      return attribution;
    }
  }
  return resolveUsageModelAttribution(config, model, { physicalModel: true });
}

function buildUsageWhereClause(
  since: Date,
  filter: UsageStatsFilter | null | undefined,
  options: UsageStatsQueryOptions | null | undefined = {}
): UsageWhereClause {
  const normalizedFilter = normalizeUsageFilter(filter);
  const normalizedOptions = normalizeUsageQueryOptions(options);
  const where = ["created_at >= ?"];
  const params: SqlValue[] = [since.toISOString()];
  const credential = normalizeFilterValue(normalizedFilter.credential);
  const provider = normalizeFilterValue(normalizedFilter.provider);
  const model = normalizeFilterValue(normalizedFilter.model);

  if (provider) {
    where.push("provider = ?");
    params.push(provider);
  } else if (!normalizedOptions.includeProxy && normalizedFilter.includeProxy !== true) {
    where.push("provider <> ?");
    params.push("proxy");
  }
  if (model) {
    where.push("model = ?");
    params.push(model);
  }
  if (credential) {
    where.push("credential_id = ?");
    params.push(credential);
  }

  return {
    params,
    where: where.join(" AND ")
  };
}

function normalizeUsageRange(range: UsageStatsRange | null | undefined): UsageStatsRange {
  return range && usageStatsRanges.has(range) ? range : "7d";
}

function normalizeUsageFilter(filter: UsageStatsFilter | null | undefined): UsageStatsFilter {
  if (!isRecord(filter)) {
    return {};
  }
  return {
    credential: typeof filter.credential === "string" ? filter.credential : undefined,
    includeProxy: filter.includeProxy === true,
    model: typeof filter.model === "string" ? filter.model : undefined,
    provider: typeof filter.provider === "string" ? filter.provider : undefined
  };
}

function normalizeUsageQueryOptions(options: UsageStatsQueryOptions | null | undefined): UsageStatsQueryOptions {
  return isRecord(options) && options.includeProxy === true ? { includeProxy: true } : {};
}

function configureSqliteDatabase(database: SqlDatabase): void {
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA synchronous = NORMAL");
  database.exec("PRAGMA busy_timeout = 5000");
}

function queryRows(database: SqlDatabase, sql: string, params: SqlValue[] = []): Record<string, SqlValue>[] {
  return database.prepare(sql).all(...params) as Record<string, SqlValue>[];
}

// Read inside the same transaction as the results. Other connections advance
// data_version, local backfills and resets advance total_changes. Two lower
// bounds that select the same oldest event cover exactly the same rows.
function usageCacheKey(database: SqlDatabase, cache: UsageCache, query: UsageWhereClause) {
  const revision = database.prepare(`
    SELECT data_version, total_changes() AS changes,
      (SELECT MIN(created_at) FROM usage_events WHERE created_at >= ?) AS oldest
    FROM pragma_data_version
  `).get(query.params[0])!;
  const version = JSON.stringify([revision.data_version, revision.changes]);
  if (cache.revision !== version) {
    cache.snapshots.clear();
    cache.totals.clear();
    cache.revision = version;
  }
  return {
    key: JSON.stringify([query.where, query.params.slice(1), revision.oldest]),
    oldest: typeof revision.oldest === "string" ? revision.oldest : null
  };
}

function usageBackfillSinceAfterReset(database: SqlDatabase, since: Date): Date {
  const resetAt = readUsageStatsResetAt(database);
  if (!resetAt || resetAt.getTime() < since.getTime()) {
    return since;
  }
  return new Date(resetAt.getTime() + 1);
}

function readUsageStatsResetAt(database: SqlDatabase): Date | undefined {
  const row = queryRows(database, "SELECT value FROM usage_metadata WHERE key = ? LIMIT 1", [usageStatsResetAtKey])[0];
  if (typeof row?.value !== "string") {
    return undefined;
  }
  const date = new Date(row.value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function copySqliteDatabaseToTemp(file: string): string {
  const target = join(tmpdir(), `miwu-request-logs-${process.pid}-${Date.now()}-${randomBytes(4).toString("hex")}.sqlite`);
  copyFileSync(file, target);
  for (const suffix of ["-wal", "-shm"]) {
    const source = `${file}${suffix}`;
    if (existsSync(source)) {
      copyFileSync(source, `${target}${suffix}`);
    }
  }
  return target;
}

function cleanupSqliteTempCopy(file: string): void {
  for (const item of [file, `${file}-wal`, `${file}-shm`]) {
    rmSync(item, { force: true });
  }
}

function toStoredUsageEvent(row: Record<string, SqlValue>): StoredUsageEvent {
  return {
    cacheReadTokens: normalizeCount(row.cache_read_tokens),
    cacheWriteTokens: normalizeCount(row.cache_write_tokens),
    client: normalizeLabel(String(row.client ?? ""), "unknown"),
    costSource: String(row.cost_source ?? ""),
    costUsd: row.cost_usd == null ? null : normalizeCost(row.cost_usd),
    createdAt: String(row.created_at ?? ""),
    credentialId: normalizeLabel(String(row.credential_id ?? ""), ""),
    durationMs: normalizeCount(row.duration_ms),
    id: normalizeCount(row.id),
    inputTokens: normalizeCount(row.input_tokens),
    logicalModel: normalizeLabel(String(row.logical_model ?? row.model ?? ""), "unknown"),
    method: String(row.method ?? ""),
    model: normalizeLabel(String(row.model ?? ""), "unknown"),
    outputTokens: normalizeCount(row.output_tokens),
    path: normalizeLabel(String(row.path ?? ""), "/"),
    provider: normalizeLabel(String(row.provider ?? ""), "unknown"),
    requestId: String(row.request_id ?? ""),
    statusCode: normalizeCount(row.status_code),
    totalTokens: normalizeCount(row.total_tokens)
  };
}

const computedTotalTokens = `COALESCE(SUM(CASE
  WHEN total_tokens > input_tokens + output_tokens + cache_read_tokens + cache_write_tokens THEN total_tokens
  ELSE input_tokens + output_tokens + cache_read_tokens + cache_write_tokens
END), 0) AS computed_total_tokens`;

// Tray and account meters only need attempt counts, duration and tokens.
// These include all retries, so no per-request ordering or window is needed.
function readUsageMeter(database: SqlDatabase, query: UsageWhereClause): UsageMeter {
  const row = database.prepare(`
    SELECT COUNT(*) AS request_count, SUM(duration_ms) AS duration_ms, ${computedTotalTokens}
    FROM usage_events WHERE ${query.where}
  `).get(...query.params)!;
  const requestCount = normalizeCount(row.request_count);
  return {
    requestCount,
    avgDurationMs: requestCount ? Math.round(normalizeCount(row.duration_ms) / requestCount) : 0,
    totalTokens: normalizeCount(row.computed_total_tokens)
  };
}

function usageTotalsSelect(latestAttemptOnly = false): string {
  const latestAttemptCondition = latestAttemptOnly ? "latest_request_attempt = 1 AND " : "";
  const firstFailed = "first_status_code > 0 AND (first_status_code < 200 OR first_status_code >= 400)";
  const outcomes = latestAttemptOnly ? `
            COUNT(*) FILTER (WHERE latest_request_attempt = 1) AS client_request_count,
            COUNT(*) FILTER (WHERE latest_request_attempt = 1 AND ${firstFailed}) AS first_failure_count,
            COUNT(*) FILTER (WHERE latest_request_attempt = 1 AND ${firstFailed}
              AND status_code >= 200 AND status_code < 400) AS recovered_count,` : "";
  return `
            ${outcomes}
            COUNT(*) AS request_count,
            COUNT(*) - COUNT(cost_usd) AS unpriced_attempt_count,
            COALESCE(SUM(input_tokens), 0) AS input_tokens,
            COALESCE(SUM(output_tokens), 0) AS output_tokens,
            COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
            ${computedTotalTokens},
            COALESCE(SUM(COALESCE(cost_usd, 0)), 0) AS cost_usd,
            COALESCE(SUM(duration_ms), 0) AS duration_ms,
            COALESCE(SUM(CASE WHEN ${latestAttemptCondition}status_code >= 200 AND status_code < 400 THEN 1 ELSE 0 END), 0) AS success_count,
            COALESCE(SUM(CASE WHEN ${latestAttemptCondition}status_code > 0 AND (status_code < 200 OR status_code >= 400) THEN 1 ELSE 0 END), 0) AS error_count,
            COALESCE(SUM(CASE
              WHEN total_tokens - output_tokens > input_tokens + cache_read_tokens + cache_write_tokens THEN total_tokens - output_tokens
              ELSE input_tokens + cache_read_tokens + cache_write_tokens
            END), 0) AS prompt_tokens
`;
}

function latestUsageAttemptQuery(where: string): string {
  // Empty request IDs cannot link retries, so keep each row independent.
  return `
    SELECT
      created_at, client, provider, model, status_code, total_tokens,
      input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms, cost_usd,
      ROW_NUMBER() OVER attempts AS latest_request_attempt,
      LAST_VALUE(status_code) OVER (attempts ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS first_status_code
    FROM usage_events
    WHERE ${where}
    WINDOW attempts AS (
      PARTITION BY request_id, CASE WHEN request_id = '' THEN id ELSE 0 END
      ORDER BY created_at DESC, id DESC
    )
  `;
}

function readUsageTotals(database: SqlDatabase, query: UsageWhereClause): UsageTotals {
  const row = queryRows(
    database,
    `
      SELECT
        ${usageTotalsSelect(true)}
      FROM (${latestUsageAttemptQuery(query.where)}) AS usage_events
    `,
    query.params
  )[0];
  return usageTotalsFromRow(row);
}

function readUsageSeries(
  database: SqlDatabase,
  range: UsageStatsRange,
  now: Date,
  query: UsageWhereClause
): { series: UsageSeriesPoint[]; routeSeries: UsageRoutePoint[]; totals: UsageTotals } {
  const unit = range === "today" || range === "24h" ? "hour" : "day";
  const rows = database.prepare(`
    WITH attempts AS MATERIALIZED (${latestUsageAttemptQuery(query.where)})
    SELECT usage_bucket(created_at, ?) AS bucket, client, provider, model,
      ${usageTotalsSelect(true)}
    FROM attempts
    GROUP BY bucket, client, provider, model
    UNION ALL
    SELECT NULL, NULL, NULL, NULL, ${usageTotalsSelect(true)} FROM attempts
  `).iterate(...query.params, unit) as Iterable<Record<string, SqlValue>>;

  // Consume each SQLite row once so only the compact route points survive.
  // The ungrouped aggregate preserves exact costs and out-of-bucket attempts.
  let totalsRow: Record<string, SqlValue> | undefined;
  let fields: string[] | undefined;
  const buckets = new Map<string, Record<string, number>>();
  const routeSeries: UsageRoutePoint[] = [];
  for (const row of rows) {
    if (row.bucket === null) {
      totalsRow = row;
      continue;
    }
    const key = String(row.bucket);
    const totals = buckets.get(key) ?? {};
    fields ??= Object.keys(row).filter(field => !["bucket", "client", "provider", "model"].includes(field));
    for (const field of fields) {
      totals[field] = (totals[field] ?? 0) + Number(row[field]);
    }
    buckets.set(key, totals);
    routeSeries.push({
      bucket: key,
      client: normalizeLabel(String(row.client ?? ""), "unknown"),
      provider: normalizeLabel(String(row.provider ?? ""), "unknown"),
      model: normalizeLabel(String(row.model ?? ""), "unknown"),
      requestCount: normalizeCount(row.request_count),
      successCount: normalizeCount(row.success_count),
      errorCount: normalizeCount(row.error_count),
      totalTokens: normalizeCount(row.computed_total_tokens),
      costUsd: normalizeCost(row.cost_usd),
      unpricedAttemptCount: normalizeCount(row.unpriced_attempt_count),
      durationMs: normalizeCount(row.duration_ms)
    });
  }
  const series = buildBuckets(range, now).map(({ key, label }) => ({
    ...usageTotalsFromRow(buckets.get(key)),
    bucket: key,
    label
  }));
  return { series, routeSeries, totals: usageTotalsFromRow(totalsRow) };
}

function readModelRows(database: SqlDatabase, query: UsageWhereClause): UsageComparisonRow[] {
  const rows = readUsageGroupRows(
    database,
    query,
    "provider, model",
    "provider, model, MAX(credential_id) AS credential_id",
    8
  ).map((row) => ({
    ...usageTotalsFromRow(row),
    caption: normalizeLabel(String(row.provider ?? ""), "unknown"),
    credentialId: normalizeFilterValue(String(row.credential_id ?? "")),
    key: `${normalizeLabel(String(row.provider ?? ""), "unknown")}::${normalizeLabel(String(row.model ?? ""), "unknown")}`,
    label: normalizeLabel(String(row.model ?? ""), "unknown"),
    maxShare: 0,
    model: normalizeLabel(String(row.model ?? ""), "unknown"),
    provider: normalizeLabel(String(row.provider ?? ""), "unknown")
  }));
  return applyMaxShare(rows, (row) => row.totalTokens || row.requestCount);
}

function readClientModelRows(database: SqlDatabase, query: UsageWhereClause): UsageComparisonRow[] {
  const rows = readUsageGroupRows(
    database,
    query,
    "client, provider, credential_id, model",
    "client, provider, credential_id, model",
    25
  ).map((row) => {
    const client = normalizeLabel(String(row.client ?? ""), "unknown");
    const model = normalizeLabel(String(row.model ?? ""), "unknown");
    const provider = normalizeLabel(String(row.provider ?? ""), "unknown");
    const credentialId = normalizeFilterValue(String(row.credential_id ?? "")) ?? "";
    return {
      ...usageTotalsFromRow(row),
      caption: credentialId ? `${provider} / ${credentialId} / ${model}` : `${provider} / ${model}`,
      client,
      credentialId: credentialId || undefined,
      key: `${client}::${provider}::${credentialId}::${model}`,
      label: client,
      maxShare: 0,
      model,
      provider
    };
  });
  return applyMaxShare(rows, (row) => row.totalTokens || row.requestCount);
}

function readProviderModelRows(database: SqlDatabase, query: UsageWhereClause): UsageComparisonRow[] {
  const rows = readUsageGroupRows(
    database,
    query,
    "provider, credential_id, model",
    "provider, credential_id, model",
    25
  ).map((row) => {
    const model = normalizeLabel(String(row.model ?? ""), "unknown");
    const provider = normalizeLabel(String(row.provider ?? ""), "unknown");
    const credentialId = normalizeFilterValue(String(row.credential_id ?? "")) ?? "";
    return {
      ...usageTotalsFromRow(row),
      caption: credentialId ? `${credentialId} / ${model}` : model,
      credentialId: credentialId || undefined,
      key: `${provider}::${credentialId}::${model}`,
      label: provider,
      maxShare: 0,
      model,
      provider
    };
  });
  return applyMaxShare(rows, (row) => row.totalTokens || row.requestCount);
}

function readUsageGroupRows(
  database: SqlDatabase,
  query: UsageWhereClause,
  groupBy: string,
  selectColumns: string,
  limit: number
): Record<string, SqlValue>[] {
  return queryRows(
    database,
    `
      SELECT
        ${selectColumns},
        ${usageTotalsSelect()}
      FROM usage_events
      WHERE ${query.where}
      GROUP BY ${groupBy}
      ORDER BY computed_total_tokens DESC, request_count DESC
      LIMIT ?
    `,
    [...query.params, limit]
  );
}

function readRecentRequestRows(database: SqlDatabase, query: UsageWhereClause): UsageComparisonRow[] {
  const events = queryRows(
    database,
    `
      SELECT
        id,
        created_at,
        request_id,
        client,
        method,
        path,
        model,
        logical_model,
        provider,
        credential_id,
        status_code,
        duration_ms,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_write_tokens,
        total_tokens,
        cost_usd,
        cost_source
      FROM usage_events
      WHERE ${query.where}
      ORDER BY created_at DESC, id DESC
      LIMIT 10
    `,
    query.params
  ).map(toStoredUsageEvent).reverse();
  return buildRecentRequestRows(events);
}

function pricingCoverage(attemptCount: number, unpricedAttemptCount: number) {
  const costStatus: UsageTotals["costStatus"] = !unpricedAttemptCount ? "complete"
    : unpricedAttemptCount === attemptCount ? "unknown" : "partial";
  return { attemptCount, unpricedAttemptCount, costStatus };
}

function usageTotalsFromRow(row: Record<string, SqlValue> | undefined): UsageTotals {
  const requestCount = normalizeCount(row?.request_count);
  if (requestCount === 0) {
    return { ...emptyTotals };
  }
  const successfulRequests = normalizeCount(row?.success_count);
  const errorCount = normalizeCount(row?.error_count);
  const promptTokens = normalizeCount(row?.prompt_tokens);
  const cacheTokens = normalizeCount(row?.cache_read_tokens);
  return {
    ...pricingCoverage(requestCount, normalizeCount(row?.unpriced_attempt_count)),
    ...(row?.client_request_count == null ? {} : {
      clientRequestCount: normalizeCount(row.client_request_count),
      firstAttemptFailureCount: normalizeCount(row.first_failure_count),
      recoveredRequestCount: normalizeCount(row.recovered_count)
    }),
    successCount: successfulRequests,
    avgDurationMs: Math.round(normalizeCount(row?.duration_ms) / requestCount),
    cacheRatio: ratio(cacheTokens, promptTokens),
    cacheTokens,
    costUsd: normalizeCost(row?.cost_usd),
    errorCount,
    inputTokens: normalizeCount(row?.input_tokens),
    outputTokens: normalizeCount(row?.output_tokens),
    requestCount,
    successRate: ratio(successfulRequests, successfulRequests + errorCount),
    totalTokens: normalizeCount(row?.computed_total_tokens)
  };
}

function buildSeries(range: UsageStatsRange, now: Date, events: StoredUsageEvent[]): UsageSeriesPoint[] {
  const buckets = buildBuckets(range, now);
  const grouped = new Map<string, StoredUsageEvent[]>();
  for (const event of events) {
    const key = formatBucketKey(new Date(event.createdAt), range === "today" || range === "24h" ? "hour" : "day");
    const bucket = grouped.get(key) ?? [];
    bucket.push(event);
    grouped.set(key, bucket);
  }

  return buckets.map(({ key, label }) => ({
    ...buildTotals(grouped.get(key) ?? []),
    bucket: key,
    label
  }));
}

function buildBuckets(
  range: UsageStatsRange,
  now: Date
): Array<{ key: string; label: string }> {
  if (range === "today" || range === "24h") {
    const start = range === "today" ? floorDay(now) : floorHour(now);
    if (range === "24h") {
      start.setHours(start.getHours() - 23);
    }
    const count = range === "today" ? floorHour(now).getHours() + 1 : 24;
    return Array.from({ length: count }, (_, index) => {
      const date = new Date(start);
      date.setHours(start.getHours() + index);
      return {
        key: formatBucketKey(date, "hour"),
        label: `${String(date.getHours()).padStart(2, "0")}:00`
      };
    });
  }

  const count = range === "7d" ? 7 : 30;
  const start = floorDay(now);
  start.setDate(start.getDate() - (count - 1));
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return {
      key: formatBucketKey(date, "day"),
      label: `${date.getMonth() + 1}/${date.getDate()}`
    };
  });
}

function buildRecentRequestRows(events: StoredUsageEvent[]): UsageComparisonRow[] {
  const recent = events.slice(-10).reverse();
  const rows = recent.map((event) => ({
    ...buildTotals([event]),
    caption: `${formatRequestTime(event.createdAt)} · ${event.client} · ${event.path} · ${event.statusCode}`,
    client: event.client,
    credentialId: event.credentialId || undefined,
    key: String(event.id),
    label: event.model || "unknown",
    logicalModel: event.logicalModel,
    maxShare: 0,
    model: event.model,
    provider: event.provider
  }));

  return applyMaxShare(rows, (row) => row.totalTokens || row.avgDurationMs || 1);
}

function applyMaxShare<T extends UsageComparisonRow>(
  rows: T[],
  readValue: (row: T) => number
): T[] {
  const max = Math.max(...rows.map(readValue), 0);
  return rows.map((row) => ({
    ...row,
    maxShare: max > 0 ? readValue(row) / max : 0
  }));
}

function buildTotals(events: StoredUsageEvent[]): UsageTotals {
  if (events.length === 0) {
    return { ...emptyTotals };
  }

  const requestCount = events.length;
  const inputTokens = sum(events, (event) => event.inputTokens);
  const outputTokens = sum(events, (event) => event.outputTokens);
  const cacheTokens = sum(events, (event) => event.cacheReadTokens);
  const costUsd = sum(events, (event) => event.costUsd ?? 0);
  const totalTokens = sum(events, totalTokenCount);
  const promptTokens = sum(events, promptTokenCount);
  const successfulRequests = events.filter((event) => event.statusCode >= 200 && event.statusCode < 400).length;
  const errorCount = events.filter((event) => event.statusCode > 0 && (event.statusCode < 200 || event.statusCode >= 400)).length;

  return {
    ...pricingCoverage(requestCount, events.filter(event => event.costUsd == null).length),
    successCount: successfulRequests,
    avgDurationMs: Math.round(sum(events, (event) => event.durationMs) / requestCount),
    cacheRatio: ratio(cacheTokens, promptTokens),
    cacheTokens,
    costUsd,
    errorCount,
    inputTokens,
    outputTokens,
    requestCount,
    successRate: ratio(successfulRequests, successfulRequests + errorCount),
    totalTokens
  };
}

function promptTokenCount(event: StoredUsageEvent): number {
  const cacheTokens = event.cacheReadTokens + event.cacheWriteTokens;
  const promptTokensFromTotal = event.totalTokens - event.outputTokens;
  return Math.max(event.inputTokens + cacheTokens, promptTokensFromTotal);
}

function totalTokenCount(event: StoredUsageEvent): number {
  return Math.max(
    event.totalTokens,
    event.inputTokens + event.outputTokens + event.cacheReadTokens + event.cacheWriteTokens
  );
}

function extractUsageFromBillingHeaders(headers: Headers): UsageNumbers | undefined {
  const inputTokens = readNumberHeader(headers, "x-gateway-billing-input-tokens");
  const outputTokens = readNumberHeader(headers, "x-gateway-billing-output-tokens");
  const cacheReadTokens = readNumberHeader(headers, "x-gateway-billing-cache-read-tokens");
  const cacheWrite1hTokens = readNumberHeader(headers, "x-gateway-billing-cache-write-1h-tokens");
  const cacheWrite5mTokens = readNumberHeader(headers, "x-gateway-billing-cache-write-5m-tokens");
  const cacheWriteTokens = readNumberHeader(headers, "x-gateway-billing-cache-write-tokens") ??
    sumOptionalNumbers(cacheWrite5mTokens, cacheWrite1hTokens);
  const totalTokens = readNumberHeader(headers, "x-gateway-billing-total-tokens");

  if ([inputTokens, outputTokens, cacheReadTokens, cacheWrite1hTokens, cacheWrite5mTokens, cacheWriteTokens, totalTokens].every((value) => value === undefined)) {
    return undefined;
  }

  return {
    cacheReadTokens,
    cacheWrite1hTokens,
    cacheWrite5mTokens,
    cacheWriteTokens,
    inputTokens,
    outputTokens,
    totalTokens
  };
}

export function extractUsageFromBody(text: string): UsageSnapshot | undefined {
  const snapshots: UsageSnapshot[] = [];
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }

  const parsed = parseJson(trimmed);
  if (parsed !== undefined) {
    const snapshot = extractUsageSnapshot(parsed);
    return snapshot && hasUsageNumbers(snapshot) ? snapshot : undefined;
  }

  for (const payload of parseStreamPayloads(trimmed)) {
    const snapshot = extractUsageSnapshot(payload);
    if (snapshot && hasUsageNumbers(snapshot)) {
      snapshots.push(snapshot);
    }
  }

  let merged: UsageSnapshot | undefined;
  for (const snapshot of snapshots) {
    merged = mergeUsageSnapshots(snapshot, merged);
  }
  return merged;
}

function parseStreamPayloads(text: string): unknown[] {
  const payloads: unknown[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const payload = line.startsWith("data:") ? line.slice(5).trim() : line.startsWith("{") ? line : "";
    if (!payload || payload === "[DONE]") {
      continue;
    }
    const parsed = parseJson(payload);
    if (parsed !== undefined) {
      payloads.push(parsed);
    }
  }
  return payloads;
}

function extractUsageSnapshot(payload: unknown): UsageSnapshot | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const response = isRecord(payload.response) ? payload.response : payload;
  const message = isRecord(payload.message) ? payload.message : undefined;
  const usage = isRecord(response.usage)
    ? response.usage
    : isRecord(payload.usage)
      ? payload.usage
      : isRecord(message?.usage)
        ? message.usage
      : undefined;
  const usageMetadata = isRecord(response.usageMetadata)
    ? response.usageMetadata
    : isRecord(payload.usageMetadata)
      ? payload.usageMetadata
      : undefined;

  if (usageMetadata) {
    return {
      cacheReadTokens: asNumber(usageMetadata.cachedContentTokenCount),
      inputIncludesCacheTokens: true,
      inputTokens: asNumber(usageMetadata.promptTokenCount),
      model: asString(response.modelVersion) ?? asString(payload.modelVersion),
      outputTokens: asNumber(usageMetadata.candidatesTokenCount),
      totalTokens: asNumber(usageMetadata.totalTokenCount)
    };
  }

  if (!usage) {
    return undefined;
  }

  const inputDetails = isRecord(usage.input_tokens_details)
    ? usage.input_tokens_details
    : isRecord(usage.prompt_tokens_details)
      ? usage.prompt_tokens_details
      : undefined;
  const hasAnthropicCacheFields =
    usage.cache_read_input_tokens !== undefined ||
    usage.cache_creation_input_tokens !== undefined;
  const hasOpenAiCacheFields =
    inputDetails?.cached_tokens !== undefined ||
    inputDetails?.cache_creation_tokens !== undefined ||
    usage.cached_tokens !== undefined ||
    usage.prompt_cache_hit_tokens !== undefined ||
    usage.prompt_tokens !== undefined;
  const cacheCreation = isRecord(usage.cache_creation) ? usage.cache_creation : undefined;
  const cacheWrite5mTokens = asNumber(cacheCreation?.ephemeral_5m_input_tokens);
  const cacheWrite1hTokens = asNumber(cacheCreation?.ephemeral_1h_input_tokens);

  return {
    cacheReadTokens:
      asNumber(usage.cache_read_tokens) ??
      asNumber(usage.cache_read_input_tokens) ??
      asNumber(usage.cached_tokens) ??
      asNumber(inputDetails?.cached_tokens) ??
      asNumber(usage.prompt_cache_hit_tokens),
    cacheWrite1hTokens,
    cacheWrite5mTokens,
    cacheWriteTokens:
      asNumber(usage.cache_write_tokens) ??
      asNumber(usage.cache_creation_tokens) ??
      asNumber(usage.cache_creation_input_tokens) ??
      asNumber(inputDetails?.cache_creation_tokens) ??
      sumOptionalNumbers(cacheWrite5mTokens, cacheWrite1hTokens),
    inputIncludesCacheTokens: hasAnthropicCacheFields ? false : hasOpenAiCacheFields ? true : undefined,
    inputTokens: asNumber(usage.input_tokens) ?? asNumber(usage.prompt_tokens),
    model:
      asString(response.model) ??
      asString(payload.model) ??
      asString(message?.model) ??
      asString(response.modelVersion) ??
      asString(payload.modelVersion),
    outputTokens: asNumber(usage.output_tokens) ?? asNumber(usage.completion_tokens),
    totalTokens: asNumber(usage.total_tokens)
  };
}

function hasUsageNumbers(snapshot: UsageNumbers): boolean {
  return [
    snapshot.cacheReadTokens,
    snapshot.cacheWrite1hTokens,
    snapshot.cacheWrite5mTokens,
    snapshot.cacheWriteTokens,
    snapshot.inputTokens,
    snapshot.outputTokens,
    snapshot.totalTokens
  ].some((value) => value !== undefined);
}

function mergeUsageSnapshots(primary: UsageNumbers | undefined, fallback: UsageSnapshot | undefined): UsageSnapshot | undefined {
  if (!primary) return fallback;
  if (!fallback) return primary;
  return {
    ...fallback,
    ...Object.fromEntries(Object.entries(primary).filter(([, value]) => value !== undefined))
  };
}

function sumOptionalNumbers(...values: Array<number | undefined>): number | undefined {
  const present = values.filter((value): value is number => value !== undefined);
  return present.length > 0 ? present.reduce((total, value) => total + value, 0) : undefined;
}

function readHeader(headers: Headers, name: string): string | undefined {
  const value = headers.get(name)?.trim();
  return value || undefined;
}

function readCredentialId(headers: Headers): string | undefined {
  return readHeader(headers, "x-miwu-provider-credential-id") ?? parseCredentialChain(readHeader(headers, "x-miwu-provider-credential-chain"))[0];
}

function parseCredentialChain(value: string | undefined): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of (value ?? "").split(",")) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function readNumberHeader(headers: Headers, name: string): number | undefined {
  return asNumber(readHeader(headers, name));
}

function asNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : undefined;
}

function normalizeCount(value: unknown): number {
  return asNumber(value) ?? 0;
}

function normalizeCost(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function normalizeOptionalCost(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(value: string): unknown | undefined {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function splitRouteSelector(value: string | undefined): { model?: string; provider?: string } {
  const trimmed = value?.trim();
  if (!trimmed) {
    return {};
  }

  const separator = trimmed.indexOf("/");
  if (separator <= 0 || separator >= trimmed.length - 1) {
    return { model: trimmed };
  }

  return {
    model: trimmed.slice(separator + 1).trim(),
    provider: trimmed.slice(0, separator).trim()
  };
}

function normalizeLabel(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed || fallback;
}

function normalizeFilterValue(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function getRangeSince(range: UsageStatsRange, now: Date): Date {
  const date = new Date(now);
  if (range === "today") {
    return floorDay(date);
  }
  if (range === "24h") {
    date.setHours(date.getHours() - 24);
  } else if (range === "7d") {
    date.setDate(date.getDate() - 7);
  } else {
    date.setDate(date.getDate() - 30);
  }
  return date;
}

function floorHour(date: Date): Date {
  const next = new Date(date);
  next.setMinutes(0, 0, 0);
  return next;
}

function floorDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function formatBucketKey(date: Date, unit: "day" | "hour"): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  if (unit === "day") {
    return `${year}-${month}-${day}`;
  }
  const hour = String(date.getHours()).padStart(2, "0");
  return `${year}-${month}-${day} ${hour}:00`;
}

function formatRequestTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "--:--";
  }
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function ratio(numerator: number, denominator: number): number {
  if (numerator <= 0 || denominator <= 0) {
    return 0;
  }
  return Math.min(1, numerator / denominator);
}

function sum<T>(items: T[], read: (item: T) => number): number {
  return items.reduce((total, item) => total + read(item), 0);
}

function emptySnapshot(range: UsageStatsRange, now = new Date()): UsageStatsSnapshot {
  return {
    clientModels: [],
    generatedAt: now.toISOString(),
    models: [],
    providerModels: [],
    range,
    recentRequests: [],
    series: buildSeries(range, now, []),
    totals: { ...emptyTotals }
  };
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
