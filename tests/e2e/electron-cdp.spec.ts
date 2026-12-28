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
    return Boolean(window.ccr?.getAppInfo && document.querySelector("#root")?.childElementCount);
  });

  const appInfo = await page.evaluate(async () => window.ccr?.getAppInfo());
  expect(appInfo?.desktop).toBe(true);
  expect(appInfo?.name).toBe("miwu");
  expect(appInfo?.configDir).toContain(current.testHome);
  expect(appInfo?.configDbFile).toContain("config.sqlite");

  const config = await page.evaluate(async () => window.ccr?.getConfig());
  expect(config?.gateway.enabled).toBe(false);
  expect(config?.gateway.port).toBe(current.gatewayPort);
  expect(config?.routerEndpoint).toBe(`http://${host}:${current.gatewayPort}`);
  expect(config?.APIKEYS.some((item) => item.key === "sk-electron-cdp-legacy")).toBe(true);

  const gatewayStatus = await page.evaluate(async () => window.ccr?.getGatewayStatus());
  expect(gatewayStatus?.state).toBe("stopped");

  const configDir = path.join(current.testHome, ".claude-code-router");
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

test("theme preview reaches a new native tray window and rolls back without touching configuration", async ({},testInfo) => {
  test.skip(process.platform !== "darwin" && process.platform !== "win32");
  const { mainPage, browser } = requireRuntime();
  await mainPage.waitForFunction(() => !!window.ccr?.getAppearance);
  const original = await mainPage.evaluate(() => window.ccr!.getAppearance!());
  const studio = setThemePluginEnabled(installThemePlugin(original, themePluginCatalog.studio.manifest), "studio", true);
  const config = await mainPage.evaluate(() => window.ccr!.getConfig());
  try {
    await mainPage.evaluate(value => window.ccr!.previewAppearance!({ ...value, trayMode:"light", trayLight:"studio.light" }, "dark"),studio);
    expect(await mainPage.evaluate(() => window.ccr!.openThemeTray!())).toBe(true);
    const findTray = () => browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().includes("/pages/tray/"));
    await expect.poll(() => !!findTray()).toBe(true);
    const tray = findTray()!;
    await expect(tray.locator("html")).toHaveAttribute("data-color-theme","studio.light");
    await expect(tray.locator(".tray-shell")).toHaveCSS("background-color","rgb(229, 229, 235)");
    await expect(tray.locator("html")).toHaveAttribute("data-theme-family", "studio");
    await expect.poll(() => tray.evaluate(() => !!document.querySelector<HTMLLinkElement>("#miwu-theme-plugin")?.sheet)).toBe(true);
    await tray.screenshot({ path: testInfo.outputPath("studio-tray.png"), animations: "disabled" });
    await mainPage.evaluate(value => window.ccr!.previewAppearance!({
      ...value, trayMode: "dark", trayDark: "studio.dark"
    }, "light"), studio);
    await expect(tray.locator(".tray-shell")).toHaveCSS("background-color", "rgb(48, 49, 57)");
    await tray.screenshot({ path: testInfo.outputPath("studio-night-tray.png"), animations: "disabled" });
    expect(await mainPage.evaluate(()=>window.ccr!.getAppearance!())).toEqual(original);
    await mainPage.evaluate(()=>window.ccr!.previewAppearance!(null));
    await expect(tray.locator("html")).toHaveAttribute("data-color-theme",/^miwu\./);
    await expect(tray.locator("#miwu-theme-plugin")).toHaveCount(0);
    await mainPage.evaluate(value=>window.ccr!.saveAppearance!({...value,trayMode:"dark",trayDark:"nord.dark"}),original);
    await expect(tray.locator("html")).toHaveAttribute("data-color-theme","nord.dark");
    expect(await mainPage.evaluate(()=>window.ccr!.getConfig())).toEqual(config);
  } finally {
    await mainPage.evaluate(value=>window.ccr!.saveAppearance!(value),original);
    await mainPage.bringToFront();
  }
});

test("opens Configuration without providers and Overview on the next launch with a provider", async () => {
  const { mainPage: page } = requireRuntime();
  await expect(page.locator('[data-view="providers"]')).toBeVisible();
  const original = await page.evaluate(() => window.ccr!.getConfig());
  expect(original.Providers).toHaveLength(0);
  try {
    await page.evaluate(async config => {
      config.Providers = [{
        api_base_url: "http://127.0.0.1:9/v1",
        models: ["test-model"],
        name: "Local",
        type: "openai_chat_completions"
      }];
      await window.ccr!.saveConfig(config, { applyProfile: false });
    }, original);
    await page.reload();
    await expect(page.locator('[data-view="overview"]')).toBeVisible();
  } finally {
    await page.evaluate(async config => {
      config.configRevision = (await window.ccr!.getConfig()).configRevision;
      await window.ccr!.saveConfig(config, { applyProfile: false });
    }, original);
    await page.reload();
    await expect(page.locator('[data-view="providers"]')).toBeVisible();
  }
});

