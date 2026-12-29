import { _electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import electron from "electron";

// Run against an isolated local Portal with registration enabled, an unused
// USD 7.5 voucher and cloudtest/mini plus cloudtest/pro listed. Never run
// this account-creating scenario against a public server.
const origin = process.env.MIWU_CLOUD_TEST_URL;
const voucher = process.env.MIWU_CLOUD_TEST_CODE;
test.use({ trace: "off", screenshot: "off", video: "off" });
function cloudDeviceFactory(base: string, origin: string) {
  return (id: string) => {
    const home = join(base, id);
    const dir = join(home, ".miwu");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "config.json"), JSON.stringify({
      PORT: id === "cli" ? 4455 : id === "new" ? 4457 : 4456,
      Providers: id === "cli" ? [{ name: "other", type: "openai_chat_completions", baseUrl: "https://example.test/v1", models: ["local"] }] : [],
      gateway: { enabled: false }, profile: { enabled: false, profiles: [] }, autoStart: false
    }));
    return {
      PATH: process.env.PATH ?? "", HOME: home, NODE_ENV: "test", MIWU_CLOUD_URL: origin,
      MIWU_INTERNAL_APP_DATA_DIR: join(home, "app"), MIWU_INTERNAL_USER_DATA_DIR: join(home, "data"),
      MIWU_INTERNAL_HOME_DIR: home
    };
  };
}

// Playwright sends clicks directly to the renderer, bypassing the native title bar.
// Check the whole avatar against Electron drag rectangles before each click.
test("avatar opens sign-in outside window drag regions in the workspace", async () => {
  test.skip(process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY, "Needs a desktop display");
  const base = mkdtempSync(join(tmpdir(), "miwu-avatar-"));
  const root = resolve(__dirname, "../..");
  const device = cloudDeviceFactory(base, "http://127.0.0.1:1");
  const app = await _electron.launch({
    executablePath: electron as unknown as string, args: ["--disable-gpu", root], cwd: root, env: device("desktop")
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.miwu?.cloud !== undefined);
    await page.evaluate(() => localStorage.setItem("miwu.ui.language", "zh"));
    await page.reload();
    const avatar = page.getByTestId("cloud-avatar");
    const checkHitArea = async () => {
      await expect(avatar).toBeVisible();
      const overlaps = await avatar.evaluate(button => {
        const a = button.getBoundingClientRect();
        return Array.from(document.querySelectorAll(".app-drag")).some(el => {
          const b = el.getBoundingClientRect();
          return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        });
      });
      expect(overlaps).toBe(false);
    };
    const openLogin = async () => {
      await checkHitArea();
      await avatar.click();
      const login = page.getByTestId("cloud-view");
      await expect(login.getByRole("button", { name: "使用 GitHub 登录" })).toBeVisible();
      await expect(login.getByRole("button", { name: "使用 Google 登录" })).toBeVisible();
      await expect(login.locator("input, form")).toHaveCount(0);
      await expect(page.locator("#primary-sidebar")).toHaveCount(0);
      await expect(avatar).toHaveCount(0);
      await expect.poll(() => login.evaluate(el => el.clientWidth === innerWidth && el.clientHeight === innerHeight)).toBe(true);
      await expect(login.getByText("登录后可在多台设备间同步配置", { exact: true })).toBeVisible();
      await expect(login).not.toContainText("http://127.0.0.1:1");
      await expect.poll(() => login.evaluate(el => [...el.querySelectorAll("img")].filter(img => img.naturalWidth).length)).toBe(3);
    };
    await expect(page.locator('[data-view="providers"]')).toBeVisible();
    await openLogin();
    await page.keyboard.press("Escape");
    await checkHitArea();
    await page.reload();
    const endpoint = page.locator('[aria-controls="endpoint-info-panel"]');
    const capsule = endpoint.locator("..");
    const service = capsule.getByRole("button", { name: "启动服务" });
    const checkEndpoint = async () => {
      await expect(service).toBeVisible();
      await expect(endpoint).not.toContainText("端点");
      expect((await service.boundingBox())!.x).toBeLessThan((await endpoint.boundingBox())!.x);
      await endpoint.hover();
      await expect(service).toHaveAccessibleDescription("已停止");
      await expect(service.locator("svg")).toBeVisible();
      await expect(service).toHaveAttribute("data-state", "stopped");
      expect(await service.evaluate(el => el.getAnimations({ subtree: true })
        .some(animation => animation.effect?.getTiming().iterations === Infinity))).toBe(false);
      await service.hover();
      await expect(page.getByRole("tooltip")).toHaveText("已停止 · 启动服务");
      await expect.poll(() => capsule.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return Math.abs(rect.left + rect.width / 2 - innerWidth / 2);
      })).toBeLessThan(1);
      await endpoint.click();
      const panel = page.locator("#endpoint-info-panel");
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("button", { name: /复制 · 本机/ })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(endpoint).toBeFocused();
    };
    const glass = capsule.locator(".gateway-glass");
    await page.emulateMedia({ colorScheme: "light" });
    await checkEndpoint();
    await expect(glass).toHaveCSS("color-scheme", "light");
    const lightSurface = await glass.evaluate(el => getComputedStyle(el).backgroundColor);
    const sidebar = page.locator("#primary-sidebar");
    await expect(sidebar.getByTestId("cloud-avatar")).toBeVisible();
    const bounds = (await sidebar.boundingBox())!;
    const account = (await avatar.boundingBox())!;
    expect(bounds.y + bounds.height - account.y - account.height).toBeLessThan(16);
    await openLogin();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.isVisible())?.setSize(860, 560));
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(860);
    await page.getByRole("button", { name: "返回", exact: true }).click();
    await expect(page.locator("#primary-sidebar")).toBeAttached();
    await page.emulateMedia({ colorScheme: "dark" });
    await checkEndpoint();
    await expect(glass).toHaveCSS("color-scheme", "dark");
    await expect(glass).not.toHaveCSS("background-color", lightSurface);
    await checkHitArea();
  } finally {
    // Electron can emit quit while its process or inherited output pipes stay open.
    // Playwright waits for both. Bound teardown to this isolated test instance.
    const child = app.process();
    const timeout = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, 6000);
    try {
      await app.close();
    } finally {
      clearTimeout(timeout);
      rmSync(base, { recursive: true, force: true });
    }
  }
});

