// Benchmark-only isolated preload. Observe the actual launch SVG without
// changing the animation or counting its hidden initial pose as motion.
if (process.isMainFrame) {
  const { ipcRenderer } = require("electron");
  const now = () => performance.timeOrigin + performance.now();
  const preloadAt = now();
  let initialPoseAt, initialOutline, drawAt;
  const observer = new MutationObserver(records => {
    for (const { target, attributeName } of records) {
      if (attributeName === "data-desktop-launch") {
        initialPoseAt = now();
        initialOutline = document.getElementById("miwu-launch-shape")?.getAttribute("d");
      }
      if (attributeName === "style" && target.localName === "svg" &&
          target.style.transform && target.parentElement?.hasAttribute("data-desktop-launch")) {
        if (drawAt === undefined) {
          drawAt = now();
          performance.mark("miwu.bench.firstSvgTransform");
          ipcRenderer.send("benchmark:launch-frame", { preloadAt, initialPoseAt, drawAt });
        }
      }
    }
    // The first rAF timestamp may precede the visibility callback. In that
    // case the animation clamps elapsed time to zero for one frame.
    if (drawAt !== undefined && initialOutline) {
      const outline = document.getElementById("miwu-launch-shape")?.getAttribute("d");
      if (outline && outline !== initialOutline) {
        performance.mark("miwu.bench.firstOutlineChange");
        observer.disconnect();
      }
    }
  });
  observer.observe(document, { attributes: true, subtree: true, attributeFilter: ["data-desktop-launch", "style", "d"] });
  setTimeout(() => observer.disconnect(), 5000);
}
