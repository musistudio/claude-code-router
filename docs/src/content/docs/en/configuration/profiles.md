---
title: Agent Config
pageTitle: Agent Config
eyebrow: Detailed configuration
lead: Launch agents with isolated profiles or configure local clients automatically. Manage model access and per-profile routing, then verify requests through miwu.
---

## Setup workflow

New installations use isolated profiles for **Claude Code** and **Codex**. Adding a provider leaves both clients’ global settings untouched. Existing profiles keep their scope.

Open **Workspace → Configuration** and manage profiles in the leftmost **Agents** column.

1. Click the add button to choose an agent (if no provider exists yet, you can create one inline during setup), then enter a name, scope, surface, and default model.
2. Click any agent card to focus its connections on the canvas and open the right-hand **Agent Inspector**.
3. Click **Launch App** or **Launch CLI** on the agent card or in the inspector. The same control stops the process that miwu started.

## Choose how to connect

Search by name, command, or alias in quick connect. Run `miwu agent types` for the full list of clients and launch options.

- **Open from miwu** uses isolated settings or launch arguments and leaves global settings unchanged. For example, create a Copilot CLI profile with `miwu agent add copilot --name review --model lab/one`, replacing `lab/one` with a selector from `miwu model list`. Then run `miwu review`. Claude Desktop uses its own data directory.
- **Modify global settings** updates the client's local settings or registers miwu through its local service. One global profile can be active per client. miwu starts the gateway and opens the client, retrying setup during startup for clients with a local API. Editor extensions open their host IDE. If discovery fails, set the executable path in the profile. AionUi, Cherry Studio, Cindy and Infinitary require confirmation in the client. For Grok App, click **Use** next to miwu to keep the existing sign-in intact. Run `miwu agent apply --confirm` to reapply enabled profiles.
- **Claude Science** uses a private home for isolated launches. You may need to sign in again. For a global profile, quit any existing daemon first. miwu starts a shared daemon for external windows and stops it when you disable the profile or quit miwu.
- **Cursor Private Inference** requires a build with private inference support. miwu sets up its launch environment. The standard Cursor CLI and Devin model switches do not route requests through miwu and are excluded.

## Verify the first connection

1. Start the gateway and click its address in the title bar. **Agent connections** shows the configuration result for each profile. Profiles with the same name also show their IDs. If a write fails, check the file and error shown, fix the problem and restart the gateway.
2. Launch the agent from its profile or select the gateway model in the client. Send a message. This can incur provider charges. Open **Agent Inspector → Gateway connection** to see the latest request time, protocol, status code and available model details.
3. **Request received by gateway** confirms an inference request authenticated with the profile key. A 4xx or 5xx code means the call failed. If the status stays at **Waiting for a request**, check the selected profile and any direct connection settings. Health checks, model discovery and WebSocket handshakes alone do not count.

In the CLI, run `miwu gateway status` and inspect `profileConnections` for the same details. The connection check keeps only the latest request metadata per profile for the current gateway session. It works with request logging off. Tracking is unavailable when another process manages the gateway or the profile identity is ambiguous.

## Agents with dedicated setup guides

| Agent | Surfaces | Allowed scopes | Dedicated guide |
| --- | --- | --- | --- |
| **Claude Code** | CLI & App | miwu-scoped / Global | [Claude Code setup](../agents/claude-code/) |
| **Codex** | CLI & App | miwu-scoped / Global | [Codex setup](../agents/codex/) |
| **Antigravity** | CLI & App | Isolated / global | [Antigravity setup](../agents/antigravity/) |
| **Grok CLI** | CLI only | miwu-scoped / Global | [Grok CLI setup](../agents/grok/) |
| **Kimi CLI** | CLI only | miwu-scoped / Global | [Kimi CLI setup](../agents/kimi/) |
| **Kilo CLI** | CLI only | miwu-scoped / Global | [Kilo Code setup](../agents/kilo/) |
| **OpenCode** | CLI & App | miwu-scoped / Global | [OpenCode setup](../agents/opencode/) |
| **Pi** | CLI only | miwu-scoped / Global | [Pi setup](../agents/pi/) |
| **ZCode** | App only | miwu-scoped / Global | [ZCode setup](../agents/zcode/) |
| **WorkBuddy** | App only | miwu-scoped / Global | [WorkBuddy setup](../agents/workbuddy/) |
| **Claude Design** | Desktop App only | miwu-scoped only | [Claude Design setup](../agents/claude-design/) |

