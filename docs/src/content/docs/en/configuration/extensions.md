---
title: Extension mechanism
pageTitle: Extension mechanism
eyebrow: Extensions
lead: Learn how miwu extensions are loaded, what they can register, and how to create, install, and debug your own extension.
---

## Extension types

miwu supports three extension models:

| Type | Config location / runtime | Execution environment | Best for |
| --- | --- | --- | --- |
| **Trusted application (`application-v1`)** | `plugins[]` with `runtime: "application-v1"` | Isolated Node child process (`--permission`) | Local interactive pages, per-app SQLite KV storage, and model-scoped `gateway.chat` calls |
| **Wrapper plugin** | `plugins[]` | miwu management host process | Local HTTP routes, local backends, request transforms, built-in browser entries, provider account meters |
| **Core / declarative provider plugin** | `providerPlugins` or `plugins[].coreGateway` | Native RestAI gateway / Core runtime | Declarative upstream header/query/body transforms or gateway request/response/billing hooks (used by the built-in `openrouter-discount-provider-router`) |

Prefer **`application-v1` trusted apps** for standalone local UIs and lightweight tools; use Wrapper or Core plugins when integrating gateway routes or provider usage connectors.

`plugins[]` is the install unit for an extension package. One package can expose three independent runtime surfaces:

| Surface | Config key | What it enables |
| --- | --- | --- |
| App | `surfaces.apps` | Built-in browser entries from `apps` or `ctx.registerApp` |
| Gateway | `surfaces.gateway` | Gateway routes, request transforms, HTTP backends, core gateway config, and virtual model config |
| Provider | `surfaces.provider` | Core provider plugins and provider account connectors |

For backward compatibility, all three surfaces are enabled by default. You can set a surface to `false` to keep the package installed but disable that capability. A static App entry can declare only `apps` without configuring `module`; a dynamic App entry can still be registered from JavaScript through the App surface, and must declare `trusted-code`.

## Direct accounts

Open **Direct accounts** in **Providers** or **Extensions** and sign in with the official Claude Code or Codex CLI. Select **Use once** or set a separate default for each client. On desktop, you can change defaults from the tray context menu. **Use once** opens a system terminal on desktop. The web UI copies a command. Run it in your current terminal to keep the project directory.

Direct launches work with the gateway and scheduler turned off. Each login has separate settings, plugins and history. Selection affects new launches only. Running tasks keep their account, including when rate limited. The gateway skips a shared login while a direct session is active. **Follow system** restores the original environment, which may already use a gateway. Before signing out, clear that default and remove the login from scheduling.

Use `miwu` with the npm package. On desktop use the CLI name shown in the panel. Replace each placeholder with an ID from `list`. The `--account` flag applies to one invocation.

```sh
miwu account add claude work
miwu account add codex personal
miwu account list
miwu account use claude <claude-id>
miwu account use codex <codex-id>
miwu account run claude -- --resume
miwu account run codex --account <codex-id> -- resume
miwu account check claude
miwu account reset claude
```

To use your defaults with plain `claude` and `codex`, preview the shell change, confirm and open a new interactive shell. The last command removes the integration. Substitute `bash` or `fish` for `zsh` as needed. Bash login shells need to source `~/.bashrc`. Existing aliases and functions take precedence. The status command checks the startup file.

```sh
miwu account shell install zsh
miwu account shell install zsh --confirm
miwu account shell status zsh
miwu account shell remove zsh --confirm
```

Launch stops on identity mismatch or conflicting endpoints, credentials, providers or managed policy. Check the original directory with `miwu account check codex system`. Keep organizational policy in place. Use profile management to undo any global takeover you previously applied.

To sign in again in the same system directory, preview `miwu account login claude` or `miwu account login codex`. Close active tasks before adding `--confirm`. Codex can revoke the old login before browser authorization, even if you cancel. The experimental `miwu account workspaces codex` lists workspaces for the current system login. Preview with `miwu account workspace codex <id>` and add `--confirm` to switch. This can stop loaded threads. Both operations leave your direct defaults unchanged.

