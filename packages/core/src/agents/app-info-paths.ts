import { findInstalledAntigravityAppExecutable } from "@miwu/core/agents/antigravity/app-discovery";
import type { AgentAppPaths } from "@miwu/core/contracts/app";
import { findInstalledCodexAppExecutable, findInstalledWorkbuddyAppExecutable } from "@miwu/core/agents/codex/app-discovery";
import { findInstalledOpenCodeAppExecutable } from "@miwu/core/agents/opencode/app-launch";

export function createAppInfoPathReader(load: () => AgentAppPaths, now: () => number = Date.now): () => AgentAppPaths {
  let cached: AgentAppPaths | undefined;
  let expiresAt = 0;
  return () => {
    if (!cached || now() >= expiresAt) {
      cached = load();
      expiresAt = now() + 30_000;
    }
    return { ...cached };
  };
}

// Launchers still discover afresh; only the informational RPC uses this cache.
export const getAppInfoPaths = createAppInfoPathReader(() => ({
  antigravityAppPath: findInstalledAntigravityAppExecutable(),
  chatgptAppPath: findInstalledCodexAppExecutable().executable,
  opencodeAppPath: findInstalledOpenCodeAppExecutable().executable,
  workbuddyAppPath: findInstalledWorkbuddyAppExecutable().executable
}));
