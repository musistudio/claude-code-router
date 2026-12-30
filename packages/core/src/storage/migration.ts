import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export function copyMissingDirectoryContents(
  source: string, target: string, label: string, options: { once?: boolean; filter?: (source: string) => boolean } = {}
): void {
  if (!source || !target || sameFilesystemPath(source, target) || !existsSync(source)) {
    return;
  }

  try {
    // A successful migration retires this particular legacy source. Do not
    // scan old Chromium caches or restore files the user later removed.
    const marker = options.once
      ? path.join(target, ".miwu-migrated-" + createHash("sha256").update(path.resolve(source)).digest("hex"))
      : undefined;
    if (marker && existsSync(marker)) return;
    mkdirSync(target, { recursive: true });
    cpSync(source, target, { errorOnExist: false, force: false, recursive: true, filter: options.filter });
    if (marker) writeFileSync(marker, "", { flag: "wx" });
  } catch (error) {
    console.warn(`Failed to migrate ${label} from ${source} to ${target}: ${formatError(error)}`);
  }
}

export function sameFilesystemPath(left: string, right: string): boolean {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
