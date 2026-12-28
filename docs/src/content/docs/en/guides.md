---
title: miwu quick start
pageTitle: Quick start
eyebrow: Quick start
lead: "The first-run path for miwu: install and launch the service, connect your first provider in Configuration, bind and launch an agent, and verify traffic in Diagnostics."
---

## Install and start miwu

miwu ships in three distributions: the Desktop app, the npm CLI (Node.js 22.16+ on 22.x or 24+), and a single-entry Docker deployment.

| Distribution | Entry point | Default management UI | Default model gateway |
| --- | --- | --- | --- |
| Desktop app | App window / `miwu-app` | Embedded window | `http://127.0.0.1:3456` |
| npm CLI | `miwu ui` / `miwu serve` | `http://127.0.0.1:3458` | `http://127.0.0.1:3456` |
| Docker | `npm run docker:compose:up` | Shared with gateway at `http://127.0.0.1:3458` | Shared Nginx entry point |

When miwu opens, it lands directly on **Workspace → Configuration** with two default isolated profiles (`Claude Code` and `Codex`). The top title bar centers the **Start service / Pause service** control and gateway endpoint pill.

See [Install and start miwu](install/) to pick a distribution, [CLI installation and command reference](cli/) for terminal commands, and [Docker deployment](docker/) for containers.

## Add a provider

Providers are the upstream model services miwu routes to, including OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Z.AI, Bailian, and any compatible self-hosted or local server (Ollama, LM Studio, vLLM, etc.).

1. Open **Workspace → Configuration** (or press `⌘K` / `Ctrl+K`) and open the add-provider sheet.
2. Connect using any method:
   - **Smart paste**: Paste an API key, cURL command, JSON snippet, `.env` lines, endpoint URL, or `miwu://recipe` link into the top omnibox to auto-detect endpoint, protocol, and models.
   - **Automatic local discovery**: One-click import from local logged-in agents (Claude Code, Codex, Grok CLI, Kimi CLI, OpenCode, ZCode) or local servers (Ollama, LM Studio, etc.).
   - **Preset gallery / Custom endpoint**: Pick from 30+ built-in presets or enter a custom Base URL, API key, protocols, and model IDs.
3. Review the endpoint, protocol, and enabled models, then save. Trigger connectivity tests manually when needed (live inference probes may incur provider charges).
4. From the terminal, you can also use `miwu scan`, `miwu scan --credentials`, `miwu add`, or `miwu import-curl`.

Full steps, protocols, credential pools, and usage tracking are covered in [Add a provider](provider/).

## Connect Agent Config

In the 5-column routing canvas under **Workspace → Configuration**, add a profile in the **Agents** column (or click the built-in `Claude Code` / `Codex` cards) to manage any of the 11 supported agents: **Claude Code, Codex, Antigravity, Grok CLI, Kimi CLI, Kilo CLI, OpenCode, Pi, ZCode, WorkBuddy, and Claude Design**.

General flow:

1. Pick an agent, enter a profile name, and choose **Scope** (start with miwu-scoped isolation before switching to **Global** default) and **Surface** (CLI / App).
2. Bind a default model by dragging a wire on the canvas or selecting from the right-hand **Model Library** / **Agent Inspector**.
3. Click **Start service** in the top title bar to start the local gateway (default `http://127.0.0.1:3456`).
4. Launch the App directly from the card or copy the CLI command (`miwu-app <profile>` on Desktop, `miwu <profile>` on CLI).

See [Connect Agent Config](agent-profile/) for per-agent instructions.

## Logs and observability

New configurations keep request logs and session analysis **off by default**, and body capture defaults to **Metadata only**.

1. Open **Workspace → Diagnostics** and enable request logs on demand, or press `⌘,` / `Ctrl+,` to open **Settings → Logs** (which controls both **Requests** and **Sessions**).
2. Send a test prompt from your connected agent.
3. Check **Diagnostics → Requests** for the requested model, resolved provider/model, status code, latency, tokens, and streaming metrics, and inspect call chains and trajectories under **Diagnostics → Sessions**.

See [Enable logging and observability](observability/) for verification steps and [Diagnostics and observability](../configuration/observability/) for all settings.
