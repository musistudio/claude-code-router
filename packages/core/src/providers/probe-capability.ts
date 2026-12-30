import type { GatewayProviderCapability, GatewayProviderProbeProtocolResult } from "../contracts/app";

// The row's supported flag describes HTTP only. A socket can succeed on a
// different candidate path, so use its own address when HTTP failed.
export function verifiedProbeCapability(row: GatewayProviderProbeProtocolResult): GatewayProviderCapability | undefined {
  const { protocol: type, codexWs } = row;
  if (type === "openai_responses" && codexWs?.supported && !row.supported) {
    const endpoint = codexWs.endpoint.replace(/^ws/, "http");
    const baseUrl = endpoint.replace(/\/responses\/?$/, "");
    return { type, baseUrl, endpoint, responsesTransport: "websocket", source: "detected" };
  }
  if (!row.supported || !row.baseUrl) return undefined;
  const result: GatewayProviderCapability = { type, baseUrl: row.baseUrl, endpoint: row.endpoint, source: "detected" };
  if (type === "openai_responses" && codexWs) {
    result.responsesTransport = codexWs.supported ? "both" : "http";
  }
  return result;
}
