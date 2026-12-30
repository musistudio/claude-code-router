import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import type { AppConfig, PluginMarketplaceEntry } from "@miwu/core/contracts/app.ts";
import { ExtensionsView } from "@miwu/ui/pages/home/components/extensions.tsx";
import { buildExtensionList, createPluginSettingsDraft, pluginConfigPatchFromSettingsDraft, resolvePluginInstallPlan } from "@miwu/ui/pages/home/shared/extensions.ts";
import type { PluginInstallCandidate, PluginSettingsDraft } from "@miwu/ui/pages/home/shared/types.ts";

test("extension install dependencies require enabled installed plugins with required surfaces", () => {
  const marketplace: PluginMarketplaceEntry[] = [{
    capabilities: ["Gateway"],
    dependencies: [],
    description: "Dependency plugin",
    id: "dependency",
    modulePath: "/tmp/dependency.cjs",
    name: "Dependency",
    permissions: ["trusted-code", "gateway-routes"]
  }];
  const root: PluginInstallCandidate = {
    dependencies: [{ id: "dependency", surfaces: { gateway: true } }],
    id: "root",
    modulePath: "/tmp/root.cjs",
    name: "Root",
    permissions: ["trusted-code"],
    surfaces: { gateway: true }
  };

  const disabledPlan = resolvePluginInstallPlan(root, marketplace, [{
    enabled: false,
    id: "dependency",
    module: "/tmp/dependency.cjs",
    permissions: ["trusted-code", "gateway-routes"],
    surfaces: { apps: false, gateway: true, provider: false }
  }]);
  assert.deepEqual(disabledPlan.missing, ["dependency"]);

  const surfaceDisabledPlan = resolvePluginInstallPlan(root, marketplace, [{
    enabled: true,
    id: "dependency",
    module: "/tmp/dependency.cjs",
    permissions: ["trusted-code", "gateway-routes"],
    surfaces: { apps: true, gateway: false, provider: false }
  }]);
  assert.deepEqual(surfaceDisabledPlan.missing, ["dependency"]);

  const satisfiedPlan = resolvePluginInstallPlan(root, marketplace, [{
    enabled: true,
    id: "dependency",
    module: "/tmp/dependency.cjs",
    permissions: ["trusted-code", "gateway-routes"],
    surfaces: { apps: false, gateway: true, provider: false }
  }]);
  assert.deepEqual(satisfiedPlan.missing, []);
  assert.deepEqual(satisfiedPlan.items.map((item) => item.id), ["root"]);
});

test("extension install dependencies without required surfaces still require enabled installed plugins", () => {
  const root: PluginInstallCandidate = {
    dependencies: [{ id: "dependency" }],
    id: "root",
    modulePath: "/tmp/root.cjs",
    name: "Root",
    permissions: ["trusted-code"],
    surfaces: { gateway: true }
  };
  const installed: AppConfig["plugins"] = [{
    enabled: false,
    id: "dependency",
    module: "/tmp/dependency.cjs",
    permissions: ["trusted-code"]
  }];

  const plan = resolvePluginInstallPlan(root, [], installed);
  assert.deepEqual(plan.missing, ["dependency"]);
});

test("plugin settings draft persists advanced fields", () => {
  const draft: PluginSettingsDraft = {
    appsSurfaceEnabled: true,
    appsText: JSON.stringify([{ name: "Console", url: "/plugins/console" }]),
    configText: JSON.stringify({ message: "hello" }),
    coreGatewayText: JSON.stringify({ config: { billing: { enabled: true } } }),
    enabled: true,
    gatewaySurfaceEnabled: false,
    modulePath: " /tmp/plugin.cjs ",
    permissionsText: JSON.stringify(["trusted-code", "apps"]),
    providerSurfaceEnabled: true
  };

  const result = pluginConfigPatchFromSettingsDraft({ routing: { enabled: true } }, draft);
  if (!result.ok) {
    assert.fail(result.message);
  }

  assert.deepEqual(result.value, {
    apps: [{ name: "Console", url: "/plugins/console" }],
    config: {
      message: "hello",
      routing: { enabled: true }
    },
    coreGateway: { config: { billing: { enabled: true } } },
    enabled: true,
    module: "/tmp/plugin.cjs",
    permissions: ["trusted-code", "apps"],
    surfaces: { apps: true, gateway: false, provider: true }
  });
});

test("plugin settings draft omits empty advanced objects", () => {
  const draft: PluginSettingsDraft = {
    appsSurfaceEnabled: true,
    appsText: "[]",
    configText: "{}",
    coreGatewayText: "{}",
    enabled: false,
    gatewaySurfaceEnabled: true,
    modulePath: " ",
    permissionsText: "[]",
    providerSurfaceEnabled: true
  };

  const result = pluginConfigPatchFromSettingsDraft(undefined, draft);
  if (!result.ok) {
    assert.fail(result.message);
  }

  assert.deepEqual(result.value, {
    apps: undefined,
    config: undefined,
    coreGateway: undefined,
    enabled: false,
    module: undefined,
    permissions: undefined,
    surfaces: undefined
  });
});

