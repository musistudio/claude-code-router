import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareNetwork } from "@miwu/core/cloud/network";
import { CloudClient } from "@miwu/core/cloud/client";
import { CloudError } from "@miwu/core/cloud/error";
import { newSyncKey, type Envelope } from "@miwu/core/cloud/snapshot";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import { cloudAvatar } from "@miwu/electron/main/cloud-login.ts";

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
  for (const override of [{enabled:false}, {api_key:"miwun_personal"}, {api_key:"rk_1.cloud"},
    {extraHeaders: {"X-Private": "secret"}}, {transformer: {name: "requires-hook"}}])
    await assert.rejects(prepareNetwork({...config, Providers:[{...provider, ...override}]}, host, [target]));
  await assert.rejects(prepareNetwork(config, "https://selected.example", [target]));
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
