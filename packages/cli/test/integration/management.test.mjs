import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import path from "node:path";
import test from "node:test";
import { describeMethod } from "@miwu/cli/help";
import { describeInput, validateInput } from "@miwu/cli/inputs";
import { actionDocs, tasks, taskGuide } from "@miwu/cli/desktop-guide";
import { managementActions } from "@miwu/core/contracts/management";

const runtime = ".test-dist/cli/runtime/cli.js";

function fixture() {
  const home = mkdtempSync(path.join(process.env.MIWU_INTERNAL_HOME_DIR, "management-"));
  const env = {
    ...process.env, HOME: home, MIWU_INTERNAL_HOME_DIR: home, MIWU_INTERNAL_APP_DATA_DIR: path.join(home, "app"),
    MIWU_INTERNAL_USER_DATA_DIR: path.join(home, "user"), MIWU_CLI_COMMAND_NAME: "miwu-app",
    MIWU_MODEL_CATALOG_PATH: path.join(home, "models.json"), NODE_NO_WARNINGS: "1"
  };
  const run = (args, input = "") => spawnSync(process.execPath, [runtime, ...args], { env, input, timeout: 12_000, encoding: "utf8" });
  function ok(args, input) {
    const result = run(args, input);
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return JSON.parse(result.stdout);
  }
  function fail(args, error, input) {
    const result = run([...args, "--json"], input);
    assert.equal(result.status, 1, result.error?.message ?? result.stderr);
    assert.equal(result.stdout, "");
    assert.match(JSON.parse(result.stderr).error, error);
    assert.doesNotMatch(result.stderr, /private-value/);
  }
  return { home, run, ok, fail, env };
}

test("progressive help exposes groups, actions and schemas without loading config", () => {
  const { ok, home, run } = fixture();
  const index = ok(["help", "--json"]);
  const catalog = ok(["help", "--full", "--json"]);
  assert.deepEqual(Object.keys(index.groups).sort(), Object.keys(catalog.groups).sort());
  assert.equal(typeof index.groups.agent, "string");
  assert.equal(index.methods, undefined);
  assert.equal(index.desktop, undefined);
  assert.ok(JSON.stringify(index).length < 3000);
  assert.deepEqual(ok(["help", "desktop", "--json"]).desktop, catalog.desktop);
  assert.equal(ok(["help", "rpc", "--json"]).methods, undefined);
  assert.deepEqual(ok(["help", "rpc", "list", "--json"]).methods, managementActions);
  const add = ok(["help", "agent", "add", "--json"]);
  assert.ok(add.usage.some(line => line.startsWith("miwu-app agent add ")));
  assert.ok(!add.usage.some(line => line.startsWith("miwu-app agent update ")));
  assert.equal(catalog.command, "miwu-app");
  assert.deepEqual(catalog.methods, managementActions);
  assert.match(run(["model", "add", "--help"]).stdout, /miwu-app model add/);
  assert.match(run(["help", "agent", "update"]).stdout, /miwu-app agent update/);
  assert.equal(add.data.schema.properties.model.type, "string");
  assert.equal(ok(["rpc", "describe", "getRequestLogs"]).schemas[0].properties.page.type, "number");
  assert.equal(ok(["help", "rpc", "getUsageStats", "--json"]).method.requires, "local");
  assert.equal(ok(["config", "schema", "ProfileConfig"]).properties.model.type, "string");
  assert.equal(existsSync(path.join(home, ".miwu/config.sqlite")), false);
  assert.equal(ok(["help", "desktop", "diagnostics", "--json"]).methods.getRequestLogs.requires, "local");
  assert.equal(ok(["help", "config", "schema", "RouterRule", "--json"]).schema.properties.name.type, "string");
  const [pages, pluginPage] = ok(["help", "rpc", "showDesktopPage", "--json"]).method.schemas[0].anyOf;
  assert.ok(pages.enum.includes("settings.general"));
  assert.match("plugin:notes/stats", new RegExp(pluginPage.pattern));
  assert.doesNotMatch("plugin:notes/../other", new RegExp(pluginPage.pattern));
  const usage = ok(["--json", "help", "desktop", "logs"]).methods.getRequestLogs;
  assert.deepEqual(usage.argv.slice(0, 3), ["rpc", "call", "getRequestLogs"]);
  for (const group of ["rule", "mcp", "plugin", "bot", "fusion"]) {
    assert.ok(ok(["help", group, "add", "--json"]).data.schema, group);
  }
});

