import type { DatabaseSync } from "node:sqlite";

export type { DatabaseSync, StatementSync } from "node:sqlite";

export function createSqliteDatabase(filename: string, options: { readOnly?: boolean; timeout?: number } = {}): DatabaseSync {
  // Load on first use so unsupported runtimes report a configuration error at
  // startup and commands such as --help don't initialize SQLite.
  const sqlite = process.getBuiltinModule?.("node:sqlite");
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (!sqlite || !(major >= 24 || (major === 22 && minor >= 16))) {
    throw new Error(`miwu requires node:sqlite from Node.js 22.16+ (22.x) or 24+. Current runtime: ${process.version}.`);
  }
  // SQLite's default busy timeout in Node is zero. Keep the existing wait for
  // concurrent writers unless a latency-sensitive store explicitly opts out.
  return new sqlite.DatabaseSync(filename, { timeout: 5000, ...options });
}

export function runSqliteTransaction<T>(
  database: DatabaseSync,
  operation: () => T,
  mode: "deferred" | "immediate" = "deferred"
): T {
  const nested = database.isTransaction;
  database.exec(nested ? "SAVEPOINT miwu_nested" : mode === "immediate" ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const result = operation();
    database.exec(nested ? "RELEASE miwu_nested" : "COMMIT");
    return result;
  } catch (error) {
    if (database.isTransaction) {
      try {
        database.exec(nested ? "ROLLBACK TO miwu_nested; RELEASE miwu_nested" : "ROLLBACK");
      } catch {
        // Report the operation or commit failure even if SQLite already rolled back.
      }
    }
    throw error;
  }
}
