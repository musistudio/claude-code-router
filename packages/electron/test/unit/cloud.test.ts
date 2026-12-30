import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareNetwork } from "@miwu/core/cloud/network";
import { CloudClient } from "@miwu/core/cloud/client";
import { CloudError } from "@miwu/core/cloud/error";
import { fingerprint, newSyncKey, type Envelope } from "@miwu/core/cloud/snapshot";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import { cloudAvatar, desktopIdentity } from "@miwu/electron/main/cloud-login.ts";
import { desktopCloud } from "@miwu/electron/main/cloud.ts";

test("Stripe Checkout is scoped to the signed-in personal wallet and stays outside the renderer", async t => {
  const original = globalThis.fetch;
  const previous = process.env.MIWU_CLOUD_URL;
  const host = process.env.MIWU_CLOUD_URL = `https://${randomUUID()}.cloud.test`;
  const client = new CloudClient();
  t.after(async () => {
    await client.logout().catch(() => {});
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.MIWU_CLOUD_URL;
    else process.env.MIWU_CLOUD_URL = previous;
  });
  const uid = randomUUID();
  const principal = { id: uid, email: "alice@example.test", bootstrap: false };
  const cookie = "restai_portal_session=" + randomBytes(32).toString("hex");
  const id = randomBytes(16).toString("hex");
  const accountId = randomUUID();
  const order = { id, provider: "STRIPE", kind: "TOPUP", amount: "12.50", accountId, currency: "USD" };
  const policy = { minimum: "1.00", maximum: "50.00", bonusBps: "100" };
  const url = "https://checkout.stripe.com/c/pay/cs_test_abc#opaque";
  let checkout = url, enabled = true, shared = false;
  let paymentIssue: string | undefined;
  let overrides = {};
  const bodies: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    const target = new URL(String(input));
    assert.equal(target.origin, host);
    assert.equal(init?.redirect, "error");
    if (target.pathname === "/api/session/desktop") {
      return Response.json({ principal }, { headers: { "set-cookie": cookie } });
    }
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("cookie"), cookie);
    assert.equal(headers.get("origin"), host);
    assert.equal(headers.get("x-portal-csrf"), "1");
    switch (target.pathname) {
      case "/api/session": return Response.json({ principal });
      case "/api/session/device": return Response.json({ id: "dev" });
      case "/api/billing/accounts/self": return Response.json({
        id: accountId, currency: "USD", sharedQuota: shared ? { name: "team", availableForRequests: true } : null
      });
      case "/api/billing/commerce/topup-options":
        assert.equal(target.searchParams.get("account"), accountId);
        return Response.json({ providers: enabled ? ["STRIPE"] : [], policy: { ...policy, enabled, currency: "USD" } });
      case "/api/billing/commerce/orders":
        assert.equal(init?.method, "POST");
        if (paymentIssue) return Response.json({ paymentIssue, orderId: id, message: "DO_NOT_LOG" }, { status: 502 });
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({ ...order, checkout, status: "OPEN", ...overrides });
      case `/api/billing/commerce/orders/${id}/reconcile`:
        assert.equal(init?.method, "POST");
        return Response.json({ ...order, status: "PAID", checkout: null, ...overrides });
      default: return new Response(null, { status: 404 });
    }
  };
  await client.exchangeDesktopCode("github", "code", "verifier");
  const key = randomUUID();
  assert.deepEqual((await client.dashboard()).stripe, policy);
  for (const amount of ["0", "0.99", "50.01", "12.345", "1e1", "-1", "NaN"]) {
    await assert.rejects(client.stripeCheckout(amount, "USD", key), { code: "payment" });
  }
  await assert.rejects(client.stripeCheckout("12.50", "CNY", key), { code: "payment" });
  await assert.rejects(client.stripeStatus("../orders"), { code: "payment" });
  shared = true;
  assert.equal((await client.dashboard()).stripe, undefined);
  await assert.rejects(client.stripeCheckout("12.50", "USD", key), { code: "payment" });
  shared = false;
  enabled = false;
  assert.equal((await client.dashboard()).stripe, undefined);
  await assert.rejects(client.stripeCheckout("12.50", "USD", key), { code: "payment" });
  enabled = true;
  const request = { action: "stripeCheckout" as const, uid, amount: "12.5", currency: "USD", idempotencyKey: key };
  const opened: string[] = [];
  const open = async (value: string) => { opened.push(value); };
  const save = async () => { throw new Error("must not edit configuration"); };
  assert.deepEqual(await desktopCloud({ ...request, uid: "other" }, save, open), { ok: false, error: "expired" });
  assert.equal(bodies.length, 0);
  for (paymentIssue of ["paymentAmount", "paymentRetry", "paymentSupport", "DO_NOT_LOG"]) {
    const error = paymentIssue === "DO_NOT_LOG" ? "payment" : paymentIssue;
    assert.deepEqual(await desktopCloud(request, save, open), { ok: false, error });
  }
  paymentIssue = undefined;
  for (checkout of ["javascript:alert(1)", "http://checkout.stripe.com/c/pay/abc", "https://checkout.stripe.com.evil.test/c/pay/abc",
    "https://name@checkout.stripe.com/c/pay/abc", "https://checkout.stripe.com:8443/c/pay/abc", "https://checkout.stripe.com/other"]) {
    assert.deepEqual(await desktopCloud(request, save, open), { ok: false, error: "payment" });
  }
  checkout = url;
  for (overrides of [{ amount: "120" }, { currency: "CNY" }, { accountId: "other" }, { provider: "WALLET" }]) {
    assert.deepEqual(await desktopCloud(request, save, open), { ok: false, error: "payment" });
  }
  overrides = {};
  assert.equal(opened.length, 0);
  const summary = { id, currency: "USD", amount: "12.50" };
  assert.deepEqual(await desktopCloud(request, save, open), { ok: true, order: { ...summary, status: "OPEN" } });
  assert.deepEqual(opened, [url]);
  for (const body of bodies) assert.deepEqual(body, {
    accountId, amount: "12.5", idempotencyKey: key, kind: "TOPUP", provider: "STRIPE"
  });
  assert.deepEqual(await desktopCloud({ action: "stripeStatus", uid, orderId: id }, save, open),
    { ok: true, order: { ...summary, status: "PAID" } });
  overrides = { status: "OPEN", paymentIssue: "paymentDeclined", paymentReason: "__proto__", declineCode: "private", message: "DO_NOT_LOG" };
  assert.deepEqual(await desktopCloud({ action: "stripeStatus", uid, orderId: id }, save, open),
    { ok: true, order: { ...summary, status: "OPEN", paymentIssue: "paymentDeclined" } });
  overrides = { ...overrides, paymentReason: "insufficient_funds" };
  assert.deepEqual(await desktopCloud({ action: "stripeStatus", uid, orderId: id }, save, open),
    { ok: true, order: { ...summary, status: "OPEN", paymentIssue: "paymentDeclined", paymentReason: "insufficient_funds" } });
  overrides = { ...overrides, status: "PAID" };
  assert.deepEqual(await desktopCloud({ action: "stripeStatus", uid, orderId: id }, save, open),
    { ok: true, order: { ...summary, status: "PAID" } });
  assert.equal(opened.length, 1);
});

