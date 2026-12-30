import { installThemePlugin, setThemePluginEnabled, themePluginCatalog } from "../../packages/core/src/theme/plugins";
import { createServer } from "node:http";
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { promisify } from "node:util";
import { execFile, spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import electronModule from "electron";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";

const projectRoot = path.resolve(__dirname, "..", "..");
const host = "127.0.0.1";
const startupTimeoutMs = 30_000;
const shutdownTimeoutMs = 10_000;
const hookTimeoutMs = (startupTimeoutMs * 3) + shutdownTimeoutMs + 20_000;
const electronExecutable = electronModule as unknown as string;

type ElectronCdpRuntime = {
  browser: Browser;
  cdpUrl: string;
  child: ElectronChild;
  gatewayPort: number;
  mainPage: Page;
  output: ProcessOutput;
  testHome: string;
};

type ElectronChild = ChildProcessByStdio<null, Readable, Readable>;
type ProcessOutput = {
  stderr: string;
  stdout: string;
};

let runtime: ElectronCdpRuntime | undefined;

test.skip(
  process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
  "Electron CDP E2E requires a desktop session on Linux."
);

test.beforeAll(async () => {
  test.setTimeout(hookTimeoutMs);
  runtime = await startElectronOverCdp();
});

test.afterAll(async () => {
  test.setTimeout(shutdownTimeoutMs + 5_000);
  const current = runtime;
  runtime = undefined;
  if (!current) {
    return;
  }

  try {
    await stopElectronOverCdp(current);
  } finally {
    removeElectronTestHome(current.testHome);
  }
});

test("exposes the desktop renderer through CDP", async () => {
  const current = requireRuntime();
  expect(current.cdpUrl).toBe(`http://${host}:${new URL(current.cdpUrl).port}`);
  expect(current.mainPage.url()).toContain("/pages/home/index.html");
  await expect(current.mainPage).toHaveTitle("miwu");
});

test("loads the Electron preload bridge and IPC contract", async () => {
  const current = requireRuntime();
  const page = current.mainPage;

  await page.waitForFunction(() => {
    return Boolean(window.miwu?.getAppInfo && document.querySelector("#root")?.childElementCount);
  });

  const appInfo = await page.evaluate(async () => window.miwu?.getAppInfo());
  expect(appInfo?.desktop).toBe(true);
  expect(appInfo?.name).toBe("miwu");
  expect(appInfo?.configDir).toContain(current.testHome);
  expect(appInfo?.configDbFile).toContain("config.sqlite");

  const config = await page.evaluate(async () => window.miwu?.getConfig());
  expect(config?.gateway.enabled).toBe(false);
  expect(config?.gateway.port).toBe(current.gatewayPort);
  expect(config?.routerEndpoint).toBe(`http://${host}:${current.gatewayPort}`);
  expect(config?.APIKEYS.some((item) => item.key === "sk-electron-cdp-legacy")).toBe(true);

  const gatewayStatus = await page.evaluate(async () => window.miwu?.getGatewayStatus());
  expect(gatewayStatus?.state).toBe("stopped");

  const polls = await page.evaluate(async () => {
    const api = window.miwu;
    if (!api?.pollRequestLogs || !api.pollRoutingLogs) throw Error("Missing log polling bridge");
    const page = await api.pollRequestLogs({});
    const routing = await api.pollRoutingLogs();
    return {
      total: page.snapshot?.total,
      recent: routing.snapshot?.items.length,
      pageUnchanged: !(await api.pollRequestLogs({}, page.revision)).snapshot,
      routingUnchanged: !(await api.pollRoutingLogs(routing.revision)).snapshot
    };
  });
  expect(polls).toEqual({ total: 0, recent: 0, pageUnchanged: true, routingUnchanged: true });

  const configDir = path.join(current.testHome, ".miwu");
  const configDbFile = path.join(configDir, "config.sqlite");
  expect(existsSync(configDbFile)).toBe(true);
  expect(existsSync(path.join(configDir, "config.json"))).toBe(false);
  expect(existsSync(path.join(current.testHome, "user-data", "api-keys.sqlite"))).toBe(false);

  const tables = readSqliteRows<{ name: string }>(
    configDbFile,
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  );
  expect(tables.map((item) => item.name)).toEqual(expect.arrayContaining([
    "api_keys",
    "app_config",
    "config_schema_migrations",
    "legacy_storage_backups",
    "runtime_state"
  ]));
});

test("desktop switch policy stays local to Codex and leaves gateway settings intact", async () => {
  const { mainPage: page } = requireRuntime();
  const before = await page.evaluate(async () => {
    const language = localStorage.getItem("miwu.ui.language");
    const config = await window.miwu!.getConfig();
    const { auto } = await window.miwu!.manageSchedulerAccounts({ action: "auto-status", vendor: "codex" });
    localStorage.setItem("miwu.ui.language", "zh");
    return { language, config, auto };
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const open = async () => {
    await page.reload();
    await button("配置").click();
    await button("添加 Agent").click();
    await page.getByRole("dialog").getByRole("button", { name: "Codex", exact: true }).click();
    await button("切换账号").click();
  };
  try {
    await open();
    const strategy = page.getByRole("combobox", { name: "切号策略" });
    const threshold = page.getByRole("combobox", { name: "切换条件" });
    const toggle = page.getByRole("switch", { name: "自动切换账号" });
    await expect(strategy).toHaveValue("quota");
    await strategy.selectOption("earliest-reset");
    await expect(strategy).toHaveValue("earliest-reset");
    await threshold.selectOption("10");
    await expect(threshold).toHaveValue("10");
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(page.getByRole("checkbox", { name: /同时自动切换 Codex 系统登录/ })).not.toBeChecked();
    await button("网关接入").click();
    await expect(strategy).toHaveCount(0);
    await open();
    await expect(strategy).toHaveValue("earliest-reset");
    await expect(threshold).toHaveValue("10");
    await expect(toggle).toBeChecked();
    const after = await page.evaluate(() => window.miwu!.getConfig());
    expect(after.plugins).toEqual(before.config.plugins);
    expect(after.Providers).toEqual(before.config.Providers);
  } finally {
    await page.evaluate(async ({ language, auto }) => {
      if (language === null) localStorage.removeItem("miwu.ui.language");
      else localStorage.setItem("miwu.ui.language", language);
      await window.miwu!.manageSchedulerAccounts({ action: "auto-switch", vendor: "codex",
        enabled: !!auto?.enabled, policy: auto?.policy });
    }, before);
    await page.reload();
  }
});

test("desktop account management imports a selected folder login without switching system auth", async () => {
  const { mainPage: page, testHome } = requireRuntime();
  const before = await page.evaluate(async () => {
    const language = localStorage.getItem("miwu.ui.language");
    localStorage.setItem("miwu.ui.language", "zh");
    await window.miwu!.manageSchedulerAccounts({action: "pool-list", vendor: "codex"});
    return {language, config: await window.miwu!.getConfig()};
  });
  const folder = path.join(testHome, "scheduler-import");
  mkdirSync(folder);
  const token = "fixture." + Buffer.from(JSON.stringify({sub:"sample", email:"sample@example.test"})).toString("base64url") + ".fixture";
  const original = JSON.stringify({tokens:{account_id:"sample", access_token:token}});
  writeFileSync(path.join(folder, "sample.json"), original);
  // Model the directory already selected via the shared native folder picker.
  runElectronNode(`
    const db = new (require("node:sqlite").DatabaseSync)(process.env.MIWU_E2E_SQLITE_FILE);
    db.prepare("INSERT OR REPLACE INTO account_folders VALUES ('codex', ?)").run(require("node:fs").realpathSync(process.env.MIWU_E2E_SQLITE_QUERY));
    db.close();`, path.join(testHome, "user-data", "native-accounts.sqlite"), folder);
  try {
    await page.reload();
    await page.locator('[data-nav-id="extensions"]').click();
    const schedulerCard = page.locator("[data-extension-card]").filter({hasText: "多账号调度"});
    if (!(await schedulerCard.getByRole("switch").isChecked())) await schedulerCard.getByRole("switch").click();
    await schedulerCard.getByRole("button", {name: "打开页面"}).click();
    await page.locator('[data-plugin-page="plugin:account-scheduler"] button[aria-label="账号管理"]').click();
    const dialog = page.getByRole("dialog", {name: "账号管理"});
    await expect(dialog.getByRole("button", {name: "更换文件夹"})).toBeVisible();
    await expect(dialog.getByRole("button", {name: "新建代理池"})).toBeVisible();
    await expect(dialog.getByRole("button", {name: /切换账号|重新登录|添加 Codex|添加 Claude/})).toHaveCount(0);
    await dialog.getByRole("button", {name: "导入并勾选"}).click();
    await expect(dialog.getByRole("checkbox", {name: "调度 sample@example.test"})).toBeChecked();
    await dialog.getByRole("spinbutton", {name: /并发上限/}).fill("3");
    await dialog.getByRole("button", {name: "保存设置"}).click();
    await expect.poll(async () => page.evaluate(async () => (await window.miwu!.getConfig()).Providers
      .some(p => p.credentials?.some(c => c.name === "sample@example.test" && c.enabled)))).toBe(true);
    expect(readFileSync(path.join(folder, "sample.json"), "utf8")).toBe(original);
    expect(existsSync(path.join(testHome, ".codex", "auth.json"))).toBe(false);
  } finally {
    await page.evaluate(async ({config, language}) => {
      if (language === null) localStorage.removeItem("miwu.ui.language");
      else localStorage.setItem("miwu.ui.language", language);
      const api = window.miwu!;
      config.configRevision = (await api.getConfig()).configRevision;
      await api.saveConfig(config, {applyProfile: false});
      await api.manageSchedulerAccounts({action: "pool-clear", vendor: "codex"});
      const login = (await api.manageSchedulerAccounts({action: "list"})).accounts.find(a => a.label === "sample@example.test");
      if (login) await api.manageSchedulerAccounts({action: "logout", id: login.id});
    }, before);
    await page.reload();
  }
});

test("desktop scheduler excludes ordinary API keys from managed account decisions", async () => {
  const { mainPage: page, gatewayPort } = requireRuntime();
  const before = await page.evaluate(async () => ({
    config: await window.miwu!.getConfig(), language: localStorage.getItem("miwu.ui.language")
  }));
  const upstream = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "chat_live", object: "chat.completion", model: "one",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }));
  });
  await new Promise<void>(resolve => upstream.listen(0, host, resolve));
  try {
    const address = upstream.address() as net.AddressInfo;
    const example = path.join(projectRoot, "examples/plugins/request-summary");
    const manifest = JSON.parse(readFileSync(path.join(example, "plugin.json"), "utf8"));
    const state = await page.evaluate(async ({ port, plugin }) => {
      localStorage.setItem("miwu.ui.language", "zh");
      const config = await window.miwu!.getConfig();
      config.gateway.enabled = true;
      config.proxy.upstream.mode = "none";
      config.Providers = [{ name: "Lab", id: "lab", api_base_url: "http://127.0.0.1:" + port + "/v1",
        models: ["one"], type: "openai_chat_completions",
        credentials: [{ id: "lab-key", label: "Lab account", api_key: "test-fixture-key" }] }];
      config.plugins = [{ id: "account-scheduler", enabled: true, config: {
        defaultPolicy: { strategy: "earliest-reset" }
      } }, plugin];
      await window.miwu!.saveConfig(config, { applyProfile: false });
      return (await window.miwu!.startGateway()).state;
    }, { port: address.port, plugin: { ...manifest, enabled: true, module: path.join(example, manifest.module) } });
    expect(state).toBe("running");
    await page.reload();
    await page.locator('[data-nav-id="plugin:account-scheduler"]').click();
    const view = page.locator('[data-view="plugin:account-scheduler"]');
    await expect(view).toContainText("还没有调度账号");
    const response = await fetch(`http://${host}:${gatewayPort}/v1/chat/completions`, {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer sk-electron-cdp-legacy" },
      body: JSON.stringify({ model: "Lab/one", messages: [{ role: "user", content: "private-text" }], stream: false })
    });
    expect(response.status, await response.text()).toBe(200);
    await view.getByRole("tab", { name: "最近调度" }).click();
    await expect(view).toContainText("暂无账号调度记录");
    await expect(view).not.toContainText("Lab account");
    await expect(view).not.toContainText("private-text");
    await expect(view).not.toContainText("test-fixture-key");
    if (process.env.MIWU_CAPTURE_DIR) await page.screenshot({ path: path.join(process.env.MIWU_CAPTURE_DIR, "scheduler-live.png") });
    const contributed = page.locator('[data-nav-id="plugin:request-summary"]');
    await contributed.click();
    const summary = page.locator('[data-view="plugin:request-summary"]');
    await expect(summary.getByRole("heading", { name: "请求统计" })).toBeVisible();
    await expect(summary.getByRole("row").filter({ hasText: "completions" }).getByRole("cell").nth(1)).toHaveText("1", { timeout: 10000 });
    await expect(summary.getByRole("row").filter({ hasText: "completions" })).toContainText("100%");
    if (process.env.MIWU_CAPTURE_DIR) await page.screenshot({ path: path.join(process.env.MIWU_CAPTURE_DIR, "plugin-live.png") });
    await summary.getByRole("button", { name: "重置统计" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "确认", exact: true }).click();
    await expect(summary).toContainText("等待第一条请求");
    await page.evaluate(() => window.miwu!.stopGateway());
    await expect(contributed).toHaveCount(0);
    await expect(page.locator('[data-view="extensions"]')).toBeVisible();
    await page.locator('[data-nav-id="plugin:account-scheduler"]').click();
    await expect(view).toContainText("网关已停止");
    await expect(view).not.toContainText("Lab account");
  } finally {
    upstream.closeAllConnections();
    upstream.close();
    await page.evaluate(async ({ config, language }) => {
      await window.miwu!.stopGateway();
      if (language === null) localStorage.removeItem("miwu.ui.language");
      else localStorage.setItem("miwu.ui.language", language);
      config.configRevision = (await window.miwu!.getConfig()).configRevision;
      await window.miwu!.saveConfig(config, { applyProfile: false });
    }, before);
    await page.reload();
  }
});

