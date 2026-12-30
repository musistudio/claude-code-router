import { browserPageMethods } from "@miwu/core/contracts/plugin-browser";
import { GATEWAY_PLUGIN_PERMISSION_IDS, GATEWAY_PLUGIN_SURFACE_IDS } from "@miwu/core/contracts/app";

export const pluginTemplates = ["route", "app", "transform", "browser", "page"];

export function debugExample(template: string, directory: string, id: string) {
  const flags = template === "page" ? ["--mode", "setup"] : template === "browser" ? ["--mode", "browser", "--browser", "fixture"] : template === "app" ? ["--path", "/"] : template === "route" ? ["--path", "/plugins/" + id + "/health"] :
    ["--mode", "transform", "--path", "/v1/messages", "--body", "{}"];
  return ["plugin", "debug", directory, ...flags, "--confirm"];
}

export const pluginUsage = [
  "miwu help plugin develop  (offline walkthrough, also available via plugin docs)",
  "miwu plugin docs [develop|manifest|permissions|wrapper|app|transform|provider|browser|install|debug|sdk|test|pages] [--json]",
  "miwu plugin init <directory> [--id <id>] [--template route|app|transform|browser|page] [--dry-run]",
  "miwu plugin sdk [member-or-type] | miwu plugin sdk --types",
  "miwu plugin test <./directory-or-installed-id> [--file <file-or->] [--name <case>] [--watch] [--timeout <ms>] --confirm",
  "miwu plugin check <./directory-or-installed-id>  (static checks only)",
  "miwu plugin debug <./directory-or-installed-id> [--mode setup|request|transform|browser|connector] [--fixture <JSON>] [--headers <JSON>] [--session-id <id>] [--token-count <n>] [--routed-model <model>] [--browser fixture|<origins-JSON>] [--screenshot <new.png>] [--connector <id>] [--path /path] [--method GET] [--body <JSON>] [--config <JSON>] [--timeout <ms>] [--watch] --confirm",
  "miwu help plugin browser  (Electron SDK, login, permissions, debug and balance connector)",
  "miwu plugin grant-browser <id> --data <JSON> --confirm",
  "miwu plugin login <id> --url <granted-url> --confirm",
  "miwu plugin revoke-browser <id> --confirm",
  "miwu plugin list | marketplace | get <id> | status [id]",
  "miwu plugin versions <id>  (all releases, host compatibility and changelogs)",
  "miwu plugin updates [id]  (refresh metadata only)",
  "miwu plugin upgrade <id> --dry-run  (review, then repeat with --confirm --plan <token>)",
  "miwu plugin upgrade --all --dry-run  (skip pinned versions)",
  "miwu plugin pin|unpin <id> --confirm  (exclude from upgrades or resume)",
  "miwu plugin install <id|id@version|./directory> --dry-run  (review, then repeat with --confirm --plan <token>)",
  "miwu plugin add <id> --data <JSON> --confirm  (manual config, no dependency lookup)",
  "miwu plugin update <id> --data <JSON> --confirm",
  "miwu plugin enable|disable|rollback|remove <id> --confirm",
  "miwu plugin open <id> [app-id]",
  "Use explicit paths such as ./demo, . or an absolute directory. Bare names are IDs.",
  "Debug executes trusted code in a temporary process with OS access. Review source and permissions first.",
  "miwu config schema GatewayPluginConfig",
  "miwu help desktop extensions"
];

