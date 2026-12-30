import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Cloud } from "lucide-react";
import { CloudAvatarButton, CloudSignIn, CloudSummary } from "@miwu/ui/pages/home/components/cloud.tsx";
import { CloudModels } from "@miwu/ui/pages/home/components/cloud-models.tsx";
import { CloudNetwork } from "@miwu/ui/pages/home/components/cloud-network.tsx";
import { CloudSync } from "@miwu/ui/pages/home/components/cloud-sync.tsx";
import { CloudStripe, StripePaymentStatus } from "@miwu/ui/pages/home/components/cloud-stripe.tsx";
import { formatCloudAmount, type CloudPanelProps } from "@miwu/ui/pages/home/shared/cloud.ts";
import { groupSidebarNavigation } from "@miwu/ui/pages/home/components/workspace-layout.tsx";
import { AppI18nContext, appCopy } from "@miwu/ui/pages/home/shared/i18n.tsx";
import { navigation } from "@miwu/ui/pages/home/shared/options.ts";

test("Stripe status explains a declined payment in the desktop language", () => {
  const order = { id: "a".repeat(32), amount: "1.00", currency: "USD", status: "OPEN", paymentIssue: "paymentDeclined" } as const;
  const render = (lang: "zh" | "en") => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy[lang]}>
      <StripePaymentStatus order={{ ...order, paymentReason: "insufficient_funds" }} />
    </AppI18nContext.Provider>
  );
  assert.match(render("zh"), /银行卡余额不足/);
  assert.match(render("en"), /insufficient funds/);
  assert.match(renderToStaticMarkup(<StripePaymentStatus order={order} />), /payment attempt failed/);
});

test("Cloud is omitted from all sidebar groups", () => {
  const desktop = groupSidebarNavigation([...navigation, { id: "cloud", icon: Cloud }]);
  assert.deepEqual(desktop[0].items.map(item => item.id), ["overview", "providers", "logs"]);
  assert.ok(!desktop.flatMap(group => group.items).some(item => item.id === "cloud"));
  assert.ok(!groupSidebarNavigation(navigation).flatMap(group => group.items).some(item => item.id === "cloud"));
});

test("the sidebar shows sign-in, a two-letter avatar and username, or a profile image", () => {
  const user = { uid: "1", email: "user@miwu.test", name: "Alex" };
  const render = (account?: typeof user & { avatar?: string }, withMenu = false) => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <CloudAvatarButton
        active={true}
        onClick={() => {}}
        onManageAccount={withMenu ? () => {} : undefined}
        onSignOut={withMenu ? () => {} : undefined}
        user={account}
      />
    </AppI18nContext.Provider>
  );
  assert.match(render(), /Sign in to miwu Cloud/);
  assert.match(render(), /<svg/);
  assert.doesNotMatch(render(), /ring-|outline-2/);
  assert.match(render(user), />AL<\/span>/);
  assert.match(render(user), />Alex<\/span>/);
  assert.match(render({ ...user, name: "" }), />US<\/span>.*>user<\/span>/);
  assert.match(render({ ...user, avatar: "data:image/png;base64,AAAA" }), /<img src="data:image\/png/);
  assert.doesNotMatch(render(undefined, true), /cloud-account-menu/);
  assert.match(render(user, true), /data-testid="cloud-account-menu"/);
  assert.match(render(user, true), /Account menu/);
});

test("Cloud sign-in offers only branded GitHub and Google buttons in both languages", () => {
  for (const [lang, title] of [["zh", "登录 miwu Cloud"], ["en", "Sign in to miwu Cloud"]] as const) {
    const html = renderToStaticMarkup(
      <AppI18nContext.Provider value={appCopy[lang]}>
        <CloudSignIn onBack={() => {}} run={async () => ({ ok: true })} />
      </AppI18nContext.Provider>
    );
    assert.ok(html.includes(title));
    assert.doesNotMatch(html, /<input|<form|type="password"|type="email"|创建账户|Create account/);
    assert.equal(html.match(/<img /g)?.length, 3);
    assert.match(html, lang === "zh" ? />登录后可在多台设备间同步配置</ : />Sign in to sync your settings across devices\.</);
    assert.match(html, /GitHub/);
    assert.match(html, /Google/);
    assert.doesNotMatch(html, /miwue_|cloud-sync-key|让 miwu 随你切换设备|Take miwu to your next device/);
  }
});

test("wallet and catalog preserve sub-cent prices without floating point rounding", () => {
  assert.equal(formatCloudAmount("7.5"), "7.50");
  assert.equal(formatCloudAmount("0"), "0.00");
  assert.equal(formatCloudAmount("0.0000000100"), "0.00000001");
  assert.equal(formatCloudAmount("1e-8"), "1e-8");
  assert.equal(formatCloudAmount("123456789123456789.990"), "123,456,789,123,456,789.99");
});

