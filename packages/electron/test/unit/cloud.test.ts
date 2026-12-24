import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CloudClient } from "@ccr/core/cloud/client";
import { CloudError } from "@ccr/core/cloud/error";
import { newSyncKey, type Envelope } from "@ccr/core/cloud/snapshot";
import { createDefaultAppConfig } from "@ccr/core/config/default-config";
import { cloudAvatar } from "@ccr/electron/main/cloud-login.ts";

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

test("Cloud session and E2EE boundaries are shared across desktop and CLI", async t => {
  const root = mkdtempSync(join(tmpdir(), "ccr-cloud-boundaries-"));
  const oldOrigin = process.env.CCR_CLOUD_URL;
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
    if (oldOrigin === undefined) delete process.env.CCR_CLOUD_URL;
    else process.env.CCR_CLOUD_URL = oldOrigin;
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
    assert.equal(headers.get("cookie"), name === "POST /api/session" ? null : cookie);
    for (const value of [secret, providerKey, "my-private-provider"]) {
      assert.ok(!JSON.stringify({url, init}).includes(value));
    }
    if (name === "POST /api/session") {
      return Response.json({ principal: user }, { headers: { "set-cookie": cookie + "; HttpOnly" } });
    }
    if (name === "GET /api/session") return Response.json({ principal: user });
    if (name === "GET /api/ccr-sync/status") return Response.json({ revision: snapshot?.revision ?? 0, updatedAt: null });
    if (name === "GET /api/ccr-sync/snapshot") return Response.json({ uid: user.id, envelope: snapshot });
    if (name === "PUT /api/ccr-sync/snapshot") {
      snapshot = JSON.parse(String(init?.body)) as Envelope;
      assert.deepEqual(Object.keys(snapshot).sort(), ["ciphertext", "nonce", "revision", "tag", "version"]);
      return Response.json({ revision: snapshot.revision });
    }
    if (name === "POST /api/billing/accounts/self") return Response.json({ id: "a", currency: "USD", balance: "5", available: "4", held: "1" });
    if (name === "GET /api/billing/gateway/offers") return Response.json({ models: [
      { id: "mini", currency: "USD", name: "Mini", inputPerMillion: "1", outputPerMillion: "4", upstreamKey: providerKey },
      { id: "other", currency: "CNY" }
    ] });
    if (name.startsWith("GET /api/billing/accounts/a/keys?")) return Response.json({ keys: [{ id: "2", name: "CCR Desktop", rawKey: providerKey }] });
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
    process.env.CCR_CLOUD_URL = url;
    assert.throws(() => new CloudClient(root));
  }
  process.env.CCR_CLOUD_URL = host;
  const desktop = new CloudClient(root);
  assert.equal(await desktop.identity(), undefined);
  await assert.rejects(desktop.signIn(user.email, secret, false), CloudError);
  assert.equal(calls.length, 0);
  await desktop.signIn(user.email, password, false);
  assert.equal((await desktop.identity())?.uid, user.id);
  assert.deepEqual(calls, ["POST /api/session", "GET /api/session"]);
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