test("bundled ccr-app manages the running desktop without Node on PATH", async () => {
  test.setTimeout(120_000);
  const { mainPage: page, testHome } = requireRuntime();
  const info = await page.evaluate(() => window.ccr!.getAppInfo());
  const original = await page.evaluate(() => window.ccr!.getConfig());
  const launcher = info.cliPath!;
  expect(launcher).toContain(testHome);
  await expect.poll(() => existsSync(launcher)).toBe(true);
  const cliOptions = {
    shell: process.platform === "win32", encoding: "utf8" as const,
    env: {
      ...process.env, HOME: testHome, PATH: path.dirname(launcher), CCR_NODE_BIN: "",
      CCR_INTERNAL_HOME_DIR: testHome, CCR_INTERNAL_APP_DATA_DIR: path.join(testHome, "app-data"),
      CCR_INTERNAL_USER_DATA_DIR: path.join(testHome, "user-data")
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
    expect(cli(["help", "--json"])).toMatchObject({ command: "ccr-app", executable: launcher });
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
    await expect(page.getByRole("heading", { name: "MCP tools", exact: true })).toBeVisible();
    expect(cli(state).page).toBe("toolhub");
    cli(["rpc", "call", "showDesktopPage", "-"], '["providers"]');
    await expect(settings).toBeHidden();
    const capture = cli(["rpc", "describe", "captureElementPng"]).example;
    capture[1] = path.join(testHome, "view.png");
    expect(cli(["rpc", "call", "captureElementPng", "-"], JSON.stringify(capture)).file).toBe(capture[1]);
    expect(readFileSync(capture[1]).subarray(1, 4).toString()).toBe("PNG");
    const backup = path.join(testHome, "backup.json");
    expect(cli(["rpc", "call", "exportData", "-", "--confirm"], JSON.stringify([backup])).file).toBe(backup);
    expect(JSON.parse(readFileSync(backup, "utf8")).kind).toBe("claude-code-router-data-export");
    expect(cli(["gateway", "status"]).owner).toBe("desktop");
    const project = path.join(testHome, "demo-route");
    expect(cli(["plugin", "docs", "develop", "--json"]).usage).toContain("ccr-app plugin check ./hello");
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
    const saved = await page.evaluate(() => window.ccr!.getConfig());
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
    expect(await page.evaluate(() => window.ccr!.getConfig())).toMatchObject({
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
              other.url().startsWith("data:text/html") && other.url().includes("ccr.invalid%2Ffinish"));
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
      config.configRevision = (await window.ccr!.getConfig()).configRevision;
      await window.ccr!.saveConfig(config, { applyProfile: false });
    }, original);
    await page.reload();
  }
});

test("starts the managed gateway from IPC without runtime config JSON", async () => {
  const current = requireRuntime();
  const status = await current.mainPage.evaluate(async () => {
    const config = await window.ccr?.getConfig();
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
    await window.ccr?.saveConfig(config, { applyProfile: false });
    // Saving settings leaves a stopped desktop gateway idle.
    await window.ccr!.startGateway();
    return window.ccr?.getGatewayStatus();
  });

  expect(status?.state).toBe("running");
  const configDir = path.join(current.testHome, ".claude-code-router");
  expect(existsSync(path.join(configDir, "gateway.config.json"))).toBe(false);
  expect(existsSync(path.join(configDir, "gateway-runtime.json"))).toBe(false);

  const runtimeMarker = readGatewayRuntimeMarker(path.join(configDir, "config.sqlite"));
  expect(runtimeMarker).toMatchObject({
    pid: expect.any(Number),
    runtimeId: expect.any(String)
  });

  await current.mainPage.evaluate(() => window.ccr?.stopGateway());

  expect(readGatewayRuntimeMarker(path.join(configDir, "config.sqlite"))).toBeUndefined();
});

