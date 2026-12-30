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

Importing a local account creates authentication middleware managed through the provider settings. The Extensions page hides these entries. When adding your own `providerPlugins`, avoid the reserved prefixes `miwu-local-agent-` and `ccr-local-agent-` so your entries remain visible.

Prefer **`application-v1` trusted apps** for standalone local UIs and lightweight tools; use Wrapper or Core plugins when integrating gateway routes or provider usage connectors.

`plugins[]` is the install unit for an extension package. One package can expose three independent runtime surfaces:

| Surface | Config key | What it enables |
| --- | --- | --- |
| App | `surfaces.apps` | Built-in browser entries from `apps` or `ctx.registerApp` |
| Gateway | `surfaces.gateway` | Gateway routes, request transforms, HTTP backends, core gateway config, and virtual model config |
| Provider | `surfaces.provider` | Core provider plugins and provider account connectors |

For backward compatibility, all three surfaces are enabled by default. You can set a surface to `false` to keep the package installed but disable that capability. A static App entry can declare only `apps` without configuring `module`; a dynamic App entry can still be registered from JavaScript through the App surface, and must declare `trusted-code`.

## Direct accounts

Open **Direct accounts** in **Providers** and sign in with the official Claude Code or Codex CLI. Select **Use once** or set a separate default for each client. On desktop, you can change defaults from the tray context menu. **Use once** opens a system terminal on desktop. The web UI copies a command. Run it in your current terminal to keep the project directory.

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

### Switch an agent’s login

Under **Configuration → Add agent → Codex → Switch account**, choose a saved login. Manual switching updates the login file and keeps settings and history. Claude Code supports this with file-based credentials. Configure gateway routing separately under **Extensions → Account scheduler**.

On desktop, set **Auto-switch accounts** separately for each client. Existing settings retain their enabled state and default to switching at exhaustion. You can also set a percentage threshold. A switch requires a confirmed reading at or below the threshold in any window. All windows of the next account must exceed it.

- **Most quota left** (default) prefers the highest minimum remaining percentage across windows.
- **Earliest reset** compares weekly quotas first. For example, an eligible account with 30% left resetting tomorrow takes precedence over one with 90% left resetting in five days, even if the latter's five-hour window resets sooner. Other periods apply when weekly quotas are absent. Tied or missing dates fall back to most quota left. New Codex and Pi pool tasks use this strategy on their first turn. Active tasks wait for the threshold.
- **Round robin** starts after the current account and wraps around in group selection order, filename order or saved login name order.

By default, Codex switches only inside pool tasks. **Also switch the Codex system login automatically** enables a separate desktop check every minute. At the threshold, miwu waits for pool CLIs to exit, rechecks quota and updates `auth.json`, keeping the last login in `auth.json.miwu-previous`. Switching stays within ungrouped logins in the same folder or the saved login list. Turning off auto-switching revokes this option and retains the strategy and threshold.

### Bind a proxy pool and pin an exit IP

Open **Configuration → Add agent → Codex → Switch account** and select **New proxy pool**. The same controls appear in **Direct accounts** and **Account scheduler**. Codex and Claude Code can use separate pools or share one. On macOS, use an isolated login for Claude Code.

