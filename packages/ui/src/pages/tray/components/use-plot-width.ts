import { useEffect, useState } from "react";

// A chart may mount after its empty state has already been rendered.
export function usePlotWidth(ref: { current: Element | null }, visible = true) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!visible || !element) return;
    const update = (value: number) => { if (value > 0) setWidth(value); };
    update(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) update(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, visible]);
  return width;
}
