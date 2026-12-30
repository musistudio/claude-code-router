import { isLocalAgentLogin } from "@miwu/core/providers/plugin-templates";
import { applyAccountProxy } from "./restai-account-proxy";
import { profilePool } from "@miwu/core/accounts/groups";
import { profileForApiKey } from "@miwu/core/profiles/model-allowlist";
import { claudePoolId } from "@miwu/core/contracts/account-scheduler";
import { catalogClient } from "@miwu/core/contracts/agent-catalog";
import { dispatchClaude } from "@miwu/core/plugins/built-ins/account-scheduler/claude-session";
import type { Lease, RequestBudget } from "@miwu/core/plugins/built-ins/account-scheduler";
import { estimateLimitUsage } from "@miwu/core/gateway/limits/window-limiter";
import { attachObservation, fetchNativeUpstream, recordLocalAttempt, type HostHeaderLog, type NativeObservation } from "./restai-observation";
import { GatewayHookError, hookContext } from "./restai-lifecycle";
import { applyMetaTokenFloor } from "@miwu/core/gateway/core-runtime/meta-token-floor";
import { applyResponsesSessionAffinity } from "@miwu/core/gateway/core-runtime/responses-session-affinity";
import { clientExtensionHeaders, openCodeSessionHeader } from "@miwu/core/gateway/core-runtime/upstream-header-sanitizer";
import { effectiveProviderModelSupportsDeferredTools, isGatewayProviderEnabled, type AppConfig, type GatewayProviderConfig, type GatewayProviderProtocol } from "@miwu/core/contracts/app";
import { gatewayProviderProtocolFallbackOrder, type CoreGatewayProvider, type ProviderCredentialRoutingTarget, type UpstreamAttempt } from "@miwu/core/gateway/internal/shared";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { parseJsonObjectSafe } from "@miwu/core/gateway/http/body";
import { hoistAnthropicToolResultImages } from "@miwu/core/gateway/features/anthropic-tool-result-images";
import { withoutDeferredToolFlags } from "@miwu/core/gateway/features/deferred-tools";
import { createProviderProtocolResolver, hasModelScopedProtocols, normalizedProviderCapabilities, providerProtocolForClientProtocol, toCoreGatewayProviders } from "@miwu/core/providers/runtime-topology";
import { inferenceEndpoint } from "@miwu/core/providers/endpoints";
import { normalizeProviderBaseUrl } from "@miwu/core/providers/url";
import { recordProviderCredentialOutcome } from "@miwu/core/providers/credential-pool";
import { requestProtocolForPath, shouldApplyGatewayRouting } from "@miwu/core/routing/protocol-endpoints";
import type { RestaiPlugins } from "./restai-plugins";
import { normalizeAnthropicHistory, adaptRestaiResponse } from "./restai-response";
import type { RestaiUpload } from "./restai-upload";
import { fetchResource } from "./restai-resources";
import { codexJson } from "@miwu/core/plugins/built-ins/account-scheduler/codex-response";
import { dispatchTargetAdapter, nativeCodec, targetAdapter } from "./restai-adapters";
import type { VirtualModelProfileConfig } from "@miwu/core/contracts/app";
import { prepareToolSearch } from "../features/tool-search";
import { antigravitySearchResponse, withAntigravityImageHint } from "../features/antigravity-search";
import { prepareHostedTools } from "../features/hosted-tools";
import type { ServerToolPlan } from "../features/server-tools";
import { runGatewayTools, runVirtualModel } from "./restai-virtual";
import { modelRegistryForConfig } from "@miwu/core/routing/model-registry";

const protocols: Record<GatewayProviderProtocol, string> = {
  anthropic_messages: "anthropic",
  openai_chat_completions: "openai",
  openai_responses: "openai-responses",
  gemini_generate_content: "gemini",
  gemini_interactions: "gemini-interactions"
};

type Route = {
  path: string;
  client_protocol: string;
  upstream_protocol: string;
  upstream_url: string;
  api_key_env?: string;
  upstream_model?: string;
};

