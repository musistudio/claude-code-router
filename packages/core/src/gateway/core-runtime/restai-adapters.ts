import { applyAccountProxy } from "./restai-account-proxy";
import { attachObservation, fetchNativeUpstream } from "./restai-observation";
import { isRecord } from "@miwu/core/gateway/internal/value";
import type { CoreGatewayProvider } from "@miwu/core/gateway/internal/shared";
import { GatewayHookError, hookContext, hookMatches } from "./restai-lifecycle";
import type { RestaiRequest } from "./restai";

type Json = Record<string, unknown>;

export function targetAdapter(input: RestaiRequest, core: CoreGatewayProvider, model: string) {
  const adapters = input.plugins?.lifecycle.list("targetAdapters");
  if (!adapters?.length) return;
  const context = hookContext(input.method, input.path, input.attempt.headers ?? {}, {}, core, model);
  const matches = adapters.filter((adapter) => hookMatches(adapter, context));
  return (
    matches.findLast(
      (a) => a.key === core.type || (Array.isArray(a.providerTypes) && a.providerTypes.includes(core.type)),
    ) ??
    matches.findLast(
      (a) => a.provider === context.targetProvider && (a.providerFallback || (!a.key && !a.providerTypes)),
    )
  );
}

export function nativeCodec(input: RestaiRequest, source: string, signal?: AbortSignal) {
  const auth = { authorization: "Bearer " + input.token, "content-type": "application/json" };
  return async function codec(action: string, value: Json) {
    if (source === "openai-responses") return value;
    const route = new URL("/miwu-resource/" + action + "/" + source, input.endpoint);
    const response = await fetch(route, {
      method: "POST",
      signal,
      redirect: "error",
      headers: auth,
      body: JSON.stringify(value),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new GatewayHookError("RestAI adapter conversion failed.", action === "convert" ? 400 : 502);
    }
    return (await response.json()) as Json;
  };
}

// Custom target adapters control the JSON and a path below their configured
// provider. The native host retains control of origin, proxy and transport.
export async function dispatchTargetAdapter(
  input: RestaiRequest,
  adapter: Json,
  core: CoreGatewayProvider,
  source: string,
  headers: Record<string, string>,
  body: Json,
  model: string,
  signal?: AbortSignal,
) {
  const plugins = input.plugins!;
  const auth = { authorization: "Bearer " + input.token, "content-type": "application/json" };
  const codec = nativeCodec(input, source, signal);
  const standardRequest = await codec(
    "convert",
    source === "gemini" ? { ...body, model, stream: input.path.includes(":streamGenerateContent") } : body,
  );
  const context = { ...hookContext(input.method, input.path, headers, body, core, model), standardRequest };
  const built = await plugins.lifecycle.invoke(adapter, "buildRequestFromStandard", context);
  if (
    !isRecord(built) ||
    typeof built.url !== "string" ||
    !isRecord(built.body) ||
    (built.method && built.method !== "POST") ||
    (built.bodyEncoding && built.bodyEncoding !== "json")
  ) {
    throw new GatewayHookError("A target adapter must return a JSON POST request.", 400);
  }
  const base = new URL(core.baseurl!);
  const url = new URL(built.url);
  const prefix = base.pathname.replace(/\/+$/, "") + "/";
  const suffix = url.pathname.slice(prefix.length);
  if (
    url.origin !== base.origin ||
    url.username ||
    url.password ||
    url.hash ||
    !url.pathname.startsWith(prefix) ||
    !/^[\w.:-]+(?:\/[\w.:-]+)*$/.test(suffix)
  ) {
    throw new GatewayHookError("Target adapter URL is outside the configured provider base.", 400);
  }
  const prepared = await plugins.prepare({
    request: { headers, body },
    path: input.path,
    model,
    targetProviderConfig: core,
    upstreamRequest: {
      method: "POST",
      body: built.body,
      url: url.href,
      headers: isRecord(built.headers)
        ? Object.fromEntries(Object.entries(built.headers).map(([k, v]) => [k, String(v)]))
        : {},
    },
  });
  await input.lease?.authorize?.(prepared.url, prepared.headers ??= {}, prepared.body);
  const route = new URL("/miwu-resource/" + input.providers.indexOf(core) + "/adapter/" + suffix, input.endpoint);
  route.search = url.search;
  for (const [k, v] of plugins.query(core, model, input.method, input.path)) route.searchParams.set(k, v);
  const fields = new Headers(auth);
  if (input.observation) attachObservation(fields, input.observation, core.publicName ?? core.name, model, core.type);
  for (const [name, value] of Object.entries(prepared.headers ?? {})) fields.set("x-miwu-field-" + name, value);
  fields.set("x-miwu-field-content-type", "application/json");
  await applyAccountProxy(input.lease, route, fields);
  input.lease?.markSent();
  const response = await fetchNativeUpstream(input, route, {
    method: "POST",
    signal,
    redirect: "error",
    headers: fields,
    body: JSON.stringify(prepared.body),
  });
  if (!response.ok || response.headers.get("content-type")?.includes("text/event-stream")) return response;
  const standard = await plugins.lifecycle.adapterResponse(adapter, await response.json(), context);
  if (!isRecord(standard)) throw new GatewayHookError("Invalid target adapter response.", 502);
  return Response.json(await codec("encode-response", standard), {
    headers: response.headers,
    status: response.status,
  });
}
