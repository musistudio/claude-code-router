import path from "node:path";
import { copyMissingDirectoryContents } from "@miwu/core/storage/migration";

export function migrateElectronUserData(source: string, target: string): void {
  // Prune the old default session's HTTP cache before cpSync descends into it.
  // Keep profile storage, Code Cache and the Node compile cache intact.
  const httpCache = path.join(source, "Cache", "Cache_Data");
  copyMissingDirectoryContents(source, target, "Electron app data directory", {
    once: true,
    filter: file => file !== httpCache
  });
}
