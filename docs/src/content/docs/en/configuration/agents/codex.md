---
title: Codex setup and configuration
pageTitle: Codex
eyebrow: Detailed configuration
lead: "Connect Codex (CLI and the ChatGPT desktop app) to miwu."
---

## Who this is for

Codex is OpenAI's coding agent. miwu supports both surfaces:

- **Codex CLI** — the terminal agent.
- **ChatGPT app** — the desktop app (the renamed Codex desktop app).

Use this page to route Codex to a non-OpenAI provider, pin a model, or run separate Codex/ChatGPT instances.

> New to miwu? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. miwu Desktop is running with at least one provider + model configured.
2. Codex CLI is installed (available as `codex` on `PATH`), or the ChatGPT desktop app is installed.
3. Open **Workspace → Configuration** and click the add button in the **Agents** column (or click an existing card).

## Create the profile

1. In **Workspace → Configuration**, click the add button in the **Agents** column and choose **Codex**.
2. Enter a **Config name** (for example `Codex - Work`).
3. Choose **Effect scope** and **Entry mode**.
4. Confirm **Provider ID**, **Provider name**, and **Codex model**.
5. Adjust advanced settings only if your local setup needs them.
6. If the entry mode includes App and you use AgentClaw, bind a **Bot**.
7. **Save**, then open Codex from miwu (terminal button for CLI, play button for ChatGPT).

## Configuration reference

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **Codex** | Creates Codex launch entries in miwu. |
| Config name | Free text, e.g. `Codex - Work` | Identifies the profile. Desktop commands use `miwu-app "<name>"`; CLI commands use `miwu "<name>"`. |
| Enabled | Toggle on/off | Disabled profiles are not applied and not offered as launch entries. |
| Effect scope | `Only opened from miwu` / `System default` | Keeps changes limited to miwu launches, or makes this the system-default Codex profile. Only one enabled system-default Codex profile is allowed. |
| Entry mode | `CLI & APP` / `CLI only` / `App only` | Which launch entries (terminal command and/or ChatGPT app) are exposed. |
| Provider ID | Alphanumerics, `.`, `_`, `-`; default `miwu` | Provider reference for this Codex profile. Keep it stable. |
| Provider name | Free text; default `miwu` | Display name shown in Codex. |
| Codex model | Provider model or Fusion model | Default Codex model. If left empty, miwu uses the first available default model. |
| Show all sessions | Toggle | Writes `show_all_sessions` so Codex lists all sessions. |
| Config file | Path | Used for the system-default Codex profile. |
| Codex CLI path | Optional absolute path to the `codex` binary | Fill only when Codex is not on `PATH`. |
| Configuration directory | Optional directory | A system-default profile uses `config.toml` in this directory first. Leave it blank to specify a separate config file path. |
| Native image generation | Advanced settings toggle | Enables Codex image generation through an Images API provider. |
| Remote Codex CLI | Advanced settings toggle, off by default | Preview account limits and private plugins in miwu. Optionally enable reads from the ChatGPT app. |
| Image generation model | Shown when native image generation is enabled | Select a provider and model for image generation and editing. The default follows Codex (`gpt-image-2`). Providers must return base64 images. |
| Environment variables | Key/value rows | Optional advanced overrides; leave empty for normal use. |
| Bot | Select a saved Bot (App entry only) | Binds an AgentClaw IM bot to the ChatGPT app entry. |

## Open and use

- **CLI:** click the terminal button in the desktop app and run the copied command:
  ```text
  miwu-app "Codex - Work"
  ```
  For CLI, run:
  ```text
  miwu "Codex - Work"
  ```
- **App:** click the play button to open ChatGPT with this profile's model and provider. Reopening the same profile activates the existing window.

## Composer predictions

Open the Codex desktop app from miwu and enable message predictions in Settings. Leave the composer empty after a turn finishes or when reopening a conversation to see an available suggestion. Plan mode, temporary chats and a model returning no suggestion can leave the composer blank. Shared accounts also follow the account's feature settings and sampling rates.

Generating a suggestion makes an additional request to the thread's current model and can consume provider quota. Predictions follow the gateway route when you switch models. Keep your existing provider ID and key. You can leave `model_provider` unchanged. After upgrading, fully quit the existing instance and reopen it from miwu.

## Provider usage in the desktop app

