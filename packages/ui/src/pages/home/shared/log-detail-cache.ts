import type { RequestLogEntry } from "@miwu/core/contracts/app";

export type LogSelection = {
  item: RequestLogEntry;
  detail?: RequestLogEntry;
  error?: string;
  loading?: boolean;
};

function bodyChars({ detail }: LogSelection) {
  return (detail?.requestBody?.text.length ?? 0) + (detail?.responseBody?.text.length ?? 0);
}

// LogsView stays mounted between pages. Bound both the number of retained traces
// and their actual inline text, excluding the size of bodies stored on disk.
export class LogDetailCache {
  private readonly completed = new Map<number, LogSelection>();
  private readonly pending = new Map<number, LogSelection>();
  private chars = 0;

  clearCompleted() {
    this.completed.clear();
    this.chars = 0;
  }

  get(id: number) {
    const selection = this.completed.get(id);
    if (!selection) return this.pending.get(id);
    this.completed.delete(id);
    this.completed.set(id, selection);
    return selection;
  }

  delete(id: number) {
    this.pending.delete(id);
    const selection = this.completed.get(id);
    if (selection) {
      this.chars -= bodyChars(selection);
      this.completed.delete(id);
    }
  }

  set(id: number, selection: LogSelection) {
    this.delete(id);
    // In-flight selections also serve as identity tokens for stale responses.
    // Evicting them would leave a selected row permanently loading.
    if (selection.loading) {
      this.pending.set(id, selection);
      return;
    }
    this.completed.set(id, selection);
    this.chars += bodyChars(selection);
    while (this.completed.size > 100 || this.chars > 4 * 1024 * 1024) {
      const oldest = this.completed.keys().next();
      if (oldest.done) break;
      this.delete(oldest.value);
    }
  }
}
