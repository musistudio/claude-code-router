import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GatewayStartupErrorBanner, groupSidebarNavigation, MainLayout, UpdateEntryButton } from "@miwu/ui/pages/home/components/layout.tsx";
import { MediaModelConfigurationPanel } from "@miwu/ui/pages/home/components/virtual-models.tsx";
import { AppI18nContext, appCopy } from "@miwu/ui/pages/home/shared/i18n.tsx";
import { createVirtualModelDraft } from "@miwu/ui/pages/home/shared/virtual-models.ts";
import { appConfigFixture } from "../fixtures/index.ts";
import { fallbackGatewayStatus, fallbackUpdateStatus } from "@miwu/ui/pages/home/shared/fallbacks.ts";
import { ServiceControlButton } from "@miwu/ui/pages/home/shared/controls.tsx";
import { navigation, sidebarNavigation } from "@miwu/ui/pages/home/shared/options.ts";
import { formatUpdateReleaseNotes, shouldCheckForUpdateOnOpen, UpdateDialog } from "@miwu/ui/pages/home/components/update.tsx";

test("sidebar navigation groups pages", () => {
  const groups = groupSidebarNavigation(sidebarNavigation).map(group => group.items.map(item => item.id));
  assert.deepEqual(groups, [["overview", "providers", "logs"], ["api-keys", "toolhub", "extensions"]]);
  assert.deepEqual(sidebarNavigation.map(item => item.id), groups.flat());
});

test("sidebar scrolls independently with a search field and settings on the right", () => {
  const html = renderToStaticMarkup(
    <MainLayout
      activeView="observability"
      agentAnalysisEnabled={false}
      compactLayout={false}
      config={appConfigFixture()}
      copy={appCopy.en}
      gatewayActionBusy={false}
      gatewayEndpoint="http://127.0.0.1:3456"
      gatewayStatus={fallbackGatewayStatus}
      isMac={false}
      onOpenCommandPalette={() => undefined}
      onOpenServerSettings={() => undefined}
      onOpenSettings={() => undefined}
      onOpenUpdate={() => undefined}
      onSelectNavigationItem={() => undefined}
      requestLogsEnabled={false}
      shouldReduceMotion={true}
      sidebarOpen
      toggleGatewayService={() => undefined}
      updateActionBusy={false}
      updateStatus={fallbackUpdateStatus}
      viewProps={{ observability: { enabled: false } } as never}
      visibleNavigation={navigation}
    />
  );

  assert.match(html, /<nav class="[^"]*overflow-y-auto[^"]*max-\[720px\]:overflow-y-hidden[^"]*"/);
  const controls = html.slice(0, html.indexOf("<aside"));
  assert.match(controls, /app-window-controls[^"]*right-3/);
  assert.match(controls, /<input[^>]*aria-label="Quick jump"[^>]*type="search"/);
  assert.match(controls, /aria-label="Settings"[^>]*><svg/);
  assert.match(controls, /<kbd[^>]*>Ctrl\+K<\/kbd>/);
  assert.doesNotMatch(html, /aria-controls="primary-sidebar"/);
  assert.match(html, /id="primary-sidebar" style="width:var\(--mw-sidebar-width, 160px\)/);
});

test("the gateway control exposes its action and status without a visible label or looping animation", () => {
  for (const [state, label, action] of [
    ["running", "运行中", "暂停服务"],
    ["stopped", "已停止", "启动服务"],
    ["starting", "启动中", "暂停服务"],
    ["error", "错误", "启动服务"]
  ] as const) {
    const html = renderToStaticMarkup(
      <AppI18nContext.Provider value={appCopy.zh}>
        <ServiceControlButton busy={false} state={state} onClick={() => {}} />
      </AppI18nContext.Provider>
    );
    assert.ok(html.includes(`aria-label="${action}"`));
    assert.ok(html.includes(`data-state="${state}"`));
    assert.ok(html.includes(`aria-busy="${state === "starting"}"`));
    assert.match(html, /<svg/);
    assert.match(html, new RegExp(`class="sr-only"[^>]*>${label}</span>`));
    assert.doesNotMatch(html, /animate-pulse|animate-spin/);
  }
});

test("pending service actions follow the requested state even if polling updates the runtime", () => {
  for (const targetActive of [true, false]) {
    const html = renderToStaticMarkup(
      <ServiceControlButton busy state="running" targetActive={targetActive} onClick={() => {}} />
    );
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /disabled=""/);
    assert.ok(html.includes(targetActive ? 'data-state="starting"' : 'data-state="pausing"'));
  }
});

test("GatewayStartupErrorBanner renders startup failure details", () => {
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <GatewayStartupErrorBanner message="没有可用模型。请先配置供应商。" onOpenServerSettings={() => undefined} />
    </AppI18nContext.Provider>
  );

  assert.match(html, /role="alert"/);
  assert.match(html, /aria-live="assertive"/);
  assert.match(html, /服务启动失败/);
  assert.match(html, /没有可用模型。请先配置供应商。/);
  assert.match(html, />服务<\/button>/);
});

test("GatewayStartupErrorBanner stays hidden without a failure message", () => {
  const html = renderToStaticMarkup(<GatewayStartupErrorBanner message="" />);

  assert.equal(html, "");
});

test("media tool configuration renders a generic provider model selector without backend settings", () => {
  const config = appConfigFixture();
  config.Providers = [{
    apikey: "provider-key",
    baseUrl: "https://media.example/v1",
    capabilities: [{ baseUrl: "https://media.example/v1", type: "openai_image_generations" }],
    models: ["image-model"],
    name: "Media Provider"
  }];
  const draft = createVirtualModelDraft(config);
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <MediaModelConfigurationPanel
        draft={draft}
        kind="image"
        modelOptions={[{ label: "Media Provider/Image Model", value: "Media Provider/image-model" }]}
        onChange={() => undefined}
      />
    </AppI18nContext.Provider>
  );

  assert.match(html, /图片模型/);
  assert.match(html, /Media Provider\/Image Model/);
  assert.match(html, /RestAI/);
  assert.match(html, /Grok Agent/);
  assert.doesNotMatch(html, /Grok CLI（内置）/);
  assert.doesNotMatch(html, /API Key|允许读取图片|产物保留|图片并发|视频并发|执行后端/);
});

