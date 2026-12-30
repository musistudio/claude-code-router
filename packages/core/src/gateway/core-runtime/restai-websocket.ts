import { applyAccountProxy } from "./restai-account-proxy";
import { profilePool } from "@miwu/core/accounts/groups";
import { attachObservation, logApiKeyName, nativeObservations, routeCaptures, routeSelection } from "./restai-observation";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import type { ApiKeyConfig, AppConfig, ProfileGatewayRequest, RequestRouteSelection } from "@miwu/core/contracts/app";
import { effectiveProviderModelSupportsDeferredTools } from "@miwu/core/contracts/app";
import { prepareHostedTools } from "../features/hosted-tools";
import type { ServerToolPlan } from "../features/server-tools";
import { SocketToolTurn } from "./restai-socket-tools";
import { prepareToolSearch, type ToolSearchPlan } from "../features/tool-search";
import { catalogClient } from "@miwu/core/contracts/agent-catalog";
import { profileConnections } from "@miwu/core/profiles/connection-status";
import { resolveApiKeyFromHeaders, reserveApiKeyUsage } from "../auth/api-key-authorizer";
import { estimateLimitUsage } from "@miwu/core/gateway/limits/window-limiter";
import { streamLimit } from "@miwu/core/plugins/built-ins/account-scheduler/outcome";
import type { Lease } from "@miwu/core/plugins/built-ins/account-scheduler";
import { isModelAllowedForProfile, profileForApiKey } from "@miwu/core/profiles/model-allowlist";
import { recordGatewayUsageCapture } from "@miwu/core/usage/store";
import { toCoreGatewayProviders } from "@miwu/core/providers/runtime-topology";
import type { MiwuPlugin } from "../miwu-plugin";
import { prepareUpstreamCredentialAttempt } from "../upstream/executor";
import { isRecord } from "../internal/value";
import { forwardHeaders, inferGatewayClient, stripLocalGatewayAuthHeaders } from "../http/io";
import { shouldServeGatewayRequest } from "./supervisor";
import { GatewayHookError, hookContext } from "./restai-lifecycle";
import { socketKey, type RestaiDispatch } from "./restai";

type Json = Record<string, unknown>;
type TurnObservation = { observed?: ProfileGatewayRequest; selection?: RequestRouteSelection };
type Runtime = { config: AppConfig; dispatch: RestaiDispatch; token: string; router: MiwuPlugin };
const path = "/v1/responses";
const maxPayload = 8 * 1024 * 1024;

function reject(socket: Duplex, code: number) {
  if (!socket.destroyed) socket.end("HTTP/1.1 " + code + " Upgrade Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
}

function send(peer: WebSocket, data: string, binary = false) {
  if (peer.readyState !== WebSocket.OPEN) return;
  if (peer.bufferedAmount > maxPayload * 2) peer.close(1013, "Slow receiver");
  else peer.send(data, { binary }, error => { if (error) peer.terminate(); });
}

function invalid(message: string, status = 400): never {
  throw new GatewayHookError(message, status);
}

function sourceAdapter(url: URL, event: Json, body: Json) {
  let hint = url.searchParams.get("source_adapter") ?? url.searchParams.get("source");
  for (const key of ["source_adapter", "sourceAdapter", "gateway_source_adapter", "gatewaySourceAdapter"]) {
    const value = event[key] ?? body[key];
    if (typeof value === "string") hint ??= value;
    delete body[key];
  }
  if (event.type === "response.create" && body.messages === undefined && body.contents === undefined) return;
  const source = hint?.trim().toLowerCase().replaceAll("-", "_");
  if (source === "responses" || source === "openai_responses") return;
  if (source?.startsWith("gemini") || body.contents !== undefined) {
    if (!Array.isArray(body.contents) || !body.contents.length) invalid("Expected non-empty contents");
    return "gemini";
  }
  const anthropic = source === "anthropic_messages" || source === "messages" || source === "anthropic";
  if (anthropic || source?.includes("chat") || body.messages !== undefined) {
    if (!Array.isArray(body.messages) || !body.messages.length) invalid("Expected non-empty messages");
    const toolBlocks = body.messages.some(message => isRecord(message) && Array.isArray(message.content) &&
      message.content.some(block => isRecord(block) && (block.type === "tool_use" || block.type === "tool_result")));
    if (anthropic || (!source && (body.system !== undefined || body.anthropic_version || body["anthropic-version"] || toolBlocks))) return "anthropic";
    return "openai";
  }
}

// The public handshake has no request body. Route the first response.create
// before dialing RestAI, then pin the resulting native session for continuations.
export function attachRestaiSockets(server: Server, current: () => Runtime | undefined, accept: (req: IncomingMessage) => boolean = () => true) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload, perMessageDeflate: false });
  let stopping = false;
  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => socket.destroy());
    if (!accept(req)) return reject(socket, 403);
    const runtime = current();
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!runtime || stopping) return reject(socket, 503);
    if (url.pathname.replace(/\/+$/, "") !== path || !shouldServeGatewayRequest(runtime.config, req)) return reject(socket, 404);
    if (req.headers.origin && req.headers.origin !== "http://" + req.headers.host && req.headers.origin !== "https://" + req.headers.host) return reject(socket, 403);
    if (req.headers["sec-websocket-protocol"] || req.headers["transfer-encoding"] ||
        Number(req.headers["content-length"] ?? 0) !== 0) return reject(socket, 400);
    await runtime.dispatch.plugins?.lifecycle.beforeAuth(req, "WS");
    const key = await resolveApiKeyFromHeaders(req.headers, runtime.config);
    if (!key) return reject(socket, 401);
    if (stopping || current()?.dispatch !== runtime.dispatch) return reject(socket, 503);
    sockets.handleUpgrade(req, socket, head, client => relay(client, req, url, key, runtime));
  }
  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    void upgrade(request, socket, head).catch(error => reject(socket, error instanceof GatewayHookError ? error.status : 400));
  };
  server.on("upgrade", onUpgrade);
  return () => {
    stopping = true;
    server.off("upgrade", onUpgrade);
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
  };
}

