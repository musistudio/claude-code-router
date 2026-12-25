import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fetchWithSystemProxy } from "@ccr/core/proxy/system-proxy-fetch";

export type ProviderOAuthConnectRequest = {
  provider: "openrouter";
};

export type ProviderOAuthConnectResult = {
  apiKey: string;
  baseUrl: string;
  name: string;
  presetId: string;
};

const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
const OPENROUTER_KEYS_EXCHANGE_URL = "https://openrouter.ai/api/v1/auth/keys";
const OAUTH_TIMEOUT_MS = 120_000;

export function createPkceChallenge(): { codeChallenge: string; codeVerifier: string } {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeChallenge, codeVerifier };
}

export async function connectOpenRouterPkceOAuth(
  openBrowser: (url: string) => Promise<void> | void
): Promise<ProviderOAuthConnectResult> {
  const { codeChallenge, codeVerifier } = createPkceChallenge();

  return await new Promise<ProviderOAuthConnectResult>((resolve, reject) => {
    let settled = false;
    const server = createServer();

    const finish = (err?: Error, result?: ProviderOAuthConnectResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      server.close();
      if (err) reject(err);
      else if (result) resolve(result);
    };

    const timeout = setTimeout(() => {
      finish(new Error("OpenRouter OAuth login timed out. Please try again."));
    }, OAUTH_TIMEOUT_MS);

    server.on("request", async (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        if (reqUrl.pathname !== "/callback") {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const code = reqUrl.searchParams.get("code")?.trim();
        const errorParam = reqUrl.searchParams.get("error")?.trim();
        if (errorParam || !code) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<!doctype html><html><body style='font-family:system-ui;padding:32px'><h2>Authorization cancelled</h2><p>You can close this tab and return to Claude Code Router.</p></body></html>");
          finish(new Error(errorParam || "OpenRouter did not return an authorization code."));
          return;
        }

        const exchangeRes = await fetchWithSystemProxy(OPENROUTER_KEYS_EXCHANGE_URL, {
          body: JSON.stringify({
            code,
            code_challenge_method: "S256",
            code_verifier: codeVerifier
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST"
        });
        const body = await exchangeRes.json().catch(() => ({})) as { error?: { message?: string }; key?: string };
        if (!exchangeRes.ok || !body.key) {
          const message = body?.error?.message || `OpenRouter key exchange failed (HTTP ${exchangeRes.status}).`;
          res.writeHead(502, { "Content-Type": "text/html; charset=utf-8" });
          res.end(`<!doctype html><html><body style='font-family:system-ui;padding:32px'><h2>Key exchange failed</h2><p>${message}</p></body></html>`);
          finish(new Error(message));
          return;
        }

        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><body style='font-family:system-ui;padding:32px;text-align:center'><h2>Connected to Claude Code Router</h2><p>Your OpenRouter API key has been securely configured. You may close this tab.</p></body></html>");
        finish(undefined, {
          apiKey: body.key,
          baseUrl: "https://openrouter.ai/api/v1",
          name: "OpenRouter",
          presetId: "openrouter"
        });
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    });

    server.on("error", (err) => finish(err));

    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo | null;
      if (!address) {
        finish(new Error("Failed to start local OAuth callback listener."));
        return;
      }
      const callbackUrl = `http://127.0.0.1:${address.port}/callback`;
      const authUrl = `${OPENROUTER_AUTH_URL}?callback_url=${encodeURIComponent(callbackUrl)}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256`;
      Promise.resolve(openBrowser(authUrl)).catch((err) => {
        finish(err instanceof Error ? err : new Error(String(err)));
      });
    });
  });
}