test("Network exports contain selected models and price snapshots only", async () => {
  const provider = {
    name: "my-provider", api_key: "private-device-key", models: ["private", "org/shared"],
    capabilities: [
      {type: "openai_chat_completions" as const, models: ["private"], baseUrl: "https://private.example/v1"},
      {type: "openai_chat_completions" as const, models: ["org/shared"], baseUrl: "https://selected.example/v1"}
    ],
    billing: {inputPerMillionUsd: 1.1, outputPerMillionUsd: 0, tiers: {input: [
      {upToTokens: 20, perMillionUsd: 0.5}, {perMillionUsd: 1.125}
    ]}}
  };
  const config = {...createDefaultAppConfig(), Providers: [provider]};
  const host = "https://cloud.example";
  const target = "my-provider/org/shared";
  const {models, local} = await prepareNetwork(config, host, [target]);
  assert.equal(local.length, 1);
  assert.equal(local[0].url, "https://selected.example/v1/chat/completions");
  assert.equal(local[0].key, provider.api_key);
  assert.equal(models[0].name, target);
  assert.equal(models[0].rates.output, "0");
  assert.equal(models[0].rates.tiers?.input?.[1].perMillionUsd, "1.125");
  assert.doesNotMatch(JSON.stringify(models), /private|example|api_key/);
  for (const list of [[], [target, target], ["my-provider/*"], ["my-provider/invalid"]])
    await assert.rejects(prepareNetwork(config, host, list));
  for (const override of [{enabled:false}, {api_key:"miwun_personal"}, {api_key:"ccrn_personal"}, {api_key:"rk_1.cloud"},
    {extraHeaders: {"X-Private": "secret"}}, {transformer: {name: "requires-hook"}}])
    await assert.rejects(prepareNetwork({...config, Providers:[{...provider, ...override}]}, host, [target]));
  await assert.rejects(prepareNetwork(config, "https://selected.example", [target]));
});