test("applies Workbuddy profiles through the desktop bridge", async () => {
  const current = requireRuntime();
  const profileId = "workbuddy-e2e";
  const result = await current.mainPage.evaluate(async (input) => {
    const config = await window.ccr?.getConfig();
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
        providerId: "claude-code-router",
        providerName: "miwu",
        showAllSessions: true,
        scope: "ccr",
        surface: "app"
      }]
    };

    const saved = await window.ccr?.saveConfig(config, { applyProfile: false });
    const applyResult = await window.ccr?.applyProfile();
    return { applyResult, saved };
  }, { profileId });

  expect(result.saved?.profile.profiles).toHaveLength(1);
  expect(result.saved?.profile.profiles[0]?.agent).toBe("workbuddy");
  expect(result.saved?.profile.profiles[0]?.showAllSessions).toBe(false);
  expect(result.saved?.profile.profiles[0]?.surface).toBe("app");

  const workbuddyStatus = result.applyResult?.clients.find((client) => client.client === "workbuddy");
  expect(workbuddyStatus?.ok, workbuddyStatus?.message).toBe(true);

  const configDir = path.join(current.testHome, ".claude-code-router");
  const profileHome = path.join(configDir, "profiles", profileId, "workbuddy");
  const configFile = path.join(profileHome, "config.toml");
  const launcherFile = path.join(
    configDir,
    "bin",
    process.platform === "win32"
      ? `ccr-codex-cli-stdio-${profileId}.cmd`
      : `ccr-codex-cli-stdio-${profileId}`
  );
  expect(workbuddyStatus?.path).toBe(configFile);

  const toml = readFileSync(configFile, "utf8");
  expect(toml).toContain('model_provider = "claude-code-router"');
  expect(toml).toContain('model = "Workbuddy E2E Provider/gpt-5-codex"');
  expect(toml).toContain(`model_catalog_json = "${path.join(profileHome, "ccr-model-catalog.json")}"`);
  expect(toml).toContain(`base_url = "http://${host}:${current.gatewayPort}/v1"`);
  expect(toml).toContain('wire_api = "responses"');
  expect(toml).not.toContain("show_all_sessions = true");

  const workbuddyModelsFile = path.join(profileHome, "models.json");
  expect(existsSync(workbuddyModelsFile)).toBe(true);
  const workbuddyModels = JSON.parse(readFileSync(workbuddyModelsFile, "utf8"));
  expect(workbuddyModels.availableModels).toEqual(["Workbuddy E2E Provider/gpt-5-codex"]);
  expect(workbuddyModels.models).toHaveLength(1);
  expect(workbuddyModels.models[0]).toMatchObject({
    apiKey: "${CCR_PROFILE_API_KEY}",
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
  expect(launcher).toContain("CCR_REAL_CODEX_CLI_PATH");
  expect(launcher).toContain("codebuddy");

  const virtualAuthFile = workbuddyVirtualAuthFile(profileHome);
  expect(existsSync(virtualAuthFile)).toBe(true);
  const virtualSession = JSON.parse(readFileSync(virtualAuthFile, "utf8"));
  expect(virtualSession.auth.accessToken).toBe("ccr-local-profile");
  expect(virtualSession.auth.domain).toBe("www.workbuddy.ai");
  expect(virtualSession.account.uid).toBe("ccr-local-profile");
  expect(virtualSession.accounts).toHaveLength(1);
  expect(virtualSession.allAccounts).toHaveLength(1);
});

