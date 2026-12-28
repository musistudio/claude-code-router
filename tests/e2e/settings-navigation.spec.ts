import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "en-US" });

test("management pages open from the sidebar and settings uses the workspace background", async ({ page }) => {
  const runtime = await startCliWebServer("settings-navigation-test");
  try {
    await page.goto(runtime.baseUrl + "/?ccr_web_token=" + runtime.token);
    const sidebar = page.locator("#primary-sidebar");
    for (const [name, view] of [["API KEY", "api-keys"], ["MCP tools", "toolhub"], ["Extensions", "extensions"]]) {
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
    await expect(dialog.getByRole("button", { name: "MCP tools" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("MCP tools save mixed access modes and pause only discovery", async ({ page }) => {
  const runtime = await startCliWebServer("mcp-settings-test");
  try {
    await page.goto(runtime.baseUrl + "/?ccr_web_token=" + runtime.token);
    const tools = page.locator('[data-view="toolhub"]');
    const open = () => page.locator("#primary-sidebar").getByRole("button", { name: "MCP tools" }).click();
    await open();
    const discovery = tools.getByRole("switch", { name: "On-demand discovery" });
    await expect(discovery).not.toBeChecked();
    await tools.getByRole("button", { name: "Import JSON" }).click();
    const edit = page.getByRole("dialog", { name: "Import MCP JSON" });
    await edit.getByLabel("MCP JSON").fill(JSON.stringify({ mcpServers: {
      common: { command: "node", args: ["a,b", "--file", "--file"] },
      rare: { type: "http", url: "https://example.test/mcp", mode: "deferred" },
      internal: { command: "node", mode: "fusion" }
    }}));
    await edit.getByRole("button", { name: "Import", exact: true }).click();
    await expect(tools.getByText("Discovery paused", { exact: true })).toBeVisible();
    await discovery.check();
    await expect(tools.getByText("On demand", { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(async () => {
      const config = await window.ccr!.getConfig();
      return [config.toolHub.enabled, ...config.agent.mcpServers.map(server => server.mode)];
    })).toEqual([true, "direct", "deferred", "fusion"]);
    await page.reload();
    await open();
    await expect(discovery).toBeChecked();
    await discovery.uncheck();
    for (const label of ["Direct", "Discovery paused", "Fusion only"]) {
      await expect(tools.getByText(label, { exact: true })).toBeVisible();
    }
    await expect.poll(() => page.evaluate(async () => (await window.ccr!.getConfig()).toolHub.enabled)).toBe(false);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