const guide = {
  pages: [
    "miwu plugin init ./demo-page --template page",
    "miwu plugin sdk GatewayPluginPage",
    "miwu plugin sdk PluginPageBlock",
    "Use dashboard, data-table, card-grid, settings or master-detail. See examples/plugins/native-pages for all five layouts.",
    "Register static pages in plugin.json with pages permission and apps enabled. No module is needed for static content.",
    "With trusted-code, use ctx.registerPage(page, async ({ actionId, values, row }) => { ... }) in setup. The returned updater replaces this page.",
    "Use unique command IDs within the page. Only declared, enabled commands and form fields are delivered. Never include secrets.",
    "Use the copy, dialog, drawer and popover action types for client-side interactions."
  ],
  develop: [
    "Develop a local plugin without installing it or starting a gateway",
    "miwu plugin init ./hello --template route",
    "miwu plugin check ./hello",
    "Review plugin.json, plugin.test.json, the entry and any imports. Debug runs trusted code with your OS privileges.",
    "miwu plugin sdk registerGatewayRoute",
    "miwu plugin test ./hello --confirm",
    "miwu plugin debug ./hello --mode setup --confirm",
    "miwu plugin debug ./hello --path /plugins/hello/health --config '{\"message\":\"test\"}' --confirm",
    "Expect state loaded, response.status 200 and response.body.message test. Inspect logs, edit the entry and repeat.",
    "miwu plugin install ./hello --dry-run",
    "Review every dependency and permission. The local entry stays in place. Saving to a running gateway can execute code.",
    "miwu plugin install ./hello --confirm",
    "miwu plugin update hello --data '{\"config\":{\"message\":\"live\"}}' --confirm",
    "miwu plugin status hello",
    "Use gateway status first. For a stopped gateway see help gateway. To reload edited files on a running gateway, gateway restart interrupts all active routes.",
    "miwu plugin disable hello --confirm",
    "miwu plugin remove hello --confirm",
    "For application pages and request transforms, choose the corresponding template and follow its guide.",
    ...["manifest", "permissions", "wrapper", "app", "transform", "provider", "browser", "install", "debug"].map(topic => "miwu help plugin " + topic)
  ],
  manifest: [
    "Use a new or empty directory. init creates plugin.json, plugin.test.json, a runnable entry and README.md. --dry-run writes nothing.",
    "Example plugin.json for the route template",
    '{"id":"hello","name":"Hello","version":"1.0.0","module":"./index.cjs","permissions":["trusted-code","gateway-routes"],"surfaces":{"gateway":true,"apps":false,"provider":false}}',
    "Use a unique lowercase id with letters, digits, dots, underscores or hyphens. module points to a local .js, .cjs or .mjs file in the project.",
    "Use SemVer version labels and optional engines.miwu ranges such as ^4.0.0. Publish a full marketplace record with a new version, digest and changelog per release.",
    "Omit runtime for wrappers. For a standalone application set runtime to application-v1 and use a bundled entry.",
    "Use dependencies as an array of miwu plugin IDs for wrappers. Install resolves these separately from npm packages. Bundle or install JavaScript packages yourself.",
    "Discovery order is plugin.json, miwu-plugin.json, .miwu-plugin/plugin.json, .codex-plugin/plugin.json, then package.json miwu.module, miwuPlugin.module or main.",
    "Without metadata only, the loader can infer index or plugin with a JavaScript extension. Declare permissions explicitly for execution.",
    "miwu plugin check ./hello",
    "Check inspects metadata, entry syntax and declared permissions without importing the module. For installed pins it verifies the digest. Debug checks imports and runtime registrations.",
    "miwu help plugin permissions"
  ],
  permissions: [
    "surfaces is a boolean object with keys " + GATEWAY_PLUGIN_SURFACE_IDS.join(", ") + ". Explicitly disable unused surfaces.",
    "permissions is an array. Valid names are " + GATEWAY_PLUGIN_PERMISSION_IDS.join(", ") + ".",
    "trusted-code permits JavaScript loading. Wrapper code runs in the host with user privileges. miwu permissions only gate miwu APIs.",
    "The apps surface supports native sidebar pages with the pages permission and browser apps with the apps permission.",
    "The gateway surface needs gateway-routes for registerGatewayRoute, gateway-request-transforms for registerGatewayRequestTransform and http-backends for registerHttpBackend.",
    "gateway also accepts core-gateway-config for returned coreGateway.config, core-gateway-plugins for registerCoreGatewayPlugin and virtual-model-profiles for registerCoreGatewayVirtualModelProfile.",
    "provider uses provider-account-connectors for registerProviderAccountConnector and core-provider-plugins for registerCoreGatewayProviderPlugin.",
    "browser enables the Desktop SDK only after a separate site grant. See help plugin browser.",
    "sqlite-store enables openSqliteStore. application-v1 has a narrower permission set. See help plugin app.",
    "miwu plugin update hello --data '{\"permissions\":[\"trusted-code\",\"gateway-routes\"],\"surfaces\":{\"gateway\":true}}' --dry-run",
    "Review the entire permissions array before repeating with --confirm."
  ],
  wrapper: [
    "miwu plugin init ./hello --template route",
    "Export a function or an object with async setup(ctx) or activate(ctx). CommonJS module.exports and ESM default exports work.",
    "Use ctx.pluginId, ctx.pluginConfig, ctx.permissions, ctx.paths.pluginDataDir and ctx.logger.debug/info/warn/error. Never log ctx.config or credentials.",
    "Minimal index.cjs",
    'module.exports = { setup(ctx) { ctx.registerGatewayRoute({ id: "health", method: "GET", path: "/plugins/hello/health", auth: "gateway", handler(req, res, h) { h.sendJson(res, 200, { ok: true }) } }) } }',
    "Routes accept method or methods and path or pathPrefix. The handler receives Node request, response and helpers. Await h.readJson(req) or h.readBody(req) once. The default gateway auth requires a configured miwu key when enabled.",
    "For a local backend await ctx.registerHttpBackend({ id, handler }) and use its url with ctx.registerApp({ id, name, url }). Use an ephemeral port.",
    "For persistence await ctx.openSqliteStore({ filename: 'data.sqlite' }), call store.exec(sql, params) and store.persist().",
    "Use ctx.registerProviderAccountConnector({ id, async resolve({ provider, connector, fetchProviderAccountJson, now }) { return [] } }) for provider meters.",
    'Use ctx.registerPage({ id: "main", name: "Status", metrics: [{ label: "Calls", value: 0 }] }) to contribute a workspace page. The returned function replaces its data using the same id.',
    "Declare static pages in plugin.json under pages for offline use. Use miwu plugin sdk GatewayPluginPage for supported fields. Never include secrets in page data.",
    "setup may also return { apps, pages, gatewayRoutes, gatewayRequestTransforms, providerAccountConnectors, coreGateway, onStop }. Export stop({ reason }) to release your resources on stop, reload or disabled.",
    "miwu help plugin permissions",
    "miwu help plugin debug"
  ],
  app: [
    "miwu plugin init ./my-app --template app",
    "application-v1 uses a standalone module with no miwu dependencies. Enable the apps surface and grant trusted-code, apps and http-backends. Optional permissions include sqlite-store, browser and pages for static contributions. See help plugin browser.",
    'export default async function handle({ path, method, body }, { app, storage, gateway }) { return { type: "json", body: JSON.stringify({ id: app.id, path }) } }',
    "GET, HEAD and POST are supported. body is a string. Return a string body with type html, text or json. Use relative URLs for assets and forms.",
    "With sqlite-store use await storage.set(key, string) and await storage.get(key). Debug data is temporary.",
    "miwu plugin check ./my-app",
    "miwu plugin debug ./my-app --path / --confirm",
    "miwu plugin install ./my-app --dry-run",
    "miwu plugin install ./my-app --confirm",
    "miwu plugin open my-app",
    "Only installed apps with an explicit grant can call await gateway.chat(model, [{role:'user',content:'Hello'}]). Use IDs from key list and selectors from model list. Review, then repeat with --confirm.",
    'miwu plugin update my-app --data \'{"applicationGrant":{"keyId":"<key-id>","models":["provider/model"]}}\' --dry-run'
  ],
  transform: [
    "miwu plugin init ./tagger --template transform",
    "Enable gateway with trusted-code and gateway-request-transforms. In setup call ctx.registerGatewayRequestTransform({ id, transform(input, ctx) { ... } }).",
    "Inspect input.method, path, url, headers, body, requestId and optional routedModel. Return undefined for unrelated requests. Return { body, headers, responseHeaders, routedModel } to change selected fields.",
    "Preserve other body fields with object spread. Use null in a header patch to delete a header.",
    "miwu plugin debug ./tagger --mode transform --path /v1/messages --body '{\"model\":\"demo\"}' --confirm",
    "Inspect transform.applied and transform.body.metadata.source. This simulates a request without contacting an upstream model.",
    "For declarative provider hooks see help plugin provider. Native core execution needs a running gateway."
  ],
  browser: [
    "Build a Desktop browser balance connector. Run miwu Desktop first. The bundled CLI works without Node on PATH.",
    "miwu plugin init ./demo-browser --template browser",
    "miwu plugin check ./demo-browser",
    "Review plugin.json and index.cjs before executing. Keep permissions trusted-code, provider-account-connectors, browser and the provider surface enabled.",
    "miwu plugin debug ./demo-browser --mode browser --browser fixture --screenshot ./demo.png --confirm",
    "Expect meters[0].remaining 42.5, unit USD and browser.network. The loopback fixture sets ctx.pluginConfig.url and provides #balance, #unit, #query, #refresh and #result.",
    "Browser mode calls a wrapper's connector.resolve with a synthetic provider. --connector defaults to balance. --body supplies connector.options and --config supplies ctx.pluginConfig.",
    "miwu plugin debug ./demo-browser --mode browser --browser '[\"https://example.org\"]' --body '{\"url\":\"https://example.org/account\"}' --timeout 30000 --confirm",
    "Replace the URL and adapt the two selectors to the target site first. --browser also works in setup, request and transform. For application-v1 use request mode and supply the URL in the request. During --browser fixture, browser.open({url:'fixture'}) resolves to the loopback page in all runtimes.",
    "Debug always uses temporary pages, even for installed plugins. No shared login. Network metadata is enabled. --screenshot enables PNG capture and saves the first closing or remaining page to a NEW file. Protect screenshots and plugin logs.",
    "Wrappers use ctx.browser. Connectors receive request.browser. An application-v1 handler receives { browser } in its second argument. Check browser.available for an active Desktop host and grant.",
    "const page = await browser.open({ url, session: 'plugin', background: true, timeoutMs: 15000 })",
    "try { await page.waitForSelector('#balance'); return await page.read({ balance: '#balance', unit: '#unit' }) } finally { await page.close() }",
    "Sessions are plugin (persistent per plugin and entry), temporary (fresh per page) or shared (built-in browser login, requires shared:true). background:false shows the window. Up to four pages per host. Await calls in order.",
    "await page.goto(url) loads an allowed URL. await page.url() returns origin and path. await page.waitForSelector(css, timeoutMs?) waits for presence. Timeouts are 100–60000 ms.",
    "await page.text(css) reads trimmed text. await page.read({name:css}) reads 1–32 fields. Each field is limited to 16384 characters. Use top-level document CSS selectors.",
    "await page.fill('#query','hello'); await page.click('#refresh'); await page.text('#result'). Password, file, hidden and one-time code inputs are restricted.",
    "await page.login({url, timeoutMs:120000}) shows the window for manual sign-in. Check the site in the title bar and select Finish sign-in to continue. Esc cancels. Both options are optional. Maximum 300000 ms, subject to the caller's own timeout. Use this in a user-initiated flow.",
    "await page.screenshot() returns base64 PNG up to 4 MiB. await page.network() drains up to 100 request metadata records (origin, method, type, status or blocked). No headers, cookies, bodies or arbitrary page scripts in this API.",
    "miwu plugin install ./demo-browser --dry-run",
    "miwu plugin install ./demo-browser --confirm",
    "miwu plugin grant-browser demo-browser --data '{\"origins\":[\"https://example.org\"],\"shared\":false,\"screenshots\":false,\"network\":false}' --confirm",
    "Grant replaces all sites and flags. Use 1–32 exact HTTPS origins or HTTP loopback origins. Include needed redirects and assets. No credentials, paths or wildcards. Optional flags default to false. Shared access can act as the signed-in user.",
    "Only grant trusted plugins. These controls govern SDK calls. Trusted plugin code runs with OS access. A manifest cannot supply its own grant. Desktop Plugin Settings can edit or clear sites.",
    "miwu plugin status demo-browser",
    "Start the gateway in Desktop if necessary. Check for state loaded and browser true. Offline and standalone Node runtimes have no Electron host.",
    "For optional manual sign-in, use a login URL on an allowed origin without credentials. Only the user should enter login details. The command waits up to 120 seconds for the user to select Finish sign-in, press Ctrl+Enter (Cmd+Enter on macOS) or close the window. Esc cancels. Completion confirms handoff only. Verify with a balance refresh.",
    "miwu plugin login demo-browser --url https://example.org/login --confirm",
    "miwu provider list",
    "miwu balance add lab --data '{\"type\":\"plugin\",\"id\":\"web\",\"pluginId\":\"demo-browser\",\"connectorId\":\"balance\",\"options\":{\"url\":\"https://example.org/account\"}}' --show both --confirm",
    "miwu balance refresh lab",
    "The template accepts options.session. Use plugin for the private login above, shared only after a separate shared grant, or temporary for a clean session on each refresh.",
    "Replace lab with an enabled provider. Use --dry-run instead of --confirm to preview edits. Recheck grants after reinstall, release change or rollback.",
    "miwu plugin revoke-browser demo-browser --confirm",
    "Revocation removes access. Persistent site data remains in its browser partition."
  ],
  provider: [
    "Use provider list to choose an exact provider name. This example adds a header only to requests for the provider named lab.",
    "miwu provider list",
    "miwu plugin init ./lab-hook",
    "Replace plugin.json and index.cjs with the following two files. Use a test provider and keep credentials out of the source.",
    '{"id":"lab-hook","module":"./index.cjs","surfaces":{"provider":true,"gateway":false,"apps":false},"permissions":["trusted-code","core-provider-plugins"]}',
    'module.exports = ctx => ctx.registerCoreGatewayProviderPlugin({ key: ctx.pluginId, providerName: "lab", enabled: true, request: { headers: { "x-lab-client": "demo" } } })',
    "miwu plugin check ./lab-hook",
    "miwu plugin debug ./lab-hook --mode setup --confirm",
    "Expect coreProviderPlugins to equal 1. Setup verifies registration only. Inspect a request at your test upstream after installation to verify native gateway execution.",
    "miwu plugin install ./lab-hook --dry-run",
    "miwu help plugin install",
    "For a declarative configuration without a module, use plugin add with coreGateway.providerPlugins and the core-provider-plugins permission. Inspect the saved schema via help plugin add --json."
  ],
  install: [
    "miwu plugin marketplace",
    "miwu plugin versions <id>",
    "miwu plugin install <id>@<version> --dry-run",
    "miwu plugin updates",
    "miwu plugin upgrade --all --dry-run",
    "miwu plugin upgrade --all --confirm --plan <token-from-preview>",
    "Updates use compatible stable SemVer releases. Choose a preview or downgrade with id@version. Pinning skips upgrades until unpinned.",
    "miwu plugin install ./hello --dry-run",
    "Review result, warnings, permissions, surfaces, source paths and dependency releases. Market discovery can download to the cache. Local installs reference the files in place.",
    "miwu plugin install ./hello --confirm",
    "miwu plugin get hello",
    "miwu plugin status hello",
    "status compares saved enabled with runtime state and lists registrations. not-loaded means the current owner has no registration. For failed use plugin debug. For unavailable check desktop-only requirements.",
    "miwu gateway status",
    "miwu gateway restart",
    "Restart only when appropriate. This restarts the whole gateway, interrupts traffic and can synchronize agent files. Recheck plugin status.",
    "Repeat install for the same local entry and runtime after manifest changes. It preserves config and enabled state, refreshes permissions and clears applicationGrant. Local code changes need a gateway restart.",
    "Market upgrades with the same ID retain one previous pinned release for plugin rollback <id> --confirm. plugin remove <id> --confirm removes configuration and leaves the project files intact."
  ],
  sdk: [
    "miwu plugin sdk",
    "miwu plugin sdk registerGatewayRequestTransform",
    "miwu plugin sdk GatewayPluginRequestTransformInput",
    "miwu plugin sdk --types > miwu.d.ts",
    "Use the JSON index to discover members, surfaces and permissions. Query any type by name for direct dependencies.",
    "For type checking install @types/node and import type { Plugin, ApplicationHandler } from './miwu'."
  ],
  test: [
    "miwu plugin test ./hello --confirm",
    "miwu plugin test ./hello --name 'route smoke' --watch --confirm",
    "miwu describe plugin test",
    "Read plugin.test.json in the project or pass --file <path> or --file - for stdin. Review code before --confirm. The worker has OS and network access.",
    'Example: {"tests":[{"name":"status","request":{"path":"/plugins/hello/health"},"expect":{"status":200,"body":{"ok":true}}}]}',
    "Each named test gets a fresh worker, temporary storage, optional config and one timeout. Use steps: [{request,expect},...] instead of a single request and expect to share state.",
    "Objects match recursively by subset. Arrays match length and order. Assert status explicitly for HTTP errors. logsContain checks the entire case.",
    "Use mode transform with headers, body, sessionId, tokenCount and routedModel. Use mode connector with fixture as the synthetic fetchProviderAccountJson result. Browser tests use the Desktop fixture.",
    "Assertion failures return a report on stdout and exit 1. In watch mode read ok on each NDJSON report. Syntax or suite errors go to stderr."
  ],
  debug: [
    "miwu describe plugin debug",
    "miwu plugin debug ./tagger --mode transform --headers '{}' --token-count 500 --session-id demo --routed-model lab/one --confirm",
    "miwu plugin debug ./meter --mode connector --connector balance --fixture '{}' --confirm",
    "miwu plugin check ./hello",
    "miwu plugin debug ./hello --mode setup --confirm",
    "miwu plugin debug ./hello --path /plugins/hello/health --config '{\"message\":\"test\"}' --confirm",
    "miwu plugin debug ./hello --path /plugins/hello/health --watch --confirm",
    "--watch runs immediately and repeats in a fresh worker after edits under the project or installed module directory. Skips .git and node_modules. Ctrl+C stops watching.",
    "Watch writes one JSON result per line and keeps watching after errors on stderr. Use --screenshot only for single runs.",
    "miwu plugin debug <installed-id> --path /echo --method POST --body @request.json --timeout 5000 --confirm",
    "miwu plugin debug ./tagger --mode transform --body '{\"model\":\"demo\"}' --confirm",
    "See help plugin browser for --browser fixture, --mode browser, --connector and --screenshot.",
    "Defaults to setup for wrappers, request with --path, and GET / for application-v1. A body or transform defaults to POST. Methods are GET, HEAD, POST, PUT, PATCH, DELETE and OPTIONS. Apps allow GET, HEAD and POST.",
    "Use inline JSON, @file or - for --body and wrapper --config. Only one may use stdin. No stored config, real grants or provider keys are injected. A disabled target is exercised on its own.",
    "The worker runs trusted code with temporary miwu storage. It has OS and network access. Use synthetic data. Custom messages and logs may contain private content.",
    "Request mode tests the registered handler directly over loopback, bypassing live gateway auth and upstream routing. Use a local path. Redirects are not followed. Response limit 64 KiB.",
    "Inspect state, apps, pages, routes, transforms, logs, response or transform. A nonzero exit reports setup, handler, stop, HTTP 4xx/5xx or timeout errors on stderr. --timeout is 100 to 60000 ms, default 10000.",
    "For missing routes run --mode setup and compare path and methods. For missing permissions see help plugin permissions. Repeat debug after edits. To check a live installation use plugin status <id>."
  ]
};

