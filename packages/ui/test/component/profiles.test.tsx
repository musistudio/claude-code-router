import { AccountFolderPicker, FolderQuota } from "@miwu/ui/pages/home/components/account-folder.tsx";
import { SchedulerAccounts } from "@miwu/ui/pages/home/components/scheduler-accounts.tsx";
import { ModelMultiSelector } from "@miwu/ui/pages/home/components/model-selector.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProfileConfig, ProfileConnectionStatus } from "@miwu/core/contracts/app.ts";
import { EndpointTitleBar } from "@miwu/ui/pages/home/shared/controls.tsx";
import { ProfileConnectionBadge, ProfileConnectionLine, ProfileConnectionList, ProfileConnectionsContext } from "@miwu/ui/pages/home/shared/profile-connections.tsx";
import { gatewayServiceMessage } from "@miwu/ui/pages/home/shared/services.tsx";
import { DeleteProfileDialog } from "@miwu/ui/pages/home/components/profiles.tsx";
import { buildQuickAgentProfile, ConnectAgentPicker } from "@miwu/ui/pages/home/components/quick-connect/connect-agent-sheet.tsx";
import { AgentInspector } from "@miwu/ui/pages/home/components/inspector/agent-inspector.tsx";
import { AppI18nContext, appCopy } from "@miwu/ui/pages/home/shared/i18n.tsx";
import { createProfileDraft, createProfileDraftFromProfile, isProfileDraftSubmittable, normalizeUnknownProfileItem, profileAgentLogoUrl, profileConfigFromDraft, profileDraftWithDetectedAppPath, profileModelMatchesQuery, profileModelProviderMatchesQuery, profileSummaryItems } from "@miwu/ui/pages/home/shared/profiles.ts";
import { appConfigFixture } from "../fixtures/index.ts";

const profile: ProfileConfig = {
  agent: "claude-code",
  enabled: true,
  id: "claude-code-main",
  model: "openai/gpt-5.2",
  name: "Claude Code Main"
};

test("DeleteProfileDialog identifies the profile and requires an explicit confirmation", () => {
  const html = renderToStaticMarkup(
    <DeleteProfileDialog onClose={() => undefined} onConfirm={() => undefined} profile={profile} />
  );

  assert.match(html, /Delete Profile/);
  assert.match(html, /Delete this agent profile from the configuration\?/);
  assert.match(html, /Claude Code Main/);
  assert.match(html, /Claude Code/);
  assert.match(html, />Cancel<\/button>/);
  assert.match(html, />Delete<\/button>/);
});


test("DeleteProfileDialog renders the Chinese confirmation copy", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <DeleteProfileDialog onClose={() => undefined} onConfirm={() => undefined} profile={profile} />
    </AppI18nContext.Provider>
  );

  assert.match(html, /删除 Agent 配置/);
  assert.match(html, /从配置中删除这个 Agent 配置档案？/);
  assert.match(html, />取消<\/button>/);
  assert.match(html, />删除<\/button>/);
});



test("gateway capsule counts only enabled global profiles even without request data", () => {
  const config = appConfigFixture();
  config.profile.profiles = [
    { ...profile, scope: "global" },
    { ...profile, id: "private", scope: "miwu" },
    { ...profile, id: "custom", scope: "custom" },
    { ...profile, id: "disabled", scope: "global", enabled: false }
  ];
  const endpoint = "http://127.0.0.1:3456";
  const render = () => renderToStaticMarkup(<AppI18nContext.Provider value={appCopy.zh}>
    <EndpointTitleBar config={config} endpoint={endpoint} gatewayStatus={{
      coreEndpoint: "", endpoint, networkEndpoints: [], state: "stopped"
    }}>{null}</EndpointTitleBar>
  </AppI18nContext.Provider>);
  assert.match(render(), /全局 1/);
  config.profile.enabled = false;
  assert.doesNotMatch(render(), /全局/);
  config.profile.enabled = true;
  config.profile.profiles.shift();
  assert.doesNotMatch(render(), /全局/);
});

