import { expect, test, type Page } from "@playwright/test";
import { codexAppRemoteCacheScript } from "../../packages/core/src/agents/codex/app-remote-cache";
import type { CodexRemotePluginDetail, CodexRemoteResult, CodexRemoteSnapshot } from "../../packages/core/src/contracts/codex-remote";
import { codexAppUsageInjectionScript, codexNativeUsageData, type CodexAppUsage } from "../../packages/core/src/agents/codex/app-usage";

test.use({ ...(process.env.MIWU_TEST_BROWSER_CHANNEL ? { channel: process.env.MIWU_TEST_BROWSER_CHANNEL } : {}) });
type UsageRequest = { id: number; model: string; kind?: string; ref?: number };
type UsageWindow = Window & {
  __miwuProviderUsage: { receive(id: number, usage: CodexAppUsage, native: ReturnType<typeof codexNativeUsageData>): void; dispose(): void };
  __miwuRemoteDirectory: {
    receive(id: number, data: CodexRemoteResult<CodexRemoteSnapshot> | null): void;
    receiveDetail(id: number, data: CodexRemoteResult<CodexRemotePluginDetail> | null): void;
  };
  nativeUsage: { data: Record<string, unknown>; set(data: Record<string, unknown>): void; initial: Record<string, unknown> };
  __STATSIG__: { firstInstance: { getFeatureGate(name: string): { value: boolean } } };
};
const initial = { model: "DeepSeek/chat", models: ["DeepSeek/chat", "Coding Plan/coder"] };
const script = codexAppUsageInjectionScript(initial);

async function setup(page: Page, contextDependency = false, appShell = false): Promise<UsageRequest[]> {
  const requests: UsageRequest[] = [];
  await page.exposeFunction("__miwuProviderUsageRequest", (payload: string) => { const value = JSON.parse(payload); if (value.kind !== "diagnostic") requests.push(value); });
  await page.setContent(`<html lang="zh"><nav ${appShell ? 'id="app-shell-sidebar"' : 'data-app-navigation-rail'}></nav><main><button id="model" aria-haspopup="menu"><span>DeepSeek/chat</span><span> Medium</span></button></main></html>`);
  await page.evaluate(contextDependency => {
    const initial = { user_id: "user-9", account_id: "account-9", plan_type: "pro", credits: { balance: "10" }, ambient_usage: { default: { source: { heading: "Your Pro plan" } } } };
    const listeners = new Set<(event: unknown) => void>();
    const query = { queryKey: ["rate-limit-status", "user-9", "account-9"], state: { data: initial as Record<string, unknown> }, setData(data: Record<string, unknown>) { this.state.data = structuredClone(data); for (const listener of listeners) listener({ type: "updated", query: this }); render(); } };
    const unrelated = { queryKey: ["rate-limit-status", "image-generation", "thread-9"], state: { data: null } };
    const cache = { getAll: () => [query, unrelated], subscribe(listener: (event: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener); } };
    const client = { getQueryCache: () => cache, setQueryData(_key: unknown[], data: Record<string, unknown>) { query.setData(data); } };
    const rail = document.querySelector("nav")!;
    const display = { loadingStatus: "Ready", getFeatureGate(_name: string) { return { value: false, details: {} }; }, $emt() { render(); } };
    Object.assign(window, { __STATSIG__: { firstInstance: display } });
    function render() {
      const visible = display.getFeatureGate("3538455134").value && Boolean(query.state.data?.ambient_usage);
      if (!visible) { rail.querySelector("button")?.remove(); return; }
      if (rail.querySelector("button")) return;
      const button = document.createElement("button");
      button.setAttribute("aria-label", "Usage");
      button.setAttribute("aria-expanded", "false");
      button.textContent = "official component";
      button.addEventListener("click", () => button.setAttribute("aria-expanded", "true"));
      rail.append(button);
    }
    // The actual desktop exposes its query client through a React context ancestor.
    const chain = new Map([[Symbol(), { queryClient: client }]]);
    Object.assign(rail, { __reactFiber$test: { return: contextDependency
      ? { dependencies: { firstContext: { memoizedValue: chain } } }
      : { memoizedProps: { value: chain } } } });
    Object.defineProperty(window, "nativeUsage", { value: { get data() { return query.state.data; }, initial, set(data: Record<string, unknown>) { query.setData(data); } } });
  }, contextDependency);
  await page.evaluate(script);
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  return requests;
}
function usage(model = initial.model, remaining = 0): CodexAppUsage {
  return { enabled: true, model, models: initial.models, provider: model.split("/")[0], snapshots: [{ provider: model.split("/")[0], source: "http-json", status: "ok", updatedAt: "2026-11-17T00:00:00Z", meters: [{ id: "balance", kind: "balance", label: "账户余额", remaining, unit: "CNY" }] }] };
}
async function receive(page: Page, request: UsageRequest, value: CodexAppUsage): Promise<void> {
  await page.evaluate(({ id, value, native }) => (window as unknown as UsageWindow).__miwuProviderUsage.receive(id, value, native), { id: request.id, value, native: codexNativeUsageData(value) });
}

