import { expect, test, type Locator } from "@playwright/test";
import path from "node:path";
import { disposeCliWebRuntime, findAvailablePort, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "zh-CN", viewport: { width: 1280, height: 870 } });

test("third-party plugin renders all five native layouts and handles events through the gateway", async ({ page }) => {
  const runtime = await startCliWebServer("native-pages-live");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    const status = await page.evaluate(async ({ module, port, corePort, proxyPort }) => {
      const api = window.miwu!;
      const config = await api.getConfig();
      config.gateway = { enabled:true, host:"127.0.0.1", port, coreHost:"127.0.0.1", corePort };
      config.PORT = proxyPort;
      config.proxy.upstream.mode = "none";
      config.Providers = [{ id:"lab", name:"Lab", api_base_url:"http://127.0.0.1:9/v1", models:["one"], api_key:"fixture" }];
      config.plugins = [{ id:"native-pages", module, enabled:true, permissions:["pages","trusted-code"],
        surfaces:{apps:true,gateway:false,provider:false} }];
      await api.saveConfig(config, {applyProfile:false});
      return api.startGateway();
    }, { module:path.resolve("examples/plugins/native-pages/index.cjs"), port:await findAvailablePort(),
      corePort:await findAvailablePort(), proxyPort:await findAvailablePort() });
    expect(status.state).toBe("running");
    await page.reload();
    const open = async (id: string, layout: string) => {
      const key = "plugin:native-pages" + (id === "main" ? "" : "/" + id);
      await page.locator(`[data-nav-id="${key}"]`).click();
      const view = page.locator(`[data-plugin-page="${key}"]`);
      await expect(view).toHaveAttribute("data-plugin-layout", layout);
      return view;
    };
    const openPanel = async (view: Locator, label: string) => {
      const button = view.locator(`button[aria-label="${label}"]`);
      await expect(button).toHaveAttribute("aria-haspopup", "dialog");
      await button.click();
      await expect(page.getByRole("dialog", { name: label })).toBeVisible();
      expect(await button.locator(".lucide-check, .lucide-loader-circle").count()).toBe(0);
    };
    const dashboard = await open("main", "dashboard");
    await expect(dashboard).toContainText("12,468");
    await expect(dashboard.getByRole("img", { name: "14:00 · 2,972" })).toBeVisible();
    await openPanel(dashboard, "数据来源");
    await expect(page.getByRole("dialog", { name: "数据来源" })).toContainText("仅使用本地示例数据");
    await page.keyboard.press("Escape");

    const settings = await open("settings", "settings");
    const name = settings.getByRole("textbox", { name: "报告名称" });
    await name.fill("Team");
    await settings.getByRole("switch").click();
    await settings.getByRole("checkbox").click();
    await settings.getByRole("combobox", { name: "周期" }).selectOption("week");
    await settings.getByRole("button", { name: "保存" }).click();
    await expect(settings).toContainText("已执行 save");

    const logs = await open("logs", "data-table");
    await expect(logs.locator("tbody tr")).toHaveCount(2);
    await expect(logs.locator("tbody tr").first()).toContainText("/v1/responses");
    await logs.getByRole("button", { name: "选择" }).first().click();
    await expect(logs.locator("footer")).toHaveText("/v1/responses");
    await logs.getByRole("button", { name: "次数" }).click();
    await expect(logs.locator("tbody tr").first()).toContainText("/v1/messages");
    await logs.getByRole("button", { name: "下一页" }).click();
    await expect(logs.locator("tbody tr")).toHaveCount(1);
    await logs.getByRole("textbox").fill("completions");
    await expect(logs.locator("tbody tr")).toContainText("27.7%");

    const cards = await open("cards", "card-grid");
    await openPanel(cards, "查看详情");
    await expect(page.getByRole("dialog", { name: "查看详情" })).toContainText("local");
    await page.keyboard.press("Escape");
    await openPanel(cards, "连接说明");
    await expect(page.getByRole("dialog", { name: "连接说明" })).toContainText("/v1/responses");
    await page.keyboard.press("Escape");
    await cards.getByRole("button", { name: "重置" }).click();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(cards).not.toContainText("已执行 reset");
    await cards.getByRole("button", { name: "重置" }).click();
    await page.getByRole("button", { name: "确认", exact: true }).click();
    await expect(cards).toContainText("已执行 reset");

    const inspector = await open("inspector", "master-detail");
    await inspector.getByRole("button", { name: "Sandbox" }).click();
    await expect(inspector).toContainText("暂无记录");
    await open("settings", "settings");
    await expect(name).toHaveValue("Team");
    await expect(settings.getByRole("switch")).not.toBeChecked();
    await expect(settings.getByRole("checkbox")).toBeChecked();
    await expect(settings.getByRole("combobox", { name: "周期" })).toHaveValue("week");
    await page.evaluate(() => window.miwu!.stopGateway());
    await expect(page.locator('[data-nav-id^="plugin:native-pages"]')).toHaveCount(0);
  } finally { await disposeCliWebRuntime(runtime); }
});
