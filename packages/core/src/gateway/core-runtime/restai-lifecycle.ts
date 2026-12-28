import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { isRecord } from "@miwu/core/gateway/internal/value";
import type { CoreGatewayProvider } from "@miwu/core/gateway/internal/shared";
import { readRequestBody, sendJson } from "@miwu/core/gateway/http/io";
import { requestProtocolForPath } from "@miwu/core/routing/protocol-endpoints";
import { extractUsageFromBody, type UsageCaptureInput } from "@miwu/core/usage/store";

type Json = Record<string, unknown>;
// Keep plugin mutations separate from client-supplied headers. Symbol keys
// survive request spreads and cannot be supplied over the public wire.
const trusted = Symbol("gateway plugin header changes");
type Fields = Record<string, string> & { [trusted]?: Json[] };
export function applyPluginHeaders(target: Fields, source: Fields) {
  for (const change of source[trusted] ?? []) mutateHeaders(target, change);
}
const obj = (value: unknown): Json => isRecord(value) ? value : {};
const rows = (value: unknown) => Array.isArray(value) ? value.filter(isRecord) : [];
const timeout = (value: unknown, fallback = 30000) => Number(value) > 0 ? Math.min(Number(value), 2147483647) : fallback;
const protectedHeader = /^(?:authorization|api-key|x-api-key|x-goog-api-key|host|connection|upgrade|content-length|transfer-encoding|proxy-.*|sec-websocket-.*|x-(?:auth|miwu|target|gateway)-.*)$/i;

export class GatewayHookError extends Error {
  constructor(message: string, readonly status = 403) { super(message); }
}

function pattern(patterns: unknown, ...values: unknown[]) {
  if (!Array.isArray(patterns) || !patterns.length) return true;
  return patterns.some(item => {
    if (typeof item !== "string") return false;
    const matcher = new RegExp("^" + item.split("*").map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
    return values.some(value => typeof value === "string" && matcher.test(value));
  });
}

export function hookMatches(hook: Json, context: Json) {
  const core = obj(context.targetProviderConfig);
  const source = obj(context.source);
  return (!hook.providerName || [core.name, core.publicName].some(name => typeof name === "string" && String(hook.providerName).toLowerCase() === name.toLowerCase()))
    && (!hook.provider || hook.provider === core.type || hook.provider === context.targetProvider)
    && pattern(hook.models, context.model)
    && pattern(hook.sourceAdapters, context.sourceAdapterKey, source.protocol)
    && pattern(hook.sourceRoutes, obj(source.metadata).sourceRoute, obj(context.route).route, obj(context.route).url);
}

function mutateHeaders(headers: Fields, update: unknown, remove?: unknown) {
  const changes = obj(update);
  const removals = remove ?? changes.remove;
  if (Array.isArray(removals)) for (const key of removals) {
    if (typeof key === "string" && !protectedHeader.test(key)) delete headers[key.toLowerCase()];
  }
  for (const [name, value] of Object.entries(isRecord(changes.set) ? changes.set : changes)) {
    if (protectedHeader.test(name) || name === "remove") continue;
    if (value == null) delete headers[name.toLowerCase()];
    else if (["string", "number", "boolean"].includes(typeof value)) headers[name.toLowerCase()] = String(value);
  }
}

export function hookContext(method: string, url: string, headers: Fields, body: Json, core?: CoreGatewayProvider, model?: string) {
  const path = url.split("?")[0];
  const protocol = requestProtocolForPath(path);
  const sourceAdapterKey = protocol === "openai_chat_completions" ? "openai_chat"
    : protocol === "gemini_generate_content" ? (path.includes(":stream") ? "gemini_stream" : "gemini_generate") : protocol;
  const route = method + " " + path;
  const sourceRoute = method === "WS" ? "websocket" : route;
  return { request: { headers, method, url, body, id: headers["x-client-request-id"] },
    route: { method, url, route, sourceRoute, sourceAdapterKey }, model: model ?? body.model,
    source: { protocol, adapterKey: sourceAdapterKey, metadata: { sourceRoute } }, sourceAdapterKey,
    sourceProvider: protocol?.split("_")[0], targetProvider: core?.type.split("_")[0], targetProviderConfig: core,
    streaming: method === "WS" || body.stream === true || path.includes(":streamGenerateContent"),
    passthrough: core?.type === protocol, requestBody: body, standardRequest: body, fallbackModels: [] as string[] };
}

type Context = ReturnType<typeof hookContext>;
type ExecutionState = { active: number; failures: number; resumeAt: number; waiting: (() => void)[] };

class PluginTimeout extends Error {}

async function bounded<T>(work: Promise<T>, ms: number, abort?: AbortController) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new PluginTimeout()); abort?.abort(); }, ms);
    })]);
  } finally { clearTimeout(timer); }
}