test("feeds the official query cache, preserves the component and opens its native menu on hover", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const requests = await setup(page);
  expect(await page.evaluate(() => (window as unknown as UsageWindow).__STATSIG__.firstInstance.getFeatureGate("3538455134").value)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as UsageWindow).__STATSIG__.firstInstance.getFeatureGate("unrelated-permission").value)).toBe(false);
  const before = await page.locator("nav").innerHTML();
  await receive(page, requests.at(-1)!, usage());
  expect(await page.locator("nav").innerHTML()).toBe(before);
  await expect(page.getByRole("button", { name: "Usage", exact: true })).toBeVisible();
  const native = await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data);
  expect(native.credits).toMatchObject({ balance: "0", has_credits: false });
  expect(native.ambient_usage).toMatchObject({ default: { source: { heading: "额度来源：DeepSeek" }, menu: { rows: expect.any(Array) } } });
  expect(native.user_id).toBe("user-9");
  expect(native.account_id).toBe("account-9");
  await page.getByRole("button", { name: "Usage", exact: true }).hover();
  await expect(page.getByRole("button", { name: "Usage", exact: true })).toHaveAttribute("aria-expanded", "true");
  expect(await page.locator("[data-miwu-provider-usage],#miwu-provider-usage-details").count()).toBe(0);
  expect(errors).toEqual([]);
});

test("follows model selection, ignores delayed replies, and survives official polling responses", async ({ page }) => {
  const requests = await setup(page);
  const previous = requests.at(-1)!;
  await page.locator("#model span").first().evaluate(el => { el.textContent = "Coding Plan/coder"; });
  await expect.poll(() => requests.at(-1)?.model).toBe("Coding Plan/coder");
  const current = requests.at(-1)!;
  const value = usage(current.model);
  value.snapshots[0].meters = [{ id: "weekly", kind: "quota", label: "每周限额", remaining: 77, limit: 100, used: 23, unit: "%", window: "weekly", resetAt: "2026-11-24T00:00:00Z" }];
  await receive(page, current, value);
  await receive(page, previous, usage());
  await page.evaluate(() => { const state = (window as unknown as UsageWindow).nativeUsage; state.set({ ...state.initial, originalPoll: true }); });
  const native = await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data);
  expect(native.originalPoll).toBe(true);
  expect(native.rate_limit).toMatchObject({ primary_window: { used_percent: 23, limit_window_seconds: 604800 }, secondary_window: null });
  expect(native.ambient_usage).toMatchObject({ default: { source: { heading: "额度来源：Coding Plan" } } });
});

test("reads the main window's React 19 context dependency", async ({ page }) => {
  const requests = await setup(page, true);
  await receive(page, requests.at(-1)!, usage());
  expect(await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data.ambient_usage)).toMatchObject({ default: { source: { heading: "额度来源：DeepSeek" } } });
});