export function pluginGuide(topic: string | undefined) {
  const key = topic === "grant-browser" || topic === "revoke-browser" || topic === "login" ? "browser" :
    topic === "init" || topic === "docs" ? "develop" : topic === "check" ? "manifest" :
    topic === "status" ? "install" : topic;
  return key && Object.hasOwn(guide, key) ? guide[key as keyof typeof guide] : undefined;
}

export function pluginReference() {
  return {
    topics: Object.keys(guide), permissions: GATEWAY_PLUGIN_PERMISSION_IDS, surfaces: GATEWAY_PLUGIN_SURFACE_IDS,
    browser: { requiresDesktop: true, sessions: ["plugin", "temporary", "shared"], pageMethods: browserPageMethods,
      grant: ["plugin", "grant-browser", "demo-browser", "--data", JSON.stringify({ origins: ["https://example.org"] }), "--confirm"],
      login: ["plugin", "login", "demo-browser", "--url", "https://example.org/login", "--confirm"],
      revoke: ["plugin", "revoke-browser", "demo-browser", "--confirm"] },
    templates: pluginTemplates.map(template => {
      const id = "demo-" + template;
      const directory = "./" + id;
      return {
        template,
        init: ["plugin", "init", directory, "--template", template],
        check: ["plugin", "check", directory],
        debug: debugExample(template, directory, id),
        test: ["plugin", "test", directory, "--confirm"],
        preview: ["plugin", "install", directory, "--dry-run"],
        install: ["plugin", "install", directory, "--confirm"],
        status: ["plugin", "status", id]
      };
    })
  };
}