test("Network policy must be valid and confirmed before a tunnel opens", async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-network-policy-"));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; rmSync(root, { recursive: true, force: true }); });
  const client = new CloudClient(root);
  const models = [{name: "local/chat", rates: {source: "unknown"}}];
  const policy = {visibility: "invite" as const, recipients: ["alex@example.test"], maxConcurrency: 2,
    maxRequests: 10, maxOutputTokens: 500};
  const linkPolicy = {visibility: "link" as const, maxUsers: 5, maxConcurrency: 2, maxRequests: 10, maxOutputTokens: 500};
  const code = "mwshare_" + randomBytes(12).toString("hex");
  let joins = 0, leaves = 0, accepted = 0;
  let joinResponse: (body: {auth:{shareId:string}; policy: typeof policy | typeof linkPolicy}) => unknown = body =>
    ({node:"dev",shareId:body.auth.shareId,lease:"test",limits:{...body.policy,maxRequests:11}});
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, client.host);
    assert.equal(url.hash + url.search, "");
    const body = JSON.parse(String(init?.body));
    switch (url.pathname) {
      case "/api/session/cli":
        return Response.json({principal:{id:"alice",email:"alice@example.test"}}, {
          headers:{"set-cookie":"restai_portal_session=" + randomBytes(32).toString("hex")}
        });
      case "/api/session/device": return Response.json({id:"dev"});
      case "/api/miwu-cloud/network/join":
        joins++;
        assert.match(body.auth.publicKey,/^[a-f0-9]{64}$/);
        assert.match(body.auth.shareId,/^share-[a-f0-9]{32}$/);
        return Response.json(joinResponse(body));
      case "/api/miwu-cloud/network/leave":
        assert.deepEqual(body,{lease:"test"});
        leaves++;
        return Response.json({online:false});
      case "/api/miwu-cloud/network/accept":
        assert.deepEqual(body,{code});
        accepted++;
        return Response.json({models:["share-123/local/chat"]});
      default: throw new Error("Unexpected network operation");
    }
  };
  await client.exchangeCliCode("miwul_" + randomBytes(24).toString("base64url"));
  for (const change of [{maxConcurrency:0}, {maxConcurrency:1.5}, {maxRequests:0.5}, {maxOutputTokens:-1},
    {maxUsers:2}, {recipients:[]}, {recipients:["bad"]}, {visibility:"market" as const}, {visibility:"link" as const}]) {
    await assert.rejects(client.joinNetwork(models,{...policy,...change}), {code:"invalidShare"});
  }
  for (const change of [{maxUsers:0}, {maxUsers:1.5}, {maxUsers:-1}, {recipients:["alex@example.test"]}]) {
    await assert.rejects(client.joinNetwork(models,{...linkPolicy,...change}), {code:"invalidShare"});
  }
  assert.equal(joins, 0);
  await assert.rejects(client.joinNetwork(models,policy), {code:"upgrade"});
  assert.equal(leaves,1);
  // Invite sharing does not require a share code from the server.
  joinResponse = body => ({node:"dev",shareId:body.auth.shareId,lease:"test",limits:body.policy});
  const inviteGrant = await client.joinNetwork(models,policy);
  assert.equal(inviteGrant.code, undefined);
  // Link sharing requires both matching maxUsers and a valid share code.
  await assert.rejects(client.joinNetwork(models,linkPolicy), {code:"upgrade"});
  joinResponse = body => ({node:"dev",shareId:body.auth.shareId,lease:"test",code,limits:{...body.policy,maxUsers:6}});
  await assert.rejects(client.joinNetwork(models,linkPolicy), {code:"upgrade"});
  joinResponse = body => ({node:"dev",shareId:body.auth.shareId,lease:"test",code,limits:body.policy});
  assert.equal((await client.joinNetwork(models,policy)).code, code);
  const linkGrant = await client.joinNetwork(models,linkPolicy);
  assert.equal(linkGrant.code, code);
  joinResponse = body => ({node:"dev",shareId:body.auth.shareId,lease:"test",code:"invalid",limits:body.policy});
  await assert.rejects(client.joinNetwork(models,policy), {code:"upgrade"});
  await assert.rejects(client.acceptNetwork({code:"https://other.test/miwu-cloud/network#share=" + code}), {code:"invalidInvitation"});
  await client.acceptNetwork({code:client.host + "/miwu-cloud/network#share=" + code});
  await client.acceptNetwork({code:client.host + "/ccr-cloud/network#share=" + code});
  assert.equal(accepted,2);
  assert.ok(!JSON.stringify(new CloudClient(root).user).includes(code));
});

