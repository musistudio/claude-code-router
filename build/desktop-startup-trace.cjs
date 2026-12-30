// Chrome trace-event timestamps and process.hrtime share the monotonic clock
// on macOS. Align against renderer FCP as a cross-check before reporting times.
const tracks = {
  CrBrowserMain: [
    "BrowserMain", "BrowserMainRunnerImpl::Initialize", "BrowserMainLoop::EarlyInitialization",
    "V8.DeserializeIsolate", "V8.DeserializeContext", "BrowserMainLoop::CreateStartupTasks",
    "LayerTreeHost::InitializeForReal", "WebContentsImpl::CreateWithOpener",
    "WebContentsImpl::ComputeWebPreferences", "NavigationControllerImpl::LoadURLWithParams",
    "RenderProcessHostImpl::Init"
  ],
  CrGpuMain: ["gpu::GpuInit::InitializeAndStartSandbox", "gl::init::InitializeStaticGLBindingsOneOff",
    "gl::init::InitializeNoExtensionsOneOff", "RendererRasterWorker"],
  CrRendererMain: ["RendererMain", "RenderThreadImpl::Init", "RenderFrameImpl::CommitNavigation",
    "Paint", "firstContentfulPaint"]
};

// FCP may describe the static launch mark. Match the actual SVG mutation to
// its enclosing animation frame, then follow that frame's presentation ID.
// A later frame can be presented before an unrelated earlier frame reports.
function svgPresentation(events, markerName, originUs) {
  const marker = events.find(e => e.name === markerName && e.ph === "I");
  if (!marker) return null;
  const sameThread = e => e.pid === marker.pid && e.tid === marker.tid;
  const frames = events.filter(e => sameThread(e) && e.name === "AnimationFrame" &&
    (e.ph === "b" || e.ph === "e")).sort((a, b) => a.ts - b.ts);
  let frame;
  for (const e of frames) {
    if (e.ts > marker.ts) break;
    frame = e.ph === "b" ? e : undefined;
  }
  if (frame?.args?.id == null) return null;
  const presented = events.find(e => sameThread(e) && e.name === "AnimationFrame::Presentation" &&
    e.args?.id === frame.args.id && e.ts >= marker.ts);
  if (!presented) return null;
  return Math.round((presented.ts - originUs) / 10) / 100;
}

function summarizeStartupTrace({ traceEvents }, sample) {
  const threads = new Map();
  const key = e => e.pid + "/" + e.tid;
  for (const event of traceEvents) {
    if (event.name === "thread_name") threads.set(key(event), event.args.name);
  }
  const ms = us => Math.round(us / 10) / 100;
  const first = {};
  for (const event of traceEvents) {
    // Ignore flow markers with the same name as the actual duration event.
    if (!["X", "R", "I"].includes(event.ph)) continue;
    const thread = threads.get(key(event));
    if (!Object.hasOwn(tracks, thread) || !tracks[thread].includes(event.name)) continue;
    const startMs = ms(event.ts - sample.originUs);
    if (first[event.name]?.startMs <= startMs) continue;
    first[event.name] = {
      thread, startMs,
      ...(event.ph === "X" && { durationMs: ms(event.dur) }),
      // tts counts CPU time on this thread, not elapsed time across processes.
      ...(event.name === "BrowserMain" && Number.isFinite(event.tts) && { threadCpuMs: ms(event.tts) })
    };
  }
  const fcp = first.firstContentfulPaint?.startMs;
  if (!Number.isFinite(fcp) || Math.abs(fcp - sample.fcpMs) > 10 ||
      !first.BrowserMain || !first.RendererMain || !first["WebContentsImpl::ComputeWebPreferences"]) {
    throw Error("Incomplete startup trace or inconsistent clocks. Inspect the raw trace before comparing stages.");
  }
  return first;
}

function beforeBrowserMain(browserStartMs, { BrowserMain }) {
  if (!Number.isFinite(browserStartMs)) return {};
  const preBrowserMainMs = Math.round((BrowserMain.startMs - browserStartMs) * 100) / 100;
  const cpu = BrowserMain.threadCpuMs;
  if (!Number.isFinite(cpu) || cpu < 0 || cpu > preBrowserMainMs) return { preBrowserMainMs };
  // Includes launch and scheduling gaps as well as waits. It cannot identify
  // a particular blocking API or establish that other threads were idle.
  return {
    preBrowserMainMs,
    preBrowserMainCpuMs: cpu,
    preBrowserMainOffCpuMs: Math.round((preBrowserMainMs - cpu) * 100) / 100
  };
}

module.exports = { summarizeStartupTrace, svgPresentation, beforeBrowserMain };
