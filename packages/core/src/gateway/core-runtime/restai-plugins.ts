import { isLocalAgentLogin } from "@miwu/core/providers/plugin-templates";
import { fields, overlay } from "@miwu/core/providers/request-fields";
import { enqueueGatewayRequestLogFromRawTrace } from "@miwu/core/observability/request-log-store";
import { applyRawTraceRequestLogPolicy, shouldRecordRequestLogs } from "@miwu/core/observability/raw-trace-sync";
import { resolveRawTraceBodyLimit } from "@miwu/core/observability/request-log-limits";
import type { AppConfig, GatewayProviderConfig } from "@miwu/core/contracts/app";
import { toCoreGatewayProviders } from "@miwu/core/providers/runtime-topology";
import { adaptRestaiResponse } from "./restai-response";
import { RemoteMcpRuntime } from "../features/server-tool-mcp";
import { createMcpClient } from "@miwu/core/mcp/mcp-client";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { RestaiLifecycle, applyPluginHeaders, hookContext, hookMatches, GatewayHookError } from "./restai-lifecycle";
import type { VirtualModelProfileConfig } from "@miwu/core/contracts/app";
import { applyProviderRequestPlugin, renderProviderProbeTemplate, providerProbeTransformedJsonBody } from "@miwu/core/providers/probe";
import { isOpenCodePublicFreeTierPlugin } from "@miwu/core/agents/local-providers/opencode-freetier";
import { coreGatewayAuthHeader, type CoreGatewayProvider } from "@miwu/core/gateway/internal/shared";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { localAgentOauthProviderHooks } from "./local-agent-auth-provider-hook";
import { applyMetaTokenFloor } from "./meta-token-floor";
import { applyResponsesSessionAffinity } from "./responses-session-affinity";
import { applyResponsesToolStrictness } from "./responses-tool-strictness";
import { clientExtensionHeaders, openCodeSessionHeader } from "./upstream-header-sanitizer";
import { ServerToolWeb } from "../features/server-tool-web";
import { RestaiHistory } from "./restai-history";
import type { HostHeaderLog } from "./restai-observation";

type Json = Record<string, unknown>;
type Outgoing = { body?: unknown; headers?: Record<string, string>; url: string; method?: string };
type HookInput = {
  request: { body: Json; headers: Record<string, string> };
  model: string;
  sourceAdapterKey?: CoreGatewayProvider["type"];
  path?: string;
  targetProviderConfig: CoreGatewayProvider;
  upstreamRequest: Outgoing;
};
type Result = { ok: true; value: Outgoing } | { ok: false; error: string };
type Handler = (input: HookInput) => Promise<Result> | Result;
type PayloadHook = (input: HookInput & { upstreamPayload: unknown }) => Promise<{ ok: boolean; value: unknown }> | { ok: boolean; value: unknown };

type Hook = { transformResponse?: PayloadHook; provider?: string; providerName?: string; authenticate?: Handler; transformRequest?: Handler };
type Callback = (body: Json) => Promise<Outgoing>;
type Internal = (method: string, path: string, headers: Record<string, string>, body: Buffer) => Promise<Response>;

function matches(plugin: Json | Hook, provider: CoreGatewayProvider) {
  return (!plugin.providerName || [provider.name, provider.publicName].some(name => name?.toLowerCase() === String(plugin.providerName).toLowerCase())) &&
    (!plugin.provider || plugin.provider === provider.type || plugin.provider === provider.type.split("_")[0]);
}

// The Rust child gets one opaque, one-use capability per attempt. Neither the
// callback address nor the capability is taken from public client headers.
export class RestaiPlugins {
  billing?: unknown;
  private tracing = false;
  private readonly traces = new Map<string, (req: IncomingMessage, data: Buffer) => void>();
  private readonly admissions = new Map<string, (accepted: boolean) => void>();
  private readonly pending = new Map<string, Callback>();
  private readonly headerLogs = new Map<string, HostHeaderLog>();
  private readonly server = createServer((req, res) => {
    void this.handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
  });
  private readonly hooks: Hook[] = [];
  private readonly rules: Json[] = [];
  private readonly disposers: (() => unknown)[] = [];
  profiles: VirtualModelProfileConfig[] = [];
  readonly resources = new Map<string, { name: string; owner: string }>();
  readonly lifecycle = new RestaiLifecycle();
  readonly history = new RestaiHistory();
  readonly serverWeb = new ServerToolWeb();
  readonly remoteMcp = new RemoteMcpRuntime();
  private readonly providers: GatewayProviderConfig[] = [];
  private effective?: AppConfig;

  routingConfig(config: AppConfig) {
    if (!this.providers.length) return config;
    if (this.providers.some(p => config.Providers.some(item => item.name.toLowerCase() === p.name.toLowerCase()))) {
      throw new Error("Gateway plugin provider conflicts with an existing provider");
    }
    return this.effective = { ...config, Providers: [...config.Providers, ...this.providers] };
  }