test("full help covers desktop actions and every RPC", () => {
  const { ok } = fixture();
  const catalog = ok(["help", "--full", "--json"]);
  const ipc = readFileSync("packages/electron/src/main/ipc.ts", "utf8");
  const registered = new Set(Array.from(ipc.matchAll(/(?:registerAction|actions\.set)\("(\w+)"/g), match => match[1]));
  const preload = readFileSync("packages/electron/src/main/preload.ts", "utf8");
  const dedicated = { getConfig: "config", saveConfig: "config", saveApiKeys: "key", recipe: "recipe" };
  for (const [, name] of preload.matchAll(/^  (\w+): .*?\binvoke\(IPC_CHANNELS\./gm)) {
    assert.ok(registered.has(name), name);
    assert.ok(dedicated[name] ? catalog.groups[dedicated[name]] : catalog.methods[name], name);
  }
  const browser = readFileSync("packages/electron/src/main/browser-preload.ts", "utf8");
  for (const [, channel] of browser.matchAll(/ipcRenderer\.invoke\(IPC_CHANNELS\.(\w+)/g)) {
    // setOverlayOpen only tells Electron how to lay out the renderer's popup.
    if (channel === "browserSetOverlayOpen") continue;
    const method = { browserGetChromeLoginImport: "getChromeLoginImport", browserStartChromeLoginImport: "startChromeLoginImport",
      browserResolveAutomationHandoff: "browserDismissHandoff" }[channel] ?? channel;
    assert.ok(catalog.methods[method], channel);
  }
  assert.deepEqual(Object.keys(catalog.desktop).sort(), Object.keys(tasks).sort());
  const topics = Object.keys(tasks).map(taskGuide);
  assert.deepEqual(topics.flatMap(topic => topic.fields).sort(), Object.keys(describeInput("AppConfig").properties).sort());
  assert.deepEqual(topics.flatMap(topic => topic.methods).sort(), Object.keys(managementActions).sort());
  for (const name of Object.keys(managementActions)) {
    assert.ok(registered.has(name), name);
    const doc = describeMethod(name);
    assert.equal(doc.schemas.length, managementActions[name].args.length);
    assert.ok(doc.purpose && tasks[actionDocs[name][0]], name);
    assert.equal(doc.argv.includes("--confirm"), !!doc.confirm, name);
    if (doc.example) {
      for (const [index, type] of doc.args.entries()) {
        if (type.endsWith("?") && doc.example[index] === undefined) continue;
        validateInput(doc.example[index], type.replace(/\?$/, ""), name);
      }
    }
  }
});

test("provider add selects the protocol address and updating the URL retires old preset paths", () => {
  const { ok } = fixture();
  const add = (id, name, extra = []) => ok(["provider", "add", id, "--name", name,
    "--model", "demo", "--stdin", ...extra], "offline-key").result;
  const coding = add("zhipu-cn-coding", "Coding");
  assert.deepEqual(coding.capabilities.map(c => c.baseUrl), [
    "https://open.bigmodel.cn/api/coding/paas/v4", "https://open.bigmodel.cn/api/anthropic"
  ]);
  const general = add("https://open.bigmodel.cn/api/paas/v4", "General", ["--protocol", "openai_responses"]);
  assert.equal(general.capabilities[0].baseUrl, "https://open.bigmodel.cn/api/v1");
  ok(["provider", "update", "Coding", "--data", '{"baseUrl":"https://proxy.example/tenant/v1"}']);
  assert.deepEqual(ok(["provider", "get", "Coding"]).capabilities.map(c => c.baseUrl),
    ["https://proxy.example/tenant/v1", "https://proxy.example/tenant"]);
});

test("agent commands distinguish launchable profiles, managed clients and unsupported native model switches", () => {
  const { ok, fail } = fixture();
  const types = ok(["agent", "types"]);
  assert.deepEqual(types.find(p => p.agent === "gemini").surfaces, ["cli"]);
  assert.deepEqual(types.find(p => p.agent === "vscode").surfaces, ["app"]);
  assert.equal(types.find(p => p.agent === "vscode").managed, true);
  for (const agent of ["cursor", "devin"]) fail(["agent", "add", agent], /Unknown agent/);
  ok(["provider", "add", "--url", "https://lab.example/v1", "--name", "lab", "--model", "one", "--stdin"], "upstream");
  const profile = ok(["agent", "add", "qwen-code", "--name", "Qwen", "--model", "lab/one"]).result;
  assert.equal(profile.agent, "qwen");
  assert.equal(profile.scope, "miwu");
  assert.equal(ok(["agent", "update", profile.id, "--scope", "global"]).result.scope, "global");
  assert.equal(ok(["agent", "get", profile.id]).scope, "global");
  assert.equal(ok(["agent", "add", "zed", "--name", "zed", "--model", "lab/one", "--scope", "miwu"]).result.scope, "miwu");
  fail(["agent", "add", "raycast", "--name", "raycast", "--model", "lab/one", "--scope", "miwu"], /cannot isolate/);
  assert.equal(ok(["agent", "add", "fx", "--name", "fx", "--model", "lab/one", "--scope", "global"]).result.scope, "global");
  for (const agent of ["claude-science", "antigravity"]) {
    assert.equal(ok(["agent", "add", agent, "--name", agent, "--model", "lab/one", "--scope", "global"]).result.scope, "global");
  }
  assert.equal(profile.surface, "cli");
  fail(["agent", "add", "vscode", "--name", "VS Code", "--model", "lab/missing"], /model/);
});

test("CCR local logins keep endpoint protection and remove only their own generated middleware", () => {
  const { ok, fail } = fixture();
  const provider = { id: "legacy", name: "Legacy", type: "openai_responses", models: ["grok"],
    api_key: "ccr-local-agent-login", api_base_url: "https://cli-chat-proxy.grok.com/v1" };
  const hooks = [
    { key: "ccr-local-agent-legacy-grok-cli-oauth", providerName: "Legacy" },
    { key: "ccr-local-agent-legacy-grok-cli-oauth-internal", providerName: "legacy::openai_responses" },
    { key: "custom-headers", providerName: "Legacy" },
    { key: "miwu-local-agent-other-grok-cli-oauth", providerName: "Other" }
  ];
  ok(["config", "patch", JSON.stringify({ Providers: [provider], providerPlugins: hooks })]);
  fail(["provider", "update", "legacy", "--data", '{"baseUrl":"https://proxy.example/v1"}'], /Re-import a local login/);
  ok(["provider", "remove", "legacy", "--confirm"]);
  assert.deepEqual(ok(["config", "get", "providerPlugins", "--show-secrets"]), hooks.slice(2));
});

test("providers, models and agent profiles share selectors and preserve secrets across edits", () => {
  const { ok, fail } = fixture();
  const add = ["provider", "add", "--url", "https://lab.example/v1", "--name", "lab", "--model", "one", "--stdin"];
  assert.equal(ok([...add, "--dry-run"], "private-value").dryRun, true);
  assert.deepEqual(ok(["provider", "list"]), []);
  const provider = ok(add, "private-value").result;
  assert.equal(provider.api_key, "[REDACTED]");
  assert.equal(ok(["config", "get", "Providers.0.api_key"]), "[REDACTED]");
  ok(["provider", "update", provider.id, "--data", "-"], '{"extraHeaders":{"X-Custom":"private-value"}}');
  ok(["model", "add", "lab", "org/two", "--display-name", "Second", "--data", '{"contextWindow":128000}']);
  ok(["model", "update", "lab", "org/two", "--data", '{"capabilities":{"imageInput":true}}']);
  const second = ok(["model", "get", "lab", "org/two"]);
  assert.equal(second.selector, "lab/org/two");
  assert.equal(second.metadata.contextWindow, 128000);
  assert.equal(second.metadata.capabilities.imageInput, true);
  assert.equal(second.displayName, "Second");
  assert.doesNotMatch(JSON.stringify(ok(["provider", "get", "lab"])), /private-value/);
  assert.equal(ok(["provider", "get", "lab", "--show-secrets"]).api_key, "private-value");
  const added = ok(["agent", "add", "codex", "--name", "Review", "--model", second.selector,
    "--data", "-"], '{"env":{"CUSTOM":"private-value"}}').result;
  assert.equal(added.env.CUSTOM, "[REDACTED]");
  assert.equal(added.scope, "miwu");
  assert.equal(ok(["profile", "get", added.id]).model, second.selector);
  fail(["model", "remove", "lab", "org/two", "--confirm"], /still used/);
  fail(["agent", "update", added.id, "--model", "lab/missing"], /model/);
  fail(["agent", "add", "pi", "--name", "other", "--surface", "app"], /surface/);
  fail(["model", "add", "lab", "org/two"], /already exists/);
  ok(["agent", "update", "Review", "--model", "lab/one"]);
  ok(["model", "remove", "lab", "org/two", "--confirm"]);
  fail(["agent", "remove", "Review"], /confirm/);
  ok(["agent", "remove", "Review", "--confirm"]);
  ok(["provider", "remove", "lab", "--confirm"]);
  assert.deepEqual(ok(["model", "list"]), []);
});

test("settings validate input, guard revisions and preserve independently saved keys and theme", () => {
  const { ok, fail, home } = fixture();
  const revision = ok(["config", "get", "configRevision"]);
  const file = path.join(home, "settings.json");
  writeFileSync(file, JSON.stringify({ observability: { requestLogs: true } }));
  ok(["config", "patch", "@" + file, "--revision", revision]);
  fail(["config", "set", "PORT", "1234", "--revision", revision], /changed/);
  fail(["config", "patch", '{"observability":{"unknown":false}}'], /Unknown field/);
  fail(["config", "set", "PORT", "-"], /Invalid JSON/, '{"private-value":');
  fail(["config", "set", "PORT", "77777"], /port/);
  fail(["config", "set", "APIKEY", '"private-value"'], /read-only/);
  fail(["config", "patch", '{"__proto__":{"test":1}}'], /Invalid object key/);
  fail(["config", "patch", '{"Providers":[{"name":"bad"}]}'], /models/);
  fail(["config", "unset", "gateway", "--confirm"], /required/);
  fail(["config", "patch", '{"proxy":{"upstream":{"custom":{"password":"[REDACTED]"}}}}'], /masked/);
  const key = ok(["key", "add", "--name", "Build", "--stdin"], "private-value").result;
  assert.equal(key.key, "[REDACTED]");
  ok(["key", "update", key.id, "--data", '{"limits":{"rpm":10}}']);
  ok(["config", "set", "theme", '"dark"']);
  ok(["config", "set", "PORT", "4433"]);
  ok(["config", "append", "mediaTools.allowedInputRoots", '"/tmp"']);
  const config = ok(["config", "get"]);
  assert.equal(config.theme, "dark");
  assert.equal(config.gateway.port, 4433);
  assert.equal(config.routerEndpoint, "http://127.0.0.1:4433");
  assert.deepEqual(config.mediaTools.allowedInputRoots, ["/tmp"]);
  assert.equal(config.observability.requestLogs, true);
  assert.doesNotMatch(JSON.stringify(config), /private-value/);
  assert.equal(ok(["key", "get", "Build", "--show-secrets"]).key, "private-value");
  assert.equal(ok(["key", "get", "Build"]).limits.rpm, 10);
  ok(["key", "update", "Build", "--clear", "limits"]);
  assert.equal(ok(["key", "get", "Build"]).limits, undefined);
  ok(["key", "remove", key.id, "--confirm"]);
  fail(["key", "get", "Build"], /Unknown key/);
});

test("local actions exit after worker queries and reject invalid, destructive or desktop-only RPC", () => {
  const { ok, fail } = fixture();
  assert.equal(ok(["gateway", "status"]).owner, "offline");
  fail(["agent", "apply", "--confirm"], /failed to apply/);
  assert.equal(ok(["rpc", "call", "getUsageStats", '["24h"]']).range, "24h");
  assert.deepEqual(ok(["rpc", "call", "getRequestLogs", "-"], '[{"page":1}]').items, []);
  fail(["rpc", "call", "getRequestLogs", '[{"page":"1"}]'], /number/);
  fail(["rpc", "call", "openBuiltInBrowser"], /Desktop/);
  fail(["rpc", "call", "resetOverviewStatistics"], /confirm/);
  for (const method of ["constructor", "saveConfig", "toString", "getServiceIdentity"]) {
    fail(["rpc", "call", method], /Unknown method/);
  }
});

test("scan --from previews manager files, imports one or all, and leaves other settings intact", () => {
  const { ok, run, home, fail, env } = fixture();
  env.XDG_CONFIG_HOME = path.join(home, ".config");
  const dir = path.join(env.XDG_CONFIG_HOME, "magpie");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "providers.json"), JSON.stringify({ providers: [
    { name: "First", chat: "https://one.test/v1", key: "private-value-1", models: ["one"] },
    { name: "Second", anthropic: "https://two.test", key: "private-value-2", models: ["two"] }
  ] }));
  ok(["config", "set", "PORT", "4433"]);
  const before = ok(["config", "get", "--show-secrets"]);
  const scan = ["scan", "--from", "magpie"];
  const preview = ok([...scan, "--import", "--dry-run"]);
  assert.equal(preview.candidates.length, 2);
  assert.deepEqual(preview.imported, []);
  assert.doesNotMatch(JSON.stringify(preview) + run(scan).stdout, /private-value/);
  assert.deepEqual(ok(["provider", "list"]), []);
  const id = preview.candidates[1].id;
  assert.deepEqual(ok([...scan, "--import", "--id", id, "--json"]).imported, ["Second"]);
  fail([...scan, "--id", id, "--import"], /Preview again/);
  assert.deepEqual(ok([...scan, "--import", "--json"]).imported, ["First"]);
  assert.equal(ok([...scan, "--json"]).duplicates, 2);
  const file = path.join(home, "config.json");
  writeFileSync(file, JSON.stringify({ claude: { providers: { relay: {
    name: "First", settingsConfig: { env: { ANTHROPIC_BASE_URL: "https://three.test",
      ANTHROPIC_AUTH_TOKEN: "private-value-3", ANTHROPIC_MODEL: "three" } }
  } } } }));
  const result = ok(["scan", "--from", "cc-switch", "--file", file, "--import", "--json"]);
  assert.deepEqual(result.imported, ["First 2"]);
  assert.doesNotMatch(JSON.stringify(result), /private-value/);
  const after = ok(["config", "get", "--show-secrets"]);
  assert.equal(after.Providers[2].api_key, "private-value-3");
  assert.equal(after.preferredProvider, "Second");
  assert.deepEqual(after.Router, before.Router);
  assert.deepEqual(after.profile, before.profile);
  fail(["scan", "--credentials", "--from", "magpie"], /either/);
  fail(["scan", "--file", file], /--from/);
});

test("curl JSON imports and previews hide upstream credentials and report profile bindings", () => {
  const { ok } = fixture();
  const curl = "curl https://third.example/v1/chat/completions -H 'Authorization: Bearer private-value' -d '{\"model\":\"one\"}'";
  const preview = ok(["import-curl", "--dry-run", "--for", "codex"], curl);
  assert.equal(preview.binding.action, "updated");
  assert.equal(preview.dryRun, true);
  assert.doesNotMatch(JSON.stringify(preview), /private-value/);
  assert.deepEqual(ok(["provider", "list"]), []);
  assert.equal(ok(["import-curl", "--json"], curl).result.api_key, "[REDACTED]");
});

test("running CLI service owns changes and its private socket is removed on stop", async () => {
  const { ok, run } = fixture();
  const start = run(["start", "--no-gateway", "--no-open"]);
  assert.equal(start.status, 0, start.error?.message ?? start.stderr);
  let state;
  try {
    assert.equal(ok(["gateway", "status"]).owner, "service");
    state = path.join(ok(["rpc", "call", "getAppInfo"]).configDir, "service-cli.json");
    if (process.platform !== "win32") assert.equal(statSync(state).mode & 0o077, 0);
    const { socketPath } = JSON.parse(readFileSync(state, "utf8"));
    const status = await new Promise((resolve, reject) => {
      const req = request({ socketPath, method: "POST", agent: false }, res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end(JSON.stringify({ method: "getConfig", args: [] }));
    });
    assert.equal(status, 403);
    assert.equal(ok(["provider", "add", "https://example.org/v1", "--name", "lab", "--model", "one"]).owner, "service");
    assert.equal(ok(["config", "get", "Providers.0.name"]), "lab");
    assert.equal(ok(["rpc", "call", "getGatewayStatus"]).state, "stopped");
  } finally {
    const stop = run(["stop"]);
    assert.equal(stop.status, 0, stop.error?.message ?? stop.stderr);
  }
  assert.equal(existsSync(state), false);
  assert.deepEqual(ok(["model", "list"]), ["lab/one"]);
});
test("MCP edits consolidate legacy services and preserve access modes", () => {
  const { ok } = fixture();
  ok(["mcp", "add", "common", "--data", '{"command":"test","args":["--file","a,b","--file","b"]}']);
  const server = ok(["mcp", "get", "common"]);
  assert.equal(server.mode, "direct");
  assert.deepEqual(server.args, ["--file", "a,b", "--file", "b"]);
  const { mode, ...legacy } = server;
  ok(["config", "patch", JSON.stringify({ toolHub: { enabled: true, mcpServers: [{ ...legacy, name: "older" }] } })]);
  ok(["mcp", "add", "rare", "--data", '{"transport":"streamable-http","url":"https://example.test/mcp"}']);
  assert.equal(ok(["mcp", "get", "rare"]).mode, "deferred");
  assert.deepEqual(ok(["config", "get", "toolHub.mcpServers"]), []);
  assert.equal(ok(["mcp", "get", "older"]).mode, undefined);
  ok(["mcp", "update", "older", "--data", '{"mode":"fusion"}']);
  assert.equal(ok(["mcp", "get", "older"]).mode, "fusion");
  ok(["config", "patch", JSON.stringify({ toolHub: { serverTools: {
    mode: "off", webSearch: { provider: "brave" }, remoteMcpServers: ["rare"] } } })]);
  assert.deepEqual(ok(["config", "get", "toolHub.serverTools.remoteMcpServers"]), ["rare"]);
  ok(["mcp", "update", "rare", "--data", '{"url":"https://changed.test/mcp"}']);
  assert.deepEqual(ok(["config", "get", "toolHub.serverTools.remoteMcpServers"]), []);
});

test("routing and Fusion edits rewrite actual targets across the desktop and survive provider changes", () => {
  const { ok, fail } = fixture();
  ok(["provider", "add", "https://lab.example/v1", "--name", "lab", "--model", "first,second"]);
  ok(["provider", "import", "-"], '{"provider":{"name":"backup","baseUrl":"https://backup.example/v1","models":["one"]}}');
  const generated = ok(["fusion", "add", "studio", "--model", "lab/first", "--image", "lab/second", "--video", "lab/second",
    "--search", "browser", "--vision", "lab/second"]).result;
  assert.equal(generated.tools.length, 7);
  assert.equal(generated.metadata.fusionMedia.videoModelSelector, "lab/second");
  assert.equal(ok(["config", "get", "mediaTools.enabled"]), true);
  ok(["fusion", "remove", "studio", "--confirm"]);
  assert.equal(ok(["config", "get", "mediaTools.enabled"]), false);
  ok(["agent", "add", "codex", "--name", "Review", "--model", "lab/first"]);
  ok(["rule", "add", "demo", "--data", '{"pattern":"demo-","target":"lab/first"}']);
  ok(["rule", "add", "custom", "--data", '{"pattern":"test-","target":"lab/second"}', "--agent", "Review"]);
  ok(["rule", "add", "later", "--data", '{"pattern":"later-","target":"lab/first"}']);
  assert.equal(ok(["rule", "move", "later", "0"]).result[0].id, "later");
  const explain = model => ok(["routing", "explain", "-"], JSON.stringify({ model, messages: [] })).model;
  assert.equal(explain("demo-test"), "lab/first");
  ok(["rule", "update", "demo", "--data", '{"pattern":"next-","target":"lab/second"}']);
  assert.equal(explain("next-test"), "lab/second");
  assert.equal(ok(["rule", "get", "demo"]).rewrites[0].key, "request.body.model");
  ok(["mcp", "add", "local", "--data", '{"command":"my-mcp"}']);
  ok(["mcp", "update", "local", "--data", '{"env":{"TOKEN":"private-value"}}']);
  assert.equal(ok(["mcp", "get", "local"]).env.TOKEN, "[REDACTED]");
  ok(["fusion", "add", "custom", "--model", "lab/first", "--data",
    '{"tools":[{"name":"lookup","visibility":"internal"}],"metadata":{"fusionTool":{"mcpServerName":"local"}}}']);
  fail(["mcp", "remove", "local", "--confirm"], /still used/);
  ok(["rule", "update", "demo", "--data", '{"target":"Fusion/custom"}']);
  assert.equal(explain("next-test"), "Fusion/custom");
  ok(["provider", "update", "lab", "--data", '{"name":"renamed"}']);
  assert.equal(ok(["fusion", "get", "custom"]).baseModel.fixedModel, "renamed/first");
  assert.equal(ok(["rule", "get", "custom", "--agent", "Review"]).target, "renamed/second");
  assert.equal(ok(["agent", "get", "Review"]).model, "renamed/first");
  assert.ok(ok(["agent", "files", "Review"]).length);
  ok(["fusion", "remove", "custom", "--confirm"]);
  assert.equal(explain("next-test"), "renamed/first");
  ok(["mcp", "remove", "local", "--confirm"]);
  fail(["provider", "disable", "renamed", "--confirm"], /still used/);
  ok(["model", "remove", "renamed", "second", "--replace", "renamed/first", "--confirm"]);
  const plan = ok(["provider", "references", "renamed"]);
  assert.deepEqual(plan.choices, ["backup/one"]);
  assert.deepEqual(plan.targets.map(t => t.model), ["renamed/first"]);
  ok(["provider", "disable", "renamed", "--replace", '{"renamed/first":"backup/one"}', "--confirm"]);
  assert.equal(explain("next-test"), "backup/one");
  assert.equal(ok(["agent", "get", "Review"]).model, "backup/one");
  ok(["provider", "enable", "renamed"]);
  ok(["rule", "remove", "demo", "--confirm"]);
});

test("desktop help leads to valid bot fields, plugin plans and exclusive backup paths", () => {
  const { ok, fail, home } = fixture();
  const catalog = ok(["help", "bot", "add", "--json"]);
  const platform = catalog.platforms.find(p => p.value === "telegram");
  assert.deepEqual(ok(["bot", "platforms"]), catalog.platforms);
  const auth = platform.auth[0];
  const fields = Object.fromEntries(auth.fields.filter(field => field.required).map(field => [field.key, "private-value"]));
  fail(["bot", "add", platform.value, "--name", "alerts"], /--fields/);
  const added = ok(["bot", "add", platform.value, "--name", "alerts", "--fields", "-"], JSON.stringify(fields)).result;
  assert.doesNotMatch(JSON.stringify(added), /private-value/);
  ok(["bot", "update", added.id, "--data", '{"language":"en","handoff":{"enabled":true}}']);
  assert.equal(ok(["bot", "get", added.id]).botGateway.language, "en");
  ok(["agent", "add", "codex", "--name", "BotReview", "--surface", "app", "--data", JSON.stringify({ botConfigId: added.id })]);
  assert.equal(ok(["agent", "get", "BotReview"]).botConfigId, added.id);
  ok(["bot", "remove", "alerts", "--confirm"]);
  assert.equal(ok(["agent", "get", "BotReview"]).botConfigId, undefined);
  const pluginDir = path.join(home, "sample-plugin");
  mkdirSync(pluginDir);
  writeFileSync(path.join(pluginDir, "package.json"), JSON.stringify({ name: "sample", main: "index.js" }));
  writeFileSync(path.join(pluginDir, "index.js"), "module.exports = {};");
  const plan = ok(["plugin", "install", pluginDir, "--dry-run"]);
  assert.equal(plan.result.length, 1);
  const id = plan.result[0].id;
  fail(["plugin", "get", id], /Unknown/);
  fail(["plugin", "install", pluginDir], /confirm/);
  ok(["plugin", "install", pluginDir, "--confirm"]);
  ok(["plugin", "update", id, "--data", '{"enabled":false}', "--confirm"]);
  assert.equal(ok(["plugin", "get", id]).enabled, false);
  ok(["plugin", "remove", id, "--confirm"]);
  const file = path.join(home, "snapshot.json");
  const backup = ["rpc", "call", "exportData", JSON.stringify([file]), "--confirm"];
  assert.equal(ok(backup).file, file);
  assert.equal(JSON.parse(readFileSync(file)).kind, "miwu-data-export");
  fail(backup, /exist/i);
});
test("offline plugin docs lead to a working project and a reversible local installation", () => {
  const { ok, home, fail, run } = fixture();
  const dir = path.join(home, "hello");
  const ref = path.relative(process.cwd(), dir);
  const docs = ok(["plugin", "docs", "--json"]);
  assert.deepEqual(docs, ok(["help", "plugin", "develop", "--json"]));
  assert.ok(docs.usage.includes("miwu-app plugin init ./hello --template route"));
  fail(["plugin", "docs", "missing"], /Unknown plugin docs topic/);
  for (const topic of ["manifest", "permissions", "wrapper", "app", "transform", "install", "debug"]) {
    const { usage } = ok(["help", "plugin", topic, "--json"]);
    assert.ok(usage.length > 0);
    assert.ok(!usage.some(line => line.startsWith("miwu plugin docs [")));
  }
  assert.match(run(["plugin", "debug", "--help"]).stdout, /--timeout/);
  assert.equal(ok(["plugin", "init", ref, "--dry-run"]).dryRun, true);
  assert.equal(existsSync(dir), false);
  const project = ok(["plugin", "init", ref]);
  assert.equal(project.manifest.id, "hello");
  assert.match(readFileSync(path.join(dir, "README.md"), "utf8"), /miwu-app plugin check/);
  fail(["plugin", "init", dir], /empty directory/);
  assert.equal(ok(["plugin", "check", ref]).ok, true);
  assert.equal(existsSync(path.join(home, ".miwu/config.sqlite")), false);
  fail(["plugin", "debug", dir], /--confirm/);
  const result = ok(["plugin", "debug", ref, "--path", "/plugins/hello/health", "--config", "-", "--confirm"], '{"message":"test"}');
  assert.deepEqual(result.response.body, { ok: true, plugin: "hello", message: "test" });
  assert.equal(result.state, "loaded");
  assert.equal(result.routes[0].auth, "gateway");
  assert.match(result.logs, /starting hello/);
  assert.match(result.logs, /stopped stop/);
  fail(["plugin", "debug", dir, "--path", "/other", "--confirm"], /No route matches/);
  assert.equal(ok(["plugin", "install", ref, "--dry-run"]).result[0].module, path.join(dir, "index.cjs"));
  fail(["plugin", "get", "hello"], /Unknown/);
  ok(["plugin", "install", ref, "--confirm"]);
  ok(["plugin", "update", "hello", "--data", '{"config":{"message":"private-value"}}', "--confirm"]);
  assert.equal(ok(["plugin", "debug", "hello", "--path", "/plugins/hello/health", "--confirm"]).response.body.message, "hello");
  assert.equal(ok(["plugin", "disable", "hello", "--confirm"]).result.enabled, false);
  writeFileSync(path.join(dir, "plugin.json"), JSON.stringify({ ...project.manifest, version: "1.1.0" }));
  const refreshed = ok(["plugin", "install", dir, "--confirm"]).result[0];
  assert.equal(refreshed.version, "1.1.0");
  assert.equal(refreshed.enabled, false);
  assert.equal(refreshed.config.message, "private-value");
  assert.equal(ok(["plugin", "enable", "hello", "--confirm"]).result.enabled, true);
  assert.equal(ok(["plugin", "status", "hello"]).plugins[0].state, "not-loaded");
  const other = path.join(home, "other");
  ok(["plugin", "init", other, "--id", "hello"]);
  fail(["plugin", "install", other, "--confirm"], /Another release/);
  ok(["plugin", "remove", "hello", "--confirm"]);
  assert.equal(existsSync(path.join(dir, "plugin.json")), true);
});

test("native plugin pages support static manifests and the runtime SDK", () => {
  const { ok, home, fail } = fixture();
  const dir = path.join(home, "board");
  mkdirSync(dir);
  const save = permissions => writeFileSync(path.join(dir, "plugin.json"), JSON.stringify({
    id: "board", permissions, pages: [{ id: "main", name: "Board" }]
  }));
  save([]);
  fail(["plugin", "check", dir], /pages permission/);
  save(["pages"]);
  assert.deepEqual(ok(["plugin", "check", dir]).pages, ["main"]);
  assert.equal(ok(["plugin", "install", dir, "--confirm"]).result[0].pages[0].name, "Board");
  const { permission, surface } = ok(["plugin", "sdk", "registerPage"]);
  assert.deepEqual([permission, surface], ["pages", "apps"]);
  const example = "./examples/plugins/request-summary";
  assert.deepEqual(ok(["plugin", "debug", example, "--mode", "setup", "--confirm"]).pages, ["main"]);
});

test("every template in plugin help can be exercised using only its argv arrays", () => {
  const { ok, home, fail } = fixture();
  const { templates } = ok(["help", "plugin", "--json"]).plugin;
  assert.deepEqual(templates.map(t => t.template), ["route", "app", "transform", "browser", "page"]);
  for (const template of templates) {
    const invoke = argv => ok(argv.map(arg => arg.startsWith("./") ? path.resolve(home, arg) : arg));
    const created = invoke(template.init);
    assert.deepEqual(created.debug, template.debug.map(arg => arg.startsWith("./") ? path.resolve(home, arg) : arg));
    assert.equal(invoke(template.check).ok, true);
    if (template.template === "page") invoke(template.test);
    if (template.template === "browser") {
      fail(created.debug, /Open miwu Desktop/);
      assert.equal(invoke(template.check).requiresBrowserGrant, true);
    } else assert.equal(invoke(template.debug).state, "loaded");
    assert.equal(invoke(template.preview).dryRun, true);
    assert.equal(invoke(template.install).result[0].id, created.manifest.id);
    assert.equal(invoke(template.status).plugins[0].installed, true);
  }
});

test("plugin browser grants validate exact sites, require confirmation and are cleared on reinstall", () => {
  const { ok, home, fail } = fixture();
  const dir = path.join(home, "demo-browser");
  const { browser } = ok(["plugin", "docs", "browser", "--json"]).plugin;
  assert.ok(browser.pageMethods.includes("login"));
  assert.equal(ok(["help", "plugin", "grant-browser", "--json"]).data.type, "PluginBrowserGrant");
  ok(["plugin", "init", dir, "--template", "browser"]);
  const manifest = path.join(dir, "plugin.json");
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), browserGrant: { origins: ["https://attacker.invalid"] } }));
  ok(["plugin", "install", dir, "--confirm"]);
  const check = () => ok(["plugin", "check", "demo-browser"]);
  assert.equal(check().browserGrant, null);
  fail(browser.grant.slice(0, -1), /confirm/);
  fail(browser.login.slice(0, -1), /confirm/);
  fail(browser.login, /Open miwu Desktop/);
  fail([...browser.grant.slice(0, -2), '{"origins":["https://*.invalid"]}', "--confirm"], /exact/);
  ok([...browser.grant.slice(0, -1), "--dry-run"]);
  assert.equal(check().browserGrant, null);
  ok(browser.grant);
  assert.deepEqual(check().browserGrant, { origins: ["https://example.org"], shared: false, screenshots: false, network: false });
  ok(browser.revoke);
  assert.equal(check().browserGrant, null);
  ok(browser.grant);
  ok(["plugin", "install", dir, "--confirm"]);
  assert.equal(check().browserGrant, null);
});