test("theme preview reaches a new native tray window and rolls back without touching configuration", async ({},testInfo) => {
  test.skip(process.platform !== "darwin" && process.platform !== "win32");
  const { mainPage, browser } = requireRuntime();
  await mainPage.waitForFunction(() => !!window.miwu?.getAppearance);
  const original = await mainPage.evaluate(() => window.miwu!.getAppearance!());
  const studio = setThemePluginEnabled(installThemePlugin(original, themePluginCatalog.studio.manifest), "studio", true);
  const config = await mainPage.evaluate(() => window.miwu!.getConfig());
  try {
    await mainPage.evaluate(value => window.miwu!.previewAppearance!({ ...value, trayMode:"light", trayLight:"studio.light" }, "dark"),studio);
    expect(await mainPage.evaluate(() => window.miwu!.openThemeTray!())).toBe(true);
    const findTray = () => browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().includes("/pages/tray/"));
    await expect.poll(() => !!findTray()).toBe(true);
    const tray = findTray()!;
    await expect(tray.locator("html")).toHaveAttribute("data-color-theme","studio.light");
    await expect(tray.locator(".tray-shell")).toHaveCSS("background-color","rgb(229, 229, 235)");
    await expect(tray.locator("html")).toHaveAttribute("data-theme-family", "studio");
    await expect.poll(() => tray.evaluate(() => !!document.querySelector<HTMLLinkElement>("#miwu-theme-plugin")?.sheet)).toBe(true);
    await tray.screenshot({ path: testInfo.outputPath("studio-tray.png"), animations: "disabled" });
    await mainPage.evaluate(value => window.miwu!.previewAppearance!({
      ...value, trayMode: "dark", trayDark: "studio.dark"
    }, "light"), studio);
    await expect(tray.locator(".tray-shell")).toHaveCSS("background-color", "rgb(48, 49, 57)");
    await tray.screenshot({ path: testInfo.outputPath("studio-night-tray.png"), animations: "disabled" });
    expect(await mainPage.evaluate(()=>window.miwu!.getAppearance!())).toEqual(original);
    await mainPage.evaluate(()=>window.miwu!.previewAppearance!(null));
    await expect(tray.locator("html")).toHaveAttribute("data-color-theme",/^miwu\./);
    await expect(tray.locator("#miwu-theme-plugin")).toHaveCount(0);
    await mainPage.evaluate(value=>window.miwu!.saveAppearance!({...value,trayMode:"dark",trayDark:"nord.dark"}),original);
    await expect(tray.locator("html")).toHaveAttribute("data-color-theme","nord.dark");
    expect(await mainPage.evaluate(()=>window.miwu!.getConfig())).toEqual(config);
  } finally {
    await mainPage.evaluate(value=>window.miwu!.saveAppearance!(value),original);
    await mainPage.bringToFront();
  }
});