test("adapts the existing native indicator for a single 5h quota without changing the real window", async ({ page }) => {
  const requests = await setup(page, true);
  await page.evaluate(() => {
    const props = { source: { kind: "included", heading: "额度来源：DeepSeek" }, remaining: null as unknown, reserveRemaining: null, creditBalance: null, interactive: true };
    const state = { current: { kind: "included", remaining: null as unknown }, face: 0, rotation: 0, transition: null };
    const hook = { memoizedState: state, queue: { dispatch(update: (current: typeof state) => typeof state) { hook.memoizedState = update(hook.memoizedState); } } };
    const button = document.querySelector('nav button')!;
    const committedProps = { children: true };
    Object.assign(button, {
      __reactProps$indicator: committedProps,
      __reactFiber$indicator: {
        memoizedProps: { children: false },
        child: { memoizedProps: { ...props, source: { ...props.source, heading: "Previous provider" } }, memoizedState: hook },
        alternate: { memoizedProps: committedProps, child: { memoizedProps: props, memoizedState: hook } }
      }
    });
    Object.assign(window, { nativeIndicator: { props, hook } });
  });
  const value = usage();
  value.snapshots[0].meters = [{ id: "5h", kind: "quota", label: "5h quota", remaining: 99, limit: 100, used: 1, unit: "%", window: "5h" }];
  await receive(page, requests.at(-1)!, value);
  const readIndicator = () => page.evaluate(() => (window as unknown as { nativeIndicator: { props: { remaining: unknown; interactive: boolean }; hook: { memoizedState: { current: { remaining: unknown } } } } }).nativeIndicator);
  await expect.poll(async () => (await readIndicator()).props.remaining).toEqual({ fiveHour: 99, weekly: null });
  expect((await readIndicator()).hook.memoizedState.current.remaining).toEqual({ fiveHour: 99, weekly: null });
  const native = await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data);
  expect(native.rate_limit).toMatchObject({ primary_window: { used_percent: 1, limit_window_seconds: 18000 }, secondary_window: null });
  await page.evaluate(() => (window as unknown as UsageWindow).__miwuProviderUsage.dispose());
  expect((await readIndicator()).props.remaining).toBeNull();
  expect((await readIndicator()).props.interactive).toBe(true);
});

test("unknown data does not become zero, and disabling or disposing restores the original native data", async ({ page }) => {
  const requests = await setup(page);
  const value = usage();
  value.snapshots[0].meters = [];
  value.snapshots[0].status = "unsupported";
  await receive(page, requests.at(-1)!, value);
  const native = await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data);
  expect(native.credits).toBeNull();
  expect(native.ambient_usage).toMatchObject({ default: { menu: { rows: expect.arrayContaining([expect.objectContaining({ value: expect.objectContaining({ text: "供应商未提供额度数据" }) })]) } } });
  await receive(page, requests.at(-1)!, { ...value, enabled: false });
  expect(await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data)).toEqual(await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.initial));
  await receive(page, requests.at(-1)!, value);
  await page.evaluate(() => (window as unknown as UsageWindow).__miwuProviderUsage.dispose());
  expect(await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data)).toEqual(await page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.initial));
  await expect(page.getByRole("button", { name: "Usage", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as UsageWindow).__STATSIG__.firstInstance.getFeatureGate("3538455134").value)).toBe(false);
});


const remoteData: CodexRemoteResult<CodexRemoteSnapshot> = { data: {
  limits: { data: [{ name: "Codex", id: "codex", windows: [
    { minutes: 300, usedPercent: 23, resetsAt: 1900000000 }, { minutes: 10080, usedPercent: 100 }
  ], balance: "7.50" }] },
  catalogs: [
    { market: "created-by-me-remote", plugins: { data: [
      { name: "Team Notebook", version: "2.0", summary: "Search team notes", developer: "Studio", detailRef: 9,
        native: { marketplace: "created-by-me-remote", pluginName: "notes", remotePluginId: "plugin_notes", disabled: false } },
      { name: "Hidden", detailRef: 10,
        native: { marketplace: "created-by-me-remote", pluginName: "hidden", remotePluginId: "plugin_hidden", disabled: true } }
    ] } },
    { market: "shared-with-me", plugins: { data: [
      { name: "<img src=x>", detailRef: 11, native: {
        marketplace: "workspace-shared-with-me", pluginName: "shared", remotePluginId: "plugin_shared", disabled: false } }
    ] } },
    { market: "workspace-directory", plugins: { data: [
      { name: "Report", detailRef: 12, native: {
        marketplace: "workspace-directory", pluginName: "report", remotePluginId: "plugin_report", disabled: false } }
    ] } },
    { market: "shares", plugins: { error: "rejected" } }
  ]
} };

