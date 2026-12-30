---
title: CLI installation and command reference
pageTitle: CLI installation and command reference
eyebrow: Quick start
lead: "For terminal and headless setups: install `@musistudio/miwu` via npm to run the gateway and web UI, connect providers, manage recipes and routing, use miwu Cloud, and launch local agents."
---

## `miwu` vs. the desktop command

| Command | Source | Primary use |
| --- | --- | --- |
| `miwu` | npm package `@musistudio/miwu` | Runs the native RestAI gateway and browser management UI without Electron, plus provider, recipe, routing, Cloud, and agent launch commands. |
| `miwu-app` | miwu Desktop app | Bundled CLI for configuration, live desktop actions and profile launches. |

Both distributions share the same local configuration directory (`config.sqlite`, `app-data/`) as well as miwu Cloud sessions and sync history.

## Use the desktop CLI with an AI assistant

Launch miwu Desktop once. In **Settings → General → Let AI use miwu**, select **Copy prompt** and give it to an assistant with local terminal access. The prompt guides the assistant through task-specific help and includes the full launcher path, so it also works in shells that did not inherit the new PATH. The desktop launcher runs on the bundled Electron runtime. No separate Node.js or npm installation is required.

On macOS and Linux, run:

```sh
"$HOME/.miwu/bin/miwu-app" help --json
```

In Windows PowerShell, run:

```powershell
& "$env:APPDATA\miwu\bin\miwu-app.cmd" help --json
```

Example instruction for an assistant:

> Use the command above to discover the available actions. Inspect providers, models and agents, then create an isolated Codex profile called Review. Preview with --dry-run, save and verify with agent get. Keep credentials hidden and leave global profiles unchanged.

Start with `help --json`. Use `executable` for subsequent calls and choose a group from `groups`. For example, `help agent --json` lists profile commands and `help agent add --json` includes accepted fields in `data.schema`. For desktop tasks, start with `help desktop --json`. Use `help rpc list --json` to list methods or `help rpc <method> --json` for one signature. Scripts that need the previous complete catalog can use `help --full --json`.

Replace `miwu` in the examples below with `miwu-app` or the copied executable path. Both commands prefer a running desktop in the same user's configuration directory, then a running CLI service. Offline edits take effect on the next start. Use `gateway status` to identify the active owner. Desktop access uses a local socket or Windows named pipe and requires no web server.

## Automate multi-step tasks

```sh
miwu doctor --json
miwu describe
miwu describe batch
miwu describe plugin test
miwu describe rpc getRequestLogs
```

Check `owner`, `gateway.ready` and `issues` in the doctor report. Ordinary plugin development works offline. Use `describe` to list commands with structured definitions. For other commands, use `help <group> <action> --json`.

### Save related changes together

Save this example as `plan.json`, replace the URL and check that the name `lab` is available. Each step is an argument array and can use resources created by earlier steps. See `describe batch` for supported edits. Use inline values within steps. Pass `-` to read the whole plan from stdin.

```json
{
  "steps": [
    ["provider", "add", "--name", "lab", "--url", "https://example.org/v1", "--model", "one"],
    ["model", "add", "lab", "two"],
    ["rule", "add", "alias", "--data", { "pattern": "test", "target": "lab/two" }]
  ]
}
```

```sh
miwu batch @plan.json --dry-run --json
miwu batch @plan.json --plan "<planId>" --confirm --json
miwu model list lab
miwu rule get alias
```

Preview is the default. Review each step's `fields` and `result` before replacing `<planId>` with the preview value. Preview again if the document, configuration revision or owner type changes. Use generated IDs from the commit as preview IDs can change. No edits are saved if a step fails validation. A commit can reload or restart a running gateway and replaces the latest Recipe undo checkpoint. Run the returned `rollback` argument array before another related edit to restore settings. External effects of plugin code cannot be undone.

### Wait, verify and troubleshoot

```sh
miwu wait gateway --ready --timeout 15000
miwu wait plugin hello --state loaded --timeout 15000
miwu logs list --status error --limit 10
miwu logs tail --limit 5 --timeout 30000 --json
miwu request --key-id "<id>" --model lab/two --prompt "hello" --trace --confirm
```

