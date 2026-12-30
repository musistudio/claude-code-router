import assert from "node:assert/strict";
import test from "node:test";
import { CloudClient } from "@miwu/core/cloud/client";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import { decide, fingerprint, newSyncKey, portable, remoteId, seal, unseal } from "@miwu/core/cloud/snapshot";
import { networkStartOptions, runCloudCommand } from "../../src/cloud-command";
import { redact } from "../../src/inputs";

test("cloud topup --no-browser preserves both Stripe checkout paths and rejects unrelated URLs", async t => {
  let checkout;
  const account = { id: crypto.randomUUID(), currency: "USD" };
  const policy = { enabled: true, currency: "USD", minimum: "1.00", maximum: "50.00", bonusBps: "0" };
  t.mock.method(CloudClient.prototype, "request", async (path, method, body) => {
    if (path === "billing/accounts/self") return Response.json(account);
    if (path === "billing/commerce/topup-options?account=" + account.id) {
      return Response.json({ providers: ["STRIPE"], policy });
    }
    assert.equal(path, "billing/commerce/orders");
    assert.equal(method, "POST");
    return Response.json({ ...body, id: "a".repeat(32), currency: "USD", status: "OPEN", checkout });
  });
  const output = t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const topup = () => runCloudCommand(["topup", "1.00", "USD", "--no-browser"]);
  for (const prefix of ["c", "g"]) {
    checkout = `https://checkout.stripe.com/${prefix}/pay/cs_test_abc?locale=zh#opaque`;
    await topup();
    assert.deepEqual(output.mock.calls.at(-1).arguments, [checkout]);
  }
  output.mock.resetCalls();
  for (checkout of [
    "https://checkout.stripe.com/x/pay/abc",
    "https://checkout.stripe.com/g/payment/abc",
    "https://checkout.stripe.com/other/g/pay/abc",
    "https://checkout.stripe.com.example.test/g/pay/abc",
    "http://checkout.stripe.com/g/pay/abc",
    "https://user@checkout.stripe.com/g/pay/abc",
    "https://checkout.stripe.com:8443/g/pay/abc",
  ]) {
    await assert.rejects(topup(), { code: "payment" });
  }
  assert.equal(output.mock.callCount(), 0);
});

test("cloud order distinguishes a declined attempt from a closed order", async t => {
  const id = "a".repeat(32);
  t.mock.method(CloudClient.prototype, "stripeStatus", async () => ({
    id, amount: "1.00", currency: "USD", status: "OPEN", paymentIssue: "paymentDeclined"
  }));
  const output = t.mock.method(console, "log", () => {});
  const warning = t.mock.method(console, "error", () => {});
  await runCloudCommand(["order", id]);
  assert.match(warning.mock.calls[0].arguments[0], /payment attempt failed/);
  assert.deepEqual(output.mock.calls[0].arguments, ["Stripe", id, "1.00", "USD", "OPEN"]);
  CloudClient.prototype.stripeStatus.mock.mockImplementation(async () => ({
    id, amount: "1.00", currency: "USD", status: "OPEN", paymentIssue: "paymentDeclined", paymentReason: "insufficient_funds"
  }));
  await runCloudCommand(["order", id]);
  assert.match(warning.mock.calls[1].arguments[0], /insufficient funds/);
});

test("network start keeps private defaults, validates limits and never combines invitations with public listings", () => {
  const start = (...flags) => networkStartOptions(["own/chat", ...flags]);
  assert.equal(start().policy, undefined);
  assert.deepEqual(start("--market", "own/second"), {
    models: ["own/chat", "own/second"], policy: {visibility:"market"}
  });
  assert.deepEqual(start("--invite", "A@example.com,b@example.com", "--concurrency", "3",
    "--max-requests", "100", "--max-output-tokens", "800").policy, {
    visibility:"invite", recipients:["a@example.com","b@example.com"], maxConcurrency:3, maxRequests:100, maxOutputTokens:800
  });
  const recipients = Array.from({length: 21}, (_, i) => "user" + i + "@example.com");
  assert.deepEqual(start("--invite", recipients.join(","), "--concurrency", "1000",
    "--max-requests", "10000001", "--max-output-tokens", "10000002").policy, {
    visibility:"invite", recipients, maxConcurrency:1000, maxRequests:10_000_001, maxOutputTokens:10_000_002
  });
  assert.deepEqual(start("--link", "--max-users", "5", "--concurrency", "2").policy, {
    visibility:"link", maxUsers:5, maxConcurrency:2
  });
  assert.deepEqual(start("--link").policy, { visibility:"link" });
  for (const flags of [["--invite","a@example.com","--market"], ["--invite","a@example.com","--link"], ["--market","--link"],
    ["--invite","a@example.com","--max-users","2"], ["--max-users","2"], ["--link","--max-users","0"],
    ["--invite","bad"], ["--invite"],
    ["--max-requests","0"], ["--max-requests","1.5"], ["--max-output-tokens","9007199254740993"],
    ["--concurrency","-1"], ["--concurrency","1e9"], ["--market","--market"], ["--unknown","1"]]) {
    assert.throws(() => start(...flags));
  }
  const code = "mwshare_" + "a".repeat(24);
  assert.doesNotMatch(String(redact("https://example.test/miwu-cloud/network#share=" + code)), /mwshare_/);
  assert.doesNotMatch(String(redact("miwun_" + "a".repeat(43))), /miwun_/);
});

