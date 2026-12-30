import { closeSync, fstatSync, openSync, readSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentAnalysisSnapshot } from "../contracts/app";
import { shortTitle } from "./session-outline";

// Read only a bounded tail. Agent files can be large or mid-write.
function visitTail(file: string, bytes: number, visit: (row: Record<string, unknown>) => void) {
  try {
    const fd = openSync(file, "r");
    try {
      const size = fstatSync(fd).size;
      const buffer = Buffer.alloc(Math.min(size, bytes));
      const length = readSync(fd, buffer, 0, buffer.length, size - buffer.length);
      for (const line of buffer.toString("utf8", 0, length).split("\n")) {
        if (!line || line.length > 16384) continue;
        try {
          const row = JSON.parse(line);
          if (row && typeof row === "object") visit(row);
        } catch { /* Partial record. */ }
      }
    } finally {
      closeSync(fd);
    }
  } catch { /* Local agent history is optional. */ }
}

export function withLocalSessionTitles(snapshot: AgentAnalysisSnapshot): AgentAnalysisSnapshot {
  const codex = new Map<string, string>();
  const claude = new Map<string, string>();
  const sessions = snapshot.sessions;
  if (sessions.some(row => row.agent === "codex")) {
    visitTail(join(process.env.CODEX_HOME || join(homedir(), ".codex"), "session_index.jsonl"), 2 ** 20, row => {
      const title = shortTitle(row.thread_name);
      if (typeof row.id === "string" && title) codex.set(row.id, title);
    });
  }
  const ids = new Set(sessions.filter(row => row.agent === "claude-code").map(row => row.id));
  if (ids.size) {
    const root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
    try {
      for (const project of readdirSync(root, { withFileTypes: true })) {
        if (!project.isDirectory()) continue;
        const dir = join(root, project.name);
        for (const file of readdirSync(dir, { withFileTypes: true })) {
          if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
          const id = file.name.slice(0, -6);
          if (!ids.has(id)) continue;
          let custom: string | undefined;
          let generated: string | undefined;
          visitTail(join(dir, file.name), 65536, row => {
            if (row.sessionId && row.sessionId !== id) return;
            custom = shortTitle(row.customTitle) || custom;
            generated = shortTitle(row.aiTitle) || generated;
          });
          const title = custom || generated;
          if (title) claude.set(id, title);
          ids.delete(id);
        }
        if (!ids.size) break;
      }
    } catch { /* No accessible Claude projects. */ }
  }
  if (!claude.size && !codex.size) return snapshot;
  function label(row: typeof sessions[number]) {
    const title = row.agent === "codex" ? codex.get(row.id) : row.agent === "claude-code" ? claude.get(row.id) : undefined;
    return title ? { ...row, title } : row;
  }
  const detail = snapshot.selectedSession;
  return {
    ...snapshot, sessions: sessions.map(label),
    ...(detail ? { selectedSession: { ...detail, session: label(detail.session) } } : {})
  };
}
