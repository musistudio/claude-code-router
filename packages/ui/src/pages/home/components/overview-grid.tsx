import { Button } from "@/components/ui/button";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { GripHorizontal, MoveDiagonal2 } from "lucide-react";
import type { OverviewWidgetSize } from "@miwu/core/contracts/app";
import {
  isOverviewBalance, moveOverviewItem, overviewMinimumSize, OVERVIEW_CHART_TYPES, type OverviewItem
} from "@miwu/core/contracts/overview";
import { useAppText } from "../shared/i18n";

export type SaveOverviewLayout = (items: OverviewItem[], setError: (message: string) => void) => Promise<boolean>;
type Action = "move" | "resize";
type Gesture = {
  action: Action;
  pointer: number;
  index: number;
  original: string;
  x: number;
  y: number;
  column: number;
  row: number;
  scroller: Element;
  scrollTop: number;
};
type Preview = { index: number; target: number; size: OverviewWidgetSize; x: number; y: number };

function scrollParent(board: HTMLElement) {
  for (let node = board.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement ?? document.documentElement;
}

function resize(item: OverviewItem, dx: number, dy: number): OverviewWidgetSize {
  const [w, h] = item.size.split(":").map(Number);
  const limit = (value: number) => Math.min(4, Math.max(overviewMinimumSize(item), value));
  return (limit(w + dx) + ":" + limit(h + dy)) as OverviewWidgetSize;
}

export function OverviewGrid({ items, onSave, children }: {
  items: OverviewItem[];
  onSave?: SaveOverviewLayout;
  children: (item: OverviewItem) => ReactNode;
}) {
  const t = useAppText();
  const grid = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>();
  const [preview, setPreview] = useState<Preview>();
  const [pending, setPending] = useState<OverviewItem[]>();
  const [error, setError] = useState("");
  const staleMessage = t("Layout changed during the drag. Try again.");
  const snapshot = useMemo(() => JSON.stringify(items), [items]);
  // Pointer movement only changes the grid geometry. Keep expensive chart
  // trees stable until the configuration or the underlying data changes.
  const display = pending ?? items;
  const content = useMemo(() => display.map(item => item.enabled ? children(item) : null), [display, children]);

  function cancel() {
    gesture.current = undefined;
    setPreview(undefined);
  }

  useEffect(() => {
    if (gesture.current && gesture.current.original !== snapshot) {
      cancel();
      setError(staleMessage);
    }
  }, [snapshot, staleMessage]);

  async function commit(next: OverviewItem[]) {
    if (!onSave || pending || snapshot === JSON.stringify(next)) return;
    setPending(next);
    setError("");
    try {
      await onSave(next, setError);
    } finally {
      setPending(undefined);
    }
  }

  function start(event: PointerEvent<HTMLButtonElement>, index: number, action: Action) {
    const board = grid.current;
    if (!board || pending || gesture.current || event.button !== 0 || !event.isPrimary) return;
    const scroller = scrollParent(board);
    const style = getComputedStyle(board);
    gesture.current = {
      pointer: event.pointerId, action, index, original: snapshot, x: event.clientX, y: event.clientY,
      column: (board.clientWidth + parseFloat(style.columnGap)) / 4,
      row: parseFloat(style.gridAutoRows) + parseFloat(style.rowGap),
      scroller, scrollTop: scroller.scrollTop
    };
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    setError("");
  }

  function project(drag: Gesture, x: number, y: number): Preview {
    const { index, action } = drag;
    const item = items[index];
    const result = { index, target: index, size: item.size, x, y };
    if (action === "resize") {
      const dx = Math.round((x - drag.x) / drag.column);
      const dy = Math.round((y - drag.y + drag.scroller.scrollTop - drag.scrollTop) / drag.row);
      result.size = resize(item, dx, dy);
    } else {
      const tile = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-overview-item-id]");
      if (tile && tile.parentElement === grid.current) result.target = Number(tile.dataset.index);
    }
    return result;
  }

  // Keep the destination under the pointer stable until drop, including when
  // scrolling a tall board to reach tiles outside the viewport.
  useEffect(() => {
    const drag = gesture.current;
    if (!drag || !preview) return;
    const { x, y } = preview;
    const { scroller } = drag;
    let frame = 0;
    function scroll() {
      if (!drag || gesture.current !== drag) return;
      const bounds = scroller.getBoundingClientRect();
      const top = Math.max(0, bounds.top);
      const bottom = Math.min(window.innerHeight, bounds.bottom);
      const speed = y < top + 44 ? -14 : y > bottom - 44 ? 14 : 0;
      if (!speed) return;
      const previous = scroller.scrollTop;
      scroller.scrollTop += speed;
      if (scroller.scrollTop === previous) return;
      setPreview(project(drag, x, y));
      frame = requestAnimationFrame(scroll);
    }
    frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  }, [preview?.x, preview?.y, snapshot]);

  function track(event: PointerEvent<HTMLDivElement>, finish: boolean) {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.pointer || drag.original !== snapshot) return;
    const next = project(drag, event.clientX, event.clientY);
    if (!finish) {
      setPreview(next);
      return;
    }
    cancel();
    if (drag.action === "move") void commit(moveOverviewItem(items, next.index, next.target));
    else void commit(items.map((item, i) => i === next.index ? { ...item, size: next.size } : item));
  }

  function key(event: KeyboardEvent<HTMLButtonElement>, index: number, action: Action) {
    if (event.key === "Escape") return cancel();
    if (gesture.current || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const step = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
    if (action === "move") {
      const target = items.findIndex((item, i) => i > index && item.enabled);
      const previous = items.slice(0, index).findLastIndex(item => item.enabled);
      const to = step > 0 ? target : previous;
      if (to !== -1) void commit(moveOverviewItem(items, index, to));
    } else {
      const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
      const size = resize(items[index], horizontal ? step : 0, horizontal ? 0 : step);
      void commit(items.map((item, i) => i === index ? { ...item, size } : item));
    }
  }

  const drag = gesture.current;
  const active = drag && preview && drag.original === snapshot ? items[drag.index] : undefined;
  const title = active && (isOverviewBalance(active) ? t("Account Balance") : t(OVERVIEW_CHART_TYPES.find(def => def.type === active.type)!.title));
  return <>
    {error && <p role="alert" className="mb-2 text-xs text-destructive">{error}</p>}
    <div className="oa-board" data-overview-widget-grid ref={grid} aria-busy={!!pending}
      onPointerMove={event => track(event, false)} onPointerUp={event => track(event, true)}
      onLostPointerCapture={cancel} onPointerCancel={cancel}>
      {display.map((item, i) => {
        if (!item.enabled) return null;
        const source = item === active;
        const target = active && !source && i === preview?.target;
        const size = source && preview ? preview.size : item.size;
        const [width, height] = size.split(":");
        return <div key={item.id} className="oa-widget" data-theme-instance={item.id} data-overview-item-id={item.id} data-index={i}
          data-overview-chart-id={isOverviewBalance(item) ? undefined : item.id} data-variant={item.variant}
          data-drag={source ? drag?.action : undefined} data-drop={target ? (i < preview.index ? "before" : "after") : undefined}
          data-size={size} style={{ gridColumnEnd: "span " + width, gridRowEnd: "span " + height }}>
          {content[i]}
          {onSave && (["move", "resize"] as const).map(action => {
            const label = t(action === "move" ? "Drag to move" : "Resize widget size");
            return <Button unstyled key={action} type="button" className="oa-handle" data-handle={action}
              disabled={!!pending} aria-label={label + " · " + item.id} title={label}
              aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Escape"
              onPointerDown={event => start(event, i, action)} onKeyDown={event => key(event, i, action)}>
              {action === "move" ? <GripHorizontal size={17} /> : <MoveDiagonal2 size={15} />}
            </Button>;
          })}
        </div>;
      })}
    </div>
    {active && preview && createPortal(<div className="oa-drag-label" style={{ left: preview.x, top: preview.y }}>
      {title} · {drag?.action === "move" ? "#" + (preview.target + 1) : preview.size.replace(":", " × ")}
    </div>, document.body)}
  </>;
}
