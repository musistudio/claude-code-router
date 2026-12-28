import { setPluginBrowserFactory } from "@miwu/core/plugins/browser.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { DATADIR } from "@miwu/core/config/constants.ts";
import { mkdirSync, mkdtempSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { pluginService } from "@miwu/core/plugins/service.ts";

test("application-v1 runs in a child without the host context, with per-app persistent storage and revocable access", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-app-test-"));
  const file = path.join(dir, "app.mjs");
  const src = `export default async function handle(req, ctx) {
    const n = Number(await ctx.storage.get("count")) + 1;
    await ctx.storage.set("count",String(n));
    return {type:"json",body: JSON.stringify({n, path:req.path, pid:process.pid, config:ctx.config, env:process.env.MIWU_INTERNAL_HOME_DIR})};
  }`;
  writeFileSync(file,src);
  const config=createDefaultAppConfig();
  const plugin={ id:"test-app", runtime:"application-v1", module:file, permissions:["apps","trusted-code","http-backends","sqlite-store"],
    integrity:createHash("sha256").update(src).digest("hex") };
  t.after(()=>pluginService.stop());
  config.plugins=[{...plugin, permissions:undefined}];
  await pluginService.start(config);
  assert.deepEqual(pluginService.getApps(), []);
  config.plugins=[plugin];
  await pluginService.start(config);
  const url=pluginService.getApps()[0]?.url;
  assert.ok(url);
  assert.deepEqual(pluginService.getStatus(), [{
    id: "test-app", state: "loaded", apps: ["test-app"], routes: [], transforms: []
  }]);
  assert.equal((await fetch(new URL("/",url))).status,403);
  assert.equal((await fetch(url,{headers:{origin:"https://outside.example"}})).status,403);
  const reply=await (await fetch(url+"test")).json();
  assert.notEqual(reply.pid,process.pid);
  assert.deepEqual(reply,{pid:reply.pid,path:"/test",n:1});
  await pluginService.start(config);
  assert.equal((await (await fetch(pluginService.getApps()[0].url)).json()).n,2);
  writeFileSync(file,src+"\n");
  await pluginService.start(config);
  assert.equal(pluginService.getApps().length,0);
});
test("pinned legacy module fails closed on checksum mismatch",async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),"miwu-trusted-test-"));
  const file=path.join(dir,"trusted.cjs");
  writeFileSync(file,'module.exports = ctx => ctx.registerApp({name:"Unexpected",url:"/app"})');
  const config=createDefaultAppConfig();
  config.plugins=[{id:"test-pin",permissions:["apps","trusted-code"],apps:[{name:"Static",url:"/app"}],module:file,integrity:"0".repeat(64)}];
  t.after(()=>pluginService.stop());
  await pluginService.start(config);
  assert.equal(pluginService.getApps().length,0);
});

test("applications require grants for chat, cannot access other models and stop after digest withdrawal", async t => {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.end(JSON.stringify({ text: "ok" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await pluginService.stop();
    server.close();
  });
  const file = path.join(mkdtempSync(path.join(tmpdir(), "miwu-grant-")), "app.mjs");
  const source = `export default async function handle(req, ctx) {
    try {
      const reply = await ctx.gateway.chat(req.path.slice(1), [{role:"user", content:"test", extra:"unused"}]);
      return { body: reply.text };
    } catch { return { body: "denied" }; }
  }`;
  writeFileSync(file, source);
  const config = createDefaultAppConfig();
  const integrity = createHash("sha256").update(source).digest("hex");
  const app = { id: "restricted", module: file, runtime: "application-v1", integrity,
    permissions: ["apps", "trusted-code", "http-backends"] };
  config.plugins = [app];
  config.APIKEYS = [{ id: "test", key: "local-only", createdAt: new Date().toISOString() }];
  config.gateway.port = server.address().port;
  const call = async model => (await fetch(pluginService.getApps()[0].url + model)).text();
  await pluginService.start(config);
  assert.equal(await call("one"), "denied");
  app.applicationGrant = { keyId: "test", models: ["one"] };
  await pluginService.start(config);
  assert.equal(await call("two"), "denied");
  assert.equal(await call("one"), "ok");
  assert.deepEqual(requests, [{path: "/v1/chat/completions", auth: "Bearer local-only",
    body: {model: "one", messages: [{role:"user", content:"test"}], stream: false}}]);
  assert.equal(DATADIR, process.env.MIWU_INTERNAL_USER_DATA_DIR);
  const previous = process.env.MIWU_PLUGIN_MARKETPLACE_URL;
  const url = "https://example.invalid/test-" + process.pid;
  const dir = path.join(DATADIR, "plugin-marketplace");
  mkdirSync(dir, {recursive:true});
  const cache = path.join(dir, "plugins-" + createHash("sha256").update(url).digest("hex") + ".json");
  writeFileSync(cache, JSON.stringify({ revokedSha256: [integrity] }), {flag:"wx"});
  t.after(() => {
    unlinkSync(cache);
    if (previous === undefined) delete process.env.MIWU_PLUGIN_MARKETPLACE_URL;
    else process.env.MIWU_PLUGIN_MARKETPLACE_URL = previous;
  });
  process.env.MIWU_PLUGIN_MARKETPLACE_URL = url;
  await pluginService.start(config);
  assert.deepEqual(pluginService.getApps(), []);
});

test("application browser RPC is scoped to the grant and disposed on revocation", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-browser-app-"));
  const file = path.join(dir, "app.mjs");
  writeFileSync(file, `export default async function handle(req, { browser }) {
    if (!browser.available) return { type: "json", body: "false" };
    const page = await browser.open({ url: "https://example.org" });
    try { return { type: "json", body: JSON.stringify(await page.text("#balance")) }; }
    finally { await page.close(); }
  }`);
  const calls = [];
  let disposed = false;
  setPluginBrowserFactory(() => ({
    dispose() { disposed = true; },
    async call({ op, page }) {
      calls.push(op);
      if (op === "open") return "app-page";
      assert.equal(page, "app-page");
      if (op === "text") return "42.50";
    }
  }));
  t.after(async () => { await pluginService.stop(); setPluginBrowserFactory(undefined); });
  const plugin = { id: "browser-app", runtime: "application-v1", module: file,
    permissions: ["trusted-code", "apps", "http-backends", "browser"] };
  const config = createDefaultAppConfig();
  const run = async item => {
    config.plugins = [item];
    await pluginService.start(config);
    return (await fetch(pluginService.getApps()[0].url)).json();
  };
  assert.equal(await run(plugin), false);
  assert.equal(await run({ ...plugin, browserGrant: { origins: ["https://example.org"] } }), "42.50");
  assert.deepEqual(calls, ["open", "text", "close"]);
  assert.equal(pluginService.getStatus()[0].browser, true);
  assert.equal(await run(plugin), false);
  assert.equal(disposed, true);
});
