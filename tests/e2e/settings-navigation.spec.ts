import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "en-US" });

test("management pages open from the sidebar and settings uses the workspace background", async ({ page }) => {
  const runtime = await startCliWebServer("settings-navigation-test");
  try {
    await page.goto(runtime.baseUrl + "/?ccr_web_token=" + runtime.token);
    const sidebar = page.locator("#primary-sidebar");
    for (const [name, view] of [["API KEY", "api-keys"], ["Extensions", "extensions"]]) {
      const button = sidebar.getByRole("button", { name, exact: true });
      await button.click();
      await expect(button).toHaveAttribute("aria-current", "page");
      await expect(page.locator(`[data-view="${view}"]`)).toBeVisible();
    }
    await page.locator(".app-window-controls").getByRole("button", { name: "Settings" }).click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS("background-color", await sidebar.evaluate(el => getComputedStyle(el).backgroundColor));
    await expect(dialog.locator("header").getByRole("button")).toHaveCount(1);
    await dialog.getByRole("button", { name: "ToolHub" }).click();
    await expect(dialog.getByRole("heading", { name: "ToolHub", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
