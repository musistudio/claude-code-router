import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyScheduler, poolSelection } from "@miwu/ui/pages/home/components/scheduler-pool.ts";
import { AccountMeters } from "@miwu/ui/pages/home/components/scheduler-accounts.tsx";
import { codexPoolId, configuredScheduler, parseSchedulerConfig, schedulerModelOptions } from "@miwu/core/contracts/account-scheduler.ts";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { ExtensionsView } from "@miwu/ui/pages/home/components/extensions.tsx";
import { createProviderDraftFromProvider, providerCredentialsFromDraft } from "@miwu/ui/pages/home/shared/providers.ts";

const noop = () => {};
test("the scheduler switch alone controls whether groups appear in model pickers", () => {
  const config = createDefaultAppConfig();
  config.Providers = [{id:"p",name:"primary",models:["one"]}];
  const render = () => renderToStaticMarkup(React.createElement(ExtensionsView, {
    config, saveScheduler: noop, setExtensionEnabled: noop, configureExtension: noop,
    installExtension: noop, openExtensionApp: noop, removeExtension: noop
  }));
  assert.match(render(), />Account scheduler<.*>Built in</s);
  const settings = {groups:[{id:"coding",strategy:"priority",members:[{model:"p/one"}]}]};
  config.plugins = [{id:"account-scheduler",enabled:true,config:settings}];
  const active = render();
  assert.doesNotMatch(active, /Shadow|Enforce/);
  assert.equal(active.match(/>Account scheduler</g)?.length, 1);
  assert.doesNotMatch(render(), /account-scheduler/);
  assert.deepEqual(schedulerModelOptions(config).at(-1),{name:"group",models:["coding"]});
  config.plugins[0].enabled = false;
  assert.equal(schedulerModelOptions(config).length,1);
  assert.equal(config.Providers.length,1);
});

test("OAuth credential editor preserves references without an API key", () => {
  const credential = {id:"one",name:"First",authRef:"local-kimi",enabled:true,weight:2};
  const draft = createProviderDraftFromProvider({name:"Kimi",models:["one"],credentials:[credential]});
  assert.equal(draft.credentialMode,"pool");
  assert.deepEqual(providerCredentialsFromDraft(draft),[credential]);
  draft.credentials[0].apiKey = "conflict";
  assert.equal(typeof providerCredentialsFromDraft(draft),"string");
});

test("OAuth onboarding creates dedicated profile providers for Codex and native Claude Code", () => {
  const config = createDefaultAppConfig();
  config.Providers = [{ id:"old", name:"Codex-OAuth", models:["old"], api_key:"keep" }];
  const id = "0f5e10c2-c20e-40e3-b305-f4141d80efaa";
  const claude = "388014ca-6575-4112-a511-da21175e75c3";
  const selection = { selected:[id,claude], models:["test-model"], accounts:[
    { id, label:"Personal", vendor:"codex" as const, state:"ready" as const },
    { id:claude, label:"Work", vendor:"claude-code" as const, state:"ready" as const }
  ] };
  const inherited = createDefaultAppConfig();
  applyScheduler(inherited, true, parseSchedulerConfig({defaultPolicy:{strategy:"earliest-reset"}}), selection);
  const policies = configuredScheduler(inherited)!;
  assert.equal(policies.defaultPolicy.strategy, "earliest-reset");
  assert.equal(policies.providers[codexPoolId].strategy, undefined);
  assert.equal(policies.providers[codexPoolId].affinity, "turn");
  applyScheduler(config,true,parseSchedulerConfig(),selection);
  const settings = configuredScheduler(config)!;
  assert.equal(config.Providers.length,3);
  assert.equal(config.Providers[0].api_key,"keep");
  assert.equal(config.Providers[1].name,"Codex-OAuth-2");
  assert.deepEqual(config.Providers[1].credentials,[{id,name:"Personal",authRef:"codex:"+id,enabled:true}]);
  assert.equal(config.Providers[2].name,"Claude-OAuth");
  assert.equal(config.Providers[2].type,"anthropic_messages");
  assert.deepEqual(config.Providers[2].credentials,[{id:claude,name:"Work",authRef:"claude:"+claude,enabled:true}]);
  assert.equal(settings.providers[config.Providers[2].id!].affinity,"session");
  assert.equal(settings.claudeAccounts,undefined);
  assert.equal(settings.providers[codexPoolId].strategy,"smart");
  assert.deepEqual(poolSelection(config,settings).sort(),[id,claude].sort());
  applyScheduler(config,false,settings);
  assert.equal(config.Providers[1].enabled,false);
  applyScheduler(config,true,settings);
  assert.equal(config.Providers[1].enabled,true);
  applyScheduler(config,true,settings,{...selection,selected:[claude]});
  assert.equal(config.Providers[1].enabled,false);
  assert.equal(config.Providers.length,3);
  assert.equal(config.Providers[2].enabled,true);
  assert.equal(config.Providers[1].credentials![0].enabled,false);
  const content = renderToStaticMarkup(React.createElement(AccountMeters, { account:{ ...selection.accounts[0],
    snapshot:{ provider:"Pool",status:"ok", source:"plugin", updatedAt:new Date().toISOString(), meters:[
      { id:"week",kind:"quota",label:"week",unit:"%",remaining:82,limit:100,window:"weekly" }
    ] }
  }}));
  assert.match(content,/82% left/);
});
