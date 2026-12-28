import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppConfig } from "@miwu/core/config/default-config.ts";
import { loadAppConfig, saveAppConfig, saveAppThemePreference, saveRecipeConfig } from "@miwu/core/config/config.ts";
import { exportRecipe, planRecipe, parseRecipe } from "@miwu/core/recipes/engine.ts";
import { recipeActivation, recipeCommand, simulate } from "@miwu/core/recipes/service.ts";
import { catalog, readCatalog } from "@miwu/core/recipes/catalog.ts";
import { encodeProviderRecipeLink } from "@miwu/core/providers/quick-import.ts";
import { requestLogRuntime } from "@miwu/core/observability/request-log-store.ts";

const provider = { name:"Local", baseUrl:"https://example.org/v1", api_key:"private", models:["one","two"], type:"openai_chat_completions" };
const config = () => ({...createDefaultAppConfig(), Providers:[provider]});
const get = id => structuredClone(catalog.find(item => item.id === id));
const bindings = {primary:"Local/one"};
test("each bundled recipe compiles without modifying the input configuration", () => {
  for (const item of catalog) {
    const before = config(), copy = structuredClone(before);
    const result = planRecipe(before,item,Object.fromEntries(Object.keys(item.inputs ?? {}).map(key => [key,"Local/one"])));
    assert.deepEqual(copy,before);
    assert.ok(result.preview.changes.length);
    assert.ok(!JSON.stringify(result.preview).includes("private"));
    if (item.kind === "profile") assert.equal(result.next.profile.profiles.at(-1).scope,"miwu");
  }
});
test("legacy provider links and account mappings round trip without credentials", () => {
  const recipe = parseRecipe(encodeProviderRecipeLink(provider));
  assert.equal(recipe.kind,"provider");
  const exported = exportRecipe(config(),"provider","Local");
  assert.ok(!JSON.stringify(exported).includes("private"));
  exported.spec.account = {connectors:[{type:"http-json",endpoint:"https://example.org/credit",auth:"provider-api-key",
    mapping:{meters:[{id:"balance",label:"Balance",remaining:"data.balance"}]}}]};
  planRecipe(createDefaultAppConfig(),exported);
  exported.spec.account.connectors[0].endpoint="https://other.example.org/";
  assert.throws(()=>planRecipe(createDefaultAppConfig(),exported),/origin/);
});
test("closed manifests reject executable data, secret fields, unsafe targets and privileged rewrites", () => {
  for (const extra of [{api_key:"key"},{account:{connectors:[{type:"plugin",pluginId:"example"}]}},
    {extraHeaders:{Authorization:"key"}},{extraBody:{constructor:"x"}},{baseUrl:"http://localhost"},{baseUrl:"https://a:b@example.org"}]) {
    const recipe=get("openai");
    Object.assign(recipe.spec,extra);
    assert.throws(()=>planRecipe(config(),recipe));
  }
  for (const key of ["request.headers.authorization","request.body.__proto__","request.body.tools"]) {
    const recipe = get("coding");
    recipe.spec.rules[0].rewrite={key,value:"x"};
    assert.throws(()=>parseRecipe(recipe));
  }
  const recipe=get("coding");
  recipe.spec.rules[0].script={file:"./run.js"};
  assert.throws(()=>parseRecipe(recipe));
  assert.throws(()=>planRecipe(config(), get("coding"),{primary:"invalid"}));
  assert.throws(()=>planRecipe(config(), get("coding"),{}));
  const virtual=get("review");
  virtual.spec.metadata={command:"do something"};
  assert.throws(()=>parseRecipe(virtual));
});
test("route references are bound by type, exported without local targets and refuse duplicate IDs", () => {
  const next=planRecipe(config(),get("coding"),bindings).next;
  assert.throws(()=>planRecipe(next,get("coding"),bindings),/Duplicate/);
  const portable=exportRecipe(next,"routing","coding-alias");
  assert.ok(!JSON.stringify(portable).includes("Local/one"));
  assert.equal(planRecipe(config(),portable,{model1:"Local/two"}).next.Router.rules.at(-1).target,"Local/two");
});
test("a first recipe checkpoint survives the layout save that normalizes nested field order", async () => {
  const before = await loadAppConfig();
  const applied = await saveRecipeConfig({
    ...before, Router: { ...before.Router, fallback: { mode: "retry", retryCount: 2, models: [] } }
  });
  const compact = await saveAppConfig({ ...applied, trayWidgets: applied.trayWidgets.slice(0, 4) });
  assert.notEqual(compact.configRevision, applied.configRevision);
  assert.equal((await recipeCommand({ action: "capabilities" })).undo, applied.configRevision);
  await recipeCommand({ action: "rollback", token: applied.configRevision });
  const restored = await loadAppConfig();
  assert.deepEqual(restored.Router, before.Router);
  assert.deepEqual(restored.trayWidgets, compact.trayWidgets);
  await saveAppConfig({ ...restored, trayWidgets: before.trayWidgets });
});