For an isolated Codex profile managed by miwu, the CLI middleware tracks the model confirmed for each thread. The composer requests provider limits through `account/rateLimits/read`. The sidebar menu reads the most recently confirmed model through the local `/wham/usage` endpoint. Both use the same provider connectors and cache. Fusion models use the underlying provider. Shared global accounts keep their native usage data.

The desktop version and its feature settings control the menu, indicator and alerts. Selecting a model may take effect on the next thread settings update or turn. Provider usage works without a debug port or page modifications. Reopen existing windows from miwu after upgrading.

The composer needs a USD spending cap, usage and reset time to display a provider spending limit. The middleware defers to the original CLI for incompatible data, multiple credentials or an unavailable local service. The sidebar can show separate balances, original currencies, counts and reset times for each credential. Unknown balances stay unknown.

## View Dot and Skydive status through a gateway

Enable the named user's `skydive` binding on the remote Codex Gateway. In an isolated, provider-backed Codex App profile managed by miwu, add these **Environment variables** and restart that instance.

```ini
MIWU_CODEX_GATEWAY_URL=https://gateway.example.com
MIWU_CODEX_GATEWAY_AUTH_FILE=/absolute/path/to/codex-gateway.json
```

Create a local file readable only by your user. Use the exact configured origin and a downstream user token issued by the gateway. Keep CLI login credentials, WebSocket tokens and provider keys out of this file.

```json
{"url":"https://gateway.example.com","token":"<gateway-user-token>"}
```

Use an HTTPS origin without a path, query or fragment. Loopback also accepts HTTP. This option is independent of the remote CLI switch, off by default and unavailable for global accounts and CLI-only profiles.

The native usage menu shows primary Dot availability, the Skydive feature and holiday promo flags, and any dedicated quota. The app reads only `GET /v1/skydive/status` when refreshing usage. Missing quotas stay unknown. Gateway rows disappear on failure. This check leaves provider routing intact and does not fetch Dot details or start Skydive.

### Connect native Dot and Skydive reads

Update the gateway and edge. Set `native_reads = true` under the named user's `[users.alice.skydive.desktop]` section, replacing alice with the actual user. All keys for that user will gain access to private Dot profiles. Use separate gateway users for different upstream accounts.

Add `MIWU_CODEX_GATEWAY_NATIVE=1` to the provider profile above. Reapply the profile to regenerate the CLI middleware, quit the instance and reopen it from miwu. Authorization lasts for the lifetime of the launching process. Reopen the managed instance after restarting miwu. Turn either switch off to disable native forwarding.

| App request | Read-only gateway route |
| --- | --- |
| Dot access in account inventory | `GET /v1/skydive/access` |
| `POST /wham/statsig/bootstrap` | `GET /v1/skydive/bootstrap` |
| `GET /tbo` | `GET /v1/skydive/dots` |
| `GET /tbo/primary` | `GET /v1/skydive/primary` |
| `GET /wham/onboarding/context` | `GET /v1/skydive/onboarding` |
| `GET /tbo/{id}` | `GET /v1/skydive/primary` |
| `GET /tbo/by-thread/{id}` | `GET /v1/skydive/primary` |
| `GET /tbo/{id}/threads` | `GET /v1/skydive/threads` |
| `GET /messaging/rooms/{id}` | `GET /v1/skydive/room` |
| `GET /messaging/rooms/{id}/messages` | `GET /v1/skydive/messages` |
| `GET /tbo/{id}/activity/topics` | `GET /v1/skydive/activity` |
| `GET /tbo/{id}/environment/status` | `GET /v1/skydive/environment` |
| `GET /tbo/{id}/channels/slack` | `GET /v1/skydive/slack-status` |

The app uses its local virtual identity with server-evaluated flags. Reads cover the first ten Dot profiles. Related data is limited to the primary Dot, including thread IDs, room members, up to 25 activity titles and statuses, environment status and Slack connection presence. Member details and activity titles can contain personal data. The desktop uses the remote onboarding state. The separate Skydive window checks ChatGPT sign-in independently. Gateway flags and quotas cannot sign it in. These routes exclude writes and Skydive execution. Model traffic keeps its original provider. Gate IDs were checked with desktop 26.1218.51550 and may change in later releases.

### Read primary Dot history

History is off by default. Keep native reads enabled, add `native_messages = true` to the same server section and set `MIWU_CODEX_GATEWAY_MESSAGES=1` in the provider environment. Reload the gateway configuration, reapply the provider profile and reopen the managed instance. **Every key for this gateway user gains access to private primary Dot message text.** Use trusted clients only.

