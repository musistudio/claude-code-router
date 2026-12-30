import { applyAccountProxy } from "./restai-account-proxy";
import { profilePool } from "@miwu/core/accounts/groups";
import { codexImageModel } from "@miwu/core/contracts/mcp";
import { estimateLimitUsage } from "@miwu/core/gateway/limits/window-limiter";
import { attachObservation, fetchNativeUpstream } from "./restai-observation";
import { hookContext } from "./restai-lifecycle";
import { isRecord } from "@miwu/core/gateway/internal/value";
import { profileForApiKey } from "@miwu/core/profiles/model-allowlist";
import { modelRegistryForConfig } from "@miwu/core/routing/model-registry";
import { toCoreGatewayProviders } from "@miwu/core/providers/runtime-topology";
import type { RestaiRequest } from "./restai";
import type { CoreGatewayProvider } from "@miwu/core/gateway/internal/shared";

function failure(message: string, status = 400) {
  return Response.json({ error: { message } }, { status });
}

function resourceProtocol(provider: CoreGatewayProvider, path: string) {
  if (path === "embeddings") return provider.type === "openai_chat_completions" || provider.type === "openai_responses";
  if (path.startsWith("images/")) return provider.type === "openai_image_generations";
  if (path === "videos" || path.startsWith("videos/")) return provider.type === "openai_video_generations" || provider.type === "xai_video_generations";
  if (path.startsWith("interactions/")) return provider.type === "gemini_interactions";
  if (path.startsWith("responses/")) return provider.type === "openai_responses";
  return false;
}

