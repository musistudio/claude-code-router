import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { pluginService } from "@miwu/core/plugins/service.ts";

test("Electron can launch the example application and reopen its private store", async t => {
  const dir = path.resolve("examples/applications/counter");
  const manifest = JSON.parse(readFileSync(path.join(dir, "plugin.json"), "utf8"));
  const config = createDefaultAppConfig();
  config.plugins = [{ ...manifest, enabled: true, module: path.resolve(dir, manifest.module) }];
  t.after(() => pluginService.stop());
  await pluginService.start(config);
  const url = pluginService.getApps()[0]?.url;
  assert.ok(url);
  const initial = await fetch(url);
  assert.match(initial.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(await initial.text(), /Saved count: 0/);
  assert.match(await (await fetch(url, {method: "POST"})).text(), /Saved count: 1/);
  await pluginService.start(config);
  const reopened = pluginService.getApps()[0].url;
  assert.notEqual(reopened, url);
  assert.match(await (await fetch(reopened)).text(), /Saved count: 1/);
});
