import type { AppConfig } from "@miwu/core/contracts/app";
import { createDefaultAppConfig } from "@miwu/core/config/default-config";
import type { ManagementMethod } from "@miwu/core/contracts/management";
import { agentClawEnabled, browserToolsEnabled, bundledProductApps } from "@miwu/core/runtime/features";

// Keep help self-contained even on a machine that has never loaded a config.
export const features = { bots: agentClawEnabled, browserTools: browserToolsEnabled, bundledApps: bundledProductApps };

type Task = { title: string; fields: (keyof AppConfig)[]; steps: string[] };
export const tasks = {
  overview: {
    title: "Overview, charts, cost, account balance and widgets",
    fields: ["overviewCharts", "overviewWidgets", "overviewLayout"],
    steps: [
      'miwu rpc call getUsageStats \'["7d",{"provider":"lab","model":"first"}]\'',
      "miwu help balance", "miwu balance list", "miwu balance refresh lab",
      "miwu overview list", "miwu overview update account-balance --position 1 --size 2:2 --dry-run", "miwu overview layout", "miwu overview show lab", "miwu overview update account-balance --size 4:2 --variant bars --dry-run",
      "miwu help overview", "miwu overview types", "miwu overview update route-flow --size 4:3 --metric tokens --variant table --dry-run",
      "Resetting statistics deletes local history. Export a backup first."
    ]
  },
  providers: {
    title: "Configuration / providers, credentials, import, discovery and model catalog",
    fields: ["Providers", "preferredProvider"],
    steps: [
      "miwu provider list", "miwu provider presets", "miwu provider local", "miwu scan --credentials --json",
      "miwu help balance", "miwu balance enable lab --show both --dry-run",
      "miwu provider add --name lab --url https://api.example.org/v1 --model first --stdin",
      "miwu provider probe lab --mode protocols", "miwu provider refresh lab --dry-run", "miwu model list lab",
      "Use provider update lab --data - with credentials, account, capabilities, extraHeaders or extraBody. See help provider update --json.",
      "Use provider references lab before disabling or removing. The returned targets supply --replace keys and choices supply values.",
      "Use scan --credentials --id <candidate-id> --import --json to import only the selected account.",
      "Preview with miwu scan --from cc-switch --json or miwu scan --from magpie --json. Add --file <path> for a backup and --import to save.",
      "For manifest or deep-link imports review the origin and proposed fields. Use provider manifest <https-url> --dry-run or provider import - with a ProviderDeepLinkPayload. Keep secrets on stdin."
    ]
  },
  agents: {
    title: "Configuration / agents, profiles, model slots, global takeover, Codex Remote and Claude App",
    fields: ["profile"],
    steps: [
      "miwu agent types", "miwu agent list", "miwu model list",
      "miwu agent add codex --name Review --model lab/first --scope miwu --dry-run",
      "miwu agent get Review", "miwu agent files Review", "miwu agent command Review cli --confirm",
      "miwu agent open Review cli", "miwu agent status", "miwu agent stop Review cli --confirm",
      "For Claude slots use sonnetModel, opusModel, haikuModel, smallFastModel or fableModel. Use env for process variables.",
      "For Codex use codexRemoteCliUrl and codexRemoteCliForward. The query token is only for preview.",
      "Inspect files before --scope global. Apply writes all enabled profiles. Use agent recover <id> --confirm to restore a takeover."
    ]
  },
  routing: {
    title: "Configuration / global and profile rules, fallbacks, scripts and recipes",
    fields: ["Router", "CUSTOM_ROUTER_PATH"],
    steps: [
      "miwu rule list", "miwu rule list --agent Review",
      'miwu rule add summarize --data \'{"pattern":"summary-","target":"lab/first"}\' --dry-run',
      'miwu config set Router.fallback \'{"mode":"model-chain","models":["lab/first"],"retryCount":1}\' --dry-run',
      "miwu routing explain -  (pipe a request body such as " + '{"model":"summary-test","messages":[]}' + ")",
      'A JavaScript routing file can contain return { model: "lab/first" }. Validate with validateRouteScript then testRouteScript. Use rule add with type script and the same script object. Simulation skips scripts.',
      "Re-read rule get and run routing explain to verify the effective target after editing patterns, rewrites or order.",
      "miwu recipe catalog", "miwu recipe inspect <file>", "miwu recipe preview <file>", "miwu recipe apply <file> --token <preview.token>",
      "miwu capabilities", "miwu config rollback --token <capabilities.undo>"
    ]
  },
  fusion: {
    title: "Configuration / Fusion models, tools, multimodal, web search and media",
    fields: ["virtualModelProfiles", "mediaTools"],
    steps: [
      "miwu fusion list", "miwu model list", "miwu help fusion",
      "Create the Fusion alias, verify it in model list, then bind the selected rule or agent to Fusion/<alias>.",
      'miwu rule update summarize --data \'{"target":"Fusion/research"}\'',
      "miwu agent update Review --model Fusion/research",
      "For a subset of routes create a second alias and change only those targets. Removing a fixed Fusion profile restores base-model references.",
      "miwu config get mediaTools"
    ]
  },
  diagnostics: {
    title: "Diagnostics / requests, bodies, sessions and tool traces",
    fields: ["observability", "contextArchive"],
    steps: [
      "miwu config get observability",
      'miwu config patch \'{"observability":{"requestLogs":true,"requestLogRetentionDays":1}}\' --dry-run',
      "Body capture affects future requests and can store secrets. Choose requestLogBodyCapture none, errors or all.",
      'miwu rpc call getRequestLogs \'[{"page":1,"pageSize":10}]\'',
      "Use items[].id for detail and chunks. Read both sides as needed. Use sessionId and sessionAgent from analysis to drill down.",
      "miwu config get contextArchive"
    ]
  },
  keys: {
    title: "API KEY / client keys, quotas and expiration",
    fields: ["APIKEYS", "APIKEY"],
    steps: [
      "miwu key list", "miwu key add --name Build", 'miwu key update Build --data \'{"limits":{"rpm":30},"expiresAt":"2030-01-01T00:00:00Z"}\'',
      "miwu key get Build", "Use --stdin to rotate a key. Use --show-secrets only for an authorized private destination.",
      "miwu key remove Build --confirm"
    ]
  },
  extensions: {
    title: "Extensions / marketplace, local install, permissions, app grants, rollback and provider hooks",
    fields: ["plugins", "providerPlugins"],
    steps: [
      "miwu help plugin develop", "miwu help plugin browser", "miwu plugin list", "miwu plugin marketplace", "miwu plugin install <id-or-directory> --dry-run",
      "Review dependencies, integrity, permissions and surfaces, then repeat with --confirm. Inspect the installed config with plugin get.",
      "miwu plugin updates", "miwu plugin versions <id>", "miwu plugin upgrade --all --dry-run",
      "miwu plugin status", "miwu help plugin debug",
      "For an application-v1 grant use applicationGrant.keyId from key list and applicationGrant.models from model list.",
      "For provider hooks use config get providerPlugins then config set providerPlugins.0.enabled false --revision <revision>.",
      "Removing or disabling grouped hooks requires changing every associated index. Remove indexes from highest to lowest and re-read after each edit."
    ]
  },
  general: {
    title: "Settings / gateway, startup, language, theme, proxy, data and backup",
    fields: ["HOST", "PORT", "API_TIMEOUT_MS", "autoStart", "gateway", "launchAtLogin", "proxy", "routerEndpoint", "theme", "configRevision"],
    steps: [
      "miwu rpc call getAppInfo", "miwu gateway status", "miwu config get configRevision",
      'miwu config patch \'{"PORT":3456,"autoStart":true,"launchAtLogin":true}\' --dry-run',
      "Use HOST and PORT to update the public endpoint together. Keep coreHost and corePort unchanged.",
      "miwu config get proxy", "miwu config schema ProxyRuntimeConfig", "miwu config set theme '\"dark\"'",
      'miwu rpc call setLanguagePreference \'["zh"]\'', "miwu rpc call getDesktopState",
      "miwu rpc call exportData --confirm", "miwu gateway restart", "miwu gateway status"
    ]
  },
  toolhub: {
    title: "Advanced / MCP tools, on-demand discovery and browser automation",
    fields: ["toolHub", "agent"],
    steps: [
      "miwu mcp list", 'miwu mcp add local --data \'{"command":"my-mcp","args":[]}\' --dry-run',
      "miwu mcp tools local", 'miwu config patch \'{"toolHub":{"browserAutomation":true}}\' --dry-run',
      "Set toolHub.serverTools.mode to auto or gateway and choose toolHub.serverTools.webSearch.provider for hosted web search. The browser provider requires the desktop gateway. Set codexLive inside serverTools to opt into live search for managed Codex profiles without an existing setting.",
      "Set mediaTools.enabled and choose an Images API model in toolHub.serverTools.imageModel for Claude Code, Codex and Antigravity image generation and editing. Reopen the agent after saving.",
      "Grant access to trusted HTTP or SSE servers by name in toolHub.serverTools.remoteMcpServers. This shares their credentials for gateway calls via Claude mcp_toolset, Responses mcp or Antigravity. Responses requires approval by default.",
      "ToolHub handles search_web for managed Antigravity profiles. Choose Brave, Tavily or the desktop browser with Bing for image search. Set toolHub.serverTools.webFetch to true and pageReader to builtin for Claude web_fetch and Codex open_page and find_in_page.",
      "Enable toolHub.enabled for deferred servers. Choose auto, native, gateway or mcp with toolHub.searchMode. The MCP proxy accepts optional toolHub.llm settings. Use stdin for secrets and verify via config get toolHub."
    ]
  },
  bots: {
    title: "Settings / bot platforms, authentication, QR login, device handoff and profile binding",
    fields: ["botConfigs", "botGateway"],
    steps: [
      "miwu bot platforms", "miwu bot add telegram --name alerts --fields - --dry-run",
      "Pipe a JSON object keyed by fields[].key for the selected platform and auth type. Repeat without --dry-run to save.",
      "miwu bot list", 'miwu agent update Review --data \'{"botConfigId":"<saved-id>"}\'',
      "miwu bot add weixin-ilink --name mobile", "miwu bot login mobile",
      "For QR login let the account owner scan. Use bot wait <sessionId> until confirmed. Cancel abandoned sessions. Bots run on the app surface.",
      "Use scanBotHandoffBluetoothTargets or scanBotHandoffWifiTargets and copy target values into handoff.phoneBluetoothTargets or handoff.phoneWifiTargets.",
      "miwu bot get mobile"
    ]
  },
  tray: {
    title: "Settings / tray text, token speed, widgets and popover",
    fields: ["trayShowTokenRate", "trayProgressTargetTokens", "trayComponentVariants", "trayText", "trayWidgets", "trayWindowModules"],
    steps: [
      "miwu tray types", "miwu tray list", "miwu tray preset balanced --dry-run", "miwu tray set --token-rate true",
      "miwu help balance", "miwu balance refresh lab", "miwu tray show lab", "miwu tray set --tokens true --token-rate true --style compact"
    ]
  },
  browser: {
    title: "Built-in browser / tabs, login import and handoff",
    fields: [],
    steps: [
      'miwu rpc call openBuiltInBrowser \'["https://example.org/"]\'', "miwu rpc call browserGetState",
      "Use tab IDs from state. Wait for human login and browser confirmation. Check import job status before proceeding."
    ]
  },
  cloud: {
    title: "miwu Cloud / identity, models, devices, network, billing and synchronization",
    fields: [],
    steps: [
      "miwu help cloud", "miwu help rpc cloud --json", "miwu rpc call cloud '[{\"action\":\"status\"}]' --confirm",
      "Use dashboard.user.uid and a fresh config get configRevision. Check ok and error in the returned envelope.",
      "Desktop networkStart shares models until networkStop. CLI cloud network start shares until Ctrl+C.",
      "For sync use the same private key across devices. Encrypted pulls and restore can replace settings. Review revision and destination before --replace."
    ]
  },
  window: {
    title: "Desktop window, pages, screenshots, updates and quit",
    fields: [],
    steps: [
      "miwu rpc call showMainWindow", 'miwu rpc call showDesktopPage \'["settings.general"]\'', "miwu rpc call getDesktopState",
      "For noninteractive PNG export pass a new absolute .png path as the second argument. For a save dialog omit the path.",
      "miwu rpc call updateCheck", "miwu rpc call getUpdateStatus", "miwu rpc call updateDownload",
      "Wait for canInstall, then updateInstall --confirm via rpc call. Installing or quitting closes the application."
    ]
  }
} satisfies Record<string, Task>;