export type RestaiRuntime = {
  providers: CoreGatewayProvider[];
  plugins?: RestaiPlugins;
  routes: Route[];
  proxy?: { http?: string; https?: string; no_proxy: string };
  secrets: Record<string, string>;
  paths: Map<string, Route>;
};

export type RestaiDispatch = Pick<RestaiRuntime, "paths" | "providers" | "plugins"> & { endpoint: string; runtimeId: string; antigravity?: boolean; localClaude?: boolean; observation?: NativeObservation; headerLog?: HostHeaderLog; upload?: RestaiUpload };

function endpoint(provider: CoreGatewayProvider, model: string, verifiedEndpoint?: string): string {
  if (!(provider.type in protocols)) throw new Error("Unsupported RestAI endpoint");
  return inferenceEndpoint(provider.type as GatewayProviderProtocol, provider.baseurl!, model, verifiedEndpoint);
}

export function socketKey(provider: string, model: string) {
  return JSON.stringify(["ws", provider, model]);
}

function routeKey(name: string, client: GatewayProviderProtocol, model: string, stream: boolean) {
  return JSON.stringify([name, client, model, stream]);
}

// Chat requires tool responses before the next multimodal user message.
// Keep parallel results together and preserve the order of the attached images.
function separateChatToolResults(message: unknown): unknown[] {
  if (!isRecord(message) || message.role !== "user" || !Array.isArray(message.content) ||
    !message.content.some(block => isRecord(block) && block.type === "image")) return [message];
  const tools: unknown[] = [];
  const content: unknown[] = [];
  for (const block of message.content) {
    if (isRecord(block) && block.type === "tool_result") tools.push(block);
    else content.push(block);
  }
  return tools.length ? [{ ...message, content: tools }, { ...message, content }] : [message];
}

function withDefaultEndpoint(core: CoreGatewayProvider): CoreGatewayProvider {
  const base = core.baseurl || (core.type === "anthropic_messages" ? "https://api.anthropic.com"
    : core.type.startsWith("gemini_") ? "https://generativelanguage.googleapis.com/v1beta"
    : core.type === "xai_video_generations" ? "https://api.x.ai/v1" : "https://api.openai.com/v1");
  return { ...core, baseurl: base.replace(/\/+$/, "") };
}