function relay(client: WebSocket, request: IncomingMessage, url: URL, apiKey: ApiKeyConfig, runtime: Runtime) {
  const { config, dispatch, router, token } = runtime;
  const plugins = dispatch.plugins!;
  const observation = nativeObservations.get(request);
  let active: { socket: WebSocket; provider: string; model: string; selector: string } | undefined;
  let connecting: WebSocket | undefined;
  let webTurn: SocketToolTurn | undefined;
  const controller = new AbortController();
  const agent = profileForApiKey(config, apiKey)?.agent;
  const clientName = (agent && catalogClient(agent)?.name) ?? inferGatewayClient(apiKey, request.headers);
  const connectionSession = profileConnections;
  let lastDiscovery: { id: string; tools: Json[] } | undefined;
  const turns: (TurnObservation & {
    requestId: string; started: number; frame: Json; lease?: Lease; detach?: () => void;
    restore?: ToolSearchPlan["restore"]; discovered?: Json[]; web?: ServerToolPlan;
  })[] = [];
  const capture = observation && routeCaptures.has(request);
  // The public socket is owned by native. This private frame is consumed
  // there before forwarding the first response event, once per turn.
  function reportTurn(turn?: TurnObservation) {
    if (!capture || !turn?.selection) return;
    send(client, `miwu-route-${observation}:${JSON.stringify({ selection: turn.selection, apiKeyName: logApiKeyName(apiKey) })}`, true);
    delete turn.selection;
  }
  const stop = () => {
    controller.abort();
    for (const turn of turns.splice(0)) {
      if (turn.observed) turn.observed.statusCode = 499;
      turn.detach?.();
      turn.lease?.settle({ status: 499 });
    }
    connecting?.terminate();
    active?.socket.terminate();
  };
  client.on("close", stop);
  client.on("error", stop);
  const idle = setTimeout(() => client.close(1008, "Missing response.create"), 30000).unref();
  client.on("close", () => clearTimeout(idle));

  function downstream(raw: RawData, binary: boolean) {
    let data = raw.toString();
    if (!active) return;
    try {
      const event = JSON.parse(data);
      if (webTurn) return webTurn.receive(event);
      reportTurn(turns[0]);
      const restored = turns[0]?.restore?.(event);
      if (restored === null) return;
      if (turns[0]?.web?.transcript.restoreDeclarations(event) || restored) data = JSON.stringify(event);
      if (["response.completed", "response.failed", "response.incomplete", "response.cancelled", "error"].includes(event.type)) {
        const turn = turns.shift();
        if (turn) {
          turn.detach?.();
          const tokens = event.response?.usage?.total_tokens;
          const limit = streamLimit(event, Date.now());
          const status = event.type === "response.completed" ? 200 : event.type === "response.cancelled" ? 499 : limit ? 429 : 502;
          if (turn.observed) turn.observed.statusCode = status;
          turn.lease?.settle({
            status,
            failure: limit,
            tokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : undefined
          });
          if (event.type === "response.completed" && isRecord(event.response)) {
            plugins.history.remember(apiKey.id, turn.frame, turn.frame, event.response, false, turn.discovered);
            // Codex can continue an unstored response on this socket only.
            lastDiscovery = turn.discovered && typeof event.response.id === "string" && Buffer.byteLength(JSON.stringify(turn.discovered)) <= maxPayload
              ? { id: event.response.id, tools: turn.discovered } : undefined;
          }
          const capture = { requestId: turn.requestId, durationMs: Date.now() - turn.started,
            bodyText: JSON.stringify(event.response ?? event), responseHeaders: new Headers(),
            providerProtocol: "openai_responses" as const, providerName: active.provider, fallbackModel: active.model,
            client: clientName, method: "POST", path,
            statusCode: event.type === "response.completed" ? 200 : 502 };
          plugins.lifecycle.billing(capture);
          if (!observation) void recordGatewayUsageCapture({ ...capture, config, globalBilling: plugins.billing });
        }
      }
      if (typeof event.response?.id === "string") {
        plugins.remember("responses/" + event.response.id, { "x-auth-api-key-id": apiKey.id }, active.provider);
      }
    } catch { client.close(1011, "Invalid upstream event"); return; }
    send(client, data, binary);
  }

  async function processFrame(raw: RawData, turn: TurnObservation) {
    let parsed: unknown;
    try { parsed = JSON.parse(raw.toString()); } catch { invalid("Expected JSON"); }
    if (!isRecord(parsed)) invalid("Expected a JSON event");
    const currentKey = await resolveApiKeyFromHeaders(request.headers, config);
    if (!currentKey || currentKey.id !== apiKey.id) return client.close(1008, "API key no longer valid");
    const profile = profileForApiKey(config, currentKey);
    if (parsed.type && parsed.type !== "response.create" && !parsed.body && !parsed.request) {
      if (!active || !["response.cancel", "response.append"].includes(String(parsed.type))) invalid("Expected response.create");
      if (parsed.model !== undefined && parsed.model !== active.model && parsed.model !== active.selector) {
        invalid("A WebSocket session cannot change its model or provider");
      }
      if (parsed.model !== undefined) parsed.model = active.model;
      if (webTurn) {
        if (parsed.type !== "response.cancel") invalid("A web tool turn is still in progress", 409);
        webTurn.abort();
      }
      if (parsed.type === "response.append") {
        if (!isModelAllowedForProfile(config, profile, active.selector)) invalid("Model not allowed for this profile", 403);
        if (reserveApiKeyUsage(currentKey, "POST", Buffer.from(JSON.stringify(parsed)))) invalid("API key limit exceeded", 429);
      }
      send(active.socket, JSON.stringify(parsed));
      return;
    }
    if (webTurn) invalid("A web tool turn is still in progress", 409);
    if (turns.length >= 16) invalid("Too many outstanding turns", 429);
    const requestId = randomUUID();
    const headers = forwardHeaders(request.headers);
    stripLocalGatewayAuthHeaders(headers);
    for (const key of Object.keys(headers)) {
      if (/^(?:sec-websocket-|x-miwu-|x-auth-|x-target-|x-gateway-|cookie|proxy-)/.test(key)) delete headers[key];
    }
    headers["x-auth-api-key-id"] = headers["x-auth-sub"] = apiKey.id;
    headers["x-client-request-id"] = requestId;
    const payload = parsed.body ?? parsed.request ?? parsed;
    if (!isRecord(payload)) invalid("Invalid request payload");
    if (profile) turn.observed = connectionSession?.receive(profile, "websocket");
    if (capture) turn.selection = routeSelection(profile);
    const initial: Json = { ...payload, model: payload.model ?? active?.selector ?? url.searchParams.get("model") };
    delete initial.type;
    const adapter = sourceAdapter(url, parsed, initial);
    if (!parsed.type && initial.stream === undefined) initial.stream = true;
    if (typeof initial.previous_response_id === "string") {
      const previous = plugins.resources.get("responses/" + initial.previous_response_id);
      if (previous && previous.owner !== currentKey.id) invalid("Response not found", 404);
    }
    if (reserveApiKeyUsage(currentKey, "POST", Buffer.from(JSON.stringify(initial)))) invalid("API key limit exceeded", 429);
    const routed = await router.routeRequest({ body: await plugins.lifecycle.route(hookContext("WS", path, headers, initial)),
      headers, method: "POST", url: path });
    if (capture) turn.selection = routeSelection(profile, routed.decision);
    const scheduler = plugins.scheduler;
    const logical = String(routed.decision.model ?? routed.body.model ?? "");
    const budget = scheduler?.begin(controller.signal, Number(config.API_TIMEOUT_MS));
    if (budget) budget.profileId = profile?.id;
    else if (profilePool(profile?.id)) invalid("Account group requires active scheduling", 403);
    const previous = typeof initial.previous_response_id === "string"
      ? plugins.resources.get("responses/" + initial.previous_response_id) : undefined;
    if (budget) budget.pinned = active?.provider ?? previous?.name;
    const group = budget && scheduler ? scheduler.group(config, logical, "openai_responses", profile, {
      budget, headers, body: routed.body, usage: estimateLimitUsage("POST", Buffer.from(JSON.stringify(routed.body)))
    }) : undefined;
    if (group && !group.length) invalid("No permitted group member", 403);
    const selector = group && active && group.includes(active.selector) ? active.selector : group?.[0] ?? logical;
    if (!isModelAllowedForProfile(config, profile, selector)) invalid("Model not allowed for this profile", 403);
    const attempt = prepareUpstreamCredentialAttempt({ websocket: true, attempt: { index: 0, body: Buffer.from(JSON.stringify({ ...routed.body, model: selector })) },
      config, scheduled: !!budget, method: "POST", path, headers });
    const target = attempt.destination;
    if (!target?.model || target.protocol !== "openai_responses") invalid("Expected a configured Responses model");
    const model = target.model;
    const names = attempt.credentialChain ?? toCoreGatewayProviders(target.provider).filter(p => p.type === target.protocol).map(p => p.name);
    if (active && (!names.includes(active.provider) || active.model !== model)) invalid("A WebSocket session cannot change its model or provider");
    let candidates = active ? [active.provider] : names;
    let body: Json = { ...routed.body, model };
    if (adapter) {
      const converted = await fetch(new URL("/miwu-resource/convert/" + adapter, dispatch.endpoint), {
        method: "POST", headers: { authorization: "Bearer " + token }, body: JSON.stringify(body), signal: controller.signal
      });
      if (!converted.ok) { await converted.body?.cancel(); invalid("Unsupported WebSocket source request"); }
      body = await converted.json() as Json;
    }
    const original = body;
    const web = await prepareHostedTools(config, "openai_responses", target, body, plugins, apiKey.id, controller.signal);
    if (web?.handlers.size && turns.length) invalid("Finish the preceding response before starting a web tool turn", 409);
    if (web) body = web.body;
    const plan = prepareToolSearch(config, "openai_responses", target.protocol,
      effectiveProviderModelSupportsDeferredTools(target.provider, model), body, {
        socket: true, handlers: web?.handlers,
        previous: () => lastDiscovery && lastDiscovery.id === original.previous_response_id
          ? lastDiscovery.tools : plugins.history.discoveredTools(apiKey.id, original.previous_response_id)
      });
    if (plan) body = plan.body;
    let lease: Lease | undefined;
    if (scheduler && budget) {
      if (typeof initial.previous_response_id === "string" && !previous && !active) invalid("Unknown response owner", 404);
      if (active && previous && active.provider !== previous.name) invalid("Response owner does not match session", 409);
      budget.sessionId = routed.decision.sessionId;
      const selection = await scheduler.acquire({ budget, provider: target.provider, protocol: target.protocol,
        name: names[0], model, headers, body, usage: estimateLimitUsage("POST", Buffer.from(JSON.stringify(body))) });
      if (selection instanceof Response) invalid("No eligible account", selection.status);
      lease = selection;
      candidates = [lease.name];
    }
    try {
      for (const name of candidates) {
        const core = dispatch.providers.find(p => p.type === target.protocol && p.name === name);
        const route = dispatch.paths.get(socketKey(name, model));
        if (!core || !route) continue;
        const before = await plugins.lifecycle.beforeUpstream(hookContext("WS", path, headers, { ...body }, core, model));
        const prepared = await plugins.prepare({ request: { body, headers }, model, path,
          sourceAdapterKey: adapter ? undefined : target.protocol,
          targetProviderConfig: core, upstreamRequest: { method: "GET", url: route.upstream_url, body: before } });
        await lease?.authorize?.(prepared.url, prepared.headers ??= {}, prepared.body);
        const frame: Json = { ...(isRecord(prepared.body) ? prepared.body : before), type: "response.create", model };
        const base = new URL(route.upstream_url);
        if (base.hostname === "chatgpt.com" || base.pathname.includes("/backend-api/codex")) {
          frame.store = false;
          frame.stream = true;
          frame.instructions ||= "You are a helpful assistant.";
        }
        if (controller.signal.aborted) {
          if (turn.observed) turn.observed.statusCode = 499;
          return;
        }
        if (!active) {
          const fields: Record<string, string> = { authorization: "Bearer " + token };
          for (const [key, value] of Object.entries(prepared.headers ?? {})) fields["x-miwu-field-" + key] = value;
          if (observation) {
            const metadata = new Headers();
            attachObservation(metadata, { id: observation, client: clientName, requested: selector },
              core.publicName ?? core.name, model, "openai-responses");
            metadata.forEach((value, key) => { fields[key] = value; });
          }
          const internal = new URL(route.path, dispatch.endpoint);
          await applyAccountProxy(lease, internal, fields);
          internal.protocol = "ws:";
          const socket = new WebSocket(internal, { headers: fields, maxPayload, perMessageDeflate: false,
            handshakeTimeout: Math.min(30000, Number(config.API_TIMEOUT_MS) || 30000) });
          connecting = socket;
          socket.on("error", () => { if (active?.socket === socket) client.close(1011, "Upstream WebSocket failed"); });
          try { await once(socket, "open", { signal: controller.signal }); }
          catch { socket.terminate(); continue; }
          connecting = undefined;
          active = { socket, provider: name, model, selector };
          socket.on("message", downstream);
          socket.on("close", code => client.close(code === 1000 ? 1000 : 1011));
          clearTimeout(idle);
        }
        lease?.markSent();
        const expire = () => { if (!controller.signal.aborted) client.close(1011, "Upstream response timed out"); };
        budget?.signal.addEventListener("abort", expire, { once: true });
        if (turn.observed) {
          turn.observed.provider = core.publicName ?? core.name;
          turn.observed.model = model;
        }
        turns.push({ requestId, started: Date.now(), frame: plan || web ? original : frame, restore: plan?.restore,
          discovered: plan?.discovered, web, lease, ...turn,
          detach: () => budget?.signal.removeEventListener("abort", expire) });
        lease = undefined;
        if (web?.handlers.size) {
          const session = active;
          webTurn = new SocketToolTurn(data => send(session.socket, data));
          void webTurn.run(frame, web, controller.signal, Number(config.API_TIMEOUT_MS) || 600000).then(events => {
            webTurn = undefined;
            if (!controller.signal.aborted) {
              for (const event of events) downstream(Buffer.from(JSON.stringify(event)), false);
            }
          }).catch(() => {
            webTurn = undefined;
            if (!controller.signal.aborted) client.close(1011, "Web tool turn interrupted");
          });
        } else send(active.socket, JSON.stringify(frame));
        return;
      }
      invalid("Unable to open native Responses session", 502);
    } finally {
      lease?.settle({ status: 499 });
    }
  }

  let pending = Promise.resolve();
  let count = 0;
  let queuedBytes = 0;
  client.on("message", (raw, binary) => {
    if (binary) return client.close(1003, "JSON text only");
    const size = Buffer.byteLength(raw as Buffer);
    queuedBytes += size;
    if (++count > 16 || queuedBytes > 2 * maxPayload) return client.close(1013, "WebSocket queue full");
    const turn: TurnObservation = {};
    pending = pending.then(() => controller.signal.aborted ? undefined : processFrame(raw, turn)).catch(error => {
      const status = error instanceof GatewayHookError ? error.status : 502;
      if (turn.observed) turn.observed.statusCode = status;
      const message = error instanceof GatewayHookError ? error.message : "Unable to process event";
      reportTurn(turn);
      send(client, JSON.stringify({ type: "error", status, error: { type: "invalid_request_error", message } }));
    }).finally(() => { count--; queuedBytes -= size; });
  });
}
