import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "en-US" });

test("management pages open from the sidebar and settings uses the workspace background", async ({ page }) => {
  const runtime = await startCliWebServer("settings-navigation-test");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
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

test("MCP tools auto-enable discovery and save built-in and server tools", async ({ page }) => {
  const runtime = await startCliWebServer("mcp-settings-test");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.Providers.push({ name: "paint", models: ["gpt-image-1"], api_key: "fake",
        capabilities: [{ type: "openai_image_generations", source: "preset", baseUrl: "https://example.test/v1" }] });
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.reload();
    const tools = page.locator('[data-view="toolhub"]');
    const open = () => page.locator("#primary-sidebar").getByRole("button", { name: "MCP tools" }).click();
    await open();
    await expect(tools.getByRole("switch", { name: "On-demand discovery" })).toHaveCount(0);
    await tools.getByRole("button", { name: "Image generation and editing" }).click();
    await page.getByRole("listbox").getByRole("option", { name: "paint/gpt-image-1" }).click();
    await expect.poll(() => page.evaluate(async () => {
      const c = await window.miwu!.getConfig();
      return [c.mediaTools.enabled, c.toolHub.serverTools?.imageModel];
    })).toEqual([true, "paint/gpt-image-1"]);
    const webSearch = tools.getByRole("switch", { name: "Web search" });
    await expect(webSearch).not.toBeChecked();
    await webSearch.check();
    await expect(tools.getByRole("switch", { name: "Read web pages" })).not.toBeChecked();
    await tools.getByRole("button", { name: "Brave", exact: true }).click();
    await page.getByRole("listbox").getByRole("option", { name: "Tavily" }).click();
    await tools.getByLabel("TAVILY_API_KEY").fill("test-search-key");
    await tools.getByRole("switch", { name: "Read web pages" }).check();
    await tools.getByRole("button", { name: "Add MCP server" }).click();
    const edit = page.getByRole("dialog", { name: "Add MCP server" });
    await edit.getByRole("tab", { name: "Import JSON" }).click();
    await edit.getByLabel("MCP JSON").fill(JSON.stringify({ mcpServers: {
      common: { command: "node", args: ["a,b", "--file", "--file"], mode: "direct" },
      rare: { type: "http", url: "https://example.test/mcp" },
      internal: { command: "node", mode: "fusion" }
    }}));
    await edit.getByRole("button", { name: "Import", exact: true }).click();
    await expect(tools.getByText("Direct", { exact: true })).toBeVisible();
    await expect(tools.locator('[data-ui-badge=""]').filter({ hasText: "Disabled" })).toBeVisible();
    await expect(tools.getByText("On demand", { exact: true })).toHaveCount(0);
    await tools.getByRole("switch", { name: "rare Server tool", exact: true }).check();
    await expect.poll(() => page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      return [
        config.toolHub.enabled,
        config.toolHub.searchMode,
        config.toolHub.serverTools?.mode,
        config.toolHub.serverTools?.codexLive,
        config.toolHub.serverTools?.remoteMcpServers,
        ...config.agent.mcpServers.map(server => server.mode)
      ];
    })).toEqual([true, "auto", "auto", true, ["rare"], "direct", "deferred", "fusion"]);
    await page.reload();
    await open();
    await expect(webSearch).toBeChecked();
    await expect(tools.getByRole("button", { name: "Image generation and editing" })).toContainText("paint/gpt-image-1");
    await expect(tools.getByRole("switch", { name: "rare Server tool", exact: true })).toBeChecked();
    await expect(tools.getByLabel("TAVILY_API_KEY")).toHaveValue("test-search-key");
    await expect(tools.getByRole("switch", { name: "Read web pages" })).toBeChecked();
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
