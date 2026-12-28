---
title: Install and start miwu
pageTitle: Install and start miwu
eyebrow: Quick start
lead: Choose among the Desktop app, npm CLI, and Docker distributions, understand the native RestAI gateway and optional build features, and verify your endpoints.
---

## Choose a distribution

| Distribution | Best for | Entry point | Default management UI | Default gateway |
| --- | --- | --- | --- | --- |
| Desktop app | Daily local use, menu-bar/tray analytics, multi-instance Agent Apps, desktop integration | App window, `ccr-app` | Embedded window | `http://127.0.0.1:3456` |
| npm CLI | Terminals, SSH, headless Linux/macOS, process managers | `miwu` or `ccr` | `http://127.0.0.1:3458` | `http://127.0.0.1:3456` |
| Docker | Always-on servers, container ops, single reverse-proxy entry | Nginx | Shared public URL | `http://127.0.0.1:3458` (default mapping) |

On Desktop and CLI, the management UI and model gateway use separate ports: CLI management defaults to `3458` while the model gateway defaults to `3456` (internal core port `3457`). Docker combines both behind container-internal Nginx (`8080`).

## Install the desktop app

1. Open the [latest Desktop release page](https://github.com/musistudio/claude-code-router/releases/latest).
2. Download the installer for your platform: macOS (Apple Silicon `.dmg` / Intel `.dmg`), Windows (`.exe`), or Linux (`.AppImage`).
3. Install and launch **miwu**. The app opens directly on **Workspace → Configuration**.
4. Add at least one provider and model. If external API clients need gateway auth, create a client key under **Advanced → API KEY**.
5. Click **Start service** in the center of the top title bar. Once running, the gateway listens on `http://127.0.0.1:3456` by default; click the endpoint pill to view or copy loopback and LAN URLs.

Launch at login, host/port, proxy, theme, and language settings live under **Settings → General** (`⌘,` / `Ctrl+,`).

## Install the npm CLI

The npm CLI requires **Node.js 22.16+ on the 22.x line or Node.js 24+** (uses built-in `node:sqlite` with no native SQLite compilation step):

```sh
npm install -g @musistudio/claude-code-router@latest
miwu ui
```

The npm package provides both `miwu` and `ccr`. Existing scripts, `ccr://` links and local settings still work.

`miwu ui` starts the background management server and native RestAI gateway, then opens the authenticated web UI in your browser. Use `miwu ui --no-open` in headless/SSH sessions, or `miwu serve --no-open` under a process manager. See [CLI installation and command reference](../cli/) for every command.

## Use Docker

From the repository root:

```sh
npm run docker:compose:up
```

Open the authenticated management URL printed in the container logs (default `http://127.0.0.1:3458/?ccr_web_token=<token>`). The Docker build compiles the native `ccr-restai` binary inside the image and serves both UI and gateway routes through Nginx. See [Docker deployment](../docker/) for ports, auth, volumes, and remote exposure.

## Build from source and optional features

Building from source requires **Node.js 22.16+ (22.x) or 24+**, **Git**, and **stable Rust** (to compile `ccr-restai` in `native/`). Run `npm ci` at the repository root, then choose a build profile:

```sh
# Default compact build
npm run build:assets

# Full build with all optional features
npm run build:full

# Selective feature flags
CCR_FEATURES=agentclaw,browser-tools npm run build:assets

# Local desktop installers (output to release-local/)
npm run build:app:mac
npm run build:app:win
```

`CCR_FEATURES` is evaluated at build time. The default build ships the compact core without optional bundles:

| `CCR_FEATURES` value | Included capabilities |
| --- | --- |
| *(empty / default)* | Native RestAI gateway, Agent profiles, visual routing, Recipes, miwu Cloud, Diagnostics, Extensions |
| `agentclaw` | `@the-next-ai/bot-gateway-sdk`, IM bot workers, Weixin QR login, phone handoff, **Settings → Bots** |
| `browser-tools` | Built-in browser automation MCP and Chrome login-state import |
| `product-apps` | Bundled **Claude Design** and **Claude Ship** runtime plugin packages |
| `all` | All optional features above (same as `npm run build:full`) |

> Packaging desktop installers or running `npm pack` rebuilds assets; set the same `CCR_FEATURES` variable in that command's environment (for example, `CCR_FEATURES=all npm run build:app:mac`).

## Verify the installation

After adding a provider and starting the gateway:

1. Check that the address pill in the title bar has a teal and blue tint and shows a pause icon. Hover over the icon to check the service status.
2. Request `GET /health` on your gateway endpoint; it returns `200` with status details (standard IP bindings serve inference through RestAI with the `x-ccr-engine: restai` header).
3. Send a minimal request from a connected agent or an API client using a miwu client key.
4. Enable request logging under **Workspace → Diagnostics → Requests** and verify the requested model, resolved provider/model, status code, and latency.

The management UI runs independently of the model gateway. On a fresh Docker volume without providers or models, `/health` returning `502` is expected until you configure a provider and start the gateway.

## Data locations

| Distribution | Configuration directory |
| --- | --- |
| Desktop / CLI (macOS, Linux) | `~/.claude-code-router` |
| Desktop / CLI (Windows) | `%APPDATA%\claude-code-router` |
| Docker | `/data/.claude-code-router` (mount persistent `/data` volume) |

Authoritative configuration lives in `config.sqlite`. Usage, request logs, and context archives are stored in `usage.sqlite`, `request-logs.sqlite`, and `context-archive.sqlite` under `app-data/` (or directly in the config directory on Windows). Never edit live SQLite files while miwu is running; use **Settings → General → Export data** for backups.
