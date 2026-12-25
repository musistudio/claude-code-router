import { interaction } from "@/motion/tokens";
import { useEffect, useRef } from "react";

const rowSelector = '[data-sliding-item="true"]';

// Bridge only gaps between two rows, leaving headings and outer padding unlit.
function rowAt(nav: HTMLElement, target: Element, x: number, y: number) {
  const direct = target.closest<HTMLElement>(rowSelector);
  if (direct) return direct;
  const horizontal = getComputedStyle(nav).flexDirection === "row";
  const position = horizontal ? x : y;
  let before: HTMLElement | null = null;
  let distance = Infinity;
  for (const row of nav.querySelectorAll<HTMLElement>(rowSelector)) {
    const { left, right, top, bottom } = row.getBoundingClientRect();
    if (horizontal ? y < top || y > bottom : x < left || x > right) continue;
    const start = horizontal ? left : top;
    const end = horizontal ? right : bottom;
    if (end <= position) {
      before = row;
      distance = position - end;
    } else if (before && start >= position) {
      const next = start - position;
      if (Math.min(distance, next) > interaction.hoverBridgePx) return null;
      return distance <= next ? before : row;
    }
  }
  return null;
}

export function SidebarHighlight() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const layer = ref.current!;
    const nav = layer.parentElement!;
    let current: HTMLElement | null = null;
    let pointer: { x: number; y: number } | null = null;

    function show(row: HTMLElement | null, remeasure = false) {
      if (!remeasure && row === current) return;
      layer.toggleAttribute("data-moving", !!current && !!row && current !== row);
      current = row;
      layer.style.opacity = row && !row.hasAttribute("aria-current") ? "1" : "0";
      if (!row) return;

      const box = nav.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      const x = rect.left - box.left + nav.scrollLeft;
      const y = rect.top - box.top + nav.scrollTop;
      layer.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      layer.style.width = `${rect.width}px`;
      layer.style.height = `${rect.height}px`;
    }

    function leave() {
      pointer = null;
      show(null);
    }

    function move(event: PointerEvent) {
      if (event.pointerType !== "mouse") return leave();
      const { clientX: x, clientY: y } = event;
      pointer = { x, y };
      show(rowAt(nav, event.target as Element, x, y));
    }

    function refresh() {
      if (!pointer) return;
      const { x, y } = pointer;
      const target = document.elementFromPoint(x, y);
      show(target && nav.contains(target) ? rowAt(nav, target, x, y) : null, true);
    }

    const resize = new ResizeObserver(refresh);
    resize.observe(nav);
    const changes = new MutationObserver(refresh);
    changes.observe(nav, { subtree: true, childList: true, attributeFilter: ["aria-current", "aria-hidden"] });
    nav.addEventListener("pointermove", move);
    nav.addEventListener("pointerleave", leave);
    nav.addEventListener("pointercancel", leave);
    nav.addEventListener("scroll", refresh);
    return () => {
      resize.disconnect();
      changes.disconnect();
      nav.removeEventListener("pointermove", move);
      nav.removeEventListener("pointerleave", leave);
      nav.removeEventListener("pointercancel", leave);
      nav.removeEventListener("scroll", refresh);
    };
  }, []);

  return <span aria-hidden="true" className="ui-sliding-pill sidebar-highlight rounded-[8px]" ref={ref} />;
}
