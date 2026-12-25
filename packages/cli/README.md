# Claude Code Router CLI

[中文](README_zh.md) · [Documentation](https://ccrdesk.top/en/) · [GitHub](https://github.com/musistudio/claude-code-router)

`@musistudio/claude-code-router` is the Node.js distribution of Claude Code Router. It provides the `ccr` command, the browser-based management UI, the local model gateway, and profile launch commands without requiring Electron.

Use the CLI on developer machines and headless hosts. If you want the tray, desktop notifications, automatic app updates, or desktop-only browser integrations, install the desktop application instead.

## Requirements And Installation

- Node.js 22.16+ (22.x) or 24+
- A supported upstream model provider, or a locally logged-in agent account that CCR can import
- A locally installed agent executable when using profile launch commands

Install globally:

```sh
npm install -g @musistudio/claude-code-router
ccr --help
```

Upgrade or remove it with npm:

```sh
npm install -g @musistudio/claude-code-router@latest
npm uninstall -g @musistudio/claude-code-router
```

Removing the package does not delete CCR's local configuration or databases.

## Quick Start

Start the background service and open the management UI:

```sh
ccr ui
```

Then:

1. Add an upstream provider and at least one model.
2. Create a CCR client key under **API Keys**.
3. Configure routing if the default provider/model is not sufficient.
4. Confirm that the gateway is running under **Server**.
5. Point your client at the gateway URL shown in the UI. The default gateway is `http://127.0.0.1:3456`; the management UI defaults to `http://127.0.0.1:3458`.

The management token and CCR client API keys are different credentials. The management token protects the browser UI and RPC API. CCR client keys authenticate model requests sent to the gateway.

## CCR Cloud

Check the server with `ccr cloud server`. For a private deployment, run `ccr cloud server https://your-host.example` with your trusted origin. The CLI and desktop share this setting. `CCR_CLOUD_URL` overrides it. `ccr cloud server --default` restores the build default.

```sh
ccr cloud login
ccr cloud status
ccr cloud models
```

The CLI can sign in independently. Administrators can use `ccr cloud login --admin <email>` and enter their password at the hidden prompt. Choose GitHub or Google with `ccr cloud login github` or `ccr cloud login google`. Use `--no-browser` to open the link manually on the same machine. Over SSH, use `ccr cloud login --device`. Sign into the web console on a trusted browser, generate a single-use code under Devices within five minutes of signing in, then paste it into the hidden prompt within 90 seconds. Keep it private.

If your account uses two-factor authentication, enter a six-digit authenticator code or a one-time recovery code at the hidden prompt. CCR saves the session and links this device only after verification succeeds.

Check who pays for inference before redeeming a voucher. Vouchers credit the personal wallet. Run `ccr cloud connect <model>` to configure a model. `ccr cloud test <model> --confirm` sends one paid request with an eight-token output limit and displays the request ID and a price estimate when available. Check Billing for the settled amount.

Use `ccr cloud devices` and `ccr cloud remove-device <id>` to sign out another device and revoke its linked Cloud keys. Revoke older unbound keys separately and rotate third-party credentials with their providers. If you lose the sync key, confirm a trusted local copy exists, sign in again, generate and save a new key with `ccr cloud keygen`, then use `ccr cloud reset-sync --confirm` within five minutes. This permanently replaces the encrypted cloud copy with your local settings.

#### Personal device network

Sign in, then select local models under CCR Cloud on desktop or use the commands below. Replace `my-provider/my-model` with your configured provider and model ID. The CLI and desktop share one session per device.

```sh
ccr cloud network key --confirm
ccr cloud network start my-provider/my-model
```

Store the new key securely. Issuing a key replaces the previous one. Keep the second command running and press Ctrl+C to stop. Run `ccr cloud network` in another terminal for your personal base URL and the full model ID, including the device ID. Use that URL, network key and model ID in an OpenAI-compatible Chat Completions client. Streaming is supported. An offline device never falls back to a paid model.

`ccr cloud network usage` lists the last 50 requests with token counts, rates and estimated cost. Cloud relays the requests without debiting your balance. Provider keys stay on the device and your provider may charge you. Revoke the network key with `ccr cloud network revoke --confirm`. Sharing currently requires a direct RestAI provider without account plugins, custom headers or request transformations.

## Service Commands

| Command | Behavior |
| --- | --- |
| `ccr start` | Starts a detached background management service and gateway, then prints its authenticated management URL. |
| `ccr ui` | Reuses or starts the background service and opens the management UI. |
| `ccr stop` | Stops the detached service started by `ccr start` or `ccr ui`. |
| `ccr serve` | Runs the management service and gateway in the foreground. `ccr web` is an alias. |
| `ccr <profile>` | Opens an enabled Agent Profiles profile by name or ID. |

### `ccr start`

```text
ccr start [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
```

- `--host <host>`: management listener, default `127.0.0.1`.
- `--port <port>`: preferred management port, default `3458`.
- `--open` / `--no-open`: enable or disable opening a browser.
- `--gateway`: explicitly request gateway startup; this is the default.
- `--no-gateway`: start only the management service.

### `ccr ui`

```text
ccr ui [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
```

`ui` opens the browser by default. Use `--no-open` on SSH or other headless sessions.

### `ccr serve`

```text
ccr serve [--host <host>] [--port <port>] [--open|--no-open] [--gateway|--no-gateway]
```

`serve` stays attached to the current terminal and handles `SIGINT`/`SIGTERM`. It is the appropriate mode for a process supervisor. `ccr stop` only manages the detached service; stop a foreground server through its terminal or supervisor.

If the preferred management port is occupied, CCR tries the next available ports and prints the actual URL. When `start` or `ui` reuses an existing service, new host, port, and `--no-gateway` choices do not reconfigure that process. Run `ccr stop` first when those settings must change.

## Agent Profiles

Create and enable profiles in **Agent Profiles**, then launch one by name or ID:

```sh
ccr "Codex - Work"
ccr "Codex - Work" app
ccr "Claude - Review" cli -- --model sonnet
ccr Antigravity cli -- models
ccr Antigravity app
ccr profile-id -- --help
```

The syntax is:

```text
ccr <profile-name-or-id> [cli|app] [-- <agent arguments>]
```

- `--cli` and `--app` are accepted alternatives to the positional surface.
- Put agent-specific arguments after `--` so they cannot be confused with CCR options.
- If the surface is omitted, CCR uses the first surface allowed by the profile: CLI for Claude Code, Codex, Grok CLI, Kimi CLI, and Pi; App for ZCode.
- Grok CLI, Kimi CLI, and Pi support CLI only. ZCode supports App only. Claude App and ZCode App do not accept trailing agent arguments.
- Desktop App launches require that app to be installed and a graphical session to be available.
- Start the CCR service before opening most profiles. Antigravity CLI, Grok CLI, Kimi CLI, and Pi profiles can start a temporary shared service automatically and stop it after the last managed session exits.

The desktop application installs a related command named `ccr-app`. Commands copied from desktop Agent Profiles cards use `ccr-app`; the npm package documented here installs `ccr`.

### Antigravity

Create a profile named `Antigravity` with both entry modes enabled. Run `ccr Antigravity` to start `agy`. To launch the app, quit any existing instance and run `ccr Antigravity app`. CCR passes gateway settings to the launched process and leaves `~/.gemini/config/config.json` unchanged. Set the profile environment variable `CCR_AGY_BIN` to override the CLI executable, or use the `APP_PATH` field for the desktop app.

## Configuration And Runtime Files

| Platform | Config directory |
| --- | --- |
| macOS / Linux | `~/.claude-code-router` |
| Windows | `%APPDATA%\claude-code-router` |

Important files include:

- `config.sqlite`: current application configuration.
- `app-data/`: API key, usage, request-log, certificate, and other runtime databases/files.
- `service.json`: state and private token for a detached CLI service.
- `gateway.config.json`: generated gateway runtime configuration.
- `profiles/` and `bin/`: isolated profile configuration and launch wrappers.

Do not edit or copy live SQLite files while CCR is writing to them. Use the UI export feature, or stop CCR before taking a filesystem backup.

## Environment And Security

| Variable | Description |
| --- | --- |
| `CCR_WEB_HOST` | Default management listener when `--host` is omitted. |
| `CCR_WEB_PORT` | Default management port when `--port` is omitted. |
| `CCR_WEB_AUTH_TOKEN` | Fixes the management UI/RPC token instead of generating a random token for the process. |

The authenticated management URL contains `ccr_web_token` in its query string. Treat that URL like a password and avoid copying it into logs, tickets, or shell history. Bind to `127.0.0.1` unless remote access is intentional. For remote access, use a firewall or private network plus TLS at a trusted reverse proxy.

Do not expose the gateway without creating CCR client API keys. Upstream provider credentials are stored in CCR's local data directory, so protect that directory and its backups.

## Troubleshooting

### `ccr` is not found

Confirm you have Node.js 22.16+ (22.x) or 24+ and that npm's global binary directory is on `PATH`:

```sh
node --version
npm prefix -g
```

Open a new shell after installation if your shell caches command paths.

### The management URL changed ports

The requested port was already occupied. Use the URL printed by CCR, or stop the conflicting process and restart CCR.

### The UI opens but the gateway is unavailable

The management service can run without a usable gateway. Add a provider and model, create a client API key, then start or restart the gateway from **Server**. Check the foreground output from `ccr serve` when diagnosing startup errors.

### A profile cannot be found

Only enabled profiles are launchable. Names are matched without case and sanitized names are accepted, but ambiguous names require the profile ID. Re-save the profile if its generated launcher is missing.

### A background service uses old options

Stop and recreate it:

```sh
ccr stop
ccr start --host 127.0.0.1 --port 3458
```

## Docker

The repository also includes a Docker image for gateway and browser-UI deployments. It does not install the npm `ccr` command into the runtime image. See the [Docker deployment guide](https://github.com/musistudio/claude-code-router/blob/main/docker/README.md).

## License

[MIT](LICENSE)
