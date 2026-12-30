import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiKeyConfig, ProfileConfig, RequestRouteSelection } from "@miwu/core/contracts/app";
import type { UpstreamFailedAttempt } from "../internal/shared";
import type { RestaiRequest } from "./restai";

// Only acceptGatewayBridge can associate a request with an authenticated
// native ingress. Never derive the handle from a public client request ID.
export const nativeObservations = new WeakMap<IncomingMessage, string>();

// Only a negotiated private bridge may receive diagnostics. An older binary
// would otherwise forward an unknown response header to the public client.
export const routeCaptureHeader = "x-miwu-route-capture";
export const routeCaptures = new WeakSet<IncomingMessage>();

export function routeSelection(profile?: ProfileConfig, decision?: RequestRouteSelection): RequestRouteSelection {
  const short = (s?: string) => s?.slice(0, 256);
  return {
    ...(profile && { profile: { id: profile.id.slice(0, 256), agent: profile.agent, name: profile.name.slice(0, 256) } }),
    source: decision?.source, policyId: short(decision?.policyId),
    ruleId: short(decision?.ruleId), ruleName: short(decision?.ruleName)
  };
}

export function logApiKeyName(key?: ApiKeyConfig) {
  const name = key?.name?.trim() || key?.id;
  return name && name !== key?.key ? name.slice(0, 256) : undefined;
}

export function reportRoute(request: IncomingMessage, response: ServerResponse, selection: RequestRouteSelection,
  apiKeyName: string | undefined, failures?: UpstreamFailedAttempt[]) {
  if (!routeCaptures.has(request) || response.headersSent) return;
  // Never include diagnostics, upstream messages, request bodies or credentials.
  const retries = failures?.slice(-64).map(f => [f.statusCode ?? 0, f.delayMs ?? 0]);
  const encoded = Buffer.from(JSON.stringify({ selection, apiKeyName, retries })).toString("base64url");
  if (encoded.length <= 8192) response.setHeader(routeCaptureHeader, encoded);
}

export type NativeObservation = { id: string; client?: string; requested?: string };
export type HostHeaderLog = { upstream?: Record<string, string | string[]> };

// Host-owned logs use a one-shot private callback, independent of raw body
// tracing. Each dispatch invalidates the previous attempt's snapshot.
export async function fetchNativeUpstream(input: RestaiRequest, url: URL, init: RequestInit & { headers: Headers }) {
  if (!input.headerLog || !input.plugins || input.observation) return fetch(url, init);
  const log = input.headerLog;
  log.upstream = undefined;
  const ticket = input.plugins.registerHeaderLog(log);
  init.headers.set("x-miwu-log-headers", ticket.id);
  try {
    return await fetch(url, init);
  } finally {
    init.headers.delete("x-miwu-log-headers");
    ticket.release();
  }
}

export function attachObservation(
  headers: Headers, observation: NativeObservation, provider: string, model: string, protocol: string, credential = ""
) {
  const { id, client, requested } = observation;
  const target = [provider, model, protocol, credential, client ?? "", requested ?? ""];
  headers.set("x-miwu-observation", id);
  headers.set("x-miwu-observation-target", Buffer.from(JSON.stringify(target)).toString("base64url"));
}

// In-process providers don't make a native upstream call. Report the result
// before routing the next attempt, leaving token capture to the public stream.
export async function recordLocalAttempt(
  input: { endpoint: string; token: string; observation?: NativeObservation },
  provider: string, model: string, protocol: string, credential: string | undefined, status: number
) {
  if (!input.observation) return;
  const headers = new Headers({ authorization: "Bearer " + input.token });
  attachObservation(headers, input.observation, provider, model, protocol, credential);
  try {
    const result = await fetch(new URL("/miwu-resource/local-attempt/" + status, input.endpoint), {
      method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(1000)
    });
    await result.body?.cancel();
  } catch {
    // A missed observation must never replay a completed model call.
  }
}