function routeParams(route: Json, method: string, path: string) {
  if (typeof route.path !== "string" || ![method, "ALL"].includes(String(route.method ?? "POST").toUpperCase())) return;
  const names = route.path.split("/");
  const parts = path.split("/");
  const params: Record<string, string> = Object.create(null);
  for (const [i, name] of names.entries()) {
    if (name === "*" && i === names.length - 1) { params["*"] = parts.slice(i).join("/"); return params; }
    if (parts[i] === undefined) return;
    if (name.startsWith(":") && parts[i]) {
      try { params[name.slice(1)] = decodeURIComponent(parts[i]); }
      catch { throw new GatewayHookError("Invalid route parameter.", 400); }
    } else if (name !== parts[i]) return;
  }
  if (parts.length === names.length) return params;
}

const components = ["sourceAdapters", "targetAdapters", "requestHooks", "requestTransforms", "routeResolvers", "responseHooks", "streamHooks", "httpRoutes",
  "providerHooks", "providerPlugins", "eventHooks", "agentEventHooks", "billingEventHooks", "billingPublishers",
  "billingOutboxes", "eventPublishers", "eventOutboxes", "agentEventPublishers", "agentEventOutboxes", "deliveryStateStores"];

export class RestaiLifecycle {
  private config: Json = {};
  private registry = new Map<string, Json[]>();
  private initialized = new Set<Json>();
  private deliveries = new Set<Promise<void>>();
  private claims = new Map<string, number>();
  private deadLetters = new Map<string, Json[]>();
  private stopped = false;
  private states = new WeakMap<Json, Map<string, ExecutionState>>();

  list(name: string) { return this.registry.get(name) ?? []; }
  get routesRequests() { return ["requestHooks", "requestTransforms", "routeResolvers"].some(k => this.list(k).length); }

  async load(plugin: Json, config: Json) {
    this.config = config;
    const file = realpathSync(resolve(String(plugin.modulePath)));
    const files = [file, ...[plugin.watchFiles, obj(plugin.manifest).files].flatMap(a => Array.isArray(a) ? a : [])
      .filter((p): p is string => typeof p === "string").map(p => resolve(dirname(file), p))];
    const stamp = files.map(f => statSync(f).mtimeMs).join("-");
    const require = createRequire(file);
    // import() can retain a CommonJS namespace even after require.cache
    // was cleared. Resolve symlinks just as Node does for cache keys.
    for (const f of files) delete require.cache[realpathSync(f)];
    const mod = file.endsWith(".cjs") ? { default: require(file) }
      : await import(pathToFileURL(file).href + "?miwu=" + stamp);
    const factory = mod.createGatewayPlugin ?? mod.default?.createGatewayPlugin ?? mod.default;
    const logger = console;
    const ctx = { config, plugin, logger };
    const instance: unknown = typeof factory === "function" ? await factory(ctx) : factory;
    if (!isRecord(instance)) throw new Error("Invalid gateway plugin " + plugin.key);
    for (const key of [null, ...components]) {
      const values = key ? rows(instance[key]) : [instance];
      for (const extension of values) {
        if (extension.enabled === false) continue;
        if (key) {
          if (isRecord(plugin.match)) for (const [field, value] of Object.entries(plugin.match)) {
            if (["provider", "providerName", "models", "sourceAdapters", "sourceRoutes"].includes(field)) extension[field] ??= value;
          }
          const prior = this.list(key).filter(e => !extension.key || e.key !== extension.key);
          this.registry.set(key, [...prior, extension]);
        }
        if (this.initialized.has(extension)) continue;
        this.initialized.add(extension);
        await this.call(extension, "init", ctx);
        if (await this.call(extension, "ready") === false) throw new Error("Gateway extension is not ready: " + (extension.key ?? plugin.key));
      }
    }
    return instance;
  }