`logs tail` starts with new rows and emits one JSON object per line. Resume with `--after <id>`. It waits for one row by default and returns a nonzero exit with the cursor on timeout. `request` sends one potentially billable request through the local gateway. Use the ID from `key list` and only send authorized data. Tracing adds a random correlation header. Missing or sampled-out logs can yield `trace.matched=false`.

With `--json`, read `code` and `error` from the last stderr line. On `REVISION_CONFLICT`, reread settings and preview again. On `PROFILE_APPLY_INCOMPLETE`, check `details.clients`. Verify state before retrying a timed-out write or live request.

## Configure providers, models and agents

Set `UPSTREAM_KEY` in the environment first. Substitute your endpoint and model IDs. If a duplicate provider gets a numeric suffix, use the returned name in selectors.

```sh
miwu provider list
miwu provider presets
printf '%s' "$UPSTREAM_KEY" | miwu provider add --url https://api.example.org/v1 --name lab --model first --stdin
miwu model add lab org/second --data '{"contextWindow":128000}'
miwu model list lab
miwu agent types
miwu agent add codex --name Review --model lab/org/second --dry-run
miwu agent add codex --name Review --model lab/org/second
miwu agent get Review
miwu agent update Review --model lab/first
miwu gateway status
```

* `provider local` lists importable local accounts. Use `provider import-local <id>` to connect one. `provider probe lab --mode models` contacts the upstream with saved credentials. Connectivity tests may incur charges.
* `profile` aliases `agent`. New profiles default to isolated `miwu` scope. `agent apply --confirm` writes files for all enabled profiles, including global settings. Starting the gateway, launching an agent or editing keys in a running instance may also sync profile files. Use `agent open Review cli` for a managed launch or `run Review -- <args>` for a direct launch. Use `run` when a profile name matches a command.
* `key add --name Build` creates a gateway client key. Find its ID with `key list` and set limits with `key update <id> --data '{"limits":{"rpm":30}}'`. Management output masks credentials by default. Use `--show-secrets` only when needed. Logs, backups and custom fields may contain sensitive data.

## Find a command by desktop feature

Run `miwu help desktop --json` to list topics. In a topic, read `usage` for the workflow, `fields` for related settings and `methods` for available operations. Use `miwu help rpc <method> --json` for the argument schemas and an example. Pass `method.argv` as separate arguments to `executable` after substituting real IDs, URLs and paths. Check `requires`, `confirm` and the current build's `features` before proceeding. Leave account authorization and QR scanning to the account owner.

| Desktop area | Help topics | Available actions |
| --- | --- | --- |
| Overview and diagnostics | `overview`, `diagnostics` | Inspect usage, cost, balance, widgets, request bodies, sessions and tool traces |
| Providers and models | `providers` | Import accounts or manifests, refresh models, find references and replace targets before disabling |
| Agents | `agents` | Configure model slots and environment, preview global files, get launch commands and restore settings |
| Routing and Fusion | `routing`, `fusion` | Order global or profile rules, rewrite requests, set fallbacks, test scripts, mount tools and apply recipes |
| Keys, MCP tools and extensions | `keys`, `toolhub`, `extensions` | Rotate keys, set quotas, manage MCP servers and built-in tools, install and roll back extensions |
| Settings | `general`, `tray`, `bots` | Set up the gateway, proxy, theme, language, backups, tray and bot authentication |
| Browser, Cloud and windows | `browser`, `cloud`, `window` | Manage tabs, import logins, sync, share models, navigate, export PNG files and update |

```sh
miwu help desktop routing --json
miwu help rule add --json
miwu rule list --agent Review
miwu provider references lab
miwu help desktop diagnostics --json
miwu help rpc getRequestLogs --json
miwu help config schema BotGatewayRuntimeConfig --json
miwu help desktop window --json
```

## Provider balances, overview and tray

Use `miwu balance list` to find configured providers, built-in presets and credential IDs. For a provider with a preset, preview `miwu balance enable DeepSeek --show both --dry-run`. Use the actual provider name, check the endpoint and replace `--dry-run` with `--confirm`.

For a custom endpoint, substitute the provider's actual URL. `test` sends a request with the stored Bearer key by default for same-origin requests. Use `--auth none` for a public endpoint. Check the destination first, inspect the field paths and verify the mapped meters before saving.