test("UpdateEntryButton keeps update-center semantics when an update is available", () => {
  const html = renderToStaticMarkup(
    <UpdateEntryButton
      actionBusy={false}
      copy={appCopy.en}
      onOpen={() => undefined}
      status={{
        ...fallbackUpdateStatus,
        availableVersion: "3.0.15",
        canDownload: true,
        state: "available",
        supported: true
      }}
    />
  );

  assert.match(html, /aria-label="Update available"/);
  assert.match(html, /lucide-refresh-cw/);
  assert.match(html, /data-update-available-indicator/);
  assert.doesNotMatch(html, /lucide-download/);
});

test("UpdateDialog shows a compact action set and sanitized release notes", () => {
  const html = renderToStaticMarkup(
    <UpdateDialog
      actionBusy=""
      actionError=""
      copy={appCopy.en}
      onCheck={async () => undefined}
      onClose={() => undefined}
      onDownload={async () => undefined}
      onInstall={async () => undefined}
      status={{
        ...fallbackUpdateStatus,
        availableVersion: "3.0.17",
        canDownload: true,
        currentVersion: "3.0.13",
        releaseNotes: `3.0.17
<h2>What's Changed</h2>
<ul>
<li>fix(zcode): 保证模型同步正确的上下文长度 by <a class="user-mention" href="https://github.com/jesieleo">@jesieleo</a> in <a href="https://github.com/musistudio/claude-code-router/pull/437">#437</a></li>
</ul>`,
        state: "available",
        supported: true
      }}
    />
  );

  assert.match(html, /Download update/);
  assert.match(html, /fix\(zcode\): 保证模型同步正确的上下文长度/);
  assert.doesNotMatch(html, /Check for updates|Install and restart|Feed URL|Last checked/);
  assert.doesNotMatch(html, /&lt;h2|user-mention|@jesieleo|#437/);
});

test("formatUpdateReleaseNotes converts GitHub release HTML to concise text", () => {
  assert.equal(formatUpdateReleaseNotes(`3.0.17
<h2>What's Changed</h2>
<ul>
<li>feat: add &amp; verify update notes by <a class="user-mention" href="https://github.com/a">@author</a> in <a href="https://github.com/musistudio/claude-code-router/pull/1">#1</a></li>
</ul>
<p>Full Changelog: <a href="https://github.com/musistudio/claude-code-router/compare/v3.0.13...v3.0.17">v3.0.13...v3.0.17</a></p>`), "- feat: add & verify update notes");
});

test("opening the update entry only checks when the status is not already actionable", () => {
  for (const state of ["idle", "not-available", "error"] as const) {
    assert.equal(shouldCheckForUpdateOnOpen({ ...fallbackUpdateStatus, state }), true, state);
  }
  for (const state of ["checking", "available", "downloading", "downloaded", "installing"] as const) {
    assert.equal(shouldCheckForUpdateOnOpen({ ...fallbackUpdateStatus, state }), false, state);
  }
});
