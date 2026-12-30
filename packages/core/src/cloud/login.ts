import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { CloudClient } from "./client";
import { CloudError } from "./error";
import type { CloudProvider } from "@miwu/core/contracts/cloud";

type OpenBrowser = (url: string) => Promise<void>;

export type CloudLoginLanguage = "en" | "zh";
export type CloudLoginPageState = "success" | "cancelled" | "closed" | "unverified" | "incomplete";
export type LoginInBrowserOptions = {
  language?: CloudLoginLanguage | "system";
};

function normalizeLocaleTag(value?: string): CloudLoginLanguage | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.split(".")[0]?.split("@")[0]?.toLowerCase() ?? "";
  if (!normalized || normalized === "c" || normalized === "posix" || normalized === "system") return undefined;
  const primary = normalized.split(/[-_]/)[0];
  if (primary === "zh") return "zh";
  if (primary === "en") return "en";
  return undefined;
}

function parseAcceptLanguage(header?: string | string[]): CloudLoginLanguage | undefined {
  const raw = Array.isArray(header) ? header.join(",") : header;
  if (!raw) return undefined;
  const candidates: Array<{ lang: CloudLoginLanguage; q: number; index: number }> = [];
  raw.split(",").forEach((entry, index) => {
    const parts = entry.split(";").map(part => part.trim()).filter(Boolean);
    if (!parts.length) return;
    const lang = normalizeLocaleTag(parts[0]);
    if (!lang) return;
    let q = 1;
    for (const param of parts.slice(1)) {
      const match = /^q=([01](?:\.\d{0,3})?)$/i.exec(param);
      if (match) q = Number(match[1]);
    }
    if (q > 0) candidates.push({ lang, q, index });
  });
  candidates.sort((a, b) => (b.q - a.q) || (a.index - b.index));
  return candidates[0]?.lang;
}

export function resolveCloudLoginLanguage(options?: {
  language?: string;
  acceptLanguage?: string | string[];
  env?: NodeJS.ProcessEnv;
  systemLocale?: string;
}): CloudLoginLanguage {
  const explicit = normalizeLocaleTag(options?.language);
  if (explicit) return explicit;
  const fromHeader = parseAcceptLanguage(options?.acceptLanguage);
  if (fromHeader) return fromHeader;
  const env = options?.env ?? process.env;
  for (const candidate of [env.LC_ALL, env.LC_MESSAGES, env.LANG]) {
    const resolved = normalizeLocaleTag(candidate);
    if (resolved) return resolved;
  }
  const systemLocale = options?.systemLocale ?? (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().locale; }
    catch { return undefined; }
  })();
  return normalizeLocaleTag(systemLocale) ?? "en";
}

type LoginPageCopy = {
  title: string;
  heading: string;
  description: string;
  hint: string;
};

const loginPageCopy: Record<CloudLoginLanguage, Record<CloudLoginPageState, LoginPageCopy>> = {
  zh: {
    success: {
      title: "登录成功 · miwu Cloud",
      heading: "登录成功",
      description: "请返回 miwu 继续。",
      hint: "现在可以安全关闭此页面。"
    },
    cancelled: {
      title: "已取消登录 · miwu Cloud",
      heading: "已取消登录",
      description: "本次授权已取消，请返回 miwu。",
      hint: "可以关闭此页面。"
    },
    closed: {
      title: "登录未完成 · miwu Cloud",
      heading: "登录未完成",
      description: "当前未开放新账户注册，请返回 miwu。",
      hint: "可以关闭此页面。"
    },
    unverified: {
      title: "登录未完成 · miwu Cloud",
      heading: "登录未完成",
      description: "账户邮箱尚未验证，请返回 miwu 并联系管理员。",
      hint: "可以关闭此页面。"
    },
    incomplete: {
      title: "登录未完成 · miwu Cloud",
      heading: "登录未完成",
      description: "授权未能完成，请返回 miwu 重试。",
      hint: "可以关闭此页面。"
    }
  },
  en: {
    success: {
      title: "Signed in · miwu Cloud",
      heading: "Signed in",
      description: "Return to miwu to continue.",
      hint: "You can safely close this tab."
    },
    cancelled: {
      title: "Sign-in cancelled · miwu Cloud",
      heading: "Sign-in cancelled",
      description: "Authorization was cancelled. Return to miwu.",
      hint: "You can close this tab."
    },
    closed: {
      title: "Sign-in incomplete · miwu Cloud",
      heading: "Sign-in incomplete",
      description: "New account registration is disabled. Return to miwu.",
      hint: "You can close this tab."
    },
    unverified: {
      title: "Sign-in incomplete · miwu Cloud",
      heading: "Sign-in incomplete",
      description: "Your account email is not verified. Return to miwu or contact your administrator.",
      hint: "You can close this tab."
    },
    incomplete: {
      title: "Sign-in incomplete · miwu Cloud",
      heading: "Sign-in incomplete",
      description: "Authorization could not be completed. Return to miwu and try again.",
      hint: "You can close this tab."
    }
  }
};

