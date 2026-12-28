import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { systemLoginClient } from "@miwu/core/accounts/direct";

type Workspace = {
  accountId: string; name: string | null; kind: string | null;
  canAccessWithSession: boolean | null; isDeactivated: boolean;
};
type Session = {
  sessionId: string; isActive: boolean; selectedWorkspaceAccountId: string | null; workspaces: Workspace[];
};

function current(result: { activeSessionId?: string; sessions?: Session[] }) {
  const active = result?.sessions?.find(row => row.sessionId === result.activeSessionId && row.isActive);
  if (!active?.sessionId || !Array.isArray(active.workspaces))
    throw Error("No active ChatGPT login in the system directory. Check codex login status.");
  return active;
}

// Experimental Codex API. Only the current system login can change workspace.
// Isolated logins are pinned to a member and workspace by their saved identity.
export async function systemWorkspaces(id?: string, confirm = false) {
  const { command, env, dir } = systemLoginClient("codex");
  const child = spawn(command, ["app-server", "--listen", "stdio://"], {
    env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"]
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 20000);
  const stop = () => child.kill();
  child.on("error", () => {});
  child.stdin.on("error", stop);
  const lines = createInterface({ input: child.stdout });
  const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
  const unavailable = () => Error("Could not verify the system workspace. Check your Codex CLI version and sign-in status.");
  try {
    let session: Session | undefined;
    let seq = 1;
    send({ id: seq, method: "initialize", params: { clientInfo: { name: "miwu", version: "1.0.0" },
      capabilities: { experimentalApi: true } } });
    for await (const line of lines) {
      let message;
      try { message = JSON.parse(line); } catch { throw unavailable(); }
      if (message.method || message.id !== seq) continue;
      if (message.error) throw unavailable();
      const result = message.result;
      if (seq === 1) {
        if (!result?.codexHome || realpathSync(result.codexHome) !== realpathSync(dir)) throw unavailable();
        send({ method: "initialized" });
        send({ id: ++seq, method: "accountSession/list", params: { refreshWorkspaceMetadata: true } });
      } else if (seq === 2) {
        session = current(result);
        const rows = session.workspaces.map(w => ({
          id: w.accountId, name: w.name, kind: w.kind, selected: w.accountId === session!.selectedWorkspaceAccountId,
          available: w.isDeactivated === false && w.canAccessWithSession !== false
        }));
        if (id === undefined) { console.log(JSON.stringify(rows)); return 0; }
        const target = rows.find(row => row.id === id);
        if (!target?.available) throw Error("Workspace unavailable for this login. Check access in Codex.");
        if (target.selected) { console.log("Workspace already active."); return 0; }
        if (!confirm) {
          console.error("Switching the system workspace to", JSON.stringify(target.name || id),
            "may stop loaded threads. Finish active tasks first, then repeat with --confirm.");
          return 1;
        }
        send({ id: ++seq, method: "accountSession/switch",
          params: { sessionId: session.sessionId, accountId: id, allowBrowserLogin: false } });
      } else {
        const selected = current(result);
        if (selected.sessionId !== session?.sessionId || selected.selectedWorkspaceAccountId !== id) throw unavailable();
        console.log("System workspace selected.");
        return 0;
      }
    }
    throw unavailable();
  } finally {
    clearTimeout(timer);
    lines.close();
    child.stdin.end();
    stop();
  }
}
