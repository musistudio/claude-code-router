import { isRecord } from "@miwu/core/gateway/internal/value";

export function fields(value: unknown, model: string): Record<string, unknown> {
  if (Array.isArray(value)) {
    return Object.assign({}, ...value.filter(isRecord).filter(item =>
      !item.model || item.model === model).map(item => item.value ?? item.headers ?? item.body ?? {}));
  }
  if (!isRecord(value)) return {};
  if (isRecord(value.models)) {
    const specific = value.models[model];
    return { ...(isRecord(value.default) ? value.default : {}), ...(isRecord(specific) ? specific : {}) };
  }
  return value;
}

export function overlay(headers: Record<string, string>, values: unknown) {
  if (!isRecord(values)) return;
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === "string" || typeof value === "number" || Array.isArray(value)) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
    }
  }
}
