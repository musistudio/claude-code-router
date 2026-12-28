---
title: Grok CLI setup and configuration
pageTitle: Grok CLI
eyebrow: Detailed configuration
lead: "Connect Grok CLI to miwu. Grok CLI is CLI-only and always scoped to miwu-launched sessions."
---

## Who this is for

Grok CLI is xAI's coding agent. In miwu it is **CLI only** and always uses **Only opened from miwu**.

Use this page to route Grok CLI to any miwu provider or Fusion model, or to run several separate Grok CLI sessions.

> New to miwu? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. miwu Desktop is running with at least one provider + model configured.
2. Grok CLI is installed (available as `grok` on `PATH`).
3. Open **Workspace → Configuration** and click the add button in the **Agents** column (or click an existing card).

## Create the profile

1. In **Workspace → Configuration**, click the add button in the **Agents** column and choose **Grok CLI**.
2. Enter a **Config name** (for example `Grok - Work`).
3. Select a **Model**.
4. Leave advanced environment settings empty unless you have a specific local setup need.
5. **Save**, then copy and run the command from the profile card.

## Configuration reference

Grok CLI is fixed to **Only opened from miwu** and **CLI only**, so those two fields are not editable. The fields you configure are:

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **Grok CLI** | Creates a Grok CLI launch entry in miwu. |
| Config name | Free text, e.g. `Grok - Work` | Identifies the profile. Desktop commands use `ccr-app "<name>"`; CLI commands use `miwu "<name>"`. |
| Enabled | Toggle on/off | Disabled profiles are not applied and not offered as launch entries. |
| Model | A provider model or Fusion model | The model Grok CLI uses at startup. |
| Environment variables | Key/value rows | Optional advanced overrides; leave empty for normal use. |

## Open and use

Desktop command copied from the profile card:

```text
ccr-app "Grok - Work"
```

For CLI, run:

```text
miwu "Grok - Work"
```

Inside Grok CLI, use `/model` to switch among the provider and Fusion models miwu returns; switched requests still go through miwu.

## Multi-instance

Create separate Grok CLI profiles when you want separate launch entries with different models.

## Verify

1. Run the desktop `ccr-app` command copied from the profile card, or the CLI `ccr` command.
2. Send one message in Grok CLI and confirm it replies.
3. Open **Workspace → Diagnostics → Requests** in miwu and confirm the request passed through the gateway.
4. Run `/model` and confirm the miwu-exposed models appear.

## Common issues

- **Grok uses your xAI account instead of miwu:** confirm you launched Grok from the miwu profile card.
- **`grok` not found:** make sure Grok CLI is installed and available from the same shell environment used to start miwu Desktop.
- **`/model` shows no miwu models:** confirm a provider + model is configured in miwu.
