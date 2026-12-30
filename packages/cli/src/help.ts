import path from "node:path";
import { cliCommandGroups, isManagementMethod, managementActions } from "@miwu/core/contracts/management";
import { PROFILE_AGENT_LABELS } from "@miwu/core/contracts/app";
import { describeInput } from "./inputs";
import { cloudHelp } from "./cloud-command";
import { recipeHelp } from "./recipe-command";
import { addProviderUsage, protocols } from "./provider-command";
import { actionDocs, features, taskGuide, tasks, type Topic } from "./desktop-guide";
import { botGatewayPlatformSpecs } from "@miwu/core/agents/bot-gateway/platforms";
import { pluginGuide, pluginReference, pluginUsage } from "./plugin-guide";
import { balanceUsage, overviewUsage, trayUsage } from "./panel-guide";
import { panelCatalog } from "./panel-command";

export function cliCommandName() {
  const name = process.env.MIWU_CLI_COMMAND_NAME?.trim();
  if (name && /^[A-Za-z0-9._-]+$/.test(name)) return name;
  return "miwu";
}

const basics = [
  "Use help <group> [action] or <group> --help. Add --json to help for a machine-readable catalog.",
  "Start with help desktop for a task index. Use help desktop <topic> for steps, settings and actions. Use help rpc <method> for an example and argument schemas.",
  "Management commands print JSON to stdout. With --json, read errors from the last line of stderr after any runtime warnings. Exit 0 success, nonzero failure.",
  "Supply JSON inline, @file.json or - (stdin). Use stdin for secrets. Output masks known credential fields unless --show-secrets is explicit. Logs and custom fields may contain private content.",
  "Substitute example IDs and paths. Pass argv as separate arguments after executable. On Windows prefer - or @file for JSON. Review confirmed operations before running.",
  "Use --dry-run on saved configuration edits first. Pass --revision <configRevision> from config get to reject stale writes (keys use a separate check).",
  "Object patches merge recursively, arrays replace. Re-read after saving. Use IDs for ambiguous names.",
  "Writes use the running desktop, then the CLI service, otherwise local storage. Use agent apply --confirm to write agent files.",
  "Starting the gateway, opening an agent or saving keys in a running instance may also synchronize agent files.",
  "Desktop installs miwu-app on first launch. In Settings → General copy the full command for AI shells without PATH."
];
const workflow = [
  "miwu provider list",
  "miwu provider add --url https://api.example.org/v1 --name lab --model first --stdin",
  "miwu model add lab second",
  "miwu agent add codex --name review --model lab/second --dry-run",
  "miwu agent add codex --name review --model lab/second",
  "miwu agent get review",
  "miwu gateway status"
];
const serviceUsage = "[--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]";
const providerNotes = [
  "Separate model IDs with commas. Default protocol is OpenAI Chat for a custom URL.",
  "Protocols: " + protocols.join(", "),
  "Use --stdin after a URL or preset for one API key, or alone for pasted configuration. --for binds the first model.",
  "A duplicate provider name gets a numeric suffix. Use the returned name in selectors."
];

const rpcCallUsage = [
  "miwu rpc call <method> [JSON-array] [--confirm] [--show-secrets]",
  "Arguments are positional. Supply [] for no arguments. A trailing ? marks an optional argument."
];

const rpcRuntimeNotes = [
  "local works offline, runtime needs Desktop or a running service, desktop requires the open desktop app.",
  "Logs, traces and backups may contain private content. Browser sign-in and native file dialogs can require interaction."
];