Each page reads up to 32 records and excludes deleted messages, non-text content and attachments. Use `before` for older pages. For `after` requests, miwu returns messages following the cursor in the latest page. If the cursor has aged out, it returns that page.

The app obtains a local secure WebSocket URL for this instance from `GET /celsius/ws/user`. While subscribed, miwu checks for new messages every 15 seconds. Some clients, including ChatGPT 26.1218.51550, block local WebSockets through their content security policy. In that case, updates depend on the app's HTTPS refreshes while Dot is visible. The app may show a reconnecting indicator or delayed updates. miwu sends no messages, presence updates or read receipts.

With native reads enabled, miwu takes the client name and version from the current window and its CLI handshake for the gateway's client check. Requests use the dedicated gateway token and omit the window's cookies, virtual token and account ID.

| Gateway response | What to check |
| --- | --- |
| `401` | Verify the gateway origin and downstream token in the auth file. |
| `403 Codex client required` | Update miwu, reapply the provider profile, then quit and reopen the managed instance to renew the CLI handshake. |
| `403 service not enabled for user` | Check that each eligible node binds `skydive` to the gateway user who owns this token. |
| `403 native reads disabled` | Check `native_reads` for that user. Reading history also requires `native_messages`. |

## Check remote Codex limits and private plugins