test("browser grants are editable only for declared browser access and can be revoked", () => {
  const grant = { origins: ["https://example.org", "http://localhost:9090"], shared: true, screenshots: true, network: false };
  const draft = createPluginSettingsDraft({ id: "browser", enabled: true, permissions: ["browser"], browserGrant: grant });
  const save = () => pluginConfigPatchFromSettingsDraft(undefined, draft);
  const initial = save();
  assert.deepEqual(initial.ok && initial.value.browserGrant, grant);
  draft.browserOrigins = "https://example.org/not-an-origin";
  assert.equal(save().ok, false);
  draft.browserOrigins = "  ";
  const revoked = save();
  assert.equal(revoked.ok && revoked.value.browserGrant, undefined);
  draft.browserOrigins = "https://example.org";
  draft.permissionsText = "[]";
  const removed = save();
  assert.equal(removed.ok && removed.value.browserGrant, undefined);
});

test("generated miwu and CCR hooks stay out of extensions without renumbering manual middleware", () => {
  const config = createDefaultAppConfig();
  config.plugins = [{ id: "ccr-local-agent-custom", enabled: true }];
  config.providerPlugins = [
    { key: "miwu-local-agent-grok-cli-api-grok-cli-oauth", providerName: "Grok CLI API" },
    { key: "ccr-local-agent-legacy-internal", enabled: false, providerName: "legacy::openai_responses" },
    { key: "custom-ccr-local-agent-test", providerName: "Grok CLI API" },
    { key: "miwu-local-agent-grok-cli-api-grok-cli-oauth-internal", providerName: "grok::openai_responses" },
    { key: "ccr-local-agent-opencode-public", providerName: "OpenCode" },
    { key: "manual-internal", providerName: "legacy::openai_responses", enabled: false }
  ];
  const saved = structuredClone(config.providerPlugins);
  assert.deepEqual(buildExtensionList(config).map(({ index, name, source }) => [source, index, name]), [
    ["plugins", 0, "ccr-local-agent-custom"],
    ["providerPlugins", 2, "custom-ccr-local-agent-test"],
    ["providerPlugins", 5, "manual-internal"]
  ]);
  assert.deepEqual(config.providerPlugins, saved);
});

test("ExtensionsView renders unified Chrome/Arc extension cards with status filter counts and capability chips", () => {
  const config = createDefaultAppConfig();
  config.plugins = [
    {
      author: "musistudio",
      enabled: true,
      homepage: "https://claude-design.miwudesk.top/design",
      id: "claude-design",
      integrity: "sha256-test",
      module: "/tmp/claude-design.cjs",
      permissions: ["browser", "apps"],
      repository: "https://github.com/musistudio/miwu",
      browserGrant: { origins: ["https://example.org"] },
      version: "1.2.0"
    }
  ];
  config.providerPlugins = [
    {
      auth: { mode: "header" },
      enabled: true,
      key: "ccr-local-agent-grok-cli-api-grok-cli-oauth",
      providerName: "grok-cli-api::openai_responses"
    },
    { key: "miwu-local-agent-custom-internal", enabled: false },
    {
      key: "custom-grok-cli-oauth",
      providerName: "Custom API",
      auth: { mode: "header" }
    }
  ];

  const noop = () => {};
  const html = renderToStaticMarkup(React.createElement(ExtensionsView, {
    config,
    configureExtension: noop,
    installExtension: noop,
    openExtensionApp: noop,
    removeExtension: noop,
    saveScheduler: noop,
    setExtensionEnabled: noop
  }));

  assert.match(html, /data-ui-card="" class="[^"]*overflow-visible[^"]*rounded-none[^"]*"/);
  assert.doesNotMatch(html, /data-ui-card="" class="[^"]*(?:overflow-hidden|rounded-xl)[^"]*"/);
  assert.match(html, /data-extensions-grid=""/);
  assert.equal(html.match(/data-extension-card=""/g)?.length, 3);
  assert.doesNotMatch(html, /hover:border-border-strong|hover:shadow-card-hover/);
  assert.doesNotMatch(html, /Account management|Routing policies/);
  assert.match(html, /data-extension-meta=""/);
  assert.match(html, /musistudio/);
  assert.match(html, /https:\/\/github\.com\/musistudio\/miwu/);
  assert.match(html, /usemiwu\.dev/);
  assert.match(html, /claude-design\.miwudesk\.top/);
  assert.match(html, /Filter extensions/);
  assert.match(html, />All<.*?>3</s);
  assert.match(html, />Enabled<.*?>2</s);
  assert.match(html, />Disabled<.*?>1</s);
  assert.match(html, /claude-design/);
  assert.match(html, /v1\.2\.0/);
  assert.match(html, /Pinned/);
  assert.match(html, /Browser · 1 site/);
  assert.doesNotMatch(html, /(?:ccr|miwu)-local-agent-|grok-cli-api::openai_responses/);
  assert.match(html, /custom-grok-cli-oauth/);
  assert.match(html, /Grok OAuth/);
  assert.match(html, /Auth mutation/);
});
