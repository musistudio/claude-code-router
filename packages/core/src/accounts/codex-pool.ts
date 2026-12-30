import { clientExtensionHeaders } from "@miwu/core/gateway/http/agent-headers";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { codexAccountBase } from "@miwu/core/contracts/account-scheduler";
import { poolClient } from "@miwu/core/contracts/account-pools";
import { prepareCodexResponseBody } from "@miwu/core/plugins/built-ins/account-scheduler/codex-account";
import { fetchWithAccountProxy } from "@miwu/core/proxy/system-proxy-fetch";
import { digest } from "@miwu/core/plugins/built-ins/account-scheduler/strategies";
import { PoolSession, type PoolLogin, type PoolResolver, type PoolOptions } from "./pool-session";
import { relayCodexStream } from "./codex-pool-stream";
import { autoSwitchGeneration } from "./state";

const maxBody = 64 * 1024 * 1024;
const providerKey = "MIWU_CODEX_POOL_KEY";

type Owner = {
  subject: string;
  foreign: Set<string>;
  reconnect?: { turn: string; calls: Set<string>; expires: number };
};

function turnId(input: unknown) {
  if (!Array.isArray(input)) return digest(input);
  const users = input.filter(item => item?.role === "user");
  const user = users.at(-1);
  return digest(users.length, user?.id, user?.content ?? user);
}

// Retain only hashes of foreign reasoning. Once a task has crossed accounts,
// the new account can still consume its own newly generated reasoning items.
function portableInput(input: unknown, foreign: Set<string>, changed: boolean) {
  if (!Array.isArray(input) || (!changed && !foreign.size)) return input;
  return input.filter(item => {
    if (item?.type !== "reasoning" || !item.encrypted_content) return true;
    const key = digest(item.encrypted_content);
    if (changed) foreign.add(key);
    return !foreign.has(key);
  });
}

function fail(res: ServerResponse, code: number, message: string) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify({ error: { message } }));
}

async function jsonBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBody) throw Error();
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!body || Array.isArray(body) || typeof body !== "object") throw Error();
  return body as Record<string, unknown>;
}

function upstreamHeaders(req: IncomingMessage, login: PoolLogin) {
  const headers = clientExtensionHeaders(req.headers, true, "openai_responses");
  // Neither account routing nor opaque server state may move between logins.
  for (const key of ["openai-organization", "openai-project", "x-codex-turn-state"]) delete headers[key];
  headers.authorization = "Bearer " + login.token;
  headers["content-type"] = "application/json";
  if (login.auth) {
    headers["chatgpt-account-id"] = login.auth.workspace;
    if (login.auth.fedramp) headers["x-openai-fedramp"] = "true";
    if (headers["session-id"]) headers.session_id = headers["session-id"];
  }
  return headers;
}

