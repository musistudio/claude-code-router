import type { nativeGatewayRequest } from "@miwu/core/agents/codex/app-native-gateway";
import { codexPredictionConfig, virtualPredictionBootstrap } from "@miwu/core/agents/codex/app-predictions";
import { attachDotStream } from "@miwu/core/agents/codex/app-dot-stream";
import { appendFile, mkdir } from "node:fs/promises";
import { createServer as createHttpServer, type RequestListener } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import path from "node:path";

export type CodexVirtualRoute = {
  /** Literal pathname prefix match, checked against the request pathname. */
  prefix?: string;
  /** Regular expression source matched against the request pathname. */
  pattern?: string;
  /** Extra response headers (e.g. Set-Cookie for devicecheck registration). */
  headers?: Record<string, string>;
  /** Dynamic body builder for account-scoped responses. */
  bodyFor?: (context: { accountId: string; authorization?: string; language?: string }) => unknown;
  body?: unknown;
};

const VIRTUAL_ACCOUNT_ID = "miwu-virtual-account";

// Distinguish local, static configuration from a bound gateway read. This
// marker alone never authorizes access to the gateway or private account data.
function virtualPredictionIdentity(accountId: string, authorization?: string) {
  const token = authorization?.match(/^Bearer [\w-]+\.([\w-]+)\.miwu-virtual$/i);
  if (!token || accountId !== VIRTUAL_ACCOUNT_ID) return;
  try {
    const claims = JSON.parse(Buffer.from(token[1], "base64url").toString("utf8"));
    const auth = claims?.["https://api.openai.com/auth"];
    if (auth?.chatgpt_account_id === accountId && auth.chatgpt_user_id === "miwu-virtual-user") {
      return { bound: "miwu_binding" in claims };
    }
  } catch { /* Unrecognized virtual token. */ }
}

/**
 * Responses served by the local net responder instead of the ChatGPT backend.
 * The 26.1002+ desktop app gates the Codex composer on workspace and usage
 * state fetched over the desktop API layer, which the stdio middleware cannot
 * reach. With CODEX_API_BASE_URL pointed at this responder (an official app
 * hook that also permits localhost), these routes keep that state healthy for
 * a virtual account. Anything not listed here is answered with a 404 and
 * recorded to the responder log so missing routes can be added deliberately.
 */
export function codexVirtualAccountRoutes(usageFor?: CodexVirtualRoute["bodyFor"]): CodexVirtualRoute[] {
  return [
    ...(usageFor ? [{ pattern: "^/(?:backend-api/)?wham/usage$", bodyFor: usageFor, headers: { "cache-control": "private, no-store" } }] : []),
    {
      // Account discovery (Kb schema in the app). A non-workspace structure
      // keeps the whole workspace-policy gate hidden; entries echo the account
      // id from the request so real bridged identities resolve too.
      prefix: "/wham/accounts/check",
      bodyFor: ({ accountId }) => ({
        accounts: [
          {
            id: accountId,
            account_user_id: `user__${accountId}`,
            account_user_role: "account-owner",
            structure: "personal",
            plan_type: "plus",
            is_zdr: false,
            is_openai_internal: false,
            can_access_with_session: true,
            enable_account_switching: false,
            is_deactivated: false,
            name: "miwu"
          }
        ],
        default_account_id: accountId,
        account_ordering: [accountId]
      })
    },
    {
      // Account inventory (AV record schema): the app resolves home access by
      // looking up the authenticated account id in the accounts map, so the
      // record is keyed by the requested account id.
      prefix: "/accounts/check/",
      bodyFor: virtualAccountInventory
    },
    {
      prefix: "/backend-api/accounts/check/",
      bodyFor: virtualAccountInventory
    },
    {
      // Workspace settings (cy schema). beta_settings is required by the app
      // schema; an empty list leaves the workspace_policy flag absent, which
      // also keeps the policy gate hidden.
      pattern: "^/accounts/[^/]+/settings$",
      body: {
        beta_settings: [],
        permissions: null,
        member_profiles_enabled: false
      }
    },
    {
      prefix: "/accounts/optimized/check",
      // This endpoint returns one account detail, unlike the versioned
      // accounts/check inventory. The composer reads account_user directly.
      bodyFor: virtualAccountDetails
    },
    {
      // DeviceCheck registration: the app posts here before attaching device
      // tokens and requires a 2xx that sets the `_devicecheck` cookie; a miss
      // poisons every request that carries a device token (including the
      // account inventory) with devicecheck_registration_http_failed.
      prefix: "/devicecheck",
      headers: { "set-cookie": "_devicecheck=miwu-virtual-device; Path=/; SameSite=Lax" },
      body: {}
    }
  ];
}

function virtualAccountInventory({ accountId }: { accountId: string }) {
  return {
    accounts: {
      [accountId]: virtualAccountDetails({ accountId })
    },
    default_account_id: accountId,
    account_ordering: [accountId]
  };
}

