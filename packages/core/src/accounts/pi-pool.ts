import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DATADIR } from "@miwu/core/config/constants";
import { fetchWithAccountProxy } from "@miwu/core/proxy/system-proxy-fetch";
import { systemClient } from "./direct";
import { findGroup, projectGroup } from "./groups";
import { withCodexPool } from "./codex-pool";
import { withSessionProxy } from "./session-proxy";

export function poolModel(value?: string) {
  if (!value || !/^[A-Za-z0-9][\w.-]{0,127}$/.test(value)) throw Error("pool_model_required");
  return value;
}

// Pi can consume the Responses transport directly. Its provider receives
// only the local capability; it never reads the user's Codex auth file.
export async function runPiPool(args: string[], ref: string | undefined, model: string | undefined,
  run: (plan: { command: string; args: string[] }, env: NodeJS.ProcessEnv) => Promise<number>,
  fetchProxy = fetchWithAccountProxy) {
  const group = ref ? findGroup(ref) : projectGroup("pi");
  if (!group) throw Error("group_missing");
  const id = poolModel(model);
  for (const arg of args) {
    if (arg === "--") break;
    if (/^--(?:agent-dir|model|models|provider|api-key)(?:=|$)/.test(arg)) throw Error("route_conflict · " + arg.split("=")[0]);
  }
  const { command, env } = systemClient("pi");
  return withCodexPool(async () => undefined, async (_, local, auxiliary, baseUrl) => {
    const dir = mkdtempSync(path.join(tmpdir(), "miwu-pi-"));
    try {
      const sessions = path.join(DATADIR, "pi-pool", group.id, "sessions");
      mkdirSync(sessions, { recursive: true, mode: 0o700 });
      const provider = { api: "openai-responses", baseUrl, apiKey: "$MIWU_CODEX_POOL_KEY", authHeader: true,
        models: [{ id, name: id }] };
      writeFileSync(path.join(dir, "models.json"), JSON.stringify({ providers: { miwu_pool: provider } }), { mode: 0o600 });
      return await withSessionProxy(auxiliary, proxy => run({
        command, args: ["--provider", "miwu_pool", "--model", id, ...args]
      }, { ...env, ...proxy, ...local, PI_CODING_AGENT_DIR: dir, PI_CODING_AGENT_SESSION_DIR: sessions }), "drain");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, fetchProxy, { groupId: group.id, agent: "pi", model: id });
}
