import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import type { GatewayStatus, RequestLogEntry } from "@miwu/core/contracts/app";
import { CliError } from "./cli-error";
import { parseCommand } from "./command-spec";
import { logSummary, readLogs } from "./diagnostics";
import { readObject } from "./inputs";
import { invoke, loadSettings } from "./management-client";

const marker = "x-miwu-cli-probe";

async function trace(afterId: number, probe: string, signal: AbortSignal) {
  for (let i = 0; i < 8; i++) {
    const page = await readLogs({ afterId, pageSize: 100 }, signal);
    const row = page.items.find(item => item.requestHeaders?.[marker] === probe);
    if (row) {
      const detail = await invoke("getRequestLogDetail", [{ id: row.id }], false, signal) as RequestLogEntry | undefined;
      const route = detail?.requestId === row.requestId ? detail?.routeTrace : undefined;
      return { matched: true, ...logSummary(row), selection: route?.selection, complete: route?.complete,
        hops: route?.hops.map(({ seq, name, phase, kind, status, durationMs }) => ({ seq, name, phase, kind, status, durationMs })) };
    }
    afterId = page.items.at(-1)?.id ?? afterId;
    await delay(200, undefined, { signal });
  }
  return { matched: false, reason: "No matching log. Check sampling, retention and header capture." };
}

// Never follow redirects, use a proxy or send a saved gateway key to an
// externally managed endpoint. Never retry a potentially billable request.
export async function gatewayRequest(args: string[]) {
  const { options } = parseCommand("request", args);
  const path = options.get("--path") ?? "/v1/chat/completions";
  const prompt = options.get("--prompt");
  if (!prompt && !options.has("--body")) throw Error("Supply --body or --model and --prompt.");
  const body: Record<string, unknown> = prompt ? path === "/v1/responses" ? { input: prompt } :
    { messages: [{ role: "user", content: prompt }], ...(path === "/v1/messages" ? { max_tokens: 256 } : {}) }
    : readObject(options.get("--body")!);
  if (options.has("--model")) body.model = options.get("--model");
  if (typeof body.model !== "string" || !body.model.trim() || (body.stream !== undefined && body.stream !== false)) {
    throw Error("Supply a model and use non-streaming JSON.");
  }
  const signal = AbortSignal.timeout(Number(options.get("--timeout")));
  const gateway = await invoke("getGatewayStatus", [], false, signal) as GatewayStatus;
  if (gateway.state !== "running" || gateway.gatewayManagedExternally) throw new CliError("RUNTIME_UNAVAILABLE", "Requires a running local miwu gateway.");
  const url = new URL(gateway.endpoint);
  const config = await loadSettings(signal);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || Number(url.port || 80) !== config.gateway.port) {
    throw Error("Only the configured loopback gateway is supported.");
  }
  const key = config.APIKEYS.find(item => item.id === options.get("--key-id"));
  if (!key?.key) throw new CliError("RESOURCE_NOT_FOUND", "Unknown gateway key ID. See key list.");
  const probe = randomUUID();
  const afterId = options.has("--trace") ? (await readLogs({ afterId: 0, pageSize: 1 }, signal)).latestId : undefined;
  const start = Date.now();
  const response = await new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const req = request({ host: url.hostname === "[::1]" ? "::1" : "127.0.0.1", port: config.gateway.port, path,
      method: "POST", agent: false, signal, headers: {
        "content-type": "application/json", authorization: "Bearer " + key.key,
        ...(path === "/v1/messages" ? { "anthropic-version": "2023-06-01" } : {}),
        ...(afterId !== undefined ? { [marker]: probe } : {})
      } }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 1024 * 1024) res.destroy(Error("Gateway response exceeds 1 MiB."));
        else chunks.push(chunk);
      });
      res.once("error", reject);
      res.once("end", () => {
        try { resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }); }
        catch { reject(new CliError("INVALID_RESPONSE", "Expected a JSON gateway response.", { status: res.statusCode })); }
      });
    });
    req.once("error", error => reject(signal.aborted ? new CliError("TIMEOUT", "Request timed out. Check logs before retrying.") : error));
    req.end(JSON.stringify({ ...body, stream: false }));
  });
  const durationMs = Date.now() - start;
  const ok = response.status >= 200 && response.status < 300;
  if (!ok) process.exitCode = 1;
  return { ok, durationMs, ...response, trace: afterId === undefined ? undefined :
    await trace(afterId, probe, signal).catch(() => ({ matched: false, reason: "Log lookup failed." })) };
}
