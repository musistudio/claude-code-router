import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test("title bar search and settings stay clear of the gateway capsule", async ({ page }) => {
  const runtime = await startCliWebServer("title-bar-test");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    const controls = page.locator(".app-window-controls");
    const search = controls.getByRole("searchbox");
    const glass = page.locator(".gateway-glass");
    await expect(search).toBeVisible();
    for (const width of [1320, 841, 740, 621, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const bar = await controls.boundingBox();
      const capsule = await glass.boundingBox();
      expect(bar!.x + bar!.width).toBeGreaterThan(width - 48);
      expect(bar!.x > capsule!.x + capsule!.width || bar!.y + bar!.height < capsule!.y).toBe(true);
      expect((await search.boundingBox())!.width).toBeGreaterThan(36);
    }
    const sheen = page.locator(".gateway-sheen");
    const service = page.locator(".app-service-control");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    for (const state of ["starting", "running"]) {
      await service.evaluate((button, state) => button.dataset.state = state, state);
      await expect(sheen).toHaveCSS("animation-name", "gateway-sweep");
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(sheen).toHaveCSS("animation-name", "none");

    await page.setViewportSize({ width: 1320, height: 800 });
    await expect(page.locator("[data-ui-titlebar].app-drag ~ .app-window-controls.app-no-drag")).toBeVisible();
    await search.click();
    await expect(page.locator("[data-ui-command] input")).toBeFocused();
    await page.keyboard.type("agent");
    await expect(page.locator("[data-ui-command] input")).toHaveValue("agent");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-ui-command]")).toBeHidden();
    await controls.getByRole("button", { name: /Settings|设置/ }).click();
    await expect(page.getByRole("dialog", { name: /Settings|设置/ })).toBeVisible();
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