test("opens Configuration without providers and Overview on the next launch with a provider", async () => {
  const { mainPage: page } = requireRuntime();
  await expect(page.locator('[data-view="providers"]')).toBeVisible();
  const original = await page.evaluate(() => window.miwu!.getConfig());
  expect(original.Providers).toHaveLength(0);
  try {
    await page.evaluate(async config => {
      config.Providers = [{
        api_base_url: "http://127.0.0.1:9/v1",
        models: ["test-model"],
        name: "Local",
        type: "openai_chat_completions"
      }];
      await window.miwu!.saveConfig(config, { applyProfile: false });
    }, original);
    await page.reload();
    await expect(page.locator('[data-view="overview"]')).toBeVisible();
    await expect(page.locator(".oa-heat")).toBeVisible();
  } finally {
    await page.evaluate(async config => {
      config.configRevision = (await window.miwu!.getConfig()).configRevision;
      await window.miwu!.saveConfig(config, { applyProfile: false });
    }, original);
    await page.reload();
    await expect(page.locator('[data-view="providers"]')).toBeVisible();
  }
});

test("bundled miwu-app manages the running desktop without Node on PATH", async () => {
  test.setTimeout(120_000);
  const { mainPage: page, testHome } = requireRuntime();
  const info = await page.evaluate(() => window.miwu!.getAppInfo());
  const original = await page.evaluate(() => window.miwu!.getConfig());
  const launcher = info.cliPath!;
  expect(launcher).toContain(testHome);
  await expect.poll(() => existsSync(launcher)).toBe(true);
  const cliOptions = {
    shell: process.platform === "win32", encoding: "utf8" as const,
    env: {
      ...process.env, HOME: testHome, PATH: path.dirname(launcher), MIWU_NODE_BIN: "",
      MIWU_INTERNAL_HOME_DIR: testHome, MIWU_INTERNAL_APP_DATA_DIR: path.join(testHome, "app-data"),
      MIWU_INTERNAL_USER_DATA_DIR: path.join(testHome, "user-data")
    }
  };
  // Keep Playwright's CDP event loop free to attach and resume newly created browser windows.
  async function browserCli(args: string[]) {
    const { stdout } = await promisify(execFile)(launcher, args, { ...cliOptions, timeout: 20_000 });
    expect(stdout).not.toContain("test-upstream-secret");
    return JSON.parse(stdout);
  }
  function cli(args: string[], input = "") {
    const result = spawnSync(launcher, args, { ...cliOptions, timeout: 10_000, input });
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    expect(result.stdout).not.toContain("test-upstream-secret");
    return JSON.parse(result.stdout);
  }
  try {
    expect(cli(["help", "--json"])).toMatchObject({ command: "miwu-app", executable: launcher });
    expect(cli(["rpc", "call", "getAppInfo"]).desktop).toBe(true);
    cli(["rpc", "call", "setLanguagePreference", "-"], '["en"]');
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.locator(".app-window-controls").getByRole("button", { name: "Settings" }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    const card = settings.locator("section").filter({ has: page.getByRole("heading", { name: "Let AI use miwu" }) }).last();
    const preview = card.locator("pre");
    await expect(preview).toBeHidden();
    await card.getByText("Preview prompt").click();
    await expect(preview).toBeVisible();
    const copied = await card.getByRole("button", { name: "Copy prompt" }).evaluate(button => {
      if (!(button instanceof HTMLButtonElement)) throw new Error("Expected a copy button");
      // Capture the write without replacing the user's clipboard.
      const clipboard = navigator.clipboard;
      let text = "";
      clipboard.writeText = async value => { text = value; };
      try {
        button.click();
        return text;
      } finally {
        Reflect.deleteProperty(clipboard, "writeText");
      }
    });
    expect(copied).toBe(await preview.textContent());
    expect(copied).toContain(launcher);
    for (const step of ["help --json", "help <group> --json", "help <group> <action> --json", "--dry-run"]) {
      expect(copied).toContain(step);
    }
    const desktop = cli(["help", "desktop", "window", "--json"]);
    expect(desktop.methods.showDesktopPage.requires).toBe("desktop");
    const state = cli(["help", "rpc", "getDesktopState", "--json"]).method.argv;
    expect(cli(state)).toMatchObject({ page: "settings.general", language: "en" });
    cli(["rpc", "call", "showDesktopPage", "-"], '["settings.toolhub"]');
    await expect(settings).toBeHidden();
    await expect(page.getByRole("heading", { name: "Built-in tools", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "MCP servers", exact: true })).toBeVisible();
    expect(cli(state).page).toBe("toolhub");
    cli(["rpc", "call", "showDesktopPage", "-"], '["providers"]');
    await expect(settings).toBeHidden();
    const capture = cli(["rpc", "describe", "captureElementPng"]).example;
    capture[1] = path.join(testHome, "view.png");
    expect(cli(["rpc", "call", "captureElementPng", "-"], JSON.stringify(capture)).file).toBe(capture[1]);
    expect(readFileSync(capture[1]).subarray(1, 4).toString()).toBe("PNG");
    const backup = path.join(testHome, "backup.json");
    expect(cli(["rpc", "call", "exportData", "-", "--confirm"], JSON.stringify([backup])).file).toBe(backup);
    expect(JSON.parse(readFileSync(backup, "utf8")).kind).toBe("miwu-data-export");
    expect(cli(["gateway", "status"]).owner).toBe("desktop");
    const project = path.join(testHome, "demo-route");
    expect(cli(["plugin", "docs", "develop", "--json"]).usage).toContain("miwu-app plugin check ./hello");
    cli(["plugin", "init", project]);
    expect(cli(["plugin", "check", project]).ok).toBe(true);
    expect(cli(["plugin", "debug", project, "--path", "/plugins/demo-route/health", "--confirm"]).response.body.ok).toBe(true);
    const browserProject = path.join(testHome, "demo-browser");
    const screenshot = path.join(testHome, "browser.png");
    cli(["plugin", "init", browserProject, "--template", "browser"]);
    const debug = ["plugin", "debug", browserProject, "--browser", "fixture", "--confirm"];
    const result = await browserCli([...debug, "--mode", "browser", "--screenshot", screenshot]);
    expect(result.meters[0].remaining).toBe(42.5);
    expect(result.browser.network.some((event: {status?: number}) => event.status === 200)).toBe(true);
    expect(readFileSync(screenshot).subarray(1, 4).toString()).toBe("PNG");
    const browserEntry = path.join(browserProject, "index.cjs");
    const originalBrowserEntry = readFileSync(browserEntry);
    writeFileSync(browserEntry, `
      module.exports = async ctx => {
        const url = ctx.pluginConfig.url;
        const page = await ctx.browser.open({ url });
        const rejects = async promise => {
          try { await promise; } catch { return; }
          throw Error("Expected a denied operation");
        };
        try {
          await rejects(ctx.browser.open({ url, session: "shared" }));
          await rejects(page.goto("https://outside.invalid"));
          await rejects(page.screenshot());
          await page.goto(url + "/account?secret=hidden");
          if (await page.url() !== url + "/account") throw Error("Unexpected page URL");
          await page.fill("#query", "Hello");
          await page.click("#refresh");
          if (await page.text("#result") !== "Hello") throw Error("Form input failed");
        } finally { await page.close(); }
        await rejects(page.text("#balance"));
      };
    `);
    const checked = await browserCli([...debug, "--mode", "setup"]);
    expect(checked.state).toBe("loaded");
    expect(JSON.stringify(checked.browser)).not.toContain("secret");
    writeFileSync(browserEntry, originalBrowserEntry);
    expect(cli(["plugin", "install", project, "--confirm"]).owner).toBe("desktop");
    expect(cli(["plugin", "status", "demo-route"]).plugins[0].installed).toBe(true);
    const app = path.join(testHome, "demo-app");
    cli(["plugin", "init", app, "--template", "app"]);
    expect(cli(["plugin", "debug", app, "--confirm"]).response.body.id).toBe("demo-app");
    const appManifest = path.join(app, "plugin.json");
    const manifest = JSON.parse(readFileSync(appManifest, "utf8"));
    manifest.permissions.push("browser");
    writeFileSync(appManifest, JSON.stringify(manifest));
    writeFileSync(path.join(app, "index.mjs"), `
      export default async function handle(request, { browser }) {
        const page = await browser.open({ url: "fixture" });
        try {
          return { type: "json", body: JSON.stringify(await page.read({ amount: "#balance" })) };
        } finally { await page.close(); }
      }
    `);
    const appDebug = await browserCli(["plugin", "debug", app, "--browser", "fixture", "--confirm"]);
    expect(appDebug.response.body.amount).toBe("42.50");
    expect(cli(["provider", "add", "--url", "http://127.0.0.1:9/v1", "--model", "one", "--name", "desktop-cli-lab", "--stdin"], "test-upstream-secret").owner).toBe("desktop");
    cli(["model", "add", "desktop-cli-lab", "two"]);
    cli(["agent", "add", "codex", "--name", "cli-review", "--model", "desktop-cli-lab/two"]);
    const saved = await page.evaluate(() => window.miwu!.getConfig());
    expect(saved.Providers.at(-1)?.models).toEqual(["one", "two"]);
    expect(saved.profile.profiles.at(-1)?.model).toBe("desktop-cli-lab/two");
    await expect(page.getByText("desktop-cli-lab", { exact: true }).first()).toBeVisible();
    const quota = { type: "local-estimate", windows: [
      { id: "daily", label: "Daily limit", limit: 100, unit: "requests", window: "daily" }
    ] };
    cli(["tray", "preset", "minimal", "--confirm"]);
    cli(["tray", "update", "account", "--variant", "arc"]);
    cli(["balance", "add", "desktop-cli-lab", "--data", "-", "--show", "both", "--confirm"], JSON.stringify(quota));
    expect(cli(["balance", "refresh", "desktop-cli-lab"])[0].meters[0]).toMatchObject({ id: "daily", limit: 100 });
    cli(["tray", "set", "--tokens", "true", "--token-rate", "true", "--style", "compact", "--balance", "desktop-cli-lab", "--meter", "daily"]);
    cli(["overview", "update", "account-balance", "--providers", "desktop-cli-lab", "--variant", "compact", "--size", "2:2", "--position", "1"]);
    expect(await page.evaluate(() => window.miwu!.getConfig())).toMatchObject({
      trayShowTokenRate: true,
      trayText: { showTokens: true, style: "compact", balance: { provider: "desktop-cli-lab", meterId: "daily" } },
      trayWindowModules: ["header", "account", "footer"]
    });
    cli(["rpc", "call", "showDesktopPage", "-"], '["overview"]');
    const panel = page.locator('[data-overview-widget-id="account-balance"]');
    await expect(panel).toContainText("desktop-cli-lab");
    await expect(panel.locator('[data-account-variant="compact"]')).toBeVisible();
    const board = page.locator("[data-overview-chart-id]");
    await expect(board).toHaveCount(5);
    const grid = page.locator("[data-overview-widget-grid]");
    const tiles = grid.locator("[data-overview-item-id]");
    const balance = grid.locator('[data-overview-item-id="account-balance"]');
    await expect(tiles.nth(1)).toHaveAttribute("data-overview-item-id", "account-balance");
    const moveBalance = balance.locator('[data-handle="move"]');
    await balance.hover();
    await moveBalance.dragTo(tiles.first(), { targetPosition: { x: 60, y: 70 } });
    await expect(tiles.first()).toHaveAttribute("data-overview-item-id", "account-balance");
    await expect(grid).toHaveAttribute("aria-busy", "false");
    expect(cli(["overview", "layout"]).layout[0].id).toBe("account-balance");
    const corner = (await balance.locator('[data-handle="resize"]').boundingBox())!;
    const before = (await balance.boundingBox())!;
    await page.mouse.move(corner.x + 8, corner.y + 8);
    await page.mouse.down();
    await page.mouse.move(corner.x - before.width / 2, corner.y);
    await expect(balance).toHaveAttribute("data-size", "1:2");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(balance).toHaveAttribute("data-size", "2:2");
    await page.mouse.move(corner.x + 8, corner.y + 8);
    await page.mouse.down();
    await page.mouse.move(corner.x - before.width / 2, corner.y - before.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect(balance).toHaveAttribute("data-size", "1:1");
    await expect(grid).toHaveAttribute("aria-busy", "false");
    expect((await balance.boundingBox())!.height).toBeLessThan(before.height);
    expect(cli(["overview", "get", "account-balance"]).size).toBe("1:1");
    const heat = grid.locator('[data-overview-item-id="request-heatmap"]');
    await heat.locator('[data-handle="move"]').press("ArrowLeft");
    await expect(tiles.first()).toHaveAttribute("data-overview-item-id", "request-heatmap");
    await expect(grid).toHaveAttribute("aria-busy", "false");
    expect(cli(["overview", "list"]).layout[1]).toMatchObject({ id: "account-balance", size: "1:1" });
    cli(["overview", "update", "account-balance", "--position", "5", "--size", "2:2"]);
    await expect(tiles.last()).toHaveAttribute("data-overview-item-id", "account-balance");
    cli(["overview", "add", "model-mix", "--id", "token-share", "--metric", "tokens", "--variant", "donut", "--size", "3:2"]);
    cli(["overview", "move", "token-share", "0"]);
    await expect(board.first()).toHaveAttribute("data-overview-chart-id", "token-share");
    await expect(board.first().locator(".oa-donut")).toBeVisible();
    const editCharts = page.getByRole("button", { name: "Customize layout" });
    await editCharts.click();
    const editor = page.getByRole("dialog", { name: "Customize layout" });
    const row = editor.locator('[data-chart-editor-id="token-share"]');
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Move down" }).click();
    await row.getByRole("button", { name: "Width × height" }).click();
    await page.getByRole("listbox").getByRole("option", { name: "2 × 3" }).click();
    await row.getByRole("button", { name: "Style" }).click();
    await page.getByRole("listbox").getByRole("option", { name: "Bars" }).click();
    await editor.locator('[data-chart-editor-id="model-mix"]').getByRole("button", { name: "Remove widget" }).click();
    await editor.locator('[data-chart-editor-id="route-flow"]').getByRole("button", { name: "Hide widget" }).click();
    await editor.getByRole("button", { name: "Add widget" }).click();
    await editor.getByRole("button", { name: "Save layout" }).click();
    await expect(editor).toBeHidden();
    await expect(board.nth(1)).toHaveAttribute("data-size", "2:3");
    const layout = cli(["overview", "list"]);
    expect(layout.charts.map((chart: { id: string }) => chart.id)).toEqual([
      "request-heatmap", "token-share", "requests-failures", "model-performance", "route-flow", "request-heatmap-2"
    ]);
    expect(layout.charts[1]).toMatchObject({ metric: "tokens", variant: "bars", size: "2:3" });
    expect(layout.charts[4].enabled).toBe(false);
    expect(layout.widgets[0].variant).toBe("compact");
    await editCharts.click();
    await editor.getByRole("button", { name: "Reset layout" }).click();
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(board.nth(1)).toHaveAttribute("data-overview-chart-id", "token-share");
    await editCharts.click();
    await editor.getByRole("button", { name: "Add widget" }).click();
    cli(["overview", "reset-charts", "--confirm"]);
    await expect(editor.getByRole("alert")).toContainText("layout changed elsewhere");
    await expect(editor.getByRole("button", { name: "Save layout" })).toBeDisabled();
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(board.nth(1)).toHaveAttribute("data-overview-chart-id", "model-mix");
    cli(["provider", "add", "--url", "http://127.0.0.1:9/v1", "--model", "one", "--name", "desktop-cli-other"]);
    cli(["overview", "update", "account-balance", "--providers", '["desktop-cli-lab","desktop-cli-other"]', "--position", "1"]);
    await expect(tiles.nth(1)).toHaveAttribute("data-overview-item-id", "account-balance");
    await editCharts.click();
    await editor.getByRole("button", { name: /Split accounts/ }).click();
    await editor.getByRole("button", { name: "Save layout" }).click();
    await expect(editor).toBeHidden();
    await expect(tiles.nth(2)).toHaveAttribute("data-overview-item-id", "account-balance-2");
    expect(cli(["overview", "get", "account-balance-2"]).accountProvider).toBe("desktop-cli-other");
    const dashboard = createServer((request, res) => {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
      if (request.url === "/login") {
        res.end(`<button onclick="localStorage.setItem('signedIn','yes')">Continue</button>`);
      } else {
        res.end(`<strong id="balance">0</strong><span id="unit">USD</span>
          <script>if (localStorage.getItem('signedIn') === 'yes') document.querySelector('#balance').innerText = '73.25';</script>`);
      }
    });
    await new Promise<void>(resolve => dashboard.listen(0, host, resolve));
    try {
      const address = dashboard.address();
      if (!address || typeof address === "string") throw Error("No test dashboard address");
      const url = "http://" + host + ":" + address.port;
      cli(["plugin", "install", browserProject, "--confirm"]);
      cli(["plugin", "grant-browser", "demo-browser", "--data", "-", "--confirm"], JSON.stringify({ origins: [url] }));
      cli(["balance", "add", "desktop-cli-other", "--data", "-", "--confirm"], JSON.stringify({
        type: "plugin", id: "web", pluginId: "demo-browser", connectorId: "balance", options: { url }
      }));
      await browserCli(["gateway", "start"]);
      expect(cli(["plugin", "status", "demo-route"]).plugins[0]).toMatchObject({
        state: "loaded", routes: [{ id: "health", path: "/plugins/demo-route/health" }]
      });
      expect(cli(["plugin", "status", "demo-browser"]).plugins[0]).toMatchObject({ state: "loaded", browser: true });
      for (const cancel of [true, false]) {
        const loginPage = page.context().waitForEvent("page", { predicate: async tab => {
          await tab.waitForLoadState("domcontentloaded");
          return tab.url() === url + "/login";
        }, timeout: 6000 });
        const login = browserCli(["plugin", "login", "demo-browser", "--url", url + "/login", "--confirm"]);
        await Promise.all([
          cancel ? expect(login).rejects.toThrow(/login cancelled/) : expect(login).resolves.toMatchObject({ handoff: "completed" }),
          loginPage.then(async tab => {
            if (!cancel) await tab.getByRole("button", { name: "Continue" }).click();
            const controls = () => page.context().pages().find(other =>
              other.url().startsWith("data:text/html") && other.url().includes("miwu.invalid%2Ffinish"));
            await expect.poll(() => Boolean(controls())).toBe(true);
            await controls()!.getByRole("link", { name: cancel ? /Cancel|取消/ : /Finish sign-in|完成登录/ }).click();
            await expect.poll(() => Boolean(controls())).toBe(false);
          })
        ]);
      }
      const account = await browserCli(["balance", "refresh", "desktop-cli-other"]);
      expect(account[0].meters).toContainEqual(expect.objectContaining({ remaining: 73.25, unit: "USD" }));
      await browserCli(["plugin", "revoke-browser", "demo-browser", "--confirm"]);
      expect(cli(["plugin", "status", "demo-browser"]).plugins[0]).toMatchObject({ browser: false, browserGrant: null });
    } finally {
      await browserCli(["gateway", "stop", "--confirm"]);
      dashboard.close();
      dashboard.closeAllConnections();
    }
  } finally {
    cli(["rpc", "call", "setLanguagePreference", "-"], '["system"]');
    await page.evaluate(async config => {
      config.configRevision = (await window.miwu!.getConfig()).configRevision;
      await window.miwu!.saveConfig(config, { applyProfile: false });
    }, original);
    await page.reload();
  }
});

test("starts the managed gateway from IPC without runtime config JSON", async () => {
  const current = requireRuntime();
  const status = await current.mainPage.evaluate(async () => {
    const config = await window.miwu?.getConfig();
    if (!config) {
      throw new Error("Config bridge is unavailable.");
    }
    config.Providers = [{
      api_base_url: "http://127.0.0.1:9/v1",
      api_key: "e2e-provider-key",
      id: "electron-cdp-provider",
      models: ["electron-cdp-model"],
      name: "Electron CDP Provider",
      type: "openai_chat_completions"
    }];
    config.preferredProvider = "Electron CDP Provider";
    config.gateway.enabled = true;
    await window.miwu?.saveConfig(config, { applyProfile: false });
    // Saving settings leaves a stopped desktop gateway idle.
    await window.miwu!.startGateway();
    return window.miwu?.getGatewayStatus();
  });

  expect(status?.state).toBe("running");
  const configDir = path.join(current.testHome, ".miwu");
  expect(existsSync(path.join(configDir, "gateway.config.json"))).toBe(false);
  expect(existsSync(path.join(configDir, "gateway-runtime.json"))).toBe(false);

  const runtimeMarker = readGatewayRuntimeMarker(path.join(configDir, "config.sqlite"));
  expect(runtimeMarker).toMatchObject({
    pid: expect.any(Number),
    runtimeId: expect.any(String)
  });

  await current.mainPage.evaluate(() => window.miwu?.stopGateway());

  expect(readGatewayRuntimeMarker(path.join(configDir, "config.sqlite"))).toBeUndefined();
});

test("applies Workbuddy profiles through the desktop bridge", async () => {
  const current = requireRuntime();
  const profileId = "workbuddy-e2e";
  const result = await current.mainPage.evaluate(async (input) => {
    const config = await window.miwu?.getConfig();
    if (!config) {
      throw new Error("Config bridge is unavailable.");
    }
    config.APIKEYS = [];
    config.Providers = [{
      api_base_url: "http://127.0.0.1:9/v1",
      api_key: "e2e-provider-key",
      id: "workbuddy-e2e-provider",
      models: ["gpt-5-codex"],
      name: "Workbuddy E2E Provider",
      type: "openai_responses"
    }];
    config.preferredProvider = "Workbuddy E2E Provider";
    config.gateway.enabled = false;
    config.profile = {
      ...config.profile,
      enabled: true,
      profiles: [{
        agent: "workbuddy",
        cliMiddleware: true,
        codexCliPath: "",
        codexHome: "",
        configFile: "~/.workbuddy/config.toml",
        configFormat: "separate_profile_files",
        enabled: true,
        env: {},
        id: input.profileId,
        model: "Workbuddy E2E Provider/gpt-5-codex",
        name: "Workbuddy E2E",
        providerId: "miwu",
        providerName: "miwu",
        showAllSessions: true,
        scope: "miwu",
        surface: "app"
      }]
    };

    const saved = await window.miwu?.saveConfig(config, { applyProfile: false });
    const applyResult = await window.miwu?.applyProfile();
    return { applyResult, saved };
  }, { profileId });

  expect(result.saved?.profile.profiles).toHaveLength(1);
  expect(result.saved?.profile.profiles[0]?.agent).toBe("workbuddy");
  expect(result.saved?.profile.profiles[0]?.showAllSessions).toBe(false);
  expect(result.saved?.profile.profiles[0]?.surface).toBe("app");

  const workbuddyStatus = result.applyResult?.clients.find((client) => client.client === "workbuddy");
  expect(workbuddyStatus?.ok, workbuddyStatus?.message).toBe(true);

  const configDir = path.join(current.testHome, ".miwu");
  const profileHome = path.join(configDir, "profiles", profileId, "workbuddy");
  const configFile = path.join(profileHome, "config.toml");
  const launcherFile = path.join(
    configDir,
    "bin",
    process.platform === "win32"
      ? `miwu-codex-cli-stdio-${profileId}.cmd`
      : `miwu-codex-cli-stdio-${profileId}`
  );
  expect(workbuddyStatus?.path).toBe(configFile);

  const toml = readFileSync(configFile, "utf8");
  expect(toml).toContain('model_provider = "miwu"');
  expect(toml).toContain('model = "Workbuddy E2E Provider/gpt-5-codex"');
  expect(toml).toContain(`model_catalog_json = "${path.join(profileHome, "miwu-model-catalog.json")}"`);
  expect(toml).toContain(`base_url = "http://${host}:${current.gatewayPort}/v1"`);
  expect(toml).toContain('wire_api = "responses"');
  expect(toml).not.toContain("show_all_sessions = true");

  const workbuddyModelsFile = path.join(profileHome, "models.json");
  expect(existsSync(workbuddyModelsFile)).toBe(true);
  const workbuddyModels = JSON.parse(readFileSync(workbuddyModelsFile, "utf8"));
  expect(workbuddyModels.availableModels).toEqual(["Workbuddy E2E Provider/gpt-5-codex"]);
  expect(workbuddyModels.models).toHaveLength(1);
  expect(workbuddyModels.models[0]).toMatchObject({
    apiKey: "${MIWU_PROFILE_API_KEY}",
    id: "Workbuddy E2E Provider/gpt-5-codex",
    supportsToolCall: true,
    tags: ["chat", "custom"],
    url: `http://${host}:${current.gatewayPort}/v1`,
    vendor: "Workbuddy E2E Provider"
  });

  const launcher = readFileSync(launcherFile, "utf8");
  expect(launcher).toContain(profileHome);
  expect(launcher).toContain("WORKBUDDY_HOME");
  expect(launcher).toContain("WORKBUDDY_CONFIG_DIR");
  expect(launcher).toContain("CODEBUDDY_CONFIG_DIR");
  expect(launcher).toContain("MIWU_REAL_CODEX_CLI_PATH");
  expect(launcher).toContain("codebuddy");

  const virtualAuthFile = workbuddyVirtualAuthFile(profileHome);
  expect(existsSync(virtualAuthFile)).toBe(true);
  const virtualSession = JSON.parse(readFileSync(virtualAuthFile, "utf8"));
  expect(virtualSession.auth.accessToken).toBe("miwu-local-profile");
  expect(virtualSession.auth.domain).toBe("www.workbuddy.ai");
  expect(virtualSession.account.uid).toBe("miwu-local-profile");
  expect(virtualSession.accounts).toHaveLength(1);
  expect(virtualSession.allAccounts).toHaveLength(1);
});

test("connects Antigravity in the desktop routing workspace with its icon and both launch actions", async () => {
  const { mainPage: page, testHome, gatewayPort } = requireRuntime();
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    config.Providers = [{
      api_base_url: "http://127.0.0.1:9/v1",
      api_key: "e2e-provider-key",
      models: ["test-model"],
      name: "Local",
      type: "openai_chat_completions"
    }];
    config.preferredProvider = "Local";
    config.gateway.enabled = true;
    config.profile = { ...config.profile, enabled: true, profiles: [] };
    await window.miwu!.saveConfig(config, { applyProfile: false });
    localStorage.setItem("miwu.ui.language", "zh");
  });
  await page.reload();
  await page.getByRole("button", { name: "配置", exact: true }).click();
  await page.getByRole("button", { name: "添加 Agent", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "添加 Agent" });
  const connect = dialog.getByRole("button", { name: "Antigravity", exact: true });
  const logo = connect.getByAltText("Antigravity icon");
  await expect(logo).toHaveAttribute("src", /antigravity/i);
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await connect.click();
  const name = dialog.getByLabel("配置档案名称");
  await expect(name).toHaveValue("Antigravity");
  const back = dialog.getByRole("button", { name: "返回", exact: true });
  await back.click();
  await dialog.getByRole("button", { name: "Codex", exact: true }).click();
  await expect(name).toHaveValue("Codex");
  await back.click();
  await expect(logo).toBeVisible();
  await connect.click();
  await expect(name).toHaveValue("Antigravity");
  const add = dialog.getByRole("button", { name: "添加 Agent", exact: true });
  await expect(add).toBeDisabled();
  await dialog.getByRole("button", { name: /test-model/ }).click();
  await add.click();
  await expect(dialog).toBeHidden();

  const inspector = page.locator('aside[data-inspector-open="true"]');
  await expect(inspector.getByAltText("Antigravity icon")).toBeVisible();
  await expect(inspector.getByRole("button", { name: "CLI 和 APP" })).toBeVisible();
  const header = inspector.locator("header");
  const app = header.getByRole("button", { name: "启动 App", exact: true });
  const cli = header.getByRole("button", { name: "复制终端启动命令", exact: true });
  await expect(inspector.getByRole("button", { name: "启动 CLI" })).toHaveCount(0);
  await expect(app).toBeEnabled();
  await expect(cli).toBeEnabled();
  const profiles = await page.evaluate(async () => (await window.miwu!.getConfig()).profile.profiles);
  expect(profiles).toMatchObject([{ agent: "antigravity", model: "Local/test-model", scope: "miwu", surface: "auto" }]);
  const appPath = await page.evaluate(async () => (await window.miwu!.getAppInfo()).antigravityAppPath);
  expect(profiles[0].appPath).toBe(appPath);
  // Validate the desktop launcher command without starting an installed CLI.
  const command = await page.evaluate(async profileId =>
    (await window.miwu!.getProfileOpenCommand({ profileId, surface: "cli" })).command, profiles[0].id);
  expect(command).toMatch(/miwu-app.*Antigravity/);

  async function changeEntryMode(surface: "app" | "cli", executable?: string) {
    await inspector.getByRole("button", { name: surface === "app" ? "仅 App" : "仅 CLI", exact: true }).click();
    const pathInput = inspector.getByLabel("APP_PATH");
    await expect(pathInput).toHaveCount(surface === "app" ? 1 : 0);
    if (executable) {
      await pathInput.fill(executable);
      await pathInput.blur();
    }
    await expect.poll(() => page.evaluate(async () => {
      const profile = (await window.miwu!.getConfig()).profile.profiles[0];
      return { surface: profile.surface, appPath: profile.appPath };
    })).toMatchObject({ surface, ...(executable ? { appPath: executable } : {}) });
    await expect(app).toHaveCount(surface === "app" ? 1 : 0);
    await expect(cli).toHaveCount(surface === "cli" ? 1 : 0);
    await inspector.getByRole("tab", { name: "高级", exact: true }).click();
    await expect(inspector.getByText(/MIWU_AGY_BIN/)).toHaveCount(surface === "cli" ? 1 : 0);
    await inspector.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(inspector).toBeHidden();
    const node = page.locator(`[data-agent-id="${profiles[0].id}"]`);
    await expect(node.locator(".route-brand-icon img")).toHaveAttribute("src", /antigravity/i);
    await node.hover();
    await node.getByRole("button", { name: "Agent 详情" }).click();
    await expect(inspector).toBeVisible();
  }

  // Only launch the temporary POSIX fixture, never an installed copy of Antigravity.
  const stub = process.platform === "win32" ? undefined : path.join(testHome, "Antigravity");
  if (stub) {
    writeFileSync(stub, `#!/bin/sh
printf '%s\\n' "$AGY_LLM_GATEWAY_URL" "$AGY_LLM_GATEWAY_MODELS" "$MIWU_PROFILE_SURFACE" > "$0.launch"
exec sleep 30
`, { mode: 0o700 });
  }
  await changeEntryMode("app", stub);
  if (stub) {
    expect(await page.evaluate(async () => (await window.miwu!.getConfig()).profile.profiles[0].appPath)).toBe(stub);
    await app.click();
    await expect.poll(() => existsSync(stub + ".launch")).toBe(true);
    await header.getByRole("button", { name: "停止 App", exact: true }).click();
    await expect(app).toBeEnabled();
    expect(readFileSync(stub + ".launch", "utf8").trim().split("\n")).toEqual([
      `http://${host}:${gatewayPort}`, "Local/test-model", "app"
    ]);
    await page.evaluate(() => window.miwu!.stopGateway());
  }
  await changeEntryMode("cli");
  await inspector.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(inspector).toBeHidden();
});

