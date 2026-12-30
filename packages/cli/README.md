# miwu CLI

[中文](README_zh.md) · [Documentation](https://miwudesk.top/en/) · [GitHub](https://github.com/musistudio/miwu)

`@musistudio/miwu` is the Node.js distribution of miwu. It provides the `miwu` command, the browser-based management UI, the native RestAI model gateway, provider/recipe/routing/Cloud commands, and profile launch commands without requiring Electron.

Use the CLI on developer machines and headless hosts. If you want the tray, desktop notifications, automatic app updates, or desktop-only browser integrations, install the desktop application instead.

## Requirements and installation

- Node.js 22.16+ (22.x) or 24+ (uses built-in `node:sqlite`)
- A supported upstream model provider, or a locally logged-in agent account that miwu can import
- A locally installed agent executable when using profile launch commands

Install or upgrade globally:

```sh
npm install -g @musistudio/miwu@latest
miwu --help
```

The npm package installs the `miwu` command. Desktop uses `miwu-app` and handles `miwu://` links.

Back up your configuration before upgrading. The new default directory is `~/.miwu` (`%APPDATA%\miwu` on Windows). The app leaves the previous directory in place. Update launch scripts, environment variables to use the `MIWU_` prefix, and Docker volume mounts.

Uninstall (preserves local configuration and databases):

```sh
npm uninstall -g @musistudio/miwu
```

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

## Quick start

Start the background service and open the management UI:

```sh
miwu ui
```

Then:

1. Connect an upstream provider and at least one model under **Workspace → Configuration** (or via `miwu add` / `miwu scan`).
2. Create a miwu client key under **Advanced → API KEY**.
3. Configure routing or apply a Recipe if needed, and verify with **Route preview** or `miwu routing explain`.
4. Confirm the gateway is running in the top title bar. The default gateway is `http://127.0.0.1:3456`; the management UI defaults to `http://127.0.0.1:3458`.

The management token (`miwu_web_token`) protects the browser UI and RPC API. miwu client API keys authenticate model requests sent to the gateway.

## Service commands

| Command | Behavior |
| --- | --- |
| `miwu start` | Starts (or reuses) a detached background management service and gateway, then prints its authenticated management URL. |
| `miwu ui` | Reuses or starts the background service and opens the management UI (`--open` by default). |
| `miwu serve` (`miwu web`) | Runs in the foreground and handles `SIGINT`/`SIGTERM` (pass `--daemon` to background). |
| `miwu stop` | Stops the detached service started by `miwu start` or `miwu ui`. |

Common flags for `start`, `ui`, and `serve`:

```text
[--daemon] [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
```

If the preferred port is occupied, miwu tries the next available port and prints the actual URL. Run `miwu stop` before changing host, port, or `--no-gateway` on a background service.

## Provider commands

```sh
# Discover local inference servers (Ollama, LM Studio, vLLM, llama.cpp, MLX, SGLang)
miwu scan [--import]

# Discover env vars, shell RC files, .env, Continue, and Aider credentials
miwu scan --credentials [--import]

# Preview providers locally or use --file for a copy
miwu scan --from cc-switch --json
miwu scan --from magpie --file ./providers.json --json

# Use a preview ID to import one entry. Omit --id to import all new providers
miwu scan --from cc-switch --id <candidate-id> --import
miwu scan --from magpie --file ./providers.json --import

# Add a provider from preset, URL, pasted input, or stdin
miwu add [preset|url|input] [api-key] \
  [--url <url>] [--key <key>|--stdin] \
  [--name <name>] [--model <ids>] \
  [--protocol <protocol>] [--for <agent>]

# Import a provider directly from a cURL command
miwu import-curl [curl-command] [--for <agent>] [--url <url>] [--key <key>|--stdin] [--name <name>] [--model <ids>] [--protocol <protocol>]
```

Supported `--protocol` values: `openai_chat_completions`, `openai_responses`, `anthropic_messages`, `gemini_generate_content`, `gemini_interactions`.

## Recipes, rollback, and route simulation

All commands below print formatted JSON (`-` reads from stdin):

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

## miwu Cloud

Check or change the trusted Cloud server with `miwu cloud server [origin|--default]` (`MIWU_CLOUD_URL` takes precedence; shared with miwu Desktop).

```sh
# Authentication & device management
miwu cloud login [github|google] [--no-browser]
miwu cloud login --admin <email>
miwu cloud login --device
miwu cloud logout
miwu cloud status
miwu cloud devices
miwu cloud remove-device <device-id>

# Stripe top-ups & hosted Cloud models
miwu cloud models
miwu cloud topup <amount> <USD|CNY> [--no-browser]
miwu cloud order <id>
miwu cloud connect [model ...]
miwu cloud test <model> --confirm
miwu cloud revoke <key-id>

# AES-256-GCM E2EE sync & local backup
miwu cloud keygen
miwu cloud push [--replace]
miwu cloud pull [--replace]
miwu cloud sync
miwu cloud restore
miwu cloud reset-sync --confirm

# Personal Device Network (direct RestAI providers over /v1/chat/completions)
miwu cloud network [status]
miwu cloud network key --confirm
miwu cloud network start <provider/model ...> [--market | --invite email[,email...]] [--concurrency N] [--max-requests N] [--max-output-tokens N]
miwu cloud network market
miwu cloud network add <share-id>
miwu cloud network accept
miwu cloud network usage
miwu cloud network revoke --confirm
```

## Agent profiles

Launch any enabled profile by name or ID:

```text
miwu <profile-name-or-id> [cli|app] [-- <agent arguments>]
```

- `--cli` and `--app` can replace positional `cli` / `app`; pass agent arguments after `--`.
- **CLI + App**: `claude-code`, `codex`, `antigravity`, `opencode` *(OpenCode App requires miwu Desktop)*.
- **CLI only**: `grok`, `kimi`, `kilo`, `pi`.
- **App only**: `zcode`, `workbuddy`, `claude-design` *(Claude Design requires miwu Desktop)*.
- **Trailing arguments disallowed**: `zcode`, `claude-code` on App, and `antigravity` on App.
- **Auto-started temporary gateway**: `antigravity`, `grok`, `kimi`, and `pi` on CLI automatically spawn a temporary shared gateway if none is running and shut it down once the last managed session exits.

miwu Desktop installs a sibling command named `miwu-app` that shares the same configuration directory.

## Configuration and runtime files

| Platform | Config directory |
| --- | --- |
| macOS / Linux | `~/.miwu` |
| Windows | `%APPDATA%\miwu` |

Key files: `config.sqlite`, `app-data/` (`usage.sqlite`, `request-logs.sqlite`, `context-archive.sqlite`, `certs/`), `service.json`, `profiles/`, `bin/`, and `cloud/`. Stop miwu or use **Settings → General → Export data** instead of copying live SQLite files.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `MIWU_WEB_HOST`, `MIWU_WEB_PORT`, `MIWU_WEB_AUTH_TOKEN` | Default management bind host, port, and fixed UI/RPC token |
| `MIWU_PUBLIC_BASE_URL`, `MIWU_WEB_ALLOWED_ORIGINS` | Trusted public origin and additional allowed CORS origins |
| `MIWU_RESTAI_BIN`, `MIWU_MODEL_CATALOG_PATH`, `MIWU_MODEL_CATALOG_URL`, `MIWU_RECIPE_CATALOG_URL`, `MIWU_PLUGIN_MARKETPLACE_URL`, `MIWU_RAW_TRACE_ENABLED` | Native RestAI binary path, catalog overrides, and raw trace toggle |
| `MIWU_CLOUD_URL`, `MIWU_CLOUD_DEVICE_NAME`, `MIWU_CLOUD_ADMIN_PASSWORD`, `MIWU_CLOUD_LOGIN_CODE`, `MIWU_CLOUD_MFA_CODE`, `MIWU_CLOUD_SYNC_KEY` | miwu Cloud origin, device name, and non-interactive auth/sync inputs |
| `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` | Upstream proxy settings |
| `MIWU_INTERNAL_HOME_DIR`, `MIWU_INTERNAL_APP_DATA_DIR`, `MIWU_INTERNAL_USER_DATA_DIR`, `MIWU_AGY_BIN`, `MIWU_NODE_BIN` | Directory and binary overrides |

## Docker

For container deployments, see [docker/README.md](https://github.com/musistudio/miwu/blob/main/docker/README.md) and the [Docker deployment guide](https://miwudesk.top/en/guides/docker/).

## License

[MIT](LICENSE)
