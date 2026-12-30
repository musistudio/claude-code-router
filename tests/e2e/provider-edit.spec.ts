import { WebSocketServer } from "ws";
import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test, type Page } from "@playwright/test";
import { disposeCliWebRuntime, startCliWebServer, type CliWebRuntime } from "./cli-web-runtime";

// The web UI defaults to the system language, and this suite asserts strings
// such as the "Configuration" nav. Pin the context to English so these
// selectors are independent of the host's locale.
test.use({ locale: "en-US" });

const cliWebAuthToken = "playwright-provider-edit-token";

// Saving connection settings should preserve fields from hand-written config entries.
const configOnlyProvider = {
  api_base_url: "http://127.0.0.1:9/v1",
  api_key: "sk-config-only",
  extraBody: { default: { reasoning_effort: "high" } },
  extraHeaders: { "x-tenant": "acme" },
  models: ["config-only-model"],
  name: "config-only",
  transformer: { use: ["openrouter"] },
  type: "openai_chat_completions"
};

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

test("agent shortcuts copy the CLI command and control only the app without changing route focus", async ({ page }) => {
  await seedProviderConfig(page);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    config.profile.profiles = [{
      agent: "codex", id: "quick", name: "Test Codex", scope: "miwu", enabled: true,
      model: "config-only/config-only-model", surface: "auto"
    }];
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  const copied: string[] = [];
  await page.exposeFunction("recordClipboard", (value: string) => copied.push(value));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: (window as Window & { recordClipboard?: (text: string) => Promise<void> }).recordClipboard
    } });
  });
  const expectedCommand = process.platform === "win32" ? 'miwu "Test Codex"' : "miwu 'Test Codex'";
  const running = new Set<string>();
  const calls: string[] = [];
  await page.route("**/api/miwu/rpc", async route => {
    const { method, args } = route.request().postDataJSON();
    if (method === "getProfileRuntimeStatus") {
      const profiles = [...running].map(surface => ({ profileId: "quick", state: "running", surface }));
      return route.fulfill({ json: { ok: true, value: { profiles } } });
    }
    if (method !== "openProfile" && method !== "stopProfile") return route.continue();
    const { profileId, surface } = args[0];
    calls.push([method, profileId, surface].join("/"));
    if (method === "openProfile") running.add(surface);
    else running.delete(surface);
    return route.fulfill({ json: { ok: true, value: { profileId, surface, stopped: true, message: "Done" } } });
  });
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const graph = page.locator("[data-route-focus]");
  const card = graph.locator('[data-agent-id="quick"]');
  const button = (name: string) => card.getByRole("button", { name, exact: true });
  const shortcuts = card.locator(".route-agent-actions");
  await expect(shortcuts).toHaveCSS("opacity", "0");
  const body = card.locator(":scope > button");
  const initialBounds = await body.boundingBox();
  await card.hover();
  await expect(shortcuts).toHaveCSS("opacity", "1");
  await expect(shortcuts.locator("button")).toHaveCount(3);
  const checkToolbar = async () => {
    expect(await body.boundingBox()).toEqual(initialBounds);
    const bounds = (await card.boundingBox())!;
    const bar = (await shortcuts.boundingBox())!;
    expect(bar.x + bar.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    expect(bar.x + bar.width).toBeGreaterThan(bounds.x + bounds.width - 12);
    expect(bar.y).toBeGreaterThan(bounds.y + bounds.height * 0.75);
    expect(bar.y + bar.height).toBeGreaterThan(bounds.y + bounds.height);
    const rows = await shortcuts.locator("button").evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
    expect(new Set(rows).size).toBe(1);
  };
  await checkToolbar();
  await button("Copy CLI command").hover();
  await expect(page.getByRole("tooltip")).toHaveText(expectedCommand);
  expect(copied).toEqual([]);
  await button("Copy CLI command").click();
  await expect.poll(() => copied).toEqual([expectedCommand]);
  expect(calls).toEqual([]);
  await button("Launch App").click();
  await expect(button("Copy CLI command")).toBeEnabled();
  await checkToolbar();
  await button("Stop App").click();
  await expect(button("Launch App")).toBeEnabled();
  expect(calls).toEqual(["openProfile/quick/app", "stopProfile/quick/app"]);
  await expect(graph).toHaveAttribute("data-route-focus", "global");
  await card.click();
  await expect(graph).toHaveAttribute("data-route-focus", "quick");
  await button("Agent details").click();
  await expect(page.locator("[data-inspector-open]")).toBeVisible();
  const drawer = page.getByRole("dialog", { name: "Test Codex" });
  await expect(drawer).toHaveAttribute("data-placement", "right");
  await expect(drawer.getByRole("tablist")).toBeVisible();
  const headerAction = (name: string) => drawer.locator("header").getByRole("button", { name, exact: true });
  await expect(headerAction("Launch App")).toHaveText("");
  await expect(headerAction("Copy CLI command")).toHaveText("");
  await headerAction("Copy CLI command").hover();
  await expect(page.getByRole("tooltip")).toHaveText(expectedCommand);
  expect(copied).toEqual([expectedCommand]);
  await headerAction("Copy CLI command").click();
  await expect.poll(() => copied).toEqual([expectedCommand, expectedCommand]);
  await headerAction("Launch App").click();
  await headerAction("Stop App").click();
  await expect(headerAction("Launch App")).toBeEnabled();
  expect(calls.slice(2)).toEqual(["openProfile/quick/app", "stopProfile/quick/app"]);
  await expect.poll(async () => drawer.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return [Math.round(innerWidth - rect.right), Math.round(rect.top), Math.round(innerHeight - rect.bottom)];
  })).toEqual([12, 12, 12]);
  await page.setViewportSize({ width: 800, height: 700 });
  await expect(drawer).toHaveCSS("width", "776px");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(graph).toHaveAttribute("data-route-focus", "quick");
});

