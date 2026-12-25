import { createRoot } from "react-dom/client";
import { applyTrayThemePreference, TrayI18nProvider } from "./shared";
import { TrayApp } from "./TrayApp";

function bootstrapTrayDocument(): void {
  document.body.classList.add("tray-window");
  try {
    const params = new URLSearchParams(window.location.search);
    const platform = params.get("platform")?.trim();
    if (platform) {
      document.body.dataset.platform = platform;
    }
    const glass = params.get("glass")?.trim();
    if (glass) {
      document.body.dataset.glass = glass;
    }
    const theme = params.get("theme");
    if (theme === "light" || theme === "dark") {
      applyTrayThemePreference(theme);
    }
  } catch {
    // Ignore invalid URL environments.
  }
}

bootstrapTrayDocument();

createRoot(document.getElementById("root") as HTMLElement).render(
  <TrayI18nProvider>
    <TrayApp />
  </TrayI18nProvider>
);
