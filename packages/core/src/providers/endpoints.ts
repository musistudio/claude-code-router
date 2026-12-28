import type {
  GatewayProviderCapability, GatewayProviderProbeCandidate, GatewayProviderProtocol
} from "@miwu/core/contracts/app";
import type { ProviderPreset, ProviderPresetEndpoint } from "./presets/types";
import { normalizeProviderBaseUrl, providerUrlMayMatchOrigin } from "./url";

const chat: GatewayProviderProtocol = "openai_chat_completions";
const responses: GatewayProviderProtocol = "openai_responses";
const messages: GatewayProviderProtocol = "anthropic_messages";
const textProtocols: GatewayProviderProtocol[] = [
  chat, responses, messages, "gemini_generate_content", "gemini_interactions"
];

type EndpointPlan = {
  preset?: ProviderPreset;
  endpoints: ProviderPresetEndpoint[];
  inputProtocol?: GatewayProviderProtocol;
};

export type EndpointInput = {
  baseUrl: string;
  presetId?: string;
  capabilities?: GatewayProviderCapability[];
  model?: string;
  forCatalog?: boolean;
};

function matchesOrigin(value: string, origin: string) {
  if (!providerUrlMayMatchOrigin(value, origin)) return false;
  try {
    return new URL(value).origin === origin;
  } catch {
    return false;
  }
}

// OpenCode's OpenAI and Anthropic APIs share a separate model catalog.
export function openCodeCatalogBase(baseUrl: string): string | undefined {
  const base = normalizeProviderBaseUrl(baseUrl);
  const match = /^(https:\/\/opencode\.ai\/inference(?:\/go)?)\/(?:v1|openai\/v1|anthropic(?:\/v1)?)$/.exec(base);
  return match ? match[1] + "/v1" : undefined;
}

// Regional, workspace and subscription domains must stay on the supplied origin.
function regionalEndpoints(url: URL): ProviderPresetEndpoint[] {
  if (url.protocol !== "https:" || url.port) return [];
  const { hostname, origin, pathname } = url;
  if (/^(?:dashscope(?:-intl|-us)?|cn-hongkong\.dashscope|coding\.dashscope|[\w-]+\.[\w-]+\.maas)\.aliyuncs\.com$/.test(hostname)) {
    const coding = hostname === "coding.dashscope.aliyuncs.com";
    return [
      { baseUrl: origin + (coding ? "/v1" : "/compatible-mode/v1"), protocols: coding ? [chat] : [chat, responses] },
      { baseUrl: origin + "/apps/anthropic", protocols: [messages] }
    ];
  }
  const catalog = hostname === "opencode.ai" && openCodeCatalogBase(url.href);
  if (catalog) {
    const prefix = catalog.replace(/\/v1$/, "");
    return [
      { baseUrl: prefix + "/openai/v1", protocols: [chat, responses] },
      { baseUrl: prefix + "/anthropic", protocols: [messages] }
    ];
  }
  if (hostname === "generativelanguage.googleapis.com" && pathname === "/v1beta/openai") {
    return [{ baseUrl: origin + pathname, protocols: [chat] }];
  }
  if (hostname === "api-us.minimax.io") {
    return [
      { baseUrl: origin + "/v1", protocols: [chat, responses] },
      { baseUrl: origin + "/anthropic", protocols: [messages] }
    ];
  }
  return [];
}

function matches(endpoint: ProviderPresetEndpoint, input: string) {
  const base = normalizeProviderBaseUrl(endpoint.baseUrl);
  if (base === input) return true;
  // Both /anthropic and /anthropic/v1 are common SDK bases for /v1/messages.
  return endpoint.protocols.includes(messages) && base.replace(/\/v1$/, "") === input.replace(/\/v1$/, "");
}