test("gateway and agent views keep failed writes, pending requests and actual traffic distinct", () => {
  const failed: ProfileConnectionStatus = {
    profileId: "other", profileName: profile.name, agent: "claude-code", writeState: "failed",
    error: "Invalid JSON", path: "/tmp/broken.json", requestState: "waiting"
  };
  const working: ProfileConnectionStatus = {
    profileId: profile.id, profileName: profile.name, agent: profile.agent, writeState: "written",
    path: "/tmp/ok.json", requestState: "waiting", appliedAt: "2026-01-01T00:00:00.000Z"
  };
  const wrap = (rows: ProfileConnectionStatus[], child: React.ReactNode) => renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}><ProfileConnectionsContext.Provider value={rows}>
      {child}
    </ProfileConnectionsContext.Provider></AppI18nContext.Provider>
  );
  const inspector = <AgentInspector allProfiles={[profile]} bindings={[]} botConfigs={[]} diagnosticsByKey={new Map()}
    onClose={() => {}} onSaveProfile={() => {}} onSelectModel={() => {}} profile={profile} providers={[]} />;
  const rows = [working, failed];
  const running = { coreEndpoint: "", endpoint: "", networkEndpoints: [], state: "running" as const };
  assert.match(gatewayServiceMessage({ ...running, profileConnections: rows }, false), /profile writes failed/);
  assert.equal(gatewayServiceMessage({ ...running, profileConnections: [working] }, false), "Service started.");
  const gateway = wrap(rows, <><ProfileConnectionBadge rows={rows} /><ProfileConnectionList rows={rows} globals={[profile]} /></>);
  assert.equal(gateway.match(/>全局<\/span>/g)?.length, 1);
  assert.doesNotMatch(gateway, /全局配置在 miwu 外启动|仅显示本次网关启动/);
  assert.match(gateway, /个档案写入失败/);
  assert.match(gateway, /other.*claude-code-main/);
  assert.match(gateway, /配置写入失败/);
  assert.match(gateway, /Invalid JSON/);
  assert.match(gateway, /broken\.json/);
  assert.match(gateway, /配置已写入/);
  const waiting = wrap(rows, inspector);
  assert.match(waiting, /ok\.json/);
  assert.match(waiting, /尚未收到请求/);
  assert.match(waiting, /直连模式/);
  assert.doesNotMatch(waiting, /broken\.json|请求已经过网关/);
  const received: ProfileConnectionStatus = {
    ...working, requestState: "received", writeState: "unchanged",
    lastRequest: { receivedAt: "2026-01-01T01:00:00.000Z", provider: "Lab", model: "one", statusCode: 503, transport: "http" }
  };
  const verified = wrap([failed, received], inspector);
  assert.match(verified, /请求已经过网关/);
  assert.match(verified, /HTTP 503/);
  assert.match(verified, /Lab\/one/);
  assert.match(verified, /配置已是最新/);
  assert.doesNotMatch(verified, /尚未收到请求/);
  assert.match(wrap([failed, received], <ProfileConnectionLine id="other" />), /配置写入失败/);
  assert.match(wrap([{ ...working, requestState: "unavailable" }], inspector), /无法确认请求是否经过网关/);
  assert.match(wrap([{ ...working, writeState: "skipped" }], inspector), /自动启动时已跳过/);
  assert.doesNotMatch(wrap([], inspector), /请求已经过网关|尚未收到请求/);
});

test("#1951 global Claude and Codex inspectors expose recovery even when already disabled", () => {
  const config = appConfigFixture();
  const globalClaude: ProfileConfig = { ...profile, id: "global-claude", scope: "global", enabled: false };
  const html = renderToStaticMarkup(
    <AgentInspector
      allProfiles={[globalClaude]}
      bindings={[]}
      botConfigs={[]}
      diagnosticsByKey={new Map()}
      onClose={() => undefined}
      onRecoverGlobal={() => undefined}
      onSaveProfile={() => undefined}
      onSelectModel={() => undefined}
      profile={globalClaude}
      providers={config.Providers}
    />
  );
  assert.match(html, /Restore original settings/);
});

test("account pool distinguishes exhausted windows from unavailable readings", () => {
  const render = quota => renderToStaticMarkup(<AppI18nContext.Provider value={appCopy.zh}>
    <FolderQuota quota={quota} />
  </AppI18nContext.Provider>);
  const html = render({ state: "ready", meters: [
    { id: "p", window: "5h", remaining: 12.5, resetAt: "2030-01-01T12:00:00Z" },
    { id: "s", window: "weekly", remaining: 0 }
  ] });
  assert.match(html, /5 小时/);
  assert.match(html, /剩余 12.5%/);
  assert.match(html, /重置于/);
  assert.match(html, /7 天/);
  assert.match(html, /剩余 0%/);
  assert.match(html, /重置时间未知/);
  assert.doesNotMatch(render({ state: "unavailable", meters: [] }), /0%/);
});