export function compileRestaiRuntime(config: AppConfig, compiled?: Record<string, unknown>, plugins?: RestaiPlugins): RestaiRuntime {
  const enabled = config.Providers.filter(isGatewayProviderEnabled);
  const supplied = compiled?.providers as CoreGatewayProvider[] | undefined;
  const sources = supplied ? [] : enabled.map(toCoreGatewayProviders);
  const providers = (supplied ?? sources.flat()).map(withDefaultEndpoint);
  const routes: Route[] = [];
  const secrets: Record<string, string> = {};
  const paths = new Map<string, Route>();
  const socketProviders = new Map<CoreGatewayProvider, GatewayProviderConfig>();
  const configured = new Map(providers.map(p => [JSON.stringify([p.name, p.type]), p]));
  for (const [index, provider] of enabled.entries()) {
    const scoped = hasModelScopedProtocols(provider);
    const resolveProtocol = createProviderProtocolResolver(provider);
    // Routes can share immutable URL strings, but never share mutable route or provider objects.
    // Limit lookup tables to this provider and this compilation.
    const upstreamUrls = new Map<string, string>();
    for (const source of sources[index] ?? toCoreGatewayProviders(provider)) {
      const core = configured.get(JSON.stringify([source.name, source.type]));
      if (!core) throw new Error("RestAI provider missing from compiled configuration: " + source.name);
      core.publicName = provider.name;
      if (core.type === "openai_responses") socketProviders.set(core, provider);
      if (!(core.type in protocols)) continue;
      const secret = "PROVIDER_" + routes.length;
      const apiKey = !plugins?.requiresHook(core) && !isLocalAgentLogin(core.apikey) ? core.apikey : undefined;
      if (apiKey) secrets[secret] = apiKey;
      const distinctModels = new Set(core.models);
      const bases = scoped ? new Map<string, string>() : undefined;
      for (const client of gatewayProviderProtocolFallbackOrder) {
        // Legacy providers share routes across models. Scoped capabilities may
        // select a different adapter or endpoint for each upstream model.
        const models = scoped || core.type === "gemini_generate_content" || client === "gemini_generate_content"
          ? distinctModels : [""];
        for (const model of models) {
          const { capability, target } = resolveProtocol(client, model);
          if (!target || target !== core.type) continue;
          let base = core.baseurl!;
          if (bases && capability) {
            const cached = bases.get(capability.baseUrl);
            if (cached !== undefined) {
              base = cached;
            } else {
              base = normalizeProviderBaseUrl(capability.baseUrl, target);
              bases.set(capability.baseUrl, base);
            }
          }
          const endpointUrl = inferenceEndpoint(target, base, model, capability?.endpoint);
          let upstreamUrl = upstreamUrls.get(endpointUrl);
          if (upstreamUrl === undefined) {
            upstreamUrl = endpointUrl;
            upstreamUrls.set(endpointUrl, endpointUrl);
          }
          const encodedModel = client === "gemini_generate_content" ? encodeURIComponent(model) : undefined;
          for (const stream of encodedModel !== undefined ? [false, true] : [false]) {
            const key = routeKey(core.name, client, model, stream);
            if (paths.has(key)) throw new Error("Duplicate RestAI provider route");
            // Keep one flat path string per route instead of retaining intermediate prefixes and suffixes.
            const path = encodedModel !== undefined
              ? ["/miwu/", routes.length, "/models/", encodedModel, stream ? ":streamGenerateContent" : ":generateContent"].join("")
              : "/miwu/" + routes.length;
            const route = {
              path, client_protocol: protocols[client], upstream_protocol: protocols[target],
              upstream_url: upstreamUrl, api_key_env: apiKey ? secret : undefined
            };
            routes.push(route);
            paths.set(key, route);
          }
        }
      }
    }
  }
  // A Responses socket is pinned to one credential and one model. Keep its
  // table separate from the HTTP keys so retries cannot switch a live session.
  const socketUrls = new Map<string, string>();
  for (const [core, provider] of socketProviders) {
    const scoped = hasModelScopedProtocols(provider);
    const shared = !scoped ? normalizedProviderCapabilities(provider).find(cap => cap.type === "openai_responses") : undefined;
    if (!scoped && (shared?.responsesTransport ?? provider.responsesTransport) === "http") continue;
    for (const model of new Set(core.models)) {
      const capability = scoped ? normalizedProviderCapabilities(provider, model).find(cap => cap.type === "openai_responses") : shared;
      if ((scoped && !capability) || (capability?.responsesTransport ?? provider.responsesTransport) === "http") continue;
      const httpUrl = capability
        ? inferenceEndpoint("openai_responses", normalizeProviderBaseUrl(capability.baseUrl, "openai_responses"), model, capability.endpoint)
        : endpoint(core, "");
      let socketUrl = socketUrls.get(httpUrl);
      if (!socketUrl) {
        const url = new URL(httpUrl);
        if (url.search || url.hash || (url.protocol !== "https:" &&
          !(url.protocol === "http:" && /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname)))) continue;
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        socketUrl = url.href;
        socketUrls.set(httpUrl, socketUrl);
      }
      const route = { path: "/miwu/" + routes.length, client_protocol: "openai-responses-ws",
        upstream_protocol: "openai-responses-ws", upstream_model: model, upstream_url: socketUrl };
      routes.push(route);
      paths.set(socketKey(core.name, model), route);
    }
  }
  return { routes, secrets, paths, providers, plugins };
}

export type RestaiRequest = {
  antigravity?: boolean;
  localClaude?: boolean;
  budget?: RequestBudget;
  lease?: Lease;
  observation?: NativeObservation;
  headerLog?: HostHeaderLog;
  plugins?: RestaiPlugins;
  upload?: RestaiUpload;
  providers: CoreGatewayProvider[];
  internal?: boolean;
  search?: string;
  attemptNumber?: number;
  virtual?: VirtualModelProfileConfig;
  config: AppConfig;
  paths: RestaiRuntime["paths"];
  endpoint: string;
  token: string;
  method: string;
  path: string;
  attempt: UpstreamAttempt;
  target?: ProviderCredentialRoutingTarget;
  providerName?: string;
  signal?: AbortSignal;
};