// Only use the local OAuth fixture. Intercept browser launches and profile images.
async function mockBrowser(app: ElectronApplication) {
  await app.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(globalThis, "testOAuth", url); };
    const request = globalThis.fetch;
    globalThis.fetch = async (input, options) => {
      if (String(input).startsWith("https://avatars.githubusercontent.com/") ||
          String(input).startsWith("https://lh3.googleusercontent.com/")) {
        return new Response(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"),
          { headers: { "content-type": "image/png" } });
      }
      return request(input, options);
    };
  });
}

async function signIn(app: ElectronApplication, page: Page, brand: "GitHub" | "Google") {
  if (!origin) throw new Error("Missing local Portal");
  const cloud = page.getByTestId("cloud-view");
  const avatar = page.getByTestId("cloud-avatar");
  const provider = brand.toLowerCase();
  await app.evaluate(() => { Reflect.deleteProperty(globalThis, "testOAuth"); });
  await cloud.getByRole("button", { name: "使用 " + brand + " 登录" }).click();
  await expect.poll(() => app.evaluate(() => Reflect.has(globalThis, "testOAuth"))).toBe(true);
  const start = await app.evaluate(() => Reflect.get(globalThis, "testOAuth") as string);
  expect(new URL(start).origin).toBe(origin);
  const response = await page.request.get(start, { maxRedirects: 0 });
  expect(response.status()).toBe(302);
  const authorize = new URL(response.headers().location);
  expect(authorize.hostname).toBe(provider === "github" ? "github.com" : "accounts.google.com");
  const callback = new URL("/api/auth/" + provider + "/callback", origin);
  callback.searchParams.set("state", authorize.searchParams.get("state")!);
  callback.searchParams.set("code", "test");
  const result = await page.request.get(callback.href);
  expect(new URL(result.url()).pathname).toBe("/miwu/oauth");
  expect(result.status()).toBe(200);
  await expect(cloud.getByText(provider + "@miwu.test")).toBeVisible();
  await expect(avatar.locator("img")).toBeVisible();
}