test("large recipient lists span bounded pages and only the last page activates sharing", async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-network-pages-"));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; rmSync(root, {recursive: true, force: true}); });
  const client = new CloudClient(root);
  const recipients = Array.from({length: 48_000}, (_, i) => "recipient-" + i + "@network.test");
  const models = [{name: "local/chat", rates: {source: "unknown"}}];
  const seen: string[] = [];
  let cursor: string | undefined;
  let pages = 0;
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/session/cli") return Response.json({principal:{id:"owner",email:"owner@network.test"}}, {
      headers: {"set-cookie":"restai_portal_session=" + randomBytes(32).toString("hex")}
    });
    if (path === "/api/session/device") return Response.json({id:"dev"});
    assert.equal(path, "/api/miwu-cloud/network/join");
    assert.ok(Buffer.byteLength(String(init?.body)) < 1024 * 1024);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.cursor, cursor);
    assert.deepEqual(body.models, pages++ === 0 ? models : []);
    seen.push(...body.recipients);
    if (body.more) {
      assert.equal(body.policy, undefined);
      cursor = randomBytes(32).toString("base64url");
      return Response.json({cursor});
    }
    assert.deepEqual(body.policy, {visibility:"invite"});
    return Response.json({node:"dev",shareId:body.auth.shareId, lease:"test", code:"mwshare_" + "a".repeat(24), limits:body.policy});
  };
  await client.exchangeCliCode("miwul_" + randomBytes(24).toString("base64url"));
  await client.joinNetwork(models, {visibility:"invite", recipients});
  assert.ok(pages >= 3);
  assert.deepEqual(seen, recipients);
});

test("Cloud avatars accept only bounded images from the provider's HTTPS host", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const requests: string[] = [];
  globalThis.fetch = async (url, init) => {
    requests.push(String(url));
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "omit");
    assert.equal(new Headers(init?.headers).has("cookie"), false);
    const path = new URL(String(url)).pathname;
    if (path === "/svg") return new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
    if (path === "/large") return new Response(new Uint8Array(512 * 1024 + 1), { headers: { "content-type": "image/png" } });
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
  };
  for (const url of ["http://127.0.0.1/", "https://example.test/", "https://avatars.githubusercontent.com.example.test/",
    "https://name@lh3.googleusercontent.com/", "http://lh3.googleusercontent.com/", "https://lh3.googleusercontent.com:8000/"]) {
    assert.equal(await cloudAvatar(url), undefined);
  }
  assert.equal(requests.length, 0);
  assert.equal(await cloudAvatar("https://lh3.googleusercontent.com/large"), undefined);
  assert.equal(await cloudAvatar("https://lh3.googleusercontent.com/svg"), undefined);
  assert.equal(await cloudAvatar("https://lh3.googleusercontent.com/profile"), "data:image/jpeg;base64,AQID");
  assert.equal(await cloudAvatar("https://avatars.githubusercontent.com/u/12"), "data:image/jpeg;base64,AQID");
  assert.equal(requests.at(-1), "https://avatars.githubusercontent.com/u/12?s=96");
});

