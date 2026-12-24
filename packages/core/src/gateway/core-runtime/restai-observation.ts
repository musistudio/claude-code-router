import type { IncomingMessage } from "node:http";

// Only acceptGatewayBridge can associate a request with an authenticated
// native ingress. Never derive the handle from a public client request ID.
export const nativeObservations = new WeakMap<IncomingMessage, string>();

export type NativeObservation = { id: string; client?: string; requested?: string };

export function attachObservation(
  headers: Headers, observation: NativeObservation, provider: string, model: string, protocol: string, credential = ""
) {
  const { id, client, requested } = observation;
  const target = [provider, model, protocol, credential, client ?? "", requested ?? ""];
  headers.set("x-ccr-observation", id);
  headers.set("x-ccr-observation-target", Buffer.from(JSON.stringify(target)).toString("base64url"));
}
