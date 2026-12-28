import type { AppConfig } from "./app";

// Layout saves still participate in optimistic concurrency. They cannot
// invalidate (or be reverted by) an unrelated route or recipe undo.
const independent = new Set<string>([
  "configRevision", "APIKEY", "APIKEYS", "theme",
  "overviewCharts", "overviewLayout", "overviewWidgets",
  "trayShowTokenRate", "trayProgressTargetTokens",
  "trayComponentVariants", "trayText", "trayWidgets", "trayWindowModules"
] satisfies (keyof AppConfig)[]);

export function undoSettings(config: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([key]) => !independent.has(key)));
}

// Loading a saved config can reorder object fields, especially on the first
// save. Compare JSON values while preserving the order of rules and providers.
function normalizedJson(value: unknown) {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
      : item);
}

export function undoValuesEqual(left: unknown, right: unknown): boolean {
  return left === right || normalizedJson(left) === normalizedJson(right);
}