test("focuses agent routes and loads the full model library only to change an individual binding", async ({ page }) => {
  await seedProviderConfig(page, false);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    config.Providers[0].models.push("vendor/second");
    for (let i = 1; i <= 15; i++) {
      config.Providers.push({ api_base_url: "http://127.0.0.1:9/v1", api_key: "test-key-" + i, type: "openai_chat_completions",
        id: "remote-" + i, name: "remote-" + i,
        models: Array.from({ length: 20 }, (_, j) => "shared-" + j) });
    }
    config.profile.profiles = [{
      agent: "claude-code", enabled: false, id: "route-test", name: "Test Claude", scope: "miwu",
      model: "config-only/config-only-model", sonnetModel: "config-only/config-only-model"
    }, {
      agent: "codex", enabled: false, id: "route-codex", name: "Test Codex", scope: "miwu",
      model: "remote-1/shared-1", codexNativeImageGeneration: true
    }];
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const graph = page.locator("[data-route-focus]");
  const models = graph.locator('[data-sankey-node="model"]');
  await expect(graph).toHaveAttribute("data-route-focus", "global");
  await expect(models).toHaveCount(2);
  await expect(graph.locator("[data-drop-provider]")).toHaveCount(2);
  await graph.getByRole("button", { name: /More providers/ }).click();
  await expect(graph.locator("[data-drop-provider]")).toHaveCount(16);
  await graph.getByRole("button", { name: /Collapse providers/ }).click();
  await expect(graph.locator("[data-drop-provider]")).toHaveCount(2);
  await expect(graph).not.toContainText("shared-18");
  await expect(graph).not.toContainText("vendor/second");
  await expect(page.locator("[data-library-model]")).toHaveCount(0);
  await expect(graph.locator("[data-route-id]")).toHaveCount(3);
  const primary = graph.locator('[data-route-id="agent:route-test:model"]');
  const grid = graph.locator(".route-map-grid");
  const beforeSelection = await grid.boundingBox();
  await primary.click();
  await expect(graph.locator("footer")).toHaveCount(0);
  const actions = graph.locator("[data-node-actions]");
  await expect(actions).toBeVisible();
  expect(await grid.boundingBox()).toEqual(beforeSelection);
  const nodeBox = (await primary.boundingBox())!;
  const panelBox = (await actions.boundingBox())!;
  const gap = Math.max(panelBox.x - nodeBox.x - nodeBox.width, nodeBox.x - panelBox.x - panelBox.width,
    panelBox.y - nodeBox.y - nodeBox.height, nodeBox.y - panelBox.y - panelBox.height);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThanOrEqual(10);
  await graph.locator('[data-agent-id="route-codex"]').hover();
  await expect(graph.locator("[data-node-actions]")).toContainText("Test Claude › Primary model › config-only › config-only-model");
  await expect(graph.getByRole("button", { name: "Disconnect", exact: true })).toBeDisabled();
  await expect(graph).toHaveAttribute("data-route-focus", "global");
  await expect(graph.locator('[data-agent-id="route-test"]')).toHaveAttribute("data-active", "true");
  await expect(graph.locator('[data-agent-id="route-codex"]')).toHaveAttribute("data-muted", "true");
  await expect(graph.locator('[data-provider-name="config-only"]')).toHaveAttribute("data-active", "true");
  await expect(graph.locator('[data-provider-name="remote-1"]')).toHaveAttribute("data-muted", "true");
  await graph.locator(".route-map-grid").click({ position: { x: 4, y: 60 } });
  await expect(primary).toHaveAttribute("aria-pressed", "false");
  await primary.hover();
  await graph.getByRole("button", { name: "Change model · Test Claude · Primary model", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Model library" })).toHaveAttribute("data-placement", "right");
  await page.keyboard.press("Escape");
  await graph.locator('[data-agent-id="route-test"]').click();
  await expect(models).toHaveCount(1);
  await expect(graph.locator('[data-drop-provider="remote-1"]')).toHaveCount(0);
  const providerSearch = graph.getByRole("textbox", { name: "Search providers" });
  await providerSearch.fill("remote-1");
  await expect(graph.locator('[data-drop-provider="remote-1"]')).toHaveCount(1);
  await providerSearch.clear();
  await expect(graph).not.toContainText("shared-1");
  await expect(graph.locator("[data-route-id]")).toHaveCount(2);
  const opus = page.locator('[data-route-role="opusModel"]');
  await expect(opus).toHaveCount(0);
  await page.getByRole("button", { name: "More roles" }).click();
  await opus.click();
  await page.getByRole("button", { name: "Bind model", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Model library" });
  await picker.getByPlaceholder("Search providers or models").fill("remote-15/shared-18");
  await expect(picker.locator("[data-library-model]")).toHaveCount(1);
  await picker.locator("[data-library-model]").click();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(models).toHaveCount(1);
  await graph.getByRole("button", { name: "Bind model", exact: true }).click();
  await picker.getByPlaceholder("Search providers or models").fill("second");
  await picker.locator('[data-library-model="config-only/vendor/second"]').click();
  await picker.getByRole("button", { name: "Bind model", exact: true }).click();
  await expect(models).toHaveCount(2);
  await expect.poll(() => page.evaluate(async () => {
    const profile = (await window.miwu!.getConfig()).profile.profiles[0];
    return [profile.model, profile.opusModel, profile.sonnetModel];
  })).toEqual(["config-only/config-only-model", "config-only/vendor/second", "config-only/config-only-model"]);
  await graph.getByRole("button", { name: "Change model", exact: true }).click();
  await expect(picker.getByText("Recently selected")).toBeVisible();
  await expect(picker.getByRole("button", { name: /Connect a new provider/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await graph.locator('[data-agent-id="route-codex"]').click();
  await expect(models).toHaveCount(1);
  const image = page.locator('[data-route-role="codexNativeImageModel"]');
  await graph.locator("[data-drag-model]").dragTo(image);
  await expect(image).not.toHaveAttribute("title", /shared-1/);
  await graph.locator('[data-agent-id="route-codex"]').click();
  await expect(models).toHaveCount(3);
  const model = graph.locator('[data-drag-model="config-only/vendor/second"]');
  const codex = graph.locator('[data-route-id="agent:route-codex:model"]');
  await model.dragTo(codex);
  await expect.poll(() => page.evaluate(async () =>
    (await window.miwu!.getConfig()).profile.profiles[1].model)).toBe("config-only/vendor/second");
  await primary.hover();
  await graph.getByRole("button", { name: "Change model · Test Claude · Primary model", exact: true }).click();
  await picker.getByPlaceholder("Search providers or models").fill("second");
  await expect(page.locator("[data-library-model]")).toHaveCount(1);
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  await graph.locator('[data-agent-id="route-test"]').click();
  await expect(opus).toHaveAttribute("title", /vendor\/second/);
});

test("wires an agent and an individual route to an unused provider without changing sibling roles", async ({ page }) => {
  await seedProviderConfig(page);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    const provider = { api_base_url: "http://127.0.0.1:9/v1", api_key: "test-key", type: "openai_chat_completions" as const };
    config.Providers.push({ ...provider, name: "alternate", id: "alternate", models: ["one", "vendor/two"] },
      { ...provider, name: "disabled", id: "disabled", enabled: false, models: ["none"] });
    config.profile.profiles = [{
      agent: "claude-code", enabled: false, id: "wire", name: "Wire agent", scope: "miwu",
      model: "config-only/config-only-model", opusModel: "config-only/config-only-model"
    }];
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const graph = page.locator("[data-route-focus]");
  const agent = graph.locator('[data-agent-id="wire"]');
  const opus = graph.locator('[data-route-role="opusModel"]');
  const provider = graph.locator('[data-drop-provider="alternate"]');
  const picker = page.getByRole("dialog", { name: "Model library" });
  const current = () => page.evaluate(async () => {
    const profile = (await window.miwu!.getConfig()).profile.profiles[0];
    return [profile.model, profile.opusModel];
  });
  await graph.getByRole("button", { name: /More providers/ }).click();
  await expect(graph.locator('[data-drop-provider="disabled"]')).toHaveCount(0);
  await agent.dragTo(graph.locator('[data-wire-port="new-rule"]'));
  await expect(page.getByRole("dialog", { name: "Add Routing Rule" })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();

  await agent.hover();
  await page.mouse.down();
  await provider.hover();
  await expect(graph.locator("[data-wire-preview]")).toHaveAttribute("d", /^M /);
  await expect(provider).toHaveAttribute("data-wire-over", "true");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(graph.locator("[data-wire-preview]")).not.toHaveAttribute("d", /^M /);
  await expect(picker).toBeHidden();
  await agent.dragTo(provider);
  await expect(picker).toContainText("Wire agent › Primary model");
  await expect(picker.locator("[data-library-model]")).toHaveCount(2);
  await picker.locator('[data-library-model="alternate/one"]').click();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  expect(await current()).toEqual(["config-only/config-only-model", "config-only/config-only-model"]);

  const search = graph.getByRole("textbox", { name: "Search providers" });
  await search.fill("alter");
  await expect(graph.locator('[data-sankey-node="provider"]')).toHaveCount(1);
  await opus.dragTo(provider);
  await expect(picker).toContainText("Wire agent › Opus");
  await picker.locator('[data-library-model="alternate/vendor/two"]').click();
  await picker.getByRole("button", { name: "Change model", exact: true }).click();
  await expect.poll(current).toEqual(["config-only/config-only-model", "alternate/vendor/two"]);
  await search.clear();
  await expect(opus).toContainText("vendor/two");
  await expect(graph.locator('[data-model-provider="alternate"][data-drag-model]')).toHaveCount(1);
  await provider.dragTo(agent);
  await expect(picker).toContainText("Wire agent › Primary model");
  await picker.locator('[data-library-model="alternate/one"]').click();
  await picker.getByRole("button", { name: "Change model", exact: true }).click();
  await expect.poll(current).toEqual(["alternate/one", "alternate/vendor/two"]);
  await opus.click();
  const actions = graph.locator("[data-node-actions]");
  await actions.getByRole("button", { name: "Change provider" }).click();
  const providers = page.getByRole("dialog", { name: "Change provider" });
  await expect(providers.getByRole("button", { name: /disabled/ })).toHaveCount(0);
  await providers.getByRole("button", { name: /config-only/ }).click();
  await picker.locator('[data-library-model="config-only/config-only-model"]').click();
  await picker.getByRole("button", { name: "Change model", exact: true }).click();
  await expect.poll(current).toEqual(["alternate/one", "config-only/config-only-model"]);
  await actions.getByRole("button", { name: "Disconnect", exact: true }).click();
  await actions.getByRole("button", { name: "Cancel" }).click();
  expect(await current()).toEqual(["alternate/one", "config-only/config-only-model"]);
  await actions.getByRole("button", { name: "Disconnect", exact: true }).click();
  await actions.getByRole("button", { name: "Confirm disconnect" }).click();
  await expect.poll(async () => (await current()).map(value => value || "")).toEqual(["alternate/one", ""]);
});

test("keeps the model column compact and attaches tools to chosen routes with reversible wires", async ({ page }) => {
  await seedProviderConfig(page);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    config.Providers[0].models.push(...Array.from({ length: 22 }, (_, n) => "family/choice-" + n));
    config.profile.profiles = [{ agent: "claude-code", enabled: false, id: "tool-cc", name: "Claude Code", scope: "miwu",
      model: "config-only/config-only-model", opusModel: "config-only/config-only-model" }];
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  const open = async () => {
    await page.reload();
    await waitForBridge(page);
    await page.getByRole("button", { name: "Configuration", exact: true }).click();
  };
  await open();
  await expect(page.getByRole("button", { name: /^(Fusion|Models)$/ })).toHaveCount(0);
  const graph = page.locator("[data-route-focus]");
  const vendor = graph.locator('[data-drop-provider="config-only"]');
  const models = graph.locator('[data-sankey-node="model"]');
  const base = graph.locator('[data-drag-model="config-only/config-only-model"]');
  const vision = graph.locator('[data-tool-name="vision_understand"]');
  const web = graph.locator('[data-tool-name="web_search"]');
  const alias = graph.locator('[data-drag-model^="Fusion/"]');
  const dialog = page.getByRole("dialog", { name: "Attach tools" });
  const manage = page.getByRole("dialog", { name: "Manage model tools" });
  const getState = () => page.evaluate(async () => {
    const cfg = await window.miwu!.getConfig();
    const agent = cfg.profile.profiles[0];
    return [agent.model, agent.opusModel, cfg.virtualModelProfiles?.length ?? 0, cfg.virtualModelProfiles?.[0]?.baseModel?.fixedModel];
  });
  await expect(models).toHaveCount(1);
  await expect(graph.locator("[data-provider-model-wire]")).toHaveCount(1);
  await expect(vision).toHaveCount(0);
  const ports = vendor.locator(".route-port");
  await expect(ports).toHaveCount(2);
  expect(await vendor.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return [...el.querySelectorAll(".route-port")].map(port => {
      const { x, y, width, height } = port.getBoundingClientRect();
      return [Math.round((x + width / 2 - rect.x) / rect.width), Math.round(y + height / 2 - rect.y - rect.height / 2)];
    });
  })).toEqual([[0, 0], [1, 0]]);
  await expect(base.locator("[data-model-owner]")).toHaveCount(1);
  await expect(base.locator("[data-model-owner] img")).toHaveAttribute("alt", "Claude Code");
  await base.focus();
  const usage = page.getByRole("tooltip").filter({ has: page.locator("[data-model-usage]") });
  await expect(usage).toContainText("Claude Code");
  await expect(usage).toContainText("Primary model · Opus");
  await base.blur();
  await expect(usage).toBeHidden();
  await expect(base).toContainText("2 routes");
  await graph.getByRole("button", { name: /All tools/ }).click();
  const xs = await Promise.all([graph.locator('[data-agent-id="tool-cc"]'), graph.locator('[data-route-role="model"]'), vendor, base, vision]
    .map(node => node.evaluate(el => el.getBoundingClientRect().left)));
  expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  await vendor.click();
  await expect(models).toHaveCount(1);
  await graph.getByRole("button", { name: "Show models", exact: true }).click();
  await expect(models).toHaveCount(7);
  await expect(ports).toHaveCount(2);
  await expect(graph.locator("[data-model-owner]")).toHaveCount(1);
  await graph.getByRole("button", { name: "Next page" }).click();
  await expect(graph.locator('[data-drag-model="config-only/family/choice-6"]')).toBeVisible();
  await graph.getByRole("searchbox", { name: "Search models" }).fill("choice-21");
  await expect(models).toHaveCount(2);
  await graph.locator("[data-node-actions]").getByRole("button", { name: "Collapse models" }).click();
  await expect(models).toHaveCount(1);
  await base.hover();
  const attach = graph.getByRole("button", { name: "Attach tools · config-only/config-only-model" });
  await attach.click();
  await expect(attach).toHaveAttribute("aria-pressed", "true");
  await expect(graph).toContainText("Choose a tool to attach");
  await vision.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(graph.locator("[data-model-tool-wire]")).toHaveCount(0);
  await base.dragTo(vision);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("checkbox", { name: /Opus/ }).check();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(graph.locator('[data-model-tool-wire="vision_understand"]')).toHaveCount(1);
  await expect(alias).toBeVisible();
  await expect.poll(getState).toEqual(["config-only/config-only-model", "Fusion/fusion-1", 1, "config-only/config-only-model"]);
  await open();
  await expect(graph.locator('[data-model-provider="config-only"]')).toHaveCount(2);
  await graph.getByRole("button", { name: /All tools/ }).click();
  await web.dragTo(alias);
  await expect(manage).toContainText("Claude Code · Opus");
  await manage.getByRole("button", { name: "Save", exact: true }).click();
  await expect(graph.locator("[data-model-tool-wire]")).toHaveCount(2);
  await expect.poll(() => page.evaluate(async () =>
    (await window.miwu!.getConfig()).virtualModelProfiles?.[0]?.execution.matchWebSearch)).toBe(true);
  await alias.click();
  await expect(manage).toBeHidden();
  await graph.getByRole("button", { name: "Manage model tools" }).click();
  await manage.getByRole("button", { name: "Detach all tools" }).click();
  await manage.getByRole("button", { name: "Confirm removal" }).click();
  await expect.poll(getState).toEqual(["config-only/config-only-model", "config-only/config-only-model", 0, undefined]);
  await expect(graph.locator("[data-model-tool-wire]")).toHaveCount(0);
  await expect(models).toHaveCount(1);
});

test("provider icons show only their agent's routes and models on that provider", async ({ page }) => {
  await seedProviderConfig(page);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    config.Providers[0].models.push("family/second", "third");
    config.Providers[0].modelDisplayNames = { "family/second": "Fast model" };
    config.Providers.push({ api_base_url: "http://127.0.0.1:9/v1", api_key: "test-key", type: "openai_chat_completions",
      name: "another", id: "another", models: ["outside"] });
    config.profile.profiles = [
      { agent: "claude-code", enabled: false, id: "cc", name: "Work Claude", scope: "miwu",
        model: "config-only/config-only-model", opusModel: "config-only/family/second", sonnetModel: "another/outside" },
      { agent: "codex", enabled: false, id: "cd", name: "My Codex", scope: "miwu", model: "config-only/third" }
    ];
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const graph = page.locator("[data-route-focus]");
  const vendor = graph.locator('[data-drop-provider="config-only"]');
  const icons = vendor.locator("[data-provider-owner] img");
  const usage = page.locator('[data-provider-usage="config-only"]');
  await expect(icons).toHaveCount(2);
  await expect(icons.first()).toHaveAttribute("alt", "Work Claude");
  await expect(icons.last()).toHaveAttribute("alt", "My Codex");
  await expect(graph.locator('[data-drop-provider="another"] [data-provider-owner]')).toHaveCount(1);
  await vendor.focus();
  await expect(usage.locator("[data-usage-route]")).toHaveCount(3);
  await expect(usage).toContainText("3 models");
  await icons.first().hover();
  await expect(usage.locator("[data-usage-source]")).toHaveCount(1);
  await expect(usage).not.toContainText("3 models");
  await expect(usage).toContainText("Work Claude");
  await expect(usage.locator('[data-usage-route="agent:cc:model"]')).toContainText("Primary model→config-only-model");
  await expect(usage.locator('[data-usage-route="agent:cc:opusModel"]')).toContainText("Opus→Fast model · family/second");
  await expect(usage).not.toContainText("Sonnet");
  await expect(usage).not.toContainText("third");
  await expect(graph.locator('.route-node:has([data-drop-model="config-only/third"])')).toHaveAttribute("data-muted", "true");
  await icons.last().hover();
  await expect(usage).toContainText("My Codex");
  await expect(usage).not.toContainText("Work Claude");
  await expect(usage.locator("[data-usage-route]")).toHaveText(["Primary model→third"]);
  await expect(vendor).toHaveAttribute("aria-pressed", "false");
  await page.mouse.move(10, 10);
  await expect(usage).toBeHidden();
  await graph.locator('[data-agent-id="cd"]').click();
  await expect(icons).toHaveCount(2);
  await icons.first().hover();
  await expect(usage.locator("[data-usage-route]")).toHaveCount(2);
  await expect(usage).toContainText("Work Claude");
  await expect(graph.locator("[data-node-actions]")).toHaveCount(0);
});

test("pinning a route scopes shared tool edits and removal without changing the other agent", async ({ page }) => {
  await seedProviderConfig(page);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    const model = "config-only/config-only-model";
    config.profile.profiles = [
      { agent: "claude-code", enabled: false, id: "cc", name: "Claude Code", scope: "miwu", model, opusModel: model },
      { agent: "codex", enabled: false, id: "cd", name: "Codex", scope: "miwu", model }
    ];
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const graph = page.locator("[data-route-focus]");
  const state = () => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    const [cc, cd] = config.profile.profiles;
    return [cc.model, cc.opusModel, cd.model, config.virtualModelProfiles?.map(vm => !!vm.execution.matchWebSearch)];
  });
  const base = graph.locator('[data-drag-model="config-only/config-only-model"]');
  const vision = graph.locator('[data-tool-name="vision_understand"]');
  const icons = base.locator("[data-model-owner] img");
  await expect(icons).toHaveCount(2);
  await expect(icons.first()).toHaveAttribute("alt", "Claude Code");
  await expect(icons.last()).toHaveAttribute("alt", "Codex");
  const [first, second] = await icons.evaluateAll(items => items.map(item => item.getBoundingClientRect()));
  expect(second.x).toBeGreaterThan(first.x);
  expect(second.x).toBeLessThan(first.right);
  await icons.first().hover();
  const usage = page.locator('[data-model-usage="config-only/config-only-model"]');
  await expect(usage.locator('[data-usage-source="agent:cc"]')).toContainText("Claude Code");
  await expect(usage.locator('[data-usage-source="agent:cc"]')).toContainText("Primary model · Opus");
  await expect(usage.locator('[data-usage-source="agent:cd"]')).toContainText("Codex");
  await expect(usage.locator('[data-usage-source="agent:cd"]')).toContainText("Primary model");
  await expect(usage.locator('[data-usage-source="agent:cd"]')).not.toContainText("Opus");
  await expect(usage.locator("[data-highlighted]")).toHaveAttribute("data-usage-source", "agent:cc");
  await expect(graph.locator('[data-agent-id="cd"]')).toHaveAttribute("data-muted", "true");
  await icons.last().hover();
  await expect(usage.locator("[data-highlighted]")).toHaveAttribute("data-usage-source", "agent:cd");
  await expect(graph.locator('[data-agent-id="cc"]')).toHaveAttribute("data-muted", "true");
  await expect(base).toHaveAttribute("aria-pressed", "false");
  await page.mouse.move(10, 10);
  await expect(usage).toBeHidden();
  await base.click();
  await expect(graph.locator("[data-node-actions]")).toContainText("Claude Code › Primary model · Opus");
  await expect(graph.locator("[data-node-actions]")).toContainText("Codex › Primary model");
  await base.click();
  await expect(vision).toHaveCount(0);
  const bounds = (await base.boundingBox())!;
  await page.mouse.move(10, 10);
  await base.hover();
  await expect(usage).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width, bounds.y + bounds.height / 2);
  await expect(usage).toBeHidden();
  await vision.hover();
  await page.mouse.up();
  const dialog = page.getByRole("dialog", { name: "Attach tools" });
  await expect(dialog.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "All references" }).click();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  const shared = "Fusion/fusion-1";
  await expect.poll(state).toEqual([shared, shared, shared, [false]]);
  const opus = graph.locator('[data-route-role="opusModel"]');
  await opus.click();
  await graph.locator('[data-tool-name="web_search"]').dragTo(graph.locator('[data-drag-model="Fusion/fusion-1"]'));
  const manage = page.getByRole("dialog", { name: "Manage model tools" });
  await expect(manage.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(manage.getByRole("checkbox", { name: /Opus/ })).toBeChecked();
  await manage.getByRole("button", { name: "Current agent" }).click();
  await expect(manage.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await manage.getByRole("button", { name: "This route" }).click();
  await expect(manage).toContainText("A separate tool configuration will be created");
  await manage.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(state).toEqual([shared, "Fusion/fusion-2", shared, [false, true]]);
  await expect(graph.locator('[data-drag-model="Fusion/fusion-1"] [data-model-owner]')).toHaveCount(2);
  await expect(graph.locator('[data-drag-model="Fusion/fusion-2"] [data-model-owner] img')).toHaveAttribute("alt", "Claude Code");
  await graph.locator('[data-route-id="agent:cc:model"]').click();
  await graph.locator("[data-node-actions]").getByRole("button", { name: "Manage model tools" }).click();
  await manage.getByRole("button", { name: "Detach tools from selected routes" }).click();
  await expect(manage.getByRole("alert")).toContainText("only the selected routes");
  await manage.getByRole("button", { name: "Confirm removal" }).click();
  await expect.poll(state).toEqual(["config-only/config-only-model", "Fusion/fusion-2", shared, [false, true]]);
});

test("keeps tools in reach below a long provider list and can prepare an unbound model by clicking", async ({ page }) => {
  await seedProviderConfig(page);
  await page.setViewportSize({ width: 1360, height: 800 });
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    config.profile.profiles = [{ agent: "claude-code", enabled: false, id: "cc", name: "Claude Code", scope: "miwu",
      model: "config-only/config-only-model" }];
    config.Providers.push(...Array.from({ length: 15 }, (_, i) => ({
      api_base_url: "http://127.0.0.1:9/v1", api_key: "test-key", type: "openai_chat_completions" as const,
      id: "provider-" + i, name: "provider-" + i, models: ["example"]
    })));
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const graph = page.locator("[data-route-focus]");
  await graph.getByRole("button", { name: /More providers/ }).click();
  const grid = graph.locator(".route-map-grid");
  const allTools = graph.getByRole("button", { name: /All tools/ });
  await expect(graph.getByRole("group", { name: "Canvas zoom" })).toHaveCount(0);
  const agent = graph.locator('[data-agent-id="cc"]');
  const initial = (await agent.boundingBox())!;
  const headings = graph.locator(".route-map-heading");
  const headingSizes = () => headings.evaluateAll(items => items.map(el => {
    const title = el.querySelector(".route-heading-title")!;
    const icon = title.querySelector("svg")!.getBoundingClientRect();
    return [getComputedStyle(title).fontSize, icon.width, icon.height, el.getBoundingClientRect().height];
  }));
  const initialSizes = await headingSizes();
  expect(initialSizes).toHaveLength(5);
  const checkColumns = async () => {
    expect(await headingSizes()).toEqual(initialSizes);
    const nodes = [agent, graph.locator('[data-route-role="model"]'), graph.locator('[data-provider-name="config-only"]'),
      graph.locator('[data-sankey-node="model"]'), allTools];
    for (const [i, node] of nodes.entries()) {
      const header = (await headings.nth(i).boundingBox())!;
      const box = (await node.first().boundingBox())!;
      expect(Math.abs(header.x - box.x), "column " + i).toBeLessThan(2);
      expect(Math.abs(header.width - box.width), "column " + i).toBeLessThan(3);
    }
  };
  const checkPinned = async () => {
    await checkColumns();
    const positions = await allTools.evaluate(el => {
      const grid = el.closest(".route-map-grid")!;
      return [0, 55, 130, 270, 330, 0].map(y => {
        grid.scrollTop = y;
        return el.getBoundingClientRect().top;
      });
    });
    expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(1);
  };
  await checkPinned();
  await grid.dispatchEvent("wheel", { ctrlKey: true, deltaY: 50, clientX: 600, clientY: 350 });
  expect((await agent.boundingBox())!.width).toBe(initial.width);
  for (const width of [1024, 1600, 1360]) {
    await page.setViewportSize({ width, height: 800 });
    await checkPinned();
    const available = await grid.evaluate(el => el.clientWidth);
    expect((await agent.boundingBox())!.width).toBeCloseTo(available * 0.16, 0);
    expect(await grid.evaluate(el => el.scrollWidth)).toBe(available);
  }
  const lastProvider = graph.locator('[data-drop-provider="provider-14"]');
  await lastProvider.click();
  const actions = graph.locator("[data-node-actions]");
  await expect(actions).toBeInViewport({ ratio: 1 });
  await grid.evaluate(el => { el.scrollTop = 0; });
  await expect(actions).toBeHidden();
  await lastProvider.scrollIntoViewIfNeeded();
  await expect(actions).toBeInViewport({ ratio: 1 });
  await graph.getByRole("button", { name: "Show models", exact: true }).click();
  await graph.getByRole("button", { name: /All tools/ }).click();
  const model = graph.locator('[data-drag-model="provider-14/example"]');
  const search = graph.locator('[data-tool-name="web_search"]');
  await expect(model).toBeInViewport();
  await expect(search).toBeInViewport();
  await search.click();
  await model.click();
  const dialog = page.getByRole("dialog", { name: "Attach tools" });
  await expect(dialog).toContainText("provider-14/example");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    return [config.profile.profiles[0].model, config.virtualModelProfiles?.[0]?.baseModel?.fixedModel];
  })).toEqual(["config-only/config-only-model", "provider-14/example"]);
  await graph.locator(".route-map-heading").getByRole("button", { name: "Collapse models" }).click();
  const alias = graph.locator('[data-drag-model^="Fusion/"]');
  await expect(alias).toHaveCount(0);
  await graph.getByRole("button", { name: "Saved models with tools" }).click();
  await alias.scrollIntoViewIfNeeded();
  await expect(alias).toContainText("Web search");
  await alias.dragTo(graph.locator('[data-route-role="model"]'));
  await expect.poll(() => page.evaluate(async () =>
    (await window.miwu!.getConfig()).profile.profiles[0].model)).toEqual("Fusion/fusion-1");
  const wire = graph.locator('[data-model-tool-wire="web_search"]');
  await expect(wire).toHaveCount(1);
  for (const scrollTop of [0, 180, 320]) {
    await grid.evaluate((el, top) => { el.scrollTop = top; }, scrollTop);
    await expect.poll(async () => wire.evaluate(element => {
      const path = element as SVGPathElement;
      const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!);
      const tool = document.querySelector('[data-tool-name="web_search"]')!.getBoundingClientRect();
      return Math.hypot(end.x - tool.left, end.y - (tool.top + tool.bottom) / 2);
    })).toBeLessThan(2);
  }
});

