import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { loadSettings as loadAppConfig, saveSettings as saveAppConfig } from "./management-client";
import { loginInBrowser } from "@miwu/core/cloud/login";
import { openSystemExternal } from "@miwu/core/web/management-server";
import { networkIdentity, approvedKeys } from "@miwu/core/cloud/network-auth";
import { networkProxy } from "@miwu/core/cloud/network-proxy";
import { shareNetwork } from "@miwu/core/cloud/network";
import { paymentFailureMessage, validNetworkPolicy, type NetworkPolicy } from "@miwu/core/contracts/cloud";
import { CloudClient } from "@miwu/core/cloud/client";
import { CloudError } from "@miwu/core/cloud/error";
import { newSyncKey } from "@miwu/core/cloud/snapshot";

export const cloudHelp = `miwu Cloud
  miwu cloud server [origin|--default]  Show or save the trusted server for CLI and desktop
  miwu cloud login [github|google] [--no-browser]   Sign in via OAuth (default GitHub if enabled)
  miwu cloud login --admin <email>   Administrator password sign-in only
  miwu cloud login --device      Paste a short-lived code from the signed-in web console
  miwu cloud network             Show the encrypted relay URL and online models
  miwu cloud network identity     Show this device's Ed25519 public key
  miwu cloud network key --confirm   Rotate this device's session-bound network key
  miwu cloud network proxy <share-id> [publisher-pin]  Start an encrypted proxy. Verify remote pins outside Cloud (MIWU_CLOUD_NETWORK_KEY)
  miwu cloud network trusted <share-id>  List locally approved keys
  miwu cloud network allow <share-id> <public-key> --confirm   Approve a key verified outside Cloud
  miwu cloud network deny <share-id> <public-key> --confirm    Revoke local access and remove the member
  miwu cloud network revoke --confirm  Revoke all personal network keys
  miwu cloud network start <provider/model ...>   Share selected local models until Ctrl+C
    [--market | --invite email[,email...] | --link]   Publish, invite specific accounts, or share via link
    [--max-users N] [--concurrency N] [--max-requests N] [--per-user N] [--max-output-tokens N]   Optional positive integers, unlimited if omitted
  miwu cloud network market [cursor]   Browse up to 100 models at a time
  miwu cloud network add <share-id>   Add a market listing to your network
  miwu cloud network accept      Paste an invitation code or link (MIWU_CLOUD_SHARE_CODE)
  miwu cloud network usage       Show the last 50 device requests and estimated USD (no Cloud debit)
  miwu cloud devices             List signed-in installations and linked model keys
  miwu cloud remove-device <id>  Sign out another installation and revoke its linked keys
  miwu cloud reset-sync --confirm  Replace the cloud copy using local settings and a new sync key
  miwu cloud status              Show personal balance, model keys and snapshot revision
  miwu cloud models              List published models and prices per million tokens
  miwu cloud topup <amount> <USD|CNY> [--no-browser]  Start a Stripe wallet payment
  miwu cloud order <id>          Check a Stripe top-up with the payment provider
  miwu cloud connect [model ...]  Add or update miwu-cloud (select up to 256 models)
  miwu cloud test <model> --confirm  Send one billable chat request, limited to 8 output tokens
  miwu cloud revoke <id>         Revoke a model key
  miwu cloud keygen              Generate a private sync key. Save it separately.
  miwu cloud push [--replace]    Encrypt and upload local settings
  miwu cloud pull [--replace]    Replace portable settings with the cloud snapshot
  miwu cloud sync                Sync one direction if only one side changed
  miwu cloud restore             Restore the encrypted local backup from the last pull
  miwu cloud logout              Revoke this session

Set MIWU_CLOUD_URL to override the service origin. Check the URL before signing in.
For noninteractive use set only the required environment variable for that process.
Use MIWU_CLOUD_LOGIN_CODE for --device, MIWU_CLOUD_ADMIN_PASSWORD for --admin and MIWU_CLOUD_MFA_CODE for MFA.
Use MIWU_CLOUD_SYNC_KEY for snapshot operations. Keep keygen output private.
Portable settings include provider credentials, routing rules, virtual models,
preferred provider and timeout. Use the same sync key on each trusted device.
miwu Cloud cannot recover it. --replace discards changes on the destination.
`;

async function promptSecret(label: string, variable: string) {
  if (process.env[variable]) return process.env[variable]!;
  if (!process.stdin.isTTY) throw new Error("A terminal or " + variable + " is required.");
  process.stderr.write(label + " (hidden) ");
  const muted = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const input = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 });
  try {
    return await input.question("");
  } finally {
    input.close();
    process.stderr.write("\n");
  }
}