test("Agent cards hide account pool labels and the Codex account picker stays scoped", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <ConnectAgentPicker appInfo={{ platform: "darwin" }} config={appConfigFixture()} onSelectAgent={() => undefined} />
    </AppI18nContext.Provider>
  );
  assert.doesNotMatch(html, /号池|Account pool/);
  const accounts = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <AccountFolderPicker vendor="codex" />
      <SchedulerAccounts authOnlyVendor="codex" selected={[]} />
    </AppI18nContext.Provider>
  );
  assert.match(accounts, /auth\.json/);
  assert.match(accounts, /自动切换账号/);
  assert.match(accounts, /切号策略/);
  assert.match(accounts, /最早重置优先/);
  assert.match(accounts, /剩余额度优先/);
  assert.match(accounts, /顺序轮换/);
  assert.match(accounts, /额度耗尽/);
  assert.match(accounts, /Codex 和 Pi 无需重启/);
  assert.match(accounts, /尝试自动重连/);
  assert.match(accounts, /无需输入「继续」/);
  assert.match(accounts, /当前对话上下文/);
  assert.match(accounts, /选择文件夹/);
  assert.match(accounts, /account1\.json/);
  assert.match(accounts, /添加 Codex/);
  assert.doesNotMatch(accounts, /Claude Code|设为默认|接入新供应商/);
});

test("ConnectAgentPicker renders zero-form brand cards, highlights installed agents, and leaves model unbound", () => {
  const config = appConfigFixture();
  config.Providers = [{
    api_base_url: "https://api.deepseek.com/v1",
    api_key: "sk-test",
    models: ["deepseek-chat"],
    name: "DeepSeek",
    type: "openai_chat_completions"
  }];
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <ConnectAgentPicker
        appInfo={{ chatgptAppPath: "/Applications/Codex.app" }}
        config={config}
        onSelectAgent={() => undefined}
      />
    </AppI18nContext.Provider>
  );
  assert.doesNotMatch(html, /Auto-binds default model/);
  assert.match(html, /Installed/);
  assert.doesNotMatch(html, /Effect scope|Fable model/);

  const built = buildQuickAgentProfile("claude-code", config, {}, { model: "DeepSeek/deepseek-chat" });
  assert.equal(built.agent, "claude-code");
  assert.equal(built.scope, "miwu");
  assert.equal(built.surface, "auto");
  assert.equal(built.model, "DeepSeek/deepseek-chat");
  assert.equal(built.name, "Claude Code");

  const unbound = buildQuickAgentProfile("pi", config, {});
  assert.equal(unbound.model, "");

  const second = buildQuickAgentProfile("claude-code", { ...config, profile: { ...config.profile, profiles: [built] } }, {}, { model: "DeepSeek/deepseek-chat" });
  assert.equal(second.name, "Claude Code 2");
});

test("AgentInspector renders clean tabbed settings and explains unavailable scopes and hides single-option surfaces", () => {
  const config = appConfigFixture();
  const piProfile: ProfileConfig = {
    agent: "pi",
    enabled: true,
    id: "pi-1",
    model: "openai/gpt-5.2",
    name: "Pi",
    scope: "miwu",
    surface: "cli"
  };
  const piHtml = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <AgentInspector
        allProfiles={[piProfile]}
        bindings={[]}
        botConfigs={[]}
        diagnosticsByKey={new Map()}
        onClose={() => undefined}
        onProfileAction={() => undefined}
        onSaveProfile={() => undefined}
        onSelectModel={() => undefined}
        profile={piProfile}
        providers={config.Providers}
      />
    </AppI18nContext.Provider>
  );
  assert.match(piHtml, /General/);
  assert.match(piHtml, /Routing &amp; features/);
  assert.match(piHtml, /Advanced/);
  assert.match(piHtml, /Effect scope/);
  assert.match(piHtml, /Modify global settings/);
  assert.doesNotMatch(piHtml, /Entry mode/);
  assert.match(piHtml, /<header[^>]*>.*aria-label="Copy CLI command".*<\/header>/);
  assert.doesNotMatch(piHtml, /Launch App|Launch CLI/);

  const claudeHtml = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.en}>
      <AgentInspector
        allProfiles={[profile]}
        bindings={[]}
        botConfigs={[]}
        diagnosticsByKey={new Map()}
        onClose={() => undefined}
        onRemove={() => undefined}
        onSaveProfile={() => undefined}
        onSelectModel={() => undefined}
        profile={profile}
        providers={config.Providers}
      />
    </AppI18nContext.Provider>
  );
  assert.match(claudeHtml, /Effect scope/);
  assert.match(claudeHtml, /Entry mode/);
  assert.match(claudeHtml, /Model slot overrides/);
  assert.match(claudeHtml, /aria-label="Remove profile"/);
  assert.doesNotMatch(claudeHtml, /Launch App|Copy CLI command/);
});

