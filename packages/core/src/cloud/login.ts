import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { CloudClient } from "./client";
import { CloudError } from "./error";
import type { CloudProvider } from "@miwu/core/contracts/cloud";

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
      const fail = (error: CloudError["code"]) => reject(new CloudError(error, ({
        closed: "New account registration is disabled.",
        oauthUnverified: "Account email is not verified. Contact your administrator.",
        oauthTimeout: "Browser sign-in timed out. Run miwu cloud login again.",
        oauthCancelled: "Sign-in cancelled."
      } as Record<string, string>)[error] ?? "Browser sign-in failed. Try miwu cloud login again."));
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
            url.pathname !== "/miwu/oauth" || url.searchParams.get("state") !== nonce) {
          response.writeHead(404).end();
          return;
        }
        const error = url.searchParams.get("error");
        const code = url.searchParams.get("code");
        if (url.searchParams.getAll("state").length !== 1 || url.searchParams.getAll("code").length !== 1 || error || !code || !/^[a-f0-9]{64}$/.test(code)) {
          response.end("miwu Cloud · 登录未完成，请返回 miwu。\nSign-in incomplete. Return to miwu.");
          if (error === "registration_closed") fail("closed");
          else if (error === "email_unverified") fail("oauthUnverified");
          else fail(error === "denied" ? "oauthCancelled" : "oauthFailed");
          return;
        }
        response.end("miwu Cloud · 请返回 miwu 继续。可以关闭此页面。\nReturn to miwu. You can close this tab.");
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

