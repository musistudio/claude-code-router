import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { antigravityGatewayEnv, findInstalledAntigravityAppExecutable } from "@ccr/core/agents/antigravity/launch.ts";
import { buildProfileLaunchPlan, defaultProfileOpenSurface, profileOpenSurfaces, shouldAutoStartProfileGateway } from "@ccr/core/profiles/launch-core.ts";

const profile = {
  agent: "antigravity", enabled: true, id: "agy-work", name: "Antigravity",
  scope: "ccr", surface: "auto", model: "test,main",
  availableModels: ["test/other", "test/main"],
  env: { CCR_AGY_BIN: "/my tools/agy", AGY_LLM_GATEWAY_API_KEY: "wrong", AGY_LLM_GATEWAY_URL: "https://wrong.test", CUSTOM_ENV: "kept" }
};
const config = {
  gateway: { host: "0.0.0.0", port: 3456 },
  Providers: [{ name: "test", models: ["main", "other", "hidden"] }],
  APIKEY: "profile-key"
};

test("Antigravity CLI launches agy with a dedicated gateway, normalized selectors and intact arguments", () => {
  assert.deepEqual(profileOpenSurfaces(profile), ["cli", "app"]);
  assert.equal(shouldAutoStartProfileGateway(profile, "cli"), true);
  const args = ["-p", "hello world", "--output-format", "json"];
  const plan = buildProfileLaunchPlan("/config", profile, "cli", args, config);
  assert.equal(plan.command, "/my tools/agy");
  assert.deepEqual(plan.args, ["--no-server", "--model", "test/main", ...args]);
  assert.equal(plan.env.CCR_PROFILE_SURFACE, "cli");
  assert.equal(plan.env.CUSTOM_ENV, "kept");
  assert.equal(plan.env.AGY_LLM_GATEWAY_API_KEY, "profile-key");
  assert.equal(plan.env.AGY_LLM_GATEWAY_URL, "http://127.0.0.1:3456");
  assert.equal(plan.env.AGY_LLM_GATEWAY_WIRE_PROTOCOL, "openai");
  assert.equal(plan.env.AGY_LLM_GATEWAY_MODELS, "test/main,test/other");
  assert.deepEqual(JSON.parse(plan.env.AGY_LLM_GATEWAY_HEADERS), { "x-ccr-client": "antigravity", "x-ccr-profile": "agy-work" });
  for (const tier of ["PRO", "FLASH", "FLASH_LITE"]) assert.equal(plan.env["AGY_LLM_GATEWAY_TIER_" + tier], "test/main");
  for (const override of [["--model=test/other"], ["--model", "test/other"]]) {
    assert.deepEqual(buildProfileLaunchPlan("/config", profile, "cli", override, config).args, ["--no-server", ...override]);
  }
  assert.throws(() => buildProfileLaunchPlan("/config", profile, "cli", ["--server"], config), /shared/);
});

test("Antigravity App accepts bundle and executable paths, with the same gateway settings as CLI", { skip: process.platform === "win32" }, t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ccr-agy-app-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const appPath = path.join(root, "Google Tools", "Antigravity.app");
  const executable = path.join(appPath, "Contents", "MacOS", "Antigravity");
  mkdirSync(path.dirname(executable), { recursive: true });
  writeFileSync(executable, "", { mode: 0o700 });
  assert.equal(findInstalledAntigravityAppExecutable(executable), executable);
  const app = { ...profile, surface: "app", appPath };
  assert.equal(defaultProfileOpenSurface(app), "app");
  const plan = buildProfileLaunchPlan(root, app, "app", [], config);
  assert.equal(plan.command, executable);
  assert.deepEqual(plan.args, []);
  assert.equal(plan.env.CCR_PROFILE_SURFACE, "app");
  assert.equal(plan.env.AGY_LLM_GATEWAY_API_KEY, config.APIKEY);
  assert.equal(plan.env.AGY_LLM_GATEWAY_MODELS, "test/main,test/other");
  assert.throws(() => buildProfileLaunchPlan(root, app, "cli", [], config), /does not support/);
  assert.throws(() => buildProfileLaunchPlan(root, { ...app, appPath: root + "/missing" }, "app", [], config), /APP_PATH/);
  assert.throws(() => buildProfileLaunchPlan(root, app, "app", ["-p"], config), /arguments/);
});

test("Antigravity supports IPv6 and unrestricted model lists and fails closed for unusable configurations", () => {
  const all = { ...profile, model: "", availableModels: undefined };
  const env = antigravityGatewayEnv({ ...config, gateway: { host: "::", port: 3456 } }, all, "key");
  assert.equal(env.AGY_LLM_GATEWAY_URL, "http://[::1]:3456");
  assert.equal(env.AGY_LLM_GATEWAY_MODELS, "test/main,test/other,test/hidden");
  assert.throws(() => antigravityGatewayEnv({ ...config, Providers: [] }, all, "key"), /model/);
  assert.throws(() => antigravityGatewayEnv(config, profile, ""), /API key/);
  assert.throws(() => antigravityGatewayEnv({ ...config, gateway: { host: "127.example.org", port: 80 } }, all, "key"), /loopback/);
});

test("Antigravity model tiers accept only profile models and fall back independently", () => {
  const env = { ...profile.env, AGY_LLM_GATEWAY_TIER_FLASH: "test,other" };
  const result = antigravityGatewayEnv(config, { ...profile, env }, "token");
  assert.equal(result.AGY_LLM_GATEWAY_TIER_FLASH, "test/other");
  assert.equal(result.AGY_LLM_GATEWAY_TIER_FLASH_LITE, "test/main");
  assert.throws(() => antigravityGatewayEnv(config, { ...profile, env: {
    ...env, AGY_LLM_GATEWAY_TIER_PRO: "test/hidden"
  } }, "token"), /TIER_PRO/);
});
