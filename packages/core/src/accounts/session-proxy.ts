import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { watch, type FSWatcher } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import path from "node:path";
import type { Duplex } from "node:stream";
import type { SchedulerVendor } from "@miwu/core/contracts/app";
import { accountProxy, proxyEnvironment } from "./proxy";

type SessionRoute = { subject: string; url: string };
type Resolve = () => Promise<SessionRoute | undefined>;
type LoginGuard = { authFile: string; subject: string; changing: () => boolean; stop: () => void };

export function assignedRoute(vendor: SchedulerVendor, subject: string) {
  const url = accountProxy(vendor, subject)?.url;
  return url ? { subject, url } : undefined;
}

function upstream(route: SessionRoute, method: string, target: string, headers: OutgoingHttpHeaders) {
  const proxy = new URL(route.url);
  if (proxy.protocol !== "http:" && proxy.protocol !== "https:") throw Error("invalid_proxy_url");
  if (proxy.username) {
    const user = decodeURIComponent(proxy.username);
    const password = decodeURIComponent(proxy.password);
    headers["proxy-authorization"] = "Basic " + Buffer.from(user + ":" + password).toString("base64");
  }
  const request = proxy.protocol === "https:" ? httpsRequest : httpRequest;
  return request({ method, path: target, headers, agent: false,
    hostname: proxy.hostname.replace(/^\[|\]$/g, ""), port: proxy.port || undefined });
}

function end(socket: Duplex, status: number) {
  if (socket.destroyed || socket.writableEnded) return;
  const challenge = status === 407 ? 'Proxy-Authenticate: Basic realm="miwu"\r\n' : "";
  socket.end(`HTTP/1.1 ${status} Proxy Error\r\n${challenge}Connection: close\r\nContent-Length: 0\r\n\r\n`,
    () => socket.destroy());
}

function cleanHeaders(input: IncomingMessage["headers"]) {
  const headers = { ...input };
  const hop = ["connection", "proxy-connection", "proxy-authenticate", "proxy-authorization",
    "keep-alive", "te", "trailer", "transfer-encoding", "upgrade", ...(input.connection ?? "").split(",")];
  for (const key of hop) delete headers[key.trim().toLowerCase()];
  return headers;
}

// One listener and secret per native process. A change of identity permanently
// revokes this listener, even if a descendant retained its proxy credentials.
export async function withSessionProxy<T>(resolve: Resolve, run: (env: Record<string, string>) => Promise<T>,
  mode?: LoginGuard | "drain") {
  const login = mode === "drain" ? undefined : mode;
  const secret = randomBytes(32).toString("hex");
  const expected = Buffer.from("Basic " + Buffer.from("miwu:" + secret).toString("base64"));
  const sockets = new Set<Duplex>();
  const active = new Map<Duplex, SessionRoute>();
  let stopped = false;
  let revoked = false;
  let pending = Promise.resolve<SessionRoute | undefined>(undefined);

  // Serialize lookups so a slow pre-switch folder scan cannot invalidate
  // fresh tunnels. An unknown login or missing binding must never go direct.
  function refresh(idle = false) {
    pending = pending.then(async () => {
      if (stopped || revoked) return;
      let route: SessionRoute | undefined;
      try {
        const changing = login?.changing();
        if (!changing && idle) return;
        if (!changing) route = await resolve();
        if (login && (changing || login.changing() || (route && route.subject !== login.subject))) {
          revoked = true;
          route = undefined;
        }
      } catch { route = undefined; }
      if (stopped) return;
      for (const [socket, previous] of active) {
        if (!route || (mode !== "drain" && (previous.subject !== route.subject || previous.url !== route.url))) socket.destroy();
      }
      if (revoked) login?.stop();
      return route;
    });
    return pending;
  }

  async function authorize(req: IncomingMessage, client: Duplex) {
    const supplied = Buffer.from(req.headers["proxy-authorization"] ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      end(client, 407);
      return;
    }
    const route = await refresh();
    if (!route || revoked || stopped || client.destroyed) {
      end(client, 503);
      return;
    }
    active.set(client, route);
    return route;
  }

  const server = createServer({ headersTimeout: 10000 }, (req, res) => {
    const client = req.socket;
    void authorize(req, client).then(route => {
      if (!route) return;
      const target = new URL(req.url ?? "");
      if (target.protocol !== "http:" || target.username || target.password || target.hash) throw Error();
      const request = upstream(route, req.method!, target.href, { ...cleanHeaders(req.headers), host: target.host });
      client.once("close", () => request.destroy());
      request.setTimeout(60000, () => request.destroy(Error("timeout")));
      request.on("error", () => res.headersSent ? res.destroy() : end(client, 502));
      request.on("response", response => {
        if (response.statusCode === 407) { response.destroy(); end(client, 502); return; }
        response.on("error", () => res.destroy());
        res.writeHead(response.statusCode!, { ...cleanHeaders(response.headers), connection: "close" });
        response.pipe(res);
      });
      req.pipe(request);
    }).catch(() => end(client, 400));
  });
  server.maxConnections = 128;
  server.maxRequestsPerSocket = 1;
  server.on("connection", socket => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => { sockets.delete(socket); active.delete(socket); });
  });
  server.on("connect", (req, client, head) => {
    const target = req.url ?? "";
    const match = /^(?:[\w.-]+|\[[a-f\d:.]+\]):(\d{1,5})$/i.exec(target);
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535) {
      end(client, 400);
      return;
    }
    client.pause();
    void authorize(req, client).then(route => {
      if (!route) return;
      const request = upstream(route, "CONNECT", target, { host: target, connection: "keep-alive" });
      const timeout = setTimeout(() => request.destroy(Error("timeout")), 15000);
      request.once("close", () => clearTimeout(timeout));
      client.once("close", () => request.destroy());
      request.once("error", () => end(client, 502));
      request.once("connect", (response, remote, extra) => {
        clearTimeout(timeout);
        if (response.statusCode !== 200 || client.destroyed) {
          remote.destroy();
          end(client, 502);
          return;
        }
        remote.on("error", () => client.destroy());
        remote.once("close", () => client.destroy());
        client.once("close", () => remote.destroy());
        // A switch can complete while the upstream proxy is handshaking.
        void refresh().then(() => {
          if (client.destroyed || remote.destroyed) return;
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (extra.length) client.write(extra);
          if (head.length) remote.write(head);
          client.pipe(remote).pipe(client);
        });
      });
      request.end();
    }).catch(() => end(client, 502));
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  let watcher: FSWatcher | undefined;
  let checking = false;
  const check = (fileChanged = false) => {
    if (revoked || checking || (!login && !active.size)) return;
    checking = true;
    // Idle terminals only check for a writer. Avoid scanning credentials twice
    // a second when there are no connections or file notifications.
    void refresh(!fileChanged && !active.size).finally(() => { checking = false; });
  };
  // Watch the directory because switching credentials uses atomic rename.
  // Poll as well for cross-process SQLite edits and missed file events.
  const timer = setInterval(check, 500);
  try {
    if (!address || typeof address === "string") throw Error("proxy_listener_failed");
    if (login) {
      const { authFile } = login;
      try {
        watcher = watch(path.dirname(authFile), (_, file) => {
          if (!file || file === path.basename(authFile)) check(true);
        });
        watcher.on("error", () => watcher?.close());
      } catch { /* Polling remains available. */ }
    }
    return await run(proxyEnvironment(`http://miwu:${secret}@127.0.0.1:${address.port}/`));
  } finally {
    stopped = true;
    watcher?.close();
    clearInterval(timer);
    for (const socket of sockets) socket.destroy();
    server.close();
  }
}