function virtualAccountDetails({ accountId }: { accountId: string }) {
  return {
    account: {
      account_id: accountId,
      account_user_id: `user__${accountId}`,
      account_user_role: "account-owner",
      structure: "personal",
      plan_type: "plus",
      is_zdr: false,
      is_openai_internal: false,
      account_residency_region: null,
      is_fedramp_compliant_workspace: false,
      is_deactivated: false,
      has_previously_paid_subscription: false
    },
    account_user: {
      is_trial: false,
      seat_type: "full",
      trial_state: null,
      trial_expires_at: null,
      pending_seat_upgrade_request: false
    },
    entitlement: {
      has_active_subscription: true,
      subscription_plan: "chatgptplusplan"
    },
    last_active_subscription: { subscription_id: null },
    features: [],
    can_access_with_session: true
  };
}

export function matchCodexVirtualRoute(
  pathname: string,
  routes: CodexVirtualRoute[] = codexVirtualAccountRoutes()
): CodexVirtualRoute | undefined {
  if (!pathname.startsWith("/")) return undefined;
  for (const route of routes) {
    if (route.prefix && (pathname === route.prefix || pathname.startsWith(route.prefix))) return route;
    if (route.pattern && new RegExp(route.pattern).test(pathname)) return route;
  }
  return undefined;
}

/**
 * The desktop app attaches auth only to `localhost` or `localhost:8000`
 * literally, so the responder must own the fixed dev port.
 */
export const CODEX_APP_NET_RESPONDER_PORT = 8000;

export function codexAppApiBaseUrl(port: number = CODEX_APP_NET_RESPONDER_PORT, secure = true): string {
  return `${secure ? "https" : "http"}://localhost:${port}`;
}

async function appendResponderLog(logPath: string, entry: Record<string, unknown>): Promise<void> {
  try {
    await mkdir(path.dirname(logPath), { recursive: true });
    await appendFile(logPath, JSON.stringify({ ts: Date.now(), ...entry }) + "\n", "utf8");
  } catch {
  }
}

export type CodexAppNetResponder = {
  port: number;
  baseUrl: string;
  close(): void;
};

const responders = new Map<number, Promise<CodexAppNetResponder>>();

/** Share the desktop API listener across profile launches in this miwu process. */
export function ensureCodexAppNetResponder(options: Parameters<typeof startCodexAppNetResponder>[0]): Promise<CodexAppNetResponder> {
  const existing = responders.get(options.listenPort);
  if (existing) return existing;
  const pending = startCodexAppNetResponder(options).then((responder) => ({
    ...responder,
    close() {
      if (responders.get(options.listenPort) === pending) responders.delete(options.listenPort);
      responder.close();
    }
  })).catch((error) => {
    if (responders.get(options.listenPort) === pending) responders.delete(options.listenPort);
    throw error;
  });
  responders.set(options.listenPort, pending);
  return pending;
}

/**
 * Loopback HTTP(S) responder for the MIWU-launched ChatGPT app. Pointed at via
 * the CODEX_API_BASE_URL environment variable (honored by the app's desktop
 * API URL builder), it serves the virtual-account routes locally and records
 * every other request for further route discovery.
 */
