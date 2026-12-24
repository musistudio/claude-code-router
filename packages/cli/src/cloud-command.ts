import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { loadAppConfig, saveAppConfig } from "@ccr/core/config/config";
import { CloudClient } from "@ccr/core/cloud/client";
import { newSyncKey } from "@ccr/core/cloud/snapshot";

const help = `CCR Cloud
  ccr cloud register <email>    Create an account and sign in
  ccr cloud login <email>       Sign in on this device
  ccr cloud status              Show personal balance, model keys and snapshot revision
  ccr cloud models              List published models and prices per million tokens
  ccr cloud redeem              Redeem a prepaid voucher
  ccr cloud connect             Add the ccr-cloud provider with a new model key
  ccr cloud revoke <id>         Revoke a model key
  ccr cloud keygen              Generate a private sync key. Save it separately.
  ccr cloud push [--replace]    Encrypt and upload local settings
  ccr cloud pull [--replace]    Replace portable settings with the cloud snapshot
  ccr cloud sync                Sync one direction if only one side changed
  ccr cloud restore             Restore the encrypted local backup from the last pull
  ccr cloud logout              Revoke this session

Set CCR_CLOUD_URL to your HTTPS origin (default http://127.0.0.1:3480).
Portable settings include provider credentials, routing rules, virtual models,
preferred provider and timeout. Use the same sync key on each trusted device.
CCR Cloud cannot recover it. --replace discards changes on the destination.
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
  if (!config.configRevision) throw new Error("Unable to load the local CCR configuration. Sync cancelled.");
  return config;
}

export async function runCloudCommand(args: string[]) {
  const [action, param] = args;
  if (!action || ["--help", "-h", "help"].includes(action)) return process.stdout.write(help);
  const withParam = ["login", "register", "revoke"].includes(action);
  const canReplace = ["push", "pull"].includes(action);
  if (args.length > 2 || (withParam ? !param : param !== undefined && !(canReplace && param === "--replace"))) {
    throw new Error(help);
  }
  if (action === "keygen") {
    console.error("Store this private sync key in your password manager. It cannot be recovered.");
    return console.log(newSyncKey());
  }
  const client = new CloudClient();
  if (action === "register" || action === "login") {
    const password = await promptSecret("Account password for " + client.host, "CCR_CLOUD_PASSWORD");
    const user = await client.signIn(param, password, action === "register");
    return console.log("Signed in to", client.host, "as", user.email);
  }
  const user = client.requireUser();
  switch (action) {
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
      if (account) console.log("Balance", account.currency, account.balance, "· held", account.held, "· available", account.available);
      else console.log("Balance unavailable");
      for (const k of keys ?? []) console.log(k.id, k.name);
      return;
    }
    case "redeem": {
      const account = await client.redeem((await promptSecret("Voucher", "CCR_CLOUD_VOUCHER")).trim());
      return console.log("Available balance", account.currency, account.available);
    }
    case "revoke":
      await client.revoke(param);
      return console.log("Revoked key", param);
    case "connect": {
      const count = await client.connect(await localConfig(), saveAppConfig);
      return console.log("Added ccr-cloud with", count, "models. Restart the CCR gateway to apply.");
    }
    case "push": case "pull": case "sync": case "restore": {
      const key = (await promptSecret("Private sync key", "CCR_CLOUD_SYNC_KEY")).trim();
      const { outcome, revision } = await client.sync(await localConfig(), saveAppConfig, action, key, param === "--replace");
      if (outcome === "restore") return console.log("Restored local settings. Restart the CCR gateway to apply.");
      if (outcome === "same") return console.log("Already in sync.");
      if (outcome === "push") return console.log("Uploaded encrypted revision", revision);
      return console.log("Imported revision", revision, "· encrypted backup saved. Restart the CCR gateway to apply.");
    }
    default: throw new Error(help);
  }
}