```sh
miwu help balance add --json
miwu balance test lab --endpoint https://api.example.org/balance --confirm
miwu balance test lab --endpoint https://api.example.org/balance --remaining '$.data.left' --limit '$.data.total' --unit CNY --confirm
miwu balance add lab --endpoint https://api.example.org/balance --remaining '$.data.left' --limit '$.data.total' --unit CNY --show both --dry-run
miwu balance add lab --endpoint https://api.example.org/balance --remaining '$.data.left' --limit '$.data.total' --unit CNY --show both --confirm
miwu balance refresh lab
```

`--show both` includes the account in both panels and keeps other selections. Use `--credential <id>` for a credential override and `balance inherit` to restore inheritance. Use the snapshot's `selector` for filtering.

```sh
miwu overview list
miwu overview update account-balance --size 2:2 --variant compact --providers lab
miwu tray types
miwu tray preset balanced --dry-run
miwu tray preset balanced --confirm
miwu tray update account --variant arc
miwu tray set --tokens true --token-rate true --style compact
miwu tray list
```

The default `cards` style follows the tray. Other styles apply to the overview independently. `--providers` replaces the selection. Use `overview show lab` or `tray show lab` to include an account.

### Customize the overview layout

Charts and balance cards share a four-column grid in **Overview**. Hover over an item and drag its top handle onto another item to reorder. Drag the lower-right corner to resize. Release to save or press Escape to cancel. You can also focus a handle with Tab and use the arrow keys. Narrow windows stack the same order in one column.

Use **Customize layout** to add a chart or balance card, choose a style or account, hide items or remove them. **Split accounts** turns a group into independent cards that can sit between charts. Split cards use a fixed selection that excludes future accounts. Click **Save layout** to apply dialog changes.

With a desktop-only installation, replace `miwu` with the `miwu-app` path from Settings. Run `miwu overview list` for the combined `layout` and `configRevision`. Positions start at 0 and include hidden items. Use `charts` and `widgets` to look up the properties of each ID.

```bash
miwu help overview --json
miwu overview list
miwu overview update account-balance --size 2:2 --position 1
miwu overview add model-mix --id token-share --metric tokens --variant donut --size 2:2 --position 2
miwu overview move token-share 0
miwu overview update request-heatmap --dimension provider --variant flat --size 4:2
miwu overview disable token-share
miwu overview enable token-share
miwu overview remove token-share --confirm
```

For a batch edit, save and edit just the `layout` array from `list`. Preview with `miwu overview layout @layout.json --dry-run`. Include every ID exactly once as a string or an object such as `{"id":"account-balance","size":"2:1"}`. Width and height range from 1 to 4. Unfiltered compact balances need at least `2:2`. Omit a size to keep it. Remove `--dry-run` and pass `--revision <configRevision>` to guard against concurrent edits.

Use `overview split account-balance --providers '["lab","other"]' --confirm` to separate two cards, substituting selectors from `balance list`. The `--order` flag only sorts accounts inside a group. Use `overview reset-charts --confirm` to restore the charts or `overview reset --confirm` to restore the full layout. Both keep usage history.

## Develop, install and debug plugins

Run `miwu help plugin --json` to get the argument arrays under `plugin.templates` for all four templates. Pass the selected arrays to `executable`. Review the code and permissions before debugging and the installation preview before installing.

```sh
miwu help plugin develop --json
miwu plugin init ./hello --template route
miwu plugin check ./hello
miwu plugin debug ./hello --path /plugins/hello/health --config '{"message":"test"}' --confirm
miwu plugin install ./hello --dry-run
miwu plugin install ./hello --confirm
miwu plugin status hello
```

Use `miwu plugin docs` for the offline tutorial or see the [extension development guide](/en/extensions/). The debug worker uses temporary storage and executes code with your OS privileges. Local installations reference the source directory.

### Manage marketplace versions

Use `plugin updates` to check for releases, `plugin upgrade` to upgrade and `plugin update --data` to edit settings. Replace `example-usage` with an installed ID. Review the preview and pass its `plan` value when confirming. Preview again if the catalog selection or configuration changes.

```sh
miwu plugin updates
miwu plugin versions example-usage
miwu plugin upgrade example-usage --dry-run
miwu plugin upgrade example-usage --confirm --plan "<plan>"
miwu plugin install example-usage@1.2.0 --dry-run
miwu plugin pin example-usage --confirm
miwu plugin upgrade --all --dry-run
miwu plugin unpin example-usage --confirm
miwu plugin rollback example-usage --dry-run
```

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