export async function fetchResource(input: RestaiRequest): Promise<Response> {
  const { plugins, providers, config, attempt, method } = input;
  const path = input.path.replace(/^\/(?:v1(?:beta)?\/)?/, "").replace(/\/$/, "");
  if (!plugins || !/^(?:embeddings|images\/(?:edits|generations)|videos(?:\/[\w.:-]+(?:\/content)?)?|(?:interactions|responses)\/[\w.:-]+(?:[/:]cancel)?|responses\/[\w.:-]+\/input_items)$/.test(path)) {
    return failure("Unsupported RestAI endpoint", 404);
  }
  const creatingVideo = method === "POST" && (path === "videos" || path === "videos/generations");
  const headers = attempt.headers ?? {};
  const owner = headers["x-auth-api-key-id"] ?? "";
  const local = plugins.history.resource(owner, method, path);
  if (local) {
    if (method === "DELETE" && local.ok && plugins.resources.get(path)?.owner === owner) plugins.resources.delete(path);
    return local;
  }
  const registry = modelRegistryForConfig(config);
  const profile = profileForApiKey(config, config.APIKEYS.find(item => item.id === headers["x-auth-api-key-id"]));
  const codex = method === "POST" && path.startsWith("images/") && headers["x-codex-image-turn-id"] &&
    codexImageModel(config, profile);
  let body: Record<string, unknown> = {};
  if (attempt.body?.length) {
    try { body = JSON.parse(attempt.body.toString()); } catch { return failure("Invalid resource JSON"); }
    if (!isRecord(body)) return failure("Invalid resource JSON");
  }
  const selector = codex || (input.internal && headers["x-target-model"]) || (typeof body.model === "string" ? body.model : "");
  if (path === "embeddings" && (method !== "POST" || !selector || body.input == null)) {
    return failure("Embeddings require POST, model and input");
  }
  const resolved = registry.resolveProviderModel(selector);
  const names = resolved ? toCoreGatewayProviders(resolved.provider).map(p => p.name)
    : input.internal && headers["x-target-provider"] ? [headers["x-target-provider"]] : undefined;
  const model = resolved?.model ?? selector;
  const saved = plugins.resources.get(path.replace(/(?:\/|:)cancel$|\/(?:content|input_items)$/, ""));
  if (saved && saved.owner !== (headers["x-auth-api-key-id"] ?? "")) return failure("Resource not found", 404);
  const candidates = providers.filter(p => resourceProtocol(p, path) && (!input.lease || p.name === input.lease.name) &&
    (!names || names.includes(p.name)) &&
    (!saved || saved.name === p.name) && (!model || p.models.includes(model)));
  if (codex && (!resolved || !candidates.length)) return failure(`Codex image model "${codex}" is unavailable. Choose a model from an enabled Images API provider.`);
  if (!candidates.length || (!names && !saved && candidates.length > 1)) return failure("Unknown or ambiguous resource provider");
  const scheduler = plugins.scheduler;
  if (!scheduler && profilePool(input.budget?.profileId ?? profile?.id)) return failure("Account group requires active scheduling", 403);
  if (scheduler && !input.lease) {
    const provider = resolved?.provider ?? config.Providers.find(p => toCoreGatewayProviders(p).some(c => c.name === candidates[0].name));
    if (!provider) return failure("Unknown resource provider", 404);
    const budget = input.budget ?? scheduler.begin(input.signal, Number(config.API_TIMEOUT_MS));
    budget.profileId ??= profile?.id;
    budget.oneShot = true;
    budget.pinned = saved?.name ?? budget.pinned;
    const usage = estimateLimitUsage(method, attempt.body ?? Buffer.alloc(0));
    usage.imageCount = Math.max(usage.imageCount, input.upload?.imageCount ?? 0);
    return scheduler.dispatch({ budget, provider, model, protocol: candidates[0].type, name: candidates[0].name, headers, body, usage },
      lease => fetchResource({ ...input, lease, signal: budget.signal }));
  }
  if (model) body.model = model;
  const grok = codex && model.split("/").at(-1)?.toLowerCase().startsWith("grok-imagine-image");
  if (grok) {
    const { background, output_format, images, quality, size, ...rest } = body;
    if (background === "transparent" || output_format === "gif") return failure("Grok Imagine does not support transparent backgrounds or GIFs in Codex.");
    const references = Array.isArray(images) ? images.map(image => isRecord(image) ? { type: "image_url", url: image.image_url } : image) : [];
    body = { ...rest, ...(references.length === 1 ? { image: references[0] } : references.length ? { images: references } : {}), response_format: "b64_json" };
  }
  for (const [i, core] of candidates.entries()) {
    const requestHeaders = { ...headers };
    const prepared = await plugins.lifecycle.beforeUpstream(hookContext(method, input.path, requestHeaders, { ...body }, core, model));
    const context = { request: { body: prepared, headers: requestHeaders }, path: input.path, model, sourceAdapterKey: core.type, targetProviderConfig: core,
      upstreamRequest: { body: prepared, method, url: core.baseurl + "/" + path } };
    const result = await plugins.prepare(context);
    await input.lease?.authorize?.(result.url, result.headers ??= {}, result.body);
    const fields = new Headers({ authorization: "Bearer " + input.token, "x-miwu-field-content-type": "application/json" });
    for (const [key, value] of Object.entries(result.headers ?? {})) fields.set("x-miwu-field-" + key, value);
    if (input.observation) attachObservation(fields, input.observation, core.publicName ?? core.name, model, "openai");
    if (input.upload) fields.delete("x-miwu-field-content-type");
    const url = new URL("/miwu-resource/" + providers.indexOf(core) + "/" + path, input.endpoint);
    for (const [name, value] of new URLSearchParams(input.search)) {
      if (["alt", "stream", "include", "include_input", "starting_after", "page_token", "page_size", "limit", "after", "before", "order"].includes(name)) url.searchParams.append(name, value);
    }
    for (const [name, value] of plugins.query(core, model, method, input.path)) url.searchParams.set(name, value);
    await applyAccountProxy(input.lease, url, fields);
    input.lease?.markSent();
    const raw = await fetchNativeUpstream(input, url, {
      method, signal: input.signal, headers: fields, redirect: "error",
      body: input.upload ? input.upload.encode(result.body) : method === "POST" && attempt.body?.length ? JSON.stringify(result.body) : undefined
    });
    const response = await plugins.response(raw, { ...context, upstreamRequest: input.lease?.authorize ? { ...result, headers: {} } : result });
    if (i + 1 < candidates.length && ([401, 403, 429].includes(response.status) || response.status >= 500)) {
      await response.body?.cancel();
      continue;
    }
    const outputHeaders = new Headers(response.headers);
    if (response.ok && method === "DELETE" && path.startsWith("responses/")) {
      plugins.history.deleted(owner, path.slice("responses/".length));
      plugins.resources.delete(path);
    }
    outputHeaders.set("x-gateway-target-provider-name", core.name);
    if (response.ok && (grok || creatingVideo)) {
      const json = await response.json() as Record<string, unknown>;
      if (grok) json.created ??= Math.floor(Date.now() / 1000);
      const id = json.request_id ?? json.id;
      if (typeof id === "string" && creatingVideo) plugins.remember("videos/" + id, headers, core.name);
      outputHeaders.delete("content-length");
      return Response.json(json, { headers: outputHeaders });
    }
    return new Response(response.body, { status: response.status, headers: outputHeaders });
  }
  return failure("No provider available", 502);
}
