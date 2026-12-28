---
title: Kimi CLI setup and configuration
pageTitle: Kimi CLI
eyebrow: Detailed configuration
lead: "Connect Kimi CLI to miwu. Kimi CLI is CLI-only and always scoped to miwu-launched sessions."
---

## Who this is for

Kimi CLI is Moonshot's coding agent. In miwu it is **CLI only** and always uses **Only opened from miwu**.

Use this page to route Kimi CLI to any miwu provider or Fusion model, expose several switchable models, or run separate Kimi CLI sessions.

> New to miwu? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. miwu Desktop is running with at least one provider + model configured.
2. Kimi CLI is installed (available as `kimi` on `PATH`).
3. Open **Workspace → Configuration** and click the add button in the **Agents** column (or click an existing card).

## Create the profile

1. In **Workspace → Configuration**, click the add button in the **Agents** column and choose **Kimi CLI**.
2. Enter a **Config name** (for example `Kimi - Work`).
3. Choose a **Kimi model** (the default) and one or more **Available models**.
4. Leave advanced environment settings empty unless you have a specific local setup need.
5. **Save**, then copy and run the command from the profile card.

## Configuration reference

Kimi CLI is fixed to **Only opened from miwu** and **CLI only**, so those two fields are not editable. The fields you configure are:

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **Kimi CLI** | Creates a Kimi CLI launch entry in miwu. |
| Config name | Free text, e.g. `Kimi - Work` | Identifies the profile. Desktop commands use `ccr-app "<name>"`; CLI commands use `miwu "<name>"`. |
| Enabled | Toggle on/off | Disabled profiles are not applied and not offered as launch entries. |
| Kimi model | A provider model or Fusion model | The default model. At least one model is required. |
| Available models | One or more provider/Fusion models | Models available from Kimi's `/model` menu. The default model is always included. |
| Environment variables | Key/value rows | Optional advanced overrides; leave empty for normal use. |

## Open and use

Desktop command copied from the profile card:

```text
ccr-app "Kimi - Work"
```

For CLI, run:

```text
miwu "Kimi - Work"
```

Inside Kimi CLI, use `/model` to switch among the default and available models. Every selection stays routed through miwu's providers, routing, and Fusion.

## Multi-instance

Create separate Kimi CLI profiles when you want different default models or model sets.

## Verify

1. Run the desktop `ccr-app` command copied from the profile card, or the CLI `ccr` command.
2. Send one message in Kimi CLI and confirm it replies.
3. Open **Workspace → Diagnostics → Requests** in miwu and confirm the request passed through the gateway.
4. Run `/model` and confirm the default plus available models appear.

## Common issues

- **`/model` is empty or missing models:** add at least one **Available model** (the default counts); confirm a provider + model is configured in miwu.
- **Profile cannot be saved:** Kimi CLI requires both a default model and at least one available model.
- **`kimi` not found:** make sure Kimi CLI is installed and available from the same shell environment used to start miwu Desktop.