test("plugin check never executes code, debug reports errors and terminates stuck plugins", () => {
  const { ok, fail, home } = fixture();
  const dir = path.join(home, "broken");
  const file = path.join(dir, "index.cjs");
  const marker = path.join(home, "marker");
  const { manifest } = ok(["plugin", "init", dir]);
  const save = patch => writeFileSync(path.join(dir, "plugin.json"), JSON.stringify({ ...manifest, ...patch }));
  writeFileSync(file, 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "ran"); module.exports = {};');
  ok(["plugin", "check", dir]);
  ok(["plugin", "install", dir, "--dry-run"]);
  fail(["plugin", "debug", dir, "--dry-run"], /option/);
  assert.equal(existsSync(marker), false);
  save({ module: "./missing.js" });
  fail(["plugin", "check", dir], /not found/);
  save({ permissions: ["trusted-code", "invalid"] });
  fail(["plugin", "install", dir, "--confirm"], /permissions/);
  save({ permissions: [] });
  fail(["plugin", "check", dir], /trusted-code/);
  save({ surfaces: { unknown: true } });
  fail(["plugin", "check", dir], /surfaces/);
  save({});
  writeFileSync(file, "module.exports = {;");
  fail(["plugin", "check", dir], /Syntax check/);
  writeFileSync(file, 'module.exports = () => { console.log("token=private-value"); throw Error("broken startup"); };');
  fail(["plugin", "debug", dir, "--confirm"], /setup failed.*broken startup/);
  writeFileSync(file, 'module.exports = { stop() { throw Error("broken teardown") } };');
  fail(["plugin", "debug", dir, "--confirm"], /stop failed.*broken teardown/);
  writeFileSync(file, 'module.exports = () => { while (true) {} };');
  fail(["plugin", "debug", dir, "--timeout", "600", "--confirm"], /timed out/);
  writeFileSync(path.join(dir, "plugin.json"), "{");
  fail(["plugin", "check", dir], /valid JSON/);
});