/** Only route through exact preset bases, operation URLs and known SDK aliases. */
export function resolveProviderEndpoints(presets: ProviderPreset[], input: EndpointInput): EndpointPlan {
  const selected = presets.find(p => p.id === input.presetId);
  const base = normalizeProviderBaseUrl(input.baseUrl.trim() || selected?.endpoints[0]?.baseUrl || "");
  if (!URL.canParse(base)) return { endpoints: [] };
  const url = new URL(base);
  const origin = url.origin;
  const plans: EndpointPlan[] = [];
  for (const preset of presets) {
    const endpoints: ProviderPresetEndpoint[] = [];
    for (const endpoint of preset.endpoints) {
      if (matchesOrigin(endpoint.baseUrl, origin)) endpoints.push(endpoint);
    }
    if (preset.probeEndpoints) {
      for (const endpoint of preset.probeEndpoints) {
        if (matchesOrigin(endpoint.baseUrl, origin)) endpoints.push(endpoint);
      }
    }
    if (preset.id === "deepseek" && base === "https://api.deepseek.com/v1") {
      // DeepSeek also accepts the versioned SDK base for Chat.
      plans.push({ preset, endpoints: endpoints.map(ep => ep.protocols.includes(chat) ? { ...ep, baseUrl: base } : ep) });
    } else if (preset.id === "gemini" && base === "https://generativelanguage.googleapis.com/v1beta") {
      plans.push({ preset, endpoints });
    } else if (endpoints.some(ep => matches(ep, base))) {
      plans.push({ preset, endpoints });
    }
  }
  const explicit = plans.find(plan => selected && plan.preset === selected);
  let plan: EndpointPlan;
  if (explicit || plans.length === 1) {
    plan = explicit ?? plans[0];
  } else if (plans.length > 1) {
    // Shared GLM Messages / Responses bases don't identify the Chat billing plan.
    const endpoints = plans[0].endpoints.filter(ep => plans.every(other =>
      other.endpoints.some(item => item.baseUrl === ep.baseUrl && ep.protocols.every(p => item.protocols.includes(p)))));
    plan = { endpoints };
  } else {
    const endpoints = regionalEndpoints(url);
    plan = { endpoints: endpoints.some(ep => matches(ep, base)) || openCodeCatalogBase(base) === base ? endpoints : [] };
  }
  const exact = plan.endpoints.find(ep => normalizeProviderBaseUrl(ep.baseUrl) === base)
    ?? plan.endpoints.find(ep => matches(ep, base));
  return { ...plan, inputProtocol: urlProtocol(input.baseUrl) ?? (exact ?? plan.endpoints[0])?.protocols[0] };
}

