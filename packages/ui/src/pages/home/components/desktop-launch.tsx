import { useLayoutEffect, useRef, useState } from "react";
import mark from "../../../../../../brand/miwu/mark.svg";

export function DesktopLaunch() {
  const [finished, setFinished] = useState(false);
  const curtain = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const eye = useRef<SVGLineElement>(null);

  useLayoutEffect(() => {
    const background = curtain.current;
    const cat = head.current;
    const lid = eye.current;
    if (!background || !cat || !lid) return;

    const finish = () => setFinished(true);
    let started = false;
    let reveal: Animation | undefined;
    let flight: Animation | undefined;
    let blink: Animation | undefined;
    let wordmark: Animation | undefined;

    function dock() {
      if (!cat || !background || !lid) return;
      // The studio theme puts the logo in the title bar instead of the sidebar.
      const logo = Array.from(document.querySelectorAll<HTMLImageElement>("[data-ui-page-title] img, #primary-sidebar > div > img"))
        .find(image => image.checkVisibility({ opacityProperty: true }) && image.getBoundingClientRect().width > 0);
      const from = cat.getBoundingClientRect();
      const rect = logo?.getBoundingClientRect();
      // The 156 × 117 mark is centred at (80, 58.5) in the full wordmark.
      const height = rect?.height || 24;
      const x = (rect?.left ?? 16) + height * 80 / 117;
      const y = (rect?.top ?? 52) + height / 2;
      const target = `translate(${x - from.left - from.width / 2}px, ${y - from.top - from.height / 2}px) scale(${height / from.height})`;
      const timing = { duration: 740, easing: "cubic-bezier(.45,0,.16,1)", fill: "forwards" } as const;
      wordmark = logo?.animate([
        { opacity: 0 }, { opacity: 0, offset: .85 }, { opacity: 1 }
      ], timing);
      // Reveal the original cutout once the second wink matches the artwork.
      lid.ownerSVGElement?.setAttribute("display", "none");
      flight = cat.animate([{ transform: "none" }, { transform: target }], timing);
      reveal = background.animate([{ opacity: 1 }, { opacity: 1, offset: .23 }, { opacity: 0 }], timing);
      flight.onfinish = finish;
    }

    const unsubscribe = window.miwu?.onWindowVisibilityChanged?.(visible => {
      if (!visible || started) return;
      started = true;
      const open = "rotate(0deg)";
      const wink = "rotate(54deg)";
      blink = lid.animate([
        { transform: open }, { transform: open, offset: .24 },
        { transform: wink, offset: .34 }, { transform: wink, offset: .42 },
        { transform: open, offset: .55 }, { transform: open, offset: .68 },
        { transform: wink, offset: .79 }, { transform: wink }
      ], { duration: 920, easing: "linear", fill: "forwards" });
      blink.onfinish = dock;
    });

    return () => {
      unsubscribe?.();
      blink?.cancel();
      flight?.cancel();
      reveal?.cancel();
      wordmark?.cancel();
    };
  }, [finished]);

  if (finished) return null;
  return (
    <div aria-hidden="true" className="fixed inset-0 z-[9999] grid place-items-center" onPointerDown={() => setFinished(true)}>
      <div ref={curtain} className="absolute inset-0 bg-sidebar" />
      <div ref={head} className="relative aspect-[4/3] w-[min(34vmin,320px)] text-[#161616] dark:text-[#e9e9e9]">
        <img className="absolute inset-0 size-full dark:invert" src={mark} alt="" draggable={false} />
        <svg className="absolute inset-0" viewBox="2 0 156 117">
          <circle cx="98.55" cy="55.6" r="12" fill="currentColor" />
          <line ref={eye} x1="98.55" x2="98.55" y1="50.6" y2="60.6" stroke="var(--sidebar)"
            strokeWidth="7.2" strokeLinecap="round" style={{ transformBox: "fill-box", transformOrigin: "center" }} />
        </svg>
      </div>
    </div>
  );
}
