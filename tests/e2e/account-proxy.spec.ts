import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { disposeCliWebRuntime, startCliWebServer } from "./cli-web-runtime";

test.use({ locale: "en-US" });

test("direct account actions show client logos and the shared proxy pool icon", async ({ page }) => {
  const runtime = await startCliWebServer("direct-account-logos");
  try {
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Configuration").click();
    await button("Routing menu").click();
    await button("Route preview").click();
    await button("Direct accounts").click();
    const dialog = page.getByRole("dialog", { name: "Direct accounts" });
    for (const client of ["Codex", "Claude Code"]) {
      await expect(dialog.getByRole("button", { name: "Add " + client, exact: true }).getByAltText(client + " icon")).toBeVisible();
    }
    await expect(dialog.locator("svg.lucide-package-open")).toHaveCount(2);
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});

test("bind a local proxy pool and pin the exit of a saved login", async ({ page }) => {
  const runtime = await startCliWebServer("account-proxy-test");
  try {
    const id = randomUUID();
    const dir = join(runtime.testHome, "user-data", "account-scheduler", id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, "account.json"), JSON.stringify({ vendor: "codex", subject: "a".repeat(64), label: "Work" }));
    await page.goto(runtime.baseUrl + "/?miwu_web_token=" + runtime.token);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    async function open() {
      await button("Configuration").click();
      await button("Add agent").click();
      await page.getByRole("dialog").getByRole("button", { name: "Codex", exact: true }).click();
      await button("Switch account").click();
      await expect(page.getByText("Configure automatic account switching in the desktop app.")).toBeVisible();
    }
    await open();
    await expect(page.getByRole("dialog").locator("svg.lucide-package-open")).toBeVisible();
    await button("New proxy pool").click();
    await page.getByLabel("Pool name").fill("Office");
    await page.getByLabel("Proxy URL 1").fill("127.0.0.1:8100");
    await button("Add node").click();
    await page.getByLabel("Proxy URL 2").fill("http://user:secret@127.0.0.1:8200");
    await page.route("**/api/miwu/rpc", route => {
      const { method, args } = route.request().postDataJSON();
      if (method === "manageSchedulerAccounts" && args[0]?.action === "proxy-check")
        return route.fulfill({ json: { ok: true, value: { accounts: [], exitIp: "192.0.2.2" } } });
      return route.continue();
    });
    await button("Check IP").nth(1).click();
    await expect(page.getByLabel("Exit IP 2")).toHaveValue("192.0.2.2");
    await button("Save and bind").click();
    const exit = page.getByRole("combobox", { name: "Exit IP · Work", exact: true });
    await expect(exit.locator("option:checked")).toContainText("127.0.0.1:8100");
    await exit.selectOption({ index: 2 });
    await expect(exit.locator("option:checked")).toContainText("192.0.2.2");
    await button("New group").click();
    await expect(page.getByText("Bind gateway profiles")).toHaveCount(0);
    await page.getByLabel("Group name").fill("Team A");
    await page.getByRole("checkbox", { name: /Work.*codex/i }).check();
    await button("Save group").click();
    const groups = page.getByRole("combobox", { name: "Account group", exact: true });
    await expect(groups.locator("option:checked")).toContainText("Team A");
    await expect(page.getByText(/miwu account run codex --pool --group/)).toBeVisible();
    const client = button("Launch client");
    await expect(client.getByAltText("Codex icon")).toBeVisible();
    await client.click();
    const pi = page.getByRole("listbox").getByRole("option", { name: "Pi", exact: true });
    await expect(pi.getByAltText("Pi icon")).toBeVisible();
    await pi.click();
    await expect(client.getByAltText("Pi icon")).toBeVisible();
    await expect(page.getByText(/miwu account run pi --pool --group/)).toBeVisible();
    await page.reload();
    await open();
    await button("Account group").click();
    await page.getByRole("listbox").getByRole("option", { name: /Team A/ }).click();
    await button("Edit group").click();
    await expect(page.getByRole("checkbox", { name: /Work.*codex/i })).toBeChecked();
    await button("Delete group").click();
    await button("Confirm deletion").click();
    await expect(groups.locator("option")).toHaveCount(1);
    await expect(exit.locator("option:checked")).toContainText("192.0.2.2");
    const settings = await page.evaluate(() => window.miwu!.manageSchedulerAccounts({ action: "proxy-list" }));
    expect(JSON.stringify(settings)).not.toContain("secret");
    await exit.selectOption({ index: 0 });
    await expect(exit.locator("option:checked")).toContainText("Automatic");
    await page.getByRole("combobox", { name: "Proxy pool", exact: true }).selectOption("");
    await button("Confirm").click();
    await expect(exit).toHaveCount(0);
    await button("Manage proxy pools").click();
    await button("Delete pool").click();
    await button("Confirm deletion").click();
    await expect(button("New proxy pool")).toBeEnabled();
  } finally {
    await disposeCliWebRuntime(runtime);
  }
});
