---
title: Providers & configuration
pageTitle: Providers & configuration
eyebrow: Detailed configuration
lead: Manage providers, models, credential pools, usage connectors, and model metadata from the 5-column Configuration canvas, with smart quick connect, drag-to-wire routing, secret-free sharing, and safe replacement on deletion.
---

## The 5-column routing canvas

**Workspace → Configuration** is miwu's default view, presenting a visual 5-column map of your gateway pipeline:

```text
Agents  →  Routes  →  Providers  →  Models  →  Tools
```

- **Drag-to-wire**: Connect Agents/Routes directly to Providers/Models, or attach Fusion Tools directly to Models on the canvas.
- **Action bar**: Displays **Undo last edit** (when a reversible route edit exists), inline **model issue badges** derived from recent request logs, **Route preview**, **Recipes**, and **Global rules**.
- **Slide-over inspectors**: Clicking any Agent, Provider, or Model opens its dedicated right-hand inspector (**Agent Inspector**, **Provider Inspector**, or **Model Inspector**) without leaving the canvas; binding a route opens the **Model Library** drawer.

## Quick connect providers

Click the add button in the **Providers** column (or press `⌘K` / `Ctrl+K`) to open the quick-connect sheet:

- **Smart omnibox**: Automatically parses `miwu://recipe` links, cURL commands, JSON snippets, `.env` / `export` lines, official API key formats, and endpoint URLs with protocol hints.
- **Automatic local discovery**: Scans local authenticated agents (Claude Code, Codex, Grok CLI, Kimi CLI, OpenCode / OpenCode Go, ZCode), local servers (Ollama, LM Studio, vLLM, llama.cpp, MLX, SGLang), and local credentials (shell RC files, `.env`, Continue, Aider).
- **Preset gallery & custom endpoints**: 30+ presets (OpenAI, Anthropic, Gemini, OpenRouter, NVIDIA, OpenCode Go, DeepSeek, Xiaomi MiMo, Kimi Coding, Zhipu/Z.AI, MiniMax, Mistral, Moonshot, Bailian, SiliconFlow, Qiniu AI, and more), with OpenRouter PKCE OAuth and New-API relay detection.

## Import from CC Switch or Magpie

In the desktop app, open **Configuration → Providers → Add** and select **CC Switch** or **Magpie**. miwu reads that source only after you select it. Use **Choose file** to import a copy from another computer.

| Source | Default location | Supported files |
| --- | --- | --- |
| CC Switch | `~/.cc-switch/cc-switch.db` | SQLite database, SQL export with named provider columns, legacy per-app JSON |
| Magpie | `~/.config/magpie/providers.json` or `$XDG_CONFIG_HOME/magpie/providers.json` for an absolute XDG path | Plaintext `providers.json`. Restore encrypted backups in Magpie first |

1. Review each address, protocol, model list and key count. The preview hides keys and makes no requests to providers.
2. Check the entries you want and click **Import selected**. miwu rechecks the selection and saves the additions together. It skips duplicate URL, protocol and key combinations and adds a numeric suffix to conflicting names.
3. For providers with no listed models, refresh or add models in the inspector before connecting them to an agent or route.

Supported CC Switch configurations include Claude, Codex, Gemini and OpenCode. Magpie keys sharing the same endpoints become a credential pool. Keys restricted to particular protocols are separated by their allowed endpoints. The import skips login sessions, placeholder keys and disabled Magpie entries. It leaves scripts, MCP, routing groups and agent settings alone. Keep source files private as they can contain plaintext keys.

The web UI cannot read local manager settings. The [CLI](../../guides/cli/) also supports `miwu scan --from cc-switch` and `miwu scan --from magpie`.

## Provider Inspector

Click a provider card to open **Provider Inspector**. Its header supports inline renaming (updating all references automatically), enable/disable toggle, **Share secret-free recipe link** (`miwu://recipe`), and safe deletion. It has four tabs:

### Models

