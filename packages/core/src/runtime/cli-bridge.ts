import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import path from "node:path";
import { CONFIGDIR } from "@miwu/core/config/constants";
import { isManagementMethod, type CliHandler } from "@miwu/core/contracts/management";

type Host = "desktop" | "service";
type Endpoint = { pid: number; socketPath: string; token: string };
const stateFile = (host: Host) => path.join(CONFIGDIR, host + "-cli.json");
const maxBytes = 8 * 1024 * 1024;

function readEndpoint(host: Host): Endpoint | undefined {
  let raw: string;
  try { raw = readFileSync(stateFile(host), "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const endpoint = JSON.parse(raw) as Endpoint;
  if (!Number.isSafeInteger(endpoint.pid) || endpoint.pid <= 0 || !endpoint.socketPath || !endpoint.token) {
    throw new Error("Invalid miwu CLI endpoint. Restart " + host + ".");
  }
  try { process.kill(endpoint.pid, 0); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    throw error;
  }
  return endpoint;
}

// No TCP listener. Use a short private directory to fit macOS sockaddr_un,
// and an unguessable named pipe on Windows. Never export this file in backups.
export async function startCliBridge(host: Host, handle: CliHandler): Promise<() => void> {
  mkdirSync(CONFIGDIR, { recursive: true, mode: 0o700 });
  const dir = process.platform === "win32" ? undefined : mkdtempSync("/tmp/miwu-");
  const socketPath = dir ? path.join(dir, "cli.sock") : "\\\\.\\pipe\\miwu-" + randomBytes(24).toString("hex");
  const token = randomBytes(32).toString("hex");
  const server = createServer({ requestTimeout: 15_000 }, async (req, res) => {
    if (req.method !== "POST" || req.url !== "/" || req.headers.authorization !== "Bearer " + token) {
      res.writeHead(403).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBytes) throw new Error("CLI request exceeds 8 MiB.");
        chunks.push(chunk);
      }
      const { method, args } = JSON.parse(Buffer.concat(chunks).toString());
      if (typeof method !== "string" || !Array.isArray(args) ||
          !(isManagementMethod(method) || (host === "desktop" && method === "pluginBrowserDebug") || method === "commitBatch" || method === "getConfig" || method === "saveConfig" || method === "saveApiKeys" || method === "recipe")) {
        throw new Error("Unknown CLI operation.");
      }
      const value = await handle(method, args);
      res.end(JSON.stringify({ ok: true, value }));
    } catch (error) {
      res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : "CLI operation failed." }));
    }
  });
  const close = () => {
    try { if (readEndpoint(host)?.token === token) unlinkSync(stateFile(host)); } catch { /* Already removed. */ }
    server.close(() => {
      if (dir) try { rmdirSync(dir); } catch { /* Only remove an empty private directory. */ }
    });
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, resolve);
    });
    const temp = stateFile(host) + "." + randomBytes(8).toString("hex");
    writeFileSync(temp, JSON.stringify({ pid: process.pid, socketPath, token }), { flag: "wx", mode: 0o600 });
    renameSync(temp, stateFile(host));
    return close;
  } catch (error) {
    close();
    throw error;
  }
}

export function findCliBridge(): { host: Host; call: (...args: [...Parameters<CliHandler>, signal?: AbortSignal]) => Promise<unknown> } | undefined {
  for (const host of ["desktop", "service"] as const) {
    const endpoint = readEndpoint(host);
    if (!endpoint) continue;
    return {
      host,
      call: (method, args, signal) => new Promise((resolve, reject) => {
        const body = JSON.stringify({ method, args });
        if (Buffer.byteLength(body) > maxBytes) throw new Error("CLI request exceeds 8 MiB.");
        const req = request({
          signal, socketPath: endpoint.socketPath, method: "POST", agent: false,
          headers: { authorization: "Bearer " + endpoint.token, "content-type": "application/json" }
        }, res => {
          const chunks: Buffer[] = [];
          res.on("data", chunk => chunks.push(chunk));
          res.once("error", reject);
          res.once("end", () => {
            try {
              const result = JSON.parse(Buffer.concat(chunks).toString());
              if (result.ok) resolve(result.value);
              else reject(new Error(result.error));
            } catch { reject(new Error("Invalid miwu " + host + " response.")); }
          });
        });
        // Never replay a failed write locally. The host may already have committed it.
        req.setTimeout(180_000, () => req.destroy(new Error("Request timed out. Check current state before retrying.")));
        req.once("error", reject);
        req.end(body);
      })
    };
  }
}
