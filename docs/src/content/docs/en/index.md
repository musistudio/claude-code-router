---
title: miwu
pageTitle: miwu Documentation
eyebrow: Product Documentation
lead: Covers miwu's core capabilities, runtime and workspace structure, documentation layout, and recommended reading order. Start here if you are new to miwu.
---

## What miwu can do

miwu is a local model gateway and control plane for coding agents built on a **native RestAI gateway engine (`miwu-restai`)** and a **Node.js management plane (using built-in `node:sqlite`)**. It gives Claude Code, Codex, Antigravity, Grok CLI, Kimi CLI, Kilo CLI, OpenCode, Pi, ZCode, WorkBuddy, Claude Design, and OpenAI / Anthropic / Gemini compatible clients a single stable endpoint to manage connections, routing, tool augmentation, and diagnostics in one place:

- **Visual routing map & provider management**: Connect nodes directly in **Configuration** across a 5-column pipeline (`Agents → Routes → Providers → Models → Tools`), with smart paste (API key / cURL / JSON / `.env` / URL / `miwu://recipe`), local service & credential discovery, 30+ presets, multi-key credential pools, and account usage tracking.
- **Smart routing & route preview**: Control requests with condition rules, model prefixes, Node.js route scripts, parameter rewrites, retries, and ordered fallbacks; simulate matches locally with **Route preview** and `miwu routing explain`, and roll back changes with **Undo last edit**.
- **Recipes & sharing**: Reuse and share providers, routing rules, virtual models, and profiles through validated, previewable, undoable JSON recipes or secret-free `miwu://recipe` links.
- **miwu Cloud**: Connect hosted Cloud models, sync portable settings across trusted devices with AES-256-GCM end-to-end encryption, or share direct local models through the outbound **Personal Device Network**.
- **Fusion virtual models & MCP tools**: Attach built-in vision, web search, image generation, video generation, or custom MCP tools to any base model. Choose direct or on-demand access for each MCP server.
- **Overview analytics & diagnostics**: Monitor traffic in **Overview** with request heatmaps, model mix, latency/cost scatter plots, and route flow Sankey diagrams; opt in to **Requests** logs and **Sessions** trace analysis in **Diagnostics**.
- **Extensions & trusted apps**: Run permission-isolated `application-v1` trusted apps, declarative `providerPlugins`, wrapper/core gateway plugins, and optional **AgentClaw** IM relay builds.

## Documentation structure

The top navigation bar covers Guides and featured capabilities (Fusion, MCP tools, Routing, One-click import, Extensions, AgentClaw). **Detailed configuration** and **Q&A** live in the left sidebar tree; click the site logo to return home:

| Section | Coverage |
| --- | --- |
| [Documentation](./) | Core capabilities, documentation structure, and reading path |
| [Quick start](guides/) | Desktop, CLI, and Docker installation, plus first-run setup for providers, agents, and diagnostics |
| [Detailed configuration](configuration/overview/) | Workspace and Settings reference: Overview dashboard, Providers & configuration, Agent Config (with 11 dedicated agent guides), Recipes, miwu Cloud, API keys, Diagnostics & observability, General & server, config database location, and Tray |
| [Fusion](fusion/) | Combine a base model with vision, web search, image/video generation, or custom MCP tools |
| [MCP tools](toolhub/) | Manage direct access, on-demand discovery and browser automation |
| [Routing](routing/) | Visual wiring, Route preview, condition & script rules, request rewrites, retries, and fallback chains |
| [One-click import](provider-import/) | Import providers and recipes via `miwu://provider`, HTTPS manifests, `miwu://recipe` links, or the Chrome extension |
| [Extensions](extensions/) | Install and build `application-v1` trusted apps, wrapper plugins, core gateway plugins, and marketplace manifests |
| [AgentClaw](agentclaw/) | Optional build feature (`MIWU_FEATURES=agentclaw`) relaying local agents over Weixin, WeCom, Feishu, DingTalk, Slack, Discord, Telegram, and LINE |

## Reading path

If you are setting up miwu for the first time, follow this order:

1. [Install and start miwu](guides/install/): Pick Desktop, npm CLI, or Docker; see [CLI reference](guides/cli/) for terminal commands and [Docker deployment](guides/docker/) for containers.
2. [Add a provider](guides/provider/): Connect at least one provider via smart paste, local discovery, or a preset, then confirm models and protocols.
3. [Connect Agent Config](guides/agent-profile/): Bind models to Claude Code, Codex, Antigravity, or other supported agents in **Configuration** and launch them.
4. [Enable logging and observability](guides/observability/): Turn on request logs and session analysis in **Diagnostics** to verify requests flow through miwu.
5. Go deeper as needed: [Detailed configuration](configuration/overview/) covers every workspace and Settings screen; [Recipes](configuration/recipes/) and [miwu Cloud](configuration/cloud/) cover reuse and sync; [Routing](routing/), [Fusion](fusion/), [MCP tools](toolhub/), and [Extensions](extensions/) cover advanced capabilities; check [Q&A](troubleshooting/) for common issues.