export function renderCloudLoginPage(state: CloudLoginPageState, language: CloudLoginLanguage): string {
  const copy = loginPageCopy[language][state];
  const tone = state === "success" ? "success" : state === "cancelled" ? "warning" : "error";
  const statusIcon = state === "success"
    ? `<svg class="icon icon-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 12.75 10 17.25 18.75 7.5"/></svg>`
    : state === "cancelled"
      ? `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.5 7.5 7.5 16.5"/><path d="M7.5 7.5 16.5 16.5"/></svg>`
      : `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8.25v4.5"/><circle cx="12" cy="16.25" r="0.85" fill="currentColor" stroke="none"/></svg>`;

  return `<!doctype html>
<html lang="${language === "zh" ? "zh-CN" : "en"}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${copy.title}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg-sky: radial-gradient(ellipse at 50% 34%, #ffffff 14%, #f3f9ff 50%, #deeeff 82%, #c8e3ff 100%);
      --card-bg: rgba(255, 255, 255, 0.88);
      --card-border: rgba(22, 22, 34, 0.08);
      --card-highlight: rgba(255, 255, 255, 0.94);
      --card-shadow: 0 22px 48px -18px rgba(22, 38, 66, 0.16), 0 6px 16px -6px rgba(22, 38, 66, 0.07);
      --fg: #161618;
      --muted: #5b5b62;
      --subtle: rgba(22, 22, 34, 0.48);
      --divider: rgba(22, 22, 34, 0.07);
      --pill-bg: rgba(22, 22, 34, 0.042);
      --pill-border: rgba(22, 22, 34, 0.075);
      --pill-fg: #4b4b54;
      --success-fg: #047857;
      --success-bg: rgba(4, 120, 87, 0.10);
      --success-ring: rgba(4, 120, 87, 0.18);
      --warning-fg: #b45309;
      --warning-bg: rgba(180, 83, 9, 0.10);
      --warning-ring: rgba(180, 83, 9, 0.18);
      --error-fg: #b91c1c;
      --error-bg: rgba(185, 28, 28, 0.10);
      --error-ring: rgba(185, 28, 28, 0.18);
      --wave-opacity: 1;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Inter", "Segoe UI", system-ui, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg-sky: radial-gradient(ellipse at 50% 34%, #1b2941 0%, #0e182a 60%, #10264a 100%);
        --card-bg: rgba(22, 28, 40, 0.84);
        --card-border: rgba(255, 255, 255, 0.11);
        --card-highlight: rgba(255, 255, 255, 0.07);
        --card-shadow: 0 24px 56px -16px rgba(0, 0, 0, 0.56), 0 8px 20px -8px rgba(0, 0, 0, 0.36);
        --fg: #f2f2f4;
        --muted: rgba(242, 242, 244, 0.68);
        --subtle: rgba(242, 242, 244, 0.45);
        --divider: rgba(255, 255, 255, 0.08);
        --pill-bg: rgba(255, 255, 255, 0.065);
        --pill-border: rgba(255, 255, 255, 0.10);
        --pill-fg: rgba(242, 242, 244, 0.78);
        --success-fg: #6ee7b7;
        --success-bg: rgba(110, 231, 183, 0.13);
        --success-ring: rgba(110, 231, 183, 0.24);
        --warning-fg: #fcd34d;
        --warning-bg: rgba(252, 211, 77, 0.13);
        --warning-ring: rgba(252, 211, 77, 0.24);
        --error-fg: #fca5a5;
        --error-bg: rgba(252, 165, 165, 0.13);
        --error-ring: rgba(252, 165, 165, 0.24);
        --wave-opacity: 0.42;
      }
    }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100dvh;
      padding: 24px;
      background: var(--bg-sky);
      color: var(--fg);
      overflow: hidden;
      -webkit-font-smoothing: antialiased;
    }
    .sky {
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      opacity: var(--wave-opacity);
    }
    main {
      position: relative;
      z-index: 1;
      width: 100%;
      max-width: 392px;
      padding: 36px 32px 28px;
      border-radius: 22px;
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      box-shadow: var(--card-shadow), inset 0 1px 0 var(--card-highlight);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      text-align: center;
      animation: card-enter 280ms cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 11px 4px 9px;
      border-radius: 999px;
      background: var(--pill-bg);
      border: 1px solid var(--pill-border);
      color: var(--pill-fg);
      font-size: 12px;
      font-weight: 500;
      letter-spacing: 0.01em;
    }
    .brand svg {
      width: 14px;
      height: 14px;
      opacity: 0.85;
    }
    .badge {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 58px;
      height: 58px;
      margin: 24px auto 18px;
      border-radius: 999px;
    }
    .badge.success {
      color: var(--success-fg);
      background: var(--success-bg);
      box-shadow: 0 0 0 1px var(--success-ring);
    }
    .badge.warning {
      color: var(--warning-fg);
      background: var(--warning-bg);
      box-shadow: 0 0 0 1px var(--warning-ring);
    }
    .badge.error {
      color: var(--error-fg);
      background: var(--error-bg);
      box-shadow: 0 0 0 1px var(--error-ring);
    }
    .icon {
      width: 28px;
      height: 28px;
    }
    .icon-check path {
      stroke-dasharray: 26;
      stroke-dashoffset: 0;
      animation: check-draw 380ms 120ms cubic-bezier(0.16, 1, 0.3, 1) both;
    }
    h1 {
      margin: 0;
      font-size: 22px;
      font-weight: 600;
      line-height: 1.3;
      letter-spacing: -0.02em;
    }
    .desc {
      margin: 10px 0 0;
      color: var(--muted);
      font-size: 14px;
      line-height: 1.6;
      text-wrap: balance;
    }
    .hint {
      margin: 24px 0 0;
      padding-top: 18px;
      border-top: 1px solid var(--divider);
      color: var(--subtle);
      font-size: 12.5px;
      line-height: 1.5;
    }
    @keyframes card-enter {
      from { opacity: 0; transform: translateY(10px) scale(0.985); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes check-draw {
      from { stroke-dashoffset: 26; }
      to { stroke-dashoffset: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      main, .icon-check path { animation: none; }
    }
  </style>
</head>
<body>
  <svg class="sky" viewBox="0 0 1440 780" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="sky-left" x2="0.85" y2="0.5">
        <stop stop-color="#5caaff" stop-opacity=".46" />
        <stop offset=".45" stop-color="#80ceff" stop-opacity=".28" />
        <stop offset="1" stop-color="#c3eaff" stop-opacity=".03" />
      </linearGradient>
      <linearGradient id="sky-right" x1="1" y1="0" x2=".25" y2="1">
        <stop stop-color="#73ccff" stop-opacity=".24" />
        <stop offset=".55" stop-color="#548bff" stop-opacity=".38" />
        <stop offset="1" stop-color="#94bdff" stop-opacity=".03" />
      </linearGradient>
      <linearGradient id="sky-base" x1=".5" y1="0" x2=".5" y2="1">
        <stop stop-color="#ffffff" stop-opacity=".7" />
        <stop offset="1" stop-color="#92d3ff" stop-opacity=".08" />
      </linearGradient>
    </defs>
    <path fill="url(#sky-left)" d="M0 370C270 445 305 764 810 720S1230 465 1440 505V780H0Z" />
    <path fill="url(#sky-right)" d="M1440 315C1210 350 1140 702 740 675S207 495 0 564V780H1440Z" />
    <path fill="url(#sky-base)" d="M0 636C395 473 826 912 1440 546V780H0Z" />
  </svg>
  <main role="status" aria-live="polite">
    <div class="brand">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M17.5 19H7a4.5 4.5 0 0 1-.4-8.98A6 6 0 0 1 18.2 8.4 4 4 0 0 1 17.5 19Z"/>
      </svg>
      <span>miwu Cloud</span>
    </div>
    <div class="badge ${tone}">${statusIcon}</div>
    <h1>${copy.heading}</h1>
    <p class="desc">${copy.description}</p>
    <p class="hint">${copy.hint}</p>
  </main>
</body>
</html>`;
}