test("connects Antigravity in the desktop routing workspace with its icon and both launch actions", async () => {
  const { mainPage: page, testHome, gatewayPort } = requireRuntime();
  await page.evaluate(async () => {
    const config = await window.ccr!.getConfig();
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
    await window.ccr!.saveConfig(config, { applyProfile: false });
    localStorage.setItem("ccr.ui.language", "zh");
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
  const cli = header.getByRole("button", { name: "启动 CLI", exact: true });
  await expect(inspector.getByRole("button", { name: "复制 CLI" })).toHaveCount(0);
  await expect(app).toBeEnabled();
  await expect(cli).toBeEnabled();
  const profiles = await page.evaluate(async () => (await window.ccr!.getConfig()).profile.profiles);
  expect(profiles).toMatchObject([{ agent: "antigravity", model: "Local/test-model", scope: "ccr", surface: "auto" }]);
  const appPath = await page.evaluate(async () => (await window.ccr!.getAppInfo()).antigravityAppPath);
  expect(profiles[0].appPath).toBe(appPath);
  // Validate the desktop launcher command without starting an installed CLI.
  const command = await page.evaluate(async profileId =>
    (await window.ccr!.getProfileOpenCommand({ profileId, surface: "cli" })).command, profiles[0].id);
  expect(command).toMatch(/ccr-app.*Antigravity/);

  async function changeEntryMode(surface: "app" | "cli", executable?: string) {
    await inspector.getByRole("button", { name: surface === "app" ? "仅 App" : "仅 CLI", exact: true }).click();
    const pathInput = inspector.getByLabel("APP_PATH");
    await expect(pathInput).toHaveCount(surface === "app" ? 1 : 0);
    if (executable) {
      await pathInput.fill(executable);
      await pathInput.blur();
    }
    await expect.poll(() => page.evaluate(async () => {
      const profile = (await window.ccr!.getConfig()).profile.profiles[0];
      return { surface: profile.surface, appPath: profile.appPath };
    })).toMatchObject({ surface, ...(executable ? { appPath: executable } : {}) });
    await expect(app).toHaveCount(surface === "app" ? 1 : 0);
    await expect(cli).toHaveCount(surface === "cli" ? 1 : 0);
    await inspector.getByRole("tab", { name: "高级", exact: true }).click();
    await expect(inspector.getByText(/CCR_AGY_BIN/)).toHaveCount(surface === "cli" ? 1 : 0);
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
printf '%s\\n' "$AGY_LLM_GATEWAY_URL" "$AGY_LLM_GATEWAY_MODELS" "$CCR_PROFILE_SURFACE" > "$0.launch"
exec sleep 30
`, { mode: 0o700 });
  }
  await changeEntryMode("app", stub);
  if (stub) {
    expect(await page.evaluate(async () => (await window.ccr!.getConfig()).profile.profiles[0].appPath)).toBe(stub);
    await app.click();
    await expect.poll(() => existsSync(stub + ".launch")).toBe(true);
    await header.getByRole("button", { name: "停止 App", exact: true }).click();
    await expect(app).toBeEnabled();
    expect(readFileSync(stub + ".launch", "utf8").trim().split("\n")).toEqual([
      `http://${host}:${gatewayPort}`, "Local/test-model", "app"
    ]);
    await page.evaluate(() => window.ccr!.stopGateway());
  }
  await changeEntryMode("cli");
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
  const order = () => page.evaluate(async () => (await window.ccr!.getConfig()).trayText.order);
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
    const config = await window.ccr!.getConfig();
    config.Providers = [{ name: "Local", api_base_url: "http://127.0.0.1:9/v1", models: ["test-model"], type: "openai_chat_completions" }];
    config.profile.profiles = [{
      id: "scope-test", agent: "claude-code", name: "Scope test", model: "Local/test-model",
      scope: "ccr", enabled: false, settingsFile
    }];
    await window.ccr!.saveConfig(config, { applyProfile: false });
    localStorage.setItem("ccr.ui.language", "zh");
  }, settingsFile);
  await page.reload();
  await page.getByRole("button", { name: "配置", exact: true }).click();
  const node = page.locator('[data-agent-id="scope-test"]');
  await node.hover();
  await node.getByRole("button", { name: "Agent 详情" }).click();
  const inspector = page.locator('aside[data-inspector-open="true"]');
  const globalScope = inspector.getByRole("button", { name: "系统默认", exact: true });
  const localScope = inspector.getByRole("button", { name: "仅从 miwu 打开", exact: true });
  const dialog = page.getByRole("dialog", { name: "确认覆盖全局配置？" });
  const scope = () => page.evaluate(async () => (await window.ccr!.getConfig()).profile.profiles[0].scope);
  await globalScope.click();
  await expect(dialog).toContainText(settingsFile);
  await expect(localScope).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();
  expect(await scope()).toBe("ccr");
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
  await expect.poll(scope).toBe("ccr");
});

async function startElectronOverCdp(): Promise<ElectronCdpRuntime> {
  const cdpPort = await findAvailablePort();
  const gatewayPort = await findAvailablePort();
  const gatewayCorePort = await findAvailablePort();
  const proxyPort = await findAvailablePort();
  const testHome = mkdtempSync(path.join(os.tmpdir(), "ccr-electron-cdp-home-"));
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
        CCR_INTERNAL_APP_DATA_DIR: path.join(testHome, "app-data"),
        CCR_INTERNAL_HOME_DIR: testHome,
        CCR_INTERNAL_USER_DATA_DIR: path.join(testHome, "user-data"),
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
  await current.mainPage.evaluate(() => window.ccr?.quitApp()).catch(() => undefined);
  await current.browser.close().catch(() => undefined);
  await stopElectronProcess(current.child);
}

function writeElectronE2eConfig(
  testHome: string,
  ports: { gatewayCorePort: number; gatewayPort: number; proxyPort: number }
): void {
  const configDir = path.join(testHome, ".claude-code-router");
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
    const database = new Database(process.env.CCR_E2E_SQLITE_FILE);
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
    const database = new Database(process.env.CCR_E2E_SQLITE_FILE, { readOnly: true });
    const rows = database.prepare(process.env.CCR_E2E_SQLITE_QUERY).all();
    database.close();
    process.stdout.write(JSON.stringify(rows));
  `, file, query);
  return JSON.parse(output || "[]") as Row[];
}

function workbuddyVirtualAuthFile(profileHome: string): string {
  const virtualHome = path.join(profileHome, ".claude-code-router", "workbuddy-app-home");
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
      CCR_E2E_SQLITE_FILE: file,
      CCR_E2E_SQLITE_QUERY: query,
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
    rmSync(testHome, { force: true, recursive: true });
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
