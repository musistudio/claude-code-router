import { startTransition, useCallback, useEffect, useRef, useState } from "react";
import { usePolledState } from "./use-polled-state";
import { preserveEqualViewSnapshot, startVisiblePolling } from "./polling";

export function useMonitorSnapshot<T extends { generatedAt: string }>(
  active: boolean,
  load: (foreground: boolean, preview: (value: T) => void) => Promise<T | undefined>,
  initial: T,
  formatError: (error: unknown) => string,
  search?: string,
  initialDelayMs = 0
) {
  const [snapshot, setSnapshot] = usePolledState(initial, preserveEqualViewSnapshot);
  const [error, setError] = usePolledState("");
  const [loading, setLoading] = useState(false);
  const previousSearch = useRef(search);
  const poll = useRef<ReturnType<typeof startVisiblePolling>>();
  const refresh = useCallback(() => poll.current?.refresh(), []);

  // Keep quick switches instant, but release rows and large analysis trees
  // when another page stays open. Foreground polls always request fresh data.
  useEffect(() => {
    if (active || snapshot === initial) return;
    const timer = window.setTimeout(() => setSnapshot(initial), 30_000);
    return () => window.clearTimeout(timer);
  }, [active, initial, snapshot, setSnapshot]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const delay = search && search !== previousSearch.current ? 160 : initialDelayMs;
    previousSearch.current = search;
    poll.current = startVisiblePolling(async (foreground) => {
      if (foreground) setLoading(true);
      try {
        const next = await load(foreground, value => {
          if (!cancelled) setSnapshot(value);
        });
        if (cancelled) return;
        startTransition(() => {
          if (next) setSnapshot(next);
          setError("");
        });
      } catch (reason) {
        if (!cancelled) setError(formatError(reason));
      } finally {
        if (!cancelled && foreground) setLoading(false);
      }
    }, 5000, delay);
    return () => {
      cancelled = true;
      poll.current?.stop();
      poll.current = undefined;
    };
  }, [active, load, formatError, search, initialDelayMs]);

  return { error, loading, refresh, snapshot };
}
