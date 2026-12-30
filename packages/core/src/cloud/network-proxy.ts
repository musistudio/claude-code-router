import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openResponse, parsePublisher, sealChat } from "./network-crypto";
import { networkIdentity, trustPath } from "./network-auth";
import type { CloudClient } from "./client";

export function verifiedPin(root: string, shareId: string, provided?: string) {
  let pin = provided;
  if (pin === undefined) {
    try {
      pin = readFileSync(join(trustPath(root, shareId), "publisher.pin"), "utf8");
    } catch {
      throw new Error(
        "Provide the publisher pin for this lease via a trusted channel outside Cloud.",
      );
    }
  }
  parsePublisher(shareId, pin);
  return pin;
}

// Local OpenAI adapter. Pin the lease explicitly. Never treat a Cloud key,
// a web cookie, an Origin-bearing browser request or a redirect as permission to sign.
export async function networkProxy(
  client: CloudClient,
  shareId: string,
  credential: string,
  publisherPin?: string,
) {
  if (!/^share-[a-f0-9]{32}$/.test(shareId) || !/^(?:miwun|ccrn)_[\w-]{43}$/.test(credential))
    throw new Error("Expected a share ID and a network key.");
  const pin = verifiedPin(client.networkRoot(), shareId, publisherPin);
  const { cap } = parsePublisher(shareId, pin);
  const identity = networkIdentity(client.networkRoot());
  const { baseUrl } = await client.networkStatus();
  const url = new URL(baseUrl);
  const hash = createHash("sha256").update(client.requireUser().uid).digest("hex").slice(0, 32);
  const labels = ["miwu-" + hash, "ccr-" + hash];
  if (
    !labels.some((label) => url.hostname.startsWith(label + ".")) ||
    url.username ||
    url.password ||
    url.pathname !== "/v1" ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        url.hostname.endsWith(".devices.localhost") &&
        ["127.0.0.1", "localhost", "[::1]"].includes(new URL(client.host).hostname)
      ))
  )
    throw new Error("Invalid network endpoint.");
  function request(path: string, signal: AbortSignal, body?: Buffer, proof?: string) {
    return new Promise<IncomingMessage>((resolve, reject) => {
      const local = url.protocol === "http:";
      if (local && url.port !== new URL(client.host).port)
        return reject(new Error("Invalid loopback port."));
      const outgoing = (local ? httpRequest : httpsRequest)(
        {
          hostname: local ? "127.0.0.1" : url.hostname,
          port: url.port || undefined,
          method: body ? "POST" : "GET",
          path: "/v1/" + path,
          signal,
          headers: {
            host: url.host,
            authorization: "Bearer " + credential,
            ...(body && proof
              ? {
                  "content-type": "application/octet-stream",
                  "content-length": body.length,
                  "x-restai-chat-proof": proof,
                }
              : {}),
          },
        },
        resolve,
      );
      outgoing.on("error", reject);
      outgoing.end(body);
    });
  }
  const response = await request("models", AbortSignal.timeout(15000));
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error("Check your network key.");
  }
  let catalog = "";
  response.setEncoding("utf8");
  for await (const chunk of response) catalog += chunk;
  type Item = { id: string; shareId: string; maxOutputTokens?: number };
  const items = (JSON.parse(catalog) as { data: Item[] }).data
    .filter(
      (m) =>
        m.shareId === shareId &&
        typeof m.id === "string" &&
        m.maxOutputTokens === cap &&
        /^[a-zA-Z0-9_-]{1,96}\/[^\s]+$/.test(m.id),
    )
    .map(({ id }) => ({ id, object: "model", shareId, maxOutputTokens: cap }));
  if (!items.length)
    throw new Error("No models on this lease. Check the share ID and your membership.");
  const token = "miwu_local_" + randomBytes(32).toString("base64url");
  let host = "";
  const server = createServer(async (req, res) => {
    const fail = (status: number) => {
      if (res.headersSent) return res.destroy();
      res
        .writeHead(status, { "content-type": "application/json" })
        .end('{"error":{"message":"Network request denied"}}');
    };
    if (
      !client.currentNetworkLogin() ||
      req.headers.host !== host ||
      req.headers.origin !== undefined ||
      req.headers.cookie !== undefined ||
      req.headers.authorization !== "Bearer " + token
    )
      return fail(401);
    if (req.method === "GET" && req.url === "/v1/models") {
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ object: "list", data: items }));
      return;
    }
    if (
      req.method !== "POST" ||
      req.url !== "/v1/chat/completions" ||
      req.headers["content-encoding"]
    )
      return fail(404);
    const abort = new AbortController();
    res.once("close", () => abort.abort());
    try {
      const buffers: Buffer[] = [];
      let size = 0;
      for await (const piece of req) {
        size += piece.length;
        if (size > 4194304) return fail(413);
        buffers.push(piece);
      }
      const input = JSON.parse(Buffer.concat(buffers).toString());
      const item = items.find((m) => m.id === input.model);
      if (!item || typeof input.model !== "string") return fail(403);
      const slash = input.model.indexOf("/");
      const prefix = input.model.slice(0, slash);
      input.model = input.model.slice(slash + 1);
      if (input.stream === true)
        input.stream_options = { ...input.stream_options, include_usage: true };
      if (
        item.maxOutputTokens !== undefined &&
        input.max_tokens === undefined &&
        input.max_completion_tokens === undefined
      )
        input.max_tokens = item.maxOutputTokens;
      const body = Buffer.from(JSON.stringify(input));
      if (!client.currentNetworkLogin() || abort.signal.aborted) return fail(401);
      const { wire, proof, responseKey } = sealChat(identity, shareId, prefix, pin, body);
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(180000)]);
      const result = await request("chat/completions", signal, wire, proof);
      if (
        result.statusCode !== 200 ||
        result.headers["content-type"] !== "application/octet-stream" ||
        result.headers["content-encoding"]
      ) {
        result.destroy();
        // A relay may deny service. Only expose local, fixed errors, never
        // a relay-supplied response body, redirect or provider message.
        return fail(result.statusCode === 429 ? 429 : 502);
      }
      const stream = input.stream === true;
      for await (const bytes of openResponse(result, responseKey, stream)) {
        if (signal.aborted || (!res.headersSent && !client.currentNetworkLogin())) return fail(401);
        if (!res.headersSent)
          res.writeHead(200, {
            "content-type": stream ? "text/event-stream" : "application/json",
            "cache-control": "no-store",
          });
        if (!res.write(bytes)) await once(res, "drain", { signal });
      }
      res.end();
    } catch {
      fail(502);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  host = "127.0.0.1:" + (server.address() as { port: number }).port;
  const poll = setInterval(() => {
    if (!client.currentNetworkLogin()) {
      server.close();
      server.closeAllConnections();
    }
  }, 2000).unref();
  server.once("close", () => clearInterval(poll));
  return { server, token, baseUrl: "http://" + host + "/v1" };
}
