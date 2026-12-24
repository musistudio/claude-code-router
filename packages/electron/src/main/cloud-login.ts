import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { CloudClient } from "@ccr/core/cloud/client";
import { CloudError } from "@ccr/core/cloud/error";
import type { CloudProvider, CloudUser } from "@ccr/core/contracts/cloud";

type OpenBrowser = (url: string) => Promise<void>;

export async function loginInBrowser(client: CloudClient, provider: CloudProvider, open: OpenBrowser, signal: AbortSignal) {
  if (provider !== "github" && provider !== "google") throw new CloudError("oauthUnavailable", "Unknown provider.");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const server = createServer({ headersTimeout: 5000, requestTimeout: 5000 });
  let host = "";
  try {
    const code = await new Promise<string>((resolve, reject) => {
      const fail = (error: CloudError["code"]) => reject(new CloudError(error, "Browser sign-in incomplete."));
      if (signal.aborted) return fail("oauthCancelled");
      signal.addEventListener("abort", () => fail("oauthCancelled"), { once: true });
      server.on("error", () => fail("oauthFailed"));
      server.on("request", (request, response) => {
        response.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        const url = URL.parse(request.url || "/", "http://" + host);
        if (!url || request.method !== "GET" || request.headers.host !== host || url.host !== host ||
            url.pathname !== "/ccr/oauth" || url.searchParams.get("state") !== nonce) {
          response.writeHead(404).end();
          return;
        }
        const error = url.searchParams.get("error");
        const code = url.searchParams.get("code");
        if (error || !code || !/^[a-f0-9]{64}$/.test(code)) {
          response.end("CCR Cloud · 登录未完成，请返回 CCR。\nSign-in incomplete. Return to CCR.");
          if (error === "registration_closed") fail("closed");
          else if (error === "email_unverified") fail("oauthUnverified");
          else fail(error === "denied" ? "oauthCancelled" : "oauthFailed");
          return;
        }
        response.end("CCR Cloud · 请返回 CCR 继续。可以关闭此页面。\nReturn to CCR. You can close this tab.");
        resolve(code);
      });
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string" || signal.aborted) return fail("oauthCancelled");
        host = "127.0.0.1:" + address.port;
        const authorize = new URL("/api/auth/" + provider + "/authorize", client.host);
        authorize.search = new URLSearchParams({ desktop: "1", challenge, nonce, port: String(address.port) }).toString();
        void open(authorize.href).catch(() => fail("oauthFailed"));
      });
      const timer = setTimeout(() => fail("oauthTimeout"), 180000);
      server.once("close", () => clearTimeout(timer));
    });
    if (signal.aborted) throw new CloudError("oauthCancelled", "Cancelled");
    await client.exchangeDesktopCode(provider, code, verifier);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

// Remote images never enter the renderer as URLs. No Portal cookie, no redirects.
let lastAvatar: { url: string; data: string; expires: number } | undefined;
export async function cloudAvatar(value?: string): Promise<string | undefined> {
  if (typeof value !== "string" || !value || value.length > 2048) return;
  if (lastAvatar?.url === value && lastAvatar.expires > Date.now()) return lastAvatar.data;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !/^(?:avatars\.githubusercontent\.com|lh[0-9]+\.googleusercontent\.com)$/.test(url.hostname)) return;
    if (url.hostname === "avatars.githubusercontent.com") url.searchParams.set("s", "96");
    const res = await fetch(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(3500) });
    const type = res.headers.get("content-type")?.split(";")[0];
    const limit = 512 * 1024;
    if (!res.ok || !res.body || !type || !/^image\/(?:jpeg|png|webp)$/.test(type) ||
        Number(res.headers.get("content-length")) > limit) {
      await res.body?.cancel();
      return;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.length;
      if (size > limit) { await reader.cancel(); return; }
      chunks.push(chunk);
    }
    if (!size) return;
    const data = "data:" + type + ";base64," + Buffer.concat(chunks).toString("base64");
    lastAvatar = { url: value, data, expires: Date.now() + 300000 };
    return data;
  } catch { return; }
}

export async function desktopIdentity(user: CloudUser): Promise<CloudUser> {
  return { ...user, avatar: await cloudAvatar(user.avatar) };
}
