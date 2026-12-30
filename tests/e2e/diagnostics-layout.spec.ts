import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "en-US" });

test("session filter displays client logos only for known agents", async ({ page }) => {
  const runtime = await startCliWebServer("diagnostics-client-logos");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.gateway.enabled = false;
      config.observability.requestLogs = true;
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.reload();
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    await page.getByRole("tab", { name: "Sessions" }).click();
    const filter = page.getByRole("button", { name: "Filter agent" });
    await expect(filter.locator("img")).toHaveCount(0);
    await filter.click();
    const options = page.getByRole("listbox", { name: "Filter agent" });
    await expect(options.getByRole("option").filter({ hasNot: page.locator("img") })).toHaveText(["All agents", "Unknown"]);
    await options.getByRole("option", { name: "Claude Code", exact: true }).click();
    await expect(filter.getByAltText("Claude Code icon")).toBeVisible();
    await filter.click();
    await options.getByRole("option", { name: "Unknown", exact: true }).click();
    await expect(filter.locator("img")).toHaveCount(0);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("request filters stay in one row and pagination stays below the scroll area", async ({ page }) => {
  const runtime = await startCliWebServer("diagnostics-layout-test");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.gateway.enabled = false;
      config.observability.requestLogs = true;
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.reload();
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    const toolbar = page.locator(".network-toolbar");
    const footer = page.locator(".network-pagination");
    await expect(toolbar.locator("input")).toBeVisible();
    await expect(footer.getByRole("button", { name: "Next page" })).toBeVisible();
    for (const width of [1180, 900, 600]) {
      await page.setViewportSize({ width, height: 760 });
      await expect(footer).toBeInViewport({ ratio: 1 });
      const centers = await toolbar.locator(":scope > *").evaluateAll(items =>
        items.map(item => {
          const rect = item.getBoundingClientRect();
          return rect.y + rect.height / 2;
        })
      );
      expect(centers.length).toBeGreaterThanOrEqual(5);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);
      const table = (await page.locator(".network-table-scroll").boundingBox())!;
      expect((await footer.boundingBox())!.y).toBeGreaterThanOrEqual(table.y + table.height - 1);
    }
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("request header comparison filters both sides and copies only visible redacted fields", async ({ page }) => {
  const runtime = await startCliWebServer("diagnostics-headers");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.gateway.enabled = false;
      config.observability.requestLogs = true;
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: {
        writeText: async (value: string) => { document.documentElement.dataset.copied = value; }
      } });
    });
    const body = { encoding: "utf8", sizeBytes: 0, text: "", truncated: false };
    const entry = {
      id: 1, createdAt: new Date().toISOString(), client: "Agent", provider: "Vendor", model: "one",
      requestId: "header-test", method: "POST", path: "/v1/responses", url: "/v1/responses",
      ok: true, statusCode: 200, durationMs: 42, isStream: false, inputTokens: 0, outputTokens: 0,
      totalTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      credentialChain: [], retryAttempts: [], routeAttemptCount: 1, routeHopCount: 0,
      requestHeaders: { "user-agent": "original-agent", "x-passed": "unchanged", cookie: "private-cookie", authorization: "Bearer private-agent" },
      requestBody: body, responseBody: body, responseHeaders: {}
    };
    const routeTrace = { hops: [], version: 2, complete: true, attemptCount: 1, hopCount: 0, finalSnapshot: {
      headerSource: "upstream", headers: { "user-agent": "configured-agent", "x-passed": "unchanged",
        authorization: "Bearer private-provider", "x-added": "long-value".repeat(30) }
    } };
    await page.route("**/api/miwu/rpc", route => {
      const { method } = route.request().postDataJSON();
      if (method === "getRequestLogs") return route.fulfill({ json: { ok: true, value: {
        items: [entry], options: { credentials: [], models: [], providers: [] }, page: 1, pageSize: 25,
        total: 1, totalPages: 1, generatedAt: entry.createdAt
      } } });
      if (method === "getRequestLogDetail") return route.fulfill({ json: { ok: true, value: { ...entry, routeTrace } } });
      return route.continue();
    });
    await page.reload();
    await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
    await page.locator("[data-log-row]:visible").first().click();
    await page.getByRole("tab", { name: "Request", exact: true }).click();
    await page.getByRole("button", { name: /Compare headers/ }).click();
    const table = page.getByRole("table").filter({ hasText: "Original agent headers" });
    await expect(table).toContainText("configured-agent");
    await expect(table).not.toContainText("private-");
    await page.setViewportSize({ width: 680, height: 760 });
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
    await page.getByRole("button", { name: "Copy request headers" }).click();
    const copied = () => page.locator("html").getAttribute("data-copied");
    await expect.poll(copied).toContain("[redacted]");
    expect(await copied()).not.toContain("private-");
    await page.getByRole("checkbox", { name: "Only differences" }).check();
    await expect(table).not.toContainText("unchanged");
    await expect(table).not.toContainText("authorization");
    const filter = page.getByLabel("Filter headers");
    for (const query of ["original-agent", "configured-agent"]) {
      await filter.fill(query);
      await expect(table.locator("tbody tr")).toHaveCount(1);
      await expect(table).toContainText("user-agent");
    }
    await page.getByRole("button", { name: "Copy request headers" }).click();
    await expect.poll(copied).not.toContain("cookie");
    expect(JSON.parse((await copied())!)).toEqual({
      agent: { "user-agent": "original-agent" }, upstream: { "user-agent": "configured-agent" }
    });
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
