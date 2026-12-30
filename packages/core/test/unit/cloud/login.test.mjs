import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { loginInBrowser, renderCloudLoginPage, resolveCloudLoginLanguage } from "@miwu/core/cloud/login";

test("resolveCloudLoginLanguage prioritizes explicit local language, then Accept-Language weights, then local environment", () => {
  assert.equal(resolveCloudLoginLanguage({ language: "zh", acceptLanguage: "en-US,en;q=0.9", env: { LANG: "en_US.UTF-8" } }), "zh");
  assert.equal(resolveCloudLoginLanguage({ language: "en", acceptLanguage: "zh-CN,zh;q=0.9", env: { LANG: "zh_CN.UTF-8" } }), "en");
  assert.equal(resolveCloudLoginLanguage({ language: "system", acceptLanguage: "zh-CN,zh;q=0.9,en;q=0.8", env: { LANG: "en_US.UTF-8" } }), "zh");
  assert.equal(resolveCloudLoginLanguage({ acceptLanguage: "en-US,en;q=0.9,zh-CN;q=0.8", env: { LANG: "zh_CN.UTF-8" } }), "en");
  assert.equal(resolveCloudLoginLanguage({ acceptLanguage: "en;q=0.5, zh-Hans;q=0.9", env: {} }), "zh");
  assert.equal(resolveCloudLoginLanguage({ acceptLanguage: "zh-CN;q=0, en-US;q=0.8", env: {} }), "en");
  assert.equal(resolveCloudLoginLanguage({ acceptLanguage: "fr-FR,fr;q=0.9", env: { LC_ALL: "C", LANG: "zh_CN.UTF-8" } }), "zh");
  assert.equal(resolveCloudLoginLanguage({ env: { LC_ALL: "POSIX", LC_MESSAGES: "en_US.UTF-8" }, systemLocale: "zh-CN" }), "en");
  assert.equal(resolveCloudLoginLanguage({ env: {}, systemLocale: "zh-Hans-CN" }), "zh");
  assert.equal(resolveCloudLoginLanguage({ env: {}, systemLocale: "ja-JP" }), "en");
});

test("renderCloudLoginPage outputs single-language HTML without bilingual duplication or scripts", () => {
  const states = ["success", "cancelled", "closed", "unverified", "incomplete"];
  for (const state of states) {
    const zhHtml = renderCloudLoginPage(state, "zh");
    assert.match(zhHtml, /<html lang="zh-CN">/);
    assert.doesNotMatch(zhHtml, /<script/i);
    assert.doesNotMatch(zhHtml, /Return to miwu|close this tab|Signed in|Sign-in/i);
    assert.match(zhHtml, /[\u4e00-\u9fff]/);

    const enHtml = renderCloudLoginPage(state, "en");
    assert.match(enHtml, /<html lang="en">/);
    assert.doesNotMatch(enHtml, /<script/i);
    assert.doesNotMatch(enHtml, /[\u4e00-\u9fff]/);
    assert.match(enHtml, /Return to miwu/);
  }
});

test("loginInBrowser serves a localized HTML callback page honoring explicit language and Accept-Language", async () => {
  const fakeClient = {
    host: "https://cloud.example.test",
    exchangeDesktopCode: async () => ({ uid: "u1", email: "user@example.test" })
  };

  async function runCallback({ language, acceptLanguage, query }) {
    const controller = new AbortController();
    let resolveOpen;
    const openDone = new Promise(resolve => { resolveOpen = resolve; });
    let exchangeArgs;
    const client = {
      ...fakeClient,
      exchangeDesktopCode: async (...args) => {
        exchangeArgs = args;
        return fakeClient.exchangeDesktopCode();
      }
    };
    const promise = loginInBrowser(client, "github", async authorizeHref => {
      const authorize = new URL(authorizeHref);
      const port = authorize.searchParams.get("port");
      const nonce = authorize.searchParams.get("nonce") ?? "";
      const res = await fetch(`http://127.0.0.1:${port}/miwu/oauth?${query(nonce)}`, {
        headers: acceptLanguage ? { "accept-language": acceptLanguage } : {}
      });
      resolveOpen({ status: res.status, headers: res.headers, body: await res.text() });
    }, controller.signal, language ? { language } : undefined);
    return { promise, openDone, getExchangeArgs: () => exchangeArgs };
  }

  const code = randomBytes(32).toString("hex");
  const zhRun = await runCallback({
    language: "zh",
    acceptLanguage: "en-US,en;q=0.9",
    query: nonce => `state=${nonce}&code=${code}`
  });
  await zhRun.promise;
  const zhRes = await zhRun.openDone;
  assert.equal(zhRes.status, 200);
  assert.equal(zhRes.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(zhRes.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  assert.match(zhRes.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.match(zhRes.body, /<html lang="zh-CN">/);
  assert.match(zhRes.body, /登录成功/);
  assert.doesNotMatch(zhRes.body, /Return to miwu|You can safely close this tab/);
  assert.equal(zhRun.getExchangeArgs()?.[1], code);

  const enRun = await runCallback({
    language: "en",
    acceptLanguage: "zh-CN,zh;q=0.9",
    query: nonce => `state=${nonce}&code=${code}`
  });
  await enRun.promise;
  const enRes = await enRun.openDone;
  assert.match(enRes.body, /<html lang="en">/);
  assert.match(enRes.body, /Signed in/);
  assert.doesNotMatch(enRes.body, /[\u4e00-\u9fff]/);

  const autoZhRun = await runCallback({
    acceptLanguage: "zh-CN,zh;q=0.9,en;q=0.8",
    query: nonce => `state=${nonce}&code=${code}`
  });
  await autoZhRun.promise;
  const autoZhRes = await autoZhRun.openDone;
  assert.match(autoZhRes.body, /<html lang="zh-CN">/);
  assert.doesNotMatch(autoZhRes.body, /Return to miwu/);

  const deniedRun = await runCallback({
    language: "zh",
    query: nonce => `state=${nonce}&error=denied`
  });
  await assert.rejects(deniedRun.promise, { code: "oauthCancelled" });
  const deniedRes = await deniedRun.openDone;
  assert.match(deniedRes.body, /已取消登录/);
  assert.doesNotMatch(deniedRes.body, /Sign-in cancelled/);

  const closedRun = await runCallback({
    language: "en",
    query: nonce => `state=${nonce}&error=registration_closed`
  });
  await assert.rejects(closedRun.promise, { code: "closed" });
  const closedRes = await closedRun.openDone;
  assert.match(closedRes.body, /New account registration is disabled/);
  assert.doesNotMatch(closedRes.body, /[\u4e00-\u9fff]/);
});
