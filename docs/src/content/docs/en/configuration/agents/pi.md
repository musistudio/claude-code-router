---
title: Pi setup and configuration
pageTitle: Pi
eyebrow: Detailed configuration
lead: "Connect Pi to miwu. Pi is CLI-only and always scoped to miwu-launched sessions."
---

## Who this is for

Pi is a coding agent that selects its provider and model from the command line. In miwu it is **CLI only** and always uses **Only opened from miwu**.

Use this page to route Pi to any miwu provider or Fusion model, or to run separate Pi sessions.

> New to miwu? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. miwu Desktop is running with at least one provider + model configured.
2. Pi is installed (available as `pi` on `PATH`).
3. Open **Workspace → Configuration** and click the add button in the **Agents** column (or click an existing card).

## Create the profile

1. In **Workspace → Configuration**, click the add button in the **Agents** column and choose **Pi**.
2. Enter a **Config name** (for example `Pi - Work`).
3. Select a **Model**.
4. Leave advanced environment settings empty unless you have a specific local setup need.
5. **Save**, then copy and run the command from the profile card.

## Configuration reference

Pi is fixed to **Only opened from miwu** and **CLI only**, so those two fields are not editable. The fields you configure are:

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **Pi** | Creates a Pi launch entry in miwu. |
| Config name | Free text, e.g. `Pi - Work` | Identifies the profile. Desktop commands use `ccr-app "<name>"`; CLI commands use `miwu "<name>"`. |
| Enabled | Toggle on/off | Disabled profiles are not applied and not offered as launch entries. |
| Model | A provider model or Fusion model | The model Pi uses for every turn. |
| Environment variables | Key/value rows | Optional advanced overrides; leave empty for normal use. |

## Open and use

Desktop command copied from the profile card:

```text
ccr-app "Pi - Work"
```

For CLI, run:

```text
miwu "Pi - Work"
```

## Multi-instance

Create separate Pi profiles when you want separate launch entries with different models.

## Verify

1. Run the desktop `ccr-app` command copied from the profile card, or the CLI `ccr` command.
2. Send one message in Pi and confirm it replies.
3. Open **Workspace → Diagnostics → Requests** in miwu and confirm the request passed through the gateway.

## Common issues

- **Pi uses a different model than expected:** confirm the **Model** field.
- **`pi` not found:** make sure Pi is installed and available from the same shell environment used to start miwu Desktop.
- **`/model` or model list is empty:** Pi does not use a `/model` list — set the exact **Model** you want on the profile.