async function localConfig() {
  const config = await loadAppConfig();
  if (!config.configRevision) throw new Error("Unable to load the local miwu configuration. Sync cancelled.");
  return config;
}

export function networkStartOptions(args: string[]) {
  const models: string[] = [];
  const policy: NetworkPolicy = {visibility: "private"};
  const seen = new Set<string>();
  const invalid = () => new Error("Use --market, --invite email[,email...], or --link. Optional --max-users (with --link), --concurrency, --max-requests, --per-user and --max-output-tokens must be positive integers.");
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!flag.startsWith("--")) {
      models.push(flag);
      continue;
    }
    if (seen.has(flag)) throw invalid();
    seen.add(flag);
    if (flag === "--market") {
      policy.visibility = "market";
      continue;
    }
    if (flag === "--link") {
      policy.visibility = "link";
      continue;
    }
    const value = args[++i];
    if (!value || value.startsWith("--")) throw invalid();
    if (flag === "--invite") {
      policy.visibility = "invite";
      policy.recipients = value.split(",").map(email => email.trim().toLowerCase());
      continue;
    }
    if (!/^[1-9]\d*$/.test(value)) throw invalid();
    if (flag === "--max-users") policy.maxUsers = Number(value);
    else if (flag === "--concurrency") policy.maxConcurrency = Number(value);
    else if (flag === "--per-user") policy.maxRequestsPerUser = Number(value);
    else if (flag === "--max-requests") policy.maxRequests = Number(value);
    else if (flag === "--max-output-tokens") policy.maxOutputTokens = Number(value);
    else throw invalid();
  }
  const modes = ["--market", "--invite", "--link"].filter(flag => seen.has(flag)).length;
  if (!models.length || modes > 1 || !validNetworkPolicy(policy)) throw invalid();
  return {models, policy: seen.size ? policy : undefined};
}

