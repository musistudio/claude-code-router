import { cubicBezier } from "motion";

const takeoff = 654;
const landing = 1152;
const duration = 1320;
// Keep the SVG and wordmark on the same timeline, with an 800 ms launch budget.
const playbackRate = duration / 800;
const leapEase = cubicBezier(.32, .01, .29, 1);

// The two ear tips are the only moving points on the outline of brand/miwu/mark.svg.
function outline(left: number, right: number) {
  return `M80 21Q88 21 95 23
    C106 13 ${117 + right * .48} ${3 + right * .74} ${123 + right * .5} ${3 + right * .82}
    C${131 + right * .49} ${3 + right * .89} 137 34 133 52
    C147 50 153 55 153 62Q153 66 150 69C157 73 155 83 147 85C153 96 142 103 128 96
    C117 108 98 114 80 114C62 114 43 108 32 96C18 103 7 96 13 85C5 83 3 73 10 69Q7 66 7 62C7 55 13 50 27 52
    C23 34 ${29 - left * .49} ${3 + left * .89} ${37 - left * .5} ${3 + left * .82}
    C${43 - left * .48} ${3 + left * .74} 54 13 65 23Q72 21 80 21Z`;
}

function pose(time: number) {
  const progress = (start: number, end: number) => Math.min(1, Math.max(0, (time - start) / (end - start)));
  const smooth = (start: number, end: number) => {
    const t = progress(start, end);
    return t * t * (3 - 2 * t);
  };
  const pulse = (start: number, peak: number, end: number) => smooth(start, peak) * (1 - smooth(peak, end));
  const listen = pulse(55, 302, 602);
  const look = pulse(385, 540, 970);
  const crouch = pulse(512, takeoff, 775);
  const lift = pulse(652, 789, 1030);
  const bounce = pulse(1110, 1165, 1224) - .45 * pulse(1210, 1252, duration);
  return {
    leftEar: 15 * pulse(0, 95, 190) - 4 * pulse(155, 213, 282) + 6 * pulse(540, 650, 820),
    rightEar: 6 * pulse(134, 220, 329) + 10 * pulse(545, 660, 802) - 3 * pulse(740, 812, 940),
    gazeX: -4.8 * look,
    gazeY: -3.8 * look + 1.7 * crouch,
    blink: pulse(203, 262, 370),
    wink: smooth(462, 567),
    whiskers: 6 * pulse(190, 310, 455) - 6 * crouch + 5 * lift,
    tilt: -7.5 * listen + 3.3 * crouch - 10.5 * lift + 2.8 * pulse(905, 1050, 1150),
    x: -2.5 * listen + 6 * crouch,
    y: -4.7 * listen + 8 * crouch,
    scaleX: 1 + .07 * crouch - .06 * lift + .125 * bounce,
    scaleY: 1 - .14 * crouch + .09 * lift - .17 * bounce,
    bounce,
    flight: leapEase(progress(takeoff, landing)),
    reveal: smooth(761, 1130)
  };
}

function locateLogo(time: number) {
  // Studio moves the wordmark into the title bar and hides it on narrow windows.
  const logo = Array.from(document.querySelectorAll<HTMLImageElement>("[data-ui-page-title] img, #primary-sidebar > div > img"))
    .find(image => image.checkVisibility({ opacityProperty: true }) && image.getBoundingClientRect().width > 0);
  const rect = logo?.getBoundingClientRect();
  const height = rect?.height || 24;
  const top = rect?.top ?? 52;
  // Clip the static cat out of the 462 × 117 wordmark until the animated one settles.
  const letters = logo?.animate([
    { clipPath: "inset(0 0 0 35%)", opacity: 0, translate: "6px 0" },
    { clipPath: "inset(0 0 0 35%)", opacity: 1, translate: "0 0" }
  ], { delay: (1030 - time) / playbackRate, duration: 250 / playbackRate, easing: "ease-in-out", fill: "both" });
  return {
    x: (rect?.left ?? 16) + height * 80 / 117 - window.innerWidth / 2,
    y: top + height / 2 - window.innerHeight / 2,
    height,
    // Lower the arc for a title-bar destination so the ears stay in the window.
    arc: Math.min(window.innerHeight * .163, window.innerHeight * .115 + top * .8),
    letters
  };
}