test("tray text order persists after dragging the balance handle and using arrow keys", async () => {
  test.skip(process.platform !== "darwin", "Menu bar text is macOS only");
  const page = requireRuntime().mainPage;
  await page.locator(".app-window-controls").getByRole("button", { name: /Settings|设置/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: /^(Logs|日志)$/ })).toBeVisible();
  await dialog.getByRole("button", { name: /^(Tray|托盘)$/ }).click();
  const handles = dialog.getByRole("button", { name: /Drag to reorder|拖动调整顺序/ });
  await expect(handles).toHaveCount(3);
  const balance = handles.last();
  await balance.scrollIntoViewIfNeeded();
  const from = (await balance.boundingBox())!;
  const to = (await handles.first().boundingBox())!;
  await page.mouse.move(from.x + 8, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(to.x + 8, to.y, { steps: 30 });
  await page.mouse.up();
  const order = () => page.evaluate(async () => (await window.miwu!.getConfig()).trayText.order);
  await expect.poll(order).toEqual(["balance", "rate", "tokens"]);
  await handles.first().press("ArrowDown");
  await expect.poll(order).toEqual(["rate", "balance", "tokens"]);
  await handles.nth(1).press("ArrowDown");
  await expect.poll(order).toEqual(["rate", "tokens", "balance"]);
  await page.keyboard.press("Escape");
});

