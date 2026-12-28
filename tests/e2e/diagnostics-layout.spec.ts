import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "en-US" });

test("request filters stay in one row and pagination stays below the scroll area", async ({ page }) => {
  const runtime = await startCliWebServer("diagnostics-layout-test");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.gateway.enabled = false;
      config.observability.requestLogs = true;
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.reload();
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    const toolbar = page.locator(".network-toolbar");
    const footer = page.locator(".network-pagination");
    await expect(toolbar.locator("input")).toBeVisible();
    await expect(footer.getByRole("button", { name: "Next page" })).toBeVisible();
    for (const width of [1180, 900, 600]) {
      await page.setViewportSize({ width, height: 760 });
      await expect(footer).toBeInViewport({ ratio: 1 });
      const centers = await toolbar.locator(":scope > *").evaluateAll(items =>
        items.map(item => {
          const rect = item.getBoundingClientRect();
          return rect.y + rect.height / 2;
        })
      );
      expect(centers.length).toBeGreaterThanOrEqual(5);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);
      const table = (await page.locator(".network-table-scroll").boundingBox())!;
      expect((await footer.boundingBox())!.y).toBeGreaterThanOrEqual(table.y + table.height - 1);
    }
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