test("desktop signs in via OAuth, redeems, selects models and exchanges encrypted settings with CLI", async () => {
  test.skip(!origin || !voucher || process.env.MIWU_CLOUD_TEST_OAUTH !== "1", "Requires a seeded local miwu Cloud test server");
  test.setTimeout(95000);
  if (!origin || !voucher || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error("Use an isolated loopback Portal.");
  const root = resolve(__dirname, "../..");
  const base = mkdtempSync(join(tmpdir(), "miwu-cloud-electron-"));
  const email = "google@miwu.test";
  const executablePath = electron as unknown as string;
  const device = cloudDeviceFactory(base, origin);
  const env = device("desktop");
  const cli = device("cli");
  const app = await _electron.launch({ executablePath, args: ["--disable-gpu", root], cwd: root, env });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8500);
    await page.waitForFunction(() => window.miwu?.cloud !== undefined);
    await page.evaluate(() => localStorage.setItem("miwu.ui.language", "zh"));
    await page.reload();
    // Dialogs render through a portal outside the page container.
    const cloud = page.getByTestId("cloud-view").or(page.getByRole("dialog"));
    const button = (name: string) => cloud.getByRole("button", { name, exact: true });
    const snapshot = async (name: string) => {
      if (process.env.MIWU_CLOUD_CAPTURE_DIR) {
        await page.screenshot({ animations: "disabled", path: join(process.env.MIWU_CLOUD_CAPTURE_DIR, name + ".png") });
      }
    };
    const avatar = page.getByTestId("cloud-avatar");
    await expect(avatar).toHaveAccessibleName("登录 miwu Cloud");
    await expect(avatar.locator("svg")).toBeVisible();
    await expect(page.locator('[data-view="providers"]')).toBeVisible();
    await snapshot("first-run");
    await avatar.click();
    await expect(cloud.locator("input")).toHaveCount(0);
    await expect(button("使用 GitHub 登录")).toBeVisible();
    await expect(button("使用 Google 登录")).toBeVisible();
    await snapshot("sign-in");
    await mockBrowser(app);
    await button("使用 GitHub 登录").click();
    await button("取消").click();
    await expect(cloud.getByRole("alert")).toContainText("已取消登录");
    await signIn(app, page, "GitHub");
    await button("账户").click();
    await button("退出登录").click();
    await expect(avatar).toHaveCount(0);
    await signIn(app, page, "Google");
    await expect(avatar).toHaveAccessibleName("miwu Cloud · " + email);
    await expect(cloud.getByLabel("充值码", { exact: true })).toHaveCount(0);
    await button("兑换充值码").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await cloud.getByLabel("充值码", { exact: true }).fill("invalid");
    await button("兑换").click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("兑换失败");
    await cloud.getByLabel("充值码", { exact: true }).fill(voucher);
    await button("兑换").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(cloud.getByText("7.50 USD")).toBeVisible();
    await expect(cloud.getByRole("columnheader", {name: /输入/})).toBeVisible();
    await cloud.getByLabel("搜索模型").fill("missing");
    await expect(cloud.getByText("没有匹配的模型")).toBeVisible();
    await button("清空搜索").click();
    await cloud.getByRole("checkbox", { name: "cloudtest/mini" }).check();
    await cloud.getByLabel("搜索模型").fill("pro");
    await expect(cloud.getByRole("checkbox")).toHaveCount(1);
    await cloud.getByLabel("搜索模型").press("Escape");
    await expect(cloud.getByRole("checkbox", { name: "cloudtest/mini" })).toBeChecked();
    await snapshot("selected");
    await expect(button("接入 miwu · 1")).toBeEnabled({ timeout: 3000 });
    await button("接入 miwu · 1").click();
    await expect(button("已接入 · 1")).toBeVisible();
    await expect.poll(() => page.evaluate(async () => (await window.miwu!.getConfig()).Providers.find(p => p.name === "miwu-cloud")?.models)).toEqual(["cloudtest/mini"]);
    await snapshot("models");
    // Expanding creates a restricted key. Narrowing back reuses that key.
    const currentKeyId = () => page.evaluate(async () => (await window.miwu!.getConfig()).Providers[0]?.api_key?.split(".")[0]);
    const firstId = await currentKeyId();
    await cloud.getByRole("checkbox", { name: "cloudtest/pro" }).check();
    await button("更新模型 · 2").click();
    await expect(button("已接入 · 2")).toBeVisible();
    const secondId = await currentKeyId();
    expect(secondId).not.toEqual(firstId);
    await cloud.getByRole("checkbox", { name: "cloudtest/pro" }).uncheck();
    await button("更新模型 · 1").click();
    await expect(button("已接入 · 1")).toBeVisible();
    expect(await currentKeyId()).toEqual(secondId);
    await button("账户").click();
    await expect(button("撤销")).toHaveCount(2);
    await button("撤销").last().click();
    await button("确认撤销").click();
    await expect(button("确认撤销")).toHaveCount(0);
    await expect(button("撤销")).toHaveCount(1);
    await expect(button("关闭")).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await button("设置同步").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(cloud.getByLabel("同步密钥", {exact: true})).toHaveCount(0);
    await cloud.getByText("同步范围").click();
    await expect(cloud.getByText(/在本机用 AES/)).toBeVisible();
    await cloud.getByText("同步范围").click();
    await snapshot("sync");
    await button("生成密钥").click();
    const secret = cloud.getByLabel("同步密钥", {exact: true});
    await expect(secret).toHaveAttribute("type", "password");
    await expect(secret).toHaveValue(/^miwue_/);
    const key = await secret.inputValue();
    await expect(button("上传配置")).toBeDisabled();
    await page.getByRole("dialog").getByRole("checkbox").check();
    await button("上传配置").click();
    await expect(cloud.getByText("云端版本 1")).toBeVisible();
    await expect(secret).toHaveCount(0);
    const command = async (...args: string[]) => promisify(execFile)(executablePath, [
      join(root, "packages/cli/dist/main/cli.js"), "cloud", ...args
    ], { env: { ...cli, ELECTRON_RUN_AS_NODE: "1", MIWU_CLOUD_SYNC_KEY: key }, timeout: 15000 });
    // A CLI on a second device can reuse its local desktop OAuth session.
    const cliDesktop = await _electron.launch({ executablePath, args: ["--disable-gpu", root], cwd: root, env: cli });
    try {
      const cliPage = await cliDesktop.firstWindow();
      await cliPage.waitForFunction(() => window.miwu?.cloud !== undefined);
      await cliPage.evaluate(() => localStorage.setItem("miwu.ui.language", "zh"));
      await cliPage.reload();
      await mockBrowser(cliDesktop);
      await cliPage.getByTestId("cloud-avatar").click();
      await signIn(cliDesktop, cliPage, "Google");
    } finally {
      await cliDesktop.close();
    }
    expect((await command("pull")).stdout).toContain("Imported revision 1");
    await command("restore");
    await command("push");
    await button("账户").click();
    await button("退出登录").click();
    await signIn(app, page, "Google");
    await expect(cloud.getByText("云端版本 2")).toBeVisible();
    await button("同步").click();
    await expect(secret).toHaveValue("");
    await secret.fill(key.slice(0, 6) + (key[6] === "x" ? "y" : "x") + key.slice(7));
    await button("立即同步").click();
    await expect(cloud.getByRole("alert")).toContainText("解密验证失败");
    await secret.fill(key);
    await button("立即同步").click();
    await expect(cloud.getByRole("status")).toContainText("已应用云端配置");
    const providers = () => page.evaluate(async () => (await window.miwu!.getConfig()).Providers.map(p => p.name));
    expect(await providers()).toEqual(["other"]);
    await button("同步").click();
    await secret.fill(key);
    await cloud.getByText("更多操作").click();
    await button("恢复本地备份").click();
    await button("确认 · 恢复本地备份").click();
    await expect.poll(providers).toEqual(["miwu-cloud"]);
    await command("push");
    await button("同步").click();
    await secret.fill(key);
    await button("立即同步").click();
    await expect(cloud.getByRole("alert")).toContainText("本地和云端版本有冲突");
    expect(await providers()).toEqual(["miwu-cloud"]);
    await button("保留本地版本").click();
    await button("确认 · 保留本地版本").click();
    await expect(cloud.getByText("云端版本 4")).toBeVisible();
    expect((await command("pull")).stdout).toContain("Imported revision 4");
    expect(await page.evaluate(key => JSON.stringify([localStorage, sessionStorage]).includes(key), key)).toBe(false);
    await button("返回").click();
    await page.reload();
    await expect(page.locator("#primary-sidebar")).toBeAttached();
    await expect(page.locator("#primary-sidebar")).not.toContainText("miwu Cloud");
    await expect(avatar).toHaveAccessibleName("miwu Cloud · " + email);
    await snapshot("configuration");
    await avatar.click();
    await expect(cloud.getByText(email)).toBeVisible();
    await snapshot("workspace");
    await button("兑换充值码").click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button("兑换充值码")).toBeFocused();
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().find(w => w.isVisible())?.setSize(860, 560));
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(860);
    await expect.poll(() => cloud.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await snapshot("compact");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => localStorage.setItem("miwu.ui.language", "en"));
    await page.reload();
    await avatar.click();
    await expect(button("Redeem code")).toBeVisible();
    await expect(cloud.getByText("Cloud models")).toBeVisible();
    await expect.poll(() => cloud.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await snapshot("english");
    const second = await _electron.launch({ executablePath, args: ["--disable-gpu", root], cwd: root, env: device("new") });
    try {
      const setup = await second.firstWindow();
      await setup.waitForFunction(() => window.miwu?.cloud !== undefined);
      await setup.evaluate(() => localStorage.setItem("miwu.ui.language", "zh"));
      await setup.reload();
      await setup.getByTestId("cloud-avatar").click();
      const panel = setup.getByTestId("cloud-view");
      await mockBrowser(second);
      await signIn(second, setup, "Google");
      await expect(setup.getByRole("dialog").getByText("恢复云端配置")).toBeVisible();
      if (process.env.MIWU_CLOUD_CAPTURE_DIR) {
        await setup.screenshot({ animations: "disabled", path: join(process.env.MIWU_CLOUD_CAPTURE_DIR, "restore.png") });
      }
      const names = () => setup.evaluate(async () => (await window.miwu!.getConfig()).Providers.map(p => p.name));
      await setup.getByRole("dialog").getByLabel("同步密钥", { exact: true }).fill(key);
      await setup.getByRole("dialog").getByRole("button", { name: "下载配置", exact: true }).click();
      expect(await names()).toEqual([]);
      await setup.getByRole("dialog").getByRole("button", { name: "确认 · 下载配置" }).click();
      await expect(panel.getByText("已恢复云端配置")).toBeVisible();
      await expect.poll(names).toEqual(["miwu-cloud"]);
      await panel.getByRole("button", { name: "完成" }).click();
      await expect(panel).toHaveCount(0);
      await expect(setup.getByTestId("cloud-avatar")).toHaveAccessibleName("miwu Cloud · " + email);
    } finally {
      await second.close();
    }
  } finally {
    await app.close();
    rmSync(base, { recursive: true, force: true });
  }
});