test("plugin debug --watch reloads nested modules and recovers after syntax errors", { timeout: 30000 }, async t => {
  const { ok, fail, home, env } = fixture();
  const dir = path.join(home, "watch-demo");
  ok(["plugin", "init", dir]);
  const args = ["plugin", "debug", dir, "--watch", "--json"];
  fail(args.slice(0, -1), /--confirm/);
  fail([...args.slice(0, -1), "--confirm", "--screenshot", "demo.png"], /--screenshot/);
  mkdirSync(path.join(dir, "lib"));
  const dependency = path.join(dir, "lib", "message.cjs");
  const entry = path.join(dir, "index.cjs");
  const source = 'module.exports = () => console.log(require("./lib/message.cjs"));';
  writeFileSync(entry, source);
  writeFileSync(dependency, 'module.exports = "first";');
  const child = spawn(process.execPath, [runtime, ...args, "--confirm"], { env });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const errors = createInterface({ input: child.stderr })[Symbol.asyncIterator]();
  const next = async lines => JSON.parse((await lines.next()).value);
  assert.match((await next(output)).logs, /first/);
  writeFileSync(dependency, 'module.exports = "second";');
  assert.match((await next(output)).logs, /second/);
  writeFileSync(entry, "module.exports = ;");
  assert.match((await next(errors)).error, /Syntax check failed/);
  writeFileSync(entry, source.replace('require("./lib/message.cjs")', '"fixed"'));
  assert.match((await next(output)).logs, /fixed/);
  const manifest = path.join(dir, "plugin.json");
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), id: "renamed" }));
  assert.equal((await next(output)).id, "renamed");
  const closed = once(child, "close");
  child.kill("SIGINT");
  assert.deepEqual(await closed, [0, null]);
  assert.equal((await output.next()).done, true);
});