## Built-in account scheduler

In **Extensions → Account scheduler**, open settings, save the policy, enable the switch and save your configuration. No installation is required. Disabled configurations retain legacy routing. The default `shadow` mode records hypothetical choices without extra inference calls. Inspect `account-scheduler.shadow` in request traces before switching to `enforce`. The managed gateway owns the runtime state. A standalone Rust gateway rejects enabled scheduler settings.

### Add independent logins

1. Install the official Codex or Claude Code CLI on the host. In **Extensions → Account scheduler → Sign-in and usage**, optionally enter a nickname. Each Add action starts an official browser sign-in with its own directory. Check the account and workspace in the browser.
2. Select the accounts to use and click **Enable and save**. This also enforces your existing policies. Unselected accounts receive no traffic. To sign out, clear the selection and save before confirming sign-out. This removes the local login and retains native session history.
3. For **Codex**, select a model under the new `Codex-OAuth` provider in a profile or rule. The name gets a numeric suffix on collision. The pool defaults to `smart` and `turn`. Your default route is unchanged. Adjust models from the local catalog in provider settings. These logins can only target the official Responses backend.
4. **Claude Code** creates a `Claude-OAuth` provider with a numeric suffix if the name is taken. It defaults to `smart` scheduling and `session` affinity, keeping the current account while it remains eligible. The official CLI handles sign-in and token refresh.