export async function fetchRestai(input: RestaiRequest): Promise<Response> {
  try {
    return await dispatchRestai(input);
  } catch (error) {
    if (!(error instanceof GatewayHookError)) throw error;
    return Response.json({ error: { message: error.message } }, { status: error.status });
  }
}

// Apply MIWU's cross-protocol defaults only to the private RestAI wire. Hooks,
// adapters and history still see the request in the client's protocol.
function encodeRestaiRequest(client: GatewayProviderProtocol, upstream: GatewayProviderProtocol, source: unknown) {
  let body = source;
  let searchLimit: string | undefined;
  if (client !== upstream && isRecord(source)) {
    if (client === "anthropic_messages") {
      const projected = { ...source };
      delete projected.safeguards;
      delete projected.container;
      const choice = source.tool_choice;
      const tool = Array.isArray(source.tools) && source.tools.length === 1 ? source.tools[0] : undefined;
      // Responses has a single cap for all built-in tools. It represents a
      // per-search cap only when this is the sole, optional tool.
      if (upstream === "openai_responses" && isRecord(tool) &&
        typeof tool.type === "string" && tool.type.startsWith("web_search_") &&
        typeof tool.max_uses === "number" && Number.isSafeInteger(tool.max_uses) && tool.max_uses > 0 &&
        tool.blocked_domains == null && tool.filters == null && tool.external_web_access == null &&
        source.max_tool_calls == null && (choice == null || choice === "auto" || (isRecord(choice) && choice.type === "auto"))) {
        const { max_uses, ...search } = tool;
        searchLimit = String(max_uses);
        projected.tools = [search];
      }
      body = projected;
    } else if (client.startsWith("gemini_") && !upstream.startsWith("gemini_")) {
      const projected = { ...source };
      delete projected.safetySettings;
      delete projected.safety_settings;
      delete projected.cachedContent;
      delete projected.cached_content;
      body = projected;
    } else if (client === "openai_responses" && upstream === "anthropic_messages" &&
      source.max_output_tokens === undefined && source.max_tokens === undefined) {
      body = { ...source, max_output_tokens: 1024 };
    }
  }
  return { payload: JSON.stringify(body), searchLimit };
}

