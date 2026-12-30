import { stat } from "node:fs/promises";

// External CLI writes can land in either SQLite database or its WAL.
// Read metadata without opening SQLite or keeping a query worker alive.
export async function usageRevision(files: string[], now = new Date()): Promise<string | undefined> {
  try {
    const versions = await Promise.all(files.flatMap(file => [file, file + "-wal"]).map(async file => {
      try {
        const info = await stat(file, { bigint: true });
        return [info.ino, info.size, info.mtimeNs, info.ctimeNs].join("/");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return "-";
        throw error;
      }
    }));
    return [now.toDateString(), now.getTimezoneOffset(), ...versions].join("|");
  } catch {
    return undefined;
  }
}

// The renderer already owns the snapshot. Only remember when its next
// conditional poll must go back to SQLite, even with no writes.
export class UsagePollGate {
  private last?: { key: string; files: string; revision: string; time: number; since: string; oldest: string | null };

  unchanged(key: string, files: string | undefined, revision: string | undefined, now: Date, since: string): boolean {
    const last = this.last;
    if (!last || last.key !== key || last.files !== files || last.revision !== revision) return false;
    const elapsed = now.getTime() - last.time;
    return elapsed >= 0 && elapsed < 300_000 && since >= last.since &&
      (last.oldest === null || since <= last.oldest);
  }

  remember(key: string, files: string | undefined, revision: string | undefined, now: Date, since: string,
    oldest: string | null | undefined): void {
    this.last = files && revision && oldest !== undefined
      ? { key, files, revision, time: now.getTime(), since, oldest } : undefined;
  }
}