Each Codex account has a separate `CODEX_HOME` and local `auth.json` managed by the [Codex CLI](https://developers.openai.com/codex/auth/). The gateway reads quota and refreshes expiring logins through [App Server](https://developers.openai.com/codex/app-server). Concurrent refreshes for the same account are coalesced. A 401 allows one refresh within the attempt budget. A 429 cools down the account until the retry or reset time. Limits reported after streaming begins affect subsequent selections. You can also check quota manually. Protect the local miwu data directory. Tokens stay out of settings, cloud sync and the UI.

Each Claude Code account has a separate `CLAUDE_CONFIG_DIR`. Choose **Usage** to open [`/usage`](https://code.claude.com/docs/en/commands) in that account. The panel shows the latest readings and reset times from the [status line](https://code.claude.com/docs/en/statusline) or official CLI rate limit events. Readings may be absent until the first API response. Collect readings before enabling strict quota checks. When a [StopFailure](https://code.claude.com/docs/en/hooks) limit event has no known reset, the account is skipped for five minutes. The plugin leaves Claude.ai tokens with the official client under the [Claude Code authentication terms](https://code.claude.com/docs/en/legal-and-compliance).

### Use Claude-OAuth in native Claude Code

1. In **Extensions → Account scheduler → Sign-in and usage**, add and select your own Claude Code logins, then click **Enable and save**. One login works. Select at least two for failover. Include only accounts authorized to receive the full conversation, file contents and tool results.
2. Under **Profiles → Claude Code**, choose a global profile, select a supported model such as `Claude-OAuth/claude-sonnet-4-6`, save and apply. Creating the provider leaves default routes unchanged. For a miwu-only profile, start from that profile as usual.
3. Keep the existing miwu gateway running and run `claude` in your project directory. If Claude Code was already open when you first applied the profile, you may need to exit once and run `claude --resume`. Further account changes happen in the same session.

The profile uses the existing [Claude Code gateway settings](https://code.claude.com/docs/en/llm-gateway) and miwu gateway credentials. No extra listener or managed terminal is required. The provider accepts authenticated local Claude Code Messages requests only. Use an API key provider for other clients.

- **Failover**. Before content or a tool call reaches the foreground, a confirmed 429 cools down the account and a 401 marks it for sign-in. miwu can retry with another eligible account within the upstream attempt budget. Once output starts, the gateway avoids replay to prevent duplicate tool actions. A 403 or an exhausted pool returns an error to Claude Code.
- **Tools and history**. The foreground retains slash commands, approvals, tool execution and session history. The gateway runs short-lived official CLI workers with isolated logins. Each request stages instructions, history and tool declarations in a private temporary directory and cleans up afterward. Startup and history loading add latency. Some server tools and model options may be incompatible. Tested with Claude Code 2.1.357.
- **Migration**. miwu migrates previous `claudeAccounts` selections to provider login references when loading settings. The previous `--gateway` and `--auto-resume` launch modes have been removed. For a single login with a direct connection, use `miwu run --claude-pool --direct`.

### Manual configuration

Add the following object to `plugins` and substitute configured provider, credential and model IDs. For weighted API keys alone, omit `providers`, `quotaPools` and `groups`.

```json
{
  "id": "account-scheduler",
  "enabled": true,
  "config": {
    "mode": "enforce",
    "maxUpstreamAttempts": 4,
    "maxWaitMs": 1500,
    "defaultPolicy": {
      "strategy": "weighted",
      "affinity": "off",
      "maxInFlightPerAccount": 2,
      "queueLimit": 8,
      "queueWaitMs": 250,
      "onExhausted": "reject",
      "hardUsagePercent": 100,
      "strictQuota": false
    },
    "providers": {
      "primary": { "strategy": "smart", "affinity": "turn" }
    },
    "quotaPools": {
      "primary/a": "shared",
      "secondary/default": "shared"
    },
    "groups": [
      {
        "id": "coding",
        "strategy": "weighted",
        "members": [
          { "model": "primary/code", "weight": 3 },
          { "model": "secondary/code", "weight": 1 }
        ]
      }
    ]
  }
}
```

### Accounts and limits

Set `id`, `priority`, `weight` and `limits` on provider credentials. Smaller priority numbers run first. The `priority` policy defaults to position and compares projected utilization, allowing overflow when every first-tier candidate reaches 80%. Other strategies default to tier 1.

- `weighted` applies smooth weighted round robin within an eligible tier. Healthy keys weighted 3 and 1 receive 75 and 25 of 100 requests with affinity off and no failures.
- `smart` favors healthy accounts with earlier large-window resets. Short windows at 90% and any window at 98% receive lower preference. `usage` favors lower consumption. `pace` compares the most restrictive remaining percentage per hour across compatible units. `fastest` estimates a 200-token response from first-chunk latency and output speed.
- `turn` keeps tool results together. `session` prefers one account per session. Soft affinity requires a session identifier. Existing WebSockets and native response resources remain pinned.
- `providers` overrides defaults by provider ID. Map `providerId/credentialId` or `providerId/default` to a shared pool in `quotaPools`. Matching windows and concurrency use the strictest shared limit. `strictQuota` requires fresh readings. The last five percentage points below `hardUsagePercent` allow only one in-flight request.
- Select `group/coding` in requests, rules or profiles. Restricted profiles must allow the group and individual eligible members. Flat member weights are independent of credential count. `next-allowed-model` allows continuing the authorized model plan after exhaustion. Ordinary 400 errors, policy refusals, started streams and media operations are never replayed.

### Local accounts and diagnostics

Choose an API key or `authRef` per credential. The panel creates Codex references automatically. Kimi CLI references use enabled, imported provider IDs with separate local credentials. Both Kimi providers must use `https://api.kimi.com/coding/v1`. References to one login share concurrency, quotas and refresh. Disable reference rows and replace group targets in profiles before reverting to shadow or legacy routing. Cloud sync removes references and disables providers that need rebinding.

```sh
miwu routing explain body.json --path /v1/chat/completions
miwu routing explain body.json --live --profile development
miwu routing explain --history-id 42
```

Static previews never advance rotation. Check `accountPlan.state` to confirm whether `--live` found the active scheduler. Log IDs replay routing against current rules. Missing bodies and unavailable historical state are marked uncertain. Request traces show reservations, queueing, cooldowns and settlement when logging is enabled.

Counters are process-local and reset on gateway restart or reload. Reported token usage reconciles reservations at stream completion. Missing usage retains the estimate. Delayed remote readings and separate gateway processes cannot guarantee a shared spending cap.

## Develop, install and debug plugins with the CLI

For desktop-only installs, replace `miwu` with the full `miwu-app` path from Settings. `plugin docs` includes the offline development guide.

`check` reads metadata and checks entry syntax. Review source and permissions before running commands with `--confirm`. Debug runs use temporary data. Plugin code still has your user's OS and network access.

```sh
miwu help plugin develop --json
miwu plugin init ./hello --template route
miwu plugin check ./hello
miwu plugin debug ./hello --path /plugins/hello/health --config '{"message":"test"}' --confirm
miwu plugin install ./hello --dry-run
miwu plugin install ./hello --confirm
miwu plugin status hello
```

The installation references the local directory. Repeat `debug` after source edits. Preview and reinstall after manifest changes. `plugin status` shows live registrations and `plugin get` shows saved settings. `gateway restart` interrupts the entire gateway.

For `--template app` and `--template transform`, see `miwu plugin docs app` and `miwu plugin docs transform`. `miwu plugin docs debug` covers request options and troubleshooting.

Check for `response.status` of `200` and `response.body.message` of `test`. `plugin debug` loads the target alone, omitting stored custom settings, provider keys and app grants. The loopback request exercises the handler directly. Verify live gateway authentication separately.

```sh
miwu plugin init ./tagger --template transform
miwu plugin debug ./tagger --mode transform --body '{"model":"demo"}' --confirm
miwu plugin init ./my-app --template app
miwu plugin debug ./my-app --path / --confirm
```

`plugin install` accepts a marketplace ID, `./directory` or an absolute path. Reinstalling the same local entry refreshes permissions and surfaces, preserves settings and enabled state, and clears app and browser grants. Use `plugin disable <id> --confirm` to pause a plugin or `plugin remove <id> --confirm` to remove its configuration and keep the source.

## Electron browser SDK

### Read balances with Electron

Open miwu Desktop and review the generated code before running debug. The local test page returns `42.50 USD` and request metadata. Choose a new screenshot file. Debug uses a temporary session without your saved login.

```sh
miwu help plugin browser --json
miwu plugin init ./demo-browser --template browser
miwu plugin check ./demo-browser
miwu plugin debug ./demo-browser --mode browser --browser fixture --screenshot ./demo.png --confirm
```

Run `miwu plugin docs browser` for SDK calls, site grants and balance card setup. Adapt selectors to your page. Grant sites in Plugin Settings or with `miwu plugin grant-browser`. Revoke with `miwu plugin revoke-browser demo-browser --confirm`.

For manual sign-in on a granted site, run `miwu plugin login demo-browser --url https://example.org/login --confirm`. Verify the site in the window title, sign in and select **Finish sign-in**. You can also press Ctrl+Enter (Cmd+Enter on macOS) or close the window. Press Esc to cancel. Completion means the handoff ended. Verify the session with `balance refresh`.

### Page operations and sign-in

Wrappers use `ctx.browser`, balance connectors receive `resolve({ browser, connector })`, and standalone applications receive `browser` in the handler's second argument. Add `browser` to the manifest permissions. Check `browser.available` for a Desktop host and a user grant. Permissions restrict SDK calls. Trusted wrappers still run as local code with your OS privileges.

```js
const page = await browser.open({ url, background: true })
try {
  await page.waitForSelector("#balance")
  const fields = await page.read({ balance: "#balance", unit: "#unit" })
  return fields
} finally {
  await page.close()
}
```

The default `plugin` session persists per plugin entry. A `temporary` page starts fresh. With a separate grant, `shared` uses the built-in browser session and can act as the signed-in user on allowed sites. Each host supports four pages. Await calls in sequence. The default operation timeout is 15 seconds.

- Navigate with `page.goto(url)`. Get the origin and path with `page.url()`. Use `page.text(css)` or `page.read(fields)` for up to 32 fields in the top document.
- Use `page.fill(css, value)` for ordinary input and `page.click(css)` for clicks. Call `await page.login({ url, timeoutMs: 120000 })` during a user-initiated action. Page operations pause for manual sign-in. Close the window to continue or press Esc to cancel. Caller timeouts still apply.
- `page.screenshot()` returns a base64 PNG up to 4 MiB. `page.network()` drains up to 100 records containing origin, method, type, status or a blocked flag. Each requires a separate grant. Protect screenshots and logs.

### Grant access and connect the provider

Replace `lab` with an enabled provider and adapt both URLs and the template's `#balance` and `#unit` selectors. Run the gateway in Desktop and check for `state: loaded` and `browser: true` in `plugin status`. To debug the target site replace `--browser fixture` with `--browser '["https://example.org"]' --body '{"url":"https://example.org/account"}'`.

```sh
miwu plugin install ./demo-browser --dry-run
miwu plugin install ./demo-browser --confirm
miwu plugin grant-browser demo-browser --data '{"origins":["https://example.org"],"shared":false,"screenshots":false,"network":false}' --confirm
miwu plugin status demo-browser
miwu balance add lab --data '{"type":"plugin","id":"web","pluginId":"demo-browser","connectorId":"balance","options":{"url":"https://example.org/account"}}' --show both --confirm
miwu balance refresh lab
```

Use one exact origin per line in Plugin Settings. Specify up to 32 HTTPS or HTTP loopback origins, including necessary redirects and assets. Omit paths, wildcards and credentials. Grant replaces all sites and flags. Omitted flags default to false. Clearing sites or revoking disables access and retains persistent session data. Grant again after reinstall, update or rollback.

## Loading flow

When the gateway starts, miwu reads the `plugins` array and processes each extension whose `enabled !== false` in order:

1. miwu loads `apps`, `coreGateway.virtualModelProfiles`, `coreGateway.config` and `coreGateway.providerPlugins` for the enabled surfaces.
2. When any enabled surface needs JavaScript to register capabilities, the extension module is loaded. `module` must resolve to a concrete local JavaScript file path — for example an absolute path, a `~/` path, or a `./...` path relative to the miwu config directory.
3. Any extension that loads JavaScript through `module` must explicitly declare the `trusted-code` permission. The permission is not an OS-level sandbox; it scopes the miwu plugin API and makes the "executing local code" trust boundary explicit.
4. If no `module` is configured, miwu no longer loads a built-in fallback extension.
5. A module can export a function, or an object containing `setup(ctx)` or `activate(ctx)`.
6. On stop, miwu runs `stop` and `onStop` hooks in reverse order, then closes the HTTP backends and SQLite stores registered by that extension.

Common module shapes:

```js
"use strict";

module.exports = {
  async setup(ctx) {
    ctx.logger.info("extension loaded");
  },
  async stop() {
    // Optional: release resources owned by the extension.
  }
};
```

You can also export the setup function directly:

```js
"use strict";

module.exports = async function setup(ctx) {
  ctx.logger.info(`loaded ${ctx.pluginId}`);
};
```

`setup(ctx)` or `activate(ctx)` can call `ctx.register...` methods directly, or return a registration object. Returned registrations support `apps`, `gatewayRoutes`, `gatewayRequestTransforms`, `providerAccountConnectors`, `coreGateway`, `virtualModelProfiles`, `stop`, and `onStop`.

## ctx reference

`setup(ctx)` receives these common fields and helpers:

| Field or method | Description |
| --- | --- |
| `ctx.pluginId` | Current plugin ID |
| `ctx.pluginConfig` | Custom value from `plugins[].config` |
| `ctx.config` | Current miwu AppConfig snapshot |
| `ctx.logger` | `debug/info/warn/error` logger prefixed with `[plugin:<id>]` |
| `ctx.paths.configDir` | miwu config directory |
| `ctx.paths.dataDir` | miwu data directory |
| `ctx.paths.pluginDataDir` | Private data directory for this plugin |
| `ctx.registerGatewayRoute(route)` | Register a local HTTP route on the miwu gateway |
| `ctx.registerHttpBackend(backend)` | Start a local HTTP backend and return `{ url, host, port }` |
| `ctx.registerGatewayRequestTransform({ id, transform })` | Modify a gateway request body, headers or routed model |
| `ctx.registerApp(app)` | Add an entry to the built-in browser app list |
| `ctx.openSqliteStore(options)` | Open a SQLite store under the plugin data directory |
| `ctx.browser` | Navigate, interact with and read authorized sites |
| `ctx.registerProviderAccountConnector(connector)` | Register a provider balance or quota connector |
| `ctx.registerCoreGatewayProviderPlugin(plugin)` | Inject a provider plugin into the core gateway |
| `ctx.registerCoreGatewayVirtualModelProfile(profile)` | Inject a virtual model profile into the core gateway |

Provider account connector `resolve(request)` receives `request.fetchProviderAccountJson({ endpoint, method, requestOrigin, credentials, headers, body, timeoutMs })`. It runs the request through miwu Desktop's built-in browser session, so `credentials: "include"` can send browser cookies for same-origin account APIs.

Gateway route handlers also receive helper functions:

| Helper | Description |
| --- | --- |
| `helpers.readBody(request)` | Read request body as a `Buffer` |
| `helpers.readJson(request)` | Read and parse JSON request body |
| `helpers.sendJson(response, statusCode, body)` | Send a JSON response |

`registerGatewayRoute` defaults to `auth: "gateway"`. If miwu has API keys configured, requests must include `Authorization: Bearer <key>` or `x-api-key: <key>`. Use `auth: "none"` only for debugging or local public status routes.

## Create your first extension

Create a directory such as `~/miwu-extensions/hello-extension`:

```text
hello-extension/
  plugin.json
  index.cjs
```

`plugin.json` lets miwu's local extension picker discover the extension ID, name, and entrypoint:

```json
{
  "id": "hello-extension",
  "name": "Hello Extension",
  "module": "index.cjs",
  "surfaces": ["apps", "gateway"],
  "permissions": ["trusted-code", "apps", "gateway-routes", "http-backends"],
  "apps": [
    {
      "id": "hello-status",
      "name": "Hello Status",
      "url": "http://127.0.0.1:3456/plugins/hello"
    }
  ]
}
```

`index.cjs` registers a status route and an echo backend.

```js
"use strict";

module.exports = {
  async setup(ctx) {
    ctx.registerGatewayRoute({
      auth: "none",
      id: "hello-status",
      method: "GET",
      path: "/plugins/hello",
      handler(_request, response, helpers) {
        helpers.sendJson(response, 200, {
          ok: true,
          plugin: ctx.pluginId,
          message: ctx.pluginConfig?.message || "hello from miwu"
        });
      }
    });

    const backend = await ctx.registerHttpBackend({
      id: "hello-echo",
      async handler(request, response, helpers) {
        const body = request.method === "POST"
          ? (await helpers.readBody(request)).toString("utf8")
          : "";

        helpers.sendJson(response, 200, {
          method: request.method,
          path: request.url,
          body
        });
      }
    });

    ctx.logger.info(`hello backend listening at ${backend.url}`);
  }
};
```

This exposes:

- `GET /plugins/hello`: a route mounted directly on the miwu gateway to verify that the plugin loaded.
- A local echo backend: miwu assigns a free port automatically.

## Install the extension

Run these commands from the parent directory. Review the source and permissions before confirming installation.

```sh
miwu plugin check ./hello-extension
miwu plugin debug ./hello-extension --path /plugins/hello --confirm
miwu plugin install ./hello-extension --dry-run
miwu plugin install ./hello-extension --confirm
```

You can also install from the desktop app.

1. Open **Extensions**.
2. Add an extension and choose a local extension directory.
3. Select the `hello-extension` directory.
4. Save the config.
5. Open **Server** and restart the gateway.

miwu stores runtime configuration in SQLite. Use the CLI or desktop app to write these settings. The following JSON illustrates the saved fields.

```json
{
  "plugins": [
    {
      "id": "hello-extension",
      "enabled": true,
      "module": "/Users/you/miwu-extensions/hello-extension/index.cjs",
      "surfaces": { "apps": true, "gateway": true, "provider": false },
      "permissions": ["trusted-code", "apps", "gateway-routes", "http-backends"],
      "config": {
        "message": "hello from my config"
      }
    }
  ]
}
```

Restart the gateway after saving the extension config. See [Config database location](/en/configuration/configuration-file/).

The local directory picker recognizes entry metadata from:

- `plugin.json`
- `miwu-plugin.json`
- `.miwu-plugin/plugin.json`
- `.codex-plugin/plugin.json`
- `main`, `miwu.module`, or `miwuPlugin.module` in `package.json`

If no manifest or package.json exists, miwu tries `index.cjs`, `index.mjs`, `index.js`, `plugin.cjs`, `plugin.mjs`, or `plugin.js` in the selected directory.

## Debug extensions

Start with `miwu plugin debug ./hello-extension --mode setup --confirm` and inspect `routes`, `apps` and `logs`. Test the route with `--path /plugins/hello`. Use `--timeout 5000` to limit runtime and `--json` to read `error` from stderr on failure. The following steps cover testing from source and on the live gateway.

### 1. Check syntax first

For CommonJS extensions:

```bash
node --check ~/miwu-extensions/hello-extension/index.cjs
```

If the extension depends on npm packages, install them in the extension directory and make sure Node can resolve the entrypoint.

### 2. Start miwu from source

From the miwu repository root:

```bash
npm install
npm run dev
```

`ctx.logger.info/warn/error` output appears in the terminal that started miwu, with a prefix such as `[plugin:hello-extension]`.

### 3. Verify the Gateway route

After the gateway starts, request the status route:

```bash
curl http://127.0.0.1:3456/plugins/hello
```

If the route uses the default `auth: "gateway"` and miwu has API keys configured:

```bash
curl -H "Authorization: Bearer <MIWU_API_KEY>" http://127.0.0.1:3456/plugins/hello
```

You can also use:

```bash
curl -H "x-api-key: <MIWU_API_KEY>" http://127.0.0.1:3456/plugins/hello
```

### 4. Verify the HTTP backend

While the gateway is running, request the local backend at the logged `backend.url`. Debug sessions close temporary backends on exit.

### 5. Common issues

| Symptom | What to check |
| --- | --- |
| Extension does not load | Check `plugins[].enabled`, `plugins[].module`, and terminal errors prefixed with `[plugin:<id>]` |
| `GET /plugins/hello` returns 404 | Restart the gateway and confirm `path` or `pathPrefix` starts with `/` |
| Response is 401 | Routes require gateway API key by default; set `auth: "none"` for debug routes |
| Code changes do not apply | Wrapper plugins reload when the gateway restarts; only restart miwu if the process is stuck |
| Port is already in use | Omit `port` in `registerHttpBackend` so miwu can allocate one automatically |

## Security notes

- Use `auth: "none"` only for status pages, health checks, or local debugging routes.
- Do not log API keys, OAuth tokens, cookies, or complete request headers.
- Prefer `ctx.paths.pluginDataDir` for files written by your extension.
- Validate all external input returned by `readJson`.
- When proxying to external upstreams, handle headers explicitly so local auth material is not forwarded to untrusted services.

## Trusted applications (`application-v1`)

`application-v1` is miwu 4.0's isolated application runtime for local pages with optional storage and model-scoped gateway access (see `examples/applications/counter/`).

- **Package & handler**: Ship `plugin.json` (`"runtime": "application-v1"`) and a single-file ESM entry exporting a default `ApplicationHandler(input, context)`:
  - `input`: `{ method, path, body }`;
  - `context`: `{ app: { id }, storage: { get, set }, gateway: { chat } }`;
  - return value: `{ type: "html" | "text" | "json", body: string }` (use relative URLs inside pages).
- **Isolation & limits**: Runs in a separate child process with Node `--permission --allow-fs-read=<file> --max-old-space-size=96`, served over a loopback HTTP backend with a random 48-hex-character path prefix and strict CSP (`default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`), capped at `256 KiB` request, `1 MiB` response, 16 concurrent requests, and 60s timeout.
- **Permissions & storage**: Requires `trusted-code`, `apps`, and `http-backends`. Optional `browser` enables separately granted Desktop page access. Optional `sqlite-store` provides per-app KV storage (`<DATADIR>/applications/<sha256(id)>/app.sqlite`, max `256 KiB` per value).
- **Per-model gateway grant**: Gateway access is disabled by default. In **Advanced → Extensions**, open the app's settings to bind a dedicated **API KEY** and select **Allowed models** for `gateway.chat(model, messages)`. The host retains the key, and updating, rolling back, or clearing the grant revokes access immediately.

> Process isolation and Node permissions limit blast radius but cannot sandbox all malicious behavior. Install only code from sources you trust.

## Distribution and marketplace manifests

Under **Advanced → Extensions → Install**, the marketplace defaults to **trusted apps** (`application-v1` and pure static app entries). Enable **Developer options · local folders and legacy plugins** to reveal legacy executable plugins and click **Choose folder** for local installs.

- **Integrity & revocation**: Marketplace catalogs and downloadable modules require HTTPS and mandatory SHA-256 `integrity` digests verified both on download and before loading. Catalogs may declare a top-level `revokedSha256` list to block revoked builds on subsequent loads after refreshing.
- **Manual updates & rollback**: Updating an extension requires confirming the new version and permissions. miwu keeps `previousRelease` locally so you can roll back (`↶`) from the list. Updating or rolling back clears any granted application gateway key.
- **Local directory distribution**: Ship `plugin.json`, the JS entry, and bundled dependencies in a ZIP or repository; miwu loads directly from the chosen folder, so keep it in place after installing.

See the [canonical authoring JSON Schema](/schemas/plugin-marketplace.schema.json). Minimal layout:

```text
marketplace/plugins.json
plugins/example-usage/index.cjs
```

`marketplace/plugins.json`:

```json
{
  "revokedSha256": [],
  "plugins": [
    {
      "id": "example-usage",
      "name": "Example account usage",
      "description": "Provider account usage connector",
      "module": "../plugins/example-usage/index.cjs",
      "integrity": "sha256-<digest>",
      "surfaces": { "apps": false, "gateway": false, "provider": true },
      "permissions": ["trusted-code", "provider-account-connectors"]
    }
  ]
}
```

- Catalogs and modules require HTTPS; relative module paths resolve against the catalog URL and support `.cjs`, `.mjs`, and `.js`.
- `module` must be self-contained: the downloader fetches one file without installing npm packages or sibling files. Use local folder distribution for multi-file plugins.
- Compute `integrity` with `shasum -a 256 index.cjs` and update it whenever the module changes.
- `dependencies` declares plugin dependencies (not npm packages); `apps` lists entries like `{ "id": "status", "name": "Status", "url": "/plugins/status" }`; `capabilities` is a string array.
- Set `MIWU_PLUGIN_MARKETPLACE_URL` before starting miwu to point to your own HTTPS catalog.

### External CLIs in desktop plugins

A desktop process may have a different PATH from a terminal. Support explicit executable paths and check their existence. For a confirmed Node.js entry script, use `process.execPath` and set `ELECTRON_RUN_AS_NODE=1` when running in Electron. Run native executables directly. Pass arguments as an array to `execFile` or `spawn`; avoid putting credentials in shell strings or logs.
