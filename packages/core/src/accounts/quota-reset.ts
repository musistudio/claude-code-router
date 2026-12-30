type WindowReading = { window?: string; resetAt?: string };

// Compare the same period across the whole eligible pool. Codex may report
// its weekly quota in either slot, with or without a separate 5h window.
export function quotaResetOrder<T>(entries: T[], readings: (entry: T) => readonly WindowReading[]) {
  const periods = new Set(entries.flatMap(entry => readings(entry).map(m => m.window)));
  const period = ["weekly", "monthly", "daily", "5h", "secondary", "primary"].find(key => periods.has(key));
  const times = new Map<T, number>();
  for (const entry of entries) {
    let first = Infinity;
    for (const meter of readings(entry)) {
      if (period && meter.window !== period) continue;
      const at = Date.parse(meter.resetAt ?? "");
      if (at < first) first = at;
    }
    times.set(entry, first);
  }
  return (a: T, b: T) => times.get(a) === times.get(b) ? 0 : times.get(a)! - times.get(b)!;
}
