import { motionMs } from "@/motion/tokens";
import * as React from "react";

export type FloatingPlacement = "above" | "below";

export type FloatingLayout = {
  left: number;
  maxHeight: number;
  offset: number;
  placement: FloatingPlacement;
  width: number;
};

const defaultViewportMargin = 10;
const defaultGap = 6;
const defaultPreferredHeight = 280;
const defaultMinFlipHeight = 160;

export function computeFloatingLayout(
  anchorRect: DOMRect,
  options?: {
    gap?: number;
    maxWidth?: number;
    minWidth?: number;
    preferredHeight?: number;
    viewportMargin?: number;
  }
): FloatingLayout {
  const viewportWidth = typeof window === "undefined" ? 1280 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 800 : window.innerHeight;
  const margin = options?.viewportMargin ?? defaultViewportMargin;
  const gap = options?.gap ?? defaultGap;
  const preferredHeight = options?.preferredHeight ?? defaultPreferredHeight;

  const availableBelow = Math.max(0, viewportHeight - anchorRect.bottom - gap - margin);
  const availableAbove = Math.max(0, anchorRect.top - gap - margin);
  const placement: FloatingPlacement =
    availableBelow < defaultMinFlipHeight && availableAbove > availableBelow ? "above" : "below";

  const availableVertical = placement === "above" ? availableAbove : availableBelow;
  const maxHeight = Math.max(120, Math.min(preferredHeight, Math.floor(availableVertical)));

  const minWidth = options?.minWidth ?? Math.round(anchorRect.width);
  const maxWidth = Math.min(
    options?.maxWidth ?? Math.max(minWidth, 360),
    Math.max(160, viewportWidth - margin * 2)
  );
  const width = Math.max(Math.min(Math.round(anchorRect.width), maxWidth), Math.min(minWidth, maxWidth));

  const clampedLeft = Math.min(
    Math.max(margin, Math.round(anchorRect.left)),
    Math.max(margin, viewportWidth - width - margin)
  );
  const offset = placement === "above"
    ? Math.max(margin, Math.round(viewportHeight - anchorRect.top + gap))
    : Math.max(margin, Math.round(anchorRect.bottom + gap));

  return {
    left: clampedLeft,
    maxHeight,
    offset,
    placement,
    width
  };
}

export type FloatingPresencePhase = "ending" | "open" | "starting";

/**
 * Pure CSS transition presence hook paired with native CSS @starting-style:
 * mounts immediately with 0ms JS delay on open, and allows the
 * [data-ending-style] exit transition before unmount.
 */
export function useFloatingPresence(open: boolean, exitDurationMs: number = motionMs.feedback) {
  const [mounted, setMounted] = React.useState(open);
  const [ending, setEnding] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setMounted(true);
      setEnding(false);
      return;
    }

    if (!mounted) {
      return;
    }

    if (!exitDurationMs) {
      setMounted(false);
      setEnding(false);
      return;
    }
    setEnding(true);
    const timer = window.setTimeout(() => {
      setMounted(false);
      setEnding(false);
    }, exitDurationMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitDurationMs]);

  return {
    ending,
    mounted,
    starting: false
  };
}