  get runtimeConfig() { return this.effective; }

  remember(key: string, headers: Record<string, string>, name: string) {
    if (key.length > 512) return;
    if (this.resources.size >= 8192) this.resources.delete(this.resources.keys().next().value!);
    this.resources.set(key, { name, owner: headers["x-auth-api-key-id"] ?? "" });
  }

  async response(response: Response, input: HookInput) {
    const context = this.context(input);
    const hooks = this.hooks.filter(p => p.transformResponse && hookMatches(p, context));
    const rules = this.rules.filter(p => isRecord(p.response) && hookMatches(p, context));
    if ((hooks.length || rules.length) && response.ok && response.headers.get("content-type")?.includes("json")) {
      response = await adaptRestaiResponse(response, { anthropic: false, transform: async payload => {
        for (const rule of rules) {
          const changed = providerProbeTransformedJsonBody(JSON.stringify(payload), rule.response as Json, { model: input.model });
          if (changed) payload = JSON.parse(changed);
        }
        for (const hook of hooks) {
          payload = await this.lifecycle.invoke(hook, "transformResponse", { ...context, upstreamResponse: response, upstreamPayload: payload }) ?? payload;
        }
        return payload;
      } });
    }
    return this.lifecycle.response(context, response);
  }

  private context(input: HookInput) {
    const { headers, body } = input.request;
    const method = /^wss?:/.test(input.upstreamRequest.url) ? "WS" : input.upstreamRequest.method ?? "POST";
    const context = hookContext(method, input.path ?? input.upstreamRequest.url,
      headers, body, input.targetProviderConfig, input.model);
    return { ...input, ...context, sourceAdapterKey: context.sourceAdapterKey ?? input.sourceAdapterKey };
  }
  readonly clients: NonNullable<ReturnType<typeof createMcpClient>>[] = [];
  private discovering?: Promise<Awaited<ReturnType<typeof this.listTools>>>;

  private async listTools() {
    return (await Promise.all(this.clients.map(async client => {
      const tools = await client.listTools().catch(() => []);
      return tools.map(definition => ({ client, definition }));
    }))).flat();
  }

  discoverTools() {
    return this.discovering ??= this.listTools().finally(() => { this.discovering = undefined; });
  }
  internal?: Internal;
  port = 0;
  get endpoint() { return "http://127.0.0.1:" + this.port; }

  constructor(private readonly token: string,
    readonly scheduler?: import("@miwu/core/plugins/built-ins/account-scheduler").AccountScheduler) {}

  async listen() {
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    const address = this.server.address();
    if (!address || typeof address === "string") throw new Error("Invalid plugin listener address");
    this.port = address.port;
  }

  async configure(compiled: Json) {
    this.billing = compiled.billing;
    this.tracing = isRecord(compiled.rawTrace) && compiled.rawTrace.enabled === true;
    this.profiles = (compiled.virtualModelProfiles as VirtualModelProfileConfig[]).filter(p => p.enabled !== false);
    if (isRecord(compiled.agent) && Array.isArray(compiled.agent.mcpServers)) {
      for (const server of compiled.agent.mcpServers) {
        if (isRecord(server) && server.enabled === false) continue;
        const client = createMcpClient(server);
        if (client) {
          this.clients.push(client);
          this.disposers.push(() => client.close());
        }
      }
    }
    if (Array.isArray(compiled.providerPlugins)) this.rules.push(...compiled.providerPlugins.filter(isRecord));
    if (!Array.isArray(compiled.plugins)) return;
    for (const plugin of compiled.plugins) {
      if (!isRecord(plugin) || plugin.enabled === false) continue;
      if (Array.isArray(plugin.providerHooks)) {
        for (const rule of plugin.providerHooks.filter(isRecord)) {
          if (rule.enabled !== false) this.rules.push({ ...(isRecord(plugin.match) ? plugin.match : {}), ...rule });
        }
      }
      if (plugin.key === "miwu-local-agent-auth-provider-hooks") {
        this.hooks.push(...localAgentOauthProviderHooks(isRecord(plugin.config) ? plugin.config : undefined));
      } else if (plugin.key !== "miwu-upstream-header-sanitizer" && typeof plugin.modulePath === "string") {
        const instance = await this.lifecycle.load(plugin, compiled);
        if (Array.isArray(instance.providers)) {
          for (const provider of instance.providers) {
            if (!isRecord(provider) || provider.enabled === false) continue;
            if (typeof provider.name !== "string" || !provider.name.trim() || !Array.isArray(provider.models) ||
                !provider.models.length || !provider.models.every(m => typeof m === "string" && m.trim()) ||
                this.providers.some(p => p.name.toLowerCase() === String(provider.name).toLowerCase())) {
              throw new Error("Invalid or duplicate gateway plugin provider");
            }
            const item = provider as GatewayProviderConfig;
            this.providers.push(item);
            if (Array.isArray(compiled.providers)) compiled.providers.push(...toCoreGatewayProviders(item));
          }
        }
        if (Array.isArray(instance.virtualModelProfiles)) this.profiles.push(...instance.virtualModelProfiles.filter(p => p.enabled !== false));
      }
    }
    this.hooks.push(...this.lifecycle.list("providerHooks"), ...this.lifecycle.list("providerPlugins"));
    this.hooks.push(...localAgentOauthProviderHooks({ providerPlugins: this.rules.filter(isOpenCodePublicFreeTierPlugin) }));
  }

