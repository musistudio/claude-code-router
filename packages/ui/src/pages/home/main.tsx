import { createRoot } from "react-dom/client";
import App from "./App";
import { DesktopLaunch } from "./components/desktop-launch";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Root element not found");
}

const animateLaunch = window.miwu?.onWindowVisibilityChanged &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

createRoot(container).render(
  <>
    <App />
    {animateLaunch && <DesktopLaunch />}
  </>
);