export async function runCloudCommand(args: string[]) {
  const help = cloudHelp;
  const [action, param] = args;
  if (!action || ["--help", "-h", "help"].includes(action)) return process.stdout.write(help);
  if (action === "register") throw new Error("Use miwu cloud login. First OAuth sign-in creates an account if registration is open.");
  if (action === "server") {
    if (args.length > 2) throw new Error(help);
    if (param) CloudClient.setServer(param);
    return console.log(new CloudClient().host);
  }
  const client = new CloudClient();
  if (action === "login") {
    try {
      const options = args.slice(1);
      if (param === "--admin" && options.length === 2) {
        console.error("Administrator sign-in at", client.host);
        await client.loginAdmin(options[1], await promptSecret("Administrator password", "MIWU_CLOUD_ADMIN_PASSWORD"));
      } else if (param === "--device" && options.length === 1) {
        console.error("Sign in at " + client.host + "/console and generate a one-time CLI code. Only use a code from your own account.");
        await client.exchangeCliCode((await promptSecret("One-time login code", "MIWU_CLOUD_LOGIN_CODE")).trim());
      } else {
        const providers = options.filter(value => value !== "--no-browser");
        if (providers.length > 1 || options.length > 2 || (providers.length && !["github", "google"].includes(providers[0]))) {
          throw new Error("Use miwu cloud login [github|google] [--no-browser] or miwu cloud login --device.");
        }
        const enabled = await client.loginProviders();
        const provider = providers[0] ? enabled.find(id => id === providers[0]) : enabled[0];
        if (!provider) throw new Error("No matching OAuth provider enabled at " + client.host + ". Check miwu cloud server. Ask the administrator to enable GitHub or Google, or use miwu cloud login --device on an updated server. Administrators can use miwu cloud login --admin <email>.");
        const controller = new AbortController();
        const cancel = () => controller.abort();
        process.once("SIGINT", cancel);
        try {
          await loginInBrowser(client, provider, async url => {
            console.error("Open this URL on this machine to sign in with " + provider + "\n" + url);
            if (!options.includes("--no-browser")) {
              await openSystemExternal(url).catch(() => console.error("Open the URL manually or use miwu cloud login --device on a remote host."));
            }
          }, controller.signal);
        } finally { process.off("SIGINT", cancel); }
      }
    } catch (error) {
      if (!(error instanceof CloudError) || error.code !== "mfaRequired") throw error;
      await client.verifyMfa(await promptSecret("Authenticator or recovery code", "MIWU_CLOUD_MFA_CODE"));
    }
    if (!client.deviceBound) console.error("Signed in on a legacy server. Upgrade miwu Cloud to enable device management and issue model keys.");
    return console.log("Signed in to", client.host, "as", client.requireUser().email);
  }
  if (action === "topup") {
    if (!param || !["USD", "CNY"].includes(args[2]) ||
        (args.length !== 3 && !(args.length === 4 && args[3] === "--no-browser"))) {
      throw new Error("Use miwu cloud topup <amount> <USD|CNY> [--no-browser].");
    }
    const { order, checkout } = await client.stripeCheckout(param, args[2], randomUUID());
    console.log("Stripe", order.amount, order.currency, order.status, "· miwu cloud order", order.id);
    if (!checkout) return;
    if (args[3] === "--no-browser") {
      console.error("Keep this single-order checkout link private.");
      return console.log(checkout);
    }
    return openSystemExternal(checkout).catch(() => {
      throw new Error("Browser unavailable. Review this order at " + client.host + "/billing/commerce");
    });
  }
  if (action === "order") {
    if (!param || args.length !== 2) throw new Error("Use miwu cloud order <id>.");
    const order = await client.stripeStatus(param);
    if (order.paymentIssue === "paymentDeclined") {
      console.error(paymentFailureMessage(order.paymentReason)[1]);
    }
    return console.log("Stripe", order.id, order.amount, order.currency, order.status);
  }
  if (action === "test") {
    if (!param || args.length !== 3 || args[2] !== "--confirm") {
      throw new Error("This sends one billable request. Use miwu cloud test <model> --confirm.");
    }
    const result = await client.testModel(await localConfig(), param);
    console.log("OK · request", result.requestId ?? "unavailable", "· payer", result.payer ?? "personal wallet");
    if (result.estimate !== undefined && Number.isFinite(result.estimate)) {
      console.log("Estimated charge at list price", result.currency, result.estimate);
    }
    return console.log("Review settled charges at", client.host + "/billing");
  }
  if (action === "network") {
    client.requireUser();
    if (param === "identity" && args.length === 2) return console.log(networkIdentity(client.networkRoot()).publicKey);
    if (param === "trusted" && args.length === 3) return console.log(approvedKeys(client.networkRoot(),args[2]).join("\n"));
    if ((param === "allow" || param === "deny") && args.length === 5 && args[4] === "--confirm") {
      await client.networkTrust(args[2],args[3],param === "allow");
      return console.log(param === "allow" ? "Public key approved for this lease." : "Access revoked.");
    }
    if (param === "proxy" && (args.length === 3 || args.length === 4)) {
      const proxy = await networkProxy(client,args[2],await promptSecret("Network key","MIWU_CLOUD_NETWORK_KEY"), args[3]);
      console.log(proxy.baseUrl,proxy.token);
      console.error("Use this local URL and temporary token in your OpenAI client. Ctrl+C stops the end-to-end encrypted proxy.");
      return;
    }
    if (param === "start" && args.length >= 3) {
      const options = networkStartOptions(args.slice(2));
      const controller = new AbortController();
      const cancel = () => controller.abort();
      process.once("SIGINT", cancel);
      process.once("SIGTERM", cancel);
      try {
        await shareNetwork(client, await localConfig(), options.models, controller.signal, ({models, invitation, shareId, pin}) => {
          console.log("Online", ...models);
          console.log("Publisher pin", pin);
          console.log("Lease",shareId);
          if (invitation) console.log("Share code", invitation.code, "\nShare link", invitation.link);
          if (options.policy?.visibility === "market") console.log("Published in the model market. Approve caller public keys out of band before use.");
          console.error("Keep this command running to share. Ctrl+C stops sharing. Provider charges may apply.");
        }, options.policy, localConfig, count => console.error("80% of the shared request budget used.",count));
      } finally {
        process.off("SIGINT", cancel);
        process.off("SIGTERM", cancel);
      }
      return;
    }
    if (param === "market" && (args.length === 2 || (args.length === 3 && /^\d+$/.test(args[2])))) {
      const cursor = Number(args[2] ?? 0);
      const items = await client.networkMarket(cursor);
      if (items.reduce((n, item) => n + item.models.length, 0) === 100)
        console.error("Next page: miwu cloud network market", cursor + 100);
      return console.log(JSON.stringify(items, null, 2));
    }
    if ((param === "accept" && args.length === 2) || (param === "add" && args.length === 3)) {
      const item = await client.acceptNetwork(param === "accept"
        ? {code: await promptSecret("Share code or link", "MIWU_CLOUD_SHARE_CODE")}
        : {shareId: args[2]});
      console.error("Exchange your public key and the publisher pin outside Cloud. Give the pin to network proxy. The sharing device and model provider can read requests.");
      return console.log(...item.models);
    }
    if ((param === "key" || param === "revoke") && args.length === 3 && args[2] === "--confirm") {
      const result = await client.networkKey(param === "key");
      if (param === "revoke") return console.log("Network key revoked.");
      console.error("Store this network-only key securely. This replaces this device’s previous key. Use network proxy to encrypt and sign calls.");
      return console.log(result.key);
    }
    if (args.length > 2 || (param && !["status","usage"].includes(param))) throw new Error(help);
    const status = await client.networkStatus();
    if (param === "usage") return console.log(JSON.stringify(status.usage, null, 2));
    console.error("Encrypted relay only. Use the 127.0.0.1 URL from network proxy in your application.");
    console.log(status.baseUrl, status.hasKey ? "key active" : "no network key");
    for (const device of status.devices) {
      console.log("Lease",device.shareId);
      for (const model of device.models) console.log(model.id, device.name);
      if (device.limits) console.log(JSON.stringify(device.limits));
    }
    for (const share of status.received ?? []) console.log(share.visibility, ...share.models);
    return;
  }
  const withParam = ["remove-device", "revoke"].includes(action);
  const canReplace = ["push", "pull"].includes(action);
  if (action !== "connect" && (args.length > 2 || (action === "reset-sync" ? param !== "--confirm" : withParam ? !param : param !== undefined && !(canReplace && param === "--replace")))) {
    throw new Error(help);
  }
  if (action === "keygen") {
    console.error("Store this private sync key in your password manager. It cannot be recovered.");
    return console.log(newSyncKey());
  }
  const user = client.requireUser();
  switch (action) {
    case "devices":
      for (const d of await client.devices()) console.log(d.id, d.name, d.current ? "(current)" : "", d.lastSeenAt, d.keyCount, "keys");
      return;
    case "remove-device":
      await client.removeDevice(param);
      return console.log("Signed out device and revoked linked model keys.");
    case "reset-sync": {
      const revision = (await client.dashboard()).sync?.revision;
      if (!revision) throw new Error("No cloud snapshot to reset. Check status or use miwu cloud push.");
      console.error("Replacing cloud revision", revision, "for", user.email, "with this device's settings. Old cloud data cannot be recovered.");
      const key = (await promptSecret("New private sync key from miwu cloud keygen", "MIWU_CLOUD_SYNC_KEY")).trim();
      const saved = await client.sync(await localConfig(), saveAppConfig, "reset", key, false, revision);
      return console.log("Replaced cloud snapshot. New revision", saved.revision);
    }
    case "models": {
      const models = await client.catalog();
      if (!models.length) console.log("No published chat models.");
      for (const m of models) console.log(m.id, m.currency, m.inputPerMillion === null
        ? "metered · see /billing/models" : `${m.inputPerMillion} in / ${m.outputPerMillion} out per 1M tokens`);
      return;
    }
    case "logout":
      await client.logout();
      return console.log("Signed out.");
    case "status": {
      const { account, keys, sync, stripe } = await client.dashboard();
      console.log(user.email, client.host, "· revision", sync?.revision ?? "unavailable");
      if (account) console.log("Personal Balance", account.currency, account.balance, "· held", account.held, "· available", account.available);
      else console.log("Personal balance unavailable");
      if (stripe && account) console.log("Stripe top-ups", stripe.minimum, "–", stripe.maximum, account.currency);
      if (account && !account.sharedQuota) console.log(client.deviceBound ? "Inference billed to your personal wallet." : "Payer unavailable. Upgrade miwu Cloud.");
      if (account?.sharedQuota) console.log("Inference billed to organization", account.sharedQuota.name, account.sharedQuota.availableForRequests ? "(funded)" : "(no available funds or quota)");
      for (const k of keys ?? []) console.log(k.id, k.name);
      return;
    }
    case "revoke":
      await client.revoke(param);
      return console.log("Revoked key", param);
    case "connect": {
      const count = await client.connect(await localConfig(), saveAppConfig, args.length > 1 ? args.slice(1) : undefined, "cli");
      return console.log("Configured miwu-cloud with", count, "models. Restart the miwu gateway to apply.");
    }
    case "push": case "pull": case "sync": case "restore": {
      const key = (await promptSecret("Private sync key", "MIWU_CLOUD_SYNC_KEY")).trim();
      const { outcome, revision } = await client.sync(await localConfig(), saveAppConfig, action, key, param === "--replace");
      if (outcome === "restore") return console.log("Restored local settings. Restart the miwu gateway to apply.");
      if (outcome === "same") return console.log("Already in sync.");
      if (outcome === "push") return console.log("Uploaded encrypted revision", revision);
      return console.log("Imported revision", revision, "· encrypted backup saved. Restart the miwu gateway to apply.");
    }
    default: throw new Error(help);
  }
}
