import { startDesktopLaunch } from "./pages/home/components/desktop-launch";

// Chromium fetches the home module via modulepreload. Keep React evaluation
// off the first animation frame without delaying reduced-motion launches.
document.body.dataset.desktop = "";

if (location.hash === "#resume") document.getElementById("miwu-launch")?.remove();
else startDesktopLaunch();

const home = new URL("./home/main.js", (document.currentScript as HTMLScriptElement).src);
let started = false;
let unsubscribe: (() => void) | undefined;
let fallback: number | undefined;

function mountHome() {
  if (started) return;
  started = true;
  window.clearTimeout(fallback);
  unsubscribe?.();
  void import(home.href);
}

if (!document.querySelector("[data-desktop-launch]") || !window.miwu?.onWindowVisibilityChanged) {
  mountHome();
} else {
  // The animation registered its visibility callback first. Run the module in
  // the next task so the browser can submit the SVG before executing React.
  fallback = window.setTimeout(mountHome, 350);
  unsubscribe = window.miwu.onWindowVisibilityChanged(visible => {
    if (visible) requestAnimationFrame(() => window.setTimeout(mountHome, 0));
  });
}