async function deliverRemote(page: Page, id: number, data: CodexRemoteResult<CodexRemoteSnapshot> | null) {
  await page.evaluate(({ id, data }) => (window as unknown as UsageWindow).__miwuRemoteDirectory.receive(id, data), { id, data });
}

async function detail(page: Page, id: number, data: CodexRemoteResult<CodexRemotePluginDetail>) {
  await page.evaluate(({ id, data }) => (window as unknown as UsageWindow).__miwuRemoteDirectory.receiveDetail(id, data), { id, data });
}

async function nextSnapshot(page: Page, requests: UsageRequest[], result: CodexRemoteResult<CodexRemoteSnapshot> | null) {
  const before = requests.filter(r => r.kind === "remote-read").length;
  await page.clock.fastForward(70_000);
  await expect.poll(() => requests.filter(r => r.kind === "remote-read").length).toBeGreaterThan(before);
  await deliverRemote(page, requests.filter(r => r.kind === "remote-read").at(-1)!.id, result);
}

test("a delayed supplier poll does not block account windows or alter the existing availability decision", async ({ page }) => {
  await page.clock.install();
  const requests = await setup(page);
  const rate = { allowed: false, limit_reached: true, primary_window: { used_percent: 91 }, secondary_window: null };
  await page.evaluate(rate => {
    const native = (window as unknown as UsageWindow).nativeUsage;
    native.set({ ...native.initial, rate_limit: rate });
  }, rate);
  await page.evaluate(codexAppRemoteCacheScript());
  await expect.poll(() => requests.at(-1)?.kind).toBe("remote-read");
  await deliverRemote(page, requests.at(-1)!.id, remoteData);
  const state = () => page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data);
  expect(await state()).toMatchObject({ credits: { balance: "10" },
    rate_limit: { allowed: false, limit_reached: true, primary_window: { used_percent: 23 } } });
  await nextSnapshot(page, requests, { error: "unavailable" });
  expect((await state()).rate_limit).toEqual(rate);
});

test("native usage windows and menu follow polls, preserve local credits and restore the latest provider on failure", async ({ page }) => {
  await page.clock.install();
  const requests = await setup(page, true, true);
  const local = requests[0];
  await receive(page, local, usage(initial.model, 9));
  const native = () => page.evaluate(() => (window as unknown as UsageWindow).nativeUsage.data);
  const original = await native();
  const html = await page.locator("body").innerHTML();
  await page.evaluate(codexAppRemoteCacheScript());
  await expect.poll(() => requests.at(-1)?.kind).toBe("remote-read");
  const remote = requests.at(-1)!;
  await deliverRemote(page, remote.id, remoteData);
  const current = await native();
  expect(current.credits).toEqual(original.credits);
  expect(current.rate_limit).toMatchObject({
    allowed: true, limit_reached: false,
    primary_window: { used_percent: 23, limit_window_seconds: 18000, reset_at: 1900000000 },
    secondary_window: { used_percent: 100, limit_window_seconds: 604800 }
  });
  expect(current.account_id).toBe(original.account_id);
  expect(current.ambient_usage).toMatchObject({ default: { source: { heading: "额度来源：DeepSeek" }, menu: { rows: expect.arrayContaining([
    expect.objectContaining({ label: "远端 Codex · 5 小时", value: { text: "剩余 77%", tone: "neutral" } }),
    expect.objectContaining({ label: "远端 Codex · 7 天", value: { text: "剩余 0%", tone: "warning" } }),
    expect.objectContaining({ label: "远端 Codex · 信用余额", value: { text: "7.50", tone: "neutral" } })
  ]) } } });
  await page.evaluate(() => {
    const state = (window as unknown as UsageWindow).nativeUsage;
    state.set({ ...state.initial, latestPoll: true });
  });
  await receive(page, local, usage(initial.model, 3));
  expect((JSON.stringify(await native()).match(/剩余 77%/g) ?? []).length).toBe(1);
  expect(await page.locator("body").innerHTML()).toBe(html);
  await nextSnapshot(page, requests, { error: "timeout" });
  await deliverRemote(page, remote.id, remoteData);
  const restored = await native();
  expect(restored.rate_limit).toEqual(original.rate_limit);
  expect(restored.credits).toMatchObject({ balance: "3" });
  expect(JSON.stringify(restored)).not.toContain("远端 Codex");
  await page.evaluate(() => (window as unknown as UsageWindow).__miwuProviderUsage.dispose());
  expect(await native()).toMatchObject({ latestPoll: true, credits: { balance: "10" } });
});