On the server, start [Codex App Server](https://learn.chatgpt.com/docs/app-server) as the user who signed in to Codex with ChatGPT. This example listens on loopback only.

```sh
codex app-server --listen ws://127.0.0.1:4500
```

Open an SSH tunnel on the machine running the miwu backend. Replace `devbox` with your SSH destination. For the web interface, run this command on the miwu server.

```sh
ssh -N -L 127.0.0.1:4500:127.0.0.1:4500 devbox
```

1. In **Workspace → Configuration → Codex (Agent Inspector)**, enable **Remote Codex CLI** and enter `ws://127.0.0.1:4500`. Use `wss://` for a direct remote connection. Omit credentials, query parameters and fragments.
2. If the server requires WebSocket authentication, enter its connection token without the `Bearer` prefix. Never enter ChatGPT login credentials. miwu does not save preview tokens. Closing the panel or changing the endpoint clears the token.
3. Click **Query remote CLI**. You can also query from the saved profile card. The panel shows usage windows, reset times, available credit balances, plugins you created, plugins shared with you, the workspace directory and plugin shares. Results depend on server version and account permissions.

Manual previews wait up to seven seconds and keep successful results if other queries fail. No local files, paths or sessions are sent. The query leaves plugin installation and ChatGPT app sign-in unchanged. Codex still runs locally when the server is offline. miwu continues to route models and displays provider usage separately.

> App Server also supports commands that can modify the host. Keep unauthenticated servers off public networks. On shared hosts, use `--ws-auth capability-token --ws-token-file /path/to/token` and restrict access to the token file.

### Use remote reads in the ChatGPT app

Choose an entry mode that includes App, then enable **Use remote limits and private catalogs in ChatGPT** under the remote URL. Save and relaunch that ChatGPT instance from miwu. This switch defaults to off for existing and new profiles. The launcher needs a Node.js runtime with built-in WebSocket support.

For WebSocket authentication, create a private JSON file readable only by your user on the machine running ChatGPT. Under the profile's **Environment variables**, set `MIWU_CODEX_REMOTE_CLI_AUTH_FILE` to its absolute path. Use the exact profile URL and replace the placeholder with the server's WebSocket token.

```json
{"url":"ws://127.0.0.1:4500","token":"REPLACE_WITH_WS_TOKEN"}
```

| Request from ChatGPT | Handling |
| --- | --- |
| Account-level `account/rateLimits/read` | Read remote windows and balances. Thread, provider and background automation checks stay local. |
| `plugin/list` limited to created, shared or workspace plugins | Send only marketplace kinds and an explicit refresh flag. Public, local and mixed catalogs keep their existing local behavior. |
| `plugin/share/list` | Read shared plugins without applying remote paths or installed state locally. |
| `plugin/search` scoped to `personal` or `workspace` | Send the query, scope and pagination parameters. Working directories stay local. Global and unscoped searches use the local CLI. |
| `plugin/read` with a private remote marketplace and plugin name | Read details. Requests specifying a local marketplace path stay local. |

The middleware connects on demand. Reads fall back after three seconds by default. After a connection failure the next five seconds of requests stay local. A later request tries the server again. Private catalogs may be empty during fallback. Set `MIWU_CODEX_REMOTE_CLI_TIMEOUT_MS` to adjust the timeout up to 7000 milliseconds.

### View remote data on the Usage and Plugins pages

Keep miwu Desktop running and open ChatGPT from miwu. The following pages work with the sidebar collapsed.

- **Settings → Usage → Overview** uses the remote Codex account's primary and secondary usage windows. The app controls how it displays percentages and reset times. The native Usage menu includes rows labeled **Remote Codex** for limits and credits. Provider balances, model routing and availability decisions stay local.
- On **Plugins**, browse the native personal and workspace directories. Use the native search box to match names, summaries, developers, categories or versions. miwu filters the loaded listings locally and forwards private search RPCs as described above. The public marketplace and local installed inventory are unchanged.
- Select a card to open its native detail page and see the description and names of skills, apps and MCP servers. If a detail request fails, the catalog summary remains available. Viewing a remote plugin leaves it uninstalled and its tools disconnected.

The app controls when usage and directories refresh. In isolated managed instances, directory pages that call `/ps/plugins/*` use the local HTTPS service to read private catalogs from the remote CLI. miwu caches listings for about a minute and handles search and pagination locally. Only plugins with a valid service ID in the current listing qualify for detail reads. Shared global accounts retain their native HTTP endpoints. Partial failures leave successful catalogs visible. After changing the endpoint, credential path or switch, quit the instance and reopen it from miwu.

miwu launches Codex without opening a remote debugging port or injecting page scripts. Directory visibility depends on the app version, sign-in and workspace permissions. Use the miwu profile card to preview listings if the app lacks a directory or the remote CLI omits a valid plugin service ID. miwu does not forward installation, activation, publishing, sharing changes, credit resets or tool calls.

## Native image generation and editing

1. Add a provider that supports the Images API and returns base64 images. [Add a provider](/en/guides/provider/)
2. In **Workspace → Configuration**, click the Codex profile to open **Agent Inspector** and turn on **Native image generation**.
3. Select the provider and model under **Image generation model**. Choose **Codex default (gpt-image-2)** to use the default model.
4. Save the profile and reopen Codex from miwu. Request an image or attach an image and ask Codex to edit it.

The Grok Imagine integration rejects requests for transparent backgrounds and GIF output. Choose a different image model for those requests.

## Multi-instance

Create separate Codex profiles when you want different models or providers.

## AgentClaw (Bot)

With a Bot bound and ChatGPT opened from miwu, ChatGPT can relay conversations through the selected IM channel. See [AgentClaw](/en/agentclaw/).

## Verify

1. Open Codex from miwu.
2. Send one message and confirm it replies.
3. Open **Workspace → Diagnostics → Requests** in miwu and confirm the request passed through the gateway.
4. In the CLI, confirm the configured model is the one in use.

## Common issues

- **Requests bypass miwu:** confirm the profile is **Enabled** and you opened Codex from miwu; a directly-opened Codex is unaffected unless the scope is **System default**.
- **ChatGPT keeps asking to sign in:** sign in to ChatGPT normally, then reopen it from miwu.
- **Provider ID rejected:** use only letters, numbers, dots, underscores, or hyphens, and keep it stable across saves.
- **Wrong model in the app:** confirm the **Codex model** field; if left empty, miwu falls back to the first available default model.
- **The app says application network requirements are missing:** update miwu and reopen the app. miwu explicitly declares that this entry point needs no additional application network domains.
- **A task stays read-only after you allow a write:** sandbox mode and approval routing are separate settings; typing “allow writing” in chat does not change the sandbox. Select **Workspace write** in the task permissions. miwu preserves the approval reviewer selected in the Codex app; **Approve for me** changes who reviews eligible approval requests but does not widen the sandbox.

## Account ownership and older profiles

Profiles limited to miwu launches use an isolated identity and a local file credential store. A ChatGPT login copied into an older miwu-managed home is retired as `auth.json.miwu-legacy-<id>` beside that profile's `auth.json`; miwu does not reuse its refresh token. A custom home outside miwu's configuration directory is left for its owner to manage: use a separate managed home for isolation or choose the system-default scope to share an account.

System-default profiles share the native account owner. miwu reads the file-store owner's latest credentials for account RPCs, preserves an account switch already in flight, and includes account routing metadata. Desktop account requests use the native backend rather than miwu's isolated loopback responder. Authentication and refresh remain owned by Codex. If a legacy refresh token has already been invalidated, sign in once through the official client; moving an old file cannot restore an invalid token.