  private async call(extension: Json, method: string, ...args: unknown[]) {
    const fn = extension[method];
    if (typeof fn !== "function") return;
    const delivery = method === "publish" || method === "append";
    const execution = obj(delivery ? extension.delivery : extension.execution);
    const states = this.states.get(extension) ?? new Map<string, ExecutionState>();
    this.states.set(extension, states);
    const state = states.get(method) ?? { active: 0, failures: 0, resumeAt: 0, waiting: [] };
    states.set(method, state);
    const concurrency = Math.floor(Number(execution.concurrency) || 0);
    const failed = (status: number) => {
      if (execution.failureMode === "fail_open") return;
      throw new GatewayHookError("Gateway plugin failed at " + method, status);
    };
    if (state.resumeAt > Date.now()) return failed(503);
    if (concurrency > 0 && state.active >= concurrency) {
      if (state.waiting.length >= Number(execution.maxQueueSize ?? 0)) return failed(503);
      const admitted = await new Promise<boolean>(resolve => {
        const accept = () => { clearTimeout(timer); resolve(true); };
        const timer = setTimeout(() => {
          state.waiting.splice(state.waiting.indexOf(accept), 1);
          resolve(false);
        }, timeout(execution.timeoutMs));
        state.waiting.push(accept);
      });
      if (!admitted) return failed(503);
    } else state.active++;
    const release = () => {
      const next = state.waiting.shift();
      if (next) next();
      else state.active--;
    };
    const abort = delivery ? new AbortController() : undefined;
    if (abort) args[1] = { ...obj(args[1]), signal: abort.signal };
    // The deadline only bounds how long the caller waits. A plugin may
    // ignore its abort signal, so keep its slot until the actual work ends.
    const work = Promise.resolve().then(() => fn.call(extension, ...args) as unknown);
    void work.then(release, release);
    try {
      const result = await bounded(work, timeout(execution.timeoutMs), abort);
      state.failures = 0;
      return result;
    } catch (error) {
      if (delivery && error instanceof PluginTimeout) throw error;
      const threshold = Number(execution.failureThreshold);
      if (threshold > 0 && ++state.failures >= threshold) state.resumeAt = Date.now() + timeout(execution.cooldownMs);
      return failed(502);
    }
  }

  async invoke(hook: Json, method: string, input: Json) {
    const result = await this.call(hook, method, { ...input, config: this.config });
    return this.unwrap(result);
  }

  async adapterResponse(adapter: Json, payload: unknown, input: Json) {
    return this.unwrap(await this.call(adapter, "toStandardResponse", payload, { ...input, config: this.config }));
  }

  private unwrap(result: unknown) {
    if (!isRecord(result) || typeof result.ok !== "boolean" || result instanceof Response) return result;
    if (!result.ok) {
      const code = Number(result.status);
      throw new GatewayHookError(typeof result.error === "string" ? result.error : "Plugin rejected request",
        Number.isInteger(code) && code >= 400 && code <= 599 ? code : 403);
    }
    return result.value;
  }

  private async stage(stage: string, input: Json) {
    for (const hook of this.list("requestHooks")) {
      if (!hookMatches(hook, input)) continue;
      const result = obj(await this.invoke(hook, stage, input));
      if (result.allow === false) {
        const code = Number(result.statusCode);
        throw new GatewayHookError(String(result.message ?? "Plugin denied request"), Number.isInteger(code) && code >= 400 && code <= 599 ? code : 403);
      }
    }
  }

  async beforeAuth(request: IncomingMessage, method = request.method ?? "GET") {
    const input = hookContext(method, request.url ?? "/", {}, {});
    await this.stage("beforeAuth", { ...input, request: { ...input.request, raw: request, headers: { ...request.headers }, ip: request.socket.remoteAddress } });
  }