## Discover inputs and run advanced actions

```sh
miwu help agent add --json
miwu config schema ProfileConfig
miwu config get Router
miwu config patch '{"observability":{"requestLogs":true}}' --dry-run
miwu config set Router.fallback.retryCount 2
miwu rpc list
miwu rpc describe getRequestLogs
miwu rpc call getRequestLogs '[{"page":1,"pageSize":10}]'
miwu rpc call getUsageStats '["24h"]'
```

`config schema` describes routing, virtual models, MCP, on-demand discovery, extensions, bots and tray settings. Read current values with `config get`. Use `patch` to merge objects recursively and replace arrays, `set` to change a field, `append` to add an array element and `unset --confirm` to remove an optional field or element. Paths are case-sensitive with zero-based indexes. Pass `--revision <configRevision>` to reject stale edits, especially for array indexes. Avoid writing back masked output.

Management commands write JSON to stdout. Pass inline JSON, `@file` or `-` for stdin. With `--json`, read errors from the last line of stderr. Failures exit nonzero. `rpc call` takes a positional array. Check `rpc describe` for schemas and confirmation requirements. `local` works offline, `runtime` requires Desktop or a CLI service, and `desktop` requires an open desktop app. Sign-in and native dialogs can still require human interaction.

## Install, upgrade, and uninstall

The npm CLI requires **Node.js 22.16+ on the 22.x line or Node.js 24+**:

```sh
node --version
npm install -g @musistudio/miwu@latest
miwu --help
```

Uninstall (preserves local config and SQLite databases):

```sh
npm uninstall -g @musistudio/miwu
```

If `miwu` is not found after installing, run `npm prefix -g`, verify the global `bin` directory is in `PATH`, and open a new terminal.

## First start

```sh
# Start in background and open browser UI
miwu ui

# Headless or SSH session
miwu ui --no-open
```

The management UI defaults to `http://127.0.0.1:3458` and the model gateway defaults to `http://127.0.0.1:3456`. The `miwu_web_token` in the management URL authenticates only UI / RPC access; create separate client keys under **Advanced → API KEY** for model gateway requests.

## Command summary

| Group | Subcommands | Purpose |
| --- | --- | --- |
| Service | `start` / `ui` / `serve` (alias `web`) / `stop` | Start, open, foreground-run, or stop the management server and gateway |
| Providers | `add` / `import-curl` / `scan` | Quick-connect providers, import cURL commands, scan local servers or credentials |
| Recipes & routing | `capabilities` / `schema` / `recipe` / `config` / `routing` | Validate, preview, apply, export, and roll back recipes; simulate and explain routing |
| miwu Cloud | `cloud <subcommand>` | Sign in, connect Cloud models, E2EE sync, manage devices, and run Personal Device Network |
| Agent launch | `miwu <profile-name-or-id> [cli\|app] [-- <args>]` | Launch an enabled Agent profile as CLI or Desktop App |

## Service commands

### `miwu start` / `miwu ui` / `miwu serve`

```text
miwu start [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
miwu ui    [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
miwu serve [--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
miwu stop
```

| Option | Description |
| --- | --- |
| `--daemon` | Run detached in the background (default for `start`/`ui`; backgrounds `serve`/`web`). |
| `--host <host>` | Management bind host (defaults to `MIWU_WEB_HOST` or `127.0.0.1`; also accepts `--host=value`). |
| `--port <port>` | Preferred management port (defaults to `MIWU_WEB_PORT` or `3458`; `1..65535`, auto-increments if occupied). |
| `--open` / `--no-open` | Open the browser after startup (`--open` default for `ui`; `--no-open` default for `start`/`serve`). |
| `--gateway` / `--no-gateway` | Start the model gateway alongside management (`--gateway` default). |

`start` and `ui` persist the PID, URL, and instance token in `service.json` and reuse a healthy background daemon on subsequent calls; run `miwu stop` before changing host or port. `miwu serve` (alias `miwu web`) runs in the foreground and handles `SIGINT` / `SIGTERM`, making it ideal for debugging or process managers (`miwu stop` does not stop a foreground `serve`).