test("plugin debug exercises standalone apps, JSON routes and request transforms with temporary data", () => {
  const { ok, fail, home } = fixture();
  const app = path.join(home, "demo-app");
  ok(["plugin", "init", app, "--template", "app"]);
  const result = ok(["plugin", "debug", app, "--path", "/test", "--method", "POST", "--confirm"]);
  assert.deepEqual(result.response.body, { id: "demo-app", path: "/test", method: "POST" });
  assert.doesNotMatch(JSON.stringify(result), /127\.0\.0\.1/);
  const counter = ["plugin", "debug", "./examples/applications/counter", "--method", "POST", "--confirm"];
  for (let i = 0; i < 2; i++) assert.match(ok(counter).response.body, /Saved count: 1/);
  writeFileSync(path.join(app, "index.mjs"), 'export default function run() { throw Error("handler failure"); }');
  fail(["plugin", "debug", app, "--confirm"], /handler failure/);
  const dir = path.join(home, "tagger");
  ok(["plugin", "init", dir, "--template", "transform"]);
  const transformed = ok(["plugin", "debug", dir, "--mode", "transform", "--body", "-", "--confirm"], '{"model":"m"}');
  assert.deepEqual(transformed.transform.body, { model: "m", metadata: { source: "tagger" } });
  assert.equal(transformed.transform.applied[0].id, "tag");
  writeFileSync(path.join(dir, "index.cjs"), 'module.exports = ctx => ctx.registerGatewayRequestTransform({ transform() { throw Error("bad patch") } });');
  fail(["plugin", "debug", dir, "--mode", "transform", "--confirm"], /transform failed.*bad patch/);
  const route = path.join(home, "echo");
  ok(["plugin", "init", route]);
  writeFileSync(path.join(route, "index.cjs"), 'module.exports = ctx => ctx.registerGatewayRoute({path:"/echo", async handler(req,res,h) {h.sendJson(res,200,await h.readJson(req))}});');
  const echo = ok(["plugin", "debug", route, "--path", "/echo", "--body", "-", "--confirm"], '{"token":"private-value","msg":"hello"}');
  assert.deepEqual(echo.response.body, { token: "[REDACTED]", msg: "hello" });
});
test("balance discovery, custom mapping and dashboard display use the stored key without exposing the response", async t => {
  const { ok, fail, env } = fixture();
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    if (req.headers.authorization !== "Bearer private-value" || req.url !== "/account") return res.writeHead(403).end("private-value");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: { left: 54.5, total: 100 }, private: "private-value" }));
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  async function query(...args) {
    const { stdout } = await promisify(execFile)(process.execPath, [runtime, "balance", ...args], { env, timeout: 10000 });
    assert.doesNotMatch(stdout, /private-value/);
    return JSON.parse(stdout);
  }
  ok(["provider", "add", url + "/v1", "--name", "lab", "--model", "first", "--stdin"], "private-value");
  const endpoint = ["--endpoint", url + "/account"];
  const options = [...endpoint, "--remaining", "$.data.left", "--limit", "$.data.total", "--unit", "CNY"];
  assert.ok(ok(["help", "balance", "add", "--json"]).data.schema.$defs.ProviderAccountMappedMeterConfig);
  fail(["balance", "test", "lab", ...options], /confirm/);
  fail(["balance", "add", "lab", ...endpoint, "--confirm"], /remaining/);
  fail(["balance", "add", "lab", ...endpoint, "--remaining", "data.left", "--confirm"], /JSON path/);
  fail(["balance", "add", "lab", "--endpoint", "https://elsewhere.example/credits", "--remaining", "$.amount", "--confirm"], /Cross-origin/);
  fail(["balance", "add", "lab", ...options, "--interval-ms", "1000", "--dry-run"], /30000/);
  assert.equal(ok(["balance", "add", "lab", ...options, "--dry-run"]).result.account.enabled, true);
  assert.equal(requests, 0);
  await assert.rejects(query("test", "lab", ...endpoint, "--auth", "none", "--confirm"), error => {
    assert.match(error.stderr, /HTTP 403/);
    assert.doesNotMatch(error.stderr, /private-value/);
    return true;
  });
  const discovery = await query("test", "lab", ...endpoint, "--confirm");
  assert.ok(discovery.paths.some(p => p.path === "$.data.left" && !("preview" in p)));
  assert.ok(!("payload" in discovery));
  const result = await query("test", "lab", ...options, "--confirm");
  assert.equal(result.meters[0].remaining, 54.5);
  assert.equal(result.meters[0].unit, "CNY");
  assert.equal(ok(["balance", "get", "lab"]).account, null);
  ok(["overview", "remove", "account-balance", "--confirm"]);
  ok(["tray", "remove", "account", "--confirm"]);
  const saved = ok(["balance", "add", "lab", ...options, "--show", "both", "--confirm"]).result;
  assert.deepEqual(saved.overview.widgets[0].accountProviders, ["lab"]);
  assert.equal(saved.tray.widgets.at(-1).accountProvider, "lab");
  assert.equal(saved.tray.modules.at(-1), "footer");
  fail(["balance", "add", "lab", ...options, "--confirm"], /already exists/);
  const [snapshot] = await query("refresh", "lab");
  assert.equal(snapshot.selector, "lab");
  assert.equal(snapshot.meters[0].remaining, 54.5);
  const account = ok(["balance", "update", "lab", "balance", "--label", "Funds", "--interval-ms", "30000", "--confirm"]).result.account;
  assert.equal(account.connectors[0].mapping.meters[0].label, "Funds");
  assert.equal(account.refreshIntervalMs, 30000);
  assert.equal((await query("query"))[0].meters[0].label, "Funds");
  ok(["balance", "disable", "lab", "--confirm"]);
  assert.deepEqual(await query("refresh", "lab"), []);
  ok(["balance", "enable", "lab", "--confirm"]);
  assert.equal(ok(["balance", "remove", "lab", "balance", "--confirm"]).result.account.enabled, false);
});

