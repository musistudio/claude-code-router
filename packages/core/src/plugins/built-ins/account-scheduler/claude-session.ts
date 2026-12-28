import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { account, cli, saveFile } from "@miwu/core/accounts/account-home";
import { checkClaude, claudeStatus, recordWindows } from "./claude-account";
import { InvalidMessages, prepareMessages } from "./claude-messages";
import { ClaudeReply } from "./claude-reply";

type Plan = ReturnType<typeof cli> & { id: string };
type Input = ReturnType<typeof prepareMessages>;

class ClaudeFailure extends Error {
  constructor(readonly status: number) { super("Claude request failed"); }
}

async function runWorker(plan: Plan, dir: string, input: Input, reply: ClaudeReply, signal: AbortSignal) {
  signal.throwIfAborted();
  const child = spawn(plan.command, input.args, {
    cwd: dir, env: { ...plan.env, ENABLE_TOOL_SEARCH: "false" },
    stdio: ["pipe", "pipe", "ignore"], windowsHide: true
  });
  const exit = new Promise<number | null>(resolve => {
    child.once("error", () => resolve(null));
    child.once("close", code => resolve(code));
  });
  let killTimer: NodeJS.Timeout | undefined;
  let drainTimer: NodeJS.Timeout | undefined;
  function stop() {
    if (killTimer || child.exitCode !== null || child.signalCode !== null) return;
    child.kill();
    killTimer = setTimeout(() => child.kill("SIGKILL"), 3000).unref();
  }
  signal.addEventListener("abort", stop, { once: true });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  child.stdin.on("error", () => {}); // Missing final result is a hard failure.
  // Closing stdin denies any permission prompt. Even the inert MCP helper
  // cannot execute a tool. Approval belongs only to the native foreground.
  child.stdin.end(input.input);
  let result: Record<string, unknown> | undefined;
  let reset: number | undefined;
  let limit = false;
  try {
    for await (const line of lines) {
      signal.throwIfAborted();
      if (!line.trim()) continue;
      const data = JSON.parse(line);
      if (data.parent_tool_use_id || result) continue;
      if (data.type === "rate_limit_event" && isRecord(data.rate_limit_info)) {
        reset = recordWindows(plan.id, data.rate_limit_info) ?? reset;
      } else if (data.type === "stream_event" && isRecord(data.event)) {
        await reply.event(data.event);
      } else if (data.type === "assistant") {
        limit = data.error === "rate_limit" || data.api_error_status === 429;
      } else if (data.type === "result") {
        result = data;
        drainTimer = setTimeout(stop, 10000).unref();
      }
    }
    const code = await exit;
    signal.throwIfAborted();
    if (!result || code === null) throw new ClaudeFailure(502);
    const status = result.api_error_status;
    if (status === 429 || (result.is_error === true && (!status || status === 0) &&
        (limit || result.error === "rate_limit" || result.api_error_code === "rate_limit_error"))) {
      saveFile(plan.id, "failure.json", { time: Date.now(), error: "rate_limit", retryAt: reset });
      return 429;
    }
    if (status === 401 || result.error === "authentication_failed") {
      saveFile(plan.id, "failure.json", { time: Date.now(), error: "authentication_failed" });
      return 401;
    }
    // --max-turns 1 ends a tool turn before another model call can start.
    if (!(reply.toolTurn && result.subtype === "error_max_turns") &&
        (code !== 0 || result.is_error || result.subtype !== "success"))
      throw new ClaudeFailure(status === 403 || status === 400 ? status : 502);

    return 200;
  } finally {
    signal.removeEventListener("abort", stop);
    lines.close();
    clearTimeout(drainTimer);
    stop();
    await exit;
    clearTimeout(killTimer);
  }
}

// One scheduler lease, one official CLI invocation. The caller owns account
// selection, cancellation, attempt budgets and the visibility of the reply.
export async function dispatchClaude(id: string, body: Record<string, unknown>, signal: AbortSignal, markSent: () => void) {
  signal.throwIfAborted();
  const entry = account(id);
  if (entry.vendor !== "claude-code" || !await checkClaude(entry)) throw Error("Claude login unavailable");
  const plan = { ...cli("claude-code", id), id };
  signal.throwIfAborted();
  const dir = mkdtempSync(path.join(tmpdir(), "miwu-claude-call-"));
  let input: Input;
  try {
    input = prepareMessages(body, dir);
    markSent();
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    if (error instanceof InvalidMessages)
      return Response.json({ error: { type: "invalid_request_error", message: "Unsupported Claude Code request or tool history." } }, { status: 400 });
    throw error;
  }
  const cancel = new AbortController();
  const stop = AbortSignal.any([signal, cancel.signal]);
  return new Promise<Response>((resolve, reject) => {
    const reply = new ClaudeReply(resolve, body.stream === true, input.aliases, cancel);
    const abort = () => { reply.abort(); reject(stop.reason); };
    stop.addEventListener("abort", abort, { once: true });
    void runWorker(plan, dir, input, reply, stop).then(async status => {
      if (status === 200) await reply.finish();
      else await reply.fail(status, Date.parse(claudeStatus(id).retryAt ?? "") || undefined);
    }).catch(async error => {
      if (!stop.aborted) await reply.fail(error instanceof ClaudeFailure ? error.status : 502);
    }).finally(() => {
      stop.removeEventListener("abort", abort);
      rmSync(dir, { recursive: true, force: true });
    }).catch(reject);
  });
}