test("drawing a wire to another agent's condition reviews and saves an independent rule", async ({ page }) => {
  await seedProviderConfig(page, true);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    const original = config.profile.profiles[0];
    original.routing = {
      enabled: true,
      rules: [{ ...config.Router.rules[0], id: "source-only", name: "Source condition" }]
    };
    config.profile.profiles.push({ agent: "claude-code", id: "destination", name: "Destination",
      enabled: false, scope: "miwu", model: original.model });
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const graph = page.locator("[data-route-focus]");
  const route = graph.locator('[data-route-id="agent:rename-profile:rule:source-only:0"]');
  const dest = graph.locator('[data-agent-id="destination"]');
  const dialog = page.getByRole("dialog", { name: "Add Routing Rule" });
  await route.dragTo(dest);
  await expect(dialog).toContainText("Independent copy for · Destination");
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(graph.getByText("Source condition", { exact: true })).toHaveCount(1);
  await dest.dragTo(route);
  await dialog.locator('input[value="Source condition"]').fill("Independent condition");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => page.evaluate(async () => {
    const { profile } = await window.miwu!.getConfig();
    const source = profile.profiles[0].routing?.rules[0];
    const copy = profile.profiles[1].routing?.rules[0];
    return [source?.name, copy?.name, source?.id !== copy?.id, copy?.rewrites?.[0].value, copy?.fallback?.models[0]];
  })).toEqual(["Source condition", "Independent condition", true, "config-only/config-only-model", "config-only/config-only-model"]);
});

