export const jsonContainerPreviewLimit = 80;

// Arrays can only have indexed entries in JSON. An enumerable property keeps
// the original count across structured clone without adding sparse elements.
type PreviewArray = unknown[] & { originalLength?: number };

export function jsonArrayEntryCount(value: PreviewArray) {
  return value.originalLength ?? value.length;
}

// The worker already formatted the full text for copy, search and text mode.
// Prune its private parsed graph in place so smaller containers need no copy.
export function logJsonPreview(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const array: PreviewArray = value;
    if (array.length > jsonContainerPreviewLimit) {
      array.originalLength = array.length;
      array.length = jsonContainerPreviewLimit;
    }
    for (let index = 0; index < array.length; index++) {
      array[index] = logJsonPreview(array[index]);
    }
    return array;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  const count = Math.min(keys.length, jsonContainerPreviewLimit);
  const result: Record<string, unknown> = keys.length > count ? Object.create(null) : record;
  for (let index = 0; index < count; index++) {
    const key = keys[index];
    result[key] = logJsonPreview(record[key]);
  }
  // The object summary shows "80+" and never renders the 81st value.
  if (keys.length > count) result[keys[count]] = null;
  return result;
}
