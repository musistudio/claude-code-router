---
title: Connect Agent Config
pageTitle: Connect Agent Config
eyebrow: Quick start
lead: Bind providers and models to your local agents in Configuration, launch them as CLI or Desktop App instances from miwu, and verify traffic in Diagnostics.
---

## General guidance

- Open **Workspace → Configuration** and add a profile from the leftmost **Agents** column (or click the built-in **Claude Code** / **Codex** cards to open the right-hand **Agent Inspector**).
- Start with **miwu-scoped** isolation (takes effect only when launched through miwu) before switching to **Global** default. Always review the preview of main client config files before applying a global profile.
- Only one enabled **Global** profile is allowed per agent.
- Multi-surface agents (Claude Code, Codex, Antigravity, OpenCode) support `Auto` / `CLI` / `App`; Grok CLI, Kimi CLI, Kilo CLI, and Pi are CLI-only; ZCode, WorkBuddy, and Claude Design are App-only.
- Bind models either by dragging a wire on the routing canvas or picking them in **Agent Inspector** / **Model Library**.
- Launch commands depend on your distribution: Desktop copies `miwu-app <profile>`, while the npm CLI uses `miwu <profile>` (quote names containing spaces).

## Claude Code

Supports **CLI** and **Claude Desktop App**, in both **miwu-scoped** and **Global** modes.

1. Click the pre-configured **Claude Code** card or create a new profile, then choose scope and surface.
2. Bind a default model and optionally configure per-tier overrides (Opus / Sonnet / Haiku / Fable) inside **Agent Inspector**.
3. Save, confirm the gateway is running in the top title bar, and launch the App or copy the CLI command from the card.
4. Send a test prompt and check **Diagnostics → Requests**; in CLI mode, use `/model` to switch among miwu-exposed models.

See [Claude Code setup and configuration](../../configuration/agents/claude-code/) for every option and safeguard.

## Codex

Supports **Codex CLI** and **ChatGPT / Codex Desktop App**, in **miwu-scoped** and **Global** modes.

1. Click the pre-configured **Codex** card or create a new profile, then verify provider ID, provider name, and default model.
2. Optionally enable **Native image generation** (bound to an Images API provider), **Show all sessions**, or **Remote Codex CLI** for querying remote limits and private plugin catalogs.
3. Save and launch the CLI or Desktop App from the card (the Codex Desktop App also displays your active provider's balance and usage).
4. Send a test message and confirm the request appears in **Diagnostics → Requests**.

See [Codex setup and configuration](../../configuration/agents/codex/) for all fields and remote access details.

## Antigravity

Supports **`agy` CLI** and **Antigravity Desktop App** in **miwu-scoped** mode only, and requires a loopback gateway binding.

1. Add an **Antigravity** profile and bind a default model (miwu injects gateway environment variables at launch and maps Pro / Flash / Flash Lite tiers to the selected model).
2. Save and launch the Desktop App from the card, or run `miwu "<profile>"` / `miwu-app "<profile>"` (CLI mode auto-starts a temporary managed gateway).
3. Fully quit any existing unmanaged Antigravity desktop instance before launching the App from miwu.

See [Antigravity setup and configuration](../../configuration/agents/antigravity/).

## Grok CLI

**CLI-only** and **miwu-scoped** only; never modifies global Grok settings.

1. Add a **Grok CLI** profile and pick a default model.
2. Save and run `miwu-app "<profile>"` (Desktop) or `miwu "<profile>"` (CLI). If the gateway is not running, miwu auto-starts a temporary shared gateway until the last session exits.
3. Use `/model` inside Grok CLI to switch among miwu-exposed models.

See [Grok CLI setup and configuration](../../configuration/agents/grok/).

## Kimi CLI

**CLI-only** and **miwu-scoped** only.

1. Add a **Kimi CLI** profile, select a default model, and select one or more allowed models.
2. Save and run `miwu-app "<profile>"` or `miwu "<profile>"` (auto-starts a temporary gateway if needed).
3. Use `/model` inside Kimi CLI to switch between allowed models.

See [Kimi CLI setup and configuration](../../configuration/agents/kimi/).

## Kilo CLI

**CLI-only**, supporting **miwu-scoped** and **Global** modes (writes `~/.config/kilo/kilo.jsonc` or a scoped file).

1. Add a **Kilo CLI** profile and select a default model.
2. Save, run the copied CLI command, and verify in **Diagnostics → Requests**.

See [Kilo Code setup and configuration](../../configuration/agents/kilo/).

## OpenCode

Supports **CLI** and **OpenCode Desktop App**, in **miwu-scoped** and **Global** modes (writes `opencode.jsonc`).

1. Add an **OpenCode** profile and confirm provider ID, provider name, and default model.
2. Save and launch via CLI or open the Desktop App from miwu Desktop (close any unmanaged OpenCode App window first).

See [OpenCode setup and configuration](../../configuration/agents/opencode/).

## Pi

**CLI-only** and **miwu-scoped** only (uses OpenAI Responses wire format via a scoped `models.json`).

1. Add a **Pi** profile and select a default model.
2. Save and run `miwu-app "<profile>"` or `miwu "<profile>"` (auto-starts a temporary gateway if needed).

See [Pi setup and configuration](../../configuration/agents/pi/).

## ZCode

**App-only**, supporting **miwu-scoped** and **Global** modes.

1. Add a **ZCode** profile and confirm the default model, provider ID, and provider name.
2. Save and click the launch button on the card to open ZCode.

See [ZCode setup and configuration](../../configuration/agents/zcode/).

## WorkBuddy

**App-only**, supporting **miwu-scoped** and **Global** modes.

1. Add a **WorkBuddy** profile and confirm the default model, provider ID, provider name, and optional allowed model list.
2. Save and click the launch button on the card to open WorkBuddy.

See [WorkBuddy setup and configuration](../../configuration/agents/workbuddy/).

## Claude Design

**miwu Desktop App-only** (hidden in Web UI), always **miwu-scoped**, requiring a build with `product-apps` or the corresponding plugin installed.

1. Add a **Claude Design** profile in miwu Desktop (no fixed model selection is required during creation; requests follow gateway routing).
2. Save and launch the built-in Claude Design window directly from the card.

See [Claude Design setup and configuration](../../configuration/agents/claude-design/).
