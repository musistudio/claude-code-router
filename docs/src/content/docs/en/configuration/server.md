---
title: General and server
pageTitle: General and server
eyebrow: Detailed configuration
lead: Configure the native RestAI gateway bind host and port, theme and language, launch at login, upstream proxy mode, and data export under Settings → General.
---

## Distinguish management UI vs. model gateway

The **Host** and **Port** fields in **Settings → General** (`⌘,` / `Ctrl+,`) configure the **model gateway** listener. Management UI addresses depend on your distribution:

| Distribution | Management UI | Model gateway |
| --- | --- | --- |
| Desktop app | Embedded window | Default `http://127.0.0.1:3456` (internal core port `3457`) |
| npm CLI | Default `http://127.0.0.1:3458` | Default `http://127.0.0.1:3456` |
| Docker | Default public URL `http://127.0.0.1:3458` | Combined via Nginx (container-internal `3456`) |

CLI `--host` / `--port` flags configure the management server, not the model gateway port on this page.

## General and server settings

| Group | Fields / Options | Behavior |
| --- | --- | --- |
| **Appearance & language** | Theme (`System` / `Light` / `Dark`), Language (`System` / `Chinese` / `English`) | Applied immediately; theme persists independently without conflicting with `configRevision`. |
| **Server** | **Host** (default `127.0.0.1`), **Port** (default `3456`, valid `1–65535`) | Click **Apply** to update. Bind to `0.0.0.0` only when LAN or remote access is genuinely required, paired with **Advanced → API KEY**, a firewall, and a TLS reverse proxy. |
| **Launch at login** | Launch at login switch (shown on supported desktop platforms) | Controls whether miwu Desktop starts automatically with your OS session. |
| **Upstream proxy** | **Do not use proxy (`none`)**, **Use system proxy (`system`, default)**, **Use custom proxy (`custom`)** | Controls outbound proxy used for upstream providers and catalogs; custom proxy accepts server, port (default `7890`), username, and password, alongside standard `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` env vars. |
| **Data & backup** | SQLite database paths, **Export data** (Desktop) | Displays paths to `config.sqlite`, `request-logs.sqlite`, and `usage.sqlite`, and exports a JSON backup (contains sensitive keys—store securely). |

## Service control and native RestAI gateway

Use the centered **Start service / Pause service** button in the top title bar to control the gateway, and click the endpoint pill to copy loopback or LAN URLs. If startup fails, an error banner appears below the title bar with a direct shortcut to **Server** settings.

miwu 4.0 runs the native Rust **`miwu-restai`** binary on the gateway listener hot path (standard IP bindings include the `x-miwu-engine: restai` response header):

- **Handled natively in Rust**: Direct inference across all 5 wire protocols and media protocols, WebSocket `WS /v1/responses`, declarative `providerPlugins`, Fusion/MCP execution, and `usage.sqlite` / `request-logs.sqlite` writes.
- **Bridged to Node.js host**: JS extensions, local OAuth flows, built-in browser tools, and profile-level permissions seamlessly bridge through the Node.js host plane.
- **Cross-protocol compatibility**: Same-protocol traffic passes through natively (preserving Anthropic `safeguards`, Gemini `safetySettings`, and `cachedContent`). Cross-protocol conversion runs only when source and target protocols differ (e.g., Responses → Messages defaults unspecified `max_tokens` to `1024`, single candidate `n=1`, and strips provider-specific thinking signatures across providers). See `native/README.md` for detailed compatibility notes.