export async function loginInBrowser(
  client: CloudClient,
  provider: CloudProvider,
  open: OpenBrowser,
  signal: AbortSignal,
  options?: LoginInBrowserOptions
) {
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
        response.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Connection", "close");
        const url = URL.parse(request.url || "/", "http://" + host);
        // Prefer /miwu/oauth; keep /ccr/oauth fallback for older Portal deployments during rollout.
        if (!url || request.method !== "GET" || request.headers.host !== host || url.host !== host ||
            !["/miwu/oauth", "/ccr/oauth"].includes(url.pathname) || url.searchParams.get("state") !== nonce) {
          response.setHeader("Content-Type", "text/plain; charset=utf-8");
          response.writeHead(404).end();
          return;
        }
        const language = resolveCloudLoginLanguage({
          language: options?.language,
          acceptLanguage: request.headers["accept-language"]
        });
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        const finishResponse = (html: string, after: () => void) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            after();
          };
          const body = Buffer.from(html, "utf8");
          response.setHeader("Content-Length", String(body.length));
          response.once("finish", done);
          response.once("close", done);
          response.end(body);
        };
        const error = url.searchParams.get("error");
        const code = url.searchParams.get("code");
        if (url.searchParams.getAll("state").length !== 1 || url.searchParams.getAll("code").length !== 1 || error || !code || !/^[a-f0-9]{64}$/.test(code)) {
          const state: CloudLoginPageState = error === "registration_closed"
            ? "closed"
            : error === "email_unverified"
              ? "unverified"
              : error === "denied"
                ? "cancelled"
                : "incomplete";
          finishResponse(renderCloudLoginPage(state, language), () => {
            if (error === "registration_closed") fail("closed");
            else if (error === "email_unverified") fail("oauthUnverified");
            else fail(error === "denied" ? "oauthCancelled" : "oauthFailed");
          });
          return;
        }
        finishResponse(renderCloudLoginPage("success", language), () => resolve(code));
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
    server.closeIdleConnections();
    if (signal.aborted) {
      server.closeAllConnections();
    } else {
      const forceClose = setTimeout(() => server.closeAllConnections(), 1000).unref();
      server.once("close", () => clearTimeout(forceClose));
    }
  }
}

