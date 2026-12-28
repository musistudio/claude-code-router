---
title: OpenCode setup and configuration
pageTitle: OpenCode
eyebrow: Detailed configuration
lead: "Connect OpenCode (CLI and App) to miwu."
---

## Who this is for

OpenCode is a coding agent with an OpenAI-compatible provider model. miwu supports both surfaces:

- **OpenCode CLI** — the terminal agent.
- **OpenCode App** — the desktop app.

Use this page to route OpenCode to any miwu provider or Fusion model, or to attach an IM bot to the App.

> New to miwu? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. miwu Desktop is running with at least one provider + model configured.
2. OpenCode CLI is installed (available as `opencode` on `PATH`); for App mode, the OpenCode Desktop app is installed.
3. Open **Workspace → Configuration** and click the add button in the **Agents** column (or click an existing card).

## Create the profile

1. In **Workspace → Configuration**, click the add button in the **Agents** column and choose **OpenCode**.
2. Enter a **Config name** (for example `OpenCode - Work`).
3. Choose **Effect scope** and **Entry mode**.
4. Confirm **Provider ID**, **Provider name**, and **OpenCode model**.
5. Adjust advanced settings only if your local setup needs them.
6. If the entry mode includes App and you use AgentClaw, bind a **Bot**.
7. **Save**, then open OpenCode from miwu (terminal button for CLI, play button for App).

## Configuration reference

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **OpenCode** | Creates OpenCode launch entries in miwu. |
| Config name | Free text, e.g. `OpenCode - Work` | Identifies the profile. Desktop commands use `ccr-app "<name>"`; CLI commands use `miwu "<name>"`. |
| Enabled | Toggle on/off | Disabled profiles are not applied and not offered as launch entries. |
| Effect scope | `Only opened from miwu` / `System default` | Keeps changes limited to miwu launches, or makes this the system-default OpenCode profile. Only one enabled system-default OpenCode profile is allowed. |
| Entry mode | `CLI & APP` / `CLI only` / `App only` | Which launch entries (terminal command and/or App) are exposed. |
| Provider ID | Default `claude-code-router` | Provider reference for this OpenCode profile. |
| Provider name | Free text; default `miwu` | Display name shown in OpenCode. |
| OpenCode model | A provider model or Fusion model | Default model OpenCode uses through miwu. |
| Config file | Path | Used for the system-default OpenCode profile. |
| Environment variables | Key/value rows | Optional advanced overrides; leave empty for normal use. |
| Bot | Select a saved Bot (App entry only) | Binds an AgentClaw IM bot to the OpenCode App entry. |

## Open and use

- **CLI:** click the terminal button in the desktop app and run the copied command:
  ```text
  ccr-app "OpenCode - Work"
  ```
  For CLI, run:
  ```text
  miwu "OpenCode - Work"
  ```
- **App:** click the play button to open OpenCode Desktop with this profile. OpenCode Desktop is single-instance, so miwu switches the active profile for you.

## Multi-instance

Create separate OpenCode profiles when you want different models or providers. The App itself is single-instance, so switch profiles from miwu rather than launching a second App.

## AgentClaw (Bot)

With a Bot bound and the App opened from miwu, OpenCode can relay conversations through the selected IM channel. See [AgentClaw](/en/agentclaw/).

## Verify

1. Open OpenCode from miwu.
2. Send one message and confirm it replies.
3. Open **Workspace → Diagnostics → Requests** in miwu and confirm the request passed through the gateway.

## Common issues

- **Requests bypass miwu:** confirm the profile is **Enabled** and you opened OpenCode from miwu; a directly-opened OpenCode is unaffected unless the scope is **System default**.
- **`opencode` not found:** make sure OpenCode CLI is installed and available from the same shell environment used to start miwu Desktop.
- **App did not switch profiles:** OpenCode Desktop is single-instance — switch profiles from miwu.