  async close() {
    this.history.clear();
    await this.remoteMcp.close();
    await this.lifecycle.close();
    this.pending.clear();
    this.headerLogs.clear();
    for (const finish of this.admissions.values()) finish(false);
    this.traces.clear();
    this.server.close();
    this.server.closeAllConnections();
    await Promise.allSettled(this.disposers.map(async dispose => dispose()));
  }

  query(core: CoreGatewayProvider, model: string, method: string, path: string) {
    const params = new URLSearchParams();
    const context = hookContext(method, path, {}, {}, core, model);
    for (const rule of this.rules.filter(p => hookMatches(p, context))) {
      for (const block of [rule.auth, rule.request]) {
        if (!isRecord(block) || !isRecord(block.query)) continue;
        for (const [name, value] of Object.entries(block.query)) {
          if (typeof value === "string") params.set(name, renderProviderProbeTemplate(value, { model }) ?? "");
        }
      }
    }
    return params;
  }

  requiresHook(core: CoreGatewayProvider) {
    return Boolean(this.lifecycle.list("requestTransforms").length || this.lifecycle.list("routeResolvers").length || core.extraBody || core.extraHeaders || core.type === "openai_responses" ||
      isLocalAgentLogin(core.apikey) || this.rules.some(p => matches(p, core)) || this.hooks.some(p => matches(p, core)));
  }

  finishTrace(requestId: string, accepted: boolean) {
    this.admissions.get(requestId)?.(accepted);
  }

  trace(config: AppConfig, headers: Headers, requestId: string | undefined, attempt: number, provider: string, model: string, url: string) {
    headers.delete("x-miwu-trace");
    headers.delete("x-miwu-trace-limit");
    // Only the winning credential and final model turn may refine the row.
    if (requestId) this.finishTrace(requestId, false);
    const limit = resolveRawTraceBodyLimit(config.observability.requestLogMaxBodyBytes);
    if (!this.tracing || !shouldRecordRequestLogs(config) || !requestId || !limit || this.admissions.size >= 2048) return;
    const id = randomUUID();
    headers.set("x-miwu-trace", id);
    headers.set("x-miwu-trace-limit", String(limit));
    // The observer may deliver the body before the public response finishes.
    // Wait for the log queue's sampling/admission decision in either order.
    let admitted = false;
    let publish: (() => void) | undefined;
    const finish = (accepted: boolean) => {
      admitted = accepted;
      if (accepted && !publish) return;
      this.traces.delete(id);
      this.admissions.delete(requestId);
      clearTimeout(expires);
      if (accepted) publish?.();
    };
    const expires = setTimeout(() => finish(false), Math.min(2147483647, (Number(config.API_TIMEOUT_MS) || 600000) + 30000)).unref();
    this.admissions.set(requestId, finish);
    this.traces.set(id, (req, data) => {
      if (this.admissions.get(requestId) !== finish) return;
      const requestSize = Number(req.headers["x-miwu-request-bytes"]);
      const responseSize = Number(req.headers["x-miwu-response-bytes"]);
      const boundary = Math.min(limit, requestSize);
      const contentType = req.headers["content-type"] ?? "application/json";
      const endpoint = new URL(url);
      const { update } = applyRawTraceRequestLogPolicy(config, {
        requestId, attempt, provider, model, bundleId: id, method: "POST", path: endpoint.pathname,
        url: endpoint.origin + endpoint.pathname, statusCode: Number(req.headers["x-miwu-status"]),
        requestBodyText: data.toString("utf8", 0, boundary), requestBodySizeBytes: requestSize,
        requestBodyContentType: "application/json", requestBodyTruncated: requestSize > boundary,
        responseBodyText: data.toString("utf8", boundary), responseBodySizeBytes: responseSize,
        responseBodyContentType: contentType, responseBodyTruncated: responseSize > limit,
        isStream: contentType.includes("text/event-stream")
      });
      // Unlike a remote uploader we enqueue on the very same FIFO after
      // enqueueRecord succeeds. Waiting for the worker ACK would lose traces
      // that arrive before its first batch is committed.
      publish = () => enqueueGatewayRequestLogFromRawTrace({ ...update, deferOutcomeUntilRecord: false });
      if (admitted) finish(true);
    });
  }