type TestQuery = {
  queryKey: unknown[]; active: boolean;
  state: { data?: unknown; error?: unknown; status?: string; dataUpdatedAt: number };
  setState(state: Partial<TestQuery["state"]>): void;
};
type CacheWindow = UsageWindow & {
  testQueries: Record<string, TestQuery>;
  addQuery(name: string, key: unknown[], data?: unknown, active?: boolean): void;
  notify(query: TestQuery, type: string): void;
};
const created = ["plugins", "directory", "local", "personal-category", "created", "user"];
const personal = ["plugins", "host", "local", "search", "personal", "notes studio", 50, "/local/private"];
const detailKey = ["plugins", "host", "local", "detail", "", "created-by-me-remote", "plugin_notes"];
const empty = { pages: [{ plugins: [], nextCursor: null }], pageParams: [null] };
async function setupPluginCache(page: Page) {
  const requests: UsageRequest[] = [];
  await page.clock.install();
  await page.exposeFunction("__miwuProviderUsageRequest", (payload: string) => {
    const req = JSON.parse(payload);
    if (req.kind?.startsWith("remote-")) requests.push(req);
  });
  await page.setContent('<html lang="zh"><main><input id="plugins-store-page-search"><output></output></main></html>');
  await page.evaluate(() => {
    const scope = window as unknown as CacheWindow;
    const listeners = new Set<(event: { query: TestQuery; type: string }) => void>();
    scope.testQueries = {};
    scope.notify = (query, type) => { for (const listener of listeners) listener({ query, type }); };
    scope.addQuery = (name, queryKey, data, active = true) => {
      const query = { queryKey, active, state: { data, status: data === undefined ? "pending" : "success", error: null, dataUpdatedAt: 42 },
        isActive() { return this.active; }, getObserversCount() { return Number(this.active); },
        setState(next: Partial<TestQuery["state"]>) {
          Object.assign(this.state, next);
          scope.notify(this, "updated");
        }
      };
      scope.testQueries[name] = query;
      scope.notify(query, "observerAdded");
    };
    const cache = { getAll: () => Object.values(scope.testQueries), subscribe(listener: (event: { query: TestQuery; type: string }) => void) {
      listeners.add(listener); return () => listeners.delete(listener);
    } };
    const client = { getQueryCache: () => cache, setQueryData() { throw Error("Unexpected cache creation"); } };
    Object.assign(document.querySelector("input")!, { __reactFiber$test: { return: { memoizedProps: { value: client } } } });
  });
  await page.evaluate(script);
  await page.evaluate(codexAppRemoteCacheScript());
  await expect.poll(() => requests.at(-1)?.kind).toBe("remote-read");
  return requests;
}

