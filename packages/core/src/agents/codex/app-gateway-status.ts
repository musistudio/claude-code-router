import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { AppConfig, ProfileConfig } from "@miwu/core/contracts/app";
import { codexRemoteToken } from "@miwu/core/agents/codex/remote-cli-runtime";

type Window = { usedPercent: number; limitWindowSeconds: number; resetAt: number };
export type CodexGatewayStatus = {
  enabled: boolean | null;
  holidayPromoEnabled: boolean | null;
  primaryDotAvailable: boolean | null;
  usageAvailable: boolean;
  dedicatedQuota: {
    allowed: boolean;
    limitReached: boolean;
    primaryWindow: Window | null;
    secondaryWindow: Window | null;
  } | null;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function flag(value: unknown) {
  return typeof value === "boolean" ? value : null;
}

function quotaWindow(value: unknown): Window | null {
  if (!record(value)) return null;
  const { usedPercent, limitWindowSeconds, resetAt } = value;
  if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent) || usedPercent < 0 ||
    typeof limitWindowSeconds !== "number" || !Number.isSafeInteger(limitWindowSeconds) || limitWindowSeconds <= 0 ||
    typeof resetAt !== "number" || !Number.isSafeInteger(resetAt) || resetAt < 0 || resetAt > 8640000000000) return null;
  return { usedPercent, limitWindowSeconds, resetAt };
}

// Never pass arbitrary server fields or error messages to the App.
function status(value: unknown): CodexGatewayStatus | null {
  if (!record(value) || typeof value.usageAvailable !== "boolean") return null;
  const quota = value.dedicatedQuota;
  return {
    enabled: flag(value.enabled),
    primaryDotAvailable: flag(value.primaryDotAvailable),
    holidayPromoEnabled: flag(value.holidayPromoEnabled),
    usageAvailable: value.usageAvailable,
    dedicatedQuota: record(quota) && typeof quota.allowed === "boolean" && typeof quota.limitReached === "boolean"
      ? { allowed: quota.allowed, limitReached: quota.limitReached,
        primaryWindow: quotaWindow(quota.primaryWindow), secondaryWindow: quotaWindow(quota.secondaryWindow) }
      : null
  };
}

export function codexGatewayBinding(profile: ProfileConfig) {
  if (!profile.enabled || profile.agent !== "codex" || profile.surface === "cli" || profile.scope === "global") return;
  const url = profile.env?.MIWU_CODEX_GATEWAY_URL?.trim();
  const file = profile.env?.MIWU_CODEX_GATEWAY_AUTH_FILE?.trim();
  if (!url || !file || !URL.canParse(url)) return;
  const endpoint = new URL(url);
  if (url !== endpoint.origin && url !== endpoint.origin + "/") return;
  if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" &&
    ["127.0.0.1", "[::1]", "localhost"].includes(endpoint.hostname))) return;
  return { url, file, endpoint: endpoint.origin + "/v1/skydive/status" };
}

export type GatewayClient = { originator: string; userAgent: string };
const clients = new WeakMap<ProfileConfig, Promise<GatewayClient | undefined>>();

// The usage panel may mount before the desktop's first authenticated request.
// Share the handshake only with the reader created for this launch.
export function registerGatewayClient(profile: ProfileConfig, signal: AbortSignal) {
  const { promise: ready, resolve } = Promise.withResolvers<GatewayClient | undefined>();
  clients.set(profile, ready);
  signal.addEventListener("abort", () => {
    if (clients.get(profile) === ready) clients.delete(profile);
    resolve(undefined);
  }, { once: true });
  return resolve;
}

// One reader per managed provider window. A model change can trigger another
// usage refresh, but must not trigger another desktop bootstrap within a minute.
export function createCodexGatewayReader(profile: ProfileConfig, readConfig: () => Promise<AppConfig>) {
  const target = codexGatewayBinding(profile);
  if (!target) return;
  const { url, file, endpoint } = target;
  const ready = clients.get(profile);
  let pending: Promise<CodexGatewayStatus | null> | undefined;
  let cached: CodexGatewayStatus | null = null;
  let expires = 0;

  async function active() {
    if (ready && clients.get(profile) !== ready) return false;
    const { profile: config } = await readConfig();
    const current = config.profiles.find(item => item.id === profile.id);
    const selected = current && codexGatewayBinding(current);
    return config.enabled !== false && selected?.url === url && selected.file === file;
  }

  async function read() {
    if (!await active()) {
      expires = 0;
      return null;
    }
    if (Date.now() < expires) return cached;
    cached = null;
    expires = Date.now() + 5000;
    const client = ready && await Promise.race([ready, delay(6000, undefined, { ref: false })]);
    if (ready && !await active()) return null;
    const result = status(await readGatewayJson(url, file, endpoint, 16384, 12000, undefined, client));
    if (!result || !await active()) return null;
    cached = result;
    expires = Date.now() + 55000;
    return result;
  }

  return () => pending ??= read().catch(() => null).finally(() => { pending = undefined; });
}

export async function readGatewayJson(url: string, file: string, endpoint: string, maxBytes: number, timeout: number, before?: string, client?: GatewayClient): Promise<unknown> {
  if (new URL(endpoint).origin !== new URL(url).origin) return null;
  const token = await codexRemoteToken(url, file, fs, path, os);
  if (!token) return null;
  const response = await fetch(endpoint, {
    method: "GET", redirect: "error", signal: AbortSignal.timeout(timeout),
    headers: {
      authorization: "Bearer " + token, accept: "application/json",
      ...(before ? { "x-dot-before": before } : {}),
      ...(client ? { originator: client.originator, "user-agent": client.userAgent } : {})
    }
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    size += chunk.length;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
