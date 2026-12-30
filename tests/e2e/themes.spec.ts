import { expect, test, type Page } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ contextOptions: { reducedMotion: "reduce" }, locale: "en-US", viewport: { width: 1320, height: 860 } });

async function openThemeInstaller(page: Page) {
  await page.locator('[data-nav-id="extensions"]').click();
  await page.getByRole("button", { name: "Install extension", exact: true }).click();
  await page.getByRole("button", { name: "Theme plugins" }).click();
}

async function installStudio(page: Page) {
  await openThemeInstaller(page);
  await page.getByRole("button", { name: "Install Studio", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Enable Studio" });
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(page.locator("#miwu-theme-plugin")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme-family", "studio");
  await expect(page.locator("#primary-sidebar")).toHaveCSS("width", "76px");
}

test("General selects themes and Tray independently persists tray preferences", async ({
  page
}, testInfo) => {
  test.setTimeout(80000);
  const runtime = await startCliWebServer("theme-appearance-test");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    // Populate the visual check with deterministic usage. All appearance operations use the real service.
    await page.route("**/api/miwu/rpc", async (route) => {
      if (route.request().postDataJSON()?.method !== "getUsageStats") return route.continue();
      const response = await route.fetch();
      const payload = await response.json();
      const stats = payload.value;
      stats.routeSeries = stats.series.flatMap(({ bucket }: { bucket: string }, hour: number) =>
        ["Orchid", "Sage", "Flint"].map((model, i) => {
          const requestCount = Math.ceil((17 + 10 * Math.sin(hour / 2 + i) + (hour % 4) * 3) / (i + 1));
          const errorCount = (i + hour) % 7 === 0 ? 1 : 0;
          return {
            model,
            bucket,
            client: "CLI",
            provider: "Studio",
            requestCount,
            successCount: requestCount - errorCount,
            errorCount,
            totalTokens: requestCount * 2100,
            costUsd: requestCount * (0.06 + 0.03 * i),
            durationMs: requestCount * 310 * (3 - i)
          };
        })
      );
      for (const key of ["requestCount", "successCount", "errorCount", "totalTokens", "costUsd"]) {
        stats.totals[key] = stats.routeSeries.reduce((sum: number, row: Record<string, number>) => sum + row[key], 0);
      }
      stats.totals.clientRequestCount = stats.totals.requestCount;
      stats.totals.attemptCount = stats.totals.requestCount;
      stats.totals.firstAttemptFailureCount = stats.totals.errorCount;
      stats.totals.successRate = stats.totals.successCount / Math.max(1, stats.totals.requestCount);
      await route.fulfill({ response, json: payload });
    });
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await installStudio(page);
    const sidebar = page.locator("#primary-sidebar");
    const settings = page.locator(".app-window-controls").getByRole("button", { name: "Settings" });
    const appearance = page.locator("[data-theme-settings]");
    const open = async () => {
      await settings.click();
      await expect(page.getByRole("button", { name: "Appearance", exact: true })).toHaveCount(0);
      await expect(appearance).toBeVisible();
      await expect(appearance.locator("iframe,textarea,input[type=color]")).toHaveCount(0);
    };
    await open();
    const picker = appearance.getByRole("combobox", { name: "Theme", exact: true });
    await expect(picker.locator('option[value="system"]')).toHaveText("Follow system");
    await expect(picker.locator('option[value="miwu.light"]')).toHaveText("miwu Light");
    await expect(picker.locator('option[value="miwu.dark"]')).toHaveText("miwu Dark");
    await expect(picker.locator('option[value="paper.light"]')).toHaveCount(0);
    for (const id of ["miwu.light", "miwu.dark", "nord.dark", "midnight.dark", "contrast.dark", "studio.light", "studio.dark"]) {
      await expect(picker.locator(`option[value="${id}"]`)).toHaveCount(1);
    }
    for (const id of ["nord.dark", "miwu.light", "system"]) {
      await picker.selectOption(id);
      await expect(picker).toHaveValue(id);
      if (id !== "system") await expect(page.locator("html")).toHaveAttribute("data-color-theme", id);
    }
    await appearance.getByRole("button", { name: "Theme", exact: true }).click();
    await page.getByRole("listbox").getByRole("option", { name: "Studio · Light", exact: true }).click();
    await expect(picker).toHaveValue("studio.light");
    await expect(sidebar).toHaveCSS("background-color", "rgb(229, 229, 235)");
    await expect(sidebar).not.toHaveCSS("box-shadow", "none");
    await expect(sidebar).toHaveCSS("width", "76px");
    await expect(appearance.locator("summary,input[type=file]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Import theme|Export theme|Marketplace/ })).toHaveCount(0);
    const tray = page.locator("[data-tray-theme-settings]");
    const openTray = async () => {
      await expect(tray).toHaveCount(0);
      await page.getByRole("dialog").getByRole("button", { name: "Tray", exact: true }).click();
      await expect(appearance).toHaveCount(0);
      await expect(tray).toBeVisible();
    };
    await openTray();
    const mode = tray.getByRole("combobox", { name: "Tray mode" });
    const light = tray.getByRole("combobox", { name: "Light tray theme" });
    const trayPicker = tray.getByRole("combobox", { name: "Dark tray theme" });
    await mode.selectOption("dark");
    await expect(mode).toHaveValue("dark");
    await expect(light.locator('option[value="paper.light"]')).toHaveCount(0);
    await light.selectOption("miwu.light");
    await expect(light).toHaveValue("miwu.light");
    await trayPicker.selectOption("studio.dark");
    await expect(trayPicker).toHaveValue("studio.dark");
    await expect(trayPicker).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath("appearance.png") });
    await page.keyboard.press("Escape");
    await expect(tray).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("studio.png") });
    const icons = sidebar.locator("[data-nav-id]");
    expect(await icons.count()).toBeGreaterThan(2);
    expect(
      await icons.evaluateAll((items) =>
        items.every(
          (btn) =>
            !btn.textContent && btn.getAttribute("aria-label") && btn.querySelector("svg") && !btn.hasAttribute("title")
        )
      )
    ).toBe(true);
    const overviewButton = sidebar.getByRole("button", { name: "Overview", exact: true });
    const tip = page.getByRole("tooltip", { name: "Overview", exact: true });
    await overviewButton.hover();
    await expect(tip).toBeVisible();
    expect((await tip.boundingBox())!.x).toBeGreaterThan((await sidebar.boundingBox())!.x + 76);
    await page.mouse.move(1, 1);
    await expect(tip).toBeHidden();
    const endpoint = page.locator('[aria-controls="endpoint-info-panel"]');
    const panel = page.locator("#endpoint-info-panel");
    await endpoint.click();
    await expect(endpoint.getByText("Gateway service")).toBeVisible();
    await expect(panel.getByRole("button", { name: /Copy · Loopback/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(endpoint).toBeFocused();
    await expect(endpoint).toHaveCSS("outline-style", "none");
    await expect(endpoint.locator("svg")).toHaveCSS("outline-style", "solid");
    const narrowTimeline = await page.addStyleTag({ content: ".oa-heat .oa-scroll { max-width: 180px }" });
    await page.locator('[data-nav-id="overview"]').click();
    await expect(page.locator('[data-ui-page="overview"]')).toBeVisible();
    await expect(page.locator(".oa-mix").getByText("Orchid").first()).toBeVisible();
    const title = page.locator("[data-ui-page-title]");
    await expect(title).toHaveText("Overview");
    await expect(title).toBeVisible();
    const indicator = sidebar.locator(".ui-sliding-pill:not(.sidebar-highlight)");
    await expect(indicator).toHaveCSS("background-color", "rgb(19, 19, 23)");
    await expect(sidebar.locator('[aria-current="page"] svg')).toHaveCSS("color", "rgb(229, 229, 235)");
    await expect
      .poll(async () => {
        const item = await sidebar.locator('[aria-current="page"]').boundingBox();
        const pill = await indicator.boundingBox();
        return (
          item &&
          pill &&
          Math.abs(item.x - pill.x) < 1 &&
          Math.abs(item.y - pill.y) < 1 &&
          Math.abs(item.width - pill.width) < 1 &&
          Math.abs(item.height - pill.height) < 1
        );
      })
      .toBe(true);
    const heatmap = page.locator(".oa-heat .oa-scroll");
    await expect(heatmap.locator(".oa-column")).toHaveCount(24);
    expect(await heatmap.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(1);
    await expect.poll(() => heatmap.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft)).toBeLessThanOrEqual(1);
    await narrowTimeline.evaluate((el) => el.remove());
    expect(await heatmap.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.mouse.move(1, 1);
    await page.screenshot({ path: testInfo.outputPath("overview.png"), animations: "disabled" });

    await page.setViewportSize({ width: 390, height: 800 });
    await expect(title).toBeVisible();
    await expect(title.locator("img")).toBeHidden();
    await expect(overviewButton.getByText("Overview")).toBeVisible();
    const nav = sidebar.locator("nav");
    await expect.poll(() => nav.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const filters = page.locator(".overview-toolbar [data-ui-select]");
    await expect(filters).toHaveCount(2);
    await expect
      .poll(() =>
        filters.evaluateAll(([left, right]) => {
          const a = left.getBoundingClientRect();
          const b = right.getBoundingClientRect();
          return a.top === b.top && a.right < b.left && b.right <= window.innerWidth;
        })
      )
      .toBe(true);
    const overview = page.locator('[data-ui-page="overview"]');
    expect(await overview.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath("mobile.png"), animations: "disabled" });
    await endpoint.click();
    const box = await page.locator(".gateway-glass").boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(12);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390 - 12);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await page.setViewportSize({ width: 1320, height: 860 });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-color-theme", "studio.light");
    await open();
    await expect(picker).toHaveValue("studio.light");
    await openTray();
    await expect(mode).toHaveValue("dark");
    await expect(light).toHaveValue("miwu.light");
    await expect(trayPicker).toHaveValue("studio.dark");
    await expect(page.locator("html")).toHaveAttribute("data-color-theme", "studio.light");
    await page.keyboard.press("Escape");
    await expect(overviewButton).toHaveText("");
    expect(errors).toEqual([]);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("Chinese theme choices are consistent and Quick jump marks only the active choice", async ({ page }) => {
  const runtime = await startCliWebServer("theme-labels-test");
  try {
    await page.addInitScript(() => localStorage.setItem("miwu.ui.language", "zh"));
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    const controls = page.locator(".app-window-controls");
    await controls.getByRole("button", { name: "设置" }).click();
    const picker = page.locator("[data-theme-settings]").getByRole("combobox", { name: "主题", exact: true });
    await expect(picker.locator('option[value="system"]')).toHaveText("跟随系统");
    await expect(picker.locator('option[value="miwu.light"]')).toHaveText("miwu 浅色");
    await expect(picker.locator('option[value="miwu.dark"]')).toHaveText("miwu 深色");
    await picker.selectOption("nord.dark");
    await expect(picker).toHaveValue("nord.dark");
    await picker.selectOption("miwu.light");
    await expect(picker).toHaveValue("miwu.light");
    await page.getByRole("dialog").getByRole("button", { name: "托盘", exact: true }).click();
    const tray = page.locator("[data-tray-theme-settings]");
    await expect(tray.locator('option[value="miwu.light"]')).toHaveText("miwu 浅色");
    await expect(tray.locator('option[value="miwu.dark"]')).toHaveText("miwu 深色");
    await page.keyboard.press("Escape");

    const quick = controls.getByRole("searchbox", { name: "快速跳转" });
    const input = page.locator("[data-ui-command] input");
    const options = page.locator("[data-ui-command]").getByRole("option");
    const active = options.filter({ hasText: "生效中" });
    await quick.click();
    await input.fill("主题");
    await expect(active).toHaveCount(1);
    await expect(active).toContainText("miwu 浅色");
    await input.fill("浅色");
    await expect(options).toHaveCount(1);
    await input.fill("miwu Light");
    await expect(options).toHaveCount(1);
    await expect(options).toContainText("miwu 浅色");
    await input.fill("深色");
    await expect(options.first()).toContainText("Nord · 深色");
    await expect(page.locator("html")).toHaveAttribute("data-color-theme", "nord.dark");
    await input.fill("跟随系统");
    await input.press("Enter");
    await expect(input).toBeHidden();
    await quick.click();
    await input.fill("主题");
    await expect(active).toHaveCount(1);
    await expect(active).toContainText("跟随系统");
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("keyboard preview restores labels on cancel and Studio Night exposes keyboard tooltips", async ({ page }) => {
  test.setTimeout(60000);
  const runtime = await startCliWebServer("theme-keyboard-test");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await installStudio(page);
    const quick = page.locator(".app-window-controls").getByRole("searchbox", { name: "Quick jump" });
    const html = page.locator("html");
    const input = page.getByLabel("Search commands, pages, agents, or providers");
    const overview = page.locator('#primary-sidebar [data-nav-id="overview"]');
    await quick.click();
    await input.fill("miwu Light");
    await input.press("Enter");
    await expect(input).toBeHidden();
    await expect(overview).toHaveText("Overview");
    await quick.click();
    await input.fill("studio");
    await expect(html).toHaveAttribute("data-color-theme", "studio.light");
    await input.press("ArrowDown");
    await expect(html).toHaveAttribute("data-color-theme", "studio.dark");
    await expect(html).toHaveAttribute("data-theme-family", "studio");
    await input.press("Escape");
    await expect(html).toHaveAttribute("data-color-theme", /^miwu\./);
    await expect(page.locator("[data-ui-page-title]")).toBeHidden();
    await expect(overview).toHaveText("Overview");
    await quick.click();
    await input.fill("studio night");
    await expect(html).toHaveAttribute("data-color-theme", "studio.dark");
    // Keep persistence pending while the dialog closes and focus moves to
    // the icon. Committing must not briefly remount the previous theme.
    let release!: () => void;
    const saving = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/miwu/rpc", async (route) => {
      if (route.request().postDataJSON()?.method === "saveAppearance") await saving;
      await route.continue();
    });
    const tooltip = page.getByRole("tooltip", { name: "Overview", exact: true });
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/miwu/rpc") && response.request().postDataJSON()?.method === "saveAppearance"
    );
    try {
      await input.press("Enter");
      await expect(input).toBeHidden();
      await expect(overview).toHaveText("");
      await overview.focus();
      await expect(tooltip).toBeVisible();
    } finally {
      release();
    }
    await saved;
    await expect(overview).toBeFocused();
    await expect(tooltip).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(tooltip).toBeHidden();
    await page.keyboard.press("Shift+Tab");
    await expect(overview).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(overview).toHaveAttribute("aria-current", "page");
    const toggle = (await page.locator("[data-ui-shell]").getAttribute("data-mac")) === "true" ? "Meta+b" : "Control+b";
    await page.keyboard.press(toggle);
    await expect(page.locator("#primary-sidebar")).toHaveAttribute("aria-hidden", "true");
    await expect(tooltip).toBeHidden();
    await expect(overview).not.toBeFocused();
    await page.keyboard.press(toggle);
    await expect(page.locator("#primary-sidebar")).toHaveCSS("width", "76px");
    await page.reload();
    await expect(html).toHaveAttribute("data-color-theme", "studio.dark");
    await expect(page.locator("#primary-sidebar")).toHaveCSS("width", "76px");
    expect(errors).toEqual([]);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("offline installation, disable and uninstall gate the Studio themes and stylesheet", async ({ page }) => {
  const runtime = await startCliWebServer("theme-extension-test");
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("theme-plugins/")) requests.push(request.url());
  });
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    const html = page.locator("html");
    const sheet = page.locator("#miwu-theme-plugin");
    const row = page.locator('[data-theme-plugin="studio"]');
    const switcher = row.getByRole("switch");
    const config = await page.evaluate(() => window.miwu!.getConfig());
    async function checkOptions(available: boolean) {
      await page.locator(".app-window-controls").getByRole("button", { name: "Settings" }).click();
      await expect(page.getByRole("button", { name: "Appearance", exact: true })).toHaveCount(0);
      const themes = page.locator("[data-theme-settings]").getByRole("combobox", { name: "Theme", exact: true });
      await expect(themes).toBeVisible();
      await expect(themes.locator('option[value^="studio."]')).toHaveCount(available ? 2 : 0);
      await page.keyboard.press("Escape");
    }
    await checkOptions(false);
    await openThemeInstaller(page);
    const input = page.getByRole("dialog").locator('input[type="file"]');
    await input.setInputFiles({
      name: "broken.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"id":"studio","script":"example.js"}')
    });
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Invalid theme");
    await input.setInputFiles("packages/core/src/plugins/themes/studio/studio.miwu-plugin.json");
    await expect(row).toBeVisible();
    await expect(switcher).not.toBeChecked();
    await checkOptions(false);
    expect(requests).toHaveLength(0);
    await switcher.click();
    await expect(html).toHaveAttribute("data-theme-family", "studio");
    await expect(sheet).toHaveAttribute("href", /studio.css$/);
    await checkOptions(true);
    await page.reload();
    await expect(html).toHaveAttribute("data-theme-family", "studio");
    await page.locator('[data-nav-id="extensions"]').click();
    await expect(switcher).toBeChecked();
    await switcher.click();
    await expect(sheet).toHaveCount(0);
    await expect(html).toHaveAttribute("data-color-theme", /^miwu\./);
    await expect(switcher).not.toBeChecked();
    await checkOptions(false);
    await switcher.click();
    await expect(sheet).toHaveCount(1);
    await row.getByRole("button", { name: "Uninstall Studio" }).click();
    await row.getByRole("button", { name: "Confirm uninstall" }).click();
    await expect(row).toHaveCount(0);
    await expect(sheet).toHaveCount(0);
    await page.reload();
    await expect(html).toHaveAttribute("data-color-theme", /^miwu\./);
    await page.locator('[data-nav-id="extensions"]').click();
    await expect(row).toHaveCount(0);
    const saved = await page.evaluate(() => window.miwu!.getAppearance!());
    expect(saved.themePlugins).toEqual({});
    expect((await page.evaluate(() => window.miwu!.getConfig())).plugins).toEqual(config.plugins);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
