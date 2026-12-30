const { execFileSync, spawnSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync, rmSync, statSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");

if (process.versions.electron) {
  const { app, BrowserWindow } = require("electron");
  // Keep OS registrations unchanged when running a disposable profile.
  require("electron").dialog.showErrorBox = (title, detail) => console.error(title, detail);
  app.setAsDefaultProtocolClient = () => false;
  app.setLoginItemSettings = () => {};
  if (process.platform === "win32") {
    // Do not persist a temporary launcher directory to the Windows user PATH.
    const bin = join(process.env.MIWU_INTERNAL_APP_DATA_DIR, "miwu", "bin");
    process.env.PATH = [bin, process.env.PATH].join(";");
  }
  const profile = process.env.BENCH_MAIN_MEMORY === "1" ? require("./desktop-main-memory.cjs") : undefined;
  const stages = profile && { beforeEntry: profile.stage() };
  const elapsed = () => Date.now() - Number(process.env.BENCH_START);
  const frame = process.env.BENCH_FRAME === "1" || process.env.BENCH_TRACE_DIR ? { harnessMs: elapsed() } : undefined;
  if (frame) {
    if (process.env.BENCH_TRACE_DIR) frame.originUs = Number(process.hrtime.bigint() / 1000n) - elapsed() * 1000;
    app.once("ready", () => { frame.electronReadyMs = elapsed(); });
    app.once("gpu-info-update", () => { frame.gpuInfoMs = elapsed(); });
    app.once("web-contents-created", (_, wc) => {
      frame.contentsMs = elapsed();
      const { ipcMain } = require("electron");
      const start = Number(process.env.BENCH_START);
      wc.once("did-start-navigation", () => { frame.navMs = elapsed(); });
      wc.once("did-navigate", () => { frame.commitMs = elapsed(); });
      wc.session.registerPreloadScript({ type: "frame", filePath: join(__dirname, "desktop-frame-probe.cjs") });
      ipcMain.once("benchmark:launch-frame", (event, times) => {
        if (event.sender !== wc) return;
        frame.preloadMs = Math.round(times.preloadAt - start);
        frame.poseMs = Math.round(times.initialPoseAt - start);
        frame.drawMs = Math.round(times.drawAt - start);
      });
    });
  }
  // macOS physical footprint is a separate diagnostic, never added to RSS.
  const footprints = async rendererPid => {
    if (process.platform !== "darwin" || process.env.BENCH_PROCESS_MEMORY !== "1") return {};
    const exec = require("node:util").promisify(require("node:child_process").execFile);
    const result = {};
    for (const { pid, type } of app.getAppMetrics()) {
      const name = pid === process.pid ? "main" : pid === rendererPid ? "renderer" : type === "GPU" ? "gpu" : null;
      if (!name) continue;
      const { stdout } = await exec("/usr/bin/vmmap", ["-summary", String(pid)], { timeout: 15000 });
      const match = stdout.match(/Physical footprint:\s*([\d.]+)([KMG])/);
      if (!match) throw Error("Missing physical footprint for " + name);
      result[name + "FootprintMiB"] = Number(match[1]) * ({ K: 1 / 1024, M: 1, G: 1024 })[match[2]];
    }
    return result;
  };
  const rss = () => Math.round(app.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024);
  const checkGateway = async port => {
    const response = await fetch("http://127.0.0.1:" + port + "/v1/models", { headers: { Authorization: "Bearer test-miwu" }, signal: AbortSignal.timeout(3000) });
    if (!response.ok || !(await response.text()).includes("bench-model")) throw Error("Model listing failed: " + response.status);
  };
  app.once("browser-window-created", (_, win) => {
    const windowMs = elapsed();
    if (profile) stages.windowCreated = profile.stage();
    if (JSON.parse(process.env.BENCH_OPTIONS).scenario === "shell") return;
    let readyToShowMs;
    win.once("ready-to-show", () => { readyToShowMs = elapsed(); });
    const wc = win.webContents;
    if (frame) {
      const show = win.show.bind(win);
      win.once("show", () => { frame.visibleMs ??= elapsed(); });
      win.show = () => {
        frame.showMs ??= elapsed();
        frame.initialBounds ??= win.getBounds();
        show();
        // An inactive macOS window may become visible without a show event.
        if (win.isVisible()) frame.visibleMs ??= elapsed();
      };
    }
    wc.on("console-message", (_, details) => { if (details.level === "error") console.error(details.message); });
    const scripts = new Set();
    wc.session.webRequest.onCompleted({ urls: ["file:///*"] }, details => {
      if (details.webContentsId === wc.id && details.resourceType === "script") scripts.add(details.url);
    });
    wc.once("did-finish-load", async () => {
      try {
        const timing = await wc.executeJavaScript(`(async () => {
          const info = await window.miwu.getAppInfo();
          if (!info.desktop) throw Error("Missing desktop IPC");
          const deadline = performance.now() + 3500;
          const wait = () => new Promise(resolve => setTimeout(resolve, 16));
          while (!document.querySelector("#primary-sidebar button") ||
                 !performance.getEntriesByName("first-contentful-paint").length) {
            if (performance.now() > deadline) throw Error("Desktop did not render");
            await wait();
          }
          const mounted = Date.now();
          const covered = () => document.querySelector('[data-desktop-launch], svg[viewBox="2 0 156 117"]');
          while (covered() && performance.now() < deadline) await wait();
          return {
            paint: performance.timeOrigin + performance.getEntriesByName("first-contentful-paint")[0].startTime,
            mounted, ready: covered() ? null : Date.now()
          };
        })()`);
        const start = Number(process.env.BENCH_START);
        const { rows, gateway, seconds, port, scenario } = JSON.parse(process.env.BENCH_OPTIONS);
        const delay = ms => new Promise(done => setTimeout(done, Math.max(0, ms)));
        const sample = {
          rendererBytes: [...scripts].reduce((size, url) => size + statSync(new URL(url)).size, 0),
          windowMs, readyToShowMs, fcpMs: Math.round(timing.paint - start), mountedMs: timing.mounted - start,
          readyMs: timing.ready && timing.ready - start
        };
        if (frame) {
          if (BrowserWindow.fromWebContents(wc) !== win) throw Error("Renderer has the wrong owner");
          if (!frame.drawMs || !frame.poseMs || !frame.visibleMs) throw Error("Launch frame missing; check reduced motion and visibility");
          // A hidden FCP is not visible. These are software milestones, not
          // measurements of when physical pixels reach the display.
          const metrics = app.getAppMetrics();
          const browser = metrics.find(m => m.pid === process.pid);
          if (browser) frame.browserStartMs = Math.round(browser.creationTime - start);
          const gpu = metrics.find(m => m.type === "GPU");
          if (gpu) frame.gpuStartMs = Math.round(gpu.creationTime - start);
          const renderer = metrics.find(m => m.pid === wc.getOSProcessId());
          if (!renderer) throw Error("Missing renderer process");
          frame.renderStartMs = Math.round(renderer.creationTime - start);
          const launchFrameMs = Math.max(frame.poseMs, frame.visibleMs, sample.fcpMs);
          const motionFrameMs = Math.max(frame.drawMs, launchFrameMs);
          Object.assign(sample, frame, {
            launchFrameMs, motionFrameMs,
            finalBounds: win.getBounds(),
            bootstrapMs: frame.entryDoneMs - frame.entryMs,
            windowToNavMs: frame.navMs - windowMs,
            navigationMs: frame.commitMs - frame.navMs,
            commitToFrameMs: motionFrameMs - frame.commitMs,
            createWindowMs: windowMs - frame.electronReadyMs,
            windowToFcpMs: sample.fcpMs - windowMs,
            windowToVisibleMs: frame.visibleMs - windowMs,
            windowToMotionMs: motionFrameMs - windowMs
          });
        }
        if (!sample.rendererBytes) throw Error("Cannot measure loaded renderer scripts");
        if (gateway) {
          const deadline = Date.now() + 20000;
          while (true) {
            const status = await wc.executeJavaScript("window.miwu.getGatewayStatus()");
            if (status.state === "running" && !status.gatewayManagedExternally) break;
            if (status.state === "error" || Date.now() > deadline) throw Error(status.lastError || "Gateway startup timeout");
            await delay(50);
          }
          await new Promise((resolve, reject) => {
            const socket = require("node:net").connect(port, "127.0.0.1");
            socket.once("error", reject).once("connect", () => { socket.destroy(); resolve(); });
          });
          sample.gatewayObservedMs = elapsed();
        }
        if (rows && scenario !== "routing" && scenario !== "foreground") {
          const logs = await wc.executeJavaScript(`(async () => {
            const start = performance.now();
            document.querySelector('[data-nav-id="logs"]').click();
            while (!document.querySelector("[data-log-row]")) {
              if (performance.now() - start > 20000) throw Error("No log rows rendered");
              await new Promise(done => setTimeout(done, 16));
            }
            const duration = Math.round(performance.now() - start);
            while (document.querySelector('.network-pagination[aria-busy="true"]')) {
              if (performance.now() - start > 20000) throw Error("Log pagination timeout");
              await new Promise(done => setTimeout(done, 16));
            }
            const repeatStart = performance.now();
            const page = await window.miwu.getRequestLogs({ pageSize: 25, page: 1, status: "all" });
            if (page.total < ${rows}) throw Error("Unexpected history size " + page.total);
            return { logsOpenMs: duration, logsReadyMs: Math.round(repeatStart - start), logsRepeatMs: Math.round(performance.now() - repeatStart) };
          })()`);
          Object.assign(sample, logs);
        }
        await delay(Math.max(timing.mounted + 4000 - Date.now(), rows || gateway ? 2000 : 0));
        if (scenario === "tray") {
          const showTray = async () => {
            const opened = await wc.executeJavaScript("window.miwu.openThemeTray()");
            if (!opened) throw Error("Tray is not supported on this platform");
            const deadline = Date.now() + 10000;
            while (Date.now() < deadline) {
              const tray = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes("/pages/tray/"));
              if (tray?.isVisible() && await tray.webContents.executeJavaScript('!!document.querySelector(".tray-shell")')) return tray;
              await delay(50);
            }
            throw Error("Tray did not render");
          };
          const tray = await showTray();
          await wc.executeJavaScript("window.miwu.closeTray()");
          if (tray.isVisible() || await showTray() !== tray) throw Error("Quick tray reopen did not reuse the window");
          await delay(1500);
          const trayPid = tray.webContents.getOSProcessId();
          await wc.executeJavaScript("window.miwu.closeTray()");
          if (tray.isVisible()) throw Error("Tray did not hide");
          const trayRss = () => Math.round((app.getAppMetrics().find(m => m.pid === trayPid)?.memory.workingSetSize ?? 0) / 1024);
          sample.trayHiddenMiB = trayRss();
          await delay(20000);
          sample.trayIdleMiB = trayRss();
          sample.trayReleased = Number(tray.isDestroyed());
          const reopened = await showTray();
          sample.trayRecreated = Number(reopened !== tray);
          await wc.executeJavaScript("window.miwu.closeTray()");
        }
        const points = [];
        const checkpoints = [];
        const rendererPid = wc.getOSProcessId();
        const mibValue = bytes => Math.round(bytes / 1048576 * 1000) / 1000;
        // Keep the startup measurement free of debugger setup and forced collections.
        const probe = async () => {
          const heap = await wc.debugger.sendCommand("Runtime.getHeapUsage");
          const dom = await wc.debugger.sendCommand("Memory.getDOMCounters");
          return {
            jsHeapMiB: mibValue(heap.usedSize), jsAllocatedMiB: mibValue(heap.totalSize),
            backingMiB: mibValue(heap.backingStorageSize), blinkMiB: mibValue(heap.embedderHeapUsedSize),
            nodes: dom.nodes, documents: dom.documents, listeners: dom.jsEventListeners
          };
        };
        if (profile) {
          sample.profile = { ...stages, trayTokensDisabled: process.env.BENCH_TRAY_TOKENS === "0", settled: await profile.capture() };
        }
        if (seconds) wc.debugger.attach();
        const startedAt = new Date().toISOString();
        const origin = performance.now();
        for (let at = 0; ; at = Math.min(seconds, at + 10)) {
          await delay(origin + at * 1000 - performance.now());
          if (wc.getOSProcessId() !== rendererPid) throw Error("Renderer changed during sampling");
          const metrics = app.getAppMetrics();
          const mib = pid => Math.round(metrics.filter(m => !pid || m.pid === pid)
            .reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024);
          const point = { atMs: Math.round(performance.now() - origin), mainMiB: mib(process.pid),
            rendererMiB: mib(wc.getOSProcessId()), totalMiB: mib() };
          const byType = type => Math.round(metrics.filter(m => m.type === type)
            .reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024);
          point.gpuMiB = byType("GPU");
          point.utilityMiB = byType("Utility");
          if (!seconds) point.mainHeapMiB = mibValue(process.memoryUsage().heapUsed);
          if (gateway) {
            const status = await wc.executeJavaScript("window.miwu.getGatewayStatus()");
            if (status.state !== "running") throw Error("Gateway stopped during sampling");
            if (status.pid && process.platform !== "win32" && status.pid !== process.pid) {
              point.gatewayMiB = Math.round(Number(execFileSync("ps", ["-o", "rss=", "-p", String(status.pid)])) / 1024);
            }
          }
          if (seconds) {
            const main = process.memoryUsage();
            Object.assign(point, await probe(), { mainHeapMiB: mibValue(main.heapUsed), mainExternalMiB: mibValue(main.external) });
            if (at === 60 || at === seconds || (at > 0 && at % 300 === 0)) {
              // Capture the undisturbed sample first. Compare retained heaps
              // separately at equivalent, post-GC checkpoints.
              await wc.debugger.sendCommand("HeapProfiler.collectGarbage");
              const checkpoint = { atMs: Math.round(performance.now() - origin), ...await probe() };
              if (scenario === "heap" && (at === 60 || at === seconds)) {
                checkpoint.census = await require("./desktop-heap.cjs").countRendererUpdates(wc.debugger);
              }
              if (profile && process.env.BENCH_MAIN_GC === "1") {
                checkpoint.main = await profile.collectMainHeap();
              }
              checkpoints.push(checkpoint);
            }
          }
          points.push(point);
          if (seconds && at % 60 === 0) {
            writeFileSync(process.env.BENCH_RESULT, JSON.stringify({ startedAt, points, checkpoints }));
          }
          if (at === seconds) break;
        }
        const { atMs, ...memory } = points[0];
        Object.assign(sample, memory);
        if (seconds) {
          wc.debugger.detach();
          sample.startedAt = startedAt;
          sample.finishedAt = new Date().toISOString();
          if (profile) sample.profile.end = await profile.capture();
          sample.postGC = checkpoints;
          sample.timeline = points;
          for (const key of Object.keys(memory)) {
            sample["peak_" + key] = Math.max(...points.map(point => point[key]));
            sample["delta_" + key] = points.at(-1)[key] - memory[key];
          }
        }
        if (scenario === "foreground") {
          // Measure an open dashboard without debugger attachment or forced GC.
          await delay(50000);
          if (!win.isVisible() || win.isMinimized() || wc.getOSProcessId() !== rendererPid ||
              !await wc.executeJavaScript(`!!document.querySelector('[data-view="overview"]:not([hidden])')`)) {
            throw Error("Foreground dashboard unavailable");
          }
          const metrics = app.getAppMetrics();
          const sum = predicate => Math.round(metrics.filter(predicate).reduce((n, m) => n + m.memory.workingSetSize, 0) / 1024);
          sample.openMainMiB = sum(m => m.pid === process.pid);
          sample.openRendererMiB = sum(m => m.pid === rendererPid);
          sample.openGpuMiB = sum(m => m.type === "GPU");
          sample.openTotalMiB = sum(() => true);
          if (profile) sample.profile.open = await profile.capture();
          if ((await wc.executeJavaScript("window.miwu.getGatewayStatus()")).state !== "running") throw Error("Gateway stopped");
        }
        if (scenario === "gateway" || scenario === "foreground") {
          Object.assign(sample, await footprints(rendererPid));
        }
        if (!seconds && scenario !== "tray") {
          // Sample RSS before attaching the debugger or exercising the poll loop.
          wc.debugger.attach();
          const before = await probe();
          await wc.debugger.sendCommand("HeapProfiler.collectGarbage");
          const after = await probe();
          wc.debugger.detach();
          Object.assign(sample, { jsHeapMiB: before.jsHeapMiB, retainedHeapMiB: after.jsHeapMiB,
            retainedBlinkMiB: after.blinkMiB, nodes: after.nodes, listeners: after.listeners });
        }
        if (scenario === "routing") {
          // Measure the home page without ever visiting the full logs view.
          const routing = await wc.executeJavaScript(`(async () => {
            const api = window.miwu;
            const load = async revision => api.pollRoutingLogs ? api.pollRoutingLogs(revision) :
              { snapshot: await api.getRequestLogs({ page: 1, pageSize: 100, status: "all" }) };
            const first = await load();
            if (first.snapshot.items.length !== Math.min(100, ${rows})) throw Error("Unexpected routing log count");
            const polls = 20;
            const start = performance.now();
            let repeatedRows = 0;
            for (let i = 0; i < polls; i++) {
              const result = await load(first.revision);
              repeatedRows += result.snapshot?.items.length ?? 0;
            }
            return { routingPollMs: Math.round((performance.now() - start) * 1000 / polls) / 1000,
              repeatedRows, routingBytes: new TextEncoder().encode(JSON.stringify(first)).length };
          })()`);
          Object.assign(sample, routing);
        }
        if (scenario === "idle") {
          const status = await wc.executeJavaScript("window.miwu.getGatewayStatus()");
          await checkGateway(port);
          await wc.executeJavaScript(`document.querySelector('[data-nav-id="providers"]').click()`);
          await delay(500);
          if (!await wc.executeJavaScript(`!!document.querySelector('[data-idle-view="providers"]')`)) throw Error("Not releasable");
          win.close();
          if (win.isDestroyed() || win.isVisible()) throw Error("Expected hidden window");
          app.emit("second-instance", {}, [], "", {});
          if (!win.isVisible()) throw Error("Quick reopen failed");
          win.close();
          await delay(3000);
          sample.hiddenMiB = rss();
          await delay(rows ? 47000 : 32000);
          if (!win.isDestroyed() || app.getAppMetrics().some(m => m.pid === rendererPid)) throw Error("Idle renderer retained");
          sample.idleMiB = rss();
          if (profile) {
            sample.profile.idle = await profile.capture();
            if (rows && sample.profile.idle.workers.some(w => w.name === "query-worker.js" || w.mode === "query")) {
              throw Error("Idle SQLite reader retained");
            }
          }
          await checkGateway(port);
          const reopen = Date.now();
          app.emit("second-instance", {}, [], "", {});
          const next = BrowserWindow.getAllWindows().find(w => !w.isDestroyed());
          if (!next) throw Error("No replacement window");
          while (!next.isVisible() || !await next.webContents.executeJavaScript(
            `!!document.querySelector('[data-idle-view="providers"]') && !document.querySelector('[data-desktop-launch]')`)) {
            if (Date.now() - reopen > 8000) throw Error("View restoration failed");
            await delay(50);
          }
          sample.reopenMs = Date.now() - reopen;
          const resumed = await next.webContents.executeJavaScript("window.miwu.getGatewayStatus()");
          if (!status.pid || status.pid !== resumed.pid || resumed.state !== "running") throw Error("Gateway restarted");
        }
        writeFileSync(process.env.BENCH_RESULT, JSON.stringify(sample));
        app.quit();
      } catch (error) {
        console.error(error);
        process.exitCode = 1;
        app.quit();
      }
    });
  });
  if (JSON.parse(process.env.BENCH_OPTIONS).scenario === "shell") {
    app.whenReady().then(async () => {
      stages.ready = profile.stage();
      const win = new BrowserWindow({ show: false, width: 1200, height: 800,
        titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      await win.loadURL("data:text/html,<main>Benchmark</main>");
      win.show();
      await new Promise(resolve => setTimeout(resolve, 4000));
      stages.settled = await profile.capture();
      writeFileSync(process.env.BENCH_RESULT, JSON.stringify({ mainMiB: stages.settled.rssMiB, profile: stages }));
      app.quit();
    });
  } else {
    if (frame) frame.entryMs = elapsed();
    require(process.env.BENCH_ENTRY);
    const options = JSON.parse(process.env.BENCH_OPTIONS);
    if (options.scenario === "background") {
      app.whenReady().then(async () => {
        await new Promise(resolve => setTimeout(resolve, 5000));
        await checkGateway(options.port);
        if (BrowserWindow.getAllWindows().length || app.getAppMetrics().some(m => m.type === "Tab")) throw Error("Unexpected renderer");
        writeFileSync(process.env.BENCH_RESULT, JSON.stringify({ totalMiB: rss() }));
        app.quit();
      }).catch(error => { console.error(error); app.exit(1); });
    }
    if (frame) frame.entryDoneMs = elapsed();
    if (profile) stages.afterEntry = profile.stage();
  }
} else {
  const electron = require("electron");
  const traceDir = process.env.BENCH_TRACE_DIR && resolve(process.env.BENCH_TRACE_DIR);
  if (traceDir) mkdirSync(traceDir, { recursive: true });
  const runs = Number(process.argv[2] ?? 5);
  if (!Number.isSafeInteger(runs) || runs < 1) throw Error("Expected a positive run count");
  const dir = resolve(process.argv[3] ?? "packages/electron/dist");
  const scenario = process.argv[4] ?? "empty";
  const startupScenario = ["empty", "history", "gateway", "migration"].includes(scenario);
  if (!startupScenario && !["shell", "soak", "tray", "routing", "heap", "idle", "background", "foreground"].includes(scenario)) throw Error("Unknown benchmark scenario");
  if (traceDir && !startupScenario) throw Error("Tracing requires a desktop startup scenario");
  const legacyFiles = scenario === "migration" ? Number(process.argv[5] ?? 2000) : 0;
  const timed = scenario === "soak" || scenario === "heap";
  if (["idle", "background"].includes(scenario) && !["darwin", "win32"].includes(process.platform)) throw Error("Tray platform required");
  const gateway = ["gateway", "idle", "background", "foreground"].includes(scenario) || timed;
  const rows = ["history", "soak", "routing", "heap", "idle", "foreground"].includes(scenario)
    ? Number(process.argv[5] ?? (scenario === "idle" ? 0 : 100000)) : 0;
  const seconds = timed ? Number(process.argv[6] ?? (scenario === "heap" ? 360 : 1800)) : 0;
  if (scenario === "heap" && seconds <= 60) throw Error("Heap comparison needs more than 60 seconds");
  for (const n of [rows, seconds, legacyFiles]) {
    if (!Number.isSafeInteger(n) || n < 0) throw Error("Invalid benchmark size");
  }
  if ((scenario === "soak" && !seconds) || (["history", "routing"].includes(scenario) && !rows)) throw Error("Expected a positive size");
  const entry = join(dir, "main/main.js");
  const paired = process.env.BENCH_RELAUNCH === "1";
  if (paired && !startupScenario) throw Error("Unsupported relaunch scenario");
  const samples = [], repeats = [];
  for (let i = 0; i < runs; i++) {
    const home = mkdtempSync(join(realpathSync(tmpdir()), "miwu-bench-"));
    try {
      const configDir = process.platform === "win32" ? join(home, "app-data", "miwu") : join(home, ".miwu");
      mkdirSync(configDir, { recursive: true });
      const userData = join(home, "user-data");
      mkdirSync(userData);
      // Exercise the pre-ready legacy migration with two disposable paths.
      // Normal benchmarks deliberately set both to the same directory.
      const source = scenario === "migration" ? join(home, "old-user-data") : userData;
      if (scenario === "migration") {
        const cache = join(source, "Cache", "Cache_Data");
        mkdirSync(cache, { recursive: true });
        const seed = Buffer.alloc(4096, 1);
        for (let j = 0; j < legacyFiles; j++) writeFileSync(join(cache, "entry-" + j), seed);
        writeFileSync(join(source, "legacy-state.txt"), "preserved");
      }
      const env = {
        ...process.env, HOME: home, USERPROFILE: home, NODE_ENV: "test",
        MIWU_INTERNAL_HOME_DIR: home, MIWU_INTERNAL_USER_DATA_DIR: userData,
        MIWU_INTERNAL_APP_DATA_DIR: join(home, "app-data"),
        MIWU_MODEL_CATALOG_URL: "http://127.0.0.1:1/models.json"
      };
      let port = 3456, corePort = 3457;
      if (gateway || rows) {
        const fixture = join(home, "fixture.cjs");
        require("esbuild").buildSync({
          entryPoints: [join(__dirname, "desktop-benchmark-fixture.mjs")], outfile: fixture,
          platform: "node", bundle: true, loader: { ".sql": "text" }, external: ["electron"]
        });
        [port, corePort] = JSON.parse(execFileSync(process.execPath, [fixture, String(rows)], { env, encoding: "utf8" }));
      }
      writeFileSync(join(configDir, "config.json"), JSON.stringify({
        ...(["idle", "background"].includes(scenario) && { APIKEY: "test-miwu" }),
        Providers: gateway ? [{ name: "bench", type: "openai_chat_completions",
          baseUrl: "http://127.0.0.1:1/v1", apiKey: "bench", models: ["bench-model"] }] : [],
        ...(process.env.BENCH_TRAY_TOKENS === "0" && { trayText: { showTokens: false } }),
        autoStart: gateway, PORT: port, HOST: "127.0.0.1",
        gateway: { enabled: gateway, host: "127.0.0.1", port, corePort },
        observability: { requestLogs: Boolean(rows), requestLogRetentionDays: 7 },
        profile: { enabled: false, profiles: [] }, proxy: { enabled: false, systemProxy: false }
      }));
      if (paired) {
        delete env.NODE_COMPILE_CACHE;
        delete env.NODE_DISABLE_COMPILE_CACHE;
        env.NODE_DEBUG_NATIVE = "COMPILE_CACHE";
      }
      for (const batch of paired ? [samples, repeats] : [samples]) {
        const result = join(home, batch === samples ? "sample.json" : "repeat.json");
        const trace = traceDir && join(traceDir, `${i + 1}-${batch === samples ? "first" : "hit"}.json`);
        if (trace && existsSync(trace)) throw Error(`Use a fresh trace directory to avoid overwriting ${trace}`);
        const switches = trace ? [
          "--trace-startup=startup,browser,toplevel,ipc,navigation,loading,renderer,blink,blink.user_timing,cc,viz,gpu,devtools.timeline,v8",
          "--trace-startup-format=json", "--trace-startup-duration=2", `--trace-startup-file=${trace}`
        ] : [];
        const child = spawnSync(electron, [...switches, `--user-data-dir=${source}`, __filename, ...(scenario === "background" ? ["--miwu-background"] : [])], {
          timeout: 120000 + seconds * 1000 + (scenario === "tray" ? 65000 : 0), killSignal: "SIGKILL", encoding: "utf8",
          env: {
            ...env, BENCH_MAIN_MEMORY: scenario === "shell" ? "1" : process.env.BENCH_MAIN_MEMORY, BENCH_OPTIONS: JSON.stringify({ gateway, port, rows, seconds, scenario }),
            BENCH_ENTRY: entry, BENCH_RESULT: result, BENCH_START: String(Date.now())
          }
        });
        if (child.status !== 0 || !existsSync(result)) throw Error([child.error, child.signal, child.stderr].join("\n"));
        if (trace && !existsSync(trace)) throw Error(`Missing startup trace: ${trace}`);
        const sample = JSON.parse(readFileSync(result, "utf8"));
        if (scenario === "migration") {
          if (readFileSync(join(userData, "legacy-state.txt"), "utf8") !== "preserved") throw Error("Missing migrated state");
          sample.legacyFiles = legacyFiles;
          const cache = join(userData, "Cache", "Cache_Data");
          sample.migratedFiles = existsSync(cache) ? readdirSync(cache).filter(f => f.startsWith("entry-")).length : 0;
        }
        if (trace) {
          const { summarizeStartupTrace, svgPresentation, beforeBrowserMain } = require("./desktop-startup-trace.cjs");
          const data = JSON.parse(readFileSync(trace, "utf8"));
          sample.chromiumTrace = summarizeStartupTrace(data, sample);
          Object.assign(sample, beforeBrowserMain(sample.browserStartMs, sample.chromiumTrace));
          sample.svgPresentedMs = svgPresentation(data.traceEvents, "miwu.bench.firstSvgTransform", sample.originUs);
          sample.outlinePresentedMs = svgPresentation(data.traceEvents, "miwu.bench.firstOutlineChange", sample.originUs);
          delete sample.originUs;
        }
        if (seconds && !sample.finishedAt) throw Error("Incomplete soak measurement");
        if (paired) {
          const mainTrace = child.stderr.split("\n").filter(line => /main-app\.m?js/.test(line));
          const startupTrace = child.stderr.split("\n").filter(line => line.includes("startup.mjs"));
          if (startupTrace.length) sample.startupV8Accepted = startupTrace.some(line => line.includes("was accepted"));
          sample.v8Accepted = mainTrace.some(line => line.includes("was accepted"));
        }
        batch.push(sample);
        const { timeline, postGC, ...summary } = sample;
        console.error(i + 1, JSON.stringify(summary));
      }
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  const summarize = samples => Object.fromEntries(Object.keys(samples[0]).filter(key =>
    typeof samples[0][key] === "number" || (key.endsWith("Ms") && samples[0][key] === null)
  ).map(key => {
    if (samples.some(s => s[key] == null)) return [key, null];
    const values = samples.map(s => s[key]).sort((a, b) => a - b);
    return [key, (values[Math.floor((runs - 1) / 2)] + values[Math.floor(runs / 2)]) / 2];
  }));
  const median = summarize(samples);
  const relaunch = paired ? { median: summarize(repeats), samples: repeats } : undefined;
  console.log(JSON.stringify({ platform: process.platform, arch: process.arch, electron: require("electron/package.json").version, scenario, rows, seconds, median, samples, relaunch }, null, 2));
  if (median.readyMs === null || relaunch?.median.readyMs === null) process.exitCode = 1;
}
