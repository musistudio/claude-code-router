import agentHeaders from "../../../../../native/src/public/agent-headers.json";

type ClientHeaders = Record<string, string | string[] | undefined>;

// Only sanitized client fields enter the native transport's private namespace.
// The standalone Rust listener reads the same policy from agent-headers.json.
function allowedClientHeader(name: string, sameProtocol: boolean, target: string) {
  const key = name.replaceAll("_", "-");
  if (agentHeaders.reserved.includes(key) ||
      agentHeaders.reservedPrefixes.some(prefix => key.startsWith(prefix)) ||
      agentHeaders.sensitiveParts.some(part => key.includes(part))) return false;
  if (sameProtocol || name === "user-agent" || name === "idempotency-key") return true;
  if (name === "anthropic-version" || name === "anthropic-beta") return target === "anthropic_messages";
  if (["openai-beta", "openai-project", "openai-organization", "session_id"].includes(name)) {
    return target === "openai_chat_completions" || target === "openai_responses";
  }
  return key.startsWith("x-") && !key.includes("session") &&
    !agentHeaders.convertedPrefixes.some(prefix => key.startsWith(prefix));
}

export function clientExtensionHeaders(headers: ClientHeaders, sameProtocol: boolean, target: string) {
  const hop = new Set<string>();
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== "connection" || !value) continue;
    for (const key of String(value).split(",")) hop.add(key.trim().toLowerCase());
  }
  const forwarded: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const key = name.trim().toLowerCase();
    if (!key || hop.has(key) || !allowedClientHeader(key, sameProtocol, target)) continue;
    if (value !== undefined) forwarded[key] = Array.isArray(value) ? value.join(",") : value;
  }
  return forwarded;
}