test("switching to global scope requires confirmation before saving", async () => {
  const { mainPage: page, testHome } = requireRuntime();
  const settingsFile = path.join(testHome, "scope-test-settings.json");
  await page.evaluate(async settingsFile => {
    const config = await window.miwu!.getConfig();
    config.Providers = [{ name: "Local", api_base_url: "http://127.0.0.1:9/v1", models: ["test-model"], type: "openai_chat_completions" }];
    config.profile.profiles = [{
      id: "scope-test", agent: "claude-code", name: "Scope test", model: "Local/test-model",
      scope: "miwu", enabled: false, settingsFile
    }];
    await window.miwu!.saveConfig(config, { applyProfile: false });
    localStorage.setItem("miwu.ui.language", "zh");
  }, settingsFile);
  await page.reload();
  await page.getByRole("button", { name: "配置", exact: true }).click();
  const node = page.locator('[data-agent-id="scope-test"]');
  await node.hover();
  await node.getByRole("button", { name: "Agent 详情" }).click();
  const inspector = page.locator('aside[data-inspector-open="true"]');
  const globalScope = inspector.getByRole("button", { name: "修改全局配置", exact: true });
  const localScope = inspector.getByRole("button", { name: "从 miwu 打开", exact: true });
  const dialog = page.getByRole("dialog", { name: "确认覆盖全局配置？" });
  const scope = () => page.evaluate(async () => (await window.miwu!.getConfig()).profile.profiles[0].scope);
  await globalScope.click();
  await expect(dialog).toContainText(settingsFile);
  await expect(localScope).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();
  expect(await scope()).toBe("miwu");
  await globalScope.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(localScope).toHaveAttribute("aria-pressed", "true");
  await globalScope.click();
  await dialog.getByRole("button", { name: "确认覆盖" }).click();
  await expect.poll(scope).toBe("global");
  await globalScope.click();
  await expect(dialog).toBeHidden();
  await localScope.click();
  await expect.poll(scope).toBe("miwu");
});