  private apply(input: Context, result: Json) {
    const body = result.requestBody ?? result.standardRequest;
    if (isRecord(body)) input.requestBody = input.request.body = input.standardRequest = body;
    if (typeof result.model === "string") input.requestBody.model = result.model;
    input.model = input.requestBody.model ?? input.model;
    if (isRecord(result.source)) Object.assign(input.source, result.source);
    if (isRecord(result.metadata)) Object.assign(input.source.metadata, result.metadata);
    if (isRecord(result.headers)) {
      const headers = input.request.headers;
      headers[trusted] = [...(headers[trusted] ?? []), result.headers];
      mutateHeaders(headers, result.headers);
    }
  }

  private async transform(stage: string, input: Context) {
    for (const hook of this.list("requestTransforms")) {
      if ((hook.stage && hook.stage !== stage) || !hookMatches(hook, input)) continue;
      this.apply(input, obj(await this.invoke(hook, "transform", { ...input, stage })));
    }
  }

  async route(input: Context) {
    await this.transform("beforeRouting", input);
    await this.stage("beforeRouting", input);
    for (const hook of this.list("routeResolvers")) {
      if (!hookMatches(hook, input)) continue;
      const result = await this.invoke(hook, "resolve", input);
      if (!isRecord(result)) continue;
      this.apply(input, result);
      const targets = rows(result.targetProviders);
      const names = [result.targetProviderName ?? obj(result.targetProviderConfig).name,
        ...targets.map(target => target.providerName ?? obj(target.providerConfig).name)]
        .filter((name): name is string => typeof name === "string" && name.length > 0);
      if (names.length && typeof input.model === "string") {
        const model = input.model.startsWith(names[0] + "/") ? input.model.slice(names[0].length + 1) : input.model;
        input.requestBody.model = names[0] + "/" + model;
        input.fallbackModels = names.slice(1).map(name => name + "/" + model);
      }
      break;
    }
    return input.requestBody;
  }

  async beforeUpstream(input: Context) {
    await this.stage("beforePrecheck", input);
    await this.stage("afterPrecheck", { ...input, result: { allow: true } });
    const selected = input.model;
    await this.transform("beforeUpstream", input);
    if (input.model !== selected) throw new GatewayHookError("Change models during routing, before authorization", 400);
    return input.requestBody;
  }

  async response(input: Json, response: Response) {
    if (response.headers.get("content-type")?.includes("text/event-stream")) {
      for (const hook of this.list("streamHooks")) {
        if (!hookMatches(hook, input)) continue;
        const value = await this.invoke(hook, "transformResponse", { ...input, upstreamResponse: response });
        if (value instanceof Response) response = value;
      }
      return response;
    }
    const hooks = this.list("responseHooks").filter(h => hookMatches(h, input));
    if (!hooks.length || !response.body || !response.headers.get("content-type")?.includes("json")) return response;
    const headers = Object.fromEntries(response.headers);
    delete headers["content-length"];
    let statusCode = response.status;
    const upstreamPayload: unknown = await response.json();
    let payload = upstreamPayload;
    for (const hook of hooks) {
      const result = obj(await this.invoke(hook, "transformResponse", { ...input, upstreamResponse: response, upstreamPayload,
        standardResponse: upstreamPayload, responsePayload: payload, statusCode, responseHeaders: headers }));
      if ("responsePayload" in result) payload = result.responsePayload;
      if (typeof result.statusCode === "number" && Number.isInteger(result.statusCode) && result.statusCode >= 200 && result.statusCode <= 599) statusCode = result.statusCode;
      mutateHeaders(headers, result.headers, result.removeHeaders);
    }
    return new Response([204, 205, 304].includes(statusCode) ? null : JSON.stringify(payload), { headers, status: statusCode });
  }

  async health() {
    const result: { key: unknown; status: string }[] = [];
    for (const item of this.initialized) {
      if (typeof item.health !== "function") continue;
      const health = obj(await this.call(item, "health").catch(() => ({ status: "unhealthy" })));
      result.push({ key: item.key, status: String(health.status ?? "unknown") });
    }
    return result;
  }

  async close() {
    if (this.stopped) return;
    this.stopped = true;
    await Promise.allSettled(this.deliveries);
    for (const item of [...this.initialized].reverse()) {
      for (const method of ["drain", "flush", "close"]) await this.call(item, method).catch(() => undefined);
    }
    this.initialized.clear();
    this.registry.clear();
  }

