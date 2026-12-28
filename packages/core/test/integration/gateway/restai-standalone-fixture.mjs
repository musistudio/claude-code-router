import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

// The harness uses Node, the process under test cannot resolve it.
export async function standalone(t, Providers, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), "miwu-standalone-"));
  const file = join(dir, "gateway.json");
  const { beforeStart, ...settings } = options;
  const config = { gateway: { port: 0 }, APIKEY: "test-miwu", Providers, ...settings };
  await beforeStart?.(dir);
  await writeFile(file, JSON.stringify(config), { mode: 0o600 });
  const proc = spawn(process.env.MIWU_RESTAI_BIN, ["--config", file], {
    cwd: dir, env: { PATH: dir, HOME: dir, SystemRoot: process.env.SystemRoot }, stdio: ["ignore", "pipe", "pipe"]
  });
  let log = "";
  proc.stderr.on("data", b => log += b);
  const exit = once(proc, "exit");
  const stop = async () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill();
    const [code] = await exit;
    if (process.platform !== "win32") assert.equal(code, 0, log);
    assert.doesNotMatch(log, /(?:usage|observability) write failed|log cleanup failed/);
  };
  t.after(async () => {
    try { await stop(); } finally { await rm(dir, { recursive: true, force: true }); }
  });
  const lines = createInterface({input: proc.stdout});
  const line = await Promise.race([once(lines, "line").then(([s]) => s), exit.then(() => "")]);
  assert.match(line, /^miwu gateway listening on http:\/\/127\.0\.0\.1:\d+$/, log);
  return { endpoint: line.split(" ").at(-1), dir, stop, proc };
}

// A remote MCP peer so the standalone process and its children never need Node.
export function echoMcp(req, res, rpc, log) {
  log.push({ method: rpc.method, session: req.headers["mcp-session-id"], params: rpc.params });
  if (req.method === "DELETE") return res.writeHead(204).end();
  if (rpc.method === "initialize") res.setHeader("mcp-session-id", "session");
  else if (req.headers["mcp-session-id"] !== "session") return res.writeHead(400).end();
  if (rpc.id == null) return res.writeHead(202).end();
  const result = rpc.method === "tools/list" ? { tools: [{ name: "echo", inputSchema: { type: "object" } }] }
    : rpc.method === "tools/call" ? { content: [{ type: "text", text: "echo " + rpc.params.arguments.value }] }
    : { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "echo", version: "1" } };
  const payload = JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result });
  if (rpc.method === "tools/call") {
    res.writeHead(200, { "content-type": "text/event-stream" }).end("event: message\ndata: " + payload + "\n\n");
  } else res.writeHead(200, { "content-type": "application/json" }).end(payload);
}