const config = createDefaultAppConfig();
config.Providers.push({ name: "example", api_key: "private-provider-key", models: ["chat"] });
config.APIKEY = "device-only";
const settings = portable(config);
const key = newSyncKey();

test("cloud snapshots are randomized, authenticated and scoped to a user and revision", () => {
  const first = seal(settings, key, "a", 1);
  const second = seal(settings, key, "a", 1);
  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.ciphertext, second.ciphertext);
  assert.doesNotMatch(JSON.stringify(first), /private-provider-key|example|device-only/);
  const loaded = unseal(first, key, "a");
  assert.equal(loaded.Providers[0].api_key, "private-provider-key");
  assert.equal(loaded.APIKEY, undefined);
  assert.equal(loaded.gateway, undefined);
  assert.throws(() => unseal(first, key, "b"));
  assert.throws(() => unseal(first, newSyncKey(), "a"));
  assert.throws(() => unseal({ ...first, revision: 2 }, key, "a"));
  assert.throws(() => unseal({ ...first, tag: first.tag.slice(0, 12) }, key, "a"));
  assert.throws(() => unseal({ ...first, ciphertext: second.ciphertext }, key, "a"));
  assert.throws(() => seal(settings, "account-password", "a", 1));
});

test("Cloud model credentials stay on this device, including on legacy imports", () => {
  const privateKey = "rk_11.credential";
  const provider = { name: "miwu-cloud", models: ["mini"], api_key: privateKey };
  const local = { ...config, Providers: [...config.Providers, provider] };
  const safe = portable(local);
  assert.equal(portable({ ...config, Providers: [{ ...provider, name: "legacy-cloud" }] }).Providers[0].api_key, undefined);
  assert.equal(safe.Providers.at(-1).api_key, undefined);
  assert.equal(provider.api_key, privateKey);
  const old = { ...safe, Providers: local.Providers };
  assert.equal(unseal(seal(old, key, "a", 1), key, "a").Providers.at(-1).api_key, undefined);
  const backup = seal(old, key, "local-backup/a", 1);
  assert.equal(unseal(backup, key, "local-backup/a").Providers.at(-1).api_key, privateKey);
  assert.throws(() => unseal(backup, key, "a"));
});

test("sync refuses rollback, forks and concurrent edits", () => {
  const first = seal(settings, key, "a", 1);
  const current = seal(settings, key, "a", 2);
  const next = seal(settings, key, "a", 3);
  const cursor = { local: fingerprint(settings), remote: remoteId(current), revision: 2 };
  const edited = { ...settings, preferredProvider: "changed" };
  assert.equal(decide("sync", settings, null), "push");
  assert.equal(decide("sync", settings, current, cursor), "same");
  assert.equal(decide("sync", edited, current, cursor), "push");
  assert.equal(decide("sync", settings, next, cursor), "pull");
  assert.throws(() => decide("sync", edited, next, cursor), /conflict/);
  assert.throws(() => decide("push", edited, next, cursor), /conflict/);
  assert.throws(() => decide("pull", edited, next, cursor), /conflict/);
  assert.equal(decide("pull", edited, next, cursor, true), "pull");
  assert.equal(decide("push", edited, next, cursor, true), "push");
  for (const revision of [null, first, seal(settings, key, "a", 2)]) {
    assert.throws(() => decide("pull", settings, revision, cursor, true), /inconsistent/);
  }
});
