import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { AppConfig } from "@ccr/core/contracts/app";
import { isGatewayProviderEnabled } from "@ccr/core/contracts/app";
import { compileRestaiRuntime } from "@ccr/core/gateway/core-runtime/restai";
import { networkModelPricing } from "@ccr/core/models/pricing-service";
import { providerProtocolForClientProtocol } from "@ccr/core/providers/runtime-topology";
import type { CloudClient } from "./client";
import { CloudError } from "./error";

type NetworkTier = { upToTokens?: number; perMillionUsd: string };
export type NetworkModel = {
  name: string;
  rates: {
    source: string; input?: string; output?: string; cached?: string; write?: string;
    tiers?: Partial<Record<"input" | "output" | "cacheRead" | "cacheWrite", NetworkTier[]>>;
  };
};
export type NetworkGrant = { node: string; tunnel: string; peer: string; lease: string; baseUrl: string };
export type NetworkStatus = {
  baseUrl: string; hasKey: boolean;
  devices: Array<{id: string; name: string; models: Array<{id: string; rates: NetworkModel["rates"]}>}>;
  usage: Array<{id: string; startedAt: string; deviceId: string; model: string; status: string;
    inputTokens: number | null; outputTokens: number | null; estimatedUsd: string | null}>;
};

function rate(value?: number) {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < 0 || value >= 1e9) throw new Error("Unsupported network price.");
  return value.toFixed(9).replace(/\.?0+$/, "");
}

// Only the allowlisted model name and rates leave this process for Portal.
// Provider keys and addresses go down the local native child's private stdin.
export async function prepareNetwork(config: AppConfig, host: string, selection: string[]) {
  if (!selection.length || selection.length > 128 || new Set(selection).size !== selection.length) {
    throw new Error("Select 1–128 distinct provider/model names to share.");
  }
  const allowed = selection.map(name => {
    const slash = name.indexOf("/");
    const model = name.slice(slash + 1);
    const provider = config.Providers.find(p => p.name === name.slice(0, slash));
    if (slash < 1 || !provider || !isGatewayProviderEnabled(provider) || !provider.models.includes(model) ||
      model === "*" || provider.name.toLowerCase() === "ccr-cloud" || /[\s\x00-\x1f\x7f]/.test(name) ||
      name.length > 200 || Buffer.byteLength(name) > 256) throw new Error("Select an enabled local provider/model. Cloud routes cannot be shared.");
    const protocol = providerProtocolForClientProtocol(provider, "openai_chat_completions", model);
    const runtime = compileRestaiRuntime({ ...config, Providers: [{...provider, models: [model]}] });
    const route = runtime.routes.find(r => r.client_protocol === "openai");
    const key = route?.api_key_env ? runtime.secrets[route.api_key_env] : undefined;
    if (!protocol || !route || (provider.credentials?.length && !key) || provider.account || provider.transformer ||
      (provider.extraHeaders && Object.keys(provider.extraHeaders).length) || (provider.extraBody && Object.keys(provider.extraBody).length)) {
      throw new Error("Sharing requires a direct RestAI provider without account hooks or custom transformations.");
    }
    const url = new URL(route.upstream_url);
    if (url.origin === host || url.username || url.password || url.hash || /^(?:rk_\d+\.|ccrn_|rd_|rds_)/.test(key ?? "") ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname)))) {
      throw new Error("Select a direct HTTPS or loopback provider outside CCR Cloud.");
    }
    return {name, model, provider: provider.name, protocol, local: {name, model, protocol: route.upstream_protocol, url: url.href, key}};
  });
  const models = await Promise.all(allowed.map(async ({name, provider, model, protocol}): Promise<NetworkModel> => {
    const pricing = await networkModelPricing(config, provider, model, protocol);
    if (!pricing) return {name, rates: {source: "unknown"}};
    const r = pricing.rates;
    const tiers = r.tiers && Object.fromEntries(Object.entries(r.tiers).map(([key, rows]) => {
      if (rows.length > 64) throw new Error("Too many price tiers for network sharing.");
      return [key, rows.map(row => ({upToTokens: row.upToTokens, perMillionUsd: rate(row.perMillionUsd)!}))];
    }));
    return {name, rates: {source: pricing.source, tiers, input: rate(r.inputUsdPerMillionTokens), output: rate(r.outputUsdPerMillionTokens),
      cached: rate(r.cacheReadUsdPerMillionTokens), write: rate(r.cacheWrite5mUsdPerMillionTokens ?? r.cacheWriteUsdPerMillionTokens)}};
  }));
  return {models, local: allowed.map(v => v.local)};
}

export async function shareNetwork(client: CloudClient, config: AppConfig, selection: string[], signal: AbortSignal,
  ready: (value: {baseUrl: string; models: string[]}) => void) {
  client.requireUser();
  const binary = process.env.CCR_RESTAI_BIN?.trim() ? resolve(process.env.CCR_RESTAI_BIN) :
    join(__dirname, process.platform === "win32" ? "ccr-restai.exe" : "ccr-restai").replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  if (!existsSync(binary)) throw new Error("Install the CCR RestAI native host before sharing.");
  const {models, local} = await prepareNetwork(config, client.host, selection);
  if (signal.aborted) return;
  const grant = await client.joinNetwork(models);
  const center = new URL("/_restai/federation/v1/tunnel", client.host);
  center.protocol = center.protocol === "https:" ? "wss:" : "ws:";
  if (center.hostname === "localhost" && center.protocol === "ws:") center.hostname = "127.0.0.1";
  if (signal.aborted) {
    await client.networkLease(grant.lease, true).catch(() => {});
    return;
  }
  const child = spawn(binary, ["--cloud-edge"], {stdio: ["pipe", "ignore", "ignore"], windowsHide: true,
    env: {PATH: process.env.PATH, SystemRoot: process.env.SystemRoot}});
  const stop = new AbortController();
  const stopped = AbortSignal.any([signal, stop.signal]);
  const shutdown = () => {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000).unref();
    child.once("exit", () => clearTimeout(timer));
  };
  signal.addEventListener("abort", shutdown, {once: true});
  child.once("error", () => stop.abort());
  child.once("exit", () => stop.abort());
  child.stdin.on("error", () => stop.abort());
  try {
    child.stdin.write(JSON.stringify({center: center.href, node: grant.node, tunnel: grant.tunnel, peer: grant.peer, models: local}) + "\n");
    const deadline = Date.now() + 30000;
    let connected = false;
    let lastRenewed = Date.now();
    while (!stopped.aborted) {
      const state = await client.networkLease(grant.lease).catch(error => {
        if (error instanceof CloudError && error.code === "unavailable" && Date.now() - lastRenewed < 60000) return;
        throw error;
      });
      if (stopped.aborted) break;
      if (state) lastRenewed = Date.now();
      if (!connected && state?.online) {
        connected = true;
        ready({baseUrl: grant.baseUrl, models: models.map(m => `${grant.node}/${m.name}`)});
      }
      if (!connected && Date.now() > deadline) throw new Error("RestAI edge is offline. Check WebSocket forwarding and the CCR server.");
      await delay(connected ? 20000 : 300, undefined, {signal: stopped}).catch(() => {});
    }
    if (!signal.aborted) throw new Error("RestAI could not share these models. Check the native version and provider configuration.");
  } finally {
    signal.removeEventListener("abort", shutdown);
    if (!signal.aborted && child.exitCode === null && child.signalCode === null) shutdown();
    await client.networkLease(grant.lease, true).catch(() => {});
  }
}
