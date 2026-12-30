import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { disposeCliWebRuntime, startCliWebServer, type CliWebRuntime } from "./cli-web-runtime";

test.use({ locale: "en-US", ...(process.env.MIWU_TEST_BROWSER_CHANNEL ? { channel: process.env.MIWU_TEST_BROWSER_CHANNEL } : {}) });
let runtime: CliWebRuntime;
test.beforeAll(async () => { runtime = await startCliWebServer("issue-audit-test-token"); });
test.afterAll(async () => { if (runtime) await disposeCliWebRuntime(runtime); });

test("#1825/#1826/#1819 stale RPC saves preserve providers, rules, fallback and detected endpoints", async ({ request }) => {
  const rpc = async (method: string, args: unknown[] = []) => request.post(`${runtime.baseUrl}/api/miwu/rpc`, { headers: { "x-miwu-web-auth": runtime.token }, data: { method, args } });
  const stale = (await (await rpc("getConfig")).json()).value;
  const peer = structuredClone(stale);
  const provider = { id: "issue-peer", name: "Peer Provider", api_base_url: "http://127.0.0.1:9/api/v3", type: "openai_chat_completions", models: ["old", "new"], capabilities: [{ type: "openai_chat_completions", baseUrl: "http://127.0.0.1:9/api/v3", source: "detected" }] };
  peer.Providers = [provider];
  peer.Router.rules = [{ id: "peer-rule", name: "Peer rule", type: "condition", enabled: true, condition: { left: "request.body.model", operator: "==", right: "alias" }, rewrite: { key: "request.body.model", operation: "set", value: "Peer Provider/new" } }];
  peer.Router.fallback = { mode: "model-chain", models: ["Peer Provider/old", "Peer Provider/new"], retryCount: 1 };
  const peerSave = await rpc("saveConfig", [peer, { applyProfile: false }]);
  expect(peerSave.status()).toBe(200);
  const saved = (await peerSave.json()).value;
  const conflict = await rpc("saveConfig", [{ ...stale, autoStart: !stale.autoStart }, { applyProfile: false }]);
  expect(conflict.status()).toBe(409);
  expect((await conflict.json()).ok).toBe(false);
  const latest = (await (await rpc("getConfig")).json()).value;
  expect(latest.Providers).toEqual(saved.Providers);
  expect(latest.Router).toEqual(saved.Router);
  expect(latest.Providers[0].models).toEqual(["old", "new"]);
  expect(latest.Providers[0].capabilities).toEqual(expect.arrayContaining([expect.objectContaining({ source: "detected", baseUrl: "http://127.0.0.1:9/api/v3" })]));
  const { configRevision, ...unversioned } = latest;
  expect((await rpc("saveConfig", [unversioned, { applyProfile: false }])).status()).toBe(409);
  expect((await rpc("saveConfig", [{ ...latest, autoStart: !latest.autoStart }, { applyProfile: false }])).status()).toBe(200);
});

test("#1800 overview analysis fits across wide layouts and resizes", async ({ page }) => {
  await page.goto(`${runtime.baseUrl}/?miwu_web_token=${runtime.token}`);
  await expect.poll(() => page.evaluate(() => Boolean(window.miwu?.getConfig))).toBe(true);
  await page.locator("#primary-sidebar").getByRole("button", { name: /Overview|概览/ }).click();
  const board = page.locator(".oa-board");
  await expect(board.locator("[data-overview-chart-id] .oa-panel")).toHaveCount(5);
  await expect(board.locator("[data-overview-item-id]:not([data-overview-chart-id]) .oa-panel")).toHaveCount(1);
  for (const width of [1200, 1920, 900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(board.locator(".oa-heat")).toBeVisible();
    await expect.poll(() => board.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test("#1800 tray renderer shows all seven activity rows at narrow and wide widths", async ({ page }) => {
  // The web server publishes only the home document. Serve the built tray
  // document through Playwright while using the real CSS, JS and RPC bridge.
  const html = readFileSync(path.resolve("packages/ui/dist/renderer/pages/tray/index.html"), "utf8")
    .replace('<script type="module"', '<script src="/assets/web-client-bridge.js"></script><script type="module"');
  await page.route("**/pages/tray/index.html*", route => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(`${runtime.baseUrl}/?miwu_web_token=${runtime.token}`);
  await expect.poll(() => page.evaluate(() => Boolean(window.miwu?.getConfig))).toBe(true);
  const trayUrl = `${runtime.baseUrl}/pages/tray/index.html?miwu_web_token=${runtime.token}`;
  await page.setViewportSize({ width: 368, height: 600 });
  await page.goto(trayUrl);
  const widgets = await page.evaluate(async () => (await window.miwu!.getConfig()).trayWidgets);
  expect(widgets).toHaveLength(14);
  expect(widgets.find(widget => widget.type === "account")?.variant).toBe("ring");
  await expect(page.locator(".tray-scroll-area section > *")).toHaveCount(widgets.length);
  await expect(page.locator(".tray-status-strip")).toHaveCount(1);
  await expect(page.locator(".tray-live-plot")).toBeVisible();
  await expect(page.locator(".tray-error-banner")).toHaveCount(0);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    config.trayWidgets = [{ id: "activity", type: "activity" }, { id: "rings", type: "rings" }];
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  await page.goto(trayUrl);
  await expect(page.locator(".tray-scroll-area section > *")).toHaveCount(2);
  const grid = page.getByRole("img", { name: "Activity Tokens" });
  for (const width of [320, 368, 360, 680, 420]) {
    await page.setViewportSize({ width, height: 600 });
    await expect(grid).toBeVisible();
    const dials = page.locator(".tray-ring-dial svg");
    await expect(dials).toHaveCount(2);
    const diameter = width === 320 ? 48 : 54;
    await expect.poll(() => dials.evaluateAll(elements => elements.map(el => {
      const bounds = el.getBoundingClientRect();
      return [bounds.width, bounds.height];
    }))).toEqual([[diameter, diameter], [diameter, diameter]]);
    await expect.poll(async () => grid.evaluate(element => {
      const cells = [...element.querySelectorAll<HTMLElement>("[data-ui-tooltip-trigger]")];
      const gridRight = element.getBoundingClientRect().right;
      const lastRight = Math.max(...cells.map(cell => cell.getBoundingClientRect().right));
      return { filled: Math.abs(gridRight - lastRight) < 1, rows: new Set(cells.map(cell => cell.style.gridRow)).size, clipped: cells.filter(cell => {
        const r = cell.getBoundingClientRect();
        return r.height <= 0 || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5;
      }).length };
    })).toEqual({ filled: true, rows: 7, clipped: 0 });
  }
});
