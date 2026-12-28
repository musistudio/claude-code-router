import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { ClientConnection } from "../../contracts/agent-setup";
import { startClientBridge } from "./local-bridge";
import { clientPaths } from "./managed/paths";

const run = promisify(execFile);

// Only look in the install locations for automatic service startup. Do not
// execute profile-supplied commands, PATH entries or shell fragments on save.
export function scienceExecutable(p = clientPaths()) {
  const candidates: string[] = [];
  const name = p.win ? "claude-science.exe" : "claude-science";
  if (p.mac) for (const root of [p.h("Applications"), "/Applications"]) {
    candidates.push(join(root, "Claude Science.app", "Contents", "Resources", "bin", name));
  }
  if (p.win) candidates.push(join(p.local, "Programs", "ClaudeScience", name));
  candidates.push(p.h(".local", "bin", name));
  return candidates.find(file => existsSync(file));
}

async function daemonPid(binary: string) {
  const { stdout } = await run(binary, ["status"], { timeout: 4000, windowsHide: true });
  const status = JSON.parse(stdout);
  if (status.running === false) return undefined;
  if (status.running === true && Number.isSafeInteger(status.pid) && status.pid > 1) return status.pid as number;
  throw new Error("Cannot verify the Claude Science daemon.");
}

type Session = { child: ChildProcess; close: () => void; connection: ClientConnection; binary: string };
let session: Session | undefined;
let pending = Promise.resolve();

function release(current: Session) {
  if (session === current) session = undefined;
  current.close();
  if (current.child.exitCode === null && current.child.signalCode === null && !current.child.killed) current.child.kill();
}

process.once("exit", () => { if (session) release(session); });

// A normal Science window attaches to the shared daemon. Keep the bridge
// and the foreground child together. Never run "stop" against an external PID.
async function update(connection?: ClientConnection, binary?: string) {
  if (!connection) {
    if (session) release(session);
    return;
  }
  if (!binary) throw new Error("Install Claude Science in its standard location first.");
  const pid = await daemonPid(binary);
  if (session) {
    if (session.binary !== binary || session.child.pid !== pid) throw new Error("Claude Science daemon ownership changed.");
    Object.assign(session.connection, connection);
    return;
  }
  if (pid) throw new Error("Quit the existing Claude Science daemon before applying global settings.");
  const config = { ...connection, agent: "claude-science" as const, home: clientPaths().home };
  const bridge = await startClientBridge(config);
  const child = spawn(binary, ["serve", "--no-browser"], {
    env: { ...process.env, ...bridge.env }, stdio: "ignore", windowsHide: true
  });
  const current = { child, close: bridge.close, connection: config, binary };
  session = current;
  child.once("error", () => release(current));
  child.once("exit", () => release(current));
  child.unref();
  bridge.unref();
  try {
    const deadline = Date.now() + 10000;
    while (session === current && Date.now() < deadline) {
      await sleep(200);
      const owner = await daemonPid(binary);
      if (owner && owner === child.pid && session === current) return;
      if (owner) break;
    }
    throw new Error("Could not verify the Claude Science daemon started by miwu.");
  } catch (error) {
    release(current);
    throw error;
  }
}

export function syncScienceDaemon(connection?: ClientConnection, binary = connection && scienceExecutable()) {
  const task = pending.then(() => update(connection, binary));
  pending = task.catch(() => {});
  return task;
}
