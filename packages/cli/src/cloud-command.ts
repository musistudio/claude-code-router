import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { loadSettings as loadAppConfig, saveSettings as saveAppConfig } from "./management-client";
import { loginInBrowser } from "@miwu/core/cloud/login";
import { openSystemExternal } from "@miwu/core/web/management-server";
import { shareNetwork } from "@miwu/core/cloud/network";
import { CloudClient } from "@miwu/core/cloud/client";
import { CloudError } from "@miwu/core/cloud/error";
import { newSyncKey } from "@miwu/core/cloud/snapshot";

export const cloudHelp = `miwu Cloud
  miwu cloud server [origin|--default]  Show or save the trusted server for CLI and desktop
  miwu cloud login [github|google] [--no-browser]   Sign in via OAuth (default GitHub if enabled)
  miwu cloud login --admin <email>   Administrator password sign-in only
  miwu cloud login --device      Paste a short-lived code from the signed-in web console
  miwu cloud network             Show personal base URL and online provider models
  miwu cloud network key --confirm   Issue or rotate the personal network bearer key
  miwu cloud network revoke --confirm  Disable the personal network key
  miwu cloud network start <provider/model ...>   Share selected local models until Ctrl+C
  miwu cloud network usage       Show the last 50 device requests and estimated USD (no Cloud debit)
  miwu cloud devices             List signed-in installations and linked model keys
  miwu cloud remove-device <id>  Sign out another installation and revoke its linked keys
  miwu cloud reset-sync --confirm  Replace the cloud copy using local settings and a new sync key
  miwu cloud status              Show personal balance, model keys and snapshot revision
  miwu cloud models              List published models and prices per million tokens
  miwu cloud redeem              Redeem a prepaid voucher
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
Use MIWU_CLOUD_VOUCHER for redeem and MIWU_CLOUD_SYNC_KEY for snapshot operations. Keep keygen output private.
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
    if (param === "start" && args.length >= 3) {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      process.once("SIGINT", cancel);
      process.once("SIGTERM", cancel);
      try {
        await shareNetwork(client, await localConfig(), args.slice(2), controller.signal, ({baseUrl, models}) => {
          console.log("Online", baseUrl, ...models);
          console.error("Keep this command running to share. Ctrl+C stops sharing. Provider charges may apply.");
        });
      } finally {
        process.off("SIGINT", cancel);
        process.off("SIGTERM", cancel);
      }
      return;
    }
    if ((param === "key" || param === "revoke") && args.length === 3 && args[2] === "--confirm") {
      const result = await client.networkKey(param === "key");
      if (param === "revoke") return console.log("Network key revoked.");
      console.error("Store this network-only key securely. This replaces the previous key.");
      return console.log(result.key);
    }
    if (args.length > 2 || (param && !["status","usage"].includes(param))) throw new Error(help);
    const status = await client.networkStatus();
    if (param === "usage") return console.log(JSON.stringify(status.usage, null, 2));
    console.log(status.baseUrl, status.hasKey ? "key active" : "no network key");
    for (const device of status.devices) for (const model of device.models) console.log(model.id, device.name);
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
      const { account, keys, sync } = await client.dashboard();
      console.log(user.email, client.host, "· revision", sync?.revision ?? "unavailable");
      if (account) console.log("Personal Balance", account.currency, account.balance, "· held", account.held, "· available", account.available);
      else console.log("Personal balance unavailable");
      if (account && !account.sharedQuota) console.log(client.deviceBound ? "Inference billed to your personal wallet." : "Payer unavailable. Upgrade miwu Cloud.");
      if (account?.sharedQuota) console.log("Inference billed to organization", account.sharedQuota.name, account.sharedQuota.availableForRequests ? "(funded)" : "(no available funds or quota)", "· vouchers credit your personal wallet only");
      for (const k of keys ?? []) console.log(k.id, k.name);
      return;
    }
    case "redeem": {
      const payer = (await client.dashboard()).account?.sharedQuota;
      if (payer) console.error("Vouchers fund your personal wallet only. Inference is billed to", payer.name);
      const account = await client.redeem((await promptSecret("Voucher", "MIWU_CLOUD_VOUCHER")).trim());
      return console.log("Available balance (personal)", account.currency, account.available);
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
