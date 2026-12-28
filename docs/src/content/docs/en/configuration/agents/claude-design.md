---
title: Claude Design setup and configuration
pageTitle: Claude Design
eyebrow: Detailed configuration
lead: "Connect Claude Design to miwu. Claude Design is App-only."
---

## Who this is for

Claude Design is Anthropic's design agent, run as a desktop app. In miwu it is **App only** and is opened from miwu Desktop.

Use this page to register a Claude Design profile and, optionally, add routing rules.

> New to miwu? Add a provider and model first. See [Add a provider](/en/guides/provider/) and the [Agent Config overview](/en/configuration/profiles/).

## Prerequisites

1. miwu Desktop is running with at least one provider + model configured (Claude Design is hidden in Web UI mode).
2. You are using a build with `product-apps` (`npm run build:full` or `MIWU_FEATURES=product-apps`), or have installed the plugin under **Advanced → Extensions**.
3. Open **Workspace → Configuration** and click the add button in the **Agents** column.

## Create the profile

1. In **Workspace → Configuration**, click the add button in the **Agents** column and choose **Claude Design**.
2. Enter a **Config name** (for example `Claude Design`).
3. Optionally add routing rules (see below).
4. **Save**, then launch Claude Design directly from the card.

## Configuration reference

Claude Design is fixed to **App only** and **Only opened from miwu**. Most agent fields do not apply.

| Field | How to set it | Effect |
| --- | --- | --- |
| Agent | Choose **Claude Design** | Registers an App-only, miwu-managed profile. |
| Config name | Free text, e.g. `Claude Design` | Identifies the profile in miwu. |
| Enabled | Toggle on/off | Disabled profiles are not applied and not offered as launch entries. |
| Routing | Optional routing rules | Rules that affect how this profile's requests are routed. See [Routing](/en/routing/). |

## Routing

You can attach routing rules to a Claude Design profile to control which provider or model handles its requests (for example, to pin a specific provider or add failover). See [Routing](/en/routing/) for how rules work.

## Open and use

Open Claude Design from miwu Desktop. It cannot be launched with a terminal profile command.

## Verify

1. Open Claude Design from miwu Desktop.
2. Send one request and confirm it completes.
3. Open **Workspace → Diagnostics → Requests** in miwu and confirm the request passed through the gateway.

## Common issues

- **Cannot open from the terminal:** Claude Design is App-only and is opened from miwu Desktop.
- **Requests bypass miwu:** confirm the profile is **Enabled** and you opened Claude Design from miwu Desktop.