// Called by the small, synchronous bridge before the home ESM bundle executes.
export function startDesktopLaunch() {
  const layer = document.getElementById("miwu-launch");
  if (!layer) return;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (!window.miwu?.onWindowVisibilityChanged || motion.matches) {
    layer.remove();
    return;
  }

  const background = layer.querySelector("div")!;
  const cat = layer.querySelector("svg")!;
  const shape = document.getElementById("miwu-launch-shape")!;
  const features = document.getElementById("miwu-launch-face")!;
  const lid = document.getElementById("miwu-launch-eye")!;
  const hairs = document.getElementById("miwu-launch-whiskers")!;
  const root = document.getElementById("root")!;
  shape.setAttribute("d", outline(0, 0));
  layer.hidden = false;
  layer.dataset.desktopLaunch = "";
  let start: number;
  let unit: number;
  let frame = 0;
  let target: ReturnType<typeof locateLogo> | undefined;

  const mounted = new MutationObserver(() => {
    mounted.disconnect();
    start = performance.now() - takeoff / playbackRate;
    frame = requestAnimationFrame(draw);
  });

  function finish() {
    mounted.disconnect();
    cancelAnimationFrame(frame);
    target?.letters?.cancel();
    layer?.remove();
    unsubscribe();
    motion.removeEventListener("change", finish);
  }

  const draw = (now: number) => {
    // A slow module load can delay the destination. Hold the crouch until
    // the sidebar mounts, then play the original flight without skipping it.
    const elapsed = (now - start) * playbackRate;
    if (!root.firstElementChild && elapsed >= takeoff) {
      mounted.observe(root, { childList: true });
      return;
    }
    const time = Math.max(0, elapsed);
    if (time >= duration) return finish();
    if (time >= takeoff) target ??= locateLogo(time);
    const p = pose(time);
    shape.setAttribute("d", outline(p.leftEar, p.rightEar));
    hairs.setAttribute("transform", `rotate(${p.whiskers} 46 72)`);
    features.setAttribute("transform", `translate(${p.gazeX} ${p.gazeY})`);
    const gap = 6.4 * p.blink;
    const half = (5 + .55 * p.wink) * (1 - p.blink);
    lid.setAttribute("d", `M${-gap} ${-half} Q0 ${3 * p.blink} ${gap} ${half}`);
    lid.setAttribute("stroke-width", String(7.2 - 1.8 * p.blink));
    lid.setAttribute("transform", `translate(98.55 55.6) rotate(${54 * p.wink})`);

    const flight = p.flight;
    const arc = 4 * flight * (1 - flight) * (target?.arc ?? 0);
    const x = p.x * unit + flight * (target?.x ?? 0);
    const y = p.y * unit + flight * (target?.y ?? 0) - arc + 1.9 * p.bounce;
    const scale = target ? 1 + (target.height / (117 * unit) - 1) * flight : 1;
    cat.style.transform = `translate(${x}px, ${y}px) rotate(${p.tilt}deg) scale(${scale * p.scaleX}, ${scale * p.scaleY})`;
    background.style.opacity = String(1 - p.reveal);
    if (target && !target.letters) cat.style.opacity = String(1 - flight);
    frame = requestAnimationFrame(draw);
  };
  layer.addEventListener("pointerdown", finish, { once: true });
  motion.addEventListener("change", finish);
  const unsubscribe = window.miwu.onWindowVisibilityChanged(visible => {
    if (!visible || frame) return;
    unit = cat.getBoundingClientRect().width / 156;
    start = performance.now();
    frame = requestAnimationFrame(draw);
  });
}