const groups = {
  doctor: ["miwu doctor [--json]", "Inspect runtime, config revision, gateway readiness, plugin states and available capabilities. Offline is valid for development."],
  describe: ["miwu describe [group] [action]", "miwu describe rpc <method>", "List structured command specs, arguments and effects. For other commands use help <group> [action] --json."],
  batch: [
    "miwu batch @plan.json --dry-run",
    "miwu batch @plan.json --plan <planId> --confirm",
    'Example: {"steps":[["provider","add","--name","lab","--url","https://example.org/v1","--model","a"],["model","add","lab","b"]]}',
    "Use inline JSON, @file or stdin (-). Each step is an argv array with inline values. See describe batch for allowed edits.",
    "Preview is the default. Review all steps. Apply saves once, may restart the gateway and replaces the single recipe undo checkpoint. Generated IDs may change. Use returned rollback argv before another edit."
  ],
  wait: ["miwu wait gateway [--ready|--state running|stopped|starting|error|offline]", "miwu wait plugin <id> [--state loaded|disabled|starting|failed|unavailable]",
    "Defaults to running or loaded. Use --timeout 30000 and --interval 500 (ms)."],
  logs: ["miwu logs list [--page 1] [--limit 20]", "miwu logs tail [--after <id>] [--limit 1] [--timeout 30000] [--interval 500]",
    "Filter by --provider, --model, --query or --status all|success|error. Tail emits NDJSON for new rows. Resume from the last id. A timeout returns a nonzero exit with cursor."],
  request: ["miwu request --key-id <id> --model <selector> --prompt <text> [--trace] --confirm",
    "miwu request --key-id <id> --body - [--path /v1/messages] [--timeout 30000] --confirm",
    "Sends one potentially billable non-streaming POST to the running local gateway. Default /v1/chat/completions. See key list. Trace adds a correlation header and may be unavailable if logs are sampled."],
  overview: overviewUsage,
  tray: trayUsage,
  balance: balanceUsage,
  desktop: [
    "miwu help desktop <topic> [--json]",
    ...Object.entries(tasks).map(([name, task]) => name.padEnd(14) + task.title),
    "For individual action examples see help rpc <method>. For field definitions see config schema <Type>.",
    "Use gateway status to identify the active owner. Desktop-only actions require a running desktop."
  ],
  provider: [
    "miwu provider list | presets | local",
    "miwu help balance  (enable presets, test and add account queries, display in overview and tray)",
    "miwu provider get <name-or-id>",
    "miwu provider " + addProviderUsage,
    "miwu provider import-curl [curl snippet] [--for <agent>]  (pipe the snippet to avoid shell history)",
    "miwu provider import-local <candidate-id> [--name <name>]",
    "miwu provider import <JSON> [--name <name>]  (ProviderDeepLinkPayload or a manifest result with provider)",
    "miwu provider manifest <https-url> [--name <name>] --confirm  (inspect with --dry-run first, keys are never fetched)",
    'miwu provider import \'{"name":"lab","baseUrl":"https://api.example.org/v1","models":["first"]}\' --dry-run',
    "miwu provider oauth openrouter [--name <name>] [--model <ids>] --confirm  (interactive login and save)",
    "miwu provider update <name-or-id> --data <JSON>",
    "miwu provider probe <name-or-id> [--mode models|protocols|connectivity]",
    "miwu provider refresh <name-or-id>  (fetch and merge new models without removing existing IDs)",
    "miwu provider references <name-or-id>  (targets, locations and replacement choices)",
    "miwu provider enable <name-or-id>",
    "miwu provider disable|remove <name-or-id> [--replace <JSON>] --confirm",
    'miwu provider disable lab --replace \'{"lab/first":"backup/first"}\' --dry-run',
    'miwu provider update lab --data \'{"name":"renamed"}\' --dry-run  (also rewrites stored model selectors)',
    "To rotate one upstream credential without reading others, set Providers.<index>.credentials.<index>.api_key using config set <path> - --revision <revision>.",
    ...providerNotes,
    "Use config schema GatewayProviderConfig for patch fields. Probe contacts the upstream with saved credentials.",
    "miwu provider update lab --data '{\"autoFetchModels\":true}'"
  ],
  model: [
    "miwu model list [provider]  (all enabled selectors, or one provider's model details)",
    "miwu model get <provider> <id>",
    "miwu model add|update <provider> <id> [--display-name <name>] [--description <text>] [--data <JSON>]",
    "miwu model remove <provider> <id> [--replace <provider/model>] --confirm",
    "Use raw model IDs here, including any internal slash. Agent selectors are provider/model.",
    "Use config schema ProviderModelMetadata for --data fields.",
    "miwu model add lab second --data '{\"contextWindow\":128000,\"capabilities\":{\"imageInput\":true}}'"
  ],
  agent: [
    "miwu agent types | list | status",
    "Launch managed clients with agent open. miwu starts the gateway and applies the profile. Some clients ask for approval.",
    "miwu agent get <profile-name-or-id>",
    "miwu agent files <profile-name-or-id>  (preview global paths or isolated client directory)",
    "miwu agent command <profile-name-or-id> [cli|app] --confirm  (prepare launcher files and print launch command)",
    "miwu agent add <kind> --name <name> [--model <provider/model>] [--surface auto|cli|app] [--scope miwu|global|custom] [--enabled true|false] [--data <JSON>]",
    "miwu agent update <profile-name-or-id> [same options as add]",
    "miwu agent remove <profile-name-or-id> --confirm",
    "miwu agent apply --confirm  (writes enabled agent files, including global settings)",
    "miwu agent recover <profile-name-or-id> --confirm  (restore a global takeover)",
    "miwu agent open|stop <profile-name-or-id> [cli|app]  (stop requires --confirm)",
    "Alias: profile. New profiles default to enabled, scope miwu, surface auto. Global scope can disable an existing global profile.",
    "Kinds: " + Object.keys(PROFILE_AGENT_LABELS).join(", "),
    "Use config schema ProfileConfig for --data fields, including env, routing, availableModels and per-agent options.",
    "miwu agent update default-claude-code --model lab/first --data '{\"sonnetModel\":\"lab/second\"}'"
  ],
  rule: [
    "miwu rule list | get <name-or-id>",
    "miwu rule add <id> --data <JSON>  (defaults to enabled model-prefix rule)",
    "miwu rule update <name-or-id> --data <JSON>",
    "miwu rule move <name-or-id> <zero-based-index>",
    "miwu rule remove <name-or-id> --confirm",
    "Append --agent <name-or-id> to any rule command to manage profile routing. Use config schema RouterRule for fields.",
    'miwu rule add summarize --data \'{"pattern":"summary-","target":"lab/first"}\' --dry-run',
    'miwu rule add match --data \'{"type":"condition","condition":{"left":"request.body.model","operator":"==","right":"demo"},"target":"lab/first"}\' --agent Review --dry-run',
    "Use help desktop routing for scripts, fallback, recipes and request simulation."
  ],
  mcp: [
    "miwu mcp list | get <name> | tools <name>  (tools connects to the server or executes its configured command)",
    "miwu mcp add|update <name> --data <JSON>",
    "miwu mcp remove <name> --confirm",
    "Use config schema GatewayMcpServerConfig. Set mode to direct, deferred (requires toolHub.enabled) or fusion. Writes merge shared servers into agent.mcpServers and clear the legacy toolHub.mcpServers list.",
    'miwu mcp add local --data \'{"command":"my-mcp","args":[]}\' --dry-run',
    'miwu mcp add remote --data \'{"transport":"streamable-http","url":"https://example.org/mcp","apiKeyEnv":"MCP_TOKEN"}\' --dry-run'
  ],
  bot: [
    "miwu bot platforms  (auth types, fields, required flags)",
    "miwu bot list | get <name-or-id>",
    "miwu bot add <platform> --name <name> [--auth <type>] [--fields <JSON>] [--data <JSON>]",
    "miwu bot update <name-or-id> [--name <name>] [--auth <type>] [--fields <JSON>] [--data <JSON>]",
    "miwu bot remove <name-or-id> --confirm  (also unbinds profiles)",
    "miwu bot login <name-or-id>  (Weixin QR, opens a desktop window. For a headless service use --show-secrets privately for the URL.)",
    "miwu bot wait|cancel <sessionId>  (repeat wait until confirmed. Confirmation saves integration settings.)",
    "Use --fields - with an object of auth field names and string values. Use config schema BotGatewayRuntimeConfig for --data.",
    "miwu bot add telegram --name alerts --fields - --dry-run",
    'miwu agent update Review --surface app --data \'{"botConfigId":"<id-from-bot-list>"}\'',
    "Bot execution requires an app surface and a build with bots enabled. See help desktop bots."
  ],
  plugin: pluginUsage,
  fusion: [
    "miwu fusion list | get <id>",
    "miwu fusion add <id> --model <provider/model> [--vision <selector>] [--search <engine>] [--image <selector>] [--video <selector>] [--data <JSON>]",
    "Select at least one tool flag or provide tools in --data. Defaults to fixed base, alias Fusion/<id> and tool_loop.",
    "miwu fusion add research --model lab/first --vision lab/second --search browser --dry-run",
    "miwu fusion add studio --model lab/first --image lab/image --video lab/video --dry-run",
    "For --search use browser, brave, bing, google_cse, serper, serpapi, serply, tavily or exa. Pipe metadata.fusionWebSearch.env in --data -.",
    "miwu fusion update <id> --data <JSON>",
    "miwu fusion remove <id> --confirm  (restore fixed base references)",
    "Use config schema VirtualModelProfileConfig. tools[].name must match the mounted tool, with visibility internal or client.",
    "Use metadata.fusionVision, fusionWebSearch, fusionMedia or fusionTool. See config schema VirtualModelFusionVisionConfig, VirtualModelFusionWebSearchConfig, VirtualModelFusionMediaConfig or VirtualModelFusionCustomToolConfig.",
    'miwu fusion add research --model lab/first --data \'{"tools":[{"name":"research_web_search","visibility":"internal"}],"metadata":{"fusionWebSearch":{"toolName":"research_web_search","provider":"browser"}},"execution":{"matchWebSearch":true}}\' --dry-run',
    'miwu fusion add custom --model lab/first --data \'{"tools":[{"name":"lookup","visibility":"internal"}],"metadata":{"fusionTool":{"mcpServerName":"local"}}}\' --dry-run',
    "Use mcp tools <name> to discover custom tools. For vision set execution.matchMultimodal and include modelSelector and toolName in fusionVision.",
    "For media set imageModelSelector or videoModelSelector in fusionMedia and match tool names to the configured generation, edit and job tools."
  ],
  key: [
    "miwu key list | get <name-or-id>",
    "miwu key add --name <name> [--stdin] [--data <JSON>] [--show-secrets]",
    "miwu key update <name-or-id> [--name <name>] [--stdin] [--clear limits,expiresAt] [--data <JSON>]",
    "miwu key remove <name-or-id> --confirm",
    "Gateway client keys are separate from upstream credentials. Add generates a key unless --stdin supplies it.",
    "Use config schema ApiKeyConfig for limits and expiresAt. Removing the last key generates a new local key.",
    "miwu key add --name build --data '{\"limits\":{\"rpm\":30}}'"
  ],
  config: [
    "miwu config get [path]  (case-sensitive dot path, array indexes start at 0)",
    "miwu config schema [Type]  (JSON Schema for AppConfig or a named type)",
    "miwu config patch <JSON>  (merge an object into AppConfig)",
    "miwu config set|append <path> <JSON>  (replace a field or append one array element)",
    "miwu config unset <path> --confirm  (remove an optional field or array element)",
    "Use key for APIKEYS. Set theme separately. Set PORT or HOST to synchronize gateway and routerEndpoint.",
    "Use --revision <configRevision> on edits to reject stale changes. Use --dry-run before editing arrays.",
    "miwu config patch '{\"observability\":{\"requestLogs\":true}}' --dry-run",
    "miwu config set Router.fallback.retryCount 2",
    "miwu config append agent.mcpServers '{\"name\":\"local\",\"transport\":\"stdio\",\"command\":\"my-mcp\",\"args\":[],\"env\":{},\"stdioMessageMode\":\"newline-json\",\"protocolVersion\":\"2025-03-26\",\"startupTimeoutMs\":10000,\"requestTimeoutMs\":60000}'",
    ...recipeHelp.split("\n").filter(line => line.startsWith("miwu config"))
  ],
  gateway: [
    "miwu gateway status | start | restart | stop --confirm",
    "While running, check profileConnections for each profile's configuration result and latest authenticated request since startup.",
    "Control the gateway owned by the running desktop or service. Use miwu start to start a standalone service."
  ],
  rpc: [
    "miwu rpc list",
    "miwu rpc describe <method>  (argument types, JSON schemas, runtime and confirmation requirements)",
    ...rpcCallUsage,
    "resolveDiscoveredProvider takes [id,url,preview]. selectPluginDirectory takes [absolutePath].",
    "browserNavigate takes [url,tabId?], browserNewTab takes [url?]. Select, close, reload and history actions use a tab ID.",
    ...rpcRuntimeNotes,
    "miwu rpc call getUsageStats '[\"24h\"]'",
    "miwu rpc call getRequestLogs '[{\"page\":1,\"pageSize\":10}]'",
    "miwu rpc call listMcpServerTools '[\"local\"]'"
  ],
  account: [
    "miwu account list [--json]",
    "miwu account add <claude|codex> [label]   Sign in to an isolated account",
    "miwu account switch-auth <claude|codex> <id> [--confirm]   Replace only native file credentials",
    "miwu account use <claude|codex> <id>      Select for future direct launches",
    "miwu account reset <claude|codex>         Follow the system client configuration",
    "miwu account run <claude|codex> [--account <id> | --pool] [-- <native args>]",
    "miwu account groups",
    "miwu account bind <codex|pi> <group> | miwu account unbind <codex|pi>",
    "miwu account run codex --pool [--group <name-or-id>] [-- <native args>]",
    "miwu account run pi --pool [--group <name-or-id>] --model <id> [-- <native args>]",
    "  --pool requires a bound proxy. Automatic switches stay in the session. Group members may receive history and tool results.",
    "  Claude pool sessions defer automatic switches until exit. Confirmed manual switches restart interactive Claude sessions.",
    "miwu account check <claude|codex> [system|<id>]   Check routing overrides",
    "miwu account login <claude|codex> [--confirm]   Replace the system login. Codex may revoke the old login first.",
    "miwu account workspaces codex    List workspaces for the active system login",
    "miwu account workspace codex <workspace-id> [--confirm]    May stop loaded threads",
    "miwu account shell [status|init|install|remove] [bash|zsh|fish] [--confirm]",
    "Preview shell changes first. A new interactive shell uses the saved account when you run claude or codex.",
    "Direct logins have separate settings and history. No gateway or account scheduling is required."
  ],
  run: [
    "Select a Claude-OAuth model in a Claude Code profile and apply it to use the regular miwu gateway.",
    "miwu run --claude-pool --direct [-- <native Claude Code args>]  (single account without failover)",
    "miwu run <profile-name-or-id> [cli|app] [-- <agent args>]",
    "miwu <profile-name-or-id> [cli|app] [-- <agent args>]",
    "Use run when a profile name matches a command. Put agent options after --. --app and --cli also select a surface."
  ],
  add: ["miwu " + addProviderUsage, ...providerNotes],
  "import-curl": ["miwu import-curl [curl snippet] [--for <agent>] [--json] [--dry-run]  (pipe the snippet to avoid shell history)"],
  scan: [
    "miwu scan [--credentials | --from <cc-switch|magpie> [--file <path>]] [--id <candidate-id>] [--import] [--json] [--dry-run]",
    "Scan local services, external credentials or a provider manager. Use --id from scan --json for a single import. Without --id, --import saves all new candidates.",
    "miwu scan --from cc-switch --json  (cc-switch.db, or pass --file for a .db, .sql or .json file)",
    "miwu scan --from magpie --json  (providers.json, or pass --file for a copy)"
  ],
  recipe: recipeHelp.split("\n"),
  cloud: cloudHelp.trim().split("\n"),
  start: ["miwu start " + serviceUsage, "Start or reuse the background service. The URL contains a private management token."],
  serve: ["miwu serve " + serviceUsage, "Run in the foreground. Alias: web."],
  ui: ["miwu ui " + serviceUsage, "Start or reuse the background service and open the browser."],
  stop: ["miwu stop  (stop the CLI daemon)"]
};