async function startElectronOverCdp(): Promise<ElectronCdpRuntime> {
  const cdpPort = await findAvailablePort();
  const gatewayPort = await findAvailablePort();
  const gatewayCorePort = await findAvailablePort();
  const proxyPort = await findAvailablePort();
  const testHome = mkdtempSync(path.join(os.tmpdir(), "miwu-electron-cdp-home-"));
  const output: ProcessOutput = { stderr: "", stdout: "" };
  let browser: Browser | undefined;
  let child: ElectronChild | undefined;

  try {
    writeElectronE2eConfig(testHome, {
      gatewayCorePort,
      gatewayPort,
      proxyPort
    });

    child = spawn(electronExecutable, [
      "--disable-gpu",
      "--no-sandbox",
      "--remote-allow-origins=*",
      `--remote-debugging-address=${host}`,
      `--remote-debugging-port=${cdpPort}`,
      projectRoot
    ], {
      cwd: projectRoot,
      env: {
        ...process.env,
        MIWU_INTERNAL_APP_DATA_DIR: path.join(testHome, "app-data"),
        MIWU_INTERNAL_HOME_DIR: testHome,
        MIWU_INTERNAL_USER_DATA_DIR: path.join(testHome, "user-data"),
        ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
        HOME: testHome,
        NODE_ENV: "test"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output.stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output.stderr += chunk;
    });
    child.on("error", (error) => {
      output.stderr += `\nElectron process error: ${formatError(error)}`;
    });

    const cdpUrl = await waitForCdpUrl(child, output, cdpPort);
    browser = await chromium.connectOverCDP(cdpUrl, { timeout: startupTimeoutMs });
    const mainPage = await waitForMainPage(browser, child, output);

    return {
      browser,
      cdpUrl,
      child,
      gatewayPort,
      mainPage,
      output,
      testHome
    };
  } catch (error) {
    await browser?.close().catch(() => undefined);
    if (child) {
      await stopElectronProcess(child).catch(() => undefined);
    }
    removeElectronTestHome(testHome);
    throw error;
  }
}

async function stopElectronOverCdp(current: ElectronCdpRuntime): Promise<void> {
  await current.mainPage.evaluate(() => window.miwu?.quitApp()).catch(() => undefined);
  await current.browser.close().catch(() => undefined);
  await stopElectronProcess(current.child);
}

function writeElectronE2eConfig(
  testHome: string,
  ports: { gatewayCorePort: number; gatewayPort: number; proxyPort: number }
): void {
  const configDir = path.join(testHome, ".miwu");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(path.join(configDir, "config.json"), JSON.stringify({
    HOST: host,
    PORT: ports.gatewayPort,
    Providers: [],
    autoStart: false,
    gateway: {
      corePort: ports.gatewayCorePort,
      enabled: false,
      host,
      port: ports.gatewayPort
    },
    profile: {
      enabled: false,
      profiles: []
    },
    proxy: {
      enabled: false,
      port: ports.proxyPort,
      systemProxy: false
    },
    routerEndpoint: `http://${host}:${ports.gatewayPort}`
  }, null, 2));

  const dataDir = path.join(testHome, "user-data");
  mkdirSync(dataDir, { recursive: true });
  createLegacyApiKeyDatabase(path.join(dataDir, "api-keys.sqlite"));
}

function createLegacyApiKeyDatabase(file: string): void {
  runElectronNode(`
    const Database = require("node:sqlite").DatabaseSync;
    const database = new Database(process.env.MIWU_E2E_SQLITE_FILE);
    database.exec(\`
      CREATE TABLE api_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        encrypted_key TEXT NOT NULL,
        encryption TEXT NOT NULL DEFAULT 'plain',
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL DEFAULT '',
        limits_json TEXT NOT NULL DEFAULT ''
      )
    \`);
    database.prepare(\`
      INSERT INTO api_keys (
        id, name, encrypted_key, encryption, created_at, expires_at, limits_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    \`).run(
      "legacy-electron-cdp",
      "Legacy Electron CDP",
      "sk-electron-cdp-legacy",
      "plain",
      new Date(0).toISOString(),
      "",
      ""
    );
    database.close();
  `, file);
}

function readGatewayRuntimeMarker(file: string): Record<string, unknown> | undefined {
  const rows = readSqliteRows<{ value_json: string }>(
    file,
    "SELECT value_json FROM runtime_state WHERE key = 'gateway'"
  );
  return rows[0] ? JSON.parse(rows[0].value_json) as Record<string, unknown> : undefined;
}

function readSqliteRows<Row>(file: string, query: string): Row[] {
  const output = runElectronNode(`
    const Database = require("node:sqlite").DatabaseSync;
    const database = new Database(process.env.MIWU_E2E_SQLITE_FILE, { readOnly: true });
    const rows = database.prepare(process.env.MIWU_E2E_SQLITE_QUERY).all();
    database.close();
    process.stdout.write(JSON.stringify(rows));
  `, file, query);
  return JSON.parse(output || "[]") as Row[];
}

function workbuddyVirtualAuthFile(profileHome: string): string {
  const virtualHome = path.join(profileHome, ".miwu", "workbuddy-app-home");
  const sharedAuthSegments = process.platform === "darwin"
    ? ["Library", "Application Support", "CodeBuddyExtension", "Data", "Public", "auth"]
    : process.platform === "win32"
      ? ["AppData", "Local", "CodeBuddyExtension", "Data", "Public", "auth"]
      : [".local", "share", "CodeBuddyExtension", "Data", "Public", "auth"];
  return path.join(virtualHome, ...sharedAuthSegments, "workbuddy-desktop-ai.info");
}

function runElectronNode(script: string, file: string, query = ""): string {
  const result = spawnSync(electronExecutable, ["-e", script], {
    cwd: projectRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      MIWU_E2E_SQLITE_FILE: file,
      MIWU_E2E_SQLITE_QUERY: query,
      ELECTRON_RUN_AS_NODE: "1"
    }
  });
  if (result.status !== 0) {
    throw new Error(`Electron SQLite helper failed:\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

async function waitForCdpUrl(child: ElectronChild, output: ProcessOutput, port: number): Promise<string> {
  const cdpUrl = `http://${host}:${port}`;
  const deadline = Date.now() + startupTimeoutMs;
  let lastError = "";

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw electronStartupError(`Electron exited before CDP became available with code ${child.exitCode}.`, output, lastError);
    }

    try {
      const response = await fetch(`${cdpUrl}/json/version`);
      if (response.ok) {
        return cdpUrl;
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = formatError(error);
    }

    await delay(100);
  }

  throw electronStartupError(`Electron CDP endpoint did not start within ${startupTimeoutMs}ms.`, output, lastError);
}

async function waitForMainPage(browser: Browser, child: ElectronChild, output: ProcessOutput): Promise<Page> {
  const deadline = Date.now() + startupTimeoutMs;
  let lastSeenUrl = "";

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw electronStartupError(`Electron exited before the main window was visible with code ${child.exitCode}.`, output, lastSeenUrl);
    }

    for (const page of browser.contexts().flatMap((context) => context.pages())) {
      const url = page.url();
      lastSeenUrl = url || lastSeenUrl;
      if (url.includes("/pages/home/index.html")) {
        await page.waitForLoadState("domcontentloaded", {
          timeout: Math.max(1, deadline - Date.now())
        });
        return page;
      }
    }

    await delay(100);
  }

  throw electronStartupError(`Electron main window was not exposed through CDP within ${startupTimeoutMs}ms.`, output, lastSeenUrl);
}

async function stopElectronProcess(child: ElectronChild): Promise<void> {
  if (child.exitCode !== null) {
    return;
  }

  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, shutdownTimeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function removeElectronTestHome(testHome: string): void {
  try {
    rmSync(testHome, { force: true, recursive: true, maxRetries: 3 });
  } catch (error) {
    console.warn(`Failed to remove Electron E2E home ${testHome}: ${formatError(error)}`);
  }
}

async function findAvailablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, host, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : undefined;
      server.close(() => {
        if (!port) {
          reject(new Error("Failed to allocate a local test port."));
          return;
        }
        resolve(port);
      });
    });
  });
}

function requireRuntime(): ElectronCdpRuntime {
  if (!runtime) {
    throw new Error("Electron CDP runtime was not started.");
  }
  return runtime;
}

function electronStartupError(message: string, output: ProcessOutput, detail: string): Error {
  return new Error(`${message}\nlast detail:\n${detail || "(none)"}\nstdout:\n${output.stdout}\nstderr:\n${output.stderr}`);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
