---
title: miwu detailed configuration
pageTitle: Detailed configuration
eyebrow: Detailed configuration
lead: "Detailed configuration organized around the current workspace and Settings layout: Overview dashboard, Providers & configuration, all 11 Agents, Recipes, miwu Cloud, API keys, Diagnostics & observability, General & server, config database location, and Tray."
---

## Page structure

miwu Desktop and the Web management UI share the same sidebar workspace and Settings dialog:

- **Workspace**: **Overview**, **Configuration** (5-column routing map with Route preview, Recipes, Global rules, and slide-over inspectors), and **Diagnostics** (**Requests** and **Sessions** tabs).
- **Advanced**: **API KEY**, **MCP tools**, and **Extensions**.
- **Sidebar footer**: **Sign in / miwu Cloud** (Cloud models, E2EE sync, and Personal Device Network).
- **Top title bar**: **Online updates**, **Quick jump** (`⌘K` / `Ctrl+K`), **Settings** (`⌘,` / `Ctrl+,`), and centered **Start service / Pause service** with the gateway endpoint pill.

## Main pages

| Page | Coverage |
| --- | --- |
| [Overview dashboard](overview/) | Request heatmap, requests & failures, model mix, model performance, route flow Sankey, and account balance tiles |
| [Providers & configuration](providers/) | 5-column visual routing canvas, quick connect, Provider & Model inspectors, API key pools, and usage tracking |
| [Agent Config](profiles/) | Managing all 11 supported agents, miwu-scoped vs. global modes, CLI/App launching, and per-profile routing |
| [Recipes](recipes/) | Declarative JSON recipes, typed input binding, diff preview, safety boundaries, and rollback |
| [miwu Cloud](cloud/) | Sign-in & 2FA, voucher redemption, Cloud models, AES-256-GCM E2EE sync, and Personal Device Network |
| [API keys](api-keys/) | Local gateway client keys, expiration presets, and per-minute/hour/day limits |
| [Diagnostics and observability](observability/) | Opt-in request logs, body capture levels, streaming metrics, and session call-chain traces |
| [General and server](server/) | Native RestAI gateway Host/Port, theme/language, upstream proxy modes, launch at login, and JSON data export |

## Settings pages

| Page | Coverage |
| --- | --- |
| [Config database location](configuration-file/) | `config.sqlite` and runtime SQLite locations plus `configRevision` optimistic concurrency |
| [Tray configuration](tray/) | macOS live output speed, daily tokens and account balance, 4 layout presets, and 14 configurable modules |

## Content relationships

Day-to-day setup happens in **Configuration** (connecting providers and agents, attaching Fusion tools, running Route preview, or applying Recipes). **Overview** and **Tray** visualize traffic, cost, and account balances; **Diagnostics** handles opt-in request and session debugging. Use the top navigation bar for standalone feature guides: [Fusion](/en/fusion/), [MCP tools](/en/toolhub/), [Routing](/en/routing/), [One-click import](/en/provider-import/), [Extensions](/en/extensions/), and [AgentClaw](/en/agentclaw/).
