import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Cloud } from "lucide-react";
import { CloudAvatarButton, CloudSignIn } from "@miwu/ui/pages/home/components/cloud.tsx";
import { CloudModels } from "@miwu/ui/pages/home/components/cloud-models.tsx";
import { CloudSync } from "@miwu/ui/pages/home/components/cloud-sync.tsx";
import { formatCloudAmount, type CloudPanelProps } from "@miwu/ui/pages/home/shared/cloud.ts";
import { groupSidebarNavigation } from "@miwu/ui/pages/home/components/workspace-layout.tsx";
import { AppI18nContext, appCopy } from "@miwu/ui/pages/home/shared/i18n.tsx";
import { navigation } from "@miwu/ui/pages/home/shared/options.ts";

test("Cloud is omitted from all sidebar groups", () => {
  const desktop = groupSidebarNavigation([...navigation, { id: "cloud", icon: Cloud }]);
  assert.deepEqual(desktop[0].items.map(item => item.id), ["overview", "providers", "logs"]);
  assert.ok(!desktop.flatMap(group => group.items).some(item => item.id === "cloud"));
  assert.ok(!groupSidebarNavigation(navigation).flatMap(group => group.items).some(item => item.id === "cloud"));
});

test("the sidebar shows sign-in, a two-letter avatar and username, or a profile image", () => {
  const user = { uid: "1", email: "user@miwu.test", name: "Alex" };
  const render = (account?: typeof user & { avatar?: string }) => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <CloudAvatarButton active={true} onClick={() => {}} user={account} />
    </AppI18nContext.Provider>
  );
  assert.match(render(), /Sign in to miwu Cloud/);
  assert.match(render(), /<svg/);
  assert.doesNotMatch(render(), /ring-|outline-2/);
  assert.match(render(user), />AL<\/span>/);
  assert.match(render(user), />Alex<\/span>/);
  assert.match(render({ ...user, name: "" }), />US<\/span>.*>user<\/span>/);
  assert.match(render({ ...user, avatar: "data:image/png;base64,AAAA" }), /<img src="data:image\/png/);
});

test("Cloud sign-in offers only branded GitHub and Google buttons in both languages", () => {
  for (const [lang, title] of [["zh", "登录 miwu Cloud"], ["en", "Sign in to miwu Cloud"]] as const) {
    const html = renderToStaticMarkup(
      <AppI18nContext.Provider value={appCopy[lang]}>
        <CloudSignIn origin="https://cloud.test" onBack={() => {}} run={async () => ({ ok: true })} />
      </AppI18nContext.Provider>
    );
    assert.ok(html.includes(title));
    assert.doesNotMatch(html, /<input|<form|type="password"|type="email"|创建账户|Create account/);
    assert.equal(html.match(/<img /g)?.length, 3);
    assert.match(html, lang === "zh" ? /订阅套餐.*同步配置/ : /Subscribe to a plan.*sync your settings across devices/);
    assert.match(html, /GitHub/);
    assert.match(html, /Google/);
    assert.match(html, /https:\/\/cloud.test/);
    assert.doesNotMatch(html, /ccre_|cloud-sync-key|让 miwu 随你切换设备|Take miwu to your next device/);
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
