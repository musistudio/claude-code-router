import type { DotPage, DotSubscription } from "@miwu/core/agents/codex/app-dot-stream";
import { addVirtualPredictionGate } from "@miwu/core/agents/codex/app-predictions";
import { randomBytes } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { AppConfig, ProfileConfig } from "@miwu/core/contracts/app";
import { codexGatewayBinding, readGatewayJson, registerGatewayClient, type GatewayClient } from "@miwu/core/agents/codex/app-gateway-status";

type Read = (route: "messages" | "activity" | "environment" | "slack-status" | "threads" | "room" | "onboarding" | "access" | "dots" | "primary" | "bootstrap", before?: string) => Promise<unknown>;
const readers = new Map<string, {
  read: Read;
  subscribe: () => Promise<DotSubscription | undefined>;
  identify: (client: GatewayClient) => void;
}>();

// Relay only the native product/version for this launch. The rest of the
// user-agent can contain local system information and client-specific suffixes.
function desktopClient(headers: IncomingHttpHeaders, product: unknown): GatewayClient | undefined {
  const originator = headers.originator;
  if (typeof originator !== "string" || !/^(Codex Desktop|codex_desktop|codex_chatgpt_desktop)$/.test(originator)) return;
  if (typeof product !== "string" || product.length > 128 || !product.startsWith(originator + "/")) return;
  if (/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.+-]+)?$/.test(product.slice(originator.length + 1))) return { originator, userAgent: product };
}

