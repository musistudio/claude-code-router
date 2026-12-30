import { createInterface } from "node:readline";
import { join } from "node:path";
import { publisherKeys } from "./network-crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { localAdmission, networkIdentity, trustPath } from "./network-auth";
import { spawn } from "node:child_process";
import { resolveRestaiBinary } from "@miwu/core/runtime/restai-binary";
import { setTimeout as delay } from "node:timers/promises";
import type { AppConfig } from "@miwu/core/contracts/app";
import { isGatewayProviderEnabled } from "@miwu/core/contracts/app";
import { compileRestaiRuntime } from "@miwu/core/gateway/core-runtime/restai";
import { networkModelPricing } from "@miwu/core/models/pricing-service";
import { providerProtocolForClientProtocol } from "@miwu/core/providers/runtime-topology";
import type { NetworkInvitation, NetworkLimits, NetworkListing, NetworkPolicy, NetworkStats } from "@miwu/core/contracts/cloud";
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
export type NetworkGrant = { shareId: string; node: string; tunnel: string; peer: string; lease: string; baseUrl: string; code?: string; limits?: NetworkLimits };
export type NetworkStatus = {
  baseUrl: string; hasKey: boolean;
  received?: NetworkListing[];
  devices: Array<{id: string; shareId:string; name: string; limits?: NetworkStats; models: Array<{id: string; rates: NetworkModel["rates"]}>}>;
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
  if (!selection.length || new Set(selection).size !== selection.length) {
    throw new Error("Select one or more distinct provider/model names to share.");
  }
  const allowed = selection.map(name => {
    const slash = name.indexOf("/");
    const model = name.slice(slash + 1);
    const provider = config.Providers.find(p => p.name === name.slice(0, slash));
    if (slash < 1 || !provider || !isGatewayProviderEnabled(provider) || !provider.models.includes(model) ||
      model === "*" || ["miwu-cloud", "ccr-cloud"].includes(provider.name.toLowerCase()) || /[\s\x00-\x1f\x7f]/.test(name) ||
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
    if (url.origin === host || url.username || url.password || url.hash || /^(?:rk_\d+\.|miwun_|ccrn_|miwu_local_|rd_|rds_)/.test(key ?? "") ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname)))) {
      throw new Error("Select a direct HTTPS or loopback provider outside miwu Cloud.");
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
  ready: (value: {pin: string; baseUrl: string; shareId:string; models: string[]; invitation?: NetworkInvitation}) => void, policy: NetworkPolicy | undefined,
  readConfig: () => Promise<AppConfig>, warning?: (count: number) => void) {
  client.requireUser();
  const binary = resolveRestaiBinary();
  const {models, local} = await prepareNetwork(config, client.host, selection);
  if (signal.aborted) return;
  const root = client.networkRoot();
  const ownerKey = networkIdentity(root).publicKey;
  const grant = await client.joinNetwork(models, policy);
  const center = new URL("/_restai/federation/v1/tunnel", client.host);
  center.protocol = center.protocol === "https:" ? "wss:" : "ws:";
  if (center.hostname === "localhost" && center.protocol === "ws:") center.hostname = "127.0.0.1";
  if (signal.aborted) {
    await client.networkLease(grant.lease, true).catch(() => {});
    return;
  }
  const trust = trustPath(root,grant.shareId);
  const recipient = publisherKeys(grant.shareId, policy?.maxOutputTokens);
  mkdirSync(trust, {mode:0o700});
  writeFileSync(join(trust,"publisher.pin"), recipient.pin, { mode:0o600, flag:"wx" });
  const child = spawn(binary, ["--cloud-edge"], {stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    env: {PATH: process.env.PATH, SystemRoot: process.env.SystemRoot}});
  const stop = new AbortController();
  const stopped = AbortSignal.any([signal, stop.signal]);
  const shutdown = () => {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000).unref();
    child.once("exit", () => clearTimeout(timer));
  };
  stopped.addEventListener("abort", shutdown, {once: true});
  let stale=false;
  let checking: Promise<boolean> | undefined;
  function current() {
    if (!checking) checking = readConfig().then(c => !!config.configRevision && c.configRevision === config.configRevision)
      .catch(() => false).then(ok => {
        if (!ok || !client.currentNetworkLogin()) {stale=true;stop.abort();}
        return ok && !stopped.aborted;
      }).finally(() => { checking = undefined; });
    return checking;
  }
  const poll = setInterval(() => void current(), 2000).unref();
  const admit = localAdmission(root, grant.shareId, grant.node, ownerKey, new Set(selection), policy, current, recipient, warning);
  const lines = createInterface({input:child.stdout});
  lines.on("line", line => {
    try {
      const [id,proof,body] = JSON.parse(line);
      if (!Number.isSafeInteger(id) || typeof proof !== "string" || typeof body !== "string") throw new Error();
      void admit(proof,Buffer.from(body,"base64")).then(ok => {
        if (!stopped.aborted) child.stdin.write(JSON.stringify([id,ok ? [ok.body.toString("base64"), ok.responseKey.toString("base64")] : null])+"\n");
      }).catch(() => stop.abort());
    } catch { stop.abort(); }
  });
  lines.on("error", () => stop.abort());
  child.once("error", () => stop.abort());
  child.once("exit", () => stop.abort());
  child.stdin.on("error", () => stop.abort());
  try {
    child.stdin.write(JSON.stringify({require_sealed_chat:true,center: center.href, node: grant.node, tunnel: grant.tunnel, peer: grant.peer, models: local, max_concurrency: policy?.maxConcurrency}) + "\n");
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
        const invitation = (policy?.visibility === "invite" || policy?.visibility === "link") && grant.code ?
          {code: grant.code, link: client.host + "/miwu-cloud/network#share=" + grant.code} : undefined;
        ready({pin:recipient.pin, shareId:grant.shareId, baseUrl: grant.baseUrl, invitation, models: models.map(m => `${grant.node}/${m.name}`)});
      }
      if (!connected && Date.now() > deadline) throw new Error("RestAI edge is offline. Check WebSocket forwarding and the miwu server.");
      await delay(connected ? 20000 : 300, undefined, {signal: stopped}).catch(() => {});
    }
    if(stale) throw new CloudError("staleConfig","Local configuration or login changed. Review settings before sharing again.");
    if (!signal.aborted) throw new Error("RestAI could not share these models. Check the native version and provider configuration.");
  } finally {
    clearInterval(poll);
    stop.abort();
    lines.close();
    rmSync(trust,{recursive:true,force:true});
    await client.networkLease(grant.lease, true).catch(() => {});
  }
}