> **Claude Design** is shown only in miwu Desktop (hidden in Web UI) and requires a build with `product-apps` or the corresponding plugin installed.

## Scope: miwu-scoped vs. Global default

- **miwu-scoped (`miwu`, recommended)**: For launchable agents, writes isolated files under `<CONFIGDIR>/profiles/<slug>/`, taking effect only when launched via miwu without modifying global client configs.
- **Global (`global`)**: Writes directly to standard client config paths (such as `~/.claude/settings.json`, `~/.codex/config.toml`, `~/.config/opencode/opencode.jsonc`, `~/.config/kilo/kilo.jsonc`, `~/.zcode/...`, `~/.workbuddy/config.toml`) so launching the client directly uses miwu.
  - Only **one** enabled Global profile is permitted per agent.
  - Before applying a global default, miwu previews the primary client files it will touch; Claude Code and Codex also provide a one-click **Restore original settings** action.

## Common and advanced options

Except for **Claude Design**, every **Agent Inspector** supports:

- **Allowed model list**: Restricts which models the profile may request, preventing accidental fallback to unapproved models.
- **Profile routing**: Profile-scoped condition rules evaluated before global `Router.rules` (script rules are not allowed inside profile routing).
- **Environment variables**: Extra isolated environment variables injected when launching CLI or App sessions.
- **Custom app path** overrides automatic detection for Claude App, ChatGPT/Codex App, Antigravity App, OpenCode App, WorkBuddy App, and ZCode App.
- **Bot binding (optional)**: Appears only in builds compiled with `MIWU_FEATURES=agentclaw` (or `npm run build:full`), attaching App-capable profiles to configured IM bots.

## Agent-specific settings

Select a profile and open **Advanced**. The available fields depend on the entry mode and scope. For example, select **System default** to specify a Claude Code settings file or a Codex configuration directory. Variables beginning with `MIWU_` control the miwu launcher. Clear a field to remove its profile override.

| Agent | Available options |
| --- | --- |
| [Claude Code](../agents/claude-code/) | Settings, environment variables, CLI subagents, executable path, and gateway authentication |
| [Codex](https://developers.openai.com/codex/config-reference/) | Provider ID and name, configuration directory or file, and CLI path. App profiles also support a remote CLI auth file and timeout in milliseconds |
| Antigravity | Path to `agy` and miwu gateway overrides for Pro, Flash, and Flash Lite. Each tier defaults to the main model. Overrides must be on the allowed model list |
| [Grok](https://docs.grok.com/build/settings/reference) | Source configuration directory, agent name or path, sandbox, memory, subagents, and `.gitignore` handling |
| [Kimi](https://moonshotai.github.io/kimi-code/en/configuration/env-vars.html) | Source configuration directory, telemetry, and custom headers, one per line |
| [Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/environment-variables.md) | Startup network requests, prompt cache retention, terminal hyperlinks, and image protocol |
| [OpenCode](https://opencode.ai/docs/cli/) | Provider, configuration file, and database path |
| [Kilo](https://kilo.ai/docs/code-with-ai/platforms/cli) | Provider, configuration file, telemetry, and terminal mouse controls |
| WorkBuddy and ZCode | Provider, configuration file, CLI path, and app path. WorkBuddy also accepts a configuration directory for system-default profiles |
| Claude Design | Choose the model and routing on the General tab. The plugin connects the client |

## CLI vs. App launch differences

- **CLI launch**: Run `miwu-app <name-or-id> [cli] [-- <args>]` (Desktop) or `miwu <name-or-id> [cli] [-- <args>]` (npm CLI). `antigravity`, `grok`, `kimi`, and `pi` automatically spawn a temporary managed gateway in CLI mode if none is running.
- **App launch**: Click the launch button on the card or pass `app`. miwu isolates `userDataDir` (Claude App) or attaches model catalog and usage bridges (Codex App). Quit any unmanaged **Antigravity** or **OpenCode** desktop instance before launching from miwu; `claude-code` (App), `antigravity` (App), and `zcode` do not accept trailing agent arguments.

## Multi-instance and recovery

- **Multi-instance workflows**: Create multiple **miwu-scoped** profiles for the same agent (for example, `Work` and `Review`) with separate models, allowlists, profile rules, and environment variables.
- **Fixing broken model references**: Rebind models directly in the provider disable/delete confirmation dialog, or re-wire them on the **Configuration** canvas.
- **Restoring global settings**: If a global default provider fails, open the global profile's **Agent Inspector**, switch back to **miwu-scoped**, or click **Restore original settings**.
