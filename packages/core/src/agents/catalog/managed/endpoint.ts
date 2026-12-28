import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { AppConfig } from "../../../contracts/app";
import { profileApiKeyId } from "../../../contracts/profile-key";
import { sdkCompatibleTokenHeaderNames } from "../../../gateway/internal/shared";

// A few desktop clients only accept an endpoint, with no accessible key
// field. Scope its credential to local inference for one enabled profile.
// A new profile key invalidates existing addresses immediately.
const prefix = "/miwu-client/";
const clients = new Set(["dim", "muse", "fx", "ante", "openbot", "craft-agents", "infinitary", "empryo", "oi", "commandcode"]);
export function needsLocalAddress(agent: string) {
  return clients.has(agent);
}

function credential(agent: string, key: string) {
  return createHmac("sha256", key).update("miwu-local-client/v1/" + agent).digest("base64url");
}

export function localAddress(root: string, agent: string, key: string) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(root).hostname)) {
    throw new Error("This client requires a loopback gateway address.");
  }
  return root + prefix + credential(agent, key);
}

// Normalize before plugins, routing or logging. The regular authorizer still
// checks expiry and limits, and the pipeline enforces the model allowlist.
export function normalizeLocalAddress(req: IncomingMessage, config: AppConfig): boolean {
  const url = req.url ?? "";
  if (!url.startsWith(prefix)) return true;
  const peer = req.socket.remoteAddress;
  if (config.profile.enabled === false || !peer || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)
    || req.headers.forwarded || req.headers["x-forwarded-for"] || req.headers.upgrade) return false;
  const match = /^([A-Za-z0-9_-]{43})(\/v1(?:\/(?:models|chat\/completions|responses))?)\/?(?:\?[^#]*)?$/.exec(url.slice(prefix.length));
  if (!match || req.method !== ((match[2] === "/v1" || match[2] === "/v1/models") ? "GET" : "POST")) return false;
  for (const profile of config.profile.profiles) {
    if (!profile.enabled || !(clients.has(profile.agent) ||
      (profile.agent === "nowledge-mem" && profile.scope === "miwu"))) continue;
    if (["dim", "muse", "fx"].includes(profile.agent) && profile.scope !== "global") continue;
    const key = config.APIKEYS.find(item => item.id === profileApiKeyId(profile))?.key;
    if (!key || !timingSafeEqual(Buffer.from(match[1]), Buffer.from(credential(profile.agent, key)))) continue;
    req.url = match[2] === "/v1" ? "/v1/models" : match[2];
    for (const header of sdkCompatibleTokenHeaderNames) delete req.headers[header];
    for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
      if (sdkCompatibleTokenHeaderNames.some(name => name === req.rawHeaders[i].toLowerCase())) req.rawHeaders.splice(i, 2);
    }
    req.headers.authorization = "Bearer " + key;
    return true;
  }
  return false;
}