  billing(input: Omit<UsageCaptureInput, "config">) {
    if (!this.list("billingEventHooks").length && !this.list("billingPublishers").length && !this.list("billingOutboxes").length) return;
    const usage = extractUsageFromBody(input.bodyText);
    if (!usage) return;
    this.emit("billing", { eventId: input.requestId ?? randomUUID(), requestId: input.requestId, providerName: input.providerName,
      provider: input.providerProtocol?.split("_")[0], model: usage.model ?? input.fallbackModel, statusCode: input.statusCode,
      usage: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens, total_tokens: usage.totalTokens,
        cache_read_tokens: usage.cacheReadTokens, cache_write_tokens: usage.cacheWriteTokens } });
  }

  emit(kind: "billing" | "agent", payload: Json) {
    if (this.stopped) return;
    const task = this.publish(kind, payload).catch(() => undefined);
    this.deliveries.add(task);
    void task.finally(() => this.deliveries.delete(task));
  }

  private claim(key: string, ttlMs: number) {
    const now = Date.now();
    if ((this.claims.get(key) ?? 0) > now) return false;
    if (this.claims.size >= 8192) {
      for (const [id, expiry] of this.claims) if (expiry <= now) this.claims.delete(id);
      if (this.claims.size >= 8192) this.claims.delete(this.claims.keys().next().value!);
    }
    this.claims.set(key, now + ttlMs);
    return true;
  }

  listDeadLetters(extensionKey: string) {
    return [...(this.deadLetters.get(extensionKey) ?? [])];
  }

  private async publish(kind: "billing" | "agent", payload: Json) {
    const group = (suffix: "Hooks" | "Outboxes" | "Publishers") => kind === "billing"
      ? this.list(suffix === "Hooks" ? "billingEventHooks" : "billing" + suffix)
      : [...new Set([...this.list("event" + suffix), ...this.list("agentEvent" + suffix)])];
    let event = payload;
    for (const hook of group("Hooks")) {
      const result = await this.invoke(hook, "transform", { event });
      if (result === false) return;
      if (isRecord(result)) event = result;
    }
    const eventId = String(event.eventId ?? event.id ?? randomUUID());
    const stores = this.list("deliveryStateStores");
    await Promise.allSettled((["Outboxes", "Publishers"] as const).flatMap(key => group(key).map(async item => {
      const options = obj(item.delivery);
      const maxAttempts = Math.max(1, Math.min(32, Math.floor(Number(options.maxAttempts) || 1)));
      const idempotencyKey = item.key + ":" + eventId;
      const store = stores.find(s => typeof s.claimDelivery === "function");
      if (options.dedupe) {
        const ttl = timeout(options.dedupeTtlMs, 300000);
        const claimed = store ? await this.call(store, "claimDelivery", idempotencyKey, ttl) : this.claim(idempotencyKey, ttl);
        if (!claimed) return;
      }
      let timedOut = false;
      let attempts = 0;
      while (attempts < maxAttempts) {
        const attempt = ++attempts;
        const method = key === "Outboxes" ? "append" : "publish";
        const context = { attempt, maxAttempts, eventId, idempotencyKey };
        try {
          if (await this.call(item, method, event, context) !== false) return;
        } catch (error) {
          if (error instanceof PluginTimeout) { timedOut = true; break; }
        }
        if (attempt < maxAttempts) await sleep(Math.min(timeout(options.maxDelayMs, 1000),
          (Number(options.baseDelayMs) || 0) * (Number(options.backoffMultiplier) || 2) ** (attempt - 1)));
      }
      if (options.dedupe && !timedOut) {
        if (store) await this.call(store, "releaseDeliveryClaim", idempotencyKey);
        else this.claims.delete(idempotencyKey);
      }
      if (!options.deadLetter || obj(options.deadLetter).enabled === false) return;
      const entry = { id: randomUUID(), extensionKey: item.key, eventId, attempts, event, transport: item.transport,
        failedAt: new Date().toISOString(), error: timedOut ? "Gateway event delivery timed out" : "Gateway event delivery failed" };
      const writer = stores.find(s => typeof s.writeDeadLetter === "function");
      const maxEntries = Math.max(1, Math.floor(Number(obj(options.deadLetter).maxEntries) || 1000));
      if (!writer) {
        const key = String(item.key);
        this.deadLetters.set(key, [...this.listDeadLetters(key), entry].slice(-maxEntries));
      }
      await Promise.allSettled([this.call(item, "deadLetter", entry),
        writer && this.call(writer, "writeDeadLetter", entry, { enabled: true, maxEntries })]);
    })));
  }

  httpRoute(request: IncomingMessage, path: string) {
    const method = request.method ?? "GET";
    const routes = this.list("httpRoutes").filter(route =>
      routeParams({ method: "GET", ...route }, method, path) !== undefined);
    return routes.find(route => route.path === path) ?? routes.find(route => route.priority !== "fallback") ?? routes[0];
  }

  async source(request: IncomingMessage, path: string, data: Buffer) {
    for (const adapter of this.list("sourceAdapters")) {
      for (const route of rows(adapter.routes)) {
        const params = routeParams(route, request.method ?? "GET", path);
        if (!params) continue;
        let body: unknown;
        try { body = data.length ? JSON.parse(data.toString()) : {}; }
        catch { throw new GatewayHookError("Invalid JSON", 400); }
        if (!isRecord(body)) throw new GatewayHookError("Expected a JSON object.", 400);
        const input = {
          request: { raw: request, headers: request.headers, id: randomUUID(), method: request.method, url: request.url,
            body, params, query: Object.fromEntries(new URL(request.url ?? "/", "http://localhost").searchParams) },
          body, source: { adapterKey: adapter.key, metadata: { ...obj(route.metadata), sourceRoute: path } }
        };
        const standardRequest = await this.invoke(adapter, "toStandardRequest", input);
        if (!isRecord(standardRequest)) throw new GatewayHookError("Invalid adapter request.", 400);
        if (await this.invoke(adapter, "isStreamingRequest", input)) standardRequest.stream = true;
        return { standardRequest, encode: async (result: Response) => {
          if (!result.ok || !result.headers.get("content-type")?.includes("json")) return result;
          const headers = new Headers(result.headers);
          headers.delete("content-length");
          const response = await result.json();
          const value = await this.call(adapter, "fromStandardResponse", { ...input, response, standardRequest, config: this.config });
          return Response.json(value, { headers, status: result.status });
        } };
      }
    }
  }

  async handleHttp(route: Json, request: IncomingMessage, response: ServerResponse) {
    const data = await readRequestBody(request);
    let body: unknown = data;
    if (data.length && request.headers["content-type"]?.includes("json")) {
      try { body = JSON.parse(data.toString()); } catch { throw new GatewayHookError("Invalid JSON", 400); }
    }
    const reply = {
      raw: response,
      get sent() { return response.writableEnded; },
      code(n: number) { response.statusCode = n; return reply; },
      status(n: number) { return reply.code(n); },
      header(k: string, v: string) { response.setHeader(k, v); return reply; },
      headers(values: Record<string, string>) { for (const [k, v] of Object.entries(values)) response.setHeader(k, v); return reply; },
      getHeader(k: string) { return response.getHeader(k); },
      hasHeader(k: string) { return response.hasHeader(k); },
      removeHeader(k: string) { response.removeHeader(k); return reply; },
      get statusCode() { return response.statusCode; },
      set statusCode(n: number) { response.statusCode = n; },
      type(v: string) { return reply.header("content-type", v); },
      send(value: unknown) {
        if (response.writableEnded) return;
        if (typeof value === "string" || Buffer.isBuffer(value) || value === undefined) response.end(value);
        else sendJson(response, response.statusCode, value);
      }
    };
    const url = new URL(request.url ?? "/", "http://localhost");
    const value = await this.call(route, "handler", { config: this.config, route, reply,
      request: { raw: request, headers: request.headers, method: request.method, url: request.url, body, id: randomUUID(),
        params: routeParams({ method: "GET", ...route }, request.method ?? "GET", url.pathname),
        ip: request.socket.remoteAddress, query: Object.fromEntries(url.searchParams) } });
    if (!reply.sent) reply.send(value);
  }
}
