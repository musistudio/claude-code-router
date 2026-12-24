import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const overscan = 6;

// The scroll container owns the header. Padding on the rows preserves the
// full scroll range without creating a DOM element per model.
export function useWindowedRows(itemCount: number, rowHeight: number, search: string, columns = 1) {
  const listRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ first: 0, count: 16 });
  const measure = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const first = Math.floor(list.scrollTop / rowHeight);
    const count = Math.ceil(list.clientHeight / rowHeight) + 1;
    setViewport((prev) => prev.first === first && prev.count === count ? prev : { first, count });
  }, [rowHeight]);

  useClientLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [measure]);
  useClientLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
    measure();
  }, [search, columns, measure]);

  const rowCount = Math.ceil(itemCount / columns);
  const start = Math.max(0, Math.min(viewport.first, rowCount - viewport.count) - overscan);
  const end = Math.min(rowCount, viewport.first + viewport.count + overscan);
  return {
    listRef,
    onScroll: measure,
    start: start * columns,
    end: end * columns,
    padding: { paddingTop: start * rowHeight, paddingBottom: (rowCount - end) * rowHeight }
  };
}