test("edits an agent condition without changing shared fallback or global rules", async ({ page }) => {
  await seedProviderConfig(page, true);
  await page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    config.Providers[0].models.push("alternate");
    config.profile.profiles[0].routing = {
      enabled: true,
      rules: Array.from({ length: 7 }, (_, i) => ({
        ...config.Router.rules[0], name: "Condition " + i, id: "local-" + i
      }))
    };
    await window.miwu!.saveConfig(config, { applyProfile: false });
  });
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  const graph = page.locator("[data-route-focus]");
  await expect(graph.locator('[data-sankey-node="gateway"]')).toBeVisible();
  await graph.locator('[data-route-group="agent:rename-profile"]').first().click();
  await expect(graph).toHaveAttribute("data-route-focus", "rename-profile");
  await expect(graph.getByRole("button", { name: /Conditional routing rules 1\/2/ })).toHaveAttribute("aria-pressed", "true");
  await expect(graph.locator('[data-sankey-node="gateway"]')).toHaveCount(0);
  await graph.getByRole("button", { name: /Conditional routing rules 2\/2/ }).click();
  await expect(graph.locator("[data-route-id]")).toHaveCount(1);
  await graph.getByRole("button", { name: "Edit rule", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit Routing Rule" });
  await expect(editor).toBeVisible();
  await editor.getByRole("button", { name: "Close dialog" }).click();
  await graph.getByRole("button", { name: "Change model", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Model library" });
  await picker.locator('[data-library-model="config-only/alternate"]').click();
  await picker.getByRole("button", { name: "Change model", exact: true }).click();
  const original = "config-only/config-only-model";
  await expect.poll(() => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    const profile = config.profile.profiles[0];
    const rules = profile.routing!.rules;
    return [rules[6].rewrites?.[0].value, rules[6].fallback?.models[0], rules[0].rewrites?.[0].value,
      profile.model, config.Router.rules[0].rewrites?.[0].value, config.Router.fallback.models[0]];
  })).toEqual(["config-only/alternate", original, original, original, original, original]);
  await graph.locator("[data-node-actions]").getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(graph.getByRole("alert")).toContainText("disable this rule");
  await graph.getByRole("button", { name: "Confirm disconnect" }).click();
  await expect.poll(() => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    const rules = config.profile.profiles[0].routing!.rules;
    return [rules.length, rules[6].enabled, rules[6].rewrites?.[0].value, rules[6].fallback?.models[0], config.Router.rules[0].enabled];
  })).toEqual([7, false, "config-only/alternate", original, true]);
  const agent = graph.locator('[data-agent-id="rename-profile"]');
  await agent.hover();
  await agent.getByRole("button", { name: "Agent details" }).click();
  const inspector = page.locator('aside[data-inspector-open="true"]');
  await expect(inspector.getByLabel("Profile name")).toHaveValue("Rename profile");
  await inspector.getByRole("button", { name: "Close", exact: true }).click();
  await expect(graph).toHaveAttribute("data-route-focus", "rename-profile");
  await graph.getByRole("button", { name: "Add routing rule", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add Routing Rule" })).toBeVisible();
});

