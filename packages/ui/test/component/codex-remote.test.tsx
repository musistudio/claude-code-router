import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AddProfileForm, ProfileView } from "@ccr/ui/pages/home/components/profiles.tsx";
import { CodexRemoteResults } from "@ccr/ui/pages/home/components/codex-remote.tsx";
import { AppI18nContext, appCopy } from "@ccr/ui/pages/home/shared/i18n.tsx";
import { createProfileDraft, createProfileDraftFromProfile, isProfileDraftSubmittable, normalizeProfileItems, profileConfigFromDraft } from "@ccr/ui/pages/home/shared/profiles.ts";
import { appConfigFixture } from "../fixtures/index.ts";

test("optional remote CLI URL survives profile edits and clears without changing local settings", () => {
  const local = { ...createProfileDraft("codex", "work"), model: "custom/local-model", providerId: "test-provider" };
  assert.equal(local.codexRemoteCliUrl, undefined);
  assert.ok(isProfileDraftSubmittable(local));
  assert.ok(!isProfileDraftSubmittable({ ...local, codexRemoteCliUrl: "" }));
  assert.ok(!isProfileDraftSubmittable({ ...local, codexRemoteCliUrl: "wss://user:secret@host" }));
  const configured = { ...local, codexRemoteCliUrl: " ws://localhost:4500 " };
  assert.ok(isProfileDraftSubmittable(configured));
  const [saved] = normalizeProfileItems([profileConfigFromDraft(configured, [])]);
  assert.equal(saved.codexRemoteCliUrl, "ws://localhost:4500");
  assert.equal(saved.codexRemoteCliForward, undefined);
  const forwarding = profileConfigFromDraft({ ...configured, surface: "app", codexRemoteCliForward: true }, []);
  assert.equal(createProfileDraftFromProfile(forwarding).codexRemoteCliForward, true);
  assert.equal(profileConfigFromDraft({ ...configured, surface: "cli", codexRemoteCliForward: true }, []).codexRemoteCliForward, undefined);
  assert.equal(profileConfigFromDraft({ ...configured, surface: "app", codexRemoteCliUrl: undefined, codexRemoteCliForward: true }, []).codexRemoteCliForward, undefined);
  const draft = createProfileDraftFromProfile(saved);
  assert.equal(draft.codexRemoteCliUrl, saved.codexRemoteCliUrl);
  assert.equal(draft.model, local.model);
  assert.equal(draft.providerId, local.providerId);
  const removed = profileConfigFromDraft({ ...draft, codexRemoteCliUrl: undefined }, [saved], saved);
  assert.equal(removed.codexRemoteCliUrl, undefined);
  assert.equal(removed.model, local.model);
  assert.equal(normalizeProfileItems([{ ...saved, agent: "workbuddy" }])[0].codexRemoteCliUrl, undefined);
});

test("Codex settings and saved cards expose a separate read-only query", () => {
  const config = appConfigFixture();
  const draft = { ...createProfileDraft("codex", "work"), surface: "app" as const, codexRemoteCliUrl: "wss://codex.example/rpc", codexRemoteCliForward: true };
  config.profile.profiles = [profileConfigFromDraft(draft, [])];
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <AddProfileForm draft={draft} mode="edit" botConfigs={[]} error="" onChange={() => {}} onCreateBot={() => {}} providers={config.Providers} />
      <ProfileView config={config} addProfile={() => {}} applyError="" copyProfileCliCommand={() => {}} editProfile={() => {}}
        openProfileApp={() => {}} profileRuntimeStatus={{ profiles: [] }} removeProfile={() => {}} stopProfileApp={() => {}} updateProfileItem={() => {}} />
    </AppI18nContext.Provider>
  );
  assert.match(html, /wss:\/\/codex.example\/rpc/);
  assert.match(html, /查询远端 CLI/);
  assert.match(html, /在 ChatGPT 中查询远端额度和私有插件目录/);
  assert.match(html, /私有目录搜索会将关键词发送给远端 CLI/);
  assert.match(html, /已启用 ChatGPT 远端额度/);
  assert.match(html, /type="password"/);
  assert.ok((html.match(/远端 Codex CLI/g) ?? []).length >= 2);
});

test("an unsigned remote CLI shows one sign-in hint and leaves local work available", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <CodexRemoteResults snapshot={{
        limits: { error: "loginRequired" },
        catalogs: [{ market: "shared-with-me", plugins: { error: "loginRequired" } }]
      }} />
    </AppI18nContext.Provider>
  );
  assert.equal(html.match(/用 ChatGPT 账号登录 Codex/g)?.length, 1);
  assert.match(html, /本机可继续正常使用/);
});

test("remote results distinguish unavailable catalogs, zero counts, and zero usage", () => {
  const html = renderToStaticMarkup(<CodexRemoteResults snapshot={{
    limits: { data: [{ name: "codex", windows: [{ usedPercent: 0, minutes: 300 }] }] },
    catalogs: [
      { market: "created-by-me-remote", plugins: { data: [] } },
      { market: "shared-with-me", plugins: { data: [{ name: "<demo>", version: "1.0" }] } },
      { market: "workspace-directory", plugins: { error: "timeout" } }
    ]
  }} />);
  assert.match(html, /100% remaining/);
  assert.match(html, /Created by me · 0/);
  assert.match(html, /&lt;demo&gt; · 1.0/);
  assert.match(html, /timed out/);
});