function urlProtocol(raw: string): GatewayProviderProtocol | undefined {
  const path = raw.split(/[?#]/)[0].trim().replace(/\/+$/, "").toLowerCase();
  if (path.endsWith("/messages")) return messages;
  if (path.endsWith("/chat/completions")) return chat;
  if (path.endsWith("/responses")) return responses;
  if (path.endsWith("/interactions")) return "gemini_interactions";
  if (path.endsWith(":generatecontent") || path.endsWith(":streamgeneratecontent")) return "gemini_generate_content";
  return undefined;
}

/** Within a model, prefer its override, then a manual address, then a verified address. */
export function providerCapabilityPriority(cap: GatewayProviderCapability, model?: string): number {
  const scope = model && !cap.models ? 3 : 0;
  return scope + (cap.source === "preset" ? 2 : cap.source === "detected" ? 1 : 0);
}

export function providerEndpointCandidates(presets: ProviderPreset[], input: EndpointInput): GatewayProviderProbeCandidate[] {
  const baseUrl = input.baseUrl.trim();
  const { endpoints, preset } = resolveProviderEndpoints(presets, input);
  const candidates: GatewayProviderProbeCandidate[] = [];
  const used = new Set<GatewayProviderProtocol>();
  const locked = preset?.id === "nvidia" || preset?.id === "gemini";
  const normalized = input.capabilities?.length ? normalizeProviderBaseUrl(baseUrl) : "";
  const origin = normalized && URL.canParse(normalized) ? new URL(normalized).origin : undefined;
  const saved = origin ? (input.capabilities ?? []).filter(cap =>
    (!cap.models || (input.forCatalog ? cap.models.length : input.model && cap.models.includes(input.model))) &&
    matchesOrigin(cap.baseUrl, origin))
    .sort((a, b) => providerCapabilityPriority(a, input.model) - providerCapabilityPriority(b, input.model)) : [];
  for (const type of textProtocols) {
    const declared = endpoints.some(ep => ep.protocols.includes(type));
    if (locked && !declared) continue;
    const addresses = new Set<string>();
    for (const cap of saved) {
      if (cap.type !== type || addresses.has(cap.baseUrl)) continue;
      if (!cap.models && cap.source === "preset" && declared) continue;
      addresses.add(cap.baseUrl);
      candidates.push({ baseUrl: cap.baseUrl, protocols: [type], source: "custom",
        ...(cap.endpoint ? { preferredEndpoint: cap.endpoint } : {}) });
      used.add(type);
      if (!input.forCatalog) break;
    }
  }
  // Keep broad discovery for single-address relays whose preset only specifies defaults.
  const discover = endpoints.length === 1 && preset && !locked && !["mistral", "openai"].includes(preset.id);
  for (const endpoint of endpoints) {
    const protocols = (discover ? textProtocols : endpoint.protocols).filter(type => !used.has(type));
    if (!protocols.length) continue;
    candidates.push({ ...endpoint, protocols, declaredProtocols: endpoint.protocols, source: "preset" });
    protocols.forEach(type => used.add(type));
  }
  if (!endpoints.length) {
    const protocols = textProtocols.filter(type => !used.has(type));
    if (protocols.length) candidates.push({ baseUrl, protocols, source: "custom" });
  }
  return candidates;
}

/** Used for manual selections only. Probe-only endpoints don't add default protocols. */
export function providerProtocolBase(presets: ProviderPreset[], input: EndpointInput, type: GatewayProviderProtocol): string {
  const match = resolveProviderEndpoints(presets, input).endpoints.find(ep => ep.protocols.includes(type));
  return normalizeProviderBaseUrl(match?.baseUrl ?? input.baseUrl, type);
}

export function rebaseProviderCapabilities(
  presets: ProviderPreset[], capabilities: GatewayProviderCapability[] | undefined, previous: string, next: string
): GatewayProviderCapability[] | undefined {
  const old = normalizeProviderBaseUrl(previous);
  if (old === normalizeProviderBaseUrl(next)) return capabilities;
  return capabilities?.map(cap => {
    const type = textProtocols.find(protocol => protocol === cap.type);
    if (!type) return cap;
    // A hand-configured secondary endpoint is independent of the primary address.
    if (!cap.source && normalizeProviderBaseUrl(cap.baseUrl, type) !== normalizeProviderBaseUrl(old, type)) return cap;
    return { type, baseUrl: providerProtocolBase(presets, { baseUrl: next }, type),
      ...(cap.models ? { models: cap.models } : {}), source: "preset" };
  });
}

export function inferenceEndpoint(type: GatewayProviderProtocol, base: string, model: string, verified?: string): string {
  switch (type) {
    case "openai_chat_completions": return base + "/chat/completions";
    case "openai_responses": return base.endsWith("/responses") ? base : base + "/responses";
    case "anthropic_messages": return verified === base + "/messages" ? verified : base + "/v1/messages";
    case "gemini_generate_content":
    case "gemini_interactions": {
      if (type === "gemini_interactions" && verified === base + "/v1/interactions") return verified;
      const prefix = /\/v1(beta)?$/i.test(base) ? base : base + "/v1beta";
      return type === "gemini_interactions"
        ? prefix + "/interactions"
        : prefix + "/models/" + encodeURIComponent(model.replace(/^models\//i, "")) + ":generateContent";
    }
  }
}
