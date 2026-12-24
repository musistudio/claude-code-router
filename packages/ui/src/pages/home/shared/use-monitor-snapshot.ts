import { startTransition, useCallback, useEffect, useRef, useState } from "react";
import { preserveEqualViewSnapshot, startVisiblePolling } from "./polling";

export function useMonitorSnapshot<T extends { generatedAt: string }>(
  active: boolean,
  load: () => Promise<T>,
  initial: T,
  formatError: (error: unknown) => string,
  search?: string
) {
  const [snapshot, setSnapshot] = useState(initial);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const previousSearch = useRef(search);
  const poll = useRef<ReturnType<typeof startVisiblePolling>>();
  const refresh = useCallback(() => poll.current?.refresh(), []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const delay = search && search !== previousSearch.current ? 160 : 0;
    previousSearch.current = search;
    poll.current = startVisiblePolling(async (foreground) => {
      if (foreground) setLoading(true);
      try {
        const next = await load();
        if (cancelled) return;
        startTransition(() => {
          setSnapshot((current) => preserveEqualViewSnapshot(current, next));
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
  }, [active, load, formatError, search]);

  return { error, loading, refresh, snapshot };
}