// A Codex provider speaks HTTP Responses with a full input per request. Keeping
// the TUI and tool loop in the same process lets a live stream finish on its
// original route while later requests take a new snapshot.
export async function withCodexPool<T>(resolve: PoolResolver,
  run: (args: string[], env: Record<string, string>, auxiliary: PoolResolver, base: string) => Promise<T>,
  fetchProxy = fetchWithAccountProxy, options: PoolOptions = {}) {
  const key = randomBytes(32).toString("hex");
  const expected = Buffer.from("Bearer " + key);
  const owners = new Map<string, Owner>();
  const active = new Set<AbortController>();
  const session = new PoolSession(resolve, fetchProxy, options);
  const canReconnect = poolClient(options.agent ?? "codex")?.reconnect === true;

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const supplied = Buffer.from(req.headers.authorization ?? "");
    if (req.headers.origin || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      return fail(res, 401, "Unauthorized");
    const path = req.url;
    if (req.method !== "POST" || (path !== "/v1/responses" && path !== "/v1/responses/compact"))
      return fail(res, 404, "Unknown pool route");
    if (req.headers["content-encoding"] || Number(req.headers["content-length"]) > maxBody)
      return fail(res, 400, "Expected an uncompressed Responses request");
    const body = await jsonBody(req).catch(() => undefined);
    if (!body) return fail(res, 400, "Invalid Responses request");
    if (options.model && body.model !== options.model) return fail(res, 403, "Model outside this launch");
    const controller = new AbortController();
    const { signal } = controller;
    active.add(controller);
    res.once("close", () => controller.abort());
    let login: PoolLogin | undefined;
    try {
      const thread = String(req.headers["thread-id"] ?? req.headers["session-id"] ?? req.headers.session_id ?? "");
      const referenced = !!(body.previous_response_id || body.conversation);
      const binding = await session.bind(thread, !referenced && path === "/v1/responses");
      const owner = owners.get(thread);
      const original = owner?.subject ?? binding.baseline;
      const turn = turnId(body.input);
      const reconnect = owner?.reconnect?.turn === turn ? owner.reconnect : undefined;
      if (reconnect && reconnect.expires <= Date.now())
        return fail(res, 409, "Reconnect expired. Check the last tool results before continuing");
      if (reconnect?.calls.size) {
        const results = new Set(Array.isArray(body.input) ? body.input.filter(item =>
          item?.type === "function_call_output" || item?.type === "custom_tool_call_output").map(item => item.call_id) : []);
        if ([...reconnect.calls].some(id => !results.has(id)))
          return fail(res, 409, "Cannot resume without the completed tool results");
      }
      const generation = !reconnect && !referenced ? autoSwitchGeneration("codex") : undefined;
      const tried = new Set<string>();
      const refreshed = new Set<string>();
      const foreign = new Set(owner?.foreign);
      for (;;) {
        if (signal.aborted) return;
        login ??= await session.acquire(binding);
        if (signal.aborted) return;
        const currentLogin = login;
        const changed = original !== login.subject;
        if (changed && referenced) return fail(res, 409, "Cannot transfer a server-side response across accounts");
        const payload = { ...body, input: portableInput(body.input, foreign, changed) };
        if (login.auth && path === "/v1/responses") prepareCodexResponseBody(payload);
        const url = (login.auth ? codexAccountBase : "https://api.openai.com/v1") + path.slice(3);
        const upstream = await fetchProxy(url, {
          method: "POST", headers: upstreamHeaders(req, login), body: JSON.stringify(payload), redirect: "error", signal
        }, login.url);
        const subject = login.subject;
        if (upstream.status === 401 && login.auth && !refreshed.has(subject) && binding.member.subject === subject) {
          refreshed.add(subject);
          const next = await session.acquire(binding, login.token).catch(() => undefined);
          if (next && next.subject === subject) {
            login.release();
            login = next;
            await upstream.body?.cancel();
            continue;
          }
          next?.release();
          session.event(binding.member, "reauth");
        }
        tried.add(subject);
        const recover = async (started: boolean) => {
          if (!generation || !currentLogin.auth || tried.size >= 3 || (started && (!canReconnect || !thread))) return;
          return await session.recover(binding, subject, generation, signal, tried).catch(() => false) || undefined;
        };
        if (upstream.status === 429 && await recover(false)) {
          await upstream.body?.cancel();
          login.release();
          login = undefined;
          continue;
        }
        const headers: Record<string, string> = { "cache-control": "no-store" };
        for (const name of ["content-type", "retry-after", "x-request-id"]) {
          const value = upstream.headers.get(name);
          if (value) headers[name] = value;
        }
        const current: Owner = { subject, foreign };
        const start = () => {
          if (upstream.ok) owners.set(thread, current);
          res.writeHead(upstream.status, headers);
        };
        if (canReconnect && generation && upstream.ok && upstream.body && path === "/v1/responses" &&
            session.hasAlternative(binding, tried) &&
            headers["content-type"]?.toLowerCase().startsWith("text/event-stream")) {
          const result = await relayCodexStream(upstream.body, res, signal, start,
            () => recover(res.headersSent));
          if (result?.retry) {
            login.release();
            login = undefined;
            continue;
          }
          if (result?.reconnect) {
            current.reconnect = { calls: result.reconnect, turn, expires: Date.now() + 120000 };
            session.event(binding.member, "reconnect");
          }
          return;
        }
        start();
        if (!upstream.body) { res.end(); return; }
        await pipeline(Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]), res);
        return;
      }
    } finally {
      login?.release();
      active.delete(controller);
      controller.abort();
    }
  }

  const server = createServer({ headersTimeout: 10000 }, (req, res) => {
    void handle(req, res).catch(error => {
      const reauth = error instanceof Error && error.message === "reauth";
      fail(res, reauth ? 401 : 503, reauth ? "Reauthorize the pool account" : "Account group, login or proxy unavailable");
    });
  });
  server.maxConnections = 64;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await session.open();
    const address = server.address();
    if (!address || typeof address === "string") throw Error("proxy_listener_failed");
    const base = "http://127.0.0.1:" + address.port + "/v1";
    // Never persist a provider, its key or an account token in config.toml.
    const provider = `model_providers.miwu_pool={name="miwu Pool",base_url="${base}",env_key="${providerKey}",wire_api="responses",requires_openai_auth=false,supports_websockets=false}`;
    return await run(["-c", 'cli_auth_credentials_store="ephemeral"', "-c", 'model_provider="miwu_pool"', "-c", provider],
      { [providerKey]: key }, () => session.auxiliary(), base);
  } finally {
    session.close();
    server.close();
    for (const controller of active) controller.abort();
    server.closeAllConnections();
  }
}
