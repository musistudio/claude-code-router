import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "zh-CN", viewport: { width: 1160, height: 800 } });

test("page-only releases install, filter rows, upgrade and roll back without starting the gateway", async ({ page }) => {
  const runtime = await startCliWebServer("page-versions-test");
  try {
    const entries = ["1.0.0", "2.0.0"].map(version => ({
      id: "lab-board", name: "Lab board", description: "Local board", version, modulePath: "",
      marketplaceApp: true, dependencies: [], capabilities: [], permissions: ["pages"], compatible: true,
      surfaces: { apps: true, gateway: false, provider: false },
      pages: [{ id: "stats", name: { zh: "服务统计", en: "Service stats" }, description: "Release " + version,
        metrics: [{ label: "Models", value: 2 }],
        sections: [{ title: "模型", columns: ["模型", "状态"], rows: [["Alpha", "OK"], ["Beta", "<b>text</b>"]] }] }]
    }));
    await page.route("**/api/miwu/rpc", async route => {
      if (route.request().postDataJSON().method !== "getPluginCatalog") return route.continue();
      await route.fulfill({ json: { ok: true, value: { entries, offline: false, hostVersion: "4.0.0", revokedSha256: [] } } });
    });
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    const extensions = page.locator('[data-nav-id="extensions"]');
    const nav = page.locator('[data-nav-id="plugin:lab-board/stats"]');
    const view = page.locator('[data-view="plugin:lab-board/stats"]');
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const card = page.locator("[data-extension-card]").filter({ hasText: "lab-board" });
    const version = () => page.evaluate(async () => (await window.miwu!.getConfig()).plugins.find(p => p.id === "lab-board")?.version);
    await extensions.click();
    await button("安装扩展").click();
    await page.getByRole("button", { name: /Lab board/ }).click();
    await button("版本").click();
    await page.getByRole("listbox").getByRole("option", { name: /^1\.0\.0/ }).click();
    await expect(page.getByText("侧栏页面 · 服务统计")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "安装", exact: true }).click();
    await expect.poll(version).toBe("1.0.0");
    await card.getByRole("button", { name: "打开页面" }).click();
    await expect(view).toContainText("Release 1.0.0");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    if (process.env.MIWU_CAPTURE_DIR) await page.screenshot({ path: path.join(process.env.MIWU_CAPTURE_DIR, "page-dark.png") });
    await view.getByRole("textbox").fill("beta");
    await expect(view).not.toContainText("Alpha");
    await expect(view).toContainText("<b>text</b>");
    await extensions.click();
    await button("更新至 2.0.0").click();
    await button("更新").click();
    await expect.poll(version).toBe("2.0.0");
    await page.reload();
    await nav.click();
    await expect(view).toContainText("Release 2.0.0");
    await extensions.click();
    page.once("dialog", dialog => dialog.accept());
    await button("回退版本 lab-board").click();
    await expect.poll(version).toBe("1.0.0");
    await nav.click();
    await expect(view).toContainText("Release 1.0.0");
    await extensions.click();
    await card.getByRole("switch").click();
    await expect(nav).toHaveCount(0);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("review, pin, change and restore marketplace releases from Extensions", async ({ page }) => {
  const runtime = await startCliWebServer("plugin-versions-test");
  try {
    const cache = path.join(runtime.testHome, "user-data", "plugin-marketplace", "modules");
    mkdirSync(cache, { recursive: true });
    const entries = ["1.0.0", "1.1.0", "2.0.0-beta.1"].map(version => {
      const source = "// " + version;
      const integrity = createHash("sha256").update(source).digest("hex");
      const modulePath = path.join(cache, "notes-" + integrity.slice(0, 24) + ".mjs");
      writeFileSync(modulePath, source);
      return { id: "notes", name: "Notes", version, runtime: "application-v1", dependencies: [], capabilities: [],
        modulePath, integrity, description: "Notes", changelog: "Improved search", compatible: true,
        permissions: ["trusted-code", "apps", "http-backends", "sqlite-store"] };
    });
    let refreshed = false;
    await page.route("**/api/miwu/rpc", async route => {
      const { method, args } = route.request().postDataJSON();
      if (method !== "getPluginCatalog") return route.continue();
      refreshed ||= args[0] === true;
      await route.fulfill({ json: { ok: true, value: { entries, offline: false, hostVersion: "4.0.0", revokedSha256: [] } } });
    });
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async first => {
      const config = await window.miwu!.getConfig();
      config.plugins.push({ id: first.id, enabled: false, module: first.modulePath, integrity: first.integrity,
        version: first.version, runtime: "application-v1", permissions: ["trusted-code", "apps", "http-backends"] });
      await window.miwu!.saveConfig(config, { applyProfile: false });
    }, entries[0]);
    await page.reload();
    await page.locator('[data-nav-id="extensions"]').click();
    const card = page.locator("[data-extension-card]").filter({ hasText: "notes" });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await expect(card).toContainText("更新至 1.1.0");
    if (process.env.MIWU_CAPTURE_DIR) await page.screenshot({ path: path.join(process.env.MIWU_CAPTURE_DIR, "versions.png") });
    await button("检查更新").click();
    await expect.poll(() => refreshed).toBe(true);
    await button("锁定版本").click();
    await expect(button("全部更新 (1)")).toHaveCount(0);
    await button("解除版本锁定").click();
    await button("更新至 1.1.0").click();
    const trust = page.getByRole("checkbox", { name: "我信任此代码及其依赖" });
    await expect(page.getByText("新增权限 · sqlite-store")).toBeVisible();
    await expect(button("更新")).toBeDisabled();
    if (process.env.MIWU_CAPTURE_DIR) await page.screenshot({ path: path.join(process.env.MIWU_CAPTURE_DIR, "review.png") });
    await trust.check();
    await page.getByRole("combobox", { name: "版本" }).selectOption("2.0.0-beta.1");
    await expect(trust).not.toBeChecked();
    await button("取消").click();
    await button("全部更新 (1)").click();
    await trust.check();
    await button("全部更新").click();
    const version = () => page.evaluate(async () => (await window.miwu!.getConfig()).plugins.find(p => p.id === "notes")?.version);
    await expect.poll(version).toBe("1.1.0");
    await expect(card).toHaveAttribute("data-enabled", "false");
    page.once("dialog", dialog => dialog.accept());
    await button("回退版本 notes").click();
    await expect.poll(version).toBe("1.0.0");
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("switching Studio releases keeps the active theme and offers a single rollback", async ({ page }) => {
  const runtime = await startCliWebServer("theme-versions-test");
  try {
    await page.route("**/api/miwu/rpc", async route => {
      if (route.request().postDataJSON().method !== "getPluginCatalog") return route.continue();
      await route.fulfill({ json: { ok: true, value: { entries: [], offline: true, hostVersion: "4.0.0", revokedSha256: [] } } });
    });
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.locator('[data-nav-id="extensions"]').click();
    const install = async () => {
      await page.getByRole("button", { name: "安装扩展", exact: true }).click();
      await page.getByRole("button", { name: "主题插件" }).click();
    };
    await install();
    await page.getByRole("button", { name: "安装 Studio" }).click();
    const card = page.locator('[data-theme-plugin="studio"]');
    await card.getByRole("switch").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-family", "studio");
    const original = await page.evaluate(async () => (await window.miwu!.getAppearance!()).themePlugins!.studio.manifest);
    await install();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("dialog").locator('input[type="file"]').setInputFiles({
      name: "studio.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...original, version: "99.0.0" }))
    });
    await expect(card).toContainText("v99.0.0");
    const restore = card.getByRole("button", { name: "恢复至 " + original.version });
    await restore.click();
    await expect(card).toContainText("v" + original.version);
    await expect(restore).toHaveCount(0);
    await expect(card.getByRole("switch")).toBeChecked();
    await expect(page.locator("html")).toHaveAttribute("data-theme-family", "studio");
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
