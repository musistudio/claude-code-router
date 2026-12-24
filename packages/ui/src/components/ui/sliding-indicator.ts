import * as React from "react";

export type SlidingIndicatorStyle = {
  height: number;
  left: number;
  ready: boolean;
  top: number;
  width: number;
};

const useClientLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/**
 * Measures the active element inside a relative container and produces pure GPU
 * translate3d coordinates for an interruptible sliding highlight pill.
 * Initial mount snaps immediately (no fly-in from 0,0); subsequent changes glide smoothly.
 */
export function useSlidingIndicator(
  containerRef: React.RefObject<HTMLElement | null>,
  activeSelector: string,
  activeKey: string | number | boolean | undefined
) {
  const [rect, setRect] = React.useState<SlidingIndicatorStyle>({
    height: 0,
    left: 0,
    ready: false,
    top: 0,
    width: 0
  });
  const [animate, setAnimate] = React.useState(false);
  const hasMeasuredRef = React.useRef(false);

  const measure = React.useCallback((allowAnimate: boolean) => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const activeEl = container.querySelector<HTMLElement>(activeSelector);
    if (!activeEl) {
      setRect((current) => (current.ready ? { ...current, ready: false } : current));
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    if (activeRect.width <= 0 || activeRect.height <= 0) {
      return;
    }

    const left = Math.round((activeRect.left - containerRect.left + container.scrollLeft) * 2) / 2;
    const top = Math.round((activeRect.top - containerRect.top + container.scrollTop) * 2) / 2;
    const width = Math.round(activeRect.width * 2) / 2;
    const height = Math.round(activeRect.height * 2) / 2;

    if (hasMeasuredRef.current && allowAnimate) {
      setAnimate(true);
    }
    hasMeasuredRef.current = true;

    setRect((current) => {
      if (
        current.ready &&
        current.left === left &&
        current.top === top &&
        current.width === width &&
        current.height === height
      ) {
        return current;
      }
      return { height, left, ready: true, top, width };
    });
  }, [activeSelector, containerRef]);

  useClientLayoutEffect(() => {
    measure(true);
  }, [activeKey, measure]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      // Layout/viewport resize should keep pill aligned without laggy drift.
      setAnimate(false);
      measure(false);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, measure]);

  const indicatorStyle: React.CSSProperties | undefined = rect.ready
    ? {
        height: `${rect.height}px`,
        transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
        width: `${rect.width}px`
      }
    : undefined;

  return {
    animate,
    indicatorStyle,
    ready: rect.ready
  };
}