  registerHeaderLog(log: HostHeaderLog) {
    const id = randomUUID();
    this.headerLogs.set(id, log);
    return { id, release: () => this.headerLogs.delete(id) };
  }

  register(prepare: Callback) {
    const id = randomUUID();
    let failure: GatewayHookError | undefined;
    let prepared: Outgoing | undefined;
    this.pending.set(id, async body => {
      try { return prepared = await prepare(body); }
      catch (error) {
        if (error instanceof GatewayHookError) failure = error;
        throw error;
      }
    });
    return { id, release: () => this.pending.delete(id), failure: () => failure, prepared: () => prepared };
  }

  async prepare(input: HookInput): Promise<Outgoing> {
    const { request, model, targetProviderConfig: core } = input;
    const key = core.apikey;
    const headers = clientExtensionHeaders(request.headers, input.sourceAdapterKey === core.type, core.type);
    overlay(headers, input.upstreamRequest.headers);
    if (key && !isLocalAgentLogin(key)) {
      if (core.type === "anthropic_messages") headers["x-api-key"] = key;
      else if (core.type.startsWith("gemini_")) headers["x-goog-api-key"] = key;
      else headers.authorization = "Bearer " + key;
    }
    overlay(headers, fields(core.extraHeaders, model));
    applyPluginHeaders(headers, request.headers);
    const body = { ...(isRecord(input.upstreamRequest.body) ? input.upstreamRequest.body : {}), ...fields(core.extraBody, model) };
    const session = openCodeSessionHeader(input.upstreamRequest.url, request.headers, request.body);
    if (session) headers["x-opencode-session"] ??= session;
    let upstreamRequest: Outgoing = applyMetaTokenFloor({ ...input.upstreamRequest, body, headers });
    upstreamRequest = applyResponsesSessionAffinity({ ...input, upstreamRequest });
    upstreamRequest = applyResponsesToolStrictness({ ...input, upstreamRequest });
    const context = this.context(input);
    for (const rule of this.rules.filter(p => hookMatches(p, context))) {
      const prepared = await applyProviderRequestPlugin(upstreamRequest.url, {
        body: JSON.stringify(upstreamRequest.body), headers: upstreamRequest.headers, method: upstreamRequest.method
      }, [rule], key, { model });
      upstreamRequest.headers = Object.fromEntries(new Headers(prepared.init.headers));
      if (typeof prepared.init.body === "string") upstreamRequest.body = JSON.parse(prepared.init.body);
    }
    const originalUrl = input.upstreamRequest.url;
    for (const hook of this.hooks.filter(p => hookMatches(p, context))) {
      for (const method of ["authenticate", "transformRequest"] as const) {
        if (!hook[method]) continue;
        const result = await this.lifecycle.invoke(hook, method, { ...context, upstreamRequest });
        if (isRecord(result)) upstreamRequest = result as Outgoing;
      }
    }
    if (upstreamRequest.url !== originalUrl) throw new Error("Provider plugin cannot redirect credentials");
    return upstreamRequest;
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const headerId = String(req.headers["x-miwu-log-headers"] ?? "");
    const headerLog = req.url === "/headers" && req.method === "POST" ? this.headerLogs.get(headerId) : undefined;
    const traceId = String(req.headers["x-miwu-trace"] ?? "");
    const trace = req.url === "/trace" && req.method === "POST" ? this.traces.get(traceId) : undefined;
    const id = String(req.headers["x-miwu-prepare"] ?? "");
    const prepare = req.url === "/prepare" && req.method === "POST" ? this.pending.get(id) : undefined;
    if (headerLog) {
      this.headerLogs.delete(headerId);
    } else if (trace) {
      this.traces.delete(traceId);
    } else if (prepare) this.pending.delete(id);
    else if (!this.internal || (req.headers[coreGatewayAuthHeader] !== this.token && req.headers.authorization !== "Bearer " + this.token)) {
      res.writeHead(401).end();
      return;
    }
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > (headerLog ? 1 : prepare ? 64 : 256) * 1024 * 1024) { res.writeHead(413).end(); return; }
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    if (headerLog) {
      headerLog.upstream = JSON.parse(data.toString("utf8"));
      res.writeHead(204).end();
      return;
    }
    if (trace) {
      trace(req, data);
      res.writeHead(204).end();
      return;
    }
    if (prepare) {
      const { body, headers } = await prepare(JSON.parse(data.toString()));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ body, headers: headers ?? {} }));
      return;
    }
    const response = await this.internal!(req.method!, req.url!, req.headers as Record<string, string>, data);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), res);
    else res.end();
  }
}