1. Name the pool and paste one HTTP or HTTPS proxy per line, such as `127.0.0.1:7890` or `https://user:password@proxy.example:8443`. URL-encode special characters in credentials.
2. Enter an optional exit IP or select **Check IP** to contact [Cloudflare Trace](https://developers.cloudflare.com/fundamentals/reference/cdn-cgi-endpoint/) through the node without sending account details. Select **Save and bind**. Each new identity gets a node with the fewest assignments and keeps it on subsequent calls.
3. Use **Exit IP** under a folder or browser login to pin a node or return to automatic assignment. A Codex member in the same workspace shares one assignment across both lists. The IP field labels the node. A fixed public IP requires a proxy with a static exit.
4. For the first launch, select **Launch current login via proxy** on desktop or run `miwu account run codex --pool` from the project directory. For file-based Claude Code logins use `miwu account run claude --pool`. The current system login must belong to a bound pool. Its native home and your direct default stay unchanged.

An exclusive node accepts one manually assigned identity. If every node is exclusive, unassigned accounts cannot connect. Optional Cloudflare verification caches a successful check for 60 seconds and blocks new model requests on failure or IP mismatch. Separate nodes can still share a public IP.

### Launch projects with Codex login groups

Open **Configuration → Add agent → Codex → Switch account → New group**. Only select accounts that may share conversation history, code and tool results. Groups, proxy assignments and project bindings stay on this machine. A folder entry and a saved login for the same member and workspace count once. Saved credentials take precedence. The official client can refresh a managed login near expiry or after a 401. Replace expired folder files or sign in again. miwu leaves those files intact.

```bash
miwu account groups
miwu account run codex --pool --group work
miwu account bind codex work
miwu account run codex --pool
miwu account unbind codex
miwu account run pi --pool --group work --model gpt-5.4
```

Use your group name or ID and an available model. Directory bindings apply to the exact directory and agent. Pi also supports `bind pi`. An explicit group takes precedence. Both clients require a bound Codex proxy pool and default to the first recognized Codex member in selection order. Pi requires a group and model ID, uses a temporary provider configuration and stores sessions by group. Direct `--account` sessions stay pinned.

**In-task switching** checks quota every minute in active pool sessions when enabled. HTTP 429 and supported stream errors trigger verification. Ungrouped Codex sessions follow manual changes to the system login. Their automatic candidates are ungrouped members of the same folder. Other saved logins are excluded. Named groups ignore system login changes. In-task switching leaves the system `auth.json` intact.

- The client includes completed tool results in its next request. Before delivery the native pool tries at most three distinct identities per request, pairing credentials and proxies.
- After partial output, Codex and Pi with a stable thread ID can attempt one native reconnect. You may see `Reconnecting` and unfinished text may be regenerated. Missing tool results, expired reconnects, uncertain server actions and account-specific server references prevent automatic replay.
- Grouped gateway profiles stream text immediately. If an explicit account quota error interrupts a single plain-text Chat Completions or Gemini reply, miwu can send the conversation, partial text and tool results to another group member with an automatic request for the missing text. The reply continues on the same stream. Models may repeat or rephrase text. Catalog CLIs also support single text blocks in Messages and in Responses with full input and explicit `store: false`. Claude Code Messages and Grok Responses rely on client retries.
- The gateway keeps a bounded copy of delivered text. It stops joining replies on tool calls, server actions, structured output, stored references and unknown events. WebSockets, uploads and pinned requests are excluded.

**Native Codex pool sessions** use a temporary `miwu_pool` provider. The CLI may display a different sign-in status from the account serving a request. Sessions and configuration stay in the original directory and `config.toml` stays intact. Launch once with the updated version. New requests stop if the login is unknown or the pool is unbound.

**Claude Code file logins** defer automatic switches until pool CLIs exit. A confirmed manual switch ends interactive sessions and starts new ones in the same terminals. Claude commands with native arguments or redirected input or output block switching until exit. Sessions using `--account` or a specific direct default only follow node changes for that account. Separately launched clients and browsers are unaffected.

miwu stores proxy settings in the local account database separately from scheduler policies. Quota reads, auto-switch checks and new managed gateway requests also use the assigned node. Use trusted proxies. CLI processes and their children may receive proxy access through environment variables.

Removing a node reassigns its accounts. Changing or unbinding a pool clears that client's assignments. Unbind all clients before deleting a pool.

## Built-in account scheduler

In **Extensions → Account scheduler**, save your policies and turn on the switch. The gateway then uses the policies to select accounts for requests. Turning off the switch restores legacy routing. Upgrades preserve policies and turn off the switch for installations explicitly configured to record decisions only. Turn it back on to apply those policies to traffic. The managed gateway owns the runtime state. A standalone Rust gateway rejects enabled scheduler settings.

Once enabled, open **Extension pages → Account scheduler** in the sidebar, search the command palette, or select **Open page** on the extension card. Disabling the plugin removes these entries. You can manage accounts and edit limits while the gateway is stopped. Local Agent account switching keeps its own settings.

**Accounts** lists enrolled Codex and Claude Code logins, scheduling state, concurrent requests and limits, usage, caps and dispatch counts. Usage shows the highest percentage across valid windows, or — when unknown. Ordinary API key traffic is excluded. **Recent decisions** keeps the last 30 dispatched account requests since gateway startup. Each attempt counts separately.

### Schedule accounts by group

In **Account management**, choose a client and click **New group**. Enter a name, choose a **Group strategy**, check the imported accounts to include and save. **Priority** follows the order in which you check accounts. Only include accounts allowed to share request content.

Each client can have multiple groups with one active at a time. After you switch groups and save, new requests use only available members of the selected group. Individual concurrency and usage limits still apply. Choosing **No group** or deleting the active group keeps the checked accounts and restores the default strategy. Cancel discards pending group changes.

Scheduler groups are separate from native login groups. Existing access restrictions from earlier versions remain in effect.

### Import accounts from a folder

1. Open **Extensions → Account scheduler → Account management** in the desktop app. Choose a client and the folder shared with **Switch account**. Use one JSON file per account. Codex accepts subscription credentials in `auth.json` format. API-key-only files are excluded. Claude Code with file storage accepts `.credentials.json` and requires its official CLI for identity checks. On macOS, Claude Code uses Keychain, so only existing accounts are available. The web app can manage existing accounts and proxy pools.
2. Optionally select or create a proxy pool and pin individual exits. **Import and select** immediately saves a private copy without changing the source file or system login. Importing the same account selects its existing copy without replacing credentials. Set individual limits, then click **Save settings** or **Enable and save** to start scheduling. Deselect and save to pause. Unlinking the folder preserves imported copies.
3. For **Codex**, select a model under the new `Codex-OAuth` provider in a profile or rule. The name gets a numeric suffix on collision. The pool defaults to `smart` and `turn`. Your default route is unchanged. Adjust models from the local catalog in provider settings. These logins can only target the official Responses backend.
4. **Claude Code** creates a `Claude-OAuth` provider with a numeric suffix if the name is taken. It defaults to `smart` scheduling and `session` affinity, keeping the current account while it remains eligible. The official CLI handles sign-in and token refresh.

Each Codex account has a separate `CODEX_HOME` and local `auth.json` managed by the [Codex CLI](https://developers.openai.com/codex/auth/). The gateway reads quota and refreshes expiring logins through [App Server](https://developers.openai.com/codex/app-server). Concurrent refreshes for the same account are coalesced. A 401 allows one refresh within the attempt budget. A 429 cools down the account until the retry or reset time. Limits reported after streaming begins affect subsequent selections. You can also check quota manually. Protect the local miwu data directory. Tokens stay out of settings, cloud sync and the UI.

Each Claude Code account has a separate `CLAUDE_CONFIG_DIR`. The panel shows the latest readings and reset times from the [status line](https://code.claude.com/docs/en/statusline) or official CLI rate limit events. Readings may be absent until the first API response. Collect readings before enabling strict quota checks. When a [StopFailure](https://code.claude.com/docs/en/hooks) limit event has no known reset, the account is skipped for five minutes. The official CLI handles Claude Code model requests under the [Claude Code authentication terms](https://code.claude.com/docs/en/legal-and-compliance).

### Use Claude-OAuth in native Claude Code

1. In **Extensions → Account scheduler → Account management**, select your existing Claude Code accounts, then click **Enable and save**. One login works. Select at least two for failover. Include only accounts authorized to receive the full conversation, file contents and tool results.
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

In **Extensions → Account scheduler → Routing policies**, choose a strategy such as **Earliest reset**, a default concurrency limit (1–10,000) and a default usage cap (1–100%). In **Account management**, select an account and enter individual limits. Clear either field to inherit its default.

For example, with concurrency 2 and a usage cap of 80%, the gateway skips the account when two requests are in flight or any current window reaches 80%. Missing data allows scheduling unless **Skip accounts without current usage data** is enabled. The scheduler saves defaults in `accountPolicy` and overrides by login ID in `accountLimits`. These settings apply to gateway logins and leave local Agent switching unchanged.

### Existing gateway settings

Set `id`, `priority`, `weight` and `limits` on provider credentials. Smaller priority numbers run first. The `priority` policy defaults to position and compares projected utilization, allowing overflow when every first-tier candidate reaches 80%. Other strategies default to tier 1.

- `earliest-reset` prefers the earliest weekly reset among eligible accounts in the same priority tier. An account resetting tomorrow takes precedence over one resetting in five days, even if the latter’s five-hour quota resets first. Other periods apply when weekly quotas are absent. Known times come first. Ties or missing times fall back to the highest remaining percentage. Usage caps, concurrency limits, cooldowns and affinity still apply.
- `weighted` applies smooth weighted round robin within an eligible tier. Healthy keys weighted 3 and 1 receive 75 and 25 of 100 requests with affinity off and no failures.
- `smart` favors healthy accounts with earlier large-window resets. Short windows at 90% and any window at 98% receive lower preference. `usage` favors lower consumption. `pace` compares the most restrictive remaining percentage per hour across compatible units. `fastest` estimates a 200-token response from first-chunk latency and output speed.
- `turn` keeps tool results together. `session` prefers one account per session. Soft affinity requires a session identifier. Existing WebSockets and native response resources remain pinned.
- `providers` overrides defaults by provider ID. Map `providerId/credentialId` or `providerId/default` to a shared pool in `quotaPools`. Matching windows and concurrency use the strictest shared limit. `strictQuota` requires fresh readings. The last five percentage points below `hardUsagePercent` allow only one in-flight request.
- Select `group/coding` in requests, rules or profiles. Restricted profiles must allow the group and individual eligible members. Flat member weights are independent of credential count. `next-allowed-model` allows continuing the authorized model plan after exhaustion. Ordinary 400 errors, policy refusals, started streams and media operations are never replayed.

### Local accounts and diagnostics

Choose an API key or `authRef` per credential. The panel creates Codex references automatically. Kimi CLI references use enabled, imported provider IDs with separate local credentials. Both Kimi providers must use `https://api.kimi.com/coding/v1`. References to one login share concurrency, quotas and refresh. Disable reference rows and replace group targets in profiles before disabling the scheduler. Cloud sync removes references and disables providers that need rebinding.

```sh
miwu routing explain body.json --path /v1/chat/completions
miwu routing explain body.json --live --profile development
miwu routing explain --history-id 42
```

Static previews never advance rotation. Check `accountPlan.state` to confirm whether `--live` found the active scheduler. Log IDs replay routing against current rules. Missing bodies and unavailable historical state are marked uncertain. Request traces show reservations, queueing, cooldowns and settlement when logging is enabled.

Counters are process-local and reset on gateway restart or reload. Reported token usage reconciles reservations at stream completion. Missing usage retains the estimate. Delayed remote readings and separate gateway processes cannot guarantee a shared spending cap.

## Register workspace pages

Built-in and third-party plugins share the same page registry. Once enabled, a page appears under **Extension pages**, in the command palette and on the extension card. Disabling or removing its plugin removes the entries. If the page is open, the workspace returns to Extensions.

Click **Extension pages** to collapse or expand the sidebar group. The app remembers your choice on this device. If the group is collapsed, opening a page from the command palette or an extension card temporarily expands the group and scrolls to that page. The group collapses again when you leave extension pages.

**Static pages** belong in the `pages` array of `plugin.json`. Declare the `pages` permission and enable the `apps` surface. A page-only plugin works with the gateway stopped and needs neither a module nor the `trusted-code` permission.

```json
{
  "id": "team-models",
  "name": "Team models",
  "version": "1.0.0",
  "permissions": ["pages"],
  "surfaces": { "apps": true, "gateway": false, "provider": false },
  "pages": [{
    "id": "main",
    "name": { "zh": "团队模型", "en": "Team models" },
    "icon": "layers",
    "metrics": [{ "label": "Models", "value": 2 }],
    "sections": [{
      "title": "Catalog",
      "columns": ["Model", "Provider"],
      "rows": [["Alpha", "Lab"], ["Beta", "Lab"]]
    }]
  }]
}
```

**Dynamic pages** can be registered from a trusted wrapper’s `setup(ctx)` with `const update = ctx.registerPage(page)` or returned as `{ pages: [page] }`. Call `update(nextPage)` with a complete replacement using the same ID. Executable modules also need the `trusted-code` permission. Runtime pages disappear on gateway stop or plugin startup failure. See `examples/plugins/request-summary` and `miwu plugin sdk registerPage`.

The host renders components using the current language and theme. Page data cannot inject HTML, CSS or scripts. Page IDs are unique within a plugin. Use `plugin:<plugin ID>` for the main page and `plugin:<plugin ID>/<page ID>` for other pages. Keep credentials, private data and request bodies out of pages, forms and errors.

### Templates and native components

The built-in account scheduler page and third-party plugins use the same native components. See `examples/plugins/native-pages/pages.json` in the repository for complete examples of all five layouts.

| `layout` | Use | Content |
| --- | --- | --- |
| `dashboard` | Overview | Combine metrics, charts and compact tables |
| `data-table` | Logs | Fill the available height with searchable, sortable, paginated tables and tabs |
| `card-grid` | Services | Lay out the top-level blocks in a responsive grid |
| `settings` | Preferences | Center forms and notices within a readable width |
| `master-detail` | Inspector | Declare sections using `master-detail` items or pass a list of titled cards |

Existing `metrics` and `sections` continue to work. New pages use `blocks` with optional `badge`, `actions` and `footer`. Labels support plain text or `{zh, en}`.

| Category | Components and options |
| --- | --- |
| Content | `heading`, `label` and `text` with optional `tooltip`, plus `divider`, `badge`, `code` and `json`. The JSON tree takes a serialized string |
| Containers | `card`, `stack` and `grid` nest `blocks`. Each `tabs` or `master-detail` item includes `id`, `title` and `blocks` |
| Data | `list`, `metrics`, `progress`, `table` and `chart`. Charts use `line`, `bar` or `donut` as the `kind` with `items: [{label, value}]` |
| Feedback | `loading`, `empty` and `alert`. Alerts support `info`, `warning` and `error` |
| Actions | `button.action` or `actions.items` supports local `copy`, `dialog`, `drawer`, `popover` and runtime `command` actions |
| Forms | `form.fields` accepts `input`, `textarea`, `number`, `slider`, `date`, `search`, `checkbox`, `switch`, `select`, `radio` and `segmented`. Set `submit` to a command |

Table columns use `key` to read row properties. Types are `text`, `code`, `number`, `badge`, `percent`, `progress`, `time` and `duration`. Use 0–100 for percentages and milliseconds for timestamps and durations. Configure `sortable`, `copyable`, `pageSize`, `rowActions` and `sort: {key, direction}`. Search appears above eight rows unless overridden by `search`.

Set `options: [{value, label}]` on a column to localize string values. The scheduler uses this to display `earliest-reset` as “Earliest reset”. Users can search for either the label or the raw value. Row actions receive the raw value.

### Handle page actions

```sh
miwu plugin init ./demo-page --template page
miwu plugin docs pages
miwu plugin sdk PluginPageBlock
miwu plugin sdk PluginPageAction
miwu plugin sdk --types > ./demo-page/miwu.d.ts
miwu plugin check ./demo-page
miwu plugin test ./demo-page --confirm
```

Replace the generated module with this example to try an in-memory threshold setting.

```js
module.exports = ctx => {
  let limit = 80;
  const view = () => ({
    id: "main",
    name: { zh: "额度提醒", en: "Quota alert" },
    layout: "settings",
    blocks: [
      { type: "progress", label: "Threshold", value: limit },
      {
        type: "form",
        fields: [{ type: "slider", key: "limit", label: "Threshold (%)",
          min: 1, max: 100, required: true, value: limit }],
        submit: { id: "save", label: { zh: "保存", en: "Save" }, icon: "save" }
      }
    ]
  });
  const update = ctx.registerPage(view(), ({ actionId, values }) => {
    if (actionId !== "save") return;
    limit = values.limit;
    update(view());
  });
};
```

The handler in `ctx.registerPage(page, handler)` receives `pageId`, `actionId`, `values` and an optional `row`. Command IDs must be unique per page. The host checks that the action is declared and validates row snapshots, field bounds and options. Only enabled fields are submitted. Set `confirm` for a prompt. Destructive buttons require confirmation by default. Plugins remain responsible for authorization and persistence. The host routes events to the owning plugin. Reusing a built-in action ID cannot grant access to account management.

Each plugin supports six pages. Each serialized page has a 65,536-character limit, up to 96 components and six nesting levels below the root. Each metric group allows four items, each table ten columns and 200 rows, and each form 32 fields. The old `sections` array still supports six tables. See `examples/plugins/native-pages` and `examples/plugins/request-summary` for complete examples.

## Develop, install and debug plugins with the CLI

For desktop-only installs, replace `miwu` with the full `miwu-app` path from Settings. `plugin docs` includes the offline development guide.

`check` reads metadata and checks entry syntax. Review source and permissions before running commands with `--confirm`. Debug runs use temporary data. Plugin code still has your user's OS and network access.

```sh
miwu help plugin develop --json
miwu plugin init ./hello --template route
miwu plugin check ./hello
miwu plugin test ./hello --confirm
miwu plugin debug ./hello --path /plugins/hello/health --config '{"message":"test"}' --confirm
miwu plugin install ./hello --dry-run
miwu plugin install ./hello --confirm
miwu plugin status hello
```

Add `--watch` to keep watching the plugin directory after the first run. Saving code or manifest changes starts a fresh debug worker, even after a failed run. Press Ctrl+C to stop. Watch mode does not support `--screenshot`.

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

### Discover the SDK and test multi-step scenarios

```sh
miwu plugin sdk
miwu plugin sdk registerGatewayRequestTransform
miwu plugin sdk GatewayPluginRequestTransformInput
miwu plugin sdk --types > miwu.d.ts
miwu describe plugin test
miwu plugin test ./hello --confirm --watch --json
```

Declarations come from the runtime types. With `@types/node`, use `import type { Plugin, ApplicationHandler } from "./miwu"` to check your source. Provide JavaScript as the runtime entry.

`plugin init` generates `plugin.test.json`. This example checks registration and sends a request in one worker. Named cases use separate temporary storage. The timeout covers the whole case. Select a case with `--name health` or read a suite from stdin with `--file -`.

```json
{
  "tests": [{
    "name": "health",
    "config": { "message": "ready" },
    "steps": [
      { "request": { "mode": "setup" }, "expect": { "state": "loaded" } },
      { "request": { "path": "/plugins/hello/health" }, "expect": { "status": 200, "body": { "message": "ready" } } }
    ]
  }]
}
```

Object assertions match a recursive subset. Arrays match length and order. Explicitly assert the status of expected HTTP errors. Read failures from `results` on stdout. A failed single run exits 1. Watch mode emits one JSON report per run, so check `ok`. Manifest, syntax and suite errors go to stderr.

Run `miwu plugin test ./examples/plugins/route-meter --confirm` from the repository root for a transform and route sharing SQLite state. Use `mode: "connector"` with `fixture` to simulate a JSON balance response. Browser cases require Desktop and use a temporary fixture page. Use synthetic data because trusted code retains OS and network access.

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
- **Local directory distribution**: Ship `plugin.json`, the JS entry, and bundled dependencies in a ZIP or repository; miwu loads directly from the chosen folder, so keep it in place after installing.

### Manage releases and updates

Opening **Extensions** checks the catalog for installed marketplace plugins. The catalog is cached for five minutes. **Check for updates** refreshes it immediately. Checks fetch metadata only. Offline mode shows cached releases and requires locally cached modules.

- Choose **Update to** or **Manage versions** on a card to review release notes, permissions and dependencies. **Update all** skips pinned versions. Confirm trust before installing code. A failed module check leaves the entire batch of settings unchanged.
- The default is the newest stable release compatible with this miwu host. Select a pre-release explicitly to receive newer pre-release suggestions too. Updates preserve the runtime and leave local directories alone.
- **Pin version** pauses regular upgrades. You can still select an exact release manually. Switching versions preserves settings, enabled state and pinning, and clears browser and model grants. **↶** restores the previous entry point, permissions and surfaces for that plugin. Dependencies must remain compatible. Withdrawn builds cannot be restored.
- Theme plugins use a separate catalog. Install a newer bundled theme or import another version with the same ID from a file. You can restore the previous manifest without resetting your theme choices.

### Publish multiple versions

Include one complete `plugins[]` entry for each release with the same `id`, a distinct SemVer `version` and a permanent download URL. Optional `engines.miwu` uses npm version ranges. Write `changelog` as plain text. Legacy labels remain installable but do not participate in version comparisons. Conflicting records for the same ID and version are excluded. A dependency can specify an exact build with `{ "id": "helper", "integrity": "…" }`.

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
      "version": "1.2.0",
      "engines": { "miwu": "^4.0.0" },
      "changelog": "Show monthly usage by account.",
      "description": "Provider account usage connector",
      "module": "../plugins/example-usage/index.cjs",
      "integrity": "0000000000000000000000000000000000000000000000000000000000000000",
      "surfaces": { "apps": false, "gateway": false, "provider": true },
      "permissions": ["trusted-code", "provider-account-connectors"]
    }
  ]
}
```

- Catalogs and modules require HTTPS; relative module paths resolve against the catalog URL and support `.cjs`, `.mjs`, and `.js`.
- `module` must be self-contained: the downloader fetches one file without installing npm packages or sibling files. Use local folder distribution for multi-file plugins.
- Replace the zero-filled `integrity` placeholder with the digest from `shasum -a 256 index.cjs`. Update both the version and digest after changing the module.
- `dependencies` declares plugin dependencies (not npm packages); `apps` lists entries like `{ "id": "status", "name": "Status", "url": "/plugins/status" }`; `capabilities` is a string array.
- Set `MIWU_PLUGIN_MARKETPLACE_URL` before starting miwu to point to your own HTTPS catalog.

### External CLIs in desktop plugins

A desktop process may have a different PATH from a terminal. Support explicit executable paths and check their existence. For a confirmed Node.js entry script, use `process.execPath` and set `ELECTRON_RUN_AS_NODE=1` when running in Electron. Run native executables directly. Pass arguments as an array to `execFile` or `spawn`; avoid putting credentials in shell strings or logs.