test("directory pages preserve native cursors and recover the latest response after pagination and offline fallback", async ({ page }) => {
  const requests = await setupPluginCache(page);
  const first = { id: "plugin_existing" };
  const cursor = { userPageToken: "user-cursor", workspaceCreatedPageToken: "workspace-cursor" };
  const listing = { pages: [{ plugins: [first], cursor }], pageParams: [{ preview: true }] };
  await page.evaluate(({ created, listing }) => {
    const w = window as unknown as CacheWindow;
    w.addQuery("created", created, listing);
    w.addQuery("shared", ["plugins", "directory", "local", "personal-category", "shared"]);
    w.addQuery("workspace", ["plugins", "directory", "local", "workspace"]);
    w.addQuery("cards", ["plugins", "host", "local", "marketplace-kind", "workspace-directory"], []);
  }, { created, listing });
  const html = await page.locator("body").innerHTML();
  await deliverRemote(page, requests[0].id, remoteData);
  const result = await page.evaluate(() => {
    const { created, shared, workspace, cards } = (window as unknown as CacheWindow).testQueries;
    return [created.state, shared.state.data, workspace.state.data, cards.state.data];
  });
  expect(result[0]).toMatchObject({ dataUpdatedAt: 42, data: { pageParams: listing.pageParams, pages: [{ cursor,
    plugins: [first, { id: "plugin_notes", name: "notes", scope: "USER", installation_policy: "NOT_AVAILABLE",
      release: { display_name: "Team Notebook", interface: { developer_name: "Studio" } } }] }] } });
  expect(result[1]).toMatchObject({ pages: [{ plugins: [{ id: "plugin_shared", release: { display_name: "<img src=x>" } }],
    pagination: { next_page_token: null } }] });
  expect(result[2]).toMatchObject({ pages: [{ plugins: [{ scope: "WORKSPACE", discoverability: "LISTED" }] }] });
  expect(result[3]).toMatchObject([{ marketplaceName: "workspace-directory", plugin: { installed: false, enabled: false } }]);
  expect(await page.locator("body").innerHTML()).toBe(html);
  await page.evaluate(() => {
    const query = (window as unknown as CacheWindow).testQueries.created;
    const previous = query.state.data as { pages: unknown[] };
    query.setState({ data: { pages: [previous.pages[0], { plugins: [{ id: "plugin_next" }] }],
      pageParams: [{ preview: true }, { cursor: "next" }] }, dataUpdatedAt: 88 });
  });
  const state = () => page.evaluate(() => (window as unknown as CacheWindow).testQueries.created.state);
  expect(JSON.stringify((await state()).data).match(/plugin_notes/g)).toHaveLength(1);
  await nextSnapshot(page, requests, { error: "unavailable" });
  expect(await state()).toEqual({ dataUpdatedAt: 88, status: "success", error: null, data: {
    pages: [listing.pages[0], { plugins: [{ id: "plugin_next" }] }], pageParams: [{ preview: true }, { cursor: "next" }]
  } });
  await nextSnapshot(page, requests, remoteData);
  expect(JSON.stringify(await state())).toContain("plugin_notes");
  await nextSnapshot(page, requests, null);
  expect(JSON.stringify(await state())).not.toContain("plugin_notes");
});

test("native search and detail observers receive typed cards and details without forwarding a local project path", async ({ page }) => {
  const requests = await setupPluginCache(page);
  await deliverRemote(page, requests[0].id, remoteData);
  await page.evaluate(({ personal, empty }) => {
    const w = window as unknown as CacheWindow;
    w.addQuery("matches", personal, { ...empty, pages: [{ plugins: [{ plugin: { id: "local@mine" } }], nextCursor: "more" }] });
    w.addQuery("other", ["plugins", "host", "local", "search", "workspace", "notes", 50], empty);
    w.addQuery("all", ["plugins", "host", "local", "search", null, "report", 50], empty);
  }, { personal, empty });
  const result = await page.evaluate(() => {
    const { matches, other, all } = (window as unknown as CacheWindow).testQueries;
    return [matches.state.data, other.state.data, all.state.data];
  });
  expect(result[0]).toMatchObject({ pages: [{ nextCursor: "more", plugins: [
    { plugin: { id: "local@mine" } }, { displayName: "Team Notebook", marketplacePath: null, plugin: {
      remotePluginId: "plugin_notes", name: "notes", installPolicy: "NOT_AVAILABLE", installed: false, enabled: false
    } }
  ] }] });
  expect(result[1]).toEqual(empty);
  expect(result[2]).toMatchObject({ pages: [{ plugins: [{ displayName: "Report" }] }] });
  expect(requests.length).toBe(1);
  await page.evaluate(key => {
    const w = window as unknown as CacheWindow;
    w.addQuery("selected", key);
    w.addQuery("second", ["plugins", "host", "local", "detail", "", "openai-curated-remote", "plugin_notes", "catalog"]);
  }, detailKey);
  await expect.poll(() => requests.at(-1)?.kind).toBe("remote-detail");
  expect(requests).toHaveLength(2);
  const read = requests[1];
  expect(read).toEqual({ kind: "remote-detail", id: expect.any(Number), ref: 9 });
  await detail(page, read.id, { data: { description: "Long text", skills: ["Outline"], apps: ["Wiki"], mcpServers: ["Notes"] } });
  const selected = await page.evaluate(() => {
    const { selected, second } = (window as unknown as CacheWindow).testQueries;
    return [selected.state.data, second.state.data];
  });
  expect(selected[0]).toEqual(selected[1]);
  expect(selected[0]).toMatchObject({ marketplacePath: null, summary: { name: "notes", enabled: false },
    description: "Long text\n\nWiki", skills: [{ name: "Outline", enabled: false, path: null }],
    apps: [], mcpServers: ["Notes"], hooks: [] });
  await page.evaluate(() => (window as unknown as CacheWindow).__miwuProviderUsage.dispose());
  expect(await page.evaluate(() => (window as unknown as CacheWindow).testQueries.selected.state)).toMatchObject({ status: "pending" });
  await expect(page.locator("[data-miwu-remote-directory]")).toHaveCount(0);
});

