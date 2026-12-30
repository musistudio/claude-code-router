// Offline analysis. Keep actual elapsed time and distinguish working sets
// from the renderer's retained JS heap. No single slope proves a leak.
const { readFileSync } = require("node:fs");

const round = value => Number(value.toFixed(4));
function summarize(points, key) {
  const values = points.map(p => p[key]);
  if (!values.every(Number.isFinite)) throw Error("Invalid metric: " + key);
  const times = points.map(p => p.atMs / 60000);
  const mean = items => items.reduce((sum, value) => sum + value, 0) / items.length;
  const t = mean(times);
  const y = mean(values);
  const variance = times.reduce((sum, time) => sum + (time - t) ** 2, 0);
  const covariance = times.reduce((sum, time, i) => sum + (time - t) * (values[i] - y), 0);
  return {
    first: values[0], last: values.at(-1), min: Math.min(...values), max: Math.max(...values),
    delta: round(values.at(-1) - values[0]), perMinute: variance ? round(covariance / variance) : null
  };
}

function analyze(sample, seconds) {
  const { timeline, postGC } = sample;
  if (!sample.finishedAt || timeline.length !== Math.ceil(seconds / 10) + 1 ||
      timeline.at(-1).atMs < seconds * 1000 - 5 || postGC.at(-1)?.atMs < seconds * 1000 - 5) {
    throw Error("Incomplete soak timeline");
  }
  const expected = new Set([seconds]);
  if (seconds >= 60) expected.add(60);
  for (let at = 300; at < seconds; at += 300) expected.add(at);
  const targets = [...expected].sort((a, b) => a - b);
  if (targets.length !== postGC.length || postGC.some((p, i) => Math.abs(p.atMs - targets[i] * 1000) > 10000)) {
    throw Error("Missing or delayed GC checkpoint");
  }
  const window = (points, from, keys) => {
    const selected = points.filter(p => p.atMs >= from * 1000 - 5);
    return Object.fromEntries(keys.map(key => [key, summarize(selected, key)]));
  };
  const keys = ["mainMiB", "rendererMiB", "totalMiB", "jsHeapMiB", "mainHeapMiB", "mainExternalMiB"];
  if (timeline.some(p => p.gatewayMiB !== undefined)) keys.push("gatewayMiB");
  const retained = ["jsHeapMiB", "blinkMiB", "backingMiB", "nodes", "listeners", "documents"];
  const warmup = seconds >= 600 ? 300 : 0;
  return {
    startedAt: sample.startedAt, finishedAt: sample.finishedAt,
    points: timeline.length, checkpoints: postGC.length, warmupSeconds: warmup,
    working: window(timeline, warmup, keys),
    postGC: window(postGC, warmup, retained),
    ...(seconds >= 1800 && { last15MinPostGC: window(postGC, seconds - 900, retained) })
  };
}

const data = JSON.parse(readFileSync(process.argv[2] ?? 0, "utf8"));
if (data.scenario !== "soak" || !data.samples?.length) throw Error("Expected desktop soak JSON");
console.log(JSON.stringify(data.samples.map(sample => analyze(sample, data.seconds)), null, 2));
