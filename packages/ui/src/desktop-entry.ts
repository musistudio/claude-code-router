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
  // Start IPC alongside module evaluation, after submitting the first SVG frame.
  const miwu = window.miwu;
  if (document.querySelector("[data-desktop-launch]") && miwu?.getConfig) {
    const startup: NonNullable<Window["desktopStartup"]> = { config: miwu.getConfig() };
    window.desktopStartup = startup;
    void startup.config.then(config => {
      if (config.Providers.length && miwu.pollUsageStats) {
        startup.usage = miwu.pollUsageStats("24h", {}).catch(() => undefined);
      }
    }).catch(() => {
      // App handles configuration errors through the same promise.
    });
  }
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
