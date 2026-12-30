import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { Script } from "node:vm";

test("unminified desktop modules parse with the CommonJS compatibility banner", async () => {
  const { createDesktopBuildOptions } = await import(pathToFileURL(path.resolve("build/esbuild.config.mjs")).href);
  const esbuild = createRequire(path.resolve("package.json"))("esbuild");
  const { outputFiles } = await esbuild.build({
    ...createDesktopBuildOptions({ mode: "development" }),
    write: false, logLevel: "silent", sourcemap: false
  });
  // esbuild prepends the banner after resolving names, so a successful build
  // alone cannot detect duplicate bindings in the emitted ESM chunks.
  const modules = outputFiles.filter(file => file.path.endsWith(".mjs"));
  assert.ok(modules.some(file => path.basename(file.path) === "startup.mjs"));
  await Promise.all(modules.map(file => esbuild.transform(file.contents, {
    sourcefile: file.path, format: "esm", target: "node22"
  })));
});

test("desktop bootstrap and on-demand dependencies remain separate production bundles", async t => {
  const { createMainBuildOptions, createDesktopBuildOptions } = await import(pathToFileURL(path.resolve("build/esbuild.config.mjs")).href);
  const outdir = mkdtempSync(path.join(tmpdir(), "miwu-startup-"));
  t.after(() => rmSync(outdir, { recursive: true, force: true }));
  const requireFromRoot = createRequire(path.resolve("package.json"));
  const builds = await Promise.all([createMainBuildOptions(), createDesktopBuildOptions()].map(options =>
    requireFromRoot("esbuild").build({ ...options, outdir, logLevel: "silent" })
  ));
  const outputs = new Map(builds.flatMap(({ metafile }) =>
    Object.entries(metafile.outputs).map(([file, output]) => [path.basename(file), output])));
  const bootstrap = outputs.get("main.js");
  const services = outputs.get("main-app.mjs");
  assert.ok(bootstrap.imports.some(i => i.external && i.path === "./startup.mjs"));
  const startup = outputs.get("startup.mjs");
  assert.ok(startup.imports.some(i => i.kind === "dynamic-import" && path.basename(i.path) === "main-app.mjs"));
  const early = new Set();
  function visit(output) {
    if (early.has(output)) return;
    early.add(output);
    for (const dependency of output.imports) {
      if (!dependency.external && dependency.kind !== "dynamic-import") visit(outputs.get(path.basename(dependency.path)));
    }
  }
  visit(startup);
  const inputs = [...early].flatMap(output => Object.keys(output.inputs));
  assert.ok(inputs.some(file => file.endsWith("/ipc-router.ts")));
  assert.ok(inputs.some(file => file.endsWith("/app-info.ts")));
  assert.ok(!inputs.some(file => /\/(ipc|main-app|tray-controller|gateway\/service|codex\/app-launch|profiles\/launch-service)\.ts$/.test(file)));
  assert.ok(!Object.keys(bootstrap.inputs).some(file => /\/(ipc|main-app|windows)\.ts$/.test(file)));
  for (const name of ["desktop-updater.js", "desktop-ajv.js", "desktop-html.js", "desktop-forge.js", "cli-middleware-runtime.js"]) {
    const entry = outputs.get(name).entryPoint;
    assert.ok(services.imports.some(i => i.external && i.path === "./" + name), name);
    assert.ok(!(entry in services.inputs || entry in bootstrap.inputs), entry);
  }
  const load = createRequire(path.join(outdir, "main-app.js"));
  assert.equal(typeof load("./desktop-ajv.js").Ajv, "function");
  assert.equal(load("./desktop-html.js").parse("<p>ok</p>").nodeName, "#document");
  assert.equal(typeof load("./desktop-forge.js").pki.createCertificate, "function");
  new Script(load("./cli-middleware-runtime.js").codexCliMiddlewareRuntimeScript());
});

