import { expect, test } from "@playwright/test";
import path from "node:path";

test("Electron entry submits the launch SVG before evaluating home, with motion and fallback paths", async ({ page }) => {
  const renderer = path.resolve("packages/electron/dist/renderer");
  const origin = "http://desktop.test";
  await page.route(origin + "/**", route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/assets/home/main.js") {
      return route.fulfill({ contentType: "text/javascript", body: `
        const root = document.getElementById("root");
        root.dataset.prefetched = window.initialPoll ?? "none";
        root.dataset.launched = String(Boolean(document.querySelector("[data-desktop-launch] svg")?.style.transform));
        root.appendChild(document.createElement("main"));
      ` });
    }
    if (["/pages/home/index.html", "/assets/main.css", "/assets/desktop-entry.js"].includes(pathname)) {
      return route.fulfill({ path: path.join(renderer, pathname) });
    }
    return route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(window, "miwu", { value: {
      async getConfig() {
        return { Providers: location.search.includes("empty") ? [] : [{}] };
      },
      async pollUsageStats(range: string, filter: object) {
        if (document.querySelector("[data-desktop-launch]")) {
          Object.assign(window, { initialPoll: JSON.stringify([range, filter]) });
        }
        return {};
      },
      onWindowVisibilityChanged(callback: (visible: boolean) => void) {
        callback(!location.search.includes("hidden"));
        return () => {};
      }
    } });
  });
  const home = origin + "/pages/home/index.html";
  const root = page.locator("#root");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(home);
  await expect(root).toHaveAttribute("data-launched", "true");
  await expect(root).toHaveAttribute("data-prefetched", '["24h",{}]');
  await expect(page.locator("[data-desktop-launch]")).toHaveCount(0);
  await page.goto(home + "?empty");
  await expect(root).toHaveAttribute("data-prefetched", "none");
  await page.goto(home + "?hidden");
  await expect(root).toHaveAttribute("data-launched", "false");
  await page.locator("[data-desktop-launch]").click({ position: { x: 10, y: 10 } });
  await expect(page.locator("[data-desktop-launch]")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(home);
  await expect(root).toHaveAttribute("data-launched", "false");
  await expect(root).toHaveAttribute("data-prefetched", "none");
  await expect(page.locator("#miwu-launch")).toHaveCount(0);
});