- Search models, fetch remote `/models` catalogs, or bulk-add model IDs.
- Filter by **All / Enabled**, toggle models individually, and click any model row to open **Model Inspector**.

### Connection

- **API endpoint**: Upstream base URL.
- **Single key & API Key Pool**: Enter a single API key or switch to an **API Key Pool** (with JSON import, add/remove rows, per-key enable toggle, plus advanced **Priority**, **Weight**, and **Limits JSON** such as `{"rpm": 60, "tpm": 100000}`).
- **Cooldown**: Credentials returning `401`, `403`, `429`, or `5xx` enter a **60-second cooldown** while miwu fails over to healthy keys in the pool.
- **Test connection**: Manually sends a live connectivity check upstream (may incur charges).

### Usage

Enable **Fetch usage** and configure the refresh interval (default `300000 ms`, minimum `30000 ms`) across four modes:

| Mode | Description |
| --- | --- |
| **Standard usage endpoint (`standard`)** | Probes `/.well-known/miwu/account` and `/v1/account/limits`. |
| **HTTP JSON request (`http-json`)** | Custom HTTP method, URL, headers, and body; includes **Test usage request** with clickable response fields to fill JSONPath mappings for balance, subscription remaining/limit/reset, status, and message. |
| **Browser request (`browser`)** | Reuses miwu Desktop's built-in browser session (**Open login browser**; builds with `browser-tools` also support **Import from Chrome**), supporting storage origin, fetch credentials (`omit`/`include`/`same-origin`), timeout, and `${localStorage.*}` header templates. |
| **Raw connector JSON (`raw`)** | Edit `standard`, `http-json`, `webcontent-json`, `plugin`, or `local-estimate` connector JSON directly, including a one-click **New API user balance** template. |

### Advanced

- **Provider defaults**: **Deferred tool loading (`defer_loading`)**, **Forward thinking parameters**, and **Auto fetch latest models**.
- **Default protocols**: Toggle supported wire protocols (`OpenAI Chat`, `OpenAI Responses`, `Anthropic Messages`, `Gemini Generate`, `Gemini Interactions`).
- **Extra request body / Extra request headers**: JSON payloads merged into upstream requests for this provider.
- **Agent headers** — When the client and upstream protocols match, the gateway forwards application headers such as session IDs and SDK versions. Provider settings override matching headers. Protocol conversions pass only generic and target-compatible fields. Local credentials, cookies, gateway controls and hop-by-hop fields stay local. WebSocket headers are sent during the handshake.

## Model Inspector

Click any model to open **Model Inspector** for per-model tuning:

- **Quick actions & diagnostics**: Copy `provider/model`, share a secret-free model recipe link, see referencing agents, apply community compatibility profiles or open-source templates, copy settings from another model, and apply one-click diagnostic fixes when log errors are detected.
- **Protocol & compatibility**: Override wire protocols per model, run **Test this model**, and set tri-state overrides (`Inherit provider` / `Force enabled` / `Force disabled`) for `defer_loading` and `forwardThinkingParameters`.
- **OpenRouter discount routing**: For OpenRouter models, toggle the built-in `openrouter-discount-provider-router` optimization and configure an upstream provider blacklist.
- **Capabilities & context**: Click **Attach tools** to create or edit a Fusion virtual model; configure context window, max output tokens, reasoning levels (`Low`, `Medium`, `High`, `Extra high`, `Max`, `Ultra`), and capability flags (Image, Web search, Fast Mode).
- **Model request body**: JSON override for model-specific body fields (displays inherited provider defaults).
- **Pricing & display**: Input, output, cache read, and 5m/1h cache write rates ($/1M tokens), plus display name and **Description**.

## Safe disable and deletion

Before disabling or deleting a provider still referenced by agent profiles, routing rules, fallback chains, or Fusion tools, miwu lists every impacted dependency and lets you pick **replacement models** in the confirmation dialog so all references rebind atomically without breaking live configs.