test("Workbuddy profiles support local App configuration", () => {
  const draft = createProfileDraft("workbuddy");
  assert.equal(draft.name, "Workbuddy");
  assert.equal(draft.configFile, "~/.workbuddy/config.toml");
  assert.equal(draft.surface, "app");
  assert.equal(isProfileDraftSubmittable(draft), true);

  const normalized = normalizeUnknownProfileItem({
    agent: "work-buddy",
    enabled: true,
    id: "workbuddy-work",
    model: "Provider/model",
    name: "Workbuddy Work",
    providerId: "miwu",
    scope: "global",
    showAllSessions: true,
    surface: "app"
  }, 0);
  assert.equal(normalized?.agent, "workbuddy");
  assert.equal(normalized?.configFile, "~/.workbuddy/config.toml");
  assert.equal(normalized?.showAllSessions, false);
  assert.equal(normalized?.surface, "app");
  assert.match(profileAgentLogoUrl("workbuddy"), /workbuddy/i);
  assert.notEqual(profileAgentLogoUrl("workbuddy"), profileAgentLogoUrl("codex"));
});

test("Antigravity profiles round-trip both launch modes, the detected app, and the model list", () => {
  const detected = "/Applications/Antigravity.app/Contents/MacOS/Antigravity";
  const draft = profileDraftWithDetectedAppPath(createProfileDraft("antigravity"), { antigravityAppPath: detected });
  assert.equal(draft.surface, "auto");
  assert.equal(draft.appPath, detected);
  assert.equal(draft.name, "Antigravity");
  assert.match(profileAgentLogoUrl(draft.agent), /antigravity/i);
  const saved = profileConfigFromDraft({ ...draft, model: "provider/main", availableModels: ["provider/other"] }, []);
  assert.equal(saved.agent, "antigravity");
  assert.equal(saved.scope, "miwu");
  assert.deepEqual(saved.availableModels, ["provider/main", "provider/other"]);
  assert.equal(saved.configFile, undefined);
  assert.equal(createProfileDraftFromProfile(saved).appPath, detected);
  for (const surface of ["app", "cli", "auto"] as const) {
    const item = normalizeUnknownProfileItem({ ...saved, agent: "agy", surface });
    assert.equal(item?.agent, "antigravity");
    assert.equal(item?.surface, surface);
    assert.equal(item?.appPath, surface === "cli" ? undefined : detected);
  }
});


test("profileSummaryItems uses Kimi-specific model labels", () => {
  const config = appConfigFixture();
  const items = profileSummaryItems({
    agent: "kimi",
    availableModels: ["kimi/k2", "kimi/k3"],
    enabled: true,
    id: "kimi-main",
    model: "kimi/k2",
    name: "Kimi Main",
    scope: "miwu",
    surface: "cli"
  }, config, (value) => value);

  assert.equal(items[0]?.label, "Kimi model");
  assert.equal(items[1]?.label, "Allowed model list");
  assert.equal(items[1]?.value, "2");
});

test("profileSummaryItems uses Pi-specific model labels", () => {
  const config = appConfigFixture();
  const items = profileSummaryItems({
    agent: "pi",
    enabled: true,
    id: "pi-main",
    model: "openai/gpt-5.2",
    name: "Pi Main",
    scope: "miwu",
    surface: "cli"
  }, config, (value) => value);

  assert.equal(items[0]?.label, "Pi model");
});