test("desktop IPC routes match implementations and preserve early requests and sender identity", async () => {
  const requireFromRoot = createRequire(path.resolve("package.json"));
  const { outputFiles } = await requireFromRoot("esbuild").build({
    entryPoints: ["packages/electron/src/main/ipc-router.ts"], bundle: true, write: false,
    format: "cjs", platform: "node", external: ["electron"]
  });
  const requests = new Map(), events = new Map();
  const ipcMain = {
    handle: (name, handler) => { assert.ok(!requests.has(name)); requests.set(name, handler); },
    on: (name, handler) => events.set(name, handler)
  };
  const module = { exports: {} };
  new Script(outputFiles[0].text).runInNewContext({ module, require: () => ({ ipcMain }) });
  const { promise, resolve } = Promise.withResolvers();
  module.exports.registerDesktopIpc(promise, { "miwu:app:get-config": () => "startup config" });
  const source = readFileSync("packages/electron/src/main/ipc.ts", "utf8");
  const channels = readFileSync("packages/core/src/contracts/ipc-channels.ts", "utf8");
  const names = new Map([...channels.matchAll(/(\w+): "([^"]+)"/g)].map(([, key, value]) => [key, value]));
  const expected = regex => [...source.matchAll(regex)].map(([, key]) => names.get(key)).sort();
  assert.deepEqual([...requests.keys()].sort(), expected(/(?:registerAction\("[^"]+", |desktopHandlers.requests.set\()IPC_CHANNELS\.(\w+)/g));
  assert.deepEqual([...events.keys()].sort(), expected(/desktopHandlers.events.set\(IPC_CHANNELS\.(\w+)/g));
  const event = { sender: { isDestroyed: () => false } };
  const getConfig = requests.get(names.get("appGetConfig"));
  assert.equal(await getConfig(event), "startup config");
  const channel = names.get("appCloud");
  const result = requests.get(channel)(event, "payload");
  resolve({ requests: new Map([
    [channel, (sender, data) => { assert.equal(sender, event); return data; }],
    [names.get("appGetConfig"), () => "updated config"]
  ]), events: new Map() });
  assert.equal(await result, "payload");
  assert.equal(await getConfig(event), "updated config");
});

test("desktop replies to startup reads before importing services and has a no-renderer fallback", async () => {
  const esbuild = createRequire(path.resolve("package.json"))("esbuild");
  const { code } = await esbuild.transform(readFileSync("packages/electron/src/main/startup.ts", "utf8"), {
    loader: "ts", format: "cjs", supported: { "dynamic-import": false }
  });
  for (const mount of [true, false]) {
    const config = { theme: "dark" };
    let show, reads, nextTurn, fallback, loads = 0, activations = 0;
    const module = { exports: {} };
    const imports = {
      "@miwu/core/config/config": { loadAppConfig: async () => config },
      "@miwu/core/config/constants": { IPC_CHANNELS: { appGetConfig: "config" } },
      "./ipc-router": { registerDesktopIpc: (_, handlers) => { reads = handlers; } },
      "./model-catalog": { installDesktopModelCatalog() {} },
      "./windows": { createMainWindow: (_shell, _config, shown) => { show = shown; } },
      "./native-theme": { applyNativeThemePreference: theme => assert.equal(theme, config.theme) },
      "./app-menu": { setupApplicationMenu() {} }
    };
    new Script(code).runInNewContext({
      module,
      require(name) {
        if (name === "./main-app.js") { loads++; return { desktopHandlers: {} }; }
        return imports[name] ?? {};
      },
      setTimeout: fn => { fallback = fn; },
      clearTimeout: () => { fallback = undefined; },
      setImmediate: fn => { nextTurn = fn; }
    });
    const ready = module.exports.prepareDesktop({}, (_services, initial) => {
      activations++;
      assert.equal(initial, config);
    });
    show();
    await Promise.resolve();
    if (mount) {
      assert.equal(await reads.config(), config);
      assert.equal(loads, 0);
      nextTurn();
    } else {
      fallback();
    }
    await ready;
    assert.equal(loads, 1);
    assert.equal(activations, 1);
    assert.equal(fallback, undefined);
  }
});

test("main shell navigates once during creation and cleans up on fallback or failure", async () => {
  const { EventEmitter } = await import("node:events");
  const requireFromRoot = createRequire(path.resolve("package.json"));
  const { code } = await requireFromRoot("esbuild").transform(
    readFileSync("packages/electron/src/main/main-window.ts", "utf8"), { loader: "ts", format: "cjs" }
  );
  const app = new EventEmitter();
  const created = "browser-window-created";
  const calls = [];
  let mode = "sync";
  class BrowserWindow {
    constructor(options) {
      assert.equal(options.show, false);
      assert.equal(options.webPreferences.sandbox, true);
      assert.equal(options.webPreferences.contextIsolation, true);
      assert.equal(options.webPreferences.nodeIntegration, false);
      if (mode === "fail") throw Error("constructor failed");
      if (mode === "sync") app.emit(created, {}, this);
      calls.push("constructed");
    }
    loadURL(url) { calls.push(url); }
  }
  const module = { exports: {} };
  new Script(code).runInNewContext({
    module, process,
    __dirname: path.resolve("dist/main"),
    require(name) {
      if (name === "electron") return {
        app, BrowserWindow, nativeTheme: {},
        screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) }
      };
      if (name.startsWith("@miwu/core/")) return {};
      return requireFromRoot(name);
    }
  });
  const { createMainWindowShell, mainRendererUrl } = module.exports;
  createMainWindowShell();
  assert.deepEqual(calls.splice(0), [mainRendererUrl, "constructed"]);
  mode = "deferred";
  const window = createMainWindowShell();
  app.emit(created, {}, window);
  assert.deepEqual(calls.splice(0), ["constructed", mainRendererUrl]);
  mode = "fail";
  assert.throws(createMainWindowShell, /constructor failed/);
  assert.equal(app.listenerCount(created), 0);
});

test("startup trace distinguishes renderer paint from browser work and validates clocks", () => {
  const { summarizeStartupTrace, beforeBrowserMain } = createRequire(path.resolve("package.json"))("./build/desktop-startup-trace.cjs");
  const sample = { originUs: 1000000, fcpMs: 404 };
  const traceEvents = [
    { ph: "M", name: "thread_name", pid: 1, tid: 1, args: { name: "CrBrowserMain" } },
    { ph: "M", name: "thread_name", pid: 2, tid: 1, args: { name: "CrRendererMain" } },
    { ph: "I", name: "BrowserMain", pid: 1, tid: 1, ts: 1100000, tts: 60510 },
    { ph: "X", name: "WebContentsImpl::ComputeWebPreferences", pid: 1, tid: 1, ts: 1290000, dur: 125 },
    { ph: "X", name: "WebContentsImpl::ComputeWebPreferences", pid: 1, tid: 1, ts: 1250000, dur: 20550 },
    { ph: "I", name: "RendererMain", pid: 2, tid: 1, ts: 1330000 },
    { ph: "R", name: "firstContentfulPaint", pid: 1, tid: 1, ts: 1100000 },
    { ph: "R", name: "firstContentfulPaint", pid: 2, tid: 1, ts: 1400000 }
  ];
  const result = summarizeStartupTrace({ traceEvents }, sample);
  assert.deepEqual(beforeBrowserMain(1, result), {
    preBrowserMainMs: 99, preBrowserMainCpuMs: 60.51, preBrowserMainOffCpuMs: 38.49
  });
  assert.deepEqual(beforeBrowserMain(undefined, result), {});
  assert.deepEqual(beforeBrowserMain(1, { BrowserMain: { startMs: 100 } }), { preBrowserMainMs: 99 });
  assert.deepEqual(beforeBrowserMain(1, { BrowserMain: { startMs: 100, threadCpuMs: 999 } }), { preBrowserMainMs: 99 });
  assert.equal(result.firstContentfulPaint.startMs, 400);
  assert.equal(result["WebContentsImpl::ComputeWebPreferences"].durationMs, 20.55);
  assert.throws(() => summarizeStartupTrace({ traceEvents }, { ...sample, originUs: 0 }), /clocks/);
  assert.throws(() => summarizeStartupTrace({ traceEvents: [] }, sample), /Incomplete/);
});

test("launch presentation follows the exact renderer frame containing the SVG mutation", () => {
  const { svgPresentation } = createRequire(path.resolve("package.json"))("./build/desktop-startup-trace.cjs");
  const event = (name, ph, ts, id) => ({ pid: 2, tid: 7, name, ph, ts, args: { id } });
  const mark = "miwu.bench.firstSvgTransform";
  const events = [
    event("AnimationFrame", "b", 1100000, "first"),
    event(mark, "I", 1100200),
    event("AnimationFrame", "e", 1100400),
    event("AnimationFrame", "b", 1100600, "second"),
    event("miwu.bench.firstOutlineChange", "I", 1100800),
    event("AnimationFrame", "e", 1100900),
    event("AnimationFrame::Presentation", "n", 1110000, "previous"),
    { ...event("AnimationFrame::Presentation", "n", 1110200, "first"), pid: 3 },
    event("AnimationFrame::Presentation", "n", 1132000, "second")
  ];
  assert.equal(svgPresentation(events, mark, 1000000), null);
  events.push(event("AnimationFrame::Presentation", "n", 1121250, "first"));
  assert.equal(svgPresentation(events.reverse(), mark, 1000000), 121.25);
  assert.equal(svgPresentation(events, "miwu.bench.firstOutlineChange", 1000000), 132);
  assert.equal(svgPresentation(events, "absent", 1000000), null);
  events.push(event("between", "I", 1100500));
  assert.equal(svgPresentation(events, "between", 1000000), null);
});

test("only explicit idle closes discard a safe view, and reopening cancels pending checks", async () => {
  const { EventEmitter } = await import("node:events");
  const requireFromRoot = createRequire(path.resolve("package.json"));
  const { code } = await requireFromRoot("esbuild").transform(
    readFileSync("packages/electron/src/main/windows.ts", "utf8"), { loader: "ts", format: "cjs" }
  );
  const app = new EventEmitter();
  const sent = [];
  let timer, check;
  class Window extends EventEmitter {
    visible = true;
    destroyed = false;
    webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => this.destroyed, isLoading: () => false, isDevToolsOpened: () => false,
      executeJavaScript: () => check, send: (...args) => sent.push(args)
    });
    focus() {}
    isMinimized() { return false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    show() { this.visible = true; this.emit("show"); }
    hide() { this.visible = false; this.emit("hide"); }
    close() { this.emit("close", { preventDefault() {} }); }
    destroy() { this.destroyed = true; this.emit("closed"); }
  }
  const module = { exports: {} };
  new Script(code).runInNewContext({
    module, process: { platform: "win32", env: {} },
    setTimeout(fn, ms) { assert.equal(ms, 30000); return timer = { fn, unref() {} }; },
    clearTimeout(handle) { if (handle === timer) timer = undefined; },
    require(name) {
      if (name === "electron") return { app };
      if (name === "./main-window") return { createMainWindowShell: () => new Window(), persistMainWindowBounds() {} };
      if (name.endsWith("constants")) return { IPC_CHANNELS: { appCliNavigate: "navigate", appWindowVisibilityChanged: "visibility" } };
      return {};
    }
  });
  const manager = module.exports.default;
  const win = manager.createMainWindow();
  win.hide();
  assert.equal(timer, undefined);
  win.close();
  check = null;
  await timer.fn();
  assert.equal(win.destroyed, false);
  win.close();
  const deferred = Promise.withResolvers();
  check = deferred.promise;
  const inFlight = timer.fn();
  manager.showMainWindow();
  win.close();
  deferred.resolve("overview");
  await inFlight;
  assert.equal(win.destroyed, false);
  check = "providers";
  await timer.fn();
  assert.equal(win.destroyed, true);
  assert.equal(manager.getWindow("main"), undefined);
  sent.length = 0;
  manager.sendToMain("navigate", "logs");
  assert.deepEqual(sent, []);
  const next = manager.getWindow("main");
  manager.rendererReady(next.webContents);
  manager.rendererReady(next.webContents);
  assert.deepEqual(sent, [["navigate", "logs"]]);
});
