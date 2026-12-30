import { useCallback, useRef, useState, type SetStateAction } from "react";
import { preserveEqualPollingSnapshot } from "./polling";

// Returning the previous value *inside* a React updater can still leave that
// updater and its captured response queued until the next render. A stationary
// dashboard may not render for hours. Compare before dispatching instead.
export function usePolledState<T>(initial: T, reconcile: (current: T, next: T) => T = preserveEqualPollingSnapshot) {
  const [value, setValue] = useState(initial);
  const latest = useRef(initial);
  const publish = useCallback((input: SetStateAction<T>) => {
    const current = latest.current;
    const next = typeof input === "function" ? (input as (state: T) => T)(current) : input;
    const result = reconcile(current, next);
    if (Object.is(result, current)) return;
    latest.current = result;
    setValue(result);
  }, [reconcile]);
  return [value, publish] as const;
}