test("profileSummaryItems uses a generic App path label", () => {
  const config = appConfigFixture();
  const items = profileSummaryItems({
    agent: "workbuddy",
    appPath: "/Applications/WorkBuddy AI.app/Contents/MacOS/Electron",
    enabled: true,
    id: "workbuddy-main",
    model: "openai/gpt-5.2",
    name: "Workbuddy Main",
    scope: "miwu",
    surface: "app"
  }, config, (value) => value);

  assert.equal(items.find((item) => item.value.includes("WorkBuddy AI.app"))?.label, "APP_PATH");
  assert.doesNotMatch(items.map((item) => item.label).join(" "), /CHATGPT_APP_PATH|WORKBUDDY_APP_PATH/);
});

test("profileSummaryItems omits disabled profile properties from cards", () => {
  const config = appConfigFixture();
  const disabledItems = profileSummaryItems({
    agent: "codex",
    botGateway: { enabled: false, platform: "slack" } as NonNullable<ProfileConfig["botGateway"]>,
    enabled: true,
    id: "codex-main",
    model: "openai/gpt-5.2",
    name: "Codex Main",
    providerId: "miwu",
    scope: "miwu",
    showAllSessions: false,
    surface: "auto"
  }, config, (value) => value);

  assert.deepEqual(disabledItems.map((item) => item.label), ["Model"]);
  assert.doesNotMatch(disabledItems.map((item) => item.value).join(" "), /Disabled/);

  const enabledItems = profileSummaryItems({
    agent: "codex",
    enabled: true,
    id: "codex-main",
    model: "openai/gpt-5.2",
    name: "Codex Main",
    providerId: "miwu",
    scope: "miwu",
    showAllSessions: true,
    surface: "auto"
  }, config, (value) => value);

  assert.match(enabledItems.map((item) => item.label).join(" "), /Show all sessions/);
  assert.doesNotMatch(enabledItems.map((item) => item.label).join(" "), /Provider ID/);
});

test("profileSummaryItems omits disabled profile routing", () => {
  const config = appConfigFixture();
  const items = profileSummaryItems({
    agent: "claude-code",
    enabled: true,
    id: "claude-main",
    model: "openai/gpt-5.2",
    name: "Claude Main",
    routing: {
      enabled: false,
      rules: []
    },
    scope: "miwu",
    surface: "cli"
  }, config, (value) => value);
  const text = items.map((item) => `${item.label} ${item.value}`).join(" ");

  assert.doesNotMatch(text, /Routing disabled/);
  assert.doesNotMatch(items.map((item) => item.label).join(" "), /Routing/);
});

test("detected CHATGPT_APP_PATH is used as the Codex profile default", () => {
  const detectedPath = "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT";
  const draft = profileDraftWithDetectedAppPath(createProfileDraft("codex"), { chatgptAppPath: `  ${detectedPath}  ` });

  assert.equal(draft.appPath, detectedPath);
  assert.equal(profileDraftWithDetectedAppPath({ ...draft, appPath: "/custom/chatgpt" }, { chatgptAppPath: detectedPath }).appPath, "/custom/chatgpt");
  assert.equal(profileDraftWithDetectedAppPath(createProfileDraft("claude-code"), { chatgptAppPath: detectedPath }).appPath, "");
});

test("detected OPENCODE_APP_PATH is used as the OpenCode profile default", () => {
  const detectedPath = "/Applications/OpenCode.app/Contents/MacOS/OpenCode";
  const draft = profileDraftWithDetectedAppPath(createProfileDraft("opencode"), { opencodeAppPath: detectedPath });
  assert.equal(draft.appPath, detectedPath);
  assert.equal(profileDraftWithDetectedAppPath({ ...draft, appPath: "/custom/opencode" }, { opencodeAppPath: detectedPath }).appPath, "/custom/opencode");
});

test("detected WORKBUDDY_APP_PATH is used as the Workbuddy profile default", () => {
  const detectedPath = "/Applications/WorkBuddy AI.app/Contents/MacOS/Electron";
  const draft = profileDraftWithDetectedAppPath(createProfileDraft("workbuddy"), { workbuddyAppPath: detectedPath });
  assert.equal(draft.appPath, detectedPath);
  assert.equal(profileDraftWithDetectedAppPath({ ...draft, appPath: "/custom/workbuddy" }, { workbuddyAppPath: detectedPath }).appPath, "/custom/workbuddy");
});

test("Grok CLI profile defaults to a MIWU-scoped CLI entry", () => {
  const draft = createProfileDraft("grok");

  assert.equal(draft.name, "Grok CLI");
  assert.equal(draft.scope, "miwu");
  assert.equal(draft.surface, "cli");
});

