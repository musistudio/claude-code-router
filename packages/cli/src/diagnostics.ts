import { setTimeout as delay } from "node:timers/promises";
import type { GatewayStatus, RequestLogEntry, RequestLogListFilter, RequestLogPage } from "@miwu/core/contracts/app";
import { findCliBridge } from "@miwu/core/runtime/cli-bridge";
import type { pluginService } from "@miwu/core/plugins/service";
import { CliError, diagnostic } from "./cli-error";
import { parseCommand } from "./command-spec";
import { invoke, loadSettings, owner } from "./management-client";
import { redact } from "./inputs";
import { watchFinished } from "./plugin-watch";

type Status = ReturnType<typeof pluginService.getStatus>;

export async function doctor(args: string[]) {
  parseCommand("doctor", args);
  const issues: { kind: string; message: string }[] = [];
  const host = owner();
  let state: string = "offline";
  let plugins: Status = [];
  let configRevision: string | undefined;
  try {
    const config = await loadSettings();
    configRevision = config.configRevision;
    if (host !== "offline") {
      const gateway = await invoke("getGatewayStatus") as GatewayStatus;
      state = gateway.state;
      if (state === "error") issues.push({ kind: "gateway", message: gateway.lastError || "Gateway error" });
      plugins = await invoke("getPluginStatus") as Status;
      for (const p of plugins) {
        if (p.state === "failed" || p.state === "unavailable") issues.push({ kind: "plugin", message: p.id + " " + p.state });
      }
    }
  } catch (error) {
    issues.push({ kind: "management", message: diagnostic(error).error });
  }
  const connected = host !== "offline" && !issues.some(issue => issue.kind === "management");
  return { ok: !issues.length, owner: host, configRevision, node: process.versions.node,
    gateway: { state, ready: state === "running" }, plugins: plugins.map(({ id, state }) => ({ id, state })),
    capabilities: { pluginDebug: true, pluginTest: true, browserDebug: connected && host === "desktop",
      runtime: connected, desktop: connected && host === "desktop", batch: !!configRevision }, issues };
}

export async function waitCommand(action: string, args: string[]) {
  if (!["gateway", "plugin"].includes(action)) throw Error("Use wait gateway or wait plugin.");
  const { options, values: [id] } = parseCommand("wait " + action, args);
  const target = options.get("--state") ?? (id ? "loaded" : "running");
  const timeout = Number(options.get("--timeout"));
  const signal = AbortSignal.timeout(timeout);
  const start = Date.now();
  let state = "offline";
  let lastError: string | undefined;
  do {
    try {
      // The owner can appear or change while waiting. Never replay a write.
      const bridge = findCliBridge();
      lastError = undefined;
      if (!bridge) state = "offline";
      else if (id) state = (await bridge.call("getPluginStatus", [], signal) as Status).find(p => p.id === id)?.state ?? "not-loaded";
      else {
        const status = await bridge.call("getGatewayStatus", [], signal) as GatewayStatus;
        state = status.state;
        lastError = status.lastError;
      }
      if (state === target) return { ok: true, owner: bridge?.host ?? "offline", id, state, elapsedMs: Date.now() - start };
    } catch (error) {
      if (signal.aborted) break;
      state = "unreachable";
      lastError = diagnostic(error).error;
    }
    await delay(Number(options.get("--interval")), undefined, { signal }).catch(() => {});
  } while (!signal.aborted);
  throw new CliError("TIMEOUT", "Timed out waiting for " + (id ?? action) + " to become " + target + ".", { state, lastError, timeout });
}

export function logSummary(row: RequestLogEntry) {
  const { id, requestId, createdAt, statusCode, ok, provider, model, requestedModel, resolvedModel,
    durationMs, inputTokens, outputTokens, costUsd, routeAttemptCount, routeHopCount } = row;
  return { id, requestId, createdAt, statusCode, ok, provider, model, requestedModel, resolvedModel,
    durationMs, inputTokens, outputTokens, costUsd, routeAttemptCount, routeHopCount };
}

export async function readLogs(filter: RequestLogListFilter, signal?: AbortSignal) {
  const page = await invoke("getRequestLogs", [filter], false, signal) as RequestLogPage;
  if (filter.afterId !== undefined && page.latestId === undefined) throw Error("Update the running host for cursor-based logs.");
  return page;
}

export async function logsCommand(action: string, args: string[]) {
  if (!["list", "tail"].includes(action)) throw Error("Use logs list or logs tail.");
  const { options } = parseCommand("logs " + action, args);
  const limit = Number(options.get("--limit"));
  const filter: RequestLogListFilter = { provider: options.get("--provider"), model: options.get("--model"),
    status: options.get("--status") as RequestLogListFilter["status"], query: options.get("--query") };
  if (action === "list") {
    const page = await readLogs({ ...filter, page: Number(options.get("--page")), pageSize: limit });
    return { page: page.page, total: page.total, items: page.items.map(logSummary) };
  }
  const timeout = Number(options.get("--timeout"));
  const deadline = Date.now() + timeout;
  const signal = AbortSignal.timeout(timeout);
  const read = (filter: RequestLogListFilter) => readLogs(filter, signal).catch(error => {
    if (signal.aborted) throw new CliError("TIMEOUT", "Log tail timed out.", { count, cursor });
    throw error;
  });
  let count = 0;
  let cursor = Number(options.get("--after") ?? 0);
  if (!options.has("--after")) cursor = (await read({ afterId: 0, pageSize: 1 })).latestId!;
  while (count < limit && Date.now() < deadline) {
    const page = await read({ ...filter, afterId: cursor, pageSize: Math.min(limit - count, 100) });
    if (page.latestId! < cursor) throw new CliError("CURSOR_RESET", "Log cursor is ahead of the store. Check retention and restart tail.");
    for (const row of page.items) {
      process.stdout.write(JSON.stringify(redact(logSummary(row))) + "\n");
      cursor = row.id;
      count++;
    }
    if (!page.items.length) {
      cursor = page.latestId!;
      await delay(Math.max(0, Math.min(Number(options.get("--interval")), deadline - Date.now())));
    }
  }
  if (count < limit) throw new CliError("TIMEOUT", "Log tail timed out.", { count, cursor });
  return watchFinished;
}
