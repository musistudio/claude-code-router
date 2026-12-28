import assert from "node:assert/strict";
import test from "node:test";
import { browserClient, browserGrant, browserOrigin } from "@miwu/core/contracts/plugin-browser.ts";
import { createPluginBrowser, setPluginBrowserFactory } from "@miwu/core/plugins/browser.ts";

test("browser grants are explicit, fail closed and use exact, canonical origins", () => {
  assert.deepEqual(browserGrant({ origins: ["https://Example.org:443", "https://example.org/"] }),
    { origins: ["https://example.org"], network: false, shared: false, screenshots: false });
  assert.equal(browserOrigin("http://[::1]:8080/account?query"), "http://[::1]:8080");
  for (const origin of ["http://public.invalid", "https://*.example.org", "https://user:pass@example.org",
    "file:///tmp", "javascript:alert(1)", "https://example.org/secret", "https://example.org/?q=1",
    "https://example.org/#secret", "http://localhost.example.org", "data:text/html,Hi"]) {
    assert.throws(() => browserGrant({ origins: [origin] }));
  }
  for (const patch of [{ origins: [] }, { origins: Array(33).fill("https://example.org") },
    { screenshots: "false" }, { network: 1 }, { shared: null }, { cookies: true }]) {
    assert.throws(() => browserGrant({ origins: ["https://example.org"], ...patch }));
  }
});

test("browser clients require both permission and a separate grant plus a desktop host", async t => {
  const plugin = { id: "test", permissions: ["browser"], browserGrant: { origins: ["https://example.org"] } };
  assert.equal(createPluginBrowser(plugin), undefined);
  await assert.rejects(browserClient().open({ url: "https://example.org" }), /unavailable/);
  const requests = [];
  setPluginBrowserFactory(() => ({ dispose() {}, async call(request) {
    requests.push(request);
    return request.op === "open" ? "token" : undefined;
  } }));
  t.after(() => setPluginBrowserFactory(undefined));
  assert.equal(createPluginBrowser({ ...plugin, permissions: [] }), undefined);
  assert.equal(createPluginBrowser({ ...plugin, browserGrant: undefined }), undefined);
  const page = await browserClient(createPluginBrowser(plugin)).open({ url: "https://example.org" });
  await page.click("#balance");
  await page.close();
  assert.deepEqual(requests.slice(1), [{ op: "click", page: "token", args: ["#balance"] }, { op: "close", page: "token", args: [] }]);
  assert.equal(page.evaluate, undefined);
  assert.equal(page.cookies, undefined);
});