// The shared localhost listener cannot authenticate a profile by name or account ID.
// Only the virtual token generated for this launch carries its random capability.
export function registerNativeGateway(profile: ProfileConfig, readConfig: () => Promise<AppConfig>) {
  const target = codexGatewayBinding(profile);
  if (!target || profile.env?.MIWU_CODEX_GATEWAY_NATIVE !== "1") return;
  const { url, file } = target;
  const key = randomBytes(32).toString("base64url");
  const lifetime = new AbortController();
  const identify = registerGatewayClient(profile, lifetime.signal);
  let client: GatewayClient | undefined;
  const history = profile.env.MIWU_CODEX_GATEWAY_MESSAGES === "1";
  async function active() {
    const { profile: config } = await readConfig();
    const current = config.profiles.find(item => item.id === profile.id);
    const selected = current && codexGatewayBinding(current);
    return readers.has(key) && config.enabled !== false && current?.env?.MIWU_CODEX_GATEWAY_NATIVE === "1" &&
      (!history || current.env?.MIWU_CODEX_GATEWAY_MESSAGES === "1") && selected?.url === url && selected.file === file;
  }
  const pending = new Map<string, Promise<unknown>>();
  let boundRoom: string | undefined;
  const read: Read = async (route, before) => {
    if (!await active()) return null;
    if (route === "messages" && !history) {
      const room = await read("room");
      return object(room) ? { roomId: room.id, items: [] } : null;
    }
    const pageKey = JSON.stringify([route, before]);
    let request = pending.get(pageKey);
    if (!request) {
      request = readGatewayJson(url, file, new URL("/v1/skydive/" + route, url).href, 8 << 20, 9500, before, client)
        .finally(() => pending.delete(pageKey));
      pending.set(pageKey, request);
    }
    const data = await request;
    if (!await active()) return null;
    if (route === "messages") {
      if (!object(data) || typeof data.roomId !== "string" || !Array.isArray(data.items)) return null;
      boundRoom ??= data.roomId;
      if (boundRoom !== data.roomId) return null;
    }
    return data;
  };
  const subscription: DotSubscription = {
    signal: lifetime.signal, read: async () => await read("messages") as DotPage | null
  };
  readers.set(key, { read, subscribe: async () => history && await active() ? subscription : undefined, identify(value) {
    client ??= value;
    identify(client);
  } });
  return { key, dispose: () => { readers.delete(key); lifetime.abort(); } };
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function nativeGatewayRequest(url: URL, method: string | undefined, headers: IncomingHttpHeaders) {
  const denied = { status: 404, data: {} };
  const path = url.pathname.replace(/^\/backend-api\//, "/");
  const resource = /^\/tbo\/([\w~-]{1,256})\/(activity\/topics|environment\/status|channels\/slack)$/.exec(path);
  const threads = /^\/tbo\/([\w~-]{1,256})\/threads$/.exec(path);
  const profile = path !== "/tbo/primary" && /^\/tbo\/([\w~-]{1,256})$/.exec(path);
  const byThread = /^\/tbo\/by-thread\/([\w~-]{1,256})$/.exec(path);
  const room = /^\/messaging\/rooms\/([\w~-]{1,256})(\/messages)?$/.exec(path);
  const route = method === "GET" && path === "/celsius/ws/user" ? "subscribe" :
    method === "GET" && room?.[2] ? "messages" :
    method === "GET" && path === "/wham/onboarding/context" ? "onboarding" :
    method === "GET" && resource ? (resource[2] === "activity/topics" ? "activity" : resource[2] === "environment/status" ? "environment" : "slack-status") :
    method === "GET" && (profile || byThread) ? "primary" :
    method === "GET" && threads ? "threads" : method === "GET" && room ? "room" :
    method === "GET" && /^\/accounts\/check\/v(?:4-2023-04-27|5)$/.test(path) ? "access" :
    method === "POST" && path === "/wham/statsig/bootstrap" ? "bootstrap" :
    method === "GET" && path === "/tbo" ? "dots" : method === "GET" && path === "/tbo/primary" ? "primary" : null;
  if (!route) return denied;
  if (route === "activity") {
    if ([...url.searchParams].some(([k,v]) => !(k === "limit" && v === "25" ||
      ["include_computer_use", "include_attachments"].includes(k) && ["true", "false"].includes(v)))) return denied;
  } else if (route === "environment") {
    if (url.searchParams.size !== 1 || !url.searchParams.get("thread_id")) return denied;
  } else if (room?.[2]) {
    const params = url.searchParams;
    if (params.getAll("before").length + params.getAll("after").length > 1 || params.getAll("limit").length > 1 ||
        ![...params].every(([k,v]) => k === "limit" && ["1", "20", "32"].includes(v) ||
          (k === "before" || k === "after") && /^[!-~]{1,512}$/.test(v))) return denied;
  } else if (route === "threads") {
    if ([...url.searchParams].some(([k,v]) => !(k === "limit" && v === "100" || k === "include_hidden" && v === "false"))) return denied;
  } else if (route !== "access" && url.search && (route !== "dots" || [...url.searchParams].some(([k, v]) =>
    !(k === "limit" && v === "10" || k === "include_room_preview" && v === "false")))) return denied;
  const token = headers.authorization?.match(/^Bearer [\w-]+\.([\w-]+)\.miwu-virtual$/i);
  if (!token || (headers["chatgpt-account-id"] && headers["chatgpt-account-id"] !== "miwu-virtual-account")) return denied;
  try {
    const claims = JSON.parse(Buffer.from(token[1], "base64url").toString());
    const reader = readers.get(claims.miwu_binding);
    const auth = claims["https://api.openai.com/auth"];
    if (!reader || auth?.chatgpt_account_id !== "miwu-virtual-account" || auth.chatgpt_user_id !== "miwu-virtual-user") return denied;
    const client = desktopClient(headers, claims.miwu_client);
    if (client) reader.identify(client);
    if (route === "subscribe") {
      const subscription = await reader.subscribe();
      return subscription ? { status: 200, data: {}, subscription } : denied;
    }
    const data = await reader.read(route, route === "messages" ? url.searchParams.get("before") ?? undefined : undefined);
    if (!object(data)) return denied;
    if (route === "messages" && room && data.roomId === room[1] && Array.isArray(data.items)) {
      // The gateway pages backwards only. Resolve the desktop's delta cursor
      // within the latest page, falling back to that page if the cursor aged out.
      const after = url.searchParams.get("after");
      const index = after ? data.items.findIndex(item => item?.id === after) : -1;
      const limit = Number(url.searchParams.get("limit") ?? 32);
      const items = index < 0 ? data.items.slice(-limit) : data.items.slice(index + 1, index + 1 + limit);
      return { status: 200, data: { items, prev_cursor: null, next_cursor: null } };
    }
    if (route === "onboarding" && "desktop_onboarding_completed_at" in data) return { status: 200, data };
    if (route === "threads" && data.dotId === threads?.[1] && Array.isArray(data.items)) {
      return { status: 200, data: { items: data.items, cursor: null } };
    }
    if (resource) {
      if (data.dotId !== resource[1]) return denied;
      if (route === "activity" && Array.isArray(data.data)) return { status: 200, data: { data: data.data, next_cursor: null } };
      if (route === "environment" && data.threadId === url.searchParams.get("thread_id")) {
        return { status: 200, data: { status: data.status, environmentId: data.environmentId, capabilities: data.capabilities } };
      }
      if (route === "slack-status" && typeof data.connected === "boolean") {
        return { status: 200, data: { connection: data.connected ? {} : null, workspaces: [], reconnect_workspaces: [] } };
      }
      return denied;
    }
    if (profile) {
      if (!object(data.profile) || data.profile.id !== profile[1]) return denied;
      return { status: 200, data: data.profile };
    }
    if (byThread) {
      if (!object(data.profile) || data.profile.active_root_thread_id !== byThread[1]) return denied;
      return { status: 200, data: data.profile };
    }
    if (route === "room" && room && data.id === room[1]) return { status: 200, data };
    if (route === "access" && typeof data.available === "boolean" && typeof data.policy === "boolean") {
      return { status: 200, data: { available: data.available, policy: data.policy } };
    }
    if (route === "bootstrap" && typeof data.statsigPayload === "string") {
      const config = JSON.parse(data.statsigPayload);
      if (!object(config) || !object(config.feature_gates)) return denied;
      addVirtualPredictionGate(config.feature_gates, config.response_format);
      config.user = { userID: auth.chatgpt_user_id, customIDs: { account_id: auth.chatgpt_account_id } };
      return { status: 200, data: { statsigPayload: JSON.stringify(config) } };
    }
    if (route === "dots" && Array.isArray(data.items)) return { status: 200, data: { items: data.items, cursor: null } };
    if (route === "primary" && "selection" in data && "profile" in data) return { status: 200, data };
  } catch {
    return { status: 502, data: {} };
  }
  return denied;
}