## Provider commands

```sh
# Scan local inference servers (Ollama, LM Studio, vLLM, llama.cpp, MLX, SGLang)
miwu scan [--import]

# Scan env vars, shell RC files, .env, Continue, and Aider credentials (masked unless --import)
miwu scan --credentials [--import]

# Preview providers locally or use --file for a copy
miwu scan --from cc-switch --json
miwu scan --from magpie --file ./providers.json --json

# Use a preview ID to import one entry. Omit --id to import all new providers
miwu scan --from cc-switch --id <candidate-id> --import
miwu scan --from magpie --file ./providers.json --import

# Add a provider via preset, URL, pasted input, or stdin
miwu add [preset|url|input] [api-key] \
  [--url <url>] [--key <key>|--stdin] \
  [--name <name>] [--model <ids>] \
  [--protocol <protocol>] [--for <agent>]

# Import a provider from a cURL command
miwu import-curl [curl-command] [--for <agent>] [--url <url>] [--key <key>|--stdin] [--name <name>] [--model <ids>] [--protocol <protocol>]
```

- Supported `--protocol` values: `openai_chat_completions`, `openai_responses`, `anthropic_messages`, `gemini_generate_content`, `gemini_interactions`.
- `--for <agent>` binds `<provider>/<first-model>` to an existing profile or creates an enabled profile for a known agent ID.

## Recipe, rollback, and route simulation commands

All commands below print formatted JSON to stdout; `<file>` and `<body.json>` accept `-` for stdin:

```sh
miwu capabilities
miwu schema
miwu recipe catalog
miwu recipe inspect <file>
miwu recipe validate <file> [--bind key=value ...]
miwu recipe preview <file> [--bind key=value ...]
miwu recipe apply <file> --token <preview.token> [--bind key=value ...]
miwu recipe export <provider|routing|virtual-model|profile> [name-or-id]

miwu config diff <file> [--bind key=value ...]
miwu config rollback --token <capabilities.undo>

miwu routing simulate <body.json> [--path <endpoint>] [--profile <id>] [--recipe <file>] [--bind key=value ...]
miwu routing explain  <body.json> [--path <endpoint>] [--profile <id>] [--recipe <file>] [--bind key=value ...]
```

- `miwu config diff` is an alias for `miwu recipe preview`; the preview `token` binds to the current `configRevision` and resolved plan, so re-preview after any config edit.
- `miwu routing simulate` / `explain` default to `POST /v1/messages` and run statically without executing route scripts, plugins, or upstream calls.
- See [Recipes](../../configuration/recipes/) for schema rules and safety boundaries.

## miwu Cloud commands

```sh
# Manage Cloud origin (shared with Desktop in cloud/server.json; MIWU_CLOUD_URL takes precedence)
miwu cloud server [origin|--default]

# Sign in, MFA, and sign out
miwu cloud login [github|google] [--no-browser]
miwu cloud login --admin <email>
miwu cloud login --device
miwu cloud logout

# Status, Cloud models, Stripe top-ups, and device management
miwu cloud status
miwu cloud models
miwu cloud topup <amount> <USD|CNY> [--no-browser]
miwu cloud order <id>
miwu cloud connect [model ...]
miwu cloud test <model> --confirm
miwu cloud revoke <key-id>
miwu cloud devices
miwu cloud remove-device <device-id>

# End-to-end encrypted sync and local backup recovery
miwu cloud keygen
miwu cloud push [--replace]
miwu cloud pull [--replace]
miwu cloud sync
miwu cloud restore
miwu cloud reset-sync --confirm

# Personal Device Network (shares direct RestAI local models over /v1/chat/completions)
miwu cloud network [status]
miwu cloud network key --confirm
miwu cloud network identity
miwu cloud network proxy <share-id> <publisher-pin>
miwu cloud network trusted <share-id>
miwu cloud network allow <share-id> <public-key> --confirm
miwu cloud network deny <share-id> <public-key> --confirm
miwu cloud network revoke --confirm
miwu cloud network start <provider/model ...> [--market | --invite email[,email...]] [--concurrency N] [--max-requests N] [--per-user N] [--max-output-tokens N]
miwu cloud network market [cursor]
miwu cloud network add <share-id>
miwu cloud network accept
miwu cloud network usage
```

