import type { IncomingMessage } from "node:http";
import type { AppConfig } from "../../contracts/app";

export function museModels(ids: string[]) {
  return ids.map(id => ({ id, object: "model", owned_by: "miwu", created: 0, metadata: { "muse-code": {
    name: id, family: "miwu", is_hidden: false, attachment: false, reasoning: false, temperature: false, tool_call: true,
    modalities: { input: ["text"], output: ["text"] }, options: { include: [] }, variants: {}, limit: { context: 128000, output: 8192 }
  } } }));
}

// Muse requests discovery at the host root, without its provider path.
// Only expose the selected global model on loopback. Inference still
// requires a profile-specific client address.
export function globalMuseModels(req: IncomingMessage, config: AppConfig) {
  if (req.method !== "GET" || config.profile.enabled === false ||
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "") ||
      !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? "") ||
      req.headers.origin || req.headers.forwarded || req.headers["x-forwarded-for"] || req.headers["sec-fetch-site"]) return;
  const profile = config.profile.profiles.find(p => p.agent === "muse" && p.enabled && p.scope === "global");
  if (!profile?.model) return;
  return { object: "list", data: museModels([profile.model]) };
}
