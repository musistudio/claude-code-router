---
title: Tray configuration
pageTitle: Tray configuration
eyebrow: Detailed configuration
lead: Customize macOS menu bar text, 4 layout presets, and 14 live analytics modules under Settings → Tray (macOS and Windows Desktop).
---

## Menu-bar and icon options

Configure the menu bar text and popover under **Settings → Tray** (available on macOS and Windows Desktop):

- **Live output speed (macOS only)**: Displays combined real-time `tok/s` across active streams directly in the macOS menu bar.
- The miwu icon stays visible. On macOS, combine live speed, today’s token total and a selected account balance or remaining quota. Drag the handles or focus one and press ↑ or ↓ to reorder the items. Choose standard or compact text, or turn off all three to show only the icon.
- **Context menu**: Provides `Open miwu`, `Show Usage`, and `Quit`. The popover is `368px` wide, auto-sizes vertically between `180px` and `680px`, and supports native macOS Liquid Glass where available.

## Layout presets and account filter

- **4 layout presets**: **Minimal**, **Balanced**, **Analytics**, and **Full layout**, plus **Reset layout**.
- **Account filter**: Multi-select which provider accounts appear in the tray's **Account balance** module.

## Configurable tray modules (14 total)

Each module can be toggled independently and paired with its own visual variant:

| Module ID | Name | Description & variants |
| --- | --- | --- |
| `source-tabs` | **Provider tabs** | Quick provider filter tabs at the top of the popover. |
| `header` | **Overview header** | Title, last-updated timestamp, and `24h` / `7d` / `30d` range switcher. |
| `live-rate` | **Live stream** | Real-time `tok/s` waveform and active stream count (500ms polling + push events). |
| `account` | **Account balance** | Provider quotas, balances, and Codex reset credits (`bar`, `compact`, `ring`, `arc`, `stacked`) with manual refresh. |
| `health-pulse` | **Health pulse** | Uptime pulse strip showing errors and latency by bucket. |
| `stats` | **Key metrics** | 2×2 summary of tokens, requests, cost, and success rate (`cards`, `compact`, `pills`). |
| `token-flow` | **Token flow** | Interactive trend chart switchable across Tokens / Requests / Cost (`line`, `area`, `bar`, `sparkline`). |
| `request-heatmap` | **Request heatmap** | Failure-rate and request-volume matrix over time. |
| `model-performance` | **Model performance** | Latency vs. cost bubble scatter quadrant. |
| `route-flow` | **Route flow** | Interactive `Client → Provider → Model` Sankey diagram. |
| `activity` | **Activity calendar** | 30-week token activity heatmap and usage streaks. |
| `token-mix` | **Token mix** | Input / output / cache token breakdown (`bars`, `stacked`, `donut`, `pie`). |
| `rings` | **Circular metrics** | Radial gauges for success rate and cache hit ratio (`rings`, `arcs`, `gauges`). |
| `model-share` | **Model share** | Top models ranked by token share (`bars`, `list`, `donut`, `pie`). |

A compact **Status strip** stays pinned at the top of the popover—click `miwu · <totalTokens> tokens` to focus the main window, or click the power icon to quit.