test("keeps config-only provider fields when saving connection changes", async ({ page }) => {
  await prepareProviderRegressionPage(page);
  const inspector = await openProviderInspector(page);
  await inspector.getByRole("tab", { name: "Connection", exact: true }).click();
  const endpoint = "http://127.0.0.1:8/v1";
  await inspector.getByLabel("API endpoint").fill(endpoint);
  await inspector.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    const provider = config.Providers[0];
    return {
      endpoint: provider?.api_base_url,
      extraBody: provider?.extraBody,
      extraHeaders: provider?.extraHeaders,
      transformer: provider?.transformer
    };
  })).toEqual({
    endpoint,
    extraBody: configOnlyProvider.extraBody,
    extraHeaders: configOnlyProvider.extraHeaders,
    transformer: configOnlyProvider.transformer
  });
});

test("edits extraBody from the advanced settings section", async ({ page }) => {
  await prepareProviderRegressionPage(page);
  const inspector = await openProviderInspector(page);
  await inspector.getByRole("tab", { name: "Advanced", exact: true }).click();
  const extraBodyBox = inspector.getByLabel("Extra request body");
  await expect(extraBodyBox).toHaveValue(JSON.stringify(configOnlyProvider.extraBody, null, 2));
  await extraBodyBox.fill('{ "default": { "reasoning_effort": "max" } }');

  await inspector.getByRole("button", { name: "Save", exact: true }).click();

  await expect.poll(async () => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    return config.Providers[0]?.extraBody;
  })).toEqual({ default: { reasoning_effort: "max" } });
});

test("refuses to save a malformed advanced JSON box", async ({ page }) => {
  await prepareProviderRegressionPage(page);
  const inspector = await openProviderInspector(page);
  await inspector.getByRole("tab", { name: "Advanced", exact: true }).click();
  await inspector.getByLabel("Extra request body").fill("{ not json");
  await inspector.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.getByText(/Extra request body JSON is invalid|附加请求体不是合法的 JSON/)).toBeVisible();
  await expect.poll(async () => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    return config.Providers[0]?.extraBody;
  })).toEqual(configOnlyProvider.extraBody);
});