export type Topic = keyof typeof tasks;
type ActionDoc = [topic: Topic, purpose: string, example?: unknown[]];
const baseUrl = "https://api.example.org/v1";
const profile = { profileId: "<id>", surface: "cli" };
const candidates = [{ baseUrl, protocols: ["openai_chat_completions"], source: "custom" }];
const script = { language: "javascript", apiVersion: 1, file: "/absolute/route.js", timeoutMs: 2000 };
const session = { sessionId: "<sessionId>" };
export const actionDocs: Record<ManagementMethod, ActionDoc> = {
  getAppInfo: ["general", "Read the version, platform, configuration and data paths and desktop launcher path."],
  getGatewayStatus: ["general", "Read state, endpoints, external ownership, lastError and profileConnections with write results and the latest authenticated request per profile."],
  startGateway: ["general", "Start the configured gateway and synchronize enabled profiles."],
  stopGateway: ["general", "Stop this owner's gateway. Check getGatewayStatus afterward."],
  restartGateway: ["general", "Restart using saved config. This may rewrite enabled agent files."],
  getLiveTokenRate: ["overview", "Read activeRequests and tokensPerSecond."],
  getProviderPresets: ["providers", "List preset IDs, endpoints, protocols and default models."],
  getProviderCatalogModels: ["providers", "Match a preset, provider name, ID or URL against the model catalog.", [{ baseUrl }]],
  getOpenRouterProviderCatalog: ["providers", "Look up OpenRouter upstream options for a raw model ID.", [{ model: "openai/example" }]],
  getProviderAccountSnapshots: ["overview", "Read balances, limits and connector errors. Omit arguments for all providers.", ["lab", { forceRefresh: true }]],
  testProviderAccountConnector: ["providers", "Test a balance connector before putting it in account.connectors. Pipe keys privately.",
    [{ baseUrl, connector: { type: "http-json", endpoint: baseUrl + "/balance", mapping: { meters: [{ id: "balance", label: "Balance", remaining: "$.data.balance", unit: "USD" }] } } }]],
  resetCodexRateLimitCredit: ["overview", "Spend a reset credit. Use provider, credentialId and creditId from account snapshots.", [{ provider: "lab", creditId: "<id>" }]],
  checkProviderConnectivity: ["providers", "Test candidate protocols with model requests. Upstream charges may apply.", [{ candidates, models: ["first"] }]],
  probeProviderCandidates: ["providers", "Check candidate URLs for models or protocol support before import.", [{ candidates, mode: "models" }]],
  probeProvider: ["providers", "Inspect an endpoint without saving. Prefer provider probe for stored credentials.", [{ baseUrl, mode: "models" }]],
  detectProviderIcon: ["providers", "Look for an icon from the base URL or sourceUrls.", [{ baseUrl }]],
  fetchProviderManifest: ["providers", "Fetch a trusted manifest and inspect the returned provider before importing.", [{ url: "https://example.org/manifest.json" }]],
  getPendingProviderDeepLinks: ["providers", "Consume pending provider links once. Inspect each manifest URL or provider payload."],
  getLocalAgentProviderCandidates: ["providers", "Discover installed agent accounts. Use candidate id with provider import-local."],
  manageSchedulerAccounts: ["extensions", "Manage native and scheduled logins. Use list, login, cancel, refresh, logout or claude-usage. For direct accounts use check, use, reset or direct (desktop). Use the latest direct.revision for use and reset.", [{ action: "list" }]],
  importLocalAgentProvider: ["providers", "Build a provider and plugin templates without saving. Use provider import-local to persist.", [{ id: "<candidate-id>" }]],
  probeLocalAgentProvider: ["providers", "Check a detected local account before importing.", [{ id: "<candidate-id>" }]],
  scanDiscoveredProviders: ["providers", "Preview local services or desktop credentials. Use scan --credentials --json for a standalone shell.", ["services"]],
  detectProviderImportSources: ["providers", "List detected provider managers before previewing imports. No credentials are returned."],
  previewProviderImport: ["providers", "Preview CC Switch or Magpie providers. Pass true to choose a local file on Desktop.", ["cc-switch"]],
  resolveProviderImport: ["providers", "Read only the selected providers from the last preview without saving. Use scan --from to persist.", [{ ids: ["<candidate-id>"] }]],
  resolveDiscoveredProvider: ["providers", "Resolve a credentials preview with its original id, baseUrl and keyPreview, in order.", ["<id>", baseUrl, "<keyPreview>"]],
  connectProviderOAuth: ["providers", "Start OpenRouter browser authorization. Use provider oauth openrouter --confirm to store the result.", [{ provider: "openrouter" }]],
  getProfileRuntimeStatus: ["agents", "List managed processes and surfaces."],
  getProfileOpenCommand: ["agents", "Prepare launcher files and return the launch command. Use an ID from agent list.", [profile]],
  previewGlobalProfileFiles: ["agents", "List paths affected by a global takeover. Use agent files to include current overrides.", [{ agent: "codex" }]],
  openProfile: ["agents", "Launch an enabled profile using a surface from agent types.", [profile]],
  stopProfile: ["agents", "Stop a managed profile process. Confirm the surface with agent status.", [profile]],
  recoverGlobalProfile: ["agents", "Restore the original files and disable the global profile. Check status.ok.", ["<profile-id>"]],
  applyProfile: ["agents", "Write enabled profiles, restore disabled global settings and return per-client status."],
  applyClaudeAppGateway: ["agents", "Apply the saved Claude App settings, start the gateway and check requiresRestart."],
  queryCodexRemoteCli: ["agents", "Preview remote Codex limits and private marketplaces. Pipe optional token via stdin.", [{ url: "https://example.org/" }]],
  testRouteScript: ["routing", "Execute the selected trusted route script on a sample request and inspect the result.", [{ script, request: { body: { model: "summary-test" } } }]],
  validateRouteScript: ["routing", "Validate a JavaScript routing file and read diagnostics before testing.", [{ script }]],
  getPluginMarketplace: ["extensions", "Fetch installable IDs, dependencies, versions, pins and permission requests."],
  getPluginCatalog: ["extensions", "Read release metadata and compatibility without downloading code. Pass true to refresh.", [true]],
  preparePluginModules: ["extensions", "Cache and verify selected marketplace modules by ID, path and SHA-256.", [{ modules: [] }]],
  getPluginStatus: ["extensions", "Read plugin states and registered app IDs, page IDs, routes and transforms from the running gateway."],
  getPluginPages: ["extensions", "Read active workspace page definitions and display data grouped by plugin ID."],
  selectPluginDirectory: ["extensions", "Inspect a local plugin manifest and module path without installation.", ["/absolute/plugin-directory"]],
  listMcpServerTools: ["toolhub", "Connect to a server and list tool names and schemas. A stdio server runs its configured program.", ["local"]],
  getAgentAnalysis: ["diagnostics", "Get session summaries and traces. Repeat with sessionId and sessionAgent to drill down.", [{ range: "24h" }]],
  getAgentTracePayload: ["diagnostics", "Fetch tool-input or tool-result by requestLogId and optional callId from agent analysis.", [{ requestLogId: 1, part: "tool-input" }]],
  getRequestLogs: ["diagnostics", "Page through requests, filtered by model, provider, status, credential or query.", [{ page: 1, pageSize: 10 }]],
  getRequestLogDetail: ["diagnostics", "Read the request and response metadata for an ID from getRequestLogs.", [{ id: 1 }]],
  getRequestLogBodyChunk: ["diagnostics", "Read captured request or response content with a zero-based offset. Check encoding and truncation.", [{ id: 1, side: "request", offset: 0, length: 4096 }]],
  getUsageStats: ["overview", "Read usage, latency, token and cost summaries for today, 24h, 7d or 30d.", ["24h"]],
  resetOverviewStatistics: ["overview", "Permanently clear overview statistics. Review an export first."],
  exportData: ["general", "Save sensitive config and SQLite data. Omit path for the default location or use a new absolute .json file.", ["/absolute/backup.json"]],
  getAppearance: ["general", "Read the current appearance and installed themes."],
  saveAppearance: ["general", "Replace appearance after reviewing getAppearance. Preserve installed themes, overrides and themePlugins. Optional second argument sets the theme preference."],
  openThemeTray: ["general", "Open the desktop tray theme preview."],
  setThemePreference: ["general", "Set system, light or dark. Verify with config get theme.", ["system"]],
  startBotGatewayQrLogin: ["bots", "Replace config with a complete bot get result. Prefer bot login <name> to use saved values directly.",
    [{ config: { id: "<bot-id>", name: "mobile", botGateway: { ...createDefaultAppConfig().botGateway, platform: "weixin-ilink", authType: "qr_login", enabled: true } } }]],
  waitBotGatewayQrLogin: ["bots", "Poll the returned sessionId. Optional verifyCode must come from the account owner.", [{ ...session, timeoutMs: 5000 }]],
  cancelBotGatewayQrLogin: ["bots", "End a pending login using the original sessionId.", [session]],
  openBotGatewayQrWindow: ["bots", "Show the login URL returned in qrCodeUrl to the account owner.", [{ ...session, url: "<qrCodeUrl>" }]],
  closeBotGatewayQrWindow: ["bots", "Close the QR window after confirmation or cancellation.", [session]],
  scanBotHandoffBluetoothTargets: ["bots", "List nearby Bluetooth targets for handoff.phoneBluetoothTargets."],
  scanBotHandoffWifiTargets: ["bots", "List Wi-Fi targets for handoff.phoneWifiTargets."],
  openBuiltInBrowser: ["browser", "Open or focus the miwu browser, optionally at a URL.", ["https://example.org/"]],
  browserGetState: ["browser", "Read active tab, tab IDs, URLs and any pending human handoff."],
  browserNewTab: ["browser", "Open a tab and read its ID.", ["https://example.org/"]],
  browserSelectTab: ["browser", "Activate the tab ID from browserGetState.", ["<tab-id>"]],
  browserCloseTab: ["browser", "Close the selected tab by ID.", ["<tab-id>"]],
  browserNavigate: ["browser", "Navigate to a URL. Omit the second argument for the active tab.", ["https://example.org/", "<tab-id>"]],
  browserReload: ["browser", "Reload a tab by ID or the active tab.", ["<tab-id>"]],
  browserBack: ["browser", "Go back in the selected or active tab.", ["<tab-id>"]],
  browserForward: ["browser", "Go forward in the selected or active tab.", ["<tab-id>"]],
  browserDismissHandoff: ["browser", "Cancel a pending browser handoff. The account owner completes login interactively."],
  getDesktopState: ["window", "Read main-window visibility, bounds, page and language preference. Wait for page after launch."],
  showDesktopPage: ["window", "Focus a navigation, settings or plugin page. Use plugin:<id> for main and plugin:<id>/<page> for other registered pages. Read getDesktopState to verify the view.", ["settings.general"]],
  setLanguagePreference: ["general", "Persist zh, en or system for the desktop interface.", ["zh"]],
  openExternal: ["window", "Open an approved link with the operating system.", ["https://example.org/"]],
  loginPluginBrowser: ["extensions", "Open a granted URL in the loaded plugin's private browser for manual login. Press Ctrl+Enter (Cmd+Enter on macOS) or close to continue, Esc to cancel.", ["demo-browser", "https://example.org/login"]],
  openPluginApp: ["extensions", "Launch an installed app using plugin ID and optional app ID from plugin get.", ["<plugin-id>", "<app-id>"]],
  startChromeLoginImport: ["browser", "Ask the user to confirm Chrome login import for the specified domains.", [{ domains: ["example.org"], target: "browser", openConfirmationPage: true }]],
  getChromeLoginImport: ["browser", "Poll the job ID from startChromeLoginImport until it completes, fails or expires.", ["<job-id>"]],
  showMainWindow: ["window", "Show the main window and hide the tray popover."],
  closeTray: ["tray", "Dismiss the tray popover."],
  setTrayDetailOpen: ["tray", "Toggle the detail view, optionally for a provider name.", [true, "lab"]],
  resizeTray: ["tray", "Request a popover height in pixels.", [420]],
  prepareImageExportTarget: ["window", "Open the native save dialog and pass the returned exportId into capture or render.", [{ fileName: "report.png" }]],
  captureElementPng: ["window", "Capture a rectangle of the main view using content coordinates. Provide a new absolute file to avoid a dialog.",
    [{ fileName: "overview.png", rect: { x: 0, y: 0, width: 640, height: 480 } }, "/absolute/overview.png"]],
  renderHtmlPng: ["window", "Render trusted HTML at the requested dimensions. Provide a new absolute file to avoid a dialog.",
    [{ fileName: "report.png", html: "<h1>miwu</h1>", size: { width: 640, height: 480 } }, "/absolute/report.png"]],
  getUpdateStatus: ["window", "Read availability, progress, support and install readiness."],
  updateCheck: ["window", "Check for a new desktop release."],
  updateDownload: ["window", "Download an available release. Poll getUpdateStatus."],
  updateInstall: ["window", "Install a downloaded release and relaunch. Save pending changes first."],
  quitApp: ["window", "Quit miwu Desktop and stop its managed services."],
  cloud: ["cloud", "Use the signed-in desktop session. See the schema for every action, including OAuth, MFA, models, sharing and sync.", [{ action: "status" }]]
};

export function taskGuide(topic: Topic) {
  const methods = (Object.keys(actionDocs) as ManagementMethod[]).filter(name => actionDocs[name][0] === topic);
  return { ...tasks[topic], methods };
}
