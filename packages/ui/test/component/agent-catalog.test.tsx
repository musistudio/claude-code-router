import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { profileScopeSupport, agentCatalog, catalogClient } from "@miwu/core/contracts/agent-catalog.ts";
import { PROFILE_AGENT_LABELS, parseProfileAgent } from "@miwu/core/contracts/app.ts";
import { AgentLogo, createProfileDraftFromProfile, normalizeUnknownProfileItem, profileAgentLogoUrl, profileAgentOptions,
  profileConfigFromDraft, profileOpenSurfaces } from "@miwu/ui/pages/home/shared/index.tsx";
import { buildQuickAgentProfile, ConnectAgentPicker, filterAgentOptions } from "@miwu/ui/pages/home/components/quick-connect/connect-agent-sheet.tsx";
import { ProfileScopePicker } from "@miwu/ui/pages/home/components/profile-scope.tsx";
import { ProfileLaunchActions } from "@miwu/ui/pages/home/components/profiles.tsx";
import { ClientSetup } from "@miwu/ui/pages/home/components/inspector/client-setup.tsx";
import { agentEnvironmentFields } from "@miwu/ui/pages/home/components/inspector/agent-settings.tsx";
import { appConfigFixture } from "../fixtures/index.ts";

test("each registered client has a bundled logo and survives quick connect, editing and reload", () => {
  const config = appConfigFixture();
  const html = renderToStaticMarkup(<ConnectAgentPicker config={config} onSelectAgent={() => true} />);
  assert.doesNotMatch(html, /Automatic setup|自动接入/);
  assert.equal(profileAgentOptions.length, Object.keys(PROFILE_AGENT_LABELS).length);
  assert.equal((html.match(/<img /g) ?? []).length, profileAgentOptions.length - 2);
  assert.match(html, /aria-label="Claude Code"/);
  assert.doesNotMatch(html, /Claude Desktop/i);
  for (const query of ["Claude Desktop", "claude-desktop", "claude-app"]) {
    assert.deepEqual(filterAgentOptions(profileAgentOptions, query).map(o => o.value), ["claude-code"]);
  }
  assert.match(html, /aria-label="Workbuddy"/);
  assert.doesNotMatch(html, /WorkBuddy AI/i);
  for (const query of ["workbuddy", "WorkBuddy AI", "workbuddy-ai"]) {
    assert.deepEqual(filterAgentOptions(profileAgentOptions, query).map(o => o.value), ["workbuddy"]);
  }
  for (const { value: agent, label } of profileAgentOptions) {
    const logo = profileAgentLogoUrl(agent);
    assert.match(logo, /\.(svg|png)$/, label);
    assert.ok(!logo.includes("generic"));
    assert.ok(renderToStaticMarkup(<AgentLogo agent={agent} />).includes(logo));
    const profile = buildQuickAgentProfile(agent, config, undefined, { model: "provider/test" });
    if (catalogClient(agent)?.surface === "app") profile.appPath = "/opt/my apps/" + agent;
    const draft = createProfileDraftFromProfile(profile);
    const edited = profileConfigFromDraft(draft, [profile], profile);
    const reloaded = normalizeUnknownProfileItem(edited, 0)!;
    assert.equal(reloaded.agent, agent);
    assert.equal(reloaded.model, profile.model);
    assert.equal(reloaded.surface, profile.surface);
    for (const placement of ["card", "header"] as const) {
      const actions = renderToStaticMarkup(<ProfileLaunchActions placement={placement} profile={reloaded} onProfileAction={() => {}} />);
      assert.match(actions, /aria-label="(Launch App|Copy CLI command)"/, agent);
      assert.doesNotMatch(actions, /disabled=""/, agent);
    }
    const picker = renderToStaticMarkup(<ProfileScopePicker agent={agent} scope={draft.scope} onChange={() => {}} />);
    assert.equal((picker.match(/<button/g) ?? []).length, 2, agent);
    const modes = profileScopeSupport(agent);
    assert.equal(picker.includes("disabled=\"\""), !modes.miwu || !modes.global, agent);
    assert.equal(picker.includes("<p "), !modes.miwu || !modes.global, agent);
    const client = catalogClient(agent);
    if (!client) continue;
    assert.equal(parseProfileAgent(label), agent);
    assert.equal(reloaded.configFile, undefined);
    const support = profileScopeSupport(agent);
    assert.equal(reloaded.scope, support.miwu ? "miwu" : "global", agent);
    const global = profileConfigFromDraft({ ...draft, scope: "global" }, [profile], profile);
    assert.equal(normalizeUnknownProfileItem(global, 0)?.scope, support.global ? "global" : "miwu", agent);
    if (client.surface === "app") assert.equal(reloaded.appPath, profile.appPath, agent);
    assert.deepEqual(profileOpenSurfaces(reloaded), [client.surface]);
    assert.equal(agentEnvironmentFields(draft).length, client.command ? 1 : 0);
  }
  assert.notEqual(profileAgentLogoUrl("claude-code"), profileAgentLogoUrl("claude-design"));
});

test("agent search resolves aliases and commands, setup never renders secrets", () => {
  for (const [query, agent] of [[" GEMINI-CLI ", "gemini"], ["qwen code", "qwen"], ["qoderclicn", "qoder-cn"],
    ["oh-my-pi", "omp"], ["agy", "antigravity"], ["mcode", "minimax-code"]]) {
    assert.ok(filterAgentOptions(profileAgentOptions, query).some(o => o.value === agent));
  }
  const config = { ...appConfigFixture(), routerEndpoint: "http://127.0.0.1:4567", APIKEYS: [{ id: "profile:demo", key: "secret-value" }] };
  for (const [id, client] of Object.entries(agentCatalog)) {
    if (client.mode !== "managed") continue;
    const profile = buildQuickAgentProfile(parseProfileAgent(id)!, config, undefined, { name: "demo", model: "provider/test" });
    const html = renderToStaticMarkup(<ClientSetup profile={profile} />);
    assert.match(html, /Automatic setup/);
    assert.doesNotMatch(html, /secret-value/);
    assert.doesNotMatch(html, /Copy API key|Copy settings|Copy import link/);
  }
});

test("Antigravity and Claude Science default to isolated profiles and retain explicit global changes", () => {
  const config = appConfigFixture();
  for (const agent of ["antigravity", "claude-science"] as const) {
    const profile = buildQuickAgentProfile(agent, config, undefined, { model: "provider/test" });
    assert.equal(profile.scope, "miwu");
    assert.equal(normalizeUnknownProfileItem({ ...profile, scope: undefined }, 0)?.scope, "miwu");
    const draft = createProfileDraftFromProfile(profile);
    const updated = profileConfigFromDraft({ ...draft, scope: "global" }, [profile], profile);
    assert.equal(normalizeUnknownProfileItem(updated, 0)?.scope, "global");
  }
  const raycast = renderToStaticMarkup(<ProfileScopePicker agent="raycast" scope="global" onChange={() => {}} />);
  assert.match(raycast, /providers\.yaml/);
  assert.match(raycast, /aria-pressed="false" disabled=""/);
});
