import assert from "node:assert/strict";
import test from "node:test";
import type { AppConfig, PluginMarketplaceEntry } from "@miwu/core/contracts/app.ts";
import { createPluginSettingsDraft, pluginConfigPatchFromSettingsDraft, resolvePluginInstallPlan } from "@miwu/ui/pages/home/shared/extensions.ts";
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