export function describeMethod(name: string) {
  if (!isManagementMethod(name)) throw new Error("Unknown method. See rpc list.");
  const method = managementActions[name];
  const [topic, purpose, args] = actionDocs[name];
  const example = args ?? (method.args.length === 0 ? [] : undefined);
  const argv = ["rpc", "call", name, ...(example?.length ? [JSON.stringify(example)] : example ? [] : ["-"]), ...(method.confirm ? ["--confirm"] : [])];
  return { name, ...method, topic, purpose, example, argv, schemas: method.args.map(type => describeInput(type.replace(/\?$/, ""))) };
}

// --data is a patch. Reject immutable fields, and let the command fill in
// identity and defaults before validating the resulting complete resource.
function describePatch(group: string, action: string) {
  if (group === "plugin" && action === "grant-browser") {
    return { type: "PluginBrowserGrant", schema: describeInput("PluginBrowserGrant"), note: "Replaces the complete browser grant." };
  }
  if (group === "balance" && ["add", "test", "update"].includes(action)) {
    return { type: "ProviderAccountConnectorConfig", schema: describeInput("ProviderAccountConnectorConfig"),
      note: "Use one connector. Update merges objects and replaces arrays. Test accepts http-json or webcontent-json." };
  }
  const types: Record<string, string> = {
    provider: "GatewayProviderConfig", model: "ProviderModelMetadata", agent: "ProfileConfig", key: "ApiKeyConfig",
    bot: "BotGatewayRuntimeConfig", plugin: "GatewayPluginConfig", fusion: "VirtualModelProfileConfig", rule: "RouterRule", mcp: "GatewayMcpServerConfig"
  };
  if (!Object.hasOwn(types, group) || !(action === "update" || (action === "add" && group !== "provider"))) return;
  const type = types[group];
  const schema = describeInput(type);
  if (group === "mcp") return { type, schema, note: "Full saved server schema. Supply command for stdio or transport and url for HTTP. The command fills defaults." };
  const properties = Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([field]) => {
    if (group === "key") return field === "limits" || field === "expiresAt";
    if (group === "agent") return field !== "id" && field !== "agent";
    if (group === "bot") return field !== "authType" && field !== "platform";
    if (group === "plugin" && action === "update") return !["id", "integrity", "module", "runtime", "version", "engines", "requirements", "marketplaceApp", "versionPinned", "previousRelease"].includes(field);
    if (group === "plugin") return !["id", "previousRelease"].includes(field);
    if (group === "rule" || group === "fusion") return field !== "id";
    return group !== "provider" || field !== "id";
  }));
  return { type, schema: { ...schema, properties, required: [] } };
}