test("Zhipu Coding detects and saves three distinct endpoints from the preset gallery", async ({ page }) => {
  const paths: string[] = [];
  const upstream = createServer((request, response) => {
    request.resume();
    const path = request.url!;
    paths.push(request.method + " " + path);
    response.setHeader("content-type", "application/json");
    if (path === "/api/coding/paas/v4/chat/completions") {
      response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }));
    } else if (path === "/api/anthropic/v1/messages") {
      response.end(JSON.stringify({ type: "message", role: "assistant", content: [{ type: "text", text: "ok" }] }));
    } else if (path === "/api/v1/responses") {
      response.end(JSON.stringify({ id: "resp_1", object: "response", status: "completed", output: [] }));
    } else {
      response.writeHead(400).end("{}");
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  try {
    const address = upstream.address();
    if (!address || typeof address === "string") throw new Error("Missing local server port");
    const origin = "http://127.0.0.1:" + address.port;
    await page.route("**/api/miwu/rpc", async route => {
      const { method } = route.request().postDataJSON();
      if (method === "getProviderPresets") {
        // Keep the actual preset paths. Only the origin and model list are fixtures.
        const rpc = await (await route.fetch()).json();
        const preset = rpc.value.find((p: { id: string }) => p.id === "zhipu-cn-coding");
        for (const ep of [...preset.endpoints, ...preset.probeEndpoints]) {
          ep.baseUrl = origin + new URL(ep.baseUrl).pathname;
        }
        preset.defaultModels = ["glm-demo"];
        preset.account = { enabled: false, connectors: [] };
        return route.fulfill({ json: { ok: true, value: [preset] } });
      }
      if (method === "scanDiscoveredProviders" || method === "getLocalAgentProviderCandidates") {
        return route.fulfill({ json: { ok: true, value: [] } });
      }
      return route.continue();
    });
    await prepareProviderRegressionPage(page);
    await page.getByRole("button", { name: "Add provider", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add Provider", exact: true });
    await dialog.getByText("Zhipu AI (China) - Coding Plan", { exact: true }).click();
    await dialog.getByLabel("Name", { exact: true }).fill("GLM fixture");
    await dialog.getByLabel("API key", { exact: true }).fill("fixture-key");
    await expect(dialog.getByRole("button", { name: "Connect provider", exact: true })).toBeEnabled();
    expect(paths).toEqual([]);
    await dialog.getByRole("button", { name: "Detect protocols", exact: true }).click();
    await expect(dialog.locator("summary")).toContainText("OpenAI Responses");
    await dialog.locator("summary").click();
    const expected = [
      ["openai_chat_completions", "/api/coding/paas/v4", "/chat/completions"],
      ["anthropic_messages", "/api/anthropic", "/v1/messages"],
      ["openai_responses", "/api/v1", "/responses"]
    ];
    // Responses detection also probes WebSocket support with an HTTP upgrade.
    expect(paths.sort()).toEqual(["GET /api/v1/responses", ...expected.map(([, base, suffix]) => "POST " + base + suffix)].sort());
    for (const [, base, suffix] of expected) {
      await expect(dialog.getByText(origin + base + suffix, { exact: true })).toBeVisible();
    }
    await dialog.getByRole("button", { name: "Connect provider", exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await waitForBridge(page);
    const saved = await page.evaluate(async () => (await window.miwu!.getConfig()).Providers.find(p => p.name === "GLM fixture"));
    expect(saved?.api_base_url).toBe(origin + "/api/coding/paas/v4");
    expect(saved?.capabilities?.map(c => [c.type, c.baseUrl, c.endpoint, c.models]).sort())
      .toEqual(expected.map(([type, base, suffix]) => [type, origin + base, origin + base + suffix, ["glm-demo"]]).sort());
  } finally {
    upstream.closeAllConnections();
    upstream.close();
  }
});

test("model discovery explains a rejected catalog and clears the error on retry", async ({ page }) => {
  let denied = true;
  const upstream = createServer((_request, response) => {
    response.writeHead(denied ? 403 : 200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(denied ? { error: { message: "Missing originator" } } : { models: [{ slug: "codex-test" }] }));
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  try {
    const address = upstream.address();
    if (!address || typeof address === "string") throw new Error("Missing local server port");
    await prepareProviderRegressionPage(page);
    const dialog = await startCustomProvider(page, "Catalog", `http://127.0.0.1:${address.port}/v1`);
    const error = dialog.getByText(/HTTP 403.*Missing originator/);
    await expect(error).toBeVisible();
    denied = false;
    await dialog.getByRole("button", { name: "Fetch models" }).click();
    await expect(dialog.getByText("codex-test", { exact: true })).toBeVisible();
    await expect(error).toBeHidden();
  } finally {
    upstream.close();
  }
});

test("only probes selected models after selection and saves each model's verified protocol", async ({ page }) => {
  const calls: string[] = [];
  const clientHeaders = { "User-Agent": "codex_cli_rs/1.2.3", originator: "codex_cli_rs" };
  const modelAgents = new Set<string>();
  const probeAgents = new Set<string>();
  let gammaReady = false;
  const upstream = createServer(async (request, response) => {
    const client = JSON.stringify({ "User-Agent": request.headers["user-agent"], originator: request.headers.originator });
    if (request.url === "/v1/models") modelAgents.add(client);
    if (request.method === "POST") probeAgents.add(client);
    response.setHeader("content-type", "application/json");
    if (request.method === "GET") {
      response.end(JSON.stringify({ data: [{ id: "alpha" }, { id: "beta" }, { id: "gamma" }, { id: "unused" }] }));
      return;
    }
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    const model = body.model ?? request.url?.match(/models\/(.+):generateContent/)?.[1];
    calls.push(model);
    if ((model === "alpha" || (model === "gamma" && gammaReady)) && request.url === "/v1/chat/completions") {
      response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }));
    } else if (model === "beta" && request.url === "/v1/responses") {
      response.end(JSON.stringify({ id: "resp-1", object: "response", output: [] }));
    } else {
      response.writeHead(400);
      response.end(JSON.stringify({ error: { message: "unsupported model" } }));
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  try {
    const address = upstream.address();
    if (!address || typeof address === "string") throw new Error("Missing local server port");
    await prepareProviderRegressionPage(page);
    const dialog = await startCustomProvider(page, "Mixed", `http://127.0.0.1:${address.port}/v1`, clientHeaders);
    const connect = dialog.getByRole("button", { name: "Connect provider", exact: true });
    await dialog.getByRole("button", { name: "Add custom request header" }).click();
    await dialog.getByLabel("Header name", { exact: true }).last().fill("Originator");
    await expect(dialog.getByText("Duplicate request header name.")).toBeVisible();
    await dialog.getByRole("button", { name: "Remove request header" }).last().click();
    await dialog.getByText("alpha", { exact: true }).click();
    await dialog.getByText("beta", { exact: true }).click();
    expect(calls).toEqual([]);
    await dialog.getByRole("button", { name: "Detect protocols", exact: true }).click();
    await expect(dialog.locator("summary")).toHaveText([/alpha.*OpenAI Chat/, /beta.*OpenAI Responses/]);
    expect(calls.sort()).toEqual([...Array(5).fill("alpha"), ...Array(5).fill("beta")]);

    calls.length = 0;
    await dialog.getByText("gamma", { exact: true }).click();
    await expect(connect).toBeDisabled();
    await expect(dialog.locator("summary")).toHaveText([/alpha.*OpenAI Chat/, /beta.*OpenAI Responses/, /gamma.*Pending detection/]);
    expect(calls).toEqual([]);
    await dialog.getByRole("button", { name: "Detect new models", exact: true }).click();
    await expect(dialog.locator("summary").last()).toContainText("No verified protocol");
    const failure = dialog.locator("details").filter({ hasText: "gamma" }).last();
    await expect(failure).toBeVisible();
    await expect(failure.getByText("HTTP 400", { exact: true }).first()).toBeVisible();
    await expect(failure).toContainText("unsupported model");
    await expect(failure).toContainText(`http://127.0.0.1:${address.port}/v1/chat/completions`);
    await expect(connect).toBeDisabled();
    expect(calls).toEqual(Array(5).fill("gamma"));
    gammaReady = true;
    await dialog.getByRole("button", { name: "Retry unverified models", exact: true }).click();
    await expect(dialog.locator("summary").last()).toContainText("OpenAI Chat");
    await expect(connect).toBeEnabled();
    expect(calls).toEqual(Array(10).fill("gamma"));

    calls.length = 0;
    await dialog.getByRole("button", { name: "Detect again", exact: true }).click();
    await expect(connect).toBeEnabled();
    expect(calls.sort()).toEqual([...Array(5).fill("alpha"), ...Array(5).fill("beta"), ...Array(5).fill("gamma")]);
    await connect.click();
    await expect(dialog).toBeHidden();
    const saved = () => page.evaluate(async () => {
      const provider = (await window.miwu!.getConfig()).Providers.find(p => p.name === "Mixed");
      return provider?.capabilities?.map(c => [c.type, c.models]);
    });
    const expected = [["openai_chat_completions", ["alpha", "gamma"]], ["openai_responses", ["beta"]]];
    expect(modelAgents).toEqual(new Set([JSON.stringify(clientHeaders)]));
    expect(probeAgents).toEqual(new Set([JSON.stringify(clientHeaders)]));
    expect(await saved()).toEqual(expected);
    expect(await page.evaluate(async () => {
      const provider = (await window.miwu!.getConfig()).Providers.find(p => p.name === "Mixed");
      return [provider?.protocolDetectionMode, provider?.models, provider?.extraHeaders];
    })).toEqual(["auto", ["alpha", "beta", "gamma"], clientHeaders]);
    calls.length = 0;
    const inspector = await openProviderInspector(page, "Mixed");
    await inspector.getByRole("tab", { name: "Advanced", exact: true }).click();
    await inspector.getByLabel("Extra request body").fill('{"default":{"temperature":0.5}}');
    await inspector.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => page.evaluate(async () => {
      const provider = (await window.miwu!.getConfig()).Providers.find(p => p.name === "Mixed");
      return [provider?.protocolDetectionMode, provider?.extraBody];
    })).toEqual(["auto", { default: { temperature: 0.5 } }]);
    expect(await saved()).toEqual(expected);
    await inspector.getByRole("tab", { name: /^Models \(3\)$/ }).click();
    await inspector.getByText("beta", { exact: true }).click();
    expect(calls).toEqual([]);
    const savedModel = page.waitForResponse(response => response.url().endsWith("/api/miwu/rpc") &&
      response.request().postDataJSON().method === "saveConfig");
    await inspector.getByRole("button", { name: "Test this model", exact: true }).click();
    await expect(inspector.getByText("Available", { exact: true })).toHaveCount(1);
    expect(calls).toEqual(Array(5).fill("beta"));
    expect((await savedModel).ok()).toBe(true);
    expect(await saved()).toEqual(expected);
  } finally {
    upstream.closeAllConnections();
    upstream.close();
  }
});

test("automatic Codex WS only detection allows saving alongside an HTTP-only model", async ({ page }) => {
  let posts = 0;
  const upstream = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.method === "GET") {
      res.end(JSON.stringify({ data: [{ id: "socket-model" }, { id: "http-model" }] }));
      return;
    }
    posts++;
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.url === "/v1/responses" && JSON.parse(raw).model === "http-model") {
      res.end(JSON.stringify({ object: "response", output: [] }));
    } else res.writeHead(400).end(JSON.stringify({ error: "HTTP disabled" }));
  });
  const sockets = new WebSocketServer({ server: upstream });
  const frames: string[] = [];
  sockets.on("connection", socket => socket.on("message", data => {
    const { model } = JSON.parse(data.toString());
    frames.push(model);
    socket.send(JSON.stringify(model === "socket-model"
      ? { type: "response.completed", response: { id: "resp_ws", output: [] } }
      : { type: "error", error: { message: "WS disabled" } }));
  }));
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  try {
    const address = upstream.address();
    if (!address || typeof address === "string") throw new Error("Missing local server port");
    await prepareProviderRegressionPage(page);
    const dialog = await startCustomProvider(page, "Detected", `http://127.0.0.1:${address.port}/v1`);
    const connect = dialog.getByRole("button", { name: "Connect provider", exact: true });
    await dialog.getByText("socket-model", { exact: true }).click();
    await dialog.getByRole("button", { name: "Detect protocols", exact: true }).click();
    await expect(dialog.locator("summary")).toContainText("Codex (WS)");
    await expect(connect).toBeEnabled();
    await dialog.getByText("http-model", { exact: true }).click();
    await dialog.getByRole("button", { name: "Detect new models", exact: true }).click();
    await expect(connect).toBeEnabled();
    expect(frames).toEqual(["socket-model", "http-model"]);
    const previousPosts = posts;
    await dialog.getByRole("button", { name: "Test connection", exact: true }).click();
    await expect(dialog.getByText("Connection verified (socket-model)", { exact: true })).toBeVisible();
    expect(posts).toBe(previousPosts);
    expect(frames.at(-1)).toBe("socket-model");
    await dialog.getByRole("button", { name: "Detect again", exact: true }).click();
    await expect(connect).toBeEnabled();
    expect(frames.length).toBe(5);
    await connect.click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await waitForBridge(page);
    const saved = await page.evaluate(async () => {
      const provider = (await window.miwu!.getConfig()).Providers.find(p => p.name === "Detected");
      return provider?.capabilities?.map(c => [c.type, c.responsesTransport, c.models]);
    });
    expect(saved).toEqual([["openai_responses", "websocket", ["socket-model"]], ["openai_responses", "http", ["http-model"]]]);
  } finally {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    upstream.closeAllConnections();
    upstream.close();
  }
});

test("manual Codex WS tests only the socket and keeps the selection after saving", async ({ page }) => {
  let posts = 0;
  const upstream = createServer((req, res) => {
    if (req.method === "POST") posts++;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data: [{ id: "socket-model" }] }));
  });
  const sockets = new WebSocketServer({ server: upstream });
  let frames = 0;
  sockets.on("connection", socket => socket.on("message", () => {
    frames++;
    socket.send(JSON.stringify({ type: "response.completed", response: { id: "resp_ws", output: [] } }));
  }));
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  try {
    const address = upstream.address();
    if (!address || typeof address === "string") throw new Error("Missing local server port");
    await prepareProviderRegressionPage(page);
    const dialog = await startCustomProvider(page, "Socket", `http://127.0.0.1:${address.port}/v1`);
    await dialog.getByRole("button", { name: "Codex WS", exact: true }).click();
    await dialog.getByRole("button", { name: "OpenAI Chat", exact: true }).click();
    await dialog.getByText("socket-model", { exact: true }).click();
    await dialog.getByRole("button", { name: "Test connection", exact: true }).click();
    await expect(dialog.getByText(/Connection verified/)).toBeVisible();
    expect(frames).toBe(1);
    expect(posts).toBe(0);
    await dialog.getByRole("button", { name: "Connect provider", exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await waitForBridge(page);
    await page.getByRole("button", { name: "Configuration", exact: true }).click();
    const inspector = await openProviderInspector(page, "Socket");
    await inspector.getByRole("tab", { name: "Advanced", exact: true }).click();
    await expect(inspector.getByRole("button", { name: "Codex WS", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(inspector.getByRole("button", { name: "OpenAI Responses", exact: true })).toHaveAttribute("aria-pressed", "false");
    await inspector.getByRole("tab", { name: /^Models/ }).click();
    await inspector.getByText("socket-model", { exact: true }).click();
    await expect(inspector.getByRole("button", { name: "Codex WS", exact: true })).toHaveAttribute("aria-pressed", "true");
    await inspector.getByRole("button", { name: "Test this model", exact: true }).click();
    await expect(inspector.getByText("Available", { exact: true })).toBeVisible();
    expect(frames).toBe(2);
    expect(posts).toBe(0);
    await inspector.getByRole("button", { name: "OpenAI Responses", exact: true }).click();
    await expect.poll(() => page.evaluate(async () => {
      const provider = (await window.miwu!.getConfig()).Providers.find(p => p.name === "Socket");
      return provider?.capabilities?.find(c => c.models?.includes("socket-model"))?.responsesTransport;
    })).toBe("both");
  } finally {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    upstream.closeAllConnections();
    upstream.close();
  }
});

test("custom provider keeps manual protocols across field edits and model discovery", async ({ page }) => {
  await prepareProviderRegressionPage(page);
  await interceptProviderRpc(page, false, ["catalog-model"]);
  const dialog = await startCustomProvider(page, "Manual", "http://127.0.0.1:9/v1");
  const protocol = (name: string) => dialog.getByRole("button", { name, exact: true });
  await protocol("OpenAI Responses").click();
  await protocol("OpenAI Chat").click();
  await dialog.getByLabel("API endpoint", { exact: true }).fill("http://127.0.0.1:9/other/v1");
  await expect(protocol("OpenAI Responses")).toHaveAttribute("aria-pressed", "true");
  await protocol("Anthropic Messages").click();
  await dialog.getByLabel("Name", { exact: true }).fill("Manual edited");
  await dialog.getByLabel("API key", { exact: true }).fill("sk-edited");
  await dialog.getByRole("button", { name: "Fetch models", exact: true }).click();
  await expect(dialog.getByText("catalog-model", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Fetch models", exact: true })).toBeEnabled();
  await expect(protocol("OpenAI Chat")).toHaveAttribute("aria-pressed", "false");
  await expect(protocol("OpenAI Responses")).toHaveAttribute("aria-pressed", "true");
  await expect(protocol("Anthropic Messages")).toHaveAttribute("aria-pressed", "true");
});

test("retries a failed provider creation without adding a duplicate", async ({ page }) => {
  await prepareProviderRegressionPage(page);
  const saves = await interceptProviderRpc(page, true);
  const dialog = await fillNewProvider(page, "Retry Provider");

  await dialog.getByRole("button", { name: "Connect provider", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Simulated provider save failure");
  await expect(dialog.getByRole("button", { name: "Connect provider", exact: true })).toBeEnabled();
  expect(saves.attempts).toBe(1);
  expect(await persistedProviderNames(page)).toEqual([configOnlyProvider.name]);

  await dialog.getByRole("button", { name: "Connect provider", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => persistedProviderNames(page)).toEqual([configOnlyProvider.name, "Retry Provider"]);
  expect(saves.attempts).toBe(2);
  expect(await page.evaluate(async () => (await window.miwu!.getConfig()).Providers[1]?.capabilities?.[0].models)).toEqual(["retry-model"]);
  await page.reload();
  await waitForBridge(page);
  expect(await persistedProviderNames(page)).toEqual([configOnlyProvider.name, "Retry Provider"]);
});

test("discarding a failed provider creation never saves the abandoned draft", async ({ page }) => {
  await prepareProviderRegressionPage(page);
  const saves = await interceptProviderRpc(page, true);
  const dialog = await fillNewProvider(page, "Discarded Provider");

  await dialog.getByRole("button", { name: "Connect provider", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Simulated provider save failure");
  await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Unsaved changes", exact: true });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(confirmation).toBeHidden();

  // Observe past the autosave debounce, including a real navigation, so a
  // rejected form candidate cannot leak into an unrelated settings save.
  await page.getByRole("button", { name: "Routing menu", exact: true }).click();
  await page.getByRole("button", { name: "Global rules", exact: true }).click();
  await page.getByRole("button", { name: "Back to connections", exact: true }).click();
  expect(saves.attempts).toBe(1);
  expect(await persistedProviderNames(page)).toEqual([configOnlyProvider.name]);
  const extraSave = await page.waitForRequest((request) => {
    return request.url().endsWith("/api/miwu/rpc") && request.postDataJSON()?.method === "saveConfig";
  }, { timeout: 1500 }).then(() => true, (error: Error) => {
    if (error.name === "TimeoutError") return false;
    throw error;
  });
  expect(extraSave).toBe(false);
  expect(saves.attempts).toBe(1);
  await page.reload();
  await waitForBridge(page);
  expect(await persistedProviderNames(page)).toEqual([configOnlyProvider.name]);
});

test("provider edits only warn for user changes after model discovery", async ({ page }) => {
  await prepareProviderRegressionPage(page, false, "auto");
  await interceptProviderRpc(page, false, [...configOnlyProvider.models, "discovered-model"]);
  const inspector = await openProviderInspector(page);
  const close = inspector.getByRole("button", { name: "Close", exact: true });
  await inspector.getByTitle("Refresh provider models").click();
  await expect(inspector.getByText("discovered-model", { exact: true })).toBeVisible();
  await close.click();
  await expect(inspector).toBeHidden();
  expect(await page.evaluate(async () => (await window.miwu!.getConfig()).Providers[0].models)).toEqual(configOnlyProvider.models);

  await openProviderInspector(page);
  await inspector.getByRole("tab", { name: "Advanced", exact: true }).click();
  const body = inspector.getByLabel("Extra request body");
  const initial = await body.inputValue();
  await body.fill("{}");
  await page.mouse.click(20, 200);
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(body).toHaveValue("{}");
  await body.press("Escape");
  const confirmation = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(confirmation).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(body).toHaveValue("{}");
  await body.fill(initial);
  await close.click();
  await expect(inspector).toBeHidden();
});

test("renaming a provider in the inspector keeps saved routing and model references", async ({ page }) => {
  await prepareProviderRegressionPage(page, true);
  await interceptProviderRpc(page, false);
  const inspector = await openProviderInspector(page);
  const name = inspector.getByLabel("Name", { exact: true });
  await name.fill("Renamed Provider");
  await name.press("Enter");

  await expect.poll(async () => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    return {
      providerId: config.Providers[0]?.id,
      providerName: config.Providers[0]?.name,
      preferredProvider: config.preferredProvider,
      fallbackModels: config.Router.fallback.models,
      conditionModel: config.Router.rules[0]?.condition?.right,
      rewrittenModel: config.Router.rules[0]?.rewrites?.[0]?.value,
      ruleFallbackModels: config.Router.rules[0]?.fallback?.models,
      profileModel: config.profile.profiles[0]?.model,
      availableModels: config.profile.profiles[0]?.availableModels,
      toolModel: config.toolHub.llm.model
    };
  })).toEqual({
    providerId: "config-only-id",
    providerName: "Renamed Provider",
    preferredProvider: "Renamed Provider",
    fallbackModels: ["Renamed Provider/config-only-model"],
    conditionModel: "Renamed Provider/config-only-model",
    rewrittenModel: "Renamed Provider/config-only-model",
    ruleFallbackModels: ["Renamed Provider/config-only-model"],
    profileModel: "Renamed Provider/config-only-model",
    availableModels: ["Renamed Provider/config-only-model"],
    toolModel: "Renamed Provider/config-only-model"
  });
  await page.reload();
  await waitForBridge(page);
  expect(await persistedProviderNames(page)).toEqual(["Renamed Provider"]);
});

test("resumes an unrelated pending autosave after the provider form save fails", async ({ page }) => {
  await prepareProviderRegressionPage(page, true);
  const saves = await interceptProviderRpc(page, true);
  const dialog = await fillNewProvider(page, "Failed Provider");

  // Keep the completed provider form open while changing an existing routing
  // setting through its real React controls. This puts a global draft edit
  // immediately before the explicit form save cancels its debounce timer.
  await page.getByRole("button", { name: "Routing menu", exact: true, includeHidden: true })
    .evaluate((button: HTMLButtonElement) => button.click());
  await page.getByRole("button", { name: "Global rules", exact: true, includeHidden: true })
    .evaluate((button: HTMLButtonElement) => button.click());
  const ruleRow = page.locator('[data-view="routing"] div.grid')
    .filter({ has: page.locator('[title="Router: rename-reference"]') });
  const ruleSwitch = ruleRow.getByRole("switch", { includeHidden: true });
  await expect(ruleSwitch).toBeChecked();
  // Keep the 400ms autosave debounce pending during the explicit save.
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await ruleSwitch.evaluate((input: HTMLInputElement) => input.click());
  await dialog.getByRole("button", { name: "Connect provider", exact: true }).evaluate((button: HTMLButtonElement) => button.click());
  await expect(dialog.getByRole("alert")).toContainText("Simulated provider save failure");
  await page.clock.resume();
  await expect.poll(async () => page.evaluate(async () => {
    const config = await window.miwu!.getConfig();
    return {
      names: config.Providers.map((provider) => provider.name),
      ruleEnabled: config.Router.rules[0]?.enabled
    };
  })).toEqual({ names: [configOnlyProvider.name], ruleEnabled: false });
  expect(saves.attempts).toBe(2);
  expect(saves.providerNames).toEqual([
    [configOnlyProvider.name, "Failed Provider"],
    [configOnlyProvider.name]
  ]);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Connect provider", exact: true })).toBeEnabled();
});

test("a custom MCP connection is saved with its tool binding and discarded on cancel", async ({ page }) => {
  await seedProviderConfig(page, true);
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
  await page.route("**/api/miwu/rpc", async route => {
    if (route.request().postDataJSON().method === "listMcpServerTools") {
      return route.fulfill({ json: { ok: true, value: [{ name: "lookup" }] } });
    }
    return route.continue();
  });
  const graph = page.locator("[data-route-focus]");
  await graph.locator('[data-route-id="agent:rename-profile:model"]').click();
  const attach = page.getByRole("dialog", { name: "Attach tools" });
  const open = async () => {
    await graph.getByRole("button", { name: "Custom MCP", exact: true }).dragTo(graph.locator("[data-drag-model]"));
    await attach.locator('button[aria-controls="fusion-tool-select-options"]').click();
    await page.getByRole("button", { name: "Add custom MCP" }).click();
    const add = page.getByRole("dialog", { name: "Add custom MCP" });
    await add.getByLabel("MCP server").fill("fixture-server");
    await add.getByLabel("Command").fill("fixture-server");
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(attach).toContainText("fixture-server / lookup");
  };
  const state = () => page.evaluate(async () => {
    const cfg = await window.miwu!.getConfig();
    return [cfg.agent.mcpServers.some(server => server.name === "fixture-server"), cfg.profile.profiles[0].model];
  });
  await open();
  await attach.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(attach).toBeHidden();
  expect(await state()).toEqual([false, "config-only/config-only-model"]);
  await open();
  await attach.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(state).toEqual([true, "Fusion/fusion-1"]);
});

async function seedProviderConfig(page: Page, withReferences = false, protocolDetectionMode: "manual" | "auto" = "manual"): Promise<void> {
  const current = requireRuntime();
  await page.goto(`${current.baseUrl}/?miwu_web_token=${current.token}`);
  await waitForBridge(page);
  await page.evaluate(async ({ provider, withReferences, protocolDetectionMode }) => {
    const config = await window.miwu!.getConfig();
    const selector = `${provider.name}/${provider.models[0]}`;
    config.Providers = [{ ...provider, id: "config-only-id", protocolDetectionMode }];
    config.virtualModelProfiles = [];
    config.preferredProvider = provider.name;
    config.gateway.enabled = false;
    config.profile.enabled = false;
    config.profile.profiles = withReferences ? [{
      agent: "codex", enabled: false, id: "rename-profile", name: "Rename profile", scope: "miwu",
      model: selector, availableModels: [selector]
    }] : [];
    config.Router.fallback = { mode: withReferences ? "model-chain" : "off", models: withReferences ? [selector] : [], retryCount: 1 };
    config.Router.rules = withReferences ? [{
      id: "rename-reference", name: "Rename reference", enabled: true, type: "condition",
      condition: { left: "request.body.model", operator: "==", right: selector },
      rewrites: [{ key: "request.body.model", operation: "set", value: selector }],
      fallback: { mode: "model-chain", models: [selector], retryCount: 1 }
    }] : [];
    config.toolHub.enabled = false;
    config.toolHub.llm.model = withReferences ? selector : "";
    await window.miwu!.saveConfig(config, { applyProfile: false });
  }, { provider: configOnlyProvider, withReferences, protocolDetectionMode });
}

async function prepareProviderRegressionPage(page: Page, withReferences = false, protocolDetectionMode: "manual" | "auto" = "manual"): Promise<void> {
  await seedProviderConfig(page, withReferences, protocolDetectionMode);
  await page.reload();
  await waitForBridge(page);
  await page.getByRole("button", { name: "Configuration", exact: true }).click();
}

async function openProviderInspector(page: Page, name: string = configOnlyProvider.name) {
  const provider = page.locator(`[data-provider-name="${name}"]`);
  await provider.hover();
  await provider.getByRole("button", { name: `Provider settings · ${name}`, exact: true }).click();
  const inspector = page.locator('aside[data-inspector-open="true"]');
  await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(name);
  return inspector;
}

async function interceptProviderRpc(page: Page, failFirstSave: boolean, models: string[] = []): Promise<{ attempts: number; providerNames: string[][] }> {
  const saves = { attempts: 0, providerNames: [] as string[][] };
  await page.route("**/api/miwu/rpc", async (route) => {
    const request = route.request().postDataJSON() as {
      args?: Array<{ mode?: string; models?: string[]; candidates?: Array<{ baseUrl: string }>; Providers?: Array<{ name: string }> }>;
      method?: string;
    };
    if (request.method === "saveConfig") {
      saves.attempts += 1;
      saves.providerNames.push(request.args?.[0]?.Providers?.map((provider) => provider.name) ?? []);
      if (failFirstSave && saves.attempts === 1) {
        await route.fulfill({ status: 500, json: { ok: false, error: { message: "Simulated provider save failure" } } });
        return;
      }
    }
    if (request.method === "probeProviderCandidates") {
      const candidate = request.args?.[0]?.candidates?.[0] ?? { baseUrl: "http://127.0.0.1:9/v1" };
      expect(request.args?.[0]?.mode).toBe("models");
      await route.fulfill({ json: { ok: true, value: {
        candidate, probe: { capabilities: [], detectedProtocol: "openai_chat_completions", models, normalizedBaseUrl: candidate.baseUrl, protocols: [] }
      } } });
      return;
    }
    if (request.method === "checkProviderConnectivity") {
      const baseUrl = request.args?.[0]?.candidates?.[0]?.baseUrl;
      const models = request.args?.[0]?.models ?? [];
      expect(models).toEqual(["retry-model"]);
      const protocols = models.map(model => ({ model, baseUrl, protocol: "openai_chat_completions",
        supported: true, endpoint: baseUrl + "/chat/completions", message: "HTTP 200" }));
      const passed = models.map(model => ({ model, protocols, message: "Connection verified", supported: true }));
      await route.fulfill({ json: { ok: true, value: { failed: [], passed, results: passed,
        probe: { normalizedBaseUrl: baseUrl, detectedProtocol: "openai_chat_completions", protocols,
          capabilities: [{ type: "openai_chat_completions", baseUrl, models, source: "detected" }], models: [] }
      } } });
      return;
    }
    if (request.method === "detectProviderIcon") {
      await route.fulfill({ json: { ok: true } });
      return;
    }
    await route.continue();
  });
  return saves;
}

async function startCustomProvider(page: Page, name: string, endpoint: string, headers: Record<string, string> = {}) {
  await page.route("**/api/miwu/rpc", route => {
    const { method } = route.request().postDataJSON();
    if (method === "scanDiscoveredProviders" || method === "getLocalAgentProviderCandidates") {
      return route.fulfill({ json: { ok: true, value: [] } });
    }
    return route.fallback();
  });
  await page.getByRole("button", { name: "Add provider", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add Provider", exact: true });
  await dialog.getByRole("button", { name: "Custom API endpoint", exact: true }).click();
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("API endpoint", { exact: true }).fill(endpoint);
  for (const [key, value] of Object.entries(headers)) {
    await dialog.getByRole("button", { name: "Add custom request header" }).click();
    await dialog.getByLabel("Header name", { exact: true }).last().fill(key);
    await dialog.getByLabel("Header value", { exact: true }).last().fill(value);
  }
  await dialog.getByLabel("API key", { exact: true }).fill("sk-provider-e2e");
  return dialog;
}

async function fillNewProvider(page: Page, name: string) {
  const dialog = await startCustomProvider(page, name, "http://127.0.0.1:9/v1");
  await dialog.getByPlaceholder(/^Add model ID/).fill("retry-model");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByText(/Provider charges may apply/)).toBeVisible();
  await dialog.getByRole("button", { name: "Detect protocols", exact: true }).click();
  await expect(dialog.locator("summary")).toContainText("OpenAI Chat");
  await expect(dialog.getByRole("button", { name: "Connect provider", exact: true })).toBeEnabled();
  return dialog;
}

async function persistedProviderNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await window.miwu!.getConfig()).Providers.map((provider) => provider.name));
}

async function waitForBridge(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean(window.miwu?.getConfig), undefined, { timeout: 20_000 });
}

function requireRuntime(): CliWebRuntime {
  if (!runtime) {
    throw new Error("CLI web runtime was not started.");
  }
  return runtime;
}