Verify the complete `mw2.` publisher pin outside Cloud for each lease. Only the publishing device can omit `<publisher-pin>`. See [miwu Cloud](../../configuration/cloud/) for full authentication, E2EE scope, and device network limits.

## Launch Agent Config profiles

```text
miwu <profile-name-or-id> [cli|app] [-- <agent args>]
```

Examples:

```sh
miwu "Codex"
miwu "Codex" app
miwu "Claude Code" cli -- --model sonnet
miwu default-claude-code -- --help
```

Rules and surface support:

- `--cli` and `--app` can replace positional `cli` / `app`; pass agent-specific flags after `--`.
- **CLI + App**: `claude-code`, `codex`, `antigravity`, `opencode` *(OpenCode App profiles must be opened from miwu Desktop)*.
- **CLI only**: `grok`, `kimi`, `kilo`, `pi`.
- **App only**: `zcode`, `workbuddy`, `claude-design` *(Claude Design profiles can only be opened from miwu Desktop)*.
- **Trailing agent args disallowed**: `zcode`, `claude-code` on App, and `antigravity` on App.
- **Temporary auto-started gateway**: `antigravity`, `grok`, `kimi`, and `pi` on CLI automatically spawn a temporary managed gateway if none is running and shut it down once the last managed session exits.

## Configuration and data locations

| Platform | Configuration directory |
| --- | --- |
| macOS / Linux | `~/.miwu` |
| Windows | `%APPDATA%\miwu` |

Key files: `config.sqlite` (authoritative config and client API keys), `app-data/` (`usage.sqlite`, `request-logs.sqlite`, `context-archive.sqlite`, certs, and body sidecars), `service.json`, `profiles/`, `bin/`, and `cloud/`.

## Environment variables

| Area | Variables | Purpose |
| --- | --- | --- |
| Management server | `MIWU_WEB_HOST`, `MIWU_WEB_PORT`, `MIWU_WEB_AUTH_TOKEN` | Default management host, port, and fixed auth token |
| Remote origins | `MIWU_PUBLIC_BASE_URL`, `MIWU_WEB_ALLOWED_ORIGINS` | Trusted public origin and additional allowed browser origins (comma-separated) |
| Gateway & catalogs | `MIWU_RESTAI_BIN`, `MIWU_MODEL_CATALOG_PATH`, `MIWU_MODEL_CATALOG_URL`, `MIWU_RECIPE_CATALOG_URL`, `MIWU_PLUGIN_MARKETPLACE_URL`, `MIWU_RAW_TRACE_ENABLED` | Override `miwu-restai` path, model/recipe/plugin catalog URLs, and raw trace toggle |
| Proxy | `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` | Upstream proxy settings and bypass list |
| miwu Cloud | `MIWU_CLOUD_URL`, `MIWU_CLOUD_DEVICE_NAME`, `MIWU_CLOUD_ADMIN_PASSWORD`, `MIWU_CLOUD_LOGIN_CODE`, `MIWU_CLOUD_MFA_CODE`, `MIWU_CLOUD_SYNC_KEY` | Cloud origin, device display name, and non-interactive auth/sync credentials |
| Path overrides | `MIWU_INTERNAL_HOME_DIR`, `MIWU_INTERNAL_APP_DATA_DIR`, `MIWU_INTERNAL_USER_DATA_DIR`, `MIWU_AGY_BIN`, `MIWU_NODE_BIN` | Directory and binary overrides for custom or test environments |

When binding beyond loopback (e.g., `--host 0.0.0.0`), always set a strong `MIWU_WEB_AUTH_TOKEN`, configure `MIWU_PUBLIC_BASE_URL` / `MIWU_WEB_ALLOWED_ORIGINS`, and place miwu behind a trusted HTTPS reverse proxy and firewall.

## Process manager example

In production, run `miwu serve --no-open` with a fixed OS user, `HOME`, host/port, and `MIWU_WEB_AUTH_TOKEN`. Do not run `miwu start` simultaneously against the same config directory.

## Related pages

- [Install and start miwu](../install/)
- [Recipes](../../configuration/recipes/)
- [miwu Cloud](../../configuration/cloud/)
- [Agent Config](../../configuration/profiles/)
- [Docker deployment](../docker/)
