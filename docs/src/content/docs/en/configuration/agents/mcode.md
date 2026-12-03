---
title: MiniMax Code setup and configuration
pageTitle: MiniMax Code
eyebrow: Detailed configuration
lead: "Connect MiniMax Code to CCR. MiniMax Code is CLI-only and always scoped to CCR-launched sessions."
---

## Who this is for

MiniMax Code (`mcode`) is MiniMax's coding agent. In CCR it is **CLI only** and always uses **Only opened from CCR**.

Use this page to route MiniMax Code to any CCR provider or Fusion model, expose several switchable models, or run separate MiniMax Code sessions.

> New to CCR? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. CCR Desktop is running with at least one provider + model configured.
2. MiniMax Code is installed (`npm install -g @minimax-ai/code`, available as `mcode` on `PATH`).
3. You are on **Agent Config** and click **Add profile**.

No MiniMax login is needed. CCR gives the profile its own MiniMax Code data directory, so your own `~/.minimax` is never read or changed.

## Create the profile

1. On **Agent Config**, click **Add profile** and choose **MiniMax Code**.
2. Enter a **Config name** (for example `MiniMax Code - Work`).
3. Choose a **MiniMax Code model** (the default) and one or more **Available models**.
4. Leave advanced environment settings empty unless you have a specific local setup need.
5. **Save**, then copy and run the command from the profile card.

## Configuration reference

MiniMax Code is fixed to **Only opened from CCR** and **CLI only**, so those two fields are not editable. The fields you configure are:

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **MiniMax Code** | Creates a MiniMax Code launch entry in CCR. |
| Config name | Free text, e.g. `MiniMax Code - Work` | Identifies the profile. Desktop commands use `ccr-app "<name>"`; CLI commands use `ccr "<name>"`. |
| Enabled | Toggle on/off | Disabled profiles are not applied and not offered as launch entries. |
| MiniMax Code model | A provider model or Fusion model | The default model. At least one model is required. |
| Available models | One or more provider/Fusion models | Models available from MiniMax Code's `/model` menu. The default model is always included. |
| Environment variables | Key/value rows | Optional advanced overrides, such as `CCR_MCODE_BIN` to point at a specific `mcode` binary; leave empty for normal use. |

## Open and use

Run the CLI command copied from the profile card:

```text
ccr "MiniMax Code - Work"
```

Extra arguments after `--` are passed to `mcode`, for example `ccr "MiniMax Code - Work" -- exec "hello"`.

Inside MiniMax Code, use `/model` to switch among the default and available models. Every selection stays routed through CCR's providers, routing, and Fusion.

## Multi-instance

Create separate MiniMax Code profiles when you want different default models or model sets. Each profile has its own data directory.

## Verify

1. Run the `ccr` command copied from the profile card.
2. Send one message in MiniMax Code and confirm it replies.
3. Open **Request logs** in CCR and confirm the request passed through the gateway.
4. Run `/model` and confirm the default plus available models appear.

## Common issues

- **`/model` is empty or missing models:** add at least one **Available model** (the default counts); confirm a provider + model is configured in CCR.
- **Profile cannot be saved:** MiniMax Code requires both a default model and at least one available model.
- **`mcode` not found:** make sure MiniMax Code is installed and available from the same shell environment used to start CCR, or set `CCR_MCODE_BIN`.