test("local inventory, other hosts, inactive queries, unrelated details and forbidden responses stay untouched", async ({ page }) => {
  const requests = await setupPluginCache(page);
  await deliverRemote(page, requests[0].id, remoteData);
  const result = await page.evaluate(({ detailKey, created, empty }) => {
    const w = window as unknown as CacheWindow;
    for (const [i, key] of [
      ["plugins", "host", "local", "installed", []],
      ["plugins", "host", "local", "list", [], "marketplace-kinds", ["local", "workspace-directory"]],
      ["plugins", "host", "ssh:other", "search", "personal", "notes", 10],
      ["plugins", "host", "local", "search", "global", "notes", 10],
      ["plugins", "directory", "durable", "workspace"],
      ["plugins", "directory", "local", "featured"],
      ["plugins", "hosted-metadata", "account", "plugin_notes"],
      ["plugins", "host", "local", "detail", "/local/private", "created-by-me-remote", "plugin_notes"],
      ["plugins", "host", "local", "detail", "", "workspace-directory", "plugin_notes"],
      ["plugins", "host", "local", "detail", "", "openai-curated-remote", "plugin_unknown"]
    ].entries()) w.addQuery("skip" + i, key, key.includes("detail") ? undefined : empty);
    w.addQuery("inactive", created, empty, false);
    w.addQuery("native", detailKey, { summary: { installed: true } });
    w.addQuery("denied", created, empty, false);
    w.testQueries.denied.setState({ status: "error", error: { status: 403 } });
    w.testQueries.denied.active = true;
    w.notify(w.testQueries.denied, "observerAdded");
    return Object.values(w.testQueries).map(q => q.state);
  }, { detailKey, created, empty });
  expect(JSON.stringify(result)).not.toContain("plugin_");
  expect(result.at(-1)).toMatchObject({ status: "error", error: { status: 403 } });
  expect(requests).toHaveLength(1);
});

test("observer removal, cache eviction and late details never undo a local write or recreate a removed query", async ({ page }) => {
  const requests = await setupPluginCache(page);
  await deliverRemote(page, requests[0].id, remoteData);
  await page.evaluate(({ detailKey, created, empty }) => {
    const w = window as unknown as CacheWindow;
    w.addQuery("directory", created, empty);
    w.addQuery("selected", detailKey);
    const q = w.testQueries.directory;
    q.active = false;
    w.notify(q, "observerRemoved");
  }, { detailKey, created, empty });
  await expect.poll(() => requests.length).toBe(2);
  const state = () => page.evaluate(() => (window as unknown as CacheWindow).testQueries.directory.state.data);
  expect(await state()).toEqual(empty);
  await page.evaluate(() => {
    const w = window as unknown as CacheWindow;
    const q = w.testQueries.directory;
    q.active = true;
    w.notify(q, "observerAdded");
    w.notify(w.testQueries.selected, "removed");
    delete w.testQueries.selected;
  });
  expect(JSON.stringify(await state())).toContain("plugin_notes");
  await detail(page, requests[1].id, { data: { description: "late", skills: [], apps: [], mcpServers: [] } });
  expect(await page.evaluate(() => Object.keys((window as unknown as CacheWindow).testQueries))).toEqual(["directory"]);
  const latest = { pages: [{ plugins: [{ id: "plugin_notes", label: "original" }] }], pageParams: [null] };
  await page.evaluate(data => (window as unknown as CacheWindow).testQueries.directory.setState({ data }), latest);
  await nextSnapshot(page, requests, { error: "timeout" });
  expect(await state()).toEqual(latest);
});