test("Legacy servers can sign in but cannot issue unbound device keys", async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-cloud-legacy-"));
  const original = globalThis.fetch;
  const cookie = "restai_portal_session=" + randomBytes(32).toString("hex");
  let status = 404;
  let keyCreated = false;
  t.after(() => { globalThis.fetch = original; rmSync(root, { recursive: true, force: true }); });
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/session/desktop" || (path === "/api/session" && init?.method === "POST")) {
      return Response.json({ principal: { id: "legacy", email: "admin@example.test", bootstrap: false } },
        { headers: { "set-cookie": cookie + "; HttpOnly" } });
    }
    if (path === "/api/session/device") return new Response(null, { status });
    if (path === "/api/session" && init?.method === "DELETE") return Response.json({});
    if (path === "/api/billing/accounts/self") return Response.json({ id: "a", currency: "USD" });
    if (path === "/api/billing/gateway/offers") return Response.json({models:[{id:"mini",currency:"USD"}]});
    if (path.endsWith("/keys")) keyCreated = true;
    throw new Error("Unexpected route");
  };
  const client = new CloudClient(root);
  await client.exchangeDesktopCode("google", "code", "verifier");
  assert.equal(new CloudClient(root).requireUser().uid, "legacy");
  assert.equal(client.deviceBound, false);
  await assert.rejects(client.connect(createDefaultAppConfig(), async next => next, ["mini"]), { code:"upgrade" });
  assert.equal(keyCreated, false);
  await client.logout();
  status = 503;
  await assert.rejects(client.loginAdmin("admin@example.test", "test-password"), { code:"unavailable" });
  assert.equal(new CloudClient(root).user, undefined);
});

test("Cloud MFA keeps the pending cookie in memory until Portal rotates it and binds the device", async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-mfa-"));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; rmSync(root, { recursive: true, force: true }); });
  const pending = "restai_portal_session=" + randomBytes(32).toString("hex");
  const verified = "restai_portal_session=" + randomBytes(32).toString("hex");
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const cookie = new Headers(init?.headers).get("cookie");
    calls.push(path);
    if (path === "/api/session/desktop") {
      assert.equal(cookie, null);
      return Response.json({ authenticated: false, mfaPending: true }, { headers: { "set-cookie": pending } });
    }
    if (path === "/api/security/totp/verify") {
      assert.equal(cookie, pending);
      assert.deepEqual(JSON.parse(String(init?.body)), { code: "123456" });
      return Response.json({ authenticated: true }, { headers: { "set-cookie": verified } });
    }
    assert.equal(cookie, verified);
    if (path === "/api/session") return Response.json({ principal: { id: "mfa", email: "user@example.test", bootstrap: false } });
    if (path === "/api/session/device") return Response.json({ id: "device" });
    throw new Error("Unexpected request");
  };
  const client = new CloudClient(root);
  await assert.rejects(client.exchangeDesktopCode("github", "code", "proof"), { code: "mfaRequired" });
  assert.equal(new CloudClient(root).user, undefined);
  assert.deepEqual(calls, ["/api/session/desktop"]);
  assert.equal((await client.verifyMfa("123456")).uid, "mfa");
  assert.equal(new CloudClient(root).deviceBound, true);
  await assert.rejects(client.verifyMfa("123456"), { code: "invalidLogin" });
  assert.deepEqual(calls, ["/api/session/desktop", "/api/security/totp/verify", "/api/session", "/api/session/device"]);
});