test("preview, explanation, commit and conditional undo use the live configuration and preserve independent theme changes", async () => {
  const before=await loadAppConfig();
  const saved=await saveAppConfig({...before,Providers:[provider]});
  const base={document:get("coding"),bindings};
  const {token}=await recipeCommand({...base,action:"preview"});
  const explanation=await recipeCommand({...base,action:"explain",body:{model:"coding-test",messages:[]}});
  assert.equal(explanation.model,"Local/one");
  await assert.rejects(recipeCommand({...base,action:"apply",token:"stale"}));
  await assert.rejects(recipeCommand({...base,action:"apply",token,bindings:{primary:"Local/two"}}));
  assert.equal((await loadAppConfig()).configRevision,saved.configRevision);
  const {revision}=await recipeCommand({...base,action:"apply",token});
  assert.equal((await recipeCommand({action:"capabilities"})).undo,revision);
  await saveAppThemePreference("dark");
  await recipeCommand({action:"rollback",token:revision});
  const restored=await loadAppConfig();
  assert.equal(restored.configRevision,saved.configRevision);
  assert.equal(restored.theme,"dark");
  await assert.rejects(recipeCommand({action:"rollback",token:revision}));
  const committed=await recipeCommand({...base,action:"apply",token});
  await saveAppConfig({...await loadAppConfig(),autoStart:!saved.autoStart});
  await assert.rejects(recipeCommand({action:"rollback",token:committed.revision}));
});
test("failed activation rolls back, missing tools cannot activate", async () => {
  const before=await loadAppConfig();
  const document=get("review");
  const {token}=await recipeCommand({action:"preview",document,bindings});
  let calls=0;
  await assert.rejects(recipeCommand({action:"apply",document,bindings,token}, async()=>{if (!calls++) throw Error("failed");}), /failed/);
  assert.equal(calls,2);
  assert.equal((await loadAppConfig()).configRevision,before.configRevision);
  document.spec.tools=[{name:"missing",visibility:"internal"}];
  document.spec.execution.mode="tool_loop";
  const preview=await recipeCommand({action:"preview",document,bindings});
  await assert.rejects(recipeCommand({action:"apply",document,bindings,token:preview.token}), /MCP/);
});

test("a community registry cannot shadow built-ins, introduce code or redirect endpoints", () => {
  const extra = { ...get("openai"), id: "community" };
  assert.equal(readCatalog([extra]).at(-1).id, extra.id);
  assert.throws(() => readCatalog([get("openai")]), /Duplicate/);
  assert.throws(() => readCatalog([extra, extra]), /Duplicate/);
  assert.throws(() => readCatalog([{ ...extra, module: "app.js" }]), /module/);
  extra.spec.baseUrl = "https://localhost";
  assert.throws(() => readCatalog([extra]), /HTTPS/);
  assert.equal(readCatalog().length, catalog.length);
});

test("a profile can combine providers, virtual models and scoped routing in dependency order", () => {
  const profile = get("codex-local");
  const before = createDefaultAppConfig();
  profile.spec.providers = [get("openai").spec];
  profile.spec.virtualModels = [get("review").spec];
  profile.spec.routing = { enabled: true, rules: get("coding").spec.rules };
  const { next, preview } = planRecipe(before, profile, { primary: "OpenAI/gpt-4.1" });
  assert.equal(preview.changes.length, 4);
  assert.deepEqual(next.Router, before.Router);
  assert.equal(next.profile.profiles.at(-1).routing.rules[0].target, "OpenAI/gpt-4.1");
  assert.equal(next.virtualModelProfiles.at(-1).baseModel.fixedModel, "OpenAI/gpt-4.1");
  assert.equal(next.Providers.at(-1).autoFetchModels, false);
  profile.spec.providers = [];
  profile.spec.routing.enabled = false;
  profile.spec.routing.rules[0].target = "unknown/model";
  assert.throws(() => planRecipe(config(), profile, bindings), /Unknown/);
});

test("a restart error reported as a status restores both the config and the running gateway", async () => {
  const before = await loadAppConfig();
  const request = { document:get("review"), bindings };
  const { token } = await recipeCommand({ ...request, action: "preview" });
  let state = "running", restarted;
  const gateway = {
    getStatus: () => ({ state }),
    restart: async config => {
      restarted = config;
      return { state: state = "running" };
    }
  };
  await assert.rejects(recipeCommand({ ...request, action: "apply", token },
    recipeActivation(gateway, async () => { state = "error"; })), /did not start/);
  assert.equal(restarted.configRevision, before.configRevision);
  assert.equal((await loadAppConfig()).configRevision, before.configRevision);
  assert.equal(state, "running");
});