const summaries = {
  doctor: "Check runtime capabilities, gateway and plugin health",
  describe: "Discover structured command specs and RPC schemas",
  batch: "Preview, commit and undo multi-step settings edits",
  wait: "Wait for gateway or plugin state",
  logs: "List or follow request log summaries",
  request: "Test a real local gateway request with optional trace",
  desktop: "Find tasks by desktop page, including settings and diagnostics",
  provider: "Import, configure and probe upstream providers",
  model: "Manage models and metadata",
  agent: "Configure, apply and launch profiles (alias: profile)",
  run: "Launch a profile by name or ID",
  account: "Manage native Claude Code and Codex logins",
  gateway: "Check status, start, restart or stop the gateway",
  key: "Manage gateway keys, expiry and quotas",
  rule: "Edit global or per-profile routing rules",
  fusion: "Configure virtual models and tool bindings",
  mcp: "Manage shared MCP servers and discover tools",
  plugin: "Develop, debug and install extensions",
  bot: "Configure bots and pair accounts",
  balance: "Test and query balances and quotas",
  overview: "Arrange charts and inspect usage",
  tray: "Choose menu bar widgets and layouts",
  config: "Read settings, inspect schemas and patch configuration",
  recipe: "Recipes, rollback, capabilities, schema and routing simulation",
  cloud: "Cloud accounts, models, network and sync",
  rpc: "Discover and call desktop methods",
  add: "Add a provider",
  "import-curl": "Import a provider from curl",
  scan: "Discover local services and credentials",
  start: "Start the background service",
  serve: "Run the service in the foreground (alias: web)",
  ui: "Open the web interface",
  stop: "Stop the background service"
} satisfies Record<keyof typeof groups, string>;

