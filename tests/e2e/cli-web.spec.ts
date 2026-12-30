import { expect, test, type APIRequestContext } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer, type CliWebRuntime } from "./cli-web-runtime";

const cliWebAuthToken = "playwright-cli-web-auth-token";

let runtime: CliWebRuntime | undefined;

test.beforeAll(async () => {
  runtime = await startCliWebServer(cliWebAuthToken);
});

test.afterAll(async () => {
  if (!runtime) {
    return;
  }
  await disposeCliWebRuntime(runtime);
  runtime = undefined;
});

test("uses MIWU_WEB_AUTH_TOKEN for CLI web authentication", async () => {
  const current = requireRuntime();
  expect(current.token).toBe(cliWebAuthToken);
});

test("serves the management UI in a browser", async ({ page }) => {
  const current = requireRuntime();
  await page.goto(`${current.baseUrl}/?miwu_web_token=${current.token}`);
  await expect(page).toHaveTitle("miwu");
  await expect(page.locator("#miwu-launch")).toHaveCount(0);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "../../assets/miwu.png");
  const logo = page.getByRole("img", { name: "miwu", exact: true });
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator("#root")).toBeAttached();
  const configuration = page.locator('[data-view="providers"]');
  await expect(configuration).toBeVisible();
  await page.reload();
  await expect(configuration).toBeVisible();
  await expect(page.evaluate(() => Boolean(window.miwu?.getAppInfo))).resolves.toBe(true);
  await expect(page.evaluate(async () => {
    const presets = await window.miwu?.getProviderPresets?.();
    return presets?.map((preset) => preset.id) ?? [];
  })).resolves.toContain("openai");

  await configuration.getByRole("button", { name: /^(Add provider|添加供应商)$/ }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("desktop launch precedes the application module and respects skip and reduced motion", async ({ page }) => {
  const current = requireRuntime();
  // Use the built HTML and bridge with the desktop visibility signal, but
  // withhold React so its mount cannot accidentally satisfy the first check.
  await page.route("**/assets/home/main.js", route => route.fulfill({ contentType: "text/javascript", body: "" }));
  await page.addInitScript(() => {
    Object.defineProperty(window, "miwu", { value: {
      onWindowVisibilityChanged(show: (visible: boolean) => void) {
        show(true);
        return () => {};
      }
    } });
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(`${current.baseUrl}/?miwu_web_token=${current.token}`);
  const launch = page.locator("[data-desktop-launch]");
  await expect(page.locator("#root")).toBeEmpty();
  await expect(launch.locator("svg")).toBeVisible();
  await launch.click({ position: { x: 10, y: 10 } });
  await expect(launch).toHaveCount(0);

  await page.reload();
  await expect(launch).toBeVisible();
  await page.evaluate(() => document.getElementById("root")!.append(document.createElement("main")));
  await expect(launch).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(page.locator("#miwu-launch")).toHaveCount(0);
});

test("loads diagnostics and settings only when opened", async ({ page }) => {
  const current = requireRuntime();
  const scripts: string[] = [];
  page.on("request", request => {
    if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname);
  });
  await page.goto(`${current.baseUrl}/?miwu_web_token=${current.token}`);
  const logs = page.locator('[data-nav-id="logs"]');
  await expect(logs).toBeVisible();
  expect(scripts.filter(path => /\/(network-logs|settings|observability|claude-code-config-options)-/.test(path))).toEqual([]);
  await logs.click();
  await expect.poll(() => scripts.some(path => path.includes("/network-logs-"))).toBe(true);
  await page.locator(".app-window-controls").getByRole("button", { name: /Settings|设置/ }).click();
  await expect(page.getByRole("dialog", { name: /Settings|设置/ })).toBeVisible();
  expect(scripts.some(path => path.includes("/settings-"))).toBe(true);
});

test("serves static assets used by the web UI", async ({ request }) => {
  const current = requireRuntime();
  await expectStaticAsset(request, current.baseUrl, "/assets/home/main.js", "text/javascript");
  await expectStaticAsset(request, current.baseUrl, "/assets/main.css", "text/css");
  await expectStaticAsset(request, current.baseUrl, "/assets/miwu.png", "image/png");
  await expectStaticAsset(request, current.baseUrl, "/assets/web-client-bridge.js", "text/javascript");
});

test("handles authenticated web RPC requests", async ({ request }) => {
  const current = requireRuntime();
  const response = await request.post(`${current.baseUrl}/api/miwu/rpc`, {
    data: { args: [], method: "getAppInfo" },
    headers: {
      "x-miwu-web-auth": current.token
    }
  });
  const payload = await response.json();

  expect(response.status()).toBe(200);
  expect(payload.ok).toBe(true);
  expect(payload.value.name).toBe("miwu");
  expect(payload.value.configDir).toContain(current.testHome);
  expect(payload.value.configDbFile).toContain("config.sqlite");
  expect(payload.value.usageDbFile).toContain("usage.sqlite");
});

test("rejects RPC requests without the web auth token", async ({ request }) => {
  const current = requireRuntime();
  const response = await request.post(`${current.baseUrl}/api/miwu/rpc`, {
    data: { args: [], method: "getAppInfo" }
  });
  const payload = await response.json();

  expect(response.status()).toBe(401);
  expect(payload.ok).toBe(false);
});

async function expectStaticAsset(
  request: APIRequestContext,
  baseUrl: string,
  pathname: string,
  expectedContentType: string
) {
  const response = await request.head(`${baseUrl}${pathname}`);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain(expectedContentType);
  expect(Number(response.headers()["content-length"] ?? "0")).toBeGreaterThan(0);
}

function requireRuntime(): CliWebRuntime {
  if (!runtime) {
    throw new Error("CLI web runtime was not started.");
  }
  return runtime;
}