test("Cloud session and E2EE boundaries are shared across desktop and CLI", async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-cloud-boundaries-"));
  const oldOrigin = process.env.MIWU_CLOUD_URL;
  const host = "https://cloud.example.test";
  const cookie = "restai_portal_session=" + randomBytes(32).toString("hex");
  const password = randomBytes(32).toString("hex");
  const secret = newSyncKey();
  const user = { email: "member@example.test", id: "user-1", bootstrap: false };
  const providerKey = "rk_2." + randomBytes(32).toString("hex");
  let snapshot: Envelope | null = null;
  const calls: string[] = [];
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    if (oldOrigin === undefined) delete process.env.MIWU_CLOUD_URL;
    else process.env.MIWU_CLOUD_URL = oldOrigin;
    rmSync(root, { recursive: true, force: true });
  });
  globalThis.fetch = async (url, init) => {
    const path = String(url).slice(host.length);
    const name = init?.method + " " + path;
    calls.push(name);
    const headers = new Headers(init?.headers);
    assert.equal(new URL(String(url)).origin, host);
    assert.equal(headers.get("origin"), host);
    assert.equal(headers.get("x-portal-csrf"), "1");
    assert.equal(init?.redirect, "error");
    assert.equal(headers.get("cookie"), name === "POST /api/session/desktop" ? null : cookie);
    for (const value of [secret, providerKey, "my-private-provider"]) {
      assert.ok(!JSON.stringify({url, init}).includes(value));
    }
    if (name === "POST /api/session/desktop") {
      return Response.json({ principal: user }, { headers: { "set-cookie": cookie + "; HttpOnly" } });
    }
    if (name === "POST /api/session/device") return Response.json({ id: "dev-1" });
    if (name === "GET /api/session/devices") return Response.json({ devices: [] });
    if (name === "GET /api/session") return Response.json({ principal: user });
    if (name === "GET /api/miwu-sync/status") return Response.json({ revision: snapshot?.revision ?? 0, updatedAt: null });
    if (name === "GET /api/miwu-sync/snapshot") return Response.json({ uid: user.id, envelope: snapshot });
    if (name === "PUT /api/miwu-sync/snapshot") {
      snapshot = JSON.parse(String(init?.body)) as Envelope;
      assert.deepEqual(Object.keys(snapshot).sort(), ["ciphertext", "nonce", "revision", "tag", "version"]);
      return Response.json({ revision: snapshot.revision });
    }
    if (name === "POST /api/billing/accounts/self") return Response.json({ id: "a", currency: "USD", balance: "5", available: "4", held: "1" });
    if (name === "GET /api/billing/gateway/offers") return Response.json({ models: [
      { id: "mini", currency: "USD", name: "Mini", inputPerMillion: "1", outputPerMillion: "4", upstreamKey: providerKey },
      { id: "other", currency: "CNY" }
    ] });
    if (name.startsWith("GET /api/billing/accounts/a/keys?")) return Response.json({ keys: [{ id: "2", name: "miwu Desktop", rawKey: providerKey }] });
    if (name === "POST /api/billing/accounts/a/keys") {
      const data = JSON.parse(String(init?.body));
      assert.deepEqual(data.models, ["mini"]);
      assert.deepEqual(data.routes, ["/v1/chat/completions"]);
      return Response.json({ rawKey: providerKey, key: { id: "2" } });
    }
    if (name === "POST /api/billing/accounts/a/keys/2/revoke" || name === "DELETE /api/session") return Response.json({});
    throw new Error("Unexpected route");
  };
  for (const url of ["http://cloud.example.test", "https://user@cloud.example.test", host + "/api"]) {
    process.env.MIWU_CLOUD_URL = url;
    assert.throws(() => new CloudClient(root));
  }
  delete process.env.MIWU_CLOUD_URL;
  assert.equal(new CloudClient(root).host, "https://usemiwu.dev");
  assert.throws(() => CloudClient.setServer("http://cloud.example.test", root));
  CloudClient.setServer(host, root);
  assert.equal(new CloudClient(root).host, host);
  process.env.MIWU_CLOUD_URL = "https://override.example.test";
  assert.equal(new CloudClient(root).host, process.env.MIWU_CLOUD_URL);
  process.env.MIWU_CLOUD_URL = host;
  const desktop = new CloudClient(root);
  assert.equal(await desktop.identity(), undefined);
  await assert.rejects(desktop.exchangeCliCode(secret), CloudError);
  assert.equal(calls.length, 0);
  await desktop.exchangeDesktopCode("github", randomBytes(32).toString("hex"), password);
  assert.equal((await desktop.identity())?.uid, user.id);
  assert.deepEqual(calls, ["POST /api/session/desktop", "POST /api/session/device", "GET /api/session"]);
  const cli = new CloudClient(root);
  assert.equal(cli.requireUser().uid, user.id);
  assert.throws(() => cli.requireUser("other"), CloudError);
  const config = createDefaultAppConfig();
  config.Providers = [{ name: "my-private-provider", models: ["other"], api_key: providerKey }];
  const unexpected = async () => { throw new Error("Unexpected config write"); };
  await desktop.sync(config, unexpected, "push", secret);
  const dashboard = await cli.dashboard();
  assert.equal(dashboard.sync?.revision, 1);
  assert.deepEqual(dashboard.offers?.map(row => row.id), ["mini"]);
  for (const value of [cookie, secret, password, providerKey]) assert.ok(!JSON.stringify(dashboard).includes(value));
  await assert.rejects(cli.sync(config, unexpected, "pull", newSyncKey()), {code:"authentication"});
  assert.equal(calls.filter(c => c.startsWith("PUT")).length, 1);
  await assert.rejects(cli.connect(config, unexpected, []), {code:"invalidModels"});
  await assert.rejects(cli.connect(config, unexpected, ["other"]), {code:"invalidModels"});
  assert.ok(!calls.includes("POST /api/billing/accounts/a/keys"));
  await assert.rejects(cli.connect(config, unexpected, ["mini"]), /Unexpected config write/);
  assert.equal(calls.at(-1), "POST /api/billing/accounts/a/keys/2/revoke");
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const data = readFileSync(join(file.parentPath, file.name), "utf8");
    for (const value of [password, secret, providerKey]) assert.ok(!data.includes(value));
  }
  await desktop.logout();
  assert.equal(new CloudClient(root).user, undefined);
});