export async function startCodexAppNetResponder(options: {
  listenPort: number;
  logPath: string;
  routes?: CodexVirtualRoute[];
  nativeGatewayRequest?: typeof nativeGatewayRequest;
  pluginDirectory?: (url: URL, context: { accountId: string; authorization?: string }) => Promise<unknown>;
  appServerRead?: (authorization: string | undefined, input: unknown) => Promise<unknown>;
  tls?: { cert: string; key: string };
}): Promise<CodexAppNetResponder> {
  const routes = options.routes ?? codexVirtualAccountRoutes();
  const logPath = options.logPath;
  let streams: ReturnType<typeof attachDotStream> | undefined;

  const handleRequest: RequestListener = (request, response) => {
    void (async () => {
      const url = new URL(request.url || "/", "http://localhost");
      const route = matchCodexVirtualRoute(url.pathname, routes);
      const accountId = String(request.headers["chatgpt-account-id"] || VIRTUAL_ACCOUNT_ID);
      const apiPath = url.pathname.replace(/^\/backend-api\//, "/");
      if (apiPath === "/wham/predictions/config" || apiPath === "/wham/statsig/bootstrap") {
        // These endpoints serve only the local virtual identity. Never log
        // bootstrap bodies or send prediction prompts to the account gateway.
        request.resume();
        response.setHeader("cache-control", "private, no-store");
        const bootstrap = apiPath === "/wham/statsig/bootstrap";
        const identity = virtualPredictionIdentity(accountId, request.headers.authorization);
        if (!identity || request.method !== (bootstrap ? "POST" : "GET") || url.search) {
          response.writeHead(404).end();
          return;
        }
        if (bootstrap && identity.bound) {
          // An invalid or expired launch binding must keep its original denial.
          const upstream = await options.nativeGatewayRequest?.(url, request.method, request.headers);
          response.writeHead(upstream?.status ?? 404, { "content-type": "application/json" }).end(JSON.stringify(upstream?.data ?? {}));
          return;
        }
        const data = bootstrap ? virtualPredictionBootstrap(accountId) : codexPredictionConfig;
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
        return;
      }
      // Keep private plugin IDs, search queries and socket capabilities out of logs.
      if (/^\/(?:backend-api\/)?ps\/plugins(?:\/|$)/.test(url.pathname) || url.pathname.startsWith("/__miwu/codex/dot/")) {
        request.resume();
        response.setHeader("cache-control", "private, no-store");
        if (options.tls && options.pluginDirectory && request.method === "GET" && !url.pathname.startsWith("/__miwu/")) {
          const data = await options.pluginDirectory(url, { accountId, authorization: request.headers.authorization }).catch(() => undefined);
          if (data) {
            response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
            return;
          }
        }
        response.writeHead(404).end();
        return;
      }
      // Never log the middleware's private requests, including malformed ones.
      if (url.pathname === "/__miwu/codex/read") {
        response.setHeader("cache-control", "no-store");
        if (!options.tls || !options.appServerRead || request.method !== "POST" || request.headers.origin) {
          request.resume();
          response.writeHead(404).end();
          return;
        }
        let body = "";
        request.setEncoding("utf8");
        for await (const chunk of request) {
          body += chunk;
          if (body.length > 4096) { response.writeHead(413).end(); return; }
        }
        try {
          const data = await options.appServerRead(request.headers.authorization, JSON.parse(body));
          if (data) {
            response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
            return;
          }
        } catch { /* The middleware falls back to app-server on unavailable reads. */ }
        response.writeHead(404).end();
        return;
      }
      if (options.nativeGatewayRequest && /^\/(?:backend-api\/)?(?:celsius\/ws\/user|tbo(?:\/[\w~-]+|\/by-thread\/[\w~-]+|\/[\w~-]+\/(?:threads|activity\/topics|environment\/status|channels\/slack))?|messaging\/rooms\/[\w~-]+(?:\/messages)?|wham\/onboarding\/context)$/.test(url.pathname)) {
        request.resume();
        const result = await options.nativeGatewayRequest(url, request.method, request.headers);
        const { status, data } = result;
        if ("subscription" in result && result.subscription) {
          const websocket_url = streams?.url(result.subscription);
          if (!websocket_url) { response.writeHead(404).end(); return; }
          response.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-store" });
          response.end(JSON.stringify({ websocket_url }));
          return;
        }
        await appendResponderLog(logPath, { event: "native-read", method: request.method, url: url.pathname.replace(/(tbo(?:\/by-thread)?|messaging\/rooms)\/[\w~-]+(\/threads|\/messages|\/activity\/topics|\/environment\/status|\/channels\/slack)?$/, "$1/[redacted]$2"), status });
        response.writeHead(status, { "content-type": "application/json", "cache-control": "private, no-store" });
        response.end(JSON.stringify(data));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > 1024 * 1024) break;
        chunks.push(buffer);
      }
      const requestBody = Buffer.concat(chunks).toString("utf8");
      const privatePath = /^\/(?:backend-api\/)?(tbo|messaging\/rooms)\//.exec(url.pathname);
      await appendResponderLog(logPath, {
        event: route ? "virtual-response" : "not-found",
        method: request.method,
        host: request.headers.host,
        url: privatePath ? "/" + privatePath[1] + "/[redacted]" : url.pathname,
        accountId,
        body: requestBody && !privatePath ? requestBody.slice(0, 4096) : undefined
      });
      if (route) {
        let value = route.bodyFor ? await route.bodyFor({ accountId, authorization: request.headers.authorization, language: request.headers["accept-language"] }) : route.body;
        if (options.nativeGatewayRequest && route.bodyFor === virtualAccountInventory && accountId === VIRTUAL_ACCOUNT_ID) {
          const { status, data } = await options.nativeGatewayRequest(url, request.method, request.headers);
          if (status === 200 && "available" in data && "policy" in data && typeof data.available === "boolean") {
            const detail = virtualAccountDetails({ accountId });
            value = { ...virtualAccountInventory({ accountId }), accounts: { [accountId]: {
              ...detail, account: { ...detail.account, tbo_config: { tbo_available: data.available } },
              features: data.policy ? ["dot_account_access_policy"] : []
            } } };
          }
        }
        const body = JSON.stringify(value);
        response.writeHead(200, {
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(body)),
          ...(route.headers || {})
        });
        response.end(body);
      } else {
        const body = JSON.stringify({ error: "miwu-net-responder", path: url.pathname });
        response.writeHead(404, { "content-type": "application/json" });
        response.end(body);
      }
    })().catch(() => {
      response.destroy();
    });
  };
  const secure = options.tls && createHttpsServer(options.tls, handleRequest);
  if (secure && options.nativeGatewayRequest) streams = attachDotStream(secure);
  const server = secure ?? createHttpServer(handleRequest);

  const boundPort = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.listenPort, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : options.listenPort);
    });
  });
  await appendResponderLog(logPath, { event: "responder-started", port: boundPort });

  return {
    port: boundPort,
    baseUrl: codexAppApiBaseUrl(boundPort, Boolean(options.tls)),
    close() {
      streams?.close();
      server.close();
    }
  };
}