async function dispatchRestai(input: RestaiRequest): Promise<Response> {
  const { attempt, config, path, method } = input;
  const client = requestProtocolForPath(path);
  if (!client || !shouldApplyGatewayRouting(method, path)) {
    return fetchResource(input);
  }
  const parsed = parseJsonObjectSafe(attempt.body);
  if (input.virtual && input.plugins && parsed) {
    const deadline = AbortSignal.timeout(Number(config.API_TIMEOUT_MS) || 600000);
    const signal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline;
    return runVirtualModel(input.plugins, input.virtual, client, parsed, signal, body =>
      fetchRestai({ ...input, signal, budget: undefined, virtual: undefined, attempt: { ...attempt, body: Buffer.from(JSON.stringify(body)) } }));
  }
  let { target, providerName } = input;
  if (!target && input.internal && typeof parsed?.model === "string") {
    const registry = modelRegistryForConfig(config);
    const resolved = registry.resolveProviderModel(parsed.model) ?? registry.resolveUniqueProviderModel(parsed.model);
    const protocol = resolved && providerProtocolForClientProtocol(resolved.provider, client, resolved.model);
    if (resolved && protocol) {
      target = { ...resolved, protocol, source: "model" };
      const candidates = toCoreGatewayProviders(resolved.provider).filter(core => core.type === protocol);
      providerName = candidates.find(p => parsed.model === p.name + "/" + resolved.model)?.name ?? candidates[0]?.name;
    }
  }
  const model = target?.model;
  if (!model || !parsed || !target || !providerName || !target.provider.models.includes(model)) {
    return Response.json({ error: { message: "Unknown or ambiguous provider/model" } }, { status: 400 });
  }
  const headers = attempt.headers ?? {};
  const owner = headers["x-auth-api-key-id"] ?? "";
  const convertedResponse = client === "openai_responses" && target.protocol !== client;
  if (client === "openai_responses" && typeof parsed.previous_response_id === "string") {
    const resource = input.plugins?.resources.get("responses/" + parsed.previous_response_id);
    if (resource && resource.owner !== owner) {
      return Response.json({ error: { message: "Response not found." } }, { status: 404 });
    }
  }
  const scheduler = input.plugins?.scheduler;
  const profileId = input.budget?.profileId ?? profileForApiKey(config, config.APIKEYS?.find(k => k.id === owner))?.id;
  if (!scheduler && profilePool(profileId))
    return Response.json({ error: { message: "Account group requires active scheduling" } }, { status: 403 });
  const claude = target.provider.id === claudePoolId;
  if (claude && (!input.localClaude || input.internal || client !== "anthropic_messages" ||
      target.protocol !== client || !scheduler || (input.lease && !input.lease.claude))) {
    return Response.json({ error: { type: "permission_error", message: "Claude-OAuth requires local Claude Code and active scheduling." } }, { status: 403 });
  }
  if (scheduler && !input.lease) {
    const budget = input.budget ?? scheduler.begin(input.signal, Number(config.API_TIMEOUT_MS));
    budget.profileId ??= profileId;
    if (typeof parsed.previous_response_id === "string" && client === "openai_responses") {
      const resource = input.plugins?.resources.get("responses/" + parsed.previous_response_id);
      const local = input.plugins?.history.hasLocalResponse(owner, parsed.previous_response_id);
      if (resource && (!convertedResponse || !local)) {
        if (budget.pinned && budget.pinned !== resource.name)
          return Response.json({ error: { message: "Response owner mismatch" } }, { status: 409 });
        budget.pinned = resource.name;
      }
      else if (!convertedResponse && !resource && target.provider.credentials?.length) {
        return Response.json({ error: { message: "Unknown response owner" } }, { status: 404 });
      }
    }
    const agent = profileId && config.profile.profiles.find(profile => profile.id === profileId)?.agent;
    const catalog = agent && catalogClient(agent);
    const plan = { budget, provider: target.provider, protocol: target.protocol, model, name: providerName,
      grokResponses: client === "openai_responses" && agent === "grok",
      blockProtocol: catalog && catalog.mode === "launch" && catalog.surface === "cli" &&
        (client === "anthropic_messages" || client === "openai_responses") ? client : undefined,
      body: parsed, headers, usage: estimateLimitUsage(method, attempt.body ?? Buffer.alloc(0)) };
    return scheduler.dispatch(plan, (lease, requestBody) => {
      const selected: Record<string, string> = { ...headers, "x-target-provider": lease.name };
      delete selected["x-target-providers"];
      delete selected["x-miwu-provider-credential-saturated"];
      delete selected["x-miwu-provider-credential-chain"];
      attempt.credentialChain = [lease.name];
      attempt.credentialIds = lease.id ? [lease.id] : undefined;
      attempt.headers = selected;
      const outgoing = requestBody === parsed ? attempt : { ...attempt, body: Buffer.from(JSON.stringify(requestBody)) };
      return dispatchRestai({ ...input, target, lease, attempt: outgoing, signal: budget.signal, providerName: lease.name });
    });
  }
  let body = client === "anthropic_messages" ? structuredClone(parsed) : { ...parsed };
  if (client !== "gemini_generate_content") body.model = model;
  if (client === "anthropic_messages") normalizeAnthropicHistory(body);
  if (client === "anthropic_messages" && target.protocol !== client) {
    body = hoistAnthropicToolResultImages(body).value;
    if (target.protocol === "openai_chat_completions" && Array.isArray(body.messages)) {
      body.messages = body.messages.flatMap(separateChatToolResults);
    }
  }
  // Accept MIWU clients using the Chat alias on the Responses endpoint.
  if (client === "openai_responses" && body.max_tokens !== undefined) {
    body.max_output_tokens ??= body.max_tokens;
    delete body.max_tokens;
  }
  if (convertedResponse && input.plugins) body = input.plugins.history.resolve(owner, body);
  // stream_options belongs to Chat, including when the client is Messages.
  if (client !== "openai_chat_completions" && target.protocol === "openai_chat_completions") delete body.stream_options;
  if (input.antigravity && input.plugins && !input.internal && !/:streamGenerateContent$/i.test(path)) {
    const response = await antigravitySearchResponse(config, client, target, body, input.plugins.serverWeb, owner, providerName, input.signal);
    if (response) return response;
    if (client === "openai_chat_completions") body = withAntigravityImageHint(config, body);
  }
  const originalBody = body;
  const timeout = AbortSignal.timeout(Number(config.API_TIMEOUT_MS) || 600000);
  const signal = input.signal ? AbortSignal.any([timeout, input.signal]) : timeout;
  const serverPlan = input.plugins && await prepareHostedTools(config, client, target, body, input.plugins, owner, signal, parsed);
  if (serverPlan && convertedResponse && input.plugins) {
    serverPlan.transcript.onApproval = snapshot => {
      input.plugins!.history.remember(owner, parsed, originalBody, snapshot, true);
    };
  }
  if (serverPlan) body = serverPlan.body;
  const supportsDeferred = effectiveProviderModelSupportsDeferredTools(target.provider, model);
  const searchPlan = prepareToolSearch(config, client, target.protocol, supportsDeferred, body, {
    handlers: serverPlan?.handlers,
    previous: () => input.plugins?.history.discoveredTools(owner, parsed.previous_response_id) ?? []
  });
  const context = { client, providerName, target, model, parsed, searchPlan, originalBody, serverPlan };
  if (searchPlan) body = searchPlan.body;
  else if (!supportsDeferred) body = withoutDeferredToolFlags(body);
  if (searchPlan?.local || serverPlan?.handlers.size) {
    return runGatewayTools(body, client, signal, turn => sendTurn({ ...input, signal }, context, turn), searchPlan?.local, serverPlan);
  }
  return sendTurn(input, context, body);
}

