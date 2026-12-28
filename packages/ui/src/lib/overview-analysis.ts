import type { UsageRoutePoint, UsageStatsSnapshot } from "@miwu/core/contracts/app";

export type Metric = "requestCount" | "totalTokens" | "costUsd";
export type Dimension = "client" | "provider" | "model";
export const dimensions: Dimension[] = ["client", "provider", "model"];

function empty() {
  return { requestCount: 0, errorCount: 0, successCount: 0, costUsd: 0, unpricedAttemptCount: 0, totalTokens: 0, durationMs: 0 };
}
type Counts = ReturnType<typeof empty>;

function add(target: Counts, point: Pick<UsageRoutePoint, keyof Counts>) {
  target.requestCount += point.requestCount;
  target.successCount += point.successCount;
  target.errorCount += point.errorCount;
  target.totalTokens += point.totalTokens;
  target.durationMs += point.durationMs;
  target.costUsd += point.costUsd;
  target.unpricedAttemptCount += point.unpricedAttemptCount ?? 0;
}

export function summarize(points: UsageRoutePoint[]) {
  const total = empty();
  for (const point of points) add(total, point);
  return total;
}

// Keep an explicit overflow group, including when a real model is called "Other".
export function ranked(points: UsageRoutePoint[], dimension: Dimension, metric: Metric, limit: number) {
  const groups = new Map<string, Counts>();
  for (const point of points) {
    const name = point[dimension];
    const total = groups.get(name) ?? empty();
    add(total, point);
    groups.set(name, total);
  }
  const rows = Array.from(groups, ([name, total]) => ({ name, ...total }))
    .sort((a, b) => b[metric] - a[metric] || a.name.localeCompare(b.name));
  if (rows.length <= limit) return rows;
  const tail = empty();
  for (const row of rows.splice(limit - 1)) add(tail, row);
  rows.push({ name: "", ...tail });
  return rows;
}

export function buildMatrix(stats: UsageStatsSnapshot, dimension: Dimension) {
  const points = stats.routeSeries ?? [];
  const rows = ranked(points, dimension, "requestCount", 6);
  const rowIndex = new Map(rows.map((row, i) => [row.name, i]));
  // Rolling ranges can also include the partial hour/day before the first
  // regular chart tick. Keep it so the displayed counts reconcile with totals.
  const labels = new Map(stats.series.map(p => [p.bucket, p.label]));
  for (const { bucket } of points) {
    if (!labels.has(bucket)) labels.set(bucket, bucket.slice(5));
  }
  const columns = Array.from(labels, ([bucket, label]) => ({
    bucket, label, total: empty(), cells: rows.map(empty)
  })).sort((a, b) => a.bucket.localeCompare(b.bucket));
  const buckets = new Map(columns.map(col => [col.bucket, col]));
  let peak = 0;
  for (const point of points) {
    const col = buckets.get(point.bucket)!;
    const cell = col.cells[rowIndex.get(point[dimension]) ?? rows.length - 1];
    add(cell, point);
    add(col.total, point);
    peak = Math.max(peak, cell.requestCount);
  }
  return { columns, rows, peak };
}

export function buildFlow(points: UsageRoutePoint[], metric: Metric) {
  const total = summarize(points)[metric];
  const axes = dimensions.map(dimension => {
    const nodes = ranked(points, dimension, metric, 6).filter(row => row[metric] > 0);
    const index = new Map(nodes.map((node, i) => [node.name, i]));
    return { dimension, nodes, index };
  });
  // Each ribbon retains its complete three-node path. Aggregate identical
  // paths across time before assigning offsets on either side of a node.
  const routes = new Map<string, { indices: number[]; value: number }>();
  for (const point of points) {
    if (!point[metric]) continue;
    const indices = axes.map(axis => axis.index.get(point[axis.dimension]) ?? axis.nodes.length - 1);
    const key = indices.join("/");
    const path = routes.get(key) ?? { indices, value: 0 };
    path.value += point[metric];
    routes.set(key, path);
  }
  const paths = [...routes.values()].sort((a, b) =>
    a.indices[1] - b.indices[1] || a.indices[0] - b.indices[0] || a.indices[2] - b.indices[2]);
  return { axes, paths, total };
}