test("overview and tray edit real desktop widgets, enforce valid layouts and keep provider references", () => {
  const { ok, fail } = fixture();
  for (const name of ["lab", "other"]) ok(["provider", "add", "https://" + name + ".example/v1", "--name", name, "--model", "one"]);
  const catalog = ok(["help", "tray", "--json"]).catalog;
  assert.deepEqual(catalog, ok(["tray", "types"]));
  assert.equal(catalog.widgets.length, 14);
  assert.equal(catalog.presets.length, 4);
  const original = ok(["tray", "list"]);
  fail(["tray", "preset", "minimal"], /confirm/);
  fail(["tray", "add", "header"], /Only one/);
  fail(["tray", "move", "account", "0"], /top/);
  fail(["tray", "set", "--style", "bad"], /Invalid style/);
  fail(["tray", "set", "--tokens", "bad"], /true or false/);
  fail(["tray", "update", "account", "--variant", "pie"], /Unsupported/);
  assert.equal(ok(["tray", "preset", "minimal", "--dry-run"]).result.widgets.length, 2);
  assert.deepEqual(ok(["tray", "list"]), original);
  ok(["tray", "preset", "minimal", "--confirm"]);
  fail(["tray", "set", "--tokens", "true", "--revision", original.configRevision], /changed/);
  const settings = ok(["tray", "set", "--tokens", "true", "--style", "compact", "--token-rate", "true", "--target-tokens", "25000"]).result;
  assert.equal(settings.tokenRate, true);
  assert.deepEqual(settings.text, { order: ["rate", "tokens", "balance"], showTokens: true, style: "compact" });
  assert.equal(settings.targetTokens, 25000);
  ok(["tray", "add", "stats", "--variant", "pills"]);
  assert.deepEqual(ok(["tray", "move", "stats", "1"]).result.modules, ["header", "stats", "account", "footer"]);
  ok(["tray", "update", "account", "--providers", "lab", "--variant", "arc"]);
  ok(["tray", "show", "other"]);
  ok(["tray", "set", "--balance", "lab", "--meter", "credits"]);
  fail(["overview", "add", "metric"], /Unknown widget/);
  fail(["overview", "add", "account-balance", "--size", "5:1"], /width/);
  fail(["overview", "show", "missing"], /Unknown/);
  ok(["overview", "update", "account-balance", "--providers", "lab", "--order", '["lab","other"]', "--size", "2:2", "--variant", "compact"]);
  ok(["overview", "add", "account-balance", "--id", "other-panel", "--providers", "other"]);
  ok(["overview", "move", "other-panel", "0"]);
  assert.equal(ok(["overview", "disable", "other-panel"]).result.widgets[0].enabled, false);
  ok(["provider", "update", "lab", "--data", '{"name":"studio"}']);
  assert.deepEqual(ok(["tray", "list"]).text.balance, { provider: "studio", meterId: "credits" });
  assert.equal(ok(["tray", "set", "--balance", "off"]).result.text.balance, undefined);
  const renamed = ok(["overview", "get", "account-balance"]);
  assert.deepEqual(renamed.accountCardOrder, ["studio", "other"]);
  assert.deepEqual(renamed.accountProviders, ["studio"]);
  assert.deepEqual(ok(["tray", "get", "account"]).accountProviders, ["studio", "other"]);
  assert.equal(ok(["overview", "reset", "--confirm"]).result.widgets.length, 1);
  assert.deepEqual(ok(["tray", "reset", "--confirm"]).result.widgets, original.widgets);
});

