import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "en-US" });
test("The recipe library binds models, previews a route, explains it, applies and undoes it", async ({ page }) => {
  const runtime = await startCliWebServer("playwright-recipe-test");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.waitForFunction(() => Boolean(window.miwu?.recipe));
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.gateway.enabled = false;
      config.Providers = [{ name: "fixture", api_base_url: "http://127.0.0.1:9/v1", models: ["one"], type: "openai_chat_completions" }];
      config.preferredProvider = "fixture";
      config.profile.profiles = [{ agent: "codex", id: "work", name: "Work", scope: "miwu", enabled: true,
        model: "fixture/one", surface: "auto" }];
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.reload();
    await page.getByRole("button", { name: "Configuration", exact: true }).click();
    await page.getByRole("button", { name: "Routing menu", exact: true }).click();
    await page.getByRole("button", { name: "Recipes", exact: true }).click();
    await page.getByRole("button", { name: "Profiles", exact: true }).click();
    const selection = page.getByRole("button", { name: "Export selection" });
    await selection.click();
    await page.getByRole("listbox").getByRole("option", { name: "work", exact: true }).click();
    await expect(selection.getByAltText("Codex icon")).toBeVisible();
    await expect(selection).toHaveText("work");
    await page.getByRole("button", { name: "Routing", exact: true }).click();
    await page.getByRole("button", { name: /Coding alias/ }).click();
    await page.getByPlaceholder("provider/model").fill("fixture/one");
    await page.getByRole("button", { name: "Preview changes" }).click();
    const profile = page.getByRole("button", { name: "Profile", exact: true });
    await expect(profile.locator("img")).toHaveCount(0);
    await profile.click();
    await expect(page.getByRole("option", { name: "work", exact: true }).getByAltText("Codex icon")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Simulate" }).click();
    await expect(page.getByRole("status").filter({ hasText: "fixture/one" })).toBeVisible();
    const count = () => page.evaluate(async () => (await window.miwu!.getConfig()).Router.rules.filter(r => r.id === "coding-alias").length);
    expect(await count()).toBe(0);
    await page.getByRole("button", { name: "Confirm and apply" }).click();
    await expect(page.getByText("Recipe applied.", { exact: true })).toBeVisible();
    expect(await count()).toBe(1);
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Undo last apply" }).click();
    await expect(page.getByText("Change undone.", { exact: true })).toBeVisible();
    expect(await count()).toBe(0);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