test("the publisher authenticates the exact body and the current lease without trusting the relay", async t => {
  const { networkIdentity, changeTrust, localAdmission, trustPath } = await import("@miwu/core/cloud/network-auth");
  const { mkdirSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(),"miwu-authorize-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const owner = networkIdentity(root);
  const guest = networkIdentity(join(root,"guest"));
  const relay = networkIdentity(join(root,"relay"));
  const lease = "share-" + randomBytes(16).toString("hex");
  const old = "share-" + randomBytes(16).toString("hex");
  mkdirSync(trustPath(root,lease));
  let current = true;
  const {publisherKeys, sealChat, parsePublisher, statement} = await import("@miwu/core/cloud/network-crypto");
  const recipient = publisherKeys(lease,20);
  const {pin} = recipient;
  assert.throws(()=>parsePublisher(old,pin));
  const admit = localAdmission(root,lease,"device",owner.publicKey,new Set(["p/chat"]),
    {visibility:"market",maxOutputTokens:20,maxRequests:3,maxRequestsPerUser:2},async()=>current,recipient);
  const body = Buffer.from(JSON.stringify({model:"p/chat",messages:[{role:"user",content:"secret message"}],max_tokens:20}));
  const seal = (data=body) => sealChat(guest,lease,lease,pin,data);
  const allow = async ({proof,wire,responseKey}:ReturnType<typeof seal>) => {
    const opened = await admit(proof,wire);
    if(!opened) return false;
    assert.deepEqual(opened.body,body);
    assert.deepEqual(opened.responseKey,responseKey);
    return true;
  };
  const call = (data=body) => allow(seal(data));
  const sample = seal();
  assert.equal(sample.wire.includes("secret message"),false);
  assert.notDeepEqual(sample.wire, seal().wire);
  assert.equal(await call(),false);
  changeTrust(root,lease,guest.publicKey,true);
  assert.equal(await allow(sealChat(relay,lease,lease,pin,body)),false);
  assert.equal(await allow(sealChat(guest,old,lease,publisherKeys(old).pin,body)),false);
  assert.equal(await allow(sealChat(guest,lease,lease,publisherKeys(lease,20).pin,body)),false);
  const modified = Buffer.from(sample.wire);
  modified[modified.length-1] ^= 1;
  assert.equal(await admit(sample.proof,modified),false);
  // Even a valid signature on altered ciphertext must fail AEAD verification.
  const fields = sample.proof.slice(0,-129);
  const {sign} = await import("node:crypto");
  const resign = (wire:Buffer) => fields+"."+sign(null,statement(lease,fields,wire),guest.privateKey).toString("hex");
  assert.equal(await admit(resign(modified),modified),false);
  assert.equal(await admit(resign(body),body),false);
  for(const invalid of [{temperature:"1"},{stream_options:[]},{tools:[{type:"function",function:1}]},{max_tokens:21},{model:"p/other"},{n:2},{max_tokens:undefined},{best_of:3},
    {messages:[{role:"user",content:[{type:"image_url"}]}]}]) {
    assert.equal(await call(Buffer.from(JSON.stringify({...JSON.parse(body.toString()),...invalid}))),false);
  }
  current=false;
  assert.equal(await call(),false);
  current=true;
  const now=Date.now();
  const clock=t.mock.method(Date,"now",()=>now-60000);
  const expired=seal();
  clock.mock.restore();
  assert.equal(await allow(expired),false);
  const request=seal();
  assert.deepEqual(await Promise.all([allow(request),allow(request)]),[true,false]);
  assert.equal(await call(),true);
  assert.equal(await call(),false);
  const unlimited=localAdmission(root,lease,"device",owner.publicKey,new Set(["p/chat"]),undefined,async()=>true,recipient);
  const limitedUsers=localAdmission(root,lease,"device",owner.publicKey,new Set(["p/chat"]),
    {visibility:"link",maxUsers:1,maxOutputTokens:20},async()=>true,recipient);
  const secondGuest = networkIdentity(join(root,"guest2"));
  changeTrust(root,lease,secondGuest.publicKey,true);
  const firstGuestCall = sealChat(guest,lease,lease,pin,body);
  assert.ok(await limitedUsers(firstGuestCall.proof,firstGuestCall.wire));
  const secondGuestCall = sealChat(secondGuest,lease,lease,pin,body);
  assert.equal(await limitedUsers(secondGuestCall.proof,secondGuestCall.wire),false);
  const ownerCall = sealChat(owner,lease,"device",pin,body);
  assert.ok(await limitedUsers(ownerCall.proof,ownerCall.wire));
  changeTrust(root,lease,guest.publicKey,false);
  assert.equal(await unlimited(sample.proof,sample.wire),false);
  assert.throws(()=>changeTrust(root,lease,guest.publicKey,true),/revoked/);
  assert.equal(await allow(sealChat(owner,lease,"device",pin,body)),true);
  assert.equal(await allow(sealChat(owner,lease,"device",pin,body)),false);
});

test("sealed responses authenticate order, final receipt and EOF before reporting completion", async () => {
  const { openResponse } = await import("@miwu/core/cloud/network-crypto");
  const { createCipheriv } = await import("node:crypto");
  const key = randomBytes(32);
  function record(index: number, text: string, secret = key) {
    const payload = Buffer.from(text);
    const header = Buffer.alloc(text ? 4 : 20);
    header.writeUInt32BE(payload.length);
    const nonce = Buffer.alloc(12);
    nonce.writeUInt32BE(index, 8);
    const cipher = createCipheriv("aes-256-gcm", secret, nonce);
    cipher.setAAD(header);
    return Buffer.concat([header, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
  }
  const a = record(0, "data: 你好\n\n");
  const b = record(1, "data: [DO");
  const c = record(2, "NE]\r\n\r\n");
  const end = record(3, "");
  async function* bytes(parts: Buffer[]) {
    for(const part of parts) for(const byte of part) yield Buffer.of(byte);
  }
  const iterator = openResponse(bytes([a,b,c,end]),key,true);
  assert.equal((await iterator.next()).value?.toString(), "data: 你好\n");
  let rest = "";
  for await(const piece of iterator) rest += piece;
  assert.equal(rest, "\ndata: [DONE]\n\n");
  const changed = Buffer.from(end);
  changed[7] ^= 1;
  const bad = Buffer.from(a);
  bad[4] ^= 1;
  for (const parts of [[bad,b,c,end], [a,c,b,end], [a,a,b,c,end], [a,b,c], [a,b,c,changed],
    [a,b,c,end,end], [a,b,c,end.subarray(0,-1)], [a,end], [Buffer.from("data: [DONE]\n\n")]]) {
    let sent = "";
    await assert.rejects(async () => {
      for await (const chunk of openResponse(bytes(parts), key, true)) sent += chunk;
    });
    assert.doesNotMatch(sent,/DONE/);
    if (parts[0]===bad) assert.equal(sent,"");
  }
  const other = randomBytes(32);
  const json = record(0,'{"choices":[]}',other);
  const final = record(1,"",other);
  for (const [source,k] of [[[json],other],[[json,final],key]] as const) {
    let sent = false;
    await assert.rejects(async () => {
      for await(const _piece of openResponse(bytes([...source]), k, false)) sent = true;
    });
    assert.equal(sent,false);
  }
});

test("desktop avatars survive restart and failed refreshes without crossing accounts", async t => {
  const root = mkdtempSync(join(tmpdir(), "miwu-avatar-"));
  const host = "https://cloud.test";
  const dir = join(root, "cloud", fingerprint(host));
  mkdirSync(dir, { recursive: true });
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    rmSync(root, { recursive: true, force: true });
  });
  const user = { uid: "alice", email: "alice@example.test", avatar: "https://avatars.githubusercontent.com/u/1" };
  globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } });
  const expected = "data:image/png;base64,AQID";
  assert.equal((await desktopIdentity(user, host, root)).avatar, expected);
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error("offline"); };
  assert.equal((await desktopIdentity(user, host, root)).avatar, expected);
  assert.equal(requests, 0);
  const file = join(dir, fingerprint(user.uid) + ".avatar");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), expires: 0 }));
  assert.equal((await desktopIdentity(user, host, root, { blockOnFetch: false })).avatar, expected);
  assert.equal((await desktopIdentity(user, host, root)).avatar, expected);
  assert.ok(requests >= 1);
  assert.equal((await desktopIdentity({ ...user, uid: "bob" }, host, root)).avatar, undefined);
  assert.equal((await desktopIdentity({ ...user, avatar: user.avatar + "2" }, host, root)).avatar, undefined);
});