test("route previews use profile restrictions, skip scripts and never save draft rules", async () => {
  const before = config();
  before.profile.enabled = true;
  const script = { type: "script", id: "script", enabled: true, script: { source: 'throw new Error("must not run")' } };
  before.Router.rules = [script];
  before.profile.profiles = [{ id: "limited", agent: "codex", name: "Limited", enabled: true,
    model: "Local/one", availableModels: ["Local/one"],
    routing: { enabled: true, rules: [script] } }];
  const original = structuredClone(before);
  const req = { action: "explain", path: "/v1/responses", profile: "limited", body: { model: "Local/one" } };
  const result = await simulate(before, req);
  assert.deepEqual(result.omittedScripts, ["script", "profile:limited:script"]);
  assert.equal(result.protocol, "openai_responses");
  assert.ok(!JSON.stringify(result).includes("private"));
  const preview = await simulate(before, { action: "explain", body: { model: "coding-demo" },
    draftRule: { id: "local-preview", enabled: true, name: "Local", type: "model-prefix", pattern: "coding-", target: "Local/two",
      fallback: { mode: "retry", models: [], retryCount: 2 } } });
  assert.equal(preview.model, "Local/two");
  assert.equal(preview.maxRetryWaitMs, 120000);
  assert.deepEqual(preview.attempts, ["Local/two", "Local/two", "Local/two"]);
  await assert.rejects(simulate(before, { ...req, profile: "gone" }), /disabled/);
  await assert.rejects(simulate(before, { ...req, path: "/invalid" }), /path/);
  assert.deepEqual(before, original);
});

test("history simulation restores routing headers without replaying credentials or internal headers", async t => {
  const before = await loadAppConfig();
  const rule = (name, value, target) => ({
    id: name, name, enabled: true, type: "condition",
    condition: { left: "request.header." + name, operator: "==", right: value },
    rewrites: [{ key: "request.body.model", operation: "set", value: target }]
  });
  const rules = [
    rule("authorization", "[redacted]", "Local/one"),
    rule("x-access-token", "forbidden", "Local/one"),
    rule("x-miwu-peer", "internal", "Local/one"),
    rule("x-task", "heavy", "Local/two")
  ];
  const saved = await saveAppConfig({ ...before, Providers: [provider], Router: { ...before.Router, rules } });
  const body = { model: "Local/one", messages: [] };
  const requestHeaders = { "X-Task": ["heavy", "light"], authorization: "[redacted]", "x-access-token": "forbidden", "x-miwu-peer": "internal" };
  t.mock.method(requestLogRuntime, "getDetail", async () => ({
    id: 17, path: "/v1/chat/completions", requestHeaders,
    requestBody: { text: JSON.stringify(body), encoding: "utf8" }
  }));
  try {
    const req = { action: "explain", historyId: 17 };
    const result = await recipeCommand(req);
    assert.equal(result.model, "Local/two");
    assert.equal(result.reason, "rule:x-task");
    assert.equal(result.history.uncertain, true);
    assert.equal((await recipeCommand({ ...req, headers: { "X-TASK": "light" } })).model, "Local/one");
    assert.deepEqual(requestHeaders["X-Task"], ["heavy", "light"]);
  } finally {
    await saveAppConfig({ ...before, configRevision: saved.configRevision });
  }
});

test("recipe rollback survives layout changes, keeps the latest layout and rejects stale writes", async t => {
  const initial = await loadAppConfig();
  const before = await saveAppConfig({ ...initial, Providers: [provider] });
  t.after(async () => {
    await saveAppConfig({ ...initial, configRevision: (await loadAppConfig()).configRevision });
  });
  const request = { document: get("review"), bindings };
  const { token } = await recipeCommand({ ...request, action: "preview" });
  const { revision } = await recipeCommand({ ...request, action: "apply", token });
  const applied = await loadAppConfig();
  const compact = await saveAppConfig({ ...applied, trayWidgets: applied.trayWidgets.slice(0, 4) });
  const edited = await saveAppConfig({ ...compact, overviewLayout: [...compact.overviewLayout].reverse() });
  assert.notEqual(revision, edited.configRevision);
  await assert.rejects(saveAppConfig(applied), { statusCode: 409 });
  assert.equal((await recipeCommand({ action: "capabilities" })).undo, revision);
  await recipeCommand({ action: "rollback", token: revision });
  const restored = await loadAppConfig();
  assert.deepEqual(restored.virtualModelProfiles, before.virtualModelProfiles);
  assert.deepEqual(restored.trayWidgets, edited.trayWidgets);
  assert.deepEqual(restored.overviewLayout, edited.overviewLayout);
  await assert.rejects(recipeCommand({ action: "rollback", token: revision }));
});