async function sendTurn(input: RestaiRequest, context: {
  client: GatewayProviderProtocol; providerName: string; target: ProviderCredentialRoutingTarget; model: string;
  serverPlan?: ServerToolPlan;
  parsed: Record<string, unknown>; originalBody: Record<string, unknown>; searchPlan?: ReturnType<typeof prepareToolSearch>;
}, body: Record<string, unknown>): Promise<Response> {
  const { client, providerName, target, model, parsed, searchPlan, originalBody } = context;
  const { attempt, config, path, method } = input;
  const headers = attempt.headers ?? {};
  const owner = headers["x-auth-api-key-id"] ?? "";
  const convertedResponse = client === "openai_responses" && target.protocol !== client;
  const claude = target.provider.id === claudePoolId;
  const names = attempt.credentialChain ?? [providerName];
  const gemini = target.protocol === "gemini_generate_content";
  const stream = client === "gemini_generate_content" && /:streamGenerateContent$/i.test(path);
  const scoped = hasModelScopedProtocols(target.provider);
  const key = (name: string) => routeKey(name, client, scoped || gemini || client === "gemini_generate_content" ? model : "", stream);
  const url = input.paths.get(key(names[0]))?.upstream_url;
  if (!url) throw new Error("RestAI route unavailable for selected provider");
  body = applyMetaTokenFloor({ url, body }).body;
  const session = openCodeSessionHeader(url, headers, body);
  const affinity = !input.plugins && client === "openai_responses" && target.protocol === client
    ? applyResponsesSessionAffinity({ request: { headers, body }, targetProviderConfig: { type: client },
        upstreamRequest: { body, headers, url } })
    : undefined;
  let defaultRequest: ReturnType<typeof encodeRestaiRequest> | undefined;
  const requestHeaders = new Headers({ authorization: "Bearer " + input.token, "content-type": "application/json" });
  const forwarded = clientExtensionHeaders(headers, client === target.protocol, target.protocol);
  if (affinity?.headers?.session_id) forwarded.session_id = affinity.headers.session_id;
  if (session) forwarded["x-opencode-session"] = session;
  for (const [name, value] of Object.entries(forwarded)) {
    requestHeaders.set("x-miwu-field-" + name, value);
  }
  for (const [index, name] of names.entries()) {
    requestHeaders.delete("x-miwu-web-search-limit");
    const route = input.paths.get(key(name));
    if (!route) throw new Error("RestAI route unavailable for selected provider");
    const timeout = Number(config.API_TIMEOUT_MS);
    const signal = timeout > 0
      ? AbortSignal.any([...(input.signal ? [input.signal] : []), AbortSignal.timeout(timeout)])
      : input.signal;
    let response: Response;
    if (!claude && input.observation) {
      attachObservation(requestHeaders, input.observation, target.provider.name, model, protocols[target.protocol], attempt.credentialIds?.[index]);
    } else if (!claude) input.plugins?.trace(config, requestHeaders, headers["x-client-request-id"], input.attemptNumber ?? attempt.index + 1, name, model, route.upstream_url);
    const core = input.providers.find(p => p.name === name && p.type === target.protocol);
    const adapter = core && targetAdapter(input, core, model);
    const lifecycle = input.plugins?.lifecycle;
    const attemptHeaders = { ...headers };
    const before = core && lifecycle?.routesRequests
      ? await lifecycle.beforeUpstream(hookContext(method, path, attemptHeaders, structuredClone(body), core, model))
      : undefined;
    const collect = input.lease?.codex && !adapter && !stream && body.stream !== true && client !== "gemini_interactions";
    const callback = !claude && !adapter && core && input.plugins?.requiresHook(core) ? input.plugins.register(async encoded => {
      const prepared = await input.plugins!.prepare({
        request: { headers: attemptHeaders, body: before ?? parsed }, model, path, sourceAdapterKey: client, targetProviderConfig: core,
        upstreamRequest: { body: encoded, url: route.upstream_url, method }
      });
      if (collect && requestHeaders.has("x-miwu-web-search-limit") && isRecord(prepared.body)) {
        const limit = Number(requestHeaders.get("x-miwu-web-search-limit"));
        prepared.body.max_tool_calls = Math.min(limit, Number(prepared.body.max_tool_calls) || limit);
      }
      if (input.lease?.authorize) {
        try { await input.lease.authorize(prepared.url, prepared.headers ??= {}, prepared.body); }
        catch { throw new GatewayHookError("Local OAuth authorization unavailable", 401); }
      }
      input.lease?.markSent();
      return prepared;
    }) : undefined;
    const query = core && input.plugins?.query(core, model, method, path).toString();
    if (query) requestHeaders.set("x-miwu-query", query);
    else requestHeaders.delete("x-miwu-query");
    if (callback) requestHeaders.set("x-miwu-prepare", callback.id);
    else requestHeaders.delete("x-miwu-prepare");
    try {
      if (claude) {
        const lease = input.lease;
        if (!lease?.claude || !input.plugins || !core || !signal)
          throw new GatewayHookError("Claude OAuth scheduler unavailable", 503);
        const prepared = await input.plugins.prepare({
          request: { headers: attemptHeaders, body: before ?? parsed }, model, path, sourceAdapterKey: client,
          targetProviderConfig: core, upstreamRequest: { body: before ?? body, url: route.upstream_url, method }
        });
        if (!isRecord(prepared.body)) throw new GatewayHookError("Invalid Claude Messages request", 400);
        let status = 401;
        try {
          response = await dispatchClaude(lease.claude, { ...prepared.body, model }, signal, lease.markSent);
          status = response.status;
        } catch (error) {
          if (!signal.aborted) lease.authorizationFailed = true;
          throw error;
        } finally {
          if (!signal.aborted) await recordLocalAttempt(input, target.provider.name, model,
            protocols[target.protocol], lease.id, status);
        }
      } else if (core && adapter) {
        response = await dispatchTargetAdapter(input, adapter, core, protocols[client], attemptHeaders, before ?? body, model, signal);
      } else {
        const outgoing = before != null
          ? encodeRestaiRequest(client, target.protocol, before)
          : (defaultRequest ??= encodeRestaiRequest(client, target.protocol, affinity?.body ?? body));
        if (outgoing.searchLimit) requestHeaders.set("x-miwu-web-search-limit", outgoing.searchLimit);
        if (!callback) input.lease?.markSent();
        let payload = outgoing.payload;
        let wire = route;
        const codec = nativeCodec(input, protocols[client], signal);
        if (collect) {
          const responses = input.paths.get(routeKey(name, "openai_responses", scoped ? model : "", false));
          if (!responses || responses.upstream_url !== route.upstream_url)
            throw new GatewayHookError("Missing Codex Responses route", 400);
          wire = responses;
          const converted = await codec("convert", JSON.parse(payload));
          payload = JSON.stringify({ ...converted, model, stream: true });
        }
        const internal = new URL(wire.path, input.endpoint);
        await applyAccountProxy(input.lease, internal, requestHeaders);
        response = await fetchNativeUpstream(input, internal, {
          body: payload, headers: requestHeaders, method: "POST", redirect: "error", signal
        });
        if (collect) response = await codexJson(response, value => codec("encode-response", value));
      }
    } catch (error) {
      if (error instanceof GatewayHookError || input.signal?.aborted || index + 1 >= names.length) throw error;
      const failedHeaders = new Headers({ "x-gateway-target-provider-name": name });
      if (attempt.credentialIds?.[index]) failedHeaders.set("x-miwu-provider-credential-id", attempt.credentialIds[index]);
      recordProviderCredentialOutcome(config, method, attempt, signal?.aborted ? 504 : 502, failedHeaders);
      continue;
    } finally {
      callback?.release();
    }
    const rejected = callback?.failure();
    if (rejected) {
      await response.body?.cancel();
      throw rejected;
    }
    const resultHeaders = new Headers(response.headers);
    resultHeaders.set("x-gateway-target-provider-name", name);
    resultHeaders.set("x-miwu-provider-protocol", target.protocol);
    const credential = attempt.credentialIds?.[index];
    if (credential) resultHeaders.set("x-miwu-provider-credential-id", credential);
    if (index + 1 < names.length && ([401, 403, 429].includes(response.status) || response.status >= 500)) {
      recordProviderCredentialOutcome(config, method, attempt, response.status, resultHeaders);
      void response.body?.cancel().catch(() => undefined);
      continue;
    }
    const forwarded = new Response(response.body, { status: response.status, headers: resultHeaders });
    const resource = client === "gemini_interactions" ? "interactions" : client === "openai_responses" ? "responses" : undefined;
    const prepared = callback?.prepared();
    const sent = prepared?.body;
    const transformed = core && input.plugins ? await input.plugins.response(forwarded, {
      request: { headers: attemptHeaders, body: before ?? parsed }, model, path, sourceAdapterKey: client, targetProviderConfig: core,
      upstreamRequest: prepared && input.lease?.authorize ? { ...prepared, headers: {} } :
        prepared ?? { body, url: route.upstream_url, method }
    }) : forwarded;
    return adaptRestaiResponse(transformed, {
      anthropic: client === "anthropic_messages",
      restore: context.serverPlan?.handlers.size && client === "openai_responses" ? event => {
        const changed = searchPlan?.restore?.(event);
        if (changed === null) return null;
        return context.serverPlan!.transcript.restoreDeclarations(event) || !!changed;
      } : searchPlan?.restore,
      remember: resource && input.plugins ? (id, value) => {
        input.plugins!.remember(resource + "/" + id, headers, name);
        if (resource === "responses" && (convertedResponse || !isRecord(sent) || sent.store !== false)) {
          if (Array.isArray(value.output) && value.output.some(item => isRecord(item) && item.type === "function_call" &&
            (context.serverPlan?.handlers.has(String(item.name)) || searchPlan?.local?.name === item.name))) return;
          const snapshot = context.serverPlan?.transcript.responseSnapshot(value) ?? value;
          const stored = input.plugins!.history.remember(owner, parsed, searchPlan || context.serverPlan ? originalBody : before ?? body, snapshot, convertedResponse,
            convertedResponse ? undefined : searchPlan?.discovered);
          if (convertedResponse && Array.isArray(value.output) && ["completed", "incomplete"].includes(String(value.status))) {
            value.store = stored === true;
            return true;
          }
        }
      } : undefined
    });
  }
  throw new Error("RestAI credential selection is empty");
}
