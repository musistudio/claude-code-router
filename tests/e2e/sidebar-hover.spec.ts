import { expect, test } from "@playwright/test";
import { cssEase, motionMs } from "../../packages/ui/src/motion/tokens";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use(process.env.MIWU_TEST_BROWSER_CHANNEL ? { channel: process.env.MIWU_TEST_BROWSER_CHANNEL } : {});

test("sidebar hover follows rows without changing selection or blinking in gaps", async ({ page }) => {
  const runtime = await startCliWebServer("sidebar-hover-test");
  try {
    await page.goto(`${runtime.baseUrl}/?miwu_web_token=${runtime.token}`);
    const nav = page.locator("#primary-sidebar nav");
    const layer = nav.locator(".sidebar-highlight");
    const rows = nav.locator('[data-sliding-item]:not([aria-current])');
    const selected = nav.locator('[aria-current="page"]');
    await expect(selected).toBeVisible();
    const label = await selected.textContent();
    const first = rows.first();
    const second = rows.nth(1);
    const feedback = `${motionMs.feedback / 1000}s`;
    const slide = `${motionMs.slide / 1000}s`;
    await expect(first).toHaveCSS("transition-duration", feedback);
    await expect(first).toHaveCSS("transition-timing-function", cssEase());
    await expect(page.locator("#primary-sidebar")).toHaveCSS("transition-duration", `${motionMs.panel / 1000}s`);
    await first.hover();
    await expect(layer).toHaveCSS("opacity", "1");
    await expect(layer).toHaveCSS("transition-property", "opacity");
    const bounds = (await first.boundingBox())!;
    await page.mouse.move(bounds.x + 10, bounds.y + bounds.height + 1);
    await expect(layer).toHaveCSS("opacity", "1");
    await second.hover();
    await expect(layer).toHaveCSS("transition-duration", [slide, slide, slide, feedback].join(", "));
    await expect.poll(() => layer.boundingBox()).toEqual(await second.boundingBox());
    await expect(selected).toHaveText(label!);
    // Scroll one row under a stationary pointer in a short sidebar.
    await nav.evaluate(element => { element.style.maxHeight = "120px"; });
    await first.hover();
    const step = (await second.boundingBox())!.y - (await first.boundingBox())!.y;
    await nav.evaluate((element, delta) => element.scrollBy(0, delta), step);
    await expect.poll(() => layer.boundingBox()).toEqual(await second.boundingBox());
    await page.mouse.move(450, 300);
    await expect(layer).toHaveCSS("opacity", "0");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(first).toHaveCSS("transition-duration", "0s");
    await expect(page.locator("#primary-sidebar")).toHaveCSS("transition-property", "none");
    await second.hover();
    await first.hover();
    await expect(layer).toHaveCSS("transition-duration", "0s");
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