test("desktop shares only selected local models over the personal network and stops on demand", async () => {
  const code = process.env.MIWU_NETWORK_TEST_LOGIN;
  test.skip(!origin || !code, "Requires a one-time login code on the isolated test Portal");
  if (!origin || !code || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error("Use an isolated loopback Portal.");
  const root = resolve(__dirname, "../..");
  const base = mkdtempSync(join(tmpdir(), "miwu-federation-"));
  const env = cloudDeviceFactory(base, origin)("network");
  const cli = join(root, "packages/cli/dist/main/cli.js");
  const run = async (args: string[]) => (await promisify(execFile)(process.execPath, [cli, "cloud", ...args], {
    env: {...env, MIWU_CLOUD_LOGIN_CODE: code}, timeout: 12000
  })).stdout;
  let app: ElectronApplication | undefined;
  try {
    writeFileSync(join(env.HOME, ".miwu/config.json"),JSON.stringify({
      ...JSON.parse(readFileSync(join(env.HOME, ".miwu/config.json"),"utf8")),
      Providers:[{ name:"mine",type:"openai_chat_completions",baseUrl:"http://127.0.0.1:9/v1",models:["text","hidden"],
        modelMetadata:{text:{pricing:{inputUsdPerMillionTokens:2,outputUsdPerMillionTokens:3}}}}]
    }));
    await run(["login","--device"]);
    app = await _electron.launch({ executablePath: electron as unknown as string, args: ["--disable-gpu", root], cwd: root, env });
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.miwu?.cloud !== undefined);
    await page.evaluate(() => localStorage.setItem("miwu.ui.language", "zh"));
    await page.reload();
    await page.getByTestId("cloud-avatar").click();
    await page.getByRole("button",{name:/设备组网/}).click();
    const panel=page.getByRole("dialog");
    await expect(panel.getByText(/devices\.localhost/)).toBeVisible();
    await panel.getByLabel("mine/text").check();
    await panel.getByRole("button",{name:/开始共享/}).click();
    const stop=panel.getByRole("button",{name:"停止共享本机模型"});
    await expect(stop).toBeVisible({timeout:12000});
    const list=await run(["network"]);
    expect(list).toContain("/mine/text");
    expect(list).not.toContain("hidden");
    await stop.click();
    await expect(panel.getByRole("button",{name:/开始共享/})).toBeVisible();
    expect(await run(["network"])).not.toContain("/mine/text");
  } finally {
    await app?.close();
    rmSync(base, { recursive:true,force:true });
  }
});