test("balance presets, per-credential overrides and private connector settings survive a round trip", () => {
  const { ok, fail } = fixture();
  ok(["provider", "add", "https://api.deepseek.com/v1", "--name", "ds", "--model", "one"]);
  const preset = ok(["balance", "enable", "ds", "--show", "both", "--confirm"]).result;
  assert.equal(preset.preset, "deepseek");
  assert.equal(preset.effective.connectors[0].type, "http-json");
  assert.equal(preset.overview.widgets[0].accountProviders, undefined);
  ok(["provider", "add", "https://lab.example/v1", "--name", "lab", "--model", "first"]);
  fail(["balance", "enable", "lab", "--confirm"], /No built-in/);
  const credentials = [{ id: "team", api_key: "private-value", name: "team" }];
  ok(["provider", "update", "lab", "--data", "-"], JSON.stringify({ credentials }));
  assert.equal(ok(["balance", "list"]).providers[1].credentials[0].selector, "lab::team");
  const connector = { type: "webcontent-json", endpoint: "https://lab.example/account",
    browser: { credentials: "include", headerTemplates: { "X-Session": "private-value" } },
    mapping: { meters: [{ id: "credit", label: "Credit", unit: "USD", remaining: "$.amount" }] } };
  const saved = ok(["balance", "add", "lab", "--credential", "team", "--data", "-", "--confirm"], JSON.stringify(connector));
  assert.doesNotMatch(JSON.stringify(saved), /private-value/);
  assert.equal(ok(["balance", "get", "lab"]).account, null);
  fail(["balance", "test", "lab", "#0", "--credential", "team", "--confirm"], /Desktop/);
  ok(["overview", "update", "account-balance", "--providers", "lab::team"]);
  assert.equal(ok(["overview", "get", "account-balance"]).accountProvider, "lab::team");
  const split = ok(["overview", "split", "account-balance", "--providers", "*", "--dry-run"]).result;
  assert.deepEqual(split.widgets.map(item => item.accountProvider), ["ds", "lab::team"]);
  assert.doesNotMatch(JSON.stringify(split), /private-value/);
  fail(["balance", "get", "lab", "--credential", "missing"], /credential/);
  assert.equal(ok(["balance", "inherit", "lab", "--credential", "team", "--confirm"]).result.inherited, true);
});
test("overview chart commands use the help catalog and preserve separate account panels and empty layouts", () => {
  const { ok, fail, run } = fixture();
  const catalog = ok(["help", "overview", "--json"]).catalog;
  assert.deepEqual(catalog, ok(["overview", "types"]));
  const help = run(["overview", "--help"]).stdout;
  const initial = ok(["overview", "list"]);
  assert.deepEqual(initial.charts, catalog.defaultCharts);
  assert.equal(initial.charts.length, 5);
  for (const def of catalog.charts) {
    assert.ok(help.includes(def.type));
    assert.ok(help.includes(def.variants.join("|")));
    assert.equal(initial.charts.find(item => item.type === def.type).variant, def.variants[0]);
  }
  assert.match(help, /miwu-app overview reset-charts --confirm/);
  assert.doesNotMatch(help, /board is fixed/);
  fail(["overview", "add", "route-flow", "--id", "account-balance"], /already exists/);
  fail(["overview", "add", "account-balance", "--id", "model-mix"], /already exists/);
  fail(["overview", "add", "route-flow", "--metric", "auto"], /--metric/);
  fail(["overview", "update", "request-heatmap", "--variant", "table"], /--variant/);
  fail(["overview", "update", "route-flow", "--dimension", "model"], /--dimension/);
  fail(["overview", "update", "model-mix", "--providers", "lab"], /account/);
  fail(["overview", "update", "account-balance", "--metric", "cost"], /charts/);
  fail(["overview", "update", "model-mix", "--size", "4:0"], /--size/);
  fail(["overview", "move", "route-flow", "6"], /index/);
  fail(["overview", "remove", "model-mix"], /confirm/);
  fail(["overview", "reset-charts"], /confirm/);
  const add = ["overview", "add", "model-mix", "--metric", "tokens", "--variant", "donut", "--size", "3:1"];
  assert.equal(ok([...add, "--dry-run"]).result.charts.at(-1).id, "model-mix-2");
  assert.deepEqual(ok(["overview", "list"]).charts, initial.charts);
  ok([...add, "--id", "tokens"]);
  assert.deepEqual(ok(["overview", "move", "tokens", "0"]).result.charts[0], {
    id: "tokens", type: "model-mix", enabled: true, size: "3:1", variant: "donut", metric: "tokens"
  });
  ok(["overview", "update", "request-heatmap", "--variant", "flat", "--dimension", "provider", "--size", "4:4"]);
  assert.equal(ok(["overview", "disable", "request-heatmap"]).result.charts[1].enabled, false);
  ok(["overview", "enable", "request-heatmap"]);
  assert.deepEqual(ok(["overview", "get", "request-heatmap"]), {
    id: "request-heatmap", type: "request-heatmap", enabled: true, size: "4:4", variant: "flat", dimension: "provider"
  });
  ok(["overview", "update", "account-balance", "--variant", "ring"]);
  for (const chart of ok(["overview", "list"]).charts) ok(["overview", "remove", chart.id, "--confirm"]);
  assert.deepEqual(ok(["overview", "list"]).charts, []);
  const restored = ok(["overview", "reset-charts", "--confirm"]).result;
  assert.deepEqual(restored.charts, initial.charts);
  assert.equal(restored.widgets[0].variant, "ring");
});
test("overview uses one ordered grid for chart and balance operations and atomic layout edits", () => {
  const { ok, fail, run } = fixture();
  const initial = ok(["overview", "layout"]);
  const { catalog } = ok(["help", "overview", "--json"]);
  const order = result => result.layout.map(item => item.id);
  assert.deepEqual(order(initial), catalog.defaultOrder);
  assert.match(run(["overview", "--help"]).stdout, /miwu-app overview layout/);
  const updated = ok(["overview", "update", "account-balance", "--position", "1", "--size", "2:1"]).result;
  assert.deepEqual(updated.layout[1], { id: "account-balance", size: "2:1" });
  ok(["overview", "disable", "request-heatmap"]);
  const moved = ok(["overview", "move", "route-flow", "1"]).result;
  assert.deepEqual(order(moved).slice(0, 3), ["request-heatmap", "route-flow", "account-balance"]);
  const inserted = ok(["overview", "add", "model-mix", "--position", "3", "--id", "tokens"]).result;
  assert.equal(inserted.layout[3].id, "tokens");
  const current = ok(["overview", "list"]);
  const mixed = order(current).reverse();
  mixed[0] = { id: mixed[0], size: "3:2" };
  fail(["overview", "layout", "[]"], /every/);
  fail(["overview", "layout", JSON.stringify(mixed.map(() => "model-mix"))], /repeated/);
  fail(["overview", "layout", JSON.stringify([{ ...mixed[0], size: "6:1" }, ...mixed.slice(1)])], /size/);
  fail(["overview", "layout", JSON.stringify(mixed), "--revision", "stale"], /changed/);
  fail(["overview", "update", "account-balance", "--position", "-1"], /index/);
  const result = ok(["overview", "layout", "-", "--dry-run"], JSON.stringify(mixed)).result;
  assert.deepEqual(result.layout[0], mixed[0]);
  assert.deepEqual(ok(["overview", "list"]).layout, current.layout);
  ok(["overview", "layout", "-", "--revision", current.configRevision], JSON.stringify(mixed));
  assert.deepEqual(ok(["overview", "list"]).layout, result.layout);
  assert.equal(ok(["overview", "get", "request-heatmap"]).enabled, false);
  for (const name of ["lab", "other"]) ok(["provider", "add", "https://" + name + ".example/v1", "--name", name, "--model", "one"]);
  ok(["overview", "update", "account-balance", "--providers", '["lab","other"]', "--order", '["other","lab"]', "--position", "1"]);
  fail(["overview", "split", "account-balance"], /confirm/);
  const split = ok(["overview", "split", "account-balance", "--confirm"]).result;
  assert.deepEqual(split.widgets.map(item => item.accountProvider), ["other", "lab"]);
  assert.deepEqual(order(split).slice(1, 3), ["account-balance", "account-balance-2"]);
  ok(["overview", "move", "account-balance-2", "3"]);
  const restored = ok(["overview", "reset-charts", "--confirm"]).result;
  assert.equal(restored.layout[1].id, "account-balance");
  assert.equal(restored.layout[3].id, "account-balance-2");
  assert.equal(restored.widgets[1].accountProvider, "lab");
  assert.deepEqual(ok(["overview", "reset", "--confirm"]).result.layout, initial.layout);
});