// Keep shared notes and combined forms such as "add|update" and "types | list".
function actionUsage(group: string, action: string, usage: string[]) {
  const prefix = "miwu " + group + " ";
  let found = false;
  const lines = usage.filter(line => {
    if (!line.startsWith(prefix)) return true;
    const names = line.slice(prefix.length).replace(/\s*\|\s*/g, "|").split(" ")[0];
    if (!names.split("|").includes(action)) return false;
    found = true;
    return true;
  });
  return found ? lines : usage;
}

export function printCommandHelp(topics: string[], json: boolean, exitCode = 0, full = false) {
  const command = cliCommandName();
  const executable = path.basename(process.argv[1] ?? "") === "miwu-cli.js"
    ? path.join(path.dirname(process.argv[1]), command + (process.platform === "win32" ? ".cmd" : ""))
    : command;
  const format = (line: string) => line.replace(/^([ \t]*)miwu(?= )/g, "$1" + command);
  const [topic, rawAction] = topics;
  if (!topic && !full) {
    const notes = [
      "For automation start with doctor and describe. See help batch and help plugin test.",
      "Use help <group> [action] to narrow the result. Add --json at any level.",
      "Use help desktop <topic> for task steps or help rpc <method> for argument schemas.",
      "Use help --full --json for the complete catalog. Use stdin for secrets and preview edits with --dry-run."
    ];
    const examples = ["miwu help desktop --json", "miwu help agent --json", "miwu help agent add --json"].map(format);
    const output = json ? JSON.stringify({ command, executable, features, notes, groups: summaries, examples }, null, 2) : [
      "Usage:",
      "  " + command + " help [group] [action] [--json] [--full]",
      "  " + command + " <profile-name-or-id> [cli|app] [-- <agent args>]",
      "",
      ...Object.entries(summaries).map(([name, description]) => "  " + command + " " + name.padEnd(14) + description),
      "", ...notes
    ].join("\n");
    (exitCode ? process.stderr : process.stdout).write(output + "\n");
    process.exitCode = exitCode;
    return;
  }
  const desktopAliases: Record<string, Topic> = {
    logs: "diagnostics", observability: "diagnostics", "api-keys": "keys", config: "providers",
    "settings.general": "general", "settings.appearance": "general", "settings.tray": "tray", "settings.bots": "bots",
    "settings.toolhub": "toolhub", "settings.observability": "diagnostics"
  };
  const action = topic === "desktop" && Object.hasOwn(desktopAliases, rawAction) ? desktopAliases[rawAction] : rawAction;
  const group = topic === "profile" ? "agent" : topic === "web" ? "serve" :
    ["schema", "capabilities", "routing"].includes(topic) ? "recipe" : topic;
  if (group && !Object.hasOwn(groups, group)) throw new Error("Unknown help topic. Run " + command + " help.");
  const desktop = group === "desktop";
  if (desktop && action && !Object.hasOwn(tasks, action)) throw new Error("Unknown desktop topic. Run help desktop.");
  const selected = desktop && action ? taskGuide(action as Topic) : undefined;
  const plugin = group === "plugin" && pluginGuide(action === "docs" ? topics[2] ?? "develop" : action);
  const pluginLines = plugin && (full ? pluginUsage : pluginUsage.filter(line => line.startsWith("miwu plugin " + action + " ")));
  const usage = selected ? [
    selected.title, ...selected.steps,
    ...new Set(selected.fields.map(field => ["APIKEY", "APIKEYS"].includes(field) ? "miwu key list" : "miwu config get " + field)),
    ...selected.methods.map(name => "miwu help rpc " + name + "   " + actionDocs[name][1])
  ] : plugin && pluginLines ? [...plugin, ...pluginLines] : group ? groups[group as keyof typeof groups] : undefined;
  const rpcName = group === "rpc" && (action === "call" || action === "describe" ? topics[2] : action === "list" ? undefined : action);
  const method = rpcName ? describeMethod(rpcName) : undefined;
  const lines = method && !full ? [...rpcCallUsage, ...rpcRuntimeNotes]
    : usage && action && !plugin && !selected && !full ? actionUsage(group, action, usage) : usage;
  const listMethods = group === "rpc" && !method && (full || action === "list");
  const taskIndex = Object.fromEntries(Object.entries(tasks).map(([key, item]) => [key, item.title]));
  const configSchema = group === "config" && action === "schema" ? describeInput(topics[2] ?? "AppConfig") : undefined;
  const includeTasks = !group || desktop && !action;
  const guide = {
    command, executable, features, notes: [
      ...(full ? basics : [
        "Pass JSON inline, via @file.json or - (stdin). Use stdin for secrets. Logs and custom fields may contain private content.",
        "Preview edits with --dry-run. Use --revision from config get where supported. Objects merge and arrays replace.",
        "Starting the gateway, opening agents or saving keys may sync agent files. Review changes before --confirm."
      ]),
      ...(group === "rpc" && !method ? ["Use help rpc list for all methods or help rpc <method> for one method."] : []),
      ...(group === "desktop" && !action ? ["Use help desktop <topic> for steps and related methods."] : []),
      ...(executable === command ? [] : ["Reuse the full executable path in place of " + command + " in every example."])
    ],
    ...(includeTasks ? { desktop: taskIndex } : {}),
    ...(selected ? { area: action, fields: selected.fields, methods: Object.fromEntries(selected.methods.map(name => {
      const { purpose, argv } = describeMethod(name);
      return [name, { ...managementActions[name], purpose, argv }];
    })) } : {}),
    ...(configSchema ? { schema: configSchema } : {}),
    ...(group === "bot" && (!action || full || ["add", "platforms", "update"].includes(action)) ? { platforms: botGatewayPlatformSpecs } : {}),
    ...(group === "plugin" && (full || !action || ["browser", "grant-browser", "revoke-browser", "login"].includes(action)) ? { plugin: pluginReference() } : {}),
    ...((group === "overview" || group === "tray") && (!action || full) ? { catalog: panelCatalog[group] } : {}),
    data: json && group ? describePatch(group, action) : undefined,
    ...(lines ? { topic, usage: lines.map(format), ...(method ? { method } : listMethods ? { methods: managementActions } : {}) }
      : { commands: cliCommandGroups, examples: workflow.map(format), groups: Object.fromEntries(
        Object.entries(groups).map(([key, usage]) => [key, usage.map(format)])), methods: managementActions })
  };
  const output = json ? JSON.stringify(guide, null, 2) : [
    "Usage:",
    ...(lines ?? [
      "miwu help [group] [action] [--json] [--full]",
      ...Object.entries(summaries).map(([name, description]) => "miwu " + name.padEnd(14) + description),
      ...groups.run, "", "Example workflow (pipe the upstream key to provider add):", ...workflow
    ]).map(line => "  " + format(line)),
    ...(method ? [JSON.stringify(method, null, 2)] : []),
    ...(listMethods ? Object.entries(actionDocs).map(([name, [section, purpose]]) =>
      "  " + name + " (" + section + ")  " + purpose) : []),
    ...(configSchema ? [JSON.stringify(configSchema, null, 2)] : []),
    ...(group === "bot" && action === "platforms" ? [JSON.stringify(botGatewayPlatformSpecs, null, 2)] : []),
    "", ...guide.notes
  ].join("\n");
  (exitCode ? process.stderr : process.stdout).write(output + "\n");
  process.exitCode = exitCode;
}
