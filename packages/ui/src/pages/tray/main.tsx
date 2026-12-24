import { createRoot } from "react-dom/client";
import { TrayI18nProvider } from "./shared";
import { TrayApp } from "./TrayApp";

createRoot(document.getElementById("root") as HTMLElement).render(
  <TrayI18nProvider>
    <TrayApp />
  </TrayI18nProvider>
);
