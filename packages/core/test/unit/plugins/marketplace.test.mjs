import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "ccr-marketplace-"));
process.env.CCR_INTERNAL_HOME_DIR = path.join(root, "home");
process.env.CCR_INTERNAL_APP_DATA_DIR = path.join(root, "app-data");
process.env.CCR_INTERNAL_USER_DATA_DIR = path.join(root, "user-data");
const cacheFile = path.join(root, "user-data", "plugin-marketplace", "plugins.json");

let getPluginMarketplace;
before(async () => {
  ({ getPluginMarketplace } = await import("@ccr/core/plugins/marketplace.ts"));
});
after(() => rmSync(root, { force: true, recursive: true }));

test("Plugin marketplace keeps the cached manifest when a 200 answer is not a manifest", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.CCR_PLUGIN_MARKETPLACE_URL;
  try {
    const cached = manifest("cached-plugin");
    await fetchMarketplace("cached", cached);

    for (const [name, body] of [
      ["login-page", "<!DOCTYPE html><html><body>Sign in</body></html>"],
      ["error-object", JSON.stringify({ error: "rate limited" })]
    ]) {
      const entries = await fetchMarketplace(name, body);

      assert.deepEqual(entries.map((entry) => entry.id), ["cached-plugin"], name);
      assert.equal(readFileSync(cacheFile, "utf8"), cached, name);
    }
  } finally {
    restore(originalFetch, originalUrl);
  }
});

test("Plugin marketplace updates the cached manifest from a valid answer", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.CCR_PLUGIN_MARKETPLACE_URL;
  try {
    await fetchMarketplace("previous", manifest("previous-plugin"));

    for (const [name, body, ids] of [
      ["updated", manifest("updated-plugin"), ["updated-plugin"]],
      ["empty-object", JSON.stringify({ plugins: [] }), []],
      ["empty-array", "[]", []]
    ]) {
      const entries = await fetchMarketplace(name, body);

      assert.deepEqual(entries.map((entry) => entry.id), ids, name);
      assert.equal(readFileSync(cacheFile, "utf8"), body, name);
    }
  } finally {
    restore(originalFetch, originalUrl);
  }
});

// The in-memory cache is keyed by URL, so each answer needs its own URL.
async function fetchMarketplace(name, body) {
  process.env.CCR_PLUGIN_MARKETPLACE_URL = `https://marketplace-unit.test/${name}.json`;
  globalThis.fetch = async () => new Response(body, { status: 200 });
  return getPluginMarketplace();
}

function manifest(id) {
  return JSON.stringify({ plugins: [{ id, apps: [{ name: "App", url: "/app" }] }] });
}

function restore(originalFetch, originalUrl) {
  globalThis.fetch = originalFetch;
  if (originalUrl === undefined) {
    delete process.env.CCR_PLUGIN_MARKETPLACE_URL;
  } else {
    process.env.CCR_PLUGIN_MARKETPLACE_URL = originalUrl;
  }
}