test("persisted Grok profiles retain an explicit global scope", () => {
  const profile = normalizeUnknownProfileItem({
    agent: "grok-cli",
    enabled: true,
    id: "grok-work",
    model: "Provider/model",
    name: "Grok Work",
    scope: "global",
    surface: "app"
  }, 0);

  assert.equal(profile?.agent, "grok");
  assert.equal(profile?.scope, "global");
  assert.equal(profile?.surface, "cli");
});

test("profile routing survives profile draft round trip", () => {
  const profile = normalizeUnknownProfileItem({
    agent: "claude-code",
    enabled: true,
    id: "claude-work",
    model: "Provider/sonnet",
    name: "Claude Work",
    routing: {
      enabled: true,
      rules: [{
        condition: { left: "request.auth.profileId", operator: "==", right: "claude-work" },
        enabled: true,
        id: "auth-profile",
        name: "Auth profile",
        rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/opus" }],
        type: "condition"
      }]
    },
    scope: "miwu",
    surface: "cli"
  }, 0);

  assert.equal(profile?.routing?.rules[0]?.id, "auth-profile");

  const draft = createProfileDraftFromProfile(profile);
  const saved = profileConfigFromDraft(draft, [profile], profile);

  assert.equal(saved.routing?.enabled, true);
  assert.equal(saved.routing?.rules[0]?.condition?.left, "request.auth.profileId");
});

test("disabled routing without rules is omitted", () => {
  const draft = {
    ...createProfileDraft("claude-code"),
    model: "Provider/sonnet",
    routingEnabled: false
  };
  const saved = profileConfigFromDraft(draft, [], undefined);

  assert.equal(saved.routing, undefined);
});

test("disabled profile routing preserves existing private rules without enabling them", () => {
  const draft = {
    ...createProfileDraft("claude-code"),
    model: "Provider/sonnet",
    routingEnabled: false,
    routingRules: [{
      condition: { left: "request.header.x-task", operator: "==", right: "heavy" },
      enabled: true,
      id: "heavy",
      name: "Heavy",
      rewrites: [{ key: "request.body.model", operation: "set", value: "Provider/opus" }],
      type: "condition"
    }]
  };
  const saved = profileConfigFromDraft(draft, [], undefined);

  assert.equal(saved.routing?.enabled, false);
  assert.equal(saved.routing?.rules[0]?.id, "heavy");
});

test("OpenCode profiles support local CLI and App configuration", () => {
  const draft = createProfileDraft("opencode");
  assert.equal(draft.name, "OpenCode");
  assert.equal(draft.configFile, "~/.config/opencode/opencode.jsonc");
  assert.equal(draft.surface, "cli");

  const profile = normalizeUnknownProfileItem({
    agent: "open-code",
    appPath: "/Applications/OpenCode.app",
    enabled: true,
    id: "opencode-work",
    model: "Provider/model",
    name: "OpenCode Work",
    scope: "miwu",
    surface: "auto"
  }, 0);
  assert.equal(profile?.agent, "opencode");
  assert.equal(profile?.appPath, "/Applications/OpenCode.app");
  assert.equal(profile?.surface, "auto");
});

test("Kilo CLI profiles support local CLI configuration", () => {
  const draft = createProfileDraft("kilo");
  assert.equal(draft.name, "Kilo CLI");
  assert.equal(draft.configFile, "~/.config/kilo/kilo.jsonc");
  assert.equal(draft.surface, "cli");

  const profile = normalizeUnknownProfileItem({
    agent: "kilo-code",
    enabled: true,
    id: "kilo-work",
    model: "Provider/model",
    name: "Kilo Work",
    providerId: "miwu",
    scope: "global",
    showAllSessions: true,
    surface: "app"
  }, 0);
  assert.equal(profile?.agent, "kilo");
  assert.equal(profile?.scope, "global");
  assert.equal(profile?.showAllSessions, false);
  assert.equal(profile?.surface, "cli");
});


test("#1910 stale selected model names remain visible and removable", () => {
  const html = renderToStaticMarkup(<ModelMultiSelector providers={[{ name: "Local", models: ["valid"] }]}
    value={["Local/valid", "Gone/stale", "Local/removed"]} onChange={() => undefined} />);
  assert.match(html, /Unavailable selected models/);
  assert.match(html, /Gone\/stale/);
  assert.match(html, /Local\/removed/);
  assert.equal((html.match(/>Remove<\/button>/g) ?? []).length, 2);
});
