import path from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "zh-CN", viewport: { width: 1260, height: 820 } });

test("gateway scheduler registers a workspace page only while enabled", async ({ page }) => {
  const runtime = await startCliWebServer("scheduler-page");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.Providers = [{ id: "lab", name: "Lab", api_base_url: "http://127.0.0.1:9/v1", models: ["one"], api_key: "fixture" }];
      config.profile.profiles = [{ agent: "codex", id: "work", name: "Work", scope: "miwu", enabled: true,
        model: "Lab/one", surface: "auto" }];
      config.plugins = [{ id: "account-scheduler", enabled: true, config: {
        mode: "shadow", providers: { lab: { strategy: "earliest-reset" } }
      } }];
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.reload();
    const extensions = page.locator('[data-nav-id="extensions"]');
    const nav = page.locator('[data-nav-id="plugin:account-scheduler"]');
    const pageGroup = page.locator('[data-nav-group="extension-pages"]');
    const view = page.locator('[data-view="plugin:account-scheduler"]');
    const card = page.locator("[data-extension-card]").filter({ hasText: "多账号调度" });
    const enabled = () => page.evaluate(async () =>
      (await window.miwu!.getConfig()).plugins.find(p => p.id === "account-scheduler")?.enabled);
    await extensions.click();
    expect(await enabled()).toBe(false);
    await expect(card.getByRole("switch")).not.toBeChecked();
    await expect(card.getByRole("button", { name: "账号管理" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "调度策略" })).toHaveCount(0);
    const meta = card.locator("[data-extension-meta]");
    await expect(meta).toContainText("musistudio");
    await expect(meta).toContainText(/v\d+\.\d+\.\d+/);
    await expect(meta.getByRole("link", { name: "GitHub" })).toHaveAttribute("href", "https://github.com/musistudio/miwu");
    await expect(meta.getByRole("link", { name: "usemiwu.dev" })).toHaveAttribute("href", "https://usemiwu.dev/");
    await expect(card).not.toContainText(/仅观察|执行中/);
    await expect(nav).toHaveCount(0);
    await expect(pageGroup).toHaveCount(0);
    await card.getByRole("switch").click();
    await expect(nav).toBeVisible();
    await expect(pageGroup).toBeVisible();
    await expect(pageGroup).toHaveText("扩展页面");
    await expect(pageGroup).toHaveAttribute("aria-expanded", "true");
    await pageGroup.click();
    await expect(nav).toBeHidden();
    await card.getByRole("button", { name: "打开页面" }).click();
    await expect(nav).toHaveAttribute("aria-current", "page");
    const nativePage = view.locator('[data-plugin-page="plugin:account-scheduler"]');
    await expect(nativePage).toHaveAttribute("data-plugin-layout", "data-table");
    await expect(nativePage.getByTitle("account-scheduler")).toBeVisible();
    await expect(view.getByRole("heading", { name: "多账号调度" })).toBeVisible();
    await expect(view).toContainText("调度次数");
    await expect(view).toContainText("网关已停止");
    await expect(view.getByRole("tab", { name: "调度账号" })).toHaveAttribute("aria-selected", "true");
    await expect(view).toContainText("还没有调度账号");
    await expect(view).not.toContainText(/供应商|Lab/);
    const settingsButton = nativePage.locator('button[aria-label="调度策略"]');
    await expect(settingsButton).toHaveAttribute("aria-haspopup", "dialog");
    await settingsButton.click();
    expect(await settingsButton.locator("svg").getAttribute("class")).toContain("lucide-settings");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAccessibleName("调度策略");
    await expect(dialog.getByRole("button", { name: "账号管理" })).toHaveCount(0);
    await expect(dialog.getByRole("combobox", { name: "运行模式" })).toHaveCount(0);
    await expect(dialog).not.toContainText(/供应商|模型组|策略范围|JSON/);
    await expect(dialog.getByRole("spinbutton", { name: "默认并发上限" })).toHaveValue("2");
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    const usersButton = nativePage.locator('button[aria-label="账号管理"]');
    await expect(usersButton).toHaveAttribute("aria-haspopup", "dialog");
    await usersButton.click();
    expect(await usersButton.locator("svg").getAttribute("class")).toContain("lucide-users");
    await expect(dialog).toHaveAccessibleName("账号管理");
    const client = dialog.getByRole("button", { name: "客户端", exact: true });
    await expect(client.getByAltText("Codex icon")).toBeVisible();
    await client.click();
    const options = page.getByRole("listbox", { name: "客户端" });
    for (const name of ["Codex", "Claude Code"]) {
      const logo = options.getByRole("option", { name, exact: true }).getByAltText(name + " icon");
      await expect(logo).toBeVisible();
      await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    }
    await options.getByRole("option", { name: "Claude Code" }).click();
    await expect(client.getByAltText("Claude Code icon")).toBeVisible();
    await expect(client).toHaveText("Claude Code");
    await expect(dialog.locator("svg.lucide-package-open")).toBeVisible();
    await expect(dialog.getByRole("button", {name: "新建代理池"})).toBeVisible();
    await expect(dialog).toContainText("请在桌面端选择账号文件夹");
    await expect(dialog.getByRole("button", {name: /添加 Codex|添加 Claude|重新登录|切换账号/})).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "选择账号组" })).toHaveAttribute("aria-haspopup", "listbox");
    await dialog.getByRole("button", { name: "新建组", exact: true }).click();
    await expect(dialog.getByLabel("组名")).toBeVisible();
    await expect(dialog).not.toContainText(/Agent 配置|网关接入|绑定网关|codex · Work|模型请求代理|流式回复/);
    await expect(dialog.getByRole("button", { name: "调度策略", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "组内调度策略", exact: true })).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "策略范围" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect.poll(enabled).toBe(true);
    expect(await page.evaluate(async () =>
      (await window.miwu!.getConfig()).plugins.find(p => p.id === "account-scheduler")?.config
    )).not.toHaveProperty("mode");
    await page.reload();
    await expect(pageGroup).toHaveAttribute("aria-expanded", "false");
    await pageGroup.press("Enter");
    await nav.click();
    await expect(view).toBeVisible();
    if (process.env.MIWU_CAPTURE_DIR) await page.screenshot({ animations: "disabled", path: path.join(process.env.MIWU_CAPTURE_DIR, "scheduler-page.png") });
    await pageGroup.press("Space");
    await expect(nav).toBeHidden();
    await expect(view).toBeVisible();
    if (process.env.MIWU_CAPTURE_DIR) await page.screenshot({ animations: "disabled", path: path.join(process.env.MIWU_CAPTURE_DIR, "scheduler-collapsed.png") });
    await extensions.click();
    await page.locator("[data-quick-jump] input").click();
    await page.locator("[data-ui-command] input").fill("多账号调度");
    await page.getByRole("option", { name: /多账号调度/ }).click();
    await expect(nav).toHaveAttribute("aria-current", "page");
    await extensions.click();
    await expect(pageGroup).toHaveAttribute("aria-expanded", "false");
    await card.getByRole("switch").click();
    await expect(nav).toHaveCount(0);
    await expect(pageGroup).toHaveCount(0);
    await expect(card.getByRole("button", { name: "打开页面" })).toHaveCount(0);
    await expect.poll(enabled).toBe(false);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("a collapsed extension group reveals a distant third-party page only while visiting it", async ({ page }) => {
  const runtime = await startCliWebServer("extension-sidebar");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.plugins = Array.from({ length: 4 }, (_, plugin) => ({
        id: "board-" + plugin, enabled: true, permissions: ["pages"], surfaces: { apps: true },
        pages: Array.from({ length: 6 }, (_, index) => ({
          id: "page-" + index, name: "Report " + (plugin * 6 + index + 1)
        }))
      }));
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.reload();
    const toggle = page.getByRole("button", { name: "扩展页面", exact: true });
    const entries = page.locator('#primary-sidebar [data-nav-id^="plugin:"]');
    await expect(entries).toHaveCount(24);
    await expect(entries.last()).not.toBeInViewport();
    await toggle.click();
    await expect(entries).toHaveCount(0);
    await page.locator("[data-quick-jump] input").click();
    await page.locator("[data-ui-command] input").fill("Report 24");
    await page.getByRole("option", { name: /Report 24/ }).click();
    await expect(entries.last()).toHaveAttribute("aria-current", "page");
    await expect(entries.last()).toBeInViewport();
    await page.locator('[data-nav-id="extensions"]').click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.setViewportSize({ width: 680, height: 740 });
    await toggle.click();
    await expect(entries).toHaveCount(24);
    await toggle.click();
    await expect(entries).toHaveCount(0);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("scheduler groups select accounts and a strategy per client without profile bindings", async ({ page }) => {
  const runtime = await startCliWebServer("scheduler-groups");
  try {
    const ids = [1,2,3].map(n => "00000000-0000-0000-0000-00000000000" + n);
    for (const [i, id] of ids.entries()) {
      const dir = path.join(runtime.testHome, "user-data", "account-scheduler", id);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(path.join(dir, "account.json"), JSON.stringify({ vendor: i === 2 ? "claude-code" : "codex",
        subject: String(i + 1).repeat(64), label: ["Alice", "Bob", "Clara"][i] }));
    }
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    const card = page.locator("[data-extension-card]").filter({ hasText: "多账号调度" });
    const nativePage = page.locator('[data-plugin-page="plugin:account-scheduler"]');
    const dialog = page.getByRole("dialog", { name: "账号管理" });
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const account = (name: string) => dialog.getByRole("checkbox", { name: "调度 " + name, exact: true });
    const group = dialog.getByRole("combobox", { name: "选择账号组" });
    const strategy = dialog.getByRole("combobox", { name: "组内调度策略" });
    const client = dialog.getByRole("combobox", { name: "客户端", exact: true });
    const saved = () => page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      const plugin = config.plugins.find(p => p.id === "account-scheduler");
      const settings = plugin?.config as { accountGroups?: unknown[] } | undefined;
      return { groups: settings?.accountGroups ?? [], selected: config.Providers.flatMap(p =>
        (p.credentials ?? []).filter(c => c.enabled !== false && c.authRef).map(c => c.authRef)) };
    });
    const open = async () => {
      await page.reload();
      await page.locator('[data-nav-id="extensions"]').click();
      if (!(await card.getByRole("switch").isChecked())) await card.getByRole("switch").click();
      await card.getByRole("button", { name: "打开页面" }).click();
      await nativePage.locator('button[aria-label="账号管理"]').click();
      await expect(group).toBeEnabled();
    };
    await open();
    await expect(group).toHaveValue("");
    await button("新建组").click();
    await dialog.getByLabel("组名").fill("工作");
    await button("保存设置").click();
    await expect(dialog.getByRole("alert")).toContainText("至少一个账号");
    await account("Bob").check();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await account("Alice").check();
    await strategy.selectOption("priority");
    await expect(dialog.locator("label").filter({ has: page.getByRole("checkbox", { name: "调度 Bob" }) })).toHaveText("#1");
    await button("新建组").click();
    await dialog.getByLabel("组名").fill("工作");
    await expect(dialog).toContainText("该组名已使用");
    await dialog.getByLabel("组名").fill("个人");
    await account("Alice").check();
    await strategy.selectOption("usage");
    await client.selectOption("claude-code");
    await expect(group).toHaveValue("");
    await expect(account("Alice")).toHaveCount(0);
    await account("Clara").check();
    await button("保存设置").click();
    const work = { vendor: "codex", members: [ids[1], ids[0]], name: "工作", strategy: "priority", active: false };
    const personal = { vendor: "codex", members: [ids[0]], name: "个人", strategy: "usage", active: true };
    const before = { groups: [work, personal], selected: ["codex:" + ids[0], "claude:" + ids[2]] };
    await expect.poll(saved).toEqual(before);
    await open();
    await expect(strategy).toHaveValue("usage");
    await expect(account("Bob")).not.toBeChecked();
    await group.selectOption({ label: "工作 · 2" });
    await expect(strategy).toHaveValue("priority");
    await expect(account("Bob")).toBeChecked();
    await button("取消").click();
    await expect.poll(saved).toEqual(before);
    await nativePage.locator('button[aria-label="账号管理"]').click();
    await group.selectOption({ label: "工作 · 2" });
    await button("保存设置").click();
    await expect.poll(saved).toEqual({ groups: [{...work, active: true}, {...personal, active: false}],
      selected: ["codex:" + ids[0], "codex:" + ids[1], "claude:" + ids[2]] });
    await open();
    await expect(strategy).toHaveValue("priority");
    await button("删除组").click();
    await button("确认删除").click();
    await expect(group).toHaveValue("");
    await expect(account("Bob")).toBeChecked();
    await expect(strategy).toHaveCount(0);
    await button("保存设置").click();
    await expect.poll(saved).toEqual({ groups: [{...personal, active: false}],
      selected: ["codex:" + ids[0], "codex:" + ids[1], "claude:" + ids[2]] });
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("managed account defaults and per-login limits persist independently of gateway routing", async ({ page }) => {
  const runtime = await startCliWebServer("gateway-reset-policy");
  const id = "00000000-0000-0000-0000-000000000001";
  try {
    const dir = path.join(runtime.testHome, "user-data", "account-scheduler", id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(dir, "account.json"), JSON.stringify({vendor: "codex", subject: "a".repeat(64), label: "Work"}));
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.Providers = [{ id: "lab", name: "Lab", api_base_url: "http://127.0.0.1:9/v1", models: ["one"], api_key: "fixture" }];
      config.plugins = [{ id: "account-scheduler", enabled: false, config: {
        providers: { lab: { strategy: "smart", affinity: "turn" } }
      } }];
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    const plugin = () => page.evaluate(async () =>
      (await window.miwu!.getConfig()).plugins.find(p => p.id === "account-scheduler"));
    const card = page.locator("[data-extension-card]").filter({ hasText: "多账号调度" });
    const view = page.locator('[data-plugin-page="plugin:account-scheduler"]');
    const dialog = page.getByRole("dialog");
    const open = async (name: string) => {
      await page.reload();
      await page.locator('[data-nav-id="extensions"]').click();
      if (!(await card.getByRole("switch").isChecked())) await card.getByRole("switch").click();
      await card.getByRole("button", { name: "打开页面" }).click();
      await view.locator(`button[aria-label="${name}"]`).click();
    };
    await open("调度策略");
    await dialog.getByRole("combobox", { name: "调度策略" }).selectOption("earliest-reset");
    await expect(dialog).toContainText("周额度最早重置");
    await dialog.getByLabel("默认并发上限").fill("4");
    await dialog.getByLabel("默认用量上限 (%)").fill("90");
    await dialog.getByRole("button", { name: "保存设置" }).click();
    const expected = { accountPolicy: {strategy: "earliest-reset", maxInFlightPerAccount: 4, hardUsagePercent: 90},
      providers: {lab: {strategy: "smart", affinity: "turn"}} };
    await expect.poll(plugin).toMatchObject({ enabled: true, config: expected });
    await open("账号管理");
    await dialog.getByRole("checkbox", { name: "调度 Work" }).check();
    const concurrency = dialog.getByRole("spinbutton", {name: "Work · 并发上限"});
    const cap = dialog.getByRole("spinbutton", {name: "Work · 用量上限 (%)"});
    await expect(concurrency).toHaveAttribute("placeholder", "默认 4");
    await concurrency.fill("1");
    await cap.fill("101");
    await dialog.getByRole("button", { name: "保存设置" }).click();
    await expect(dialog.getByRole("alert")).toContainText("1 至 100");
    await cap.fill("65");
    await dialog.getByRole("button", { name: "保存设置" }).click();
    await expect.poll(plugin).toMatchObject({ enabled: true, config: { ...expected,
      accountLimits: { [id]: { maxInFlightPerAccount: 1, hardUsagePercent: 65 } } } });
    const row = view.getByRole("row").filter({hasText: "Work"});
    await expect(row).toContainText("— / 1");
    await expect(row).toContainText("65%");
    await expect(view).not.toContainText(/Lab|Codex-OAuth|供应商/);
    await open("账号管理");
    await expect(cap).toHaveValue("65");
    await cap.fill("");
    await dialog.getByRole("button", { name: "保存设置" }).click();
    await expect.poll(plugin).toHaveProperty(["config", "accountLimits", id], {maxInFlightPerAccount: 1});
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("extensions page renders Chrome/Arc card grid with search, status filters, toggles and Studio theme", async ({ page }) => {
  const runtime = await startCliWebServer("extensions-page-test");
  const captureDir = process.env.MIWU_CAPTURE_DIR;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.Providers = [
        ...(config.Providers ?? []),
        {
          id: "opencode-public-chat-completions",
          name: "OpenCode Public (Chat Completions)",
          api_base_url: "https://opencode.ai/zen/v1/chat/completions",
          api_key: "ccr-local-agent-login",
          models: ["big-pickle"]
        },
        {
          id: "grok-cli-api",
          name: "Grok CLI API",
          api_base_url: "https://api.x.ai/v1/responses",
          api_key: "miwu-local-agent-login",
          models: ["grok-4"]
        }
      ];
      config.plugins = [
        ...(config.plugins ?? []),
        {
          id: "claude-design",
          enabled: true,
          module: "/Users/demo/.miwu/plugins/claude-design/index.cjs",
          version: "1.2.0",
          integrity: "sha256-verified",
          permissions: ["browser", "apps", "gateway-routes"],
          browserGrant: { origins: ["https://claude.ai"] },
          apps: [{ id: "claude-design", name: "Claude Design", url: "/plugins/claude-design" }]
        }
      ];
      config.providerPlugins = [
        {
          key: "ccr-local-agent-opencode-public-chat-completions",
          providerName: "OpenCode Public (Chat Completions)",
          enabled: true,
          auth: { mode: "header" }
        },
        {
          key: "ccr-local-agent-opencode-public-chat-completions-responses",
          providerName: "opencode-public-chat-completions::openai_chat_completions",
          enabled: true,
          auth: { mode: "header" }
        },
        {
          key: "manual-headers",
          providerName: "Custom API",
          enabled: true,
          request: { headers: { "x-example": "test" } }
        },
        {
          key: "miwu-local-agent-grok-cli-api-grok-cli-oauth",
          providerName: "Grok CLI API",
          enabled: true,
          auth: { mode: "header" }
        },
        {
          key: "miwu-local-agent-grok-cli-api-grok-cli-oauth-internal",
          providerName: "grok-cli-api::openai_responses",
          enabled: true,
          auth: { mode: "header" }
        }
      ];
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });

    await page.reload();
    await page.locator('[data-nav-id="extensions"]').click();
    const grid = page.locator('[data-extensions-grid=""]');
    await expect(grid).toBeVisible();

    const cards = grid.locator('[data-extension-card=""]');
    await expect(cards).toHaveCount(3);
    await expect(grid).not.toContainText("local-agent-");

    const allTab = page.getByRole("tab", { name: /全部/ });
    const enabledTab = page.getByRole("tab", { name: /已启用/ });
    const disabledTab = page.getByRole("tab", { name: /未启用/ });
    await expect(allTab).toContainText("3");
    await expect(enabledTab).toContainText("2");
    await expect(disabledTab).toContainText("1");

    if (captureDir) {
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(captureDir, "extensions-light.png") });
    }

    // Filter by disabled -> only Account scheduler is disabled
    await disabledTab.click();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("多账号调度");
    await expect(cards.first()).toContainText("网关请求");

    // Search + clear button
    await allTab.click();
    const search = page.getByRole("textbox", { name: "搜索扩展" });
    await search.fill("grok");
    await expect(cards).toHaveCount(0);
    await expect(allTab).toContainText("0");
    await search.fill("manual-headers");
    await expect(cards).toHaveCount(1);
    await page.getByRole("button", { name: "清除搜索" }).click();
    await expect(cards).toHaveCount(3);

    // Search with no match -> reset filters button restores all cards
    await search.fill("non-existent-plugin-xyz");
    await expect(page.getByText("没有匹配的扩展")).toBeVisible();
    await page.getByRole("button", { name: "重置筛选" }).click();
    await expect(cards).toHaveCount(3);

    // The manual middleware sits between the two hidden pairs in the saved config.
    const manual = cards.filter({ hasText: "manual-headers" });
    const middleware = () => page.evaluate(async () => (await window.miwu!.getConfig()).providerPlugins ?? []);
    const original = await middleware();
    expect(original).toHaveLength(5);
    await manual.getByRole("switch").click();
    await expect.poll(middleware).toEqual(original.map((item, i) => i === 2 ? { ...(item as object), enabled: false } : item));
    await manual.getByRole("switch").click();
    await expect.poll(middleware).toEqual(original);

    for (const name of ["manual-headers", "claude-design"]) {
      await page.getByRole("button", { name: "移除 " + name, exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();
      await expect(cards.filter({ hasText: name })).toHaveCount(0);
    }
    await expect.poll(middleware).toEqual(original.filter((_, i) => i !== 2));
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("多账号调度");
    await expect(allTab).toContainText("1");
    await expect(enabledTab).toContainText("0");
    if (captureDir) await page.screenshot({ path: path.join(captureDir, "extensions-local-accounts.png") });

    // Install and enable Studio theme plugin to verify unified Theme card & Studio styles
    await page.getByRole("button", { name: "安装扩展" }).click();
    await page.getByRole("button", { name: "主题插件" }).click();
    await page.getByRole("button", { name: "安装 Studio" }).click();
    const studioCard = page.locator('[data-theme-plugin="studio"]');
    await expect(studioCard).toBeVisible();
    const studioSwitch = studioCard.getByRole("switch", { name: "启用 Studio" });
    await expect(studioSwitch).not.toBeChecked();
    await expect(studioCard.locator("[data-extension-footer]")).not.toContainText(/已启用|未启用/);
    await expect(cards).toHaveCount(2);

    if (captureDir) {
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(captureDir, "extensions-light-with-studio.png") });
    }

    await studioSwitch.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-family", "studio");
    await expect(studioSwitch).toBeChecked();
    await expect(studioCard.locator("[data-extension-footer]")).not.toContainText(/已启用|未启用/);
    const schedulerSwitch = cards.filter({ hasText: "多账号调度" }).getByRole("switch");
    await schedulerSwitch.click();
    const disclosure = page.getByRole("button", { name: "扩展页面", exact: true });
    const schedulerNav = page.locator('[data-nav-id="plugin:account-scheduler"]');
    await expect(schedulerNav).toBeVisible();
    await disclosure.click();
    await expect(schedulerNav).toBeHidden();
    await disclosure.click();
    await expect(schedulerNav).toBeVisible();
    await schedulerSwitch.click();

    if (captureDir) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(captureDir, "extensions-studio-light.png") });
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(captureDir, "extensions-studio-dark.png") });
      await studioSwitch.click();
      await page.waitForTimeout(250);
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(captureDir, "extensions-dark.png") });
    }

    expect(errors).toEqual([]);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
