import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function wireCurve(x: number, y: number, endX: number, endY: number) {
  const dx = (endX - x) * 0.52;
  return `M ${x} ${y} C ${x + dx} ${y}, ${endX - dx} ${endY}, ${endX} ${endY}`;
}

// Pointer capture lets a wire cross empty space and keeps the origin stable
// while the user scrolls to providers outside the viewport.
export function useRouteWire<T>(scrollRef: RefObject<HTMLDivElement>, resolve: (a: T, b: T) => (() => void) | undefined) {
  const preview = useRef<SVGPathElement>(null);
  const [origin, setOrigin] = useState<T>();
  const [over, setOver] = useState<string>();
  const cancel = useRef<() => void>();
  const swallowClick = useRef(false);
  const ports = new Map<string, T>();
  // Starting a drag can reveal additional drop targets, such as unmounted tools.
  const livePorts = useRef(ports);
  useClientLayoutEffect(() => { livePorts.current = ports; });

  useEffect(() => {
    const abort = () => cancel.current?.();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && cancel.current) {
        event.stopPropagation();
        abort();
      }
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", abort);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", abort);
      abort();
    };
  }, []);

  function start(event: PointerEvent<HTMLElement>, from: T) {
    if (!event.isPrimary || event.button !== 0 || cancel.current) return;
    const el = event.currentTarget;
    const path = preview.current;
    const frame = scrollRef.current;
    if (!path || !frame) return;
    const { pointerId, clientX, clientY } = event;
    let x = clientX, y = clientY;
    let dragging = false;
    let animation = 0;
    const hit = () => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-wire-port]");

    function paint() {
      if (!path?.ownerSVGElement || !frame || !el.isConnected) return;
      const viewport = frame.getBoundingClientRect();
      const dy = y < viewport.top + 34 ? -10 : y > viewport.bottom - 28 ? 10 : 0;
      const dx = x < viewport.left + 20 ? -8 : x > viewport.right - 20 ? 8 : 0;
      if (dy || dx) frame.scrollBy(dx, dy);
      const target = hit();
      const to = livePorts.current.get(target?.dataset.wirePort ?? "");
      const allowed = to && resolve(from, to);
      setOver(allowed ? target?.dataset.wirePort : undefined);
      const box = path.ownerSVGElement.getBoundingClientRect();
      const a = el.getBoundingClientRect();
      const b = allowed ? target?.getBoundingClientRect() : undefined;
      const forward = x >= a.left + a.width / 2;
      const x0 = forward ? a.right : a.left;
      const x1 = b ? (forward ? b.left : b.right) : x;
      path.setAttribute("d", wireCurve(x0 - box.left, a.top + a.height / 2 - box.top,
        x1 - box.left, (b ? b.top + b.height / 2 : y) - box.top));
      if (dy || dx) animation = requestAnimationFrame(paint);
    }

    function move(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!dragging) {
        if (Math.hypot(x - clientX, y - clientY) < 5) return;
        dragging = true;
        swallowClick.current = true;
        setOrigin(from);
        el.setPointerCapture(pointerId);
      }
      cancelAnimationFrame(animation);
      animation = requestAnimationFrame(paint);
    }

    function cleanup() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cleanup);
      cancel.current = undefined;
      cancelAnimationFrame(animation);
      if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
      path?.removeAttribute("d");
      setOrigin(undefined);
      setOver(undefined);
    }

    function finish(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      const to = dragging && el.isConnected ? livePorts.current.get(hit()?.dataset.wirePort ?? "") : undefined;
      cleanup();
      if (to) resolve(from, to)?.();
    }
    cancel.current = cleanup;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cleanup);
  }

  function port(id: string, item: T, draggable = true) {
    ports.set(id, item);
    const ready = !!origin && !!resolve(origin, item);
    return {
      "data-wire-port": id,
      "data-wire-ready": ready || undefined,
      "data-wire-over": ready && over === id || undefined,
      onPointerDown: draggable ? (event: PointerEvent<HTMLElement>) => start(event, item) : undefined
    };
  }

  return {
    port, origin, preview,
    onPointerDownCapture() { swallowClick.current = false; },
    onClickCapture(event: React.MouseEvent) {
      if (swallowClick.current && event.detail) {
        event.preventDefault();
        event.stopPropagation();
      }
      swallowClick.current = false;
    }
  };
}
