function isPlainSnapshotObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function pollingSnapshotsEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => pollingSnapshotsEqual(value, right[index]))
    );
  }
  if (!isPlainSnapshotObject(left) || !isPlainSnapshotObject(right)) {
    return false;
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      pollingSnapshotsEqual(left[key], right[key])
    )
  );
}

export function preserveEqualPollingSnapshot<T>(current: T, next: T): T {
  return pollingSnapshotsEqual(current, next) ? current : next;
}

// The home views don't display the generation timestamp. A new timestamp
// alone shouldn't repaint a chart, log table, or trace tree.
export function preserveEqualViewSnapshot<T extends { generatedAt: string }>(current: T, next: T): T {
  return pollingSnapshotsEqual(current, { ...next, generatedAt: current.generatedAt }) ? current : next;
}

type PollingRefresh = (foreground: boolean) => Promise<unknown> | unknown;

export function startVisiblePolling(refresh: PollingRefresh, intervalMs: number, initialDelayMs = 0) {
  let stopped = false;
  let inFlight = false;
  let first = true;
  let timer: number | undefined;
  let windowVisible = true;
  let visible = !document.hidden;

  function schedule(delay: number) {
    if (!stopped && visible) timer = window.setTimeout(() => void run(), delay);
  }

  async function run(manual = false) {
    if (stopped || !visible || inFlight) return;
    window.clearTimeout(timer);
    inFlight = true;
    const foreground = first || manual;
    first = false;
    try {
      await refresh(foreground);
    } catch {
      // Callers own user-facing error state.
    } finally {
      inFlight = false;
      // Slow queries must not build up a backlog or run back-to-back.
      schedule(intervalMs);
    }
  }

  function onVisibilityChange() {
    const next = windowVisible && !document.hidden;
    if (next === visible) return;
    visible = next;
    window.clearTimeout(timer);
    if (visible) void run();
  }

  const unsubscribe = window.miwu?.onWindowVisibilityChanged?.((shown) => {
    windowVisible = shown;
    onVisibilityChange();
  });
  document.addEventListener("visibilitychange", onVisibilityChange);
  if (initialDelayMs > 0) schedule(initialDelayMs);
  else void run();

  return {
    refresh: () => void run(true),
    stop() {
      stopped = true;
      window.clearTimeout(timer);
      unsubscribe?.();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  };
}