const props: CloudPanelProps = {
  uid: "user", config: { Providers: [], configRevision: "1" } as CloudPanelProps["config"],
  dirty: false, busy: false, run: async () => ({ ok: true }),
  state: {
    origin: "https://cloud.test",
    account: { currency: "USD", balance: "5", held: "1", available: "4" },
    offers: [{ id: "mini", name: "mini", currency: "USD", inputPerMillion: "0.0009", outputPerMillion: null }]
  }
};

test("Cloud summary renders balance, sync, and shared token as three distinct cards in one row", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <CloudSummary
        {...props}
        show={() => {}}
        state={{
          ...props.state,
          sync: { revision: 0, updatedAt: null, hasBackup: false },
          network: { baseUrl: "https://network.test/v1", hasKey: true, sharing: false, devices: [] }
        }}
      />
    </AppI18nContext.Provider>
  );
  assert.match(html, /md:grid-cols-3/);
  assert.match(html, /via-sky-50/);
  assert.match(html, /via-emerald-50/);
  assert.match(html, /via-violet-50/);
  assert.match(html, /可用余额/);
  assert.match(html, /配置同步/);
  assert.match(html, /共享 Token/);
  assert.match(html, /在线设备 · 0/);
});

test("network sharing starts private with an explicit model allowlist and optional usage limits", () => {
  const config = {...props.config, Providers: [
    {name:"local",models:["chat","*"]}, {name:"ccr-cloud",models:["paid"]},
    {name:"miwu-cloud",models:["paid"]}, {name:"disabled",models:["chat"],enabled:false}
  ]};
  const network = {baseUrl:"https://network.test/v1",hasKey:true,sharing:false,devices:[]};
  const html = renderToStaticMarkup(<AppI18nContext.Provider value={appCopy.en}>
    <CloudNetwork {...props} config={config} state={{...props.state, network}} />
  </AppI18nContext.Provider>);
  assert.match(html, /local\/chat/);
  assert.doesNotMatch(html, /local\/\*|cloud\/paid|disabled\/chat/);
  assert.equal(html.match(/placeholder="Unlimited"/g)?.length, 4);
  assert.match(html, /Select all · 0 \/ 1/);
  assert.match(html, /type="radio"[^>]*checked=""[^>]*\/>Only me/);
  assert.doesNotMatch(html, /Publish to market|Model market/);
  for (const label of ["Specified users","Share via link","Concurrency","Total requests","Requests per user","Output tokens/call","Start sharing"]) {
    assert.ok(html.includes(label));
  }
  const zh = renderToStaticMarkup(<AppI18nContext.Provider value={appCopy.zh}>
    <CloudNetwork {...props} config={config} state={{...props.state, network: {
      ...network,
      devices: [{ name: "mac", models: ["share-1/local/chat"], limits: { visibility: "link", maxUsers: 5, requests: 0, active: 0 } }]
    }}} />
  </AppI18nContext.Provider>);
  assert.match(zh, /仅自己/);
  assert.match(zh, /指定用户/);
  assert.match(zh, /通过链接分享/);
  assert.doesNotMatch(zh, /发布到模型市场|模型市场/);
  assert.match(zh, /用户上限 5/);
});

test("Stripe top-up shows the server's currency, limits and bonus only for eligible wallets", () => {
  const stripe = { minimum: "5.00", maximum: "100.00", bonusBps: "250" };
  const render = (state: CloudPanelProps["state"]) => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <CloudStripe {...props} state={state} />
    </AppI18nContext.Provider>
  );
  const account = props.state.account!;
  const html = render({ ...props.state, stripe });
  assert.match(html, /5\.00 – 100\.00 USD · Bonus 2\.5%/);
  assert.match(html, /Continue to Stripe/);
  assert.match(html, /inputMode="decimal"/i);
  assert.match(html, /<button[^>]+disabled/);
  assert.equal(render(props.state), "");
  assert.equal(render({ ...props.state, stripe, account: { ...account, sharedQuota: { name: "org", availableForRequests: true } } }), "");
});

test("catalog distinguishes input, output and metered pricing without duplicating names", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}><CloudModels {...props} /></AppI18nContext.Provider>
  );
  assert.match(html, /Input/);
  assert.match(html, /Output/);
  assert.match(html, /0\.0009/);
  assert.match(html, /Metered/);
  assert.equal(html.match(/>mini</g)?.length, 1);
});

test("first upload, new device and returning device have different sync actions", () => {
  const render = (revision: number, lastRevision?: number) => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <CloudSync {...props} sync={{ revision, lastRevision, hasBackup: false, updatedAt: null }} />
    </AppI18nContext.Provider>
  );
  const first = render(0);
  assert.match(first, /Generate key/);
  assert.doesNotMatch(first, /cloud-sync-key|Sync now|Download/);
  const next = render(1);
  assert.match(next, /Download/);
  assert.doesNotMatch(next, /Generate key|Sync now/);
  assert.match(render(2, 1), /Sync now/);
});
