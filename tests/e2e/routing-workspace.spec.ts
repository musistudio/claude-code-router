import { expect, test } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "en-US" });

test("provider changes require review and can be undone in the routing workspace", async ({ page }) => {
  const runtime = await startCliWebServer("routing-review-test");
  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        readText: async () => { document.body.dataset.clipboardRead = "true"; return ""; }
      } });
    });
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    await page.waitForFunction(() => Boolean(window.miwu?.getConfig));
    await page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      config.gateway.enabled = false;
      config.Providers = [
        { name: "Primary", models: ["one"], api_base_url: "http://127.0.0.1:9/v1", type: "openai_chat_completions" },
        { name: "Backup", models: ["two"], api_base_url: "http://127.0.0.1:8/v1", type: "openai_chat_completions" }
      ];
      config.preferredProvider = "Primary";
      config.Router.fallback = { ...config.Router.fallback, mode: "model-chain", models: ["Primary/one"], retryCount: 1 };
      await window.miwu!.saveConfig(config, { applyProfile: false });
    });
    await page.reload();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Configuration").click();
    const calls: string[] = [];
    page.on("request", request => {
      const method = request.postData()?.match(/scanDiscoveredProviders|detectProviderIcon|probeProvider|getLocalAgentProviderCandidates|saveConfig/);
      if (method) calls.push(method[0]);
    });
    // Keep discovery local to the fixture and make sure the web client never scans credentials.
    await page.route("**/api/miwu/rpc", route => {
      const { method, args } = route.request().postDataJSON();
      if (method === "scanDiscoveredProviders") {
        expect(args).toEqual(["services"]);
        return route.fulfill({ json: { ok: true, value: [] } });
      }
      if (method === "getLocalAgentProviderCandidates") {
        return route.fulfill({ json: { ok: true, value: [] } });
      }
      return route.continue();
    });
    await button("Add provider").click();
    const add = page.getByRole("dialog", { name: "Add Provider", exact: true });
    await expect.poll(() => [...calls].sort()).toEqual(["getLocalAgentProviderCandidates", "scanDiscoveredProviders"]);
    calls.length = 0;
    await expect(add.getByText("Import credentials from environment and tools")).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const query = add.getByLabel("Search providers or paste API key, cURL, JSON, URL");
    await query.fill("curl http://127.0.0.1:7/v1/chat/completions -H 'Authorization: Bearer sk-test-1234567890123456'");
    await expect(add.getByText(/127\.0\.0\.1:7.*••••3456/)).toBeVisible();
    await expect(add.getByRole("button", { name: "Connect", exact: true })).toBeEnabled();
    // Cover the automatic discovery and icon debounce window.
    await page.waitForTimeout(1200);
    expect(calls).toEqual([]);
    expect(await page.locator("body").getAttribute("data-clipboard-read")).toBeNull();
    await add.getByRole("button", { name: "Close dialog" }).click();
    await button("Discard changes").click();
    await expect(add).toBeHidden();
    const state = () => page.evaluate(async () => {
      const config = await window.miwu!.getConfig();
      return [config.Providers.length, config.Providers[0].enabled !== false, config.Router.fallback.models[0]];
    });
    await page.locator('[data-provider-name="Primary"]').hover();
    await button("Provider settings · Primary").click();
    await page.getByRole("switch", { name: "Disable provider Primary" }).click();
    const dialog = page.getByRole("dialog", { name: "Disable provider" });
    const confirm = dialog.getByRole("button", { name: "Disable provider" });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("button", { name: /Select model/ }).click();
    await page.getByRole("listbox").getByRole("option", { name: "Backup/two" }).click();
    expect(await state()).toEqual([2, true, "Primary/one"]);
    await confirm.click();
    await expect.poll(state).toEqual([2, false, "Backup/two"]);
    page.once("dialog", event => event.accept());
    await page.locator('aside[data-inspector-open="true"]').getByRole("button", { name: "Close", exact: true }).click();
    await button("Routing menu").click();
    await button("Undo last edit").click();
    await expect.poll(state).toEqual([2, true, "Primary/one"]);
    await button("Diagnostics").click();
    const requests = page.getByRole("tab", { name: "Requests", exact: true });
    const sessions = page.getByRole("tab", { name: "Sessions", exact: true });
    await expect(requests).toHaveAttribute("aria-selected", "true");
    await sessions.click();
    await expect(sessions).toHaveAttribute("aria-selected", "true");
    await sessions.press("ArrowLeft");
    await expect(requests).toBeFocused();
    await expect(requests).toHaveAttribute("aria-selected", "true");
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
