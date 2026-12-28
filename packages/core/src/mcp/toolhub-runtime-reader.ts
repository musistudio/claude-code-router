import { readFileSync } from "node:fs";

function readScript(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8") || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

// Keep the companion that shipped with this process. A concurrent rebuild
// can remove dist/main before the first profile is applied.
export function createToolHubRuntimeReader(entry: string, candidates: () => string[]) {
  let script: string | undefined;
  try {
    script = readScript(entry);
  } catch {
    // Defer permission and other I/O errors until a profile needs ToolHub.
  }
  return () => {
    if (script) return script;
    for (const file of candidates()) {
      script = readScript(file);
      if (script) return script;
    }
    // Retry on the next apply if the build hasn't finished yet.
    return undefined;
  };
}