test("private list groups get native marketplace counts and late local details win over the bridge", async ({ page }) => {
  const requests = await setupPluginCache(page);
  await deliverRemote(page, requests[0].id, remoteData);
  await page.evaluate(detailKey => {
    const w = window as unknown as CacheWindow;
    w.addQuery("list", ["plugins", "host", "local", "list", [], "marketplace-kinds",
      ["shared-with-me", "workspace-directory"], "curated-marketplace", "openai-curated-remote"],
      { plugins: [], marketplaces: [], featuredPluginIds: [] });
    w.addQuery("selected", detailKey);
  }, detailKey);
  await expect.poll(() => requests.length).toBe(2);
  const listing = () => page.evaluate(() => (window as unknown as CacheWindow).testQueries.list.state.data);
  expect(await listing()).toMatchObject({
    marketplaces: [{ name: "workspace-shared-with-me", pluginCount: 1 }, { name: "workspace-directory", pluginCount: 1 }],
    plugins: [{ plugin: { remotePluginId: "plugin_shared" } }, { plugin: { remotePluginId: "plugin_report" } }]
  });
  const selected = () => page.evaluate(() => (window as unknown as CacheWindow).testQueries.selected.state.data);
  const local = { summary: { installed: true }, description: "New local result" };
  await page.evaluate(data => (window as unknown as CacheWindow).testQueries.selected.setState({ data }), local);
  await detail(page, requests[1].id, { data: { description: "Old result", skills: [], apps: [], mcpServers: [] } });
  expect(await selected()).toEqual(local);
  await nextSnapshot(page, requests, { error: "unavailable" });
  expect(await listing()).toEqual({ plugins: [], marketplaces: [], featuredPluginIds: [] });
  expect(await selected()).toEqual(local);
});

test("detail timeout keeps the catalog summary and a failed group clears only its own data", async ({ page }) => {
  const requests = await setupPluginCache(page);
  await deliverRemote(page, requests[0].id, remoteData);
  await page.evaluate(({ created, detailKey, empty }) => {
    const w = window as unknown as CacheWindow;
    w.addQuery("directory", created, empty);
    w.addQuery("selected", detailKey);
    w.addQuery("shared", ["plugins", "directory", "local", "personal-category", "shared"], empty);
  }, { created, detailKey, empty });
  await expect.poll(() => requests.length).toBe(2);
  await page.clock.fastForward(10_000);
  await detail(page, requests[1].id, { data: { description: "late", skills: [], apps: [], mcpServers: [] } });
  expect(await page.evaluate(() => (window as unknown as CacheWindow).testQueries.selected.state.data))
    .toMatchObject({ description: "Search team notes" });
  if (!("data" in remoteData)) throw Error();
  await nextSnapshot(page, requests, { data: { limits: { error: "timeout" }, catalogs: [
    { market: "created-by-me-remote", plugins: { error: "unsupported" } }, remoteData.data.catalogs[1]
  ] } });
  const [directory, shared, selected] = await page.evaluate(() => {
    const q = (window as unknown as CacheWindow).testQueries;
    return [q.directory.state.data, q.shared.state.data, q.selected.state.data];
  });
  expect(directory).toEqual(empty);
  expect(JSON.stringify(shared)).toContain("plugin_shared");
  expect(selected).toBeUndefined();
});
